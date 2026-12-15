"""Isolated PostgreSQL tests for charging accepted business tasks."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Barrier
from uuid import uuid4

import pytest
from psycopg.types.json import Jsonb

from app.adapters.task_store import TaskStore
from app.auth.service import create_user
from app.core.exceptions import StorageError
from app.db.database import database_connection
from tests.domain.test_model_pricing import policy
from tests.integration.test_model_usage import context, request, response  # noqa: F401
from tests.integration.test_model_reconciliation import evidence, reconciliation


def test_usage_migration_and_runtime_privileges(postgres_schema):
    with database_connection() as db:
        actual = {r["table_name"] for r in db.execute("""
            SELECT table_name FROM information_schema.tables
            WHERE table_schema=current_schema() AND table_name LIKE 'billing_%%'
        """)}
        assert {"billing_tasks", "billing_usage_events", "billing_model_prices"} <= actual
        for name in ("billing_usage_events", "billing_model_prices"):
            for privilege in ("INSERT", "UPDATE", "DELETE"):
                assert db.execute("SELECT has_table_privilege(current_user,%s,%s) AS allowed",
                                  (name, privilege)).fetchone()["allowed"] is (privilege == "INSERT")


def test_usage_migration_rolls_back_empty_schema_and_protects_late_historical_estimates(
        context, postgres_migration_config):
    from alembic import command
    from app.db.database import alembic_config, migration_connection
    from tests.api.test_admin_operations import seed_call

    def change_revision(operation, target):
        with migration_connection(config=postgres_migration_config) as db:
            settings = alembic_config()
            settings.attributes.update(connection=db.raw_connection, database_config=postgres_migration_config)
            operation(settings, target)
            version = db.execute('SELECT version_num FROM alembic_version').fetchone()
            assert version['version_num'] == target

    change_revision(command.downgrade, '0099_project_billing')
    change_revision(command.upgrade, '0100_billing_usage')
    _, user, project, task = context
    call = seed_call(user, project, task, cost=77)
    with database_connection(write=True) as db:
        # A late receipt on a pre-cutover task may be the only accounting data written so far.
        db.execute('UPDATE model_calls SET billing_token_estimate_micro_usd=77 WHERE id=%s', (call,))
    with pytest.raises(RuntimeError, match='Billing history'):
        change_revision(command.downgrade, '0099_project_billing')
    with database_connection() as db:
        assert db.execute('SELECT billing_token_estimate_micro_usd FROM model_calls WHERE id=%s',
                          (call,)).fetchone()['billing_token_estimate_micro_usd'] == 77


def _set_paid(project, balance=500_000, *, frozen=False):
    with database_connection(write=True) as db:
        changed = db.execute("""UPDATE billing_projects SET kind='paid',plan='basic',
            balance_micro_usd=%s,granted_micro_usd=8000000,frozen=%s WHERE project_id=%s""",
            (balance, frozen, project))
        assert changed.rowcount == 1


def _balance(project):
    with database_connection() as db:
        return db.execute("SELECT balance_micro_usd FROM billing_projects WHERE project_id=%s",
                          (project,)).fetchone()['balance_micro_usd']


def _topup(project):
    with database_connection(write=True) as db:
        db.execute("""UPDATE billing_projects SET balance_micro_usd=balance_micro_usd+5000000,
            granted_micro_usd=granted_micro_usd+5000000 WHERE project_id=%s""", (project,))


def _new_task(user, project, *, kind='boxplot'):
    now = datetime.now(timezone.utc)
    task = dict(id=str(uuid4()), project_id=project, user_id=user, task_type=kind,
                idempotency_key=str(uuid4()), input_digest='a'*64, input_snapshot={},
                workflow_version='test', status='queued', phase='compute', revision=1,
                current_attempt=0, created_at=now, updated_at=now, reason_code=None)
    with database_connection(write=True) as db:
        TaskStore.insert_task(db, task)
        TaskStore.enqueue(db, task)
    return task


def _finish(context, status='succeeded', error_code=None):
    service, _, _, task_id = context
    with database_connection(write=True) as db:
        task = service.store.require_task(db, task_id)
        task.update(status=status, revision=3, updated_at=datetime.now(timezone.utc), error_code=error_code,
                    reason_code=None if status == 'succeeded' else 'execution_failed')
        TaskStore.update_task(db, task, 2)


def _call(context, key='normal', *, cost=800_000, status='completed', model=None, usage=None):
    service, _, _, task = context
    saved = service.reserve_call(request(task, call_key=key, policy=model or policy()))
    assert service.begin_submission(saved['id'])
    if cost is not None:
        usage = {'input_tokens': cost, 'output_tokens': 0,
                 'input_tokens_details': {'cached_tokens': 0, 'cache_write_tokens': 0}}
    return response(service, saved, response_id='response-' + key, status=status, usage=usage)


def _usage(project):
    from app.domain.model_usage.billing import usage_details, usage_totals
    with database_connection() as db:
        details = usage_details(db, project_id=project)
        return usage_totals(db, project_id=project), {c['call_id']: c for c in details}


def test_disabled_owner_can_receive_only_previously_submitted_receipts(postgres_schema):
    from app.domain.model_usage.service import ModelUsageService
    from tests.integration.test_model_usage import usage_setup
    service, owner, project, task = usage_setup(postgres_schema, 'customer')
    _set_paid(project, 450)
    sending = service.reserve_call(request(task, call_key='already-sent'))
    reserved = service.reserve_call(request(task, call_key='not-sent'))
    assert service.begin_submission(sending['id'])
    with database_connection(write=True) as db:
        db.execute('UPDATE users SET active=false WHERE id=%s', (owner,))
    other = ModelUsageService(create_user('unrelated@local.test', 'safe-test-password-2026')['id'])
    for blocked in (lambda: service.reserve_call(request(task, call_key='new')),
                    lambda: service.begin_submission(reserved['id']),
                    lambda: service.get_call(sending['id']),
                    lambda: service.project_usage(project),
                    lambda: response(other, sending),
                    lambda: response(service, reserved)):
        with pytest.raises(StorageError):
            blocked()
    unknown = service.mark_submission_unknown(sending['id'], error_code='model_provider_request_failed')
    assert unknown['status'] == 'submission_unknown'
    saved = response(service, sending)
    assert saved['status'] == 'completed'
    assert response(service, sending)['id'] == saved['id']
    with database_connection() as db:
        assert db.execute('SELECT count(*) AS n FROM usage_events WHERE call_id=%s',
                          (saved['id'],)).fetchone()['n'] == 1
    assert _usage(project)[0]['cost_micro_usd'] == 60
    assert _balance(project) == 450


def test_last_business_task_replay_late_correction_and_topup(context):
    service, user, project, _ = context
    _set_paid(project)
    call = _call(context, 'test')
    assert _balance(project) == 500_000
    _finish(context)
    assert _balance(project) == 0
    totals, details = _usage(project)
    assert totals['cost_micro_usd'] == 800_000
    assert totals['charged_micro_usd'] == 500_000 and totals['platform_micro_usd'] == 300_000
    assert details[call['id']]['actor_id'] == user
    assert details[call['id']]['reason'] == 'overrun'
    with pytest.raises(StorageError) as blocked:
        _new_task(user, project)
    assert blocked.value.code == 'billing_empty'
    assert _new_task(user, project, kind='word_report')['status'] == 'queued'
    _topup(project)
    assert _balance(project) == 5_000_000
    recon = reconciliation(context)
    higher = evidence(amount=1_000_000)
    proof = recon.reconcile(call['id'], higher)
    assert recon.reconcile(call['id'], higher) == proof
    assert _balance(project) == 5_000_000
    recon.reconcile(call['id'], evidence(amount=400_000, revision=1, key='revised'))
    assert _balance(project) == 5_100_000
    totals, details = _usage(project)
    assert totals['charged_micro_usd'] == 400_000 and totals['platform_micro_usd'] == 0
    assert details[call['id']]['cost_status'] == 'actual'
    assert details[call['id']]['expected_revision'] == 2
    assert service.get_call(call['id'])['estimated_cost_micro_usd'] == 800_000


def test_late_receipt_cannot_collect_a_negative_adjustment_from_subsequent_topups(context):
    from app.domain.billing.fulfillment import change_project
    _, _, project, _ = context
    _set_paid(project, 200)
    admin = create_user('billing-operator@local.test', 'safe-test-password-2026', role='admin')['id']

    def reduce(amount, key):
        with database_connection(write=True) as db:
            change_project(db, project, admin, 'adjust', 'Correct earlier credit', -amount, key)

    reduce(50, 'before-admission')
    call = _call(context, 'test', cost=50)
    _finish(context)
    reduce(60, 'after-completion')
    assert _balance(project) == 40
    _topup(project)
    _topup(project)
    recon = reconciliation(context)
    recon.reconcile(call['id'], evidence(amount=200))
    assert _balance(project) == 10_000_000
    assert _usage(project)[0]['charged_micro_usd'] == 90
    recon.reconcile(call['id'], evidence(amount=80, revision=1, key='refund'))
    assert _balance(project) == 10_000_010
    recon.reconcile(call['id'], evidence(amount=130, revision=2, key='raise'))
    assert _balance(project) == 10_000_000


def _spend_new_task(context, key, amount):
    service, user, project, _ = context
    task = _new_task(user, project)
    with database_connection(write=True) as db:
        task.update(status='running', current_attempt=1, revision=2)
        TaskStore.update_task(db, task, 1)
    next_context = service, user, project, task['id']
    call = _call(next_context, key, cost=amount)
    _finish(next_context)
    return call


def test_rebill_uses_only_unspent_refund_when_new_credit_is_consumed(context):
    _, _, project, _ = context
    _set_paid(project, 100)
    call = _call(context, 'test', cost=100)
    _finish(context)
    _topup(project)
    _spend_new_task(context, 'spend-topup', 5_000_000)
    assert _balance(project) == 0
    recon = reconciliation(context)
    recon.reconcile(call['id'], evidence(amount=80))
    assert _balance(project) == 20
    higher = evidence(amount=120, revision=1, key='raise')
    receipt = recon.reconcile(call['id'], higher)
    assert recon.reconcile(call['id'], higher) == receipt
    assert _balance(project) == 0
    assert _usage(project)[1][call['id']]['charged_micro_usd'] == 100
    recon.reconcile(call['id'], evidence(amount=70, revision=2, key='return-again'))
    later = _spend_new_task(context, 'spend-return', 25)
    _topup(project)
    recon.reconcile(call['id'], evidence(amount=100, revision=3, key='final'))
    assert _balance(project) == 5_000_000
    assert _usage(project)[1][call['id']]['charged_micro_usd'] == 75
    # The later task gives back ten units of the same original credit. They
    # become available to the earlier invoice exactly once, even on a replay.
    returned = {**evidence(amount=15), 'provider_object_id': 'response-spend-return'}
    recon.reconcile(later['id'], returned)
    assert _balance(project) == 5_000_010
    updated = evidence(amount=110, revision=4, key='adjustment')
    assert recon.reconcile(call['id'], updated) == recon.reconcile(call['id'], updated)
    recon.reconcile(call['id'], evidence(amount=120, revision=5, key='adjustment-again'))
    assert _balance(project) == 5_000_000
    assert _usage(project)[1][call['id']]['charged_micro_usd'] == 85


def test_rebill_preserves_partial_new_credit_across_signed_admin_adjustments(context):
    from app.domain.billing.fulfillment import change_project
    _, _, project, _ = context
    _set_paid(project, 100)
    admin = create_user('rebill@local.test', 'safe-test-password-2026', role='admin')['id']

    def adjust(delta, key):
        with database_connection(write=True) as db:
            change_project(db, project, admin, 'adjust', 'Correct credit', delta, key)

    call = _call(context, 'test', cost=100)
    _finish(context)
    adjust(500, 'grant')
    adjust(-450, 'reduce')
    assert _balance(project) == 50
    recon = reconciliation(context)
    recon.reconcile(call['id'], evidence(amount=80))
    assert _balance(project) == 70
    recon.reconcile(call['id'], evidence(amount=100, revision=1, key='raise'))
    assert _balance(project) == 50
    recon.reconcile(call['id'], evidence(amount=70, revision=2, key='return-again'))
    adjust(-25, 'spend-return')
    adjust(445, 'new-grant')
    recon.reconcile(call['id'], evidence(amount=100, revision=3, key='final'))
    assert _balance(project) == 495
    assert _usage(project)[1][call['id']]['charged_micro_usd'] == 75


def test_rebill_groups_multicall_reallocation_and_orders_a_tied_adjustment(context):
    service, user, project, _ = context
    _set_paid(project, 100)
    call = _call(context, 'test', cost=100)
    _finish(context)
    _topup(project)
    task = _new_task(user, project)
    with database_connection(write=True) as db:
        task.update(status='running', current_attempt=1, revision=2)
        TaskStore.update_task(db, task, 1)
    other = service, user, project, task['id']
    first = _call(other, 'first', cost=100)
    _call(other, 'last', cost=5_000_000)
    _finish(other)
    assert _balance(project) == 0

    recon = reconciliation(context)
    recon.reconcile(call['id'], evidence(amount=80))
    with database_connection(write=True) as db:
        # Force equal timestamps to cover clocks with coarse resolution.
        db.execute("""INSERT INTO billing_ledger
            (id,project_id,actor_id,delta_micro_usd,reason,request_key,created_at)
            SELECT %s,%s,%s,-10,'correction','tie',created_at FROM billing_usage_events
            WHERE call_id=%s AND revision=2""", (uuid4().hex, project, user, call['id']))
        db.execute("""UPDATE billing_projects SET balance_micro_usd=balance_micro_usd-10,
            granted_micro_usd=granted_micro_usd-10 WHERE project_id=%s""", (project,))
    _topup(project)
    recon.reconcile(first['id'], {**evidence(amount=160), 'provider_object_id': 'response-first'})
    with database_connection() as db:
        movement = db.execute("""SELECT count(*) AS n,count(DISTINCT created_at) AS times,
            sum(delta_micro_usd) AS delta FROM billing_usage_events WHERE task_id=%s AND revision=2""",
                              (task['id'],)).fetchone()
        assert dict(movement) == dict(n=2, times=1, delta=0)
    recon.reconcile(call['id'], evidence(amount=100, revision=1, key='raise'))
    assert _balance(project) == 5_000_000
    assert _usage(project)[1][call['id']]['charged_micro_usd'] == 90


def test_concurrent_submissions_exclusive_and_failure_releases_project(context):
    _, user, project, task = context
    _set_paid(project, 1)
    ready = Barrier(2)

    def submit(_):
        ready.wait(timeout=15)
        try:
            return _new_task(user, project)['id']
        except StorageError as exc:
            return exc.code

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(submit, range(2)))
    assert results.count('billing_busy') == 1
    with pytest.raises(StorageError) as blocked:
        context[0].reserve_call(request(task))
    assert blocked.value.code == 'billing_busy'
    with database_connection(write=True) as db:
        saved = context[0].store.require_task(db, next(r for r in results if r != 'billing_busy'))
        saved.update(status='failed', reason_code='execution_failed', revision=2)
        TaskStore.update_task(db, saved, 1)
    _call(context)
    _finish(context, 'failed')
    assert _balance(project) == 1
    assert _usage(project)[0]['platform_micro_usd'] == 800_000
    _new_task(user, project)


def test_normal_chapters_invalid_output_and_auto_repair(context):
    _, _, project, task = context
    _set_paid(project, 300_000)
    first = _call(context, 'school-chapter:0:base', cost=200_000)
    rejected = _call(context, 'school-chapter:1:base', cost=100_000)
    with database_connection(write=True) as db:
        db.execute("""INSERT INTO task_checkpoints(id,task_id,seq,node,next_node,state_json,created_at)
            VALUES ('checkpoint',%s,1,'check','check',%s,clock_timestamp())""",
            (task, Jsonb({'school_chapter_retry': {'call_id': rejected['id']}})))
    repaired = _call(context, 'school-chapter:1:repair:1', cost=150_000)
    _topup(project)
    last = _call(context, 'school-chapter:2:base', cost=200_000)
    _finish(context)
    assert _balance(project) == 5_000_000
    totals, rows = _usage(project)
    assert totals['charged_micro_usd'] == 300_000
    assert totals['platform_micro_usd'] == 350_000
    assert rows[first['id']]['charged_micro_usd'] == 200_000
    assert rows[last['id']]['charged_micro_usd'] == 100_000
    assert rows[rejected['id']]['reason'] == 'invalid'
    assert rows[repaired['id']]['reason'] == 'correction'


def test_price_snapshot_tool_cache_and_partial_actual(context):
    from app.domain.model_usage.billing import list_prices, save_price
    service, _, project, task = context
    _set_paid(project)
    admin = create_user('usage-test-admin@local.test', 'safe-test-password-2026', role='admin')['id']
    price = dict(model='test-model', input_micro_usd_per_million=2_000_000,
                 cached_input_micro_usd_per_million=100_000, output_micro_usd_per_million=4_000_000,
                 cache_write_micro_usd_per_million=3_000_000, tool_micro_usd=10_000)
    with database_connection(write=True) as db:
        original = save_price(db, admin, price)
        assert original in list_prices(db)
    req = request(task, policy=policy(tools=['code_interpreter']))
    call = service.reserve_call(req)
    with database_connection(write=True) as db:
        save_price(db, admin, {**price, 'tool_micro_usd': 30_000, 'output_micro_usd_per_million': 9})
    assert service.reserve_call(req)['id'] == call['id']
    assert service.begin_submission(call['id'])
    with database_connection(write=True) as db:
        db.execute('UPDATE model_calls SET provider_state=%s WHERE id=%s',
                   (Jsonb({'container_id': 'cntr_test'}), call['id']))
    receipt = dict(input_tokens=1000, output_tokens=100,
                   input_tokens_details=dict(cached_tokens=200, cache_write_tokens=100))
    response(service, call, usage=receipt)
    _finish(context)
    assert _balance(project) == 500_000 - (1400 + 20 + 300 + 400 + 10_000)
    recon = reconciliation(context)
    recon.reconcile(call['id'], evidence('tool', 2000))
    assert _balance(project) == 500_000 - 4120
    recon.reconcile(call['id'], evidence('token', 1500, 1, 'final'))
    assert _balance(project) == 500_000 - 3500
    details = _usage(project)[1][call['id']]
    assert details['price_snapshot']['version'] == original['version']
    assert details['tool_micro_usd'] == 10_000 and details['cost_status'] == 'actual'
    assert details['cached_input_tokens'] == 200 and details['tool_object_id'] == 'cntr_test'


def test_unreliable_usage_late_receipt_and_unpaid_attempts(context):
    service, _, project, _ = context
    _set_paid(project, 10_000)
    late = _call(context, 'test', cost=None, usage={'input_tokens': 9999})
    for status in ('failed', 'incomplete', 'cancelled'):
        _call(context, status, status=status, cost=300)
    _finish(context)
    assert _balance(project) == 10_000
    assert _usage(project)[0]['pending_count'] == 1
    response(service, late, event_key='late')
    response(service, late, event_key='duplicate')
    assert _balance(project) == 9940
    assert _usage(project)[0]['platform_micro_usd'] == 900
    higher = evidence(amount=200)
    recon = reconciliation(context)
    with ThreadPoolExecutor(2) as pool:
        proofs = list(pool.map(lambda _: recon.reconcile(late['id'], higher), range(2)))
    assert proofs[0] == proofs[1]
    assert _balance(project) == 9800
    with database_connection() as db:
        assert db.execute('SELECT sum(delta_micro_usd) AS total FROM billing_usage_events').fetchone()['total'] == 200


def test_frozen_project_and_unlimited_nonpaid_costs(context):
    service, user, project, task = context
    _set_paid(project, frozen=True)
    with pytest.raises(StorageError) as refused:
        service.reserve_call(request(task))
    assert refused.value.code == 'billing_frozen'
    assert _new_task(user, project, kind='word_report')['status'] == 'queued'
    with database_connection(write=True) as db:
        db.execute("""UPDATE billing_projects SET kind='legacy',plan=NULL,frozen=false,
            balance_micro_usd=0,granted_micro_usd=0 WHERE project_id=%s""", (project,))
    _call(context)
    _finish(context)
    totals, rows = _usage(project)
    assert totals['platform_micro_usd'] == 800_000 and totals['charged_micro_usd'] == 0
    assert next(iter(rows.values()))['reason'] == 'free'


def test_freeze_after_a_valid_stage_blocks_new_reservations_and_unsubmitted_posts(context):
    service, _, project, task = context
    _set_paid(project, 150)
    first = _call(context, 'test', cost=50)
    pending = service.reserve_call(request(task, call_key='next'))
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET frozen=true WHERE project_id=%s', (project,))
    with pytest.raises(StorageError) as blocked:
        service.reserve_call(request(task, call_key='another'))
    assert blocked.value.code == 'billing_frozen'
    with pytest.raises(StorageError) as blocked:
        service.begin_submission(pending['id'])
    assert blocked.value.code == 'billing_frozen'
    _finish(context, 'failed', error_code='billing_frozen')
    assert service.get_call(pending['id'])['status'] == 'released'
    assert _balance(project) == 150
    assert _usage(project)[0]['platform_micro_usd'] == 50
    reconciliation(context).reconcile(first['id'], evidence(amount=72))
    totals, rows = _usage(project)
    assert totals['call_count'] == 1 and totals['platform_micro_usd'] == 72
    assert rows[first['id']]['reason'] == 'failed' and _balance(project) == 150


def test_analyst_attribution_survives_worker_and_reassignment(context):
    from app.auth.project_access import _assignment, read_current_assignment
    from app.domain.model_usage.service import ModelUsageService
    _, analyst, _, _ = context
    user = create_user('owner-usage@local.test', 'safe-test-password-2026', role='customer')['id']
    project = str(uuid4())
    with database_connection(write=True) as db:
        db.execute("""INSERT INTO projects(id,name,research_topic,project_type,created_at,updated_at,owner_id)
            VALUES (%s,'delegated','fixture','research','2026-12-15','2026-12-15',%s)""", (project, user))
        db.execute("""INSERT INTO project_assignments(project_id,owner_id,analyst_id,revision,updated_by)
            VALUES (%s,%s,%s,1,%s)""", (project, user, analyst, analyst))
        scope = read_current_assignment(db, project, analyst)
        assert scope is not None
    _set_paid(project, 100)
    token = _assignment.set(scope)
    try:
        task = _new_task(user, project)
    finally:
        _assignment.reset(token)
    with database_connection(write=True) as db:
        db.execute('UPDATE project_assignments SET analyst_id=NULL,revision=2 WHERE project_id=%s', (project,))
        db.execute("UPDATE tasks SET revision=2,current_attempt=1,status='running' WHERE id=%s", (task['id'],))
    scoped = ModelUsageService(user), user, project, task['id']
    call = _call(scoped, cost=90)
    _finish(scoped)
    assert _usage(project)[1][call['id']]['actor_id'] == analyst
    assert _balance(project) == 10
    assert _balance(context[2]) == 0


def test_task_limit_is_independent_of_available_credit(context):
    service, _, project, task = context
    _set_paid(project, 1)
    call = _call(context, cost=25_000_000)
    assert service.reserve_call(request(task, call_key='normal'))['id'] == call['id']
    with pytest.raises(StorageError) as exc:
        service.reserve_call(request(task, call_key='beyond-guard'))
    assert exc.value.code == 'billing_task_limit'
    _finish(context, 'failed')
    assert _balance(project) == 1


def test_call_count_guard_stops_zero_cost_unsubmitted_requests_and_allows_replay(context):
    from app.domain.model_usage.project_meter import MAX_TASK_CALLS
    service, _, project, task = context
    _set_paid(project, 1)
    assert MAX_TASK_CALLS == 64
    for index in range(MAX_TASK_CALLS):
        req = request(task, call_key=f'step-{index}')
        call = service.reserve_call(req)
    assert service.reserve_call(req)['id'] == call['id']
    with pytest.raises(StorageError) as denied:
        service.reserve_call(request(task, call_key='new'))
    assert denied.value.code == 'billing_task_limit'
    _finish(context, 'failed')
    assert _balance(project) == 1 and _usage(project)[0]['call_count'] == 0


def test_zero_balance_admission_distinguishes_remote_and_local_task_types(context):
    from app.domain.model_usage.project_meter import enqueue_task
    _, owner, project, _ = context
    _set_paid(project, 0)
    task = dict(id=str(uuid4()), user_id=owner, project_id=project, input_snapshot={})
    with database_connection(write=True) as db:
        for name in ('boxplot', 'explanation', 'figure_workbench', 'figure_explanation', 'analysis_recommendation',
                     'literature_assistance', 'manuscript_writing', 'school_rule_suggestion', 'reader_report_narrative'):
            with pytest.raises(StorageError) as denied:
                enqueue_task(db, dict(task, task_type=name))
            assert denied.value.code == 'billing_empty'
        for name in ('analysis_plan', 'parse_file', 'statistics_compute', 'manuscript_draft', 'manuscript_docx',
                     'collection_word_report', 'pdf_export', 'delivery_package', 'research_report'):
            enqueue_task(db, dict(task, task_type=name))
        assert not db.execute('SELECT 1 FROM billing_tasks WHERE project_id=%s', (project,)).fetchone()


def test_disputed_response_is_never_charged_even_after_reconciliation(context):
    service, _, project, task = context
    _set_paid(project, 100)
    saved = service.reserve_call(request(task))
    service.begin_submission(saved['id'])
    response(service, saved, model='unexpected')
    _finish(context)
    reconciliation(context).reconcile(saved['id'], evidence(amount=80))
    assert _balance(project) == 100
    assert _usage(project)[0]['platform_micro_usd'] == 80


def test_only_admin_can_change_strict_unit_prices(context):
    from app.domain.model_usage.billing import save_price
    admin = create_user('pricing-admin@local.test', 'safe-test-password-2026', role='admin')['id']
    price = dict(model='test-model', input_micro_usd_per_million=90,
                 cached_input_micro_usd_per_million=0, output_micro_usd_per_million=500)
    with database_connection(write=True) as db:
        with pytest.raises(StorageError) as denied:
            save_price(db, context[1], price)
        assert denied.value.status == 403
        for invalid in (-1, True, '30', 0.1):
            with pytest.raises(StorageError) as err:
                save_price(db, admin, {**price, 'tool_micro_usd': invalid})
            assert err.value.code == 'billing_price_invalid'
        assert not db.execute('SELECT 1 FROM billing_model_prices').fetchone()


def test_partial_cache_evidence_charges_only_supported_components_and_replay_is_stable(context):
    service, _, project, _ = context
    _set_paid(project, 500)
    usage = dict(input_tokens=100, output_tokens=20, input_tokens_details={'cached_tokens': 30})
    call = _call(context, 'test', cost=None, usage=usage)
    _finish(context)
    # The 70 remaining inputs cannot be separated into ordinary vs unreported writes.
    assert _balance(project) == 500 - 3 - 40
    assert _usage(project)[0]['pending_count'] == 1
    corrected = dict(input_tokens=120, output_tokens=20, input_tokens_details={'cached_tokens': 30, 'cache_write_tokens': 0})
    response(service, call, event_key='complete-usage', usage=corrected)
    response(service, call, event_key='duplicate-incomplete', usage=usage)
    totals, calls = _usage(project)
    assert calls[call['id']]['input_tokens'] == 120
    assert totals['estimated_count'] == 1 and totals['cost_micro_usd'] == 133
    assert _balance(project) == 500 - 133


def test_replayed_older_receipt_does_not_rebill_corrected_tokens_while_tool_cost_is_pending(context):
    service, _, project, _ = context
    _set_paid(project, 500)
    call = _call(context, 'test', cost=200, model=policy(tools=['code_interpreter']))
    _finish(context)
    assert _balance(project) == 300

    def receipt(key, inputs):
        response(service, call, event_key=key, usage=dict(input_tokens=inputs, output_tokens=0,
                 input_tokens_details=dict(cached_tokens=0, cache_write_tokens=0)))

    receipt('corrected', 100)
    assert _balance(project) == 400
    receipt('old-again', 200)
    totals, rows = _usage(project)
    assert _balance(project) == 400
    assert totals['pending_count'] == 1 and totals['charged_micro_usd'] == 100
    assert rows[call['id']]['input_tokens'] == 100
    with database_connection() as db:
        assert db.execute('SELECT count(*) AS n FROM usage_events WHERE call_id=%s',
                          (call['id'],)).fetchone()['n'] == 3
        assert db.execute('SELECT count(*) AS n FROM billing_usage_events WHERE call_id=%s',
                          (call['id'],)).fetchone()['n'] == 2


def test_unknown_usage_cannot_escape_the_task_guard(context):
    service, _, project, task = context
    _set_paid(project)
    first = service.reserve_call(request(task, input_token_allowance=20_000_000))
    assert service.begin_submission(first['id'])
    response(service, first, usage=None)
    with pytest.raises(StorageError) as blocked:
        service.reserve_call(request(task, call_key='next', input_token_allowance=6_000_000))
    assert blocked.value.code == 'billing_task_limit'


def test_historical_unknown_amount_never_claimed_real_or_zero(context):
    from app.domain.model_usage.billing import list_prices, usage_totals
    from tests.api.test_admin_operations import seed_call, seed_task
    owner = context[1]
    project, task = seed_task(owner, synthetic=True)
    call = seed_call(owner, project, task, provenance='openai_live')
    with database_connection(write=True) as db:
        db.execute("""UPDATE tasks SET task_type='manuscript_writing',workflow_version='manuscript_writing_v2'
            WHERE id=%s""", (task,))
    totals, rows = _usage(project)
    assert totals['pending_count'] == 1
    assert rows[call]['provider_provenance'] == 'synthetic_fixture'
    with database_connection() as db:
        assert usage_totals(db, user_id=owner, live_only=True)['call_count'] == 0
        assert all(row.get('model') and row.get('version') for row in list_prices(db))


def test_settlement_failure_rolls_back_business_publication_and_can_recover(context, monkeypatch):
    from app.db.database import DatabaseConnection
    service, _, project, task = context
    _set_paid(project, 1500)
    call = _call(context, cost=1000)
    execute = DatabaseConnection.execute

    def fail_update(db, sql, parameters=()):
        if 'UPDATE billing_projects SET balance_micro_usd' in sql:
            raise RuntimeError('simulated local transaction failure')
        return execute(db, sql, parameters)

    with monkeypatch.context() as patch:
        patch.setattr(DatabaseConnection, 'execute', fail_update)
        with pytest.raises(RuntimeError):
            _finish(context)
    assert _balance(project) == 1500
    with database_connection() as db:
        assert service.store.require_task(db, task)['status'] == 'running'
        assert not db.execute('SELECT * FROM billing_usage_events WHERE call_id=%s', (call['id'],)).fetchone()
    _finish(context)
    assert _balance(project) == 500


def test_new_project_does_not_spend_other_projects_balance(context):
    from app.domain.model_usage.billing import usage_totals
    service, user, project, _ = context
    _set_paid(project, 10)
    other = str(uuid4())
    with database_connection(write=True) as db:
        db.execute("""INSERT INTO projects(id,name,research_topic,project_type,created_at,updated_at,owner_id)
            VALUES (%s,'other','fixture','sci','2026-12-15','2026-12-15',%s)""", (other, user))
    _set_paid(other, 500)
    _call(context, cost=100)
    task = _new_task(user, other)
    with database_connection(write=True) as db:
        db.execute("UPDATE tasks SET status='running',current_attempt=1,revision=2 WHERE id=%s", (task['id'],))
    fresh = (service, user, other, task['id'])
    _call(fresh, 'new', cost=200)
    _finish(fresh)
    _finish(context)
    assert _balance(other) == 300 and _balance(project) == 0
    with database_connection() as db:
        assert usage_totals(db, user_id=user)['charged_micro_usd'] == 210
        assert usage_totals(db, user_id=user, project_id=project)['platform_micro_usd'] == 90


def test_waiting_receipt_recovery_yields_to_a_running_task_then_resumes_at_zero(context):
    from app.adapters.task_execution_store import TaskExecutionStore
    service, user, project, original = context
    _set_paid(project, 20)
    saved = service.reserve_call(request(original, call_key='boxplot:v1'))
    assert service.begin_submission(saved['id'])
    service.mark_submission_unknown(saved['id'], error_code='model_submission_unknown')
    with database_connection(write=True) as db:
        task = service.store.require_task(db, original)
        task.update(status='waiting_confirmation', reason_code='submission_unknown', revision=3)
        TaskStore.update_task(db, task, 2)
    competing = _new_task(user, project)
    with database_connection(write=True) as db:
        competing.update(status='running', current_attempt=1, revision=2)
        TaskStore.update_task(db, competing, 1)
    response(service, saved)
    repository = TaskExecutionStore(config=service.store.config)
    assert repository.recover_expired() == 0
    with database_connection() as db:
        assert service.store.require_task(db, original)['status'] == 'waiting_confirmation'
    active = service, user, project, competing['id']
    _call(active, 'other', cost=40)
    _finish(active)
    assert _balance(project) == 0
    assert repository.recover_expired() == 1
    assert repository.recover_expired() == 0
    with database_connection(write=True) as db:
        task = service.store.require_task(db, original)
        assert task['status'] == 'queued'
        task.update(status='succeeded', reason_code=None, revision=5)
        TaskStore.update_task(db, task, 4)
    assert _balance(project) == 0
    assert _usage(project)[0]['charged_micro_usd'] == 20


def test_local_only_task_cannot_create_an_unsettleable_model_call(context):
    service, _, project, original = context
    _set_paid(project, 20)
    with database_connection(write=True) as db:
        db.execute("UPDATE tasks SET task_type='parse_file' WHERE id=%s", (original,))
    with pytest.raises(StorageError) as denied:
        service.reserve_call(request(original))
    assert denied.value.code == 'task_transition_invalid'
    with database_connection() as db:
        assert not db.execute("SELECT 1 FROM billing_tasks WHERE project_id=%s", (project,)).fetchone()


def test_worker_lease_expiry_retries_same_slot_then_releases_without_a_debit(context):
    from app.adapters.task_execution_store import AUTO_ATTEMPTS, TaskExecutionStore
    from tests.integration.test_task_execution import expired
    service, user, project, original = context
    _set_paid(project, 300)
    _call(context, 'boxplot:v1', cost=400)
    with database_connection(write=True) as db:
        task = service.store.require_task(db, original)
        TaskStore.start_attempt(db, task)
        db.execute("""UPDATE task_attempts SET lease_owner='interrupted',
                      lease_expires_at=clock_timestamp()-interval '1 second' WHERE task_id=%s""", (original,))
    repository = TaskExecutionStore(config=service.store.config)
    for index in range(AUTO_ATTEMPTS):
        assert repository.recover_expired() == 1
        with database_connection() as db:
            saved = service.store.require_task(db, original)
        assert _balance(project) == 300
        if index < AUTO_ATTEMPTS - 1:
            assert saved['status'] == 'queued'
            with pytest.raises(StorageError) as busy:
                _new_task(user, project)
            assert busy.value.code == 'billing_busy'
            lease = repository.claim(original, saved['revision'], task_type='boxplot')
            assert lease
            expired(lease)
    assert saved['status'] == 'failed'
    totals, _ = _usage(project)
    assert totals['platform_micro_usd'] == 400 and totals['charged_micro_usd'] == 0
    assert _new_task(user, project)['status'] == 'queued'


def test_interrupted_before_first_submission_keeps_admission_when_balance_changes(context):
    from app.adapters.task_execution_store import TaskExecutionStore
    from app.domain.model_usage.project_meter import admit_task
    service, _, project, original = context
    _set_paid(project, 400)
    with database_connection(write=True) as db:
        task = service.store.require_task(db, original)
        admit_task(db, task)
        TaskStore.start_attempt(db, task)
        db.execute("""UPDATE task_attempts SET lease_owner='interrupted',
                      lease_expires_at=clock_timestamp()-interval '1 second' WHERE task_id=%s""", (original,))
        db.execute('UPDATE billing_projects SET balance_micro_usd=0 WHERE project_id=%s', (project,))
    repository = TaskExecutionStore(config=service.store.config)
    assert repository.recover_expired() == 1
    with database_connection() as db:
        slot = db.execute('SELECT * FROM billing_tasks WHERE task_id=%s', (original,)).fetchone()
        assert slot['active'] and slot['opening_balance_micro_usd'] == 400
        assert service.store.require_task(db, original)['status'] == 'queued'


def test_partial_receipt_overflow_rejected_before_any_ledger_write(context):
    from app.domain.model_usage.contracts import MAX_ACCOUNTED_MICRO_USD
    service, _, project, task = context
    _set_paid(project, 500)
    call = service.reserve_call(request(task, policy=policy(tools=['code_interpreter'])))
    assert service.begin_submission(call['id'])
    response(service, call, tool_cost_micro_usd=30)
    _finish(context)
    assert _balance(project) == 410
    with pytest.raises(StorageError) as error:
        reconciliation(context).reconcile(call['id'], evidence(amount=MAX_ACCOUNTED_MICRO_USD))
    assert error.value.code == 'model_reconciliation_input_invalid'
    assert _balance(project) == 410
    assert _usage(project)[1][call['id']]['expected_revision'] == 0


def test_unknown_write_rate_does_not_erase_known_output_and_cached_input(context):
    _, _, project, _ = context
    _set_paid(project, 500)
    usage = dict(input_tokens=100, output_tokens=20, input_tokens_details=dict(cached_tokens=30, cache_write_tokens=10))
    call = _call(context, 'test', cost=None, usage=usage)
    _finish(context)
    # 60 ordinary, 30 cached and 20 output. Only the 10 writes have no configured price.
    assert _balance(project) == 500 - (60 + 3 + 40)
    assert _usage(project)[0]['pending_count'] == 1
    reconciliation(context).reconcile(call['id'], evidence(amount=115))
    assert _balance(project) == 385 and _usage(project)[0]['actual_count'] == 1


def test_historical_pending_tool_preserves_token_evidence_without_retroactive_debit(context):
    from app.adapters.model_usage_store import ModelUsageStore
    from tests.api.test_admin_operations import seed_call, seed_task
    owner = context[1]
    project, task = seed_task(owner)
    call = seed_call(owner, project, task, cost=77, tool=True)
    with database_connection(write=True) as db:
        db.execute("UPDATE model_calls SET usage_status='pending' WHERE id=%s", (call,))
        ModelUsageStore.insert_event(db, dict(
            id=str(uuid4()), call_id=call, event_key='before-cutover', event_digest='a'*64,
            event_type='observation', provider_usage=dict(input_tokens=0, output_tokens=7), price_snapshot={},
            estimated_cost_micro_usd=77, usage_status='pending', reason_code='tool_cost_unknown',
            created_at=datetime.now(timezone.utc)))
    totals, rows = _usage(project)
    assert totals['platform_micro_usd'] == 77 and totals['charged_micro_usd'] == 0
    assert totals['pending_count'] == 1 and rows[call]['actor_id'] is None
