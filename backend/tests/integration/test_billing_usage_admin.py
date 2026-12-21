"""Exercise the admin HTTP boundary against the same calls that change project balances."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.db.database import database_connection
from app.domain.model_usage.sol_policy import standard_price
from app.main import app
from tests.api.test_admin_operations import accounts, admin, login, seed_call, seed_task  # noqa: F401
from tests.domain.test_model_pricing import policy
from tests.integration.test_billing_usage import _balance, _call, _finish, _set_paid
from tests.integration.test_model_reconciliation import evidence
from tests.integration.test_model_usage import context  # noqa: F401

ROOT = '/api/v1/admin/billing'


def test_inactive_owner_history_can_only_be_reconciled_by_admin(admin, accounts, postgres_schema):
    from app.core.exceptions import StorageError
    from app.domain.model_usage.reconciliation import ModelReconciliationService
    from tests.integration.test_model_usage import usage_setup

    customer = usage_setup(postgres_schema, 'customer')
    service, owner, project, task = customer
    _set_paid(project, 450)
    call = _call(customer, 'test', cost=100)
    _finish(customer)
    with database_connection(write=True) as db:
        db.execute('UPDATE users SET active=false WHERE id=%s', (owner,))
    endpoint = ROOT + '/usage/' + call['id'] + '/reconcile'
    proof = evidence(amount=120)
    with TestClient(app) as ordinary:
        login(ordinary, accounts[-1])
        assert ordinary.post(endpoint, json=proof).status_code == 403
    with pytest.raises(StorageError):
        service.get_call(call['id'])
    with pytest.raises(StorageError):
        service.task_usage(task)
    with pytest.raises(StorageError):
        ModelReconciliationService(accounts[-1]['id']).reconcile(call['id'], proof)
    first = admin.post(endpoint, json=proof)
    assert first.status_code == 200
    assert first.json()['reconciliation_status'] == 'reconciled'
    assert admin.post(endpoint, json=proof).json() == first.json()
    assert _balance(project) == 330
    assert admin.get(ROOT + '/usage', params={'user_id': owner}).json()['usage']['actual_count'] == 1


def test_usage_and_rate_changes_authorized_auditable_and_idempotent(admin, accounts, context):
    _, owner, project, _ = context
    _set_paid(project, 450)
    body = policy().price.model_dump()
    body.update(input_micro_usd_per_million=2_000_000, tool_micro_usd=1500)
    price = admin.post(ROOT + '/prices', json=body)
    assert price.status_code == 200
    assert price.json() in admin.get(ROOT + '/prices').json()['items']
    assert admin.post(ROOT + '/prices', json=body | {'tool_micro_usd': -1}).status_code == 422
    call = _call(context, 'test', cost=100)
    _finish(context)
    assert _balance(project) == 250
    endpoint = ROOT + '/usage/' + call['id'] + '/reconcile'
    proof = evidence(amount=500)
    with TestClient(app) as ordinary:
        login(ordinary, accounts[-1])
        for path in ('/prices', '/usage', '/stats'):
            assert ordinary.get(ROOT + path).status_code == 403
        assert ordinary.post(ROOT + '/prices', json=body).status_code == 403
        assert ordinary.post(endpoint, json=proof).status_code == 403
    assert admin.post(endpoint, json=proof | {'provider_object_id': 'wrong'}).status_code == 409
    assert _balance(project) == 250
    first = admin.post(endpoint, json=proof)
    assert first.status_code == 200 and first.json()['revision'] == 1
    assert admin.post(endpoint, json=proof).json() == first.json()
    assert _balance(project) == 0
    assert admin.post(endpoint, json=evidence(amount=300, key='stale')).status_code == 409
    params = dict(user_id=owner, project_id=project, page_size=1)
    usage = admin.get(ROOT + '/usage', params=params).json()
    assert usage['total'] == 1 and len(usage['items']) == 1
    record = usage['items'][0]
    assert record['user_email'] == 'model-test@local.test'
    assert record['project_name'] == 'test'
    assert (record['provider_object_id'], record['expected_revision']) == ('response-test', 1)
    assert record['cost_status'] == 'actual' and record['price_snapshot']['version'] == price.json()['version']
    assert record['charged_micro_usd'] == 450 and record['platform_micro_usd'] == 50
    assert not admin.get(ROOT + '/usage', params=params | {'page': 2}).json()['items']
    assert not admin.get(ROOT + '/usage', params=params | {'user_id': accounts[-1]['id']}).json()['items']
    assert admin.post(endpoint, json=evidence(amount=0, revision=1, key='zero')).status_code == 200
    assert _balance(project) == 450
    with database_connection() as db:
        actors = db.execute("""SELECT reconciliation->>'operator' AS actor FROM usage_events
                            WHERE call_id=%s AND event_type='reconciliation'""", (call['id'],)).fetchall()
        assert [row['actor'] for row in actors] == [accounts[0]['id']] * 2
        assert db.execute('SELECT actor_id FROM billing_model_prices').fetchone()['actor_id'] == accounts[0]['id']
        ledger = db.execute("""SELECT delta_micro_usd FROM billing_usage_events
                              WHERE call_id=%s ORDER BY revision""", (call['id'],)).fetchall()
        assert [row['delta_micro_usd'] for row in ledger] == [200, 250, -450]


def test_live_reporting_excludes_synthetic_unknown_and_other_dates(admin, accounts, context):
    owner = accounts[-1]['id']
    project, task = seed_task(owner)
    fixture, synthetic = seed_task(owner, synthetic=True)
    with database_connection(write=True) as db:
        db.execute("""UPDATE tasks SET task_type='manuscript_writing',workflow_version='manuscript_writing_v2'
            WHERE id IN (%s,%s)""", (task, synthetic))
    seed_call(owner, project, task, provenance='openai_live', cost=2900)
    seed_call(owner, fixture, synthetic, provenance='openai_live', cost=8000)
    _call(context, cost=9000)  # No trusted admission evidence.
    _finish(context)
    result = admin.get(ROOT + '/stats').json()
    assert result['usage']['call_count'] == 1
    assert result['usage']['platform_micro_usd'] == 2900
    assert result['gross_micro_usd'] == -2900
    assert admin.get(ROOT + '/usage').json()['total'] == 3
    today = datetime.now(timezone.utc).date()
    for period in ('day', 'month'):
        params = dict(period=period, date=str(today), project_id=project)
        assert admin.get(ROOT + '/stats', params=params).json()['usage']['cost_micro_usd'] == 2900
        params.update(date=str(today - timedelta(days=40)))
        assert admin.get(ROOT + '/stats', params=params).json()['usage']['call_count'] == 0


def test_setting_a_tool_price_keeps_installed_long_context_charges(admin):
    from app.domain.model_usage.contracts import PriceSnapshot
    from app.domain.model_usage.pricing import estimate_usage
    installed = standard_price()
    prices = admin.post(ROOT + '/prices', json=installed.model_dump() | {'tool_micro_usd': 100}).json()
    del prices['tool_micro_usd']
    override = PriceSnapshot.model_validate(prices)
    usage = dict(input_tokens=300_000, output_tokens=1000,
                 input_tokens_details=dict(cached_tokens=100_000, cache_write_tokens=33_000))
    assert estimate_usage(override, usage) == estimate_usage(installed, usage)


def test_account_erasure_keeps_only_utc_project_cost_totals(admin, accounts, postgres_migration_config):
    from alembic import command
    from app.auth.service import create_user
    from app.db.database import alembic_config, migration_connection
    from app.domain.model_usage.billing import usage_totals
    from tests.api.test_account_deletion import delete
    from tests.api.test_admin_operations import PASSWORD

    target = create_user('cost-archive@local.test', PASSWORD, role='customer')
    owner = target['id']
    project, task = seed_task(owner)
    other, other_task = seed_task(owner)
    fixture, fake_task = seed_task(owner, synthetic=True)
    retained, retained_task = seed_task(accounts[-1]['id'])
    _set_paid(project)
    with database_connection(write=True) as db:
        db.execute("""UPDATE tasks SET task_type='manuscript_writing',workflow_version='manuscript_writing_v2'
            WHERE id IN (%s,%s,%s,%s)""", (task, other_task, fake_task, retained_task))
        db.execute("""UPDATE tasks SET status='succeeded',error_code=NULL WHERE id=%s""", (task,))
        db.execute("""INSERT INTO billing_tasks
            (task_id,project_id,actor_id,active,paid,opening_balance_micro_usd,opening_granted_micro_usd)
            VALUES (%s,%s,%s,false,true,500000,8000000)""", (task, project, owner))
    actual = seed_call(owner, project, task, provenance='openai_live', cost=900)
    estimate = seed_call(owner, project, task, provenance='openai_live', cost=700)
    pending = seed_call(owner, project, task, provenance='openai_live')
    seed_call(owner, other, other_task, provenance='openai_live', cost=80)
    seed_call(owner, project, task, cost=20_000)  # Unknown source.
    seed_call(owner, fixture, fake_task, provenance='openai_live', cost=40_000)
    seed_call(accounts[-1]['id'], retained, retained_task, provenance='openai_live', cost=100)
    with database_connection(write=True) as db:
        db.execute("""UPDATE model_calls SET created_at='2024-02-29T23:59:59Z'
            WHERE id IN (%s,%s)""", (actual, estimate))
        db.execute("""UPDATE model_calls SET actual_token_micro_usd=600,reconciliation_revision=1
            WHERE id=%s""", (actual,))
        db.execute("""UPDATE model_calls SET created_at='2024-03-01T00:00:00Z',usage_status='pending'
            WHERE id=%s""", (pending,))
        db.execute("""INSERT INTO billing_usage_events
            (call_id,revision,task_id,cost_micro_usd,charged_micro_usd,delta_micro_usd,cost_status,reason)
            VALUES (%s,1,%s,900,900,900,'estimated','billed'),(%s,2,%s,600,600,-300,'actual','billed')""",
            (actual, task, actual, task))

    def stats(**params):
        result = admin.get(ROOT + '/stats', params=params)
        assert result.status_code == 200
        return result.json()['usage']

    before = stats()
    assert before == dict(cost_micro_usd=1480, charged_micro_usd=600, platform_micro_usd=880,
                          actual_count=1, estimated_count=3, pending_count=1, call_count=5)
    february = dict(project_id=project, period='month', date='2024-02-01')
    assert stats(**february)['call_count'] == 2
    # The erasure function can still decline an account after its archive
    # has been prepared. The surrounding transaction must undo both changes.
    with database_connection(write=True) as db:
        db.execute("UPDATE tasks SET status='running',error_code=NULL WHERE id=%s", (other_task,))
    assert delete(admin, target).status_code == 409
    with database_connection(write=True) as db:
        assert not db.execute('SELECT 1 FROM billing_closed_costs').fetchone()
        db.execute("UPDATE tasks SET status='failed',error_code='test_failed' WHERE id=%s", (other_task,))
    assert stats() == before
    assert delete(admin, target).status_code == 200
    assert stats() == before
    assert stats(**february) == dict(cost_micro_usd=1300, charged_micro_usd=600, platform_micro_usd=700,
                                    actual_count=1, estimated_count=1, pending_count=0, call_count=2)
    assert stats(project_id=project, period='day', date='2024-03-01')['pending_count'] == 1
    assert stats(project_id=project, period='day', date='2024-02-28')['call_count'] == 0
    assert stats(project_id=other)['cost_micro_usd'] == 80
    assert stats(project_id=fixture)['call_count'] == 0
    assert admin.get(ROOT + '/usage').json()['total'] == 1
    assert admin.get(ROOT + '/usage', params={'project_id': project}).json()['total'] == 0
    with database_connection() as db:
        assert usage_totals(db, user_id=owner, live_only=True)['call_count'] == 0
        assert usage_totals(db, project_id=project)['call_count'] == 0
        archive = db.execute('SELECT * FROM billing_closed_costs').fetchall()
        assert len(archive) == 3
        assert set(archive[0]) == {'project_id', 'usage_day', 'cost_micro_usd', 'charged_micro_usd',
                                  'actual_count', 'estimated_count', 'pending_count'}
        assert {entry['project_id'] for entry in archive} == {project, other}
        for action in ('UPDATE', 'DELETE'):
            assert not db.execute("SELECT has_table_privilege(current_user,'billing_closed_costs',%s) AS allowed",
                                  (action,)).fetchone()['allowed']
    with pytest.raises(RuntimeError, match='Billing history'):
        with migration_connection(config=postgres_migration_config) as db:
            settings = alembic_config()
            settings.attributes.update(connection=db.raw_connection, database_config=postgres_migration_config)
            command.downgrade(settings, '0099_project_billing')
