"""Paid-project HTTP, queue, publication and cache tests with injected responses."""
import pytest
from app.auth.service import create_user
from app.db.database import database_connection
from app.domain.model_usage.billing import save_price, usage_totals
from app.domain.tasks.service import TaskService
from tests.api.test_analysis import client  # noqa: F401
from tests.api.test_boxplot import cloud  # noqa: F401
from tests.api.test_reader_report_narratives import reader_policy  # noqa: F401
from tests.helpers.tasks import boxplot_task_input, task_owner
from tests.integration.test_billing_usage import _balance, _set_paid, _topup, _usage
from tests.integration.test_explanations import writer  # noqa: F401


def _synthetic_plot_statistics(monkeypatch):
    """Fixture the tiny known input set as cache hits. This test does not exercise the Linux sandbox."""
    from time import monotonic
    from app.domain import fixed_statistics
    from app.domain.regression import bounded, runner

    fixtures = {(kind, row): runner.compute_request(dict(task_type=kind, rows=list(row), selection={}))
                for kind in ('descriptive', 'boxplot_series') for row in ((1, 2, 0), (1, 2), (0,))}

    def cached(kind, rows, selection, **options):
        assert not selection
        value = fixtures[kind, tuple(rows)]
        bounded._record(monotonic(), len(str(rows)), len(str(value)), 30, True)
        return value.copy()

    monkeypatch.setattr(fixed_statistics, 'compute_bounded', cached)
    monkeypatch.setattr(bounded, 'compute_bounded', cached)


def _paid_plot(client, monkeypatch):
    from tests.domain.test_plot_policy import execution_policy
    from tests.integration.test_boxplot_execution import SyntheticPlotProvider
    _synthetic_plot_statistics(monkeypatch)
    project, request, _, result = boxplot_task_input(client)
    _set_paid(project, 202)
    admin = create_user('billing-plot@local.test', 'safe-test-password-2026', role='admin')['id']
    policy = execution_policy()
    policy['policy']['model'] = policy['policy']['price']['model'] = 'test-plot'
    with database_connection(write=True) as db:
        save_price(db, admin, {**policy['policy']['price'], 'tool_micro_usd': 25})
    tasks = TaskService(task_owner(client))
    task, created = tasks.create(project, request, idempotency_key='charged-plot', boxplot_policy=policy)
    assert created
    assert not tasks.create(project, request, idempotency_key='charged-plot')[1]
    provider = SyntheticPlotProvider(result)
    provider.source_kind = 'synthetic_fixture'
    return project, request, tasks, task, policy, provider


def test_plot_freeze_after_container_preserves_tool_cost_without_upload(client, monkeypatch):
    from app.domain.model_usage.reconciliation import ModelReconciliationService
    from tests.integration.test_boxplot_execution import run
    from tests.integration.test_model_reconciliation import evidence
    project, _, _, task, _, provider = _paid_plot(client, monkeypatch)
    pending = run(task, provider)
    assert provider.posts == ['container']
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET frozen=true WHERE project_id=%s', (project,))
    stopped = run(pending, provider)
    assert (stopped['status'], stopped['error_code']) == ('failed', 'billing_frozen')
    assert provider.posts == ['container'] and _balance(project) == 202
    totals, calls = _usage(project)
    assert totals['cost_micro_usd'] == totals['platform_micro_usd'] == 25
    call, = calls.values()
    assert call['status'] == 'failed' and call['provider_object_id'] is None
    assert call['cost_status'] == 'estimated' and call['estimated_cost_micro_usd'] == 25
    proof = {**evidence('tool', 27), 'provider_object_id': call['tool_object_id']}
    receipt = ModelReconciliationService(call['user_id']).reconcile(call['call_id'], proof)
    assert receipt['reconciliation_status'] == 'reconciled'
    totals, calls = _usage(project)
    assert totals['actual_count'] == 1 and totals['pending_count'] == 0
    assert totals['cost_micro_usd'] == totals['platform_micro_usd'] == 27
    assert calls[call['call_id']]['actual_token_micro_usd'] is None and _balance(project) == 202


def test_boxplot_unfreeze_requires_proof_before_accepting_a_fresh_submission(client, monkeypatch):
    from tests.integration.test_boxplot_execution import run
    from tests.queue.external_confirmation import confirm
    project, request, _, task, policy, provider = _paid_plot(client, monkeypatch)
    pending = run(task, provider)
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET frozen=true WHERE project_id=%s', (project,))
    failed = run(pending, provider)
    assert failed['error_code'] == 'billing_frozen'
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET frozen=false WHERE project_id=%s', (project,))
    url = f'/api/v1/projects/{project}/files/{request.file_id}/analysis-runs/{request.analysis_run_id}/boxplot'
    root = '/api/v1/tasks/' + task['id']
    workspace = client.get(root + '/workspace')
    assert workspace.status_code == 200 and 'retry' not in workspace.json()['allowed_actions']
    assert client.post(root + '/retry', json={'expected_revision': failed['revision']}).status_code == 409
    monkeypatch.setattr('app.domain.plot_policy.get_execution_policy', lambda **kwargs: policy)
    body = dict(expected_revision=request.expected_revision, expected_predecessor_id=task['id'],
                expected_predecessor_revision=failed['revision'], retry=True, external_processing=confirm(client, url))
    headers = {'Idempotency-Key': 'new-approved-plot'}
    assert client.post(url, json={**body, 'expected_predecessor_revision': 1}, headers=headers).status_code == 409
    # A failed local task by itself does not rule out an in-flight remote request.
    def set_phase(phase):
        with database_connection(write=True) as db:
            db.execute("""UPDATE model_calls SET provider_state=jsonb_set(
                provider_state,'{phase}',to_jsonb(%s::text)) WHERE task_id=%s""", (phase, task['id']))

    set_phase('response_creating')
    assert client.post(url, json=body, headers=headers).status_code == 409
    set_phase('container_ready')
    accepted = client.post(url, json=body, headers=headers)
    assert accepted.status_code == 202 and accepted.json()['task']['id'] != task['id']
    assert client.post(url, json=body, headers=headers).json()['task']['id'] == accepted.json()['task']['id']
    assert _balance(project) == 202 and provider.posts == ['container']


@pytest.mark.parametrize('upload_first', [False, True], ids=['container', 'file'])
def test_workbench_unfreeze_regenerates_same_version_with_new_intent(client, monkeypatch, upload_first):
    from app.core.exceptions import StorageError
    from app.domain.figure_workbench.contracts import GenerateFigure
    from app.domain.figure_workbench.execution import run_figure_workbench_task
    from app.domain.figure_workbench.tasks import submit
    from tests.domain.test_plot_policy import execution_policy
    from tests.integration import test_batch05_figure_execution as figures

    source = figures.source

    def paid_source(client):
        store, project, result = source(client)
        _set_paid(project, 202)
        admin = create_user('workbench-price@local.test', 'safe-test-password-2026', role='admin')['id']
        price = execution_policy()['policy']['price']
        with database_connection(write=True) as db:
            save_price(db, admin, {**price, 'model': 'test-plot', 'tool_micro_usd': 25})
        return store, project, result

    monkeypatch.setattr(figures, 'source', paid_source)
    store, project, result, vid, task = figures.queued_figure(client, monkeypatch)
    args = project, result['file_id'], result['id'], vid
    preview = store.external_preview(*args)
    external = dict(confirmed=True, payload_sha256=preview['payload_sha256'])

    def generate(key):
        return submit(store, *args, GenerateFigure(idempotency_key=key, external_processing=external))['task']

    def run(current, provider):
        return run_figure_workbench_task(current['id'], current['revision'], provider_factory=lambda: provider)

    provider = figures.IndependentLineProvider(result, pending=False)
    create = provider.create_container
    provider.create_container = lambda **kw: {**create(**kw), 'container_id': 'cntr_beforefreeze'}
    current = run(task, provider)
    if upload_first:
        current = run(current, provider)
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET frozen=true WHERE project_id=%s', (project,))
    stopped = run(current, provider)
    assert (stopped['status'], stopped['error_code']) == ('failed', 'billing_frozen')
    assert provider.posts == (['container', 'upload'] if upload_first else ['container'])
    assert _balance(project) == 202 and _usage(project)[0]['platform_micro_usd'] == 25
    with pytest.raises(StorageError):
        generate('fresh-figure')
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET frozen=false WHERE project_id=%s', (project,))
    assert generate('new-figure')['id'] == task['id']
    fresh = generate('fresh-figure')
    assert fresh['status'] == 'queued' and fresh['id'] != task['id']
    assert generate('fresh-figure')['id'] == fresh['id']
    replacement = figures.IndependentLineProvider(result, pending=False)
    for _ in range(5):
        fresh = run(fresh, replacement)
        if fresh['status'] in ('failed', 'succeeded'):
            break
    assert fresh['status'] == 'succeeded'
    assert replacement.posts == ['container', 'upload', 'response']
    totals, calls = _usage(project)
    assert totals['call_count'] == 2 and totals['platform_micro_usd'] >= 25
    assert 202 - _balance(project) == totals['charged_micro_usd'] > 0
    assert next(c for c in calls.values() if c['task_id'] == task['id'])['charged_micro_usd'] == 0


@pytest.mark.parametrize('code', [404, 410])
def test_expired_upload_reconciles_only_the_created_container(client, monkeypatch, code):
    from app.adapters.models.openai_responses import ModelProviderError
    from app.core.exceptions import StorageError
    from app.domain.model_usage.reconciliation import ModelReconciliationService
    from app.domain.model_usage.service import ModelUsageService
    from tests.integration.test_boxplot_execution import run
    from tests.integration.test_model_reconciliation import evidence
    from tests.integration.test_model_usage import response
    from tests.api.test_plot_tasks import post
    project, request, _, task, policy, provider = _paid_plot(client, monkeypatch)
    pending = run(task, provider)

    def expired(**kwargs):
        provider.posts.append('upload')
        raise ModelProviderError('plot_container_expired', status_code=code)

    provider.upload_input = expired
    stopped = run(pending, provider)
    assert (stopped['status'], stopped['error_code']) == ('failed', 'plot_container_expired')
    assert provider.posts == ['container', 'upload']
    call, = _usage(project)[1].values()
    proof = {**evidence('tool', 27), 'provider_object_id': call['tool_object_id']}
    service = ModelReconciliationService(call['user_id'])
    saved = service.inspect(call['call_id'])
    assert saved['provider_state']['upload_status_code'] == code and not saved['provider_response_id']
    with pytest.raises(StorageError) as invalid:
        response(ModelUsageService(call['user_id']), {'id': call['call_id']}, model='test-plot')
    assert invalid.value.code == 'model_call_transition_invalid'
    receipt = service.reconcile(call['call_id'], proof)
    assert receipt['reconciliation_status'] == 'reconciled'
    assert service.reconcile(call['call_id'], proof) == receipt
    assert call['cost_status'] == 'estimated' and call['estimated_cost_micro_usd'] == 25
    totals, calls = _usage(project)
    assert totals['actual_count'] == 1 and totals['pending_count'] == 0
    assert totals['cost_micro_usd'] == totals['platform_micro_usd'] == 27
    assert calls[call['call_id']]['actual_token_micro_usd'] is None and _balance(project) == 202

    # Only an explicit new intent can replace the expired attempt, once per key.
    monkeypatch.setattr('app.domain.plot_policy.get_execution_policy', lambda **kwargs: policy)
    url = f'/api/v1/projects/{project}/files/{request.file_id}/analysis-runs/{request.analysis_run_id}/boxplot'
    retry = dict(expected_revision=request.expected_revision, expected_predecessor_id=task['id'],
                 expected_predecessor_revision=stopped['revision'], retry=True, idempotency_key='refresh-expired-plot')
    replacement = post(client, url, **retry)
    assert replacement.status_code == 202 and replacement.json()['task']['id'] != task['id']
    assert post(client, url, **retry).json()['task']['id'] == replacement.json()['task']['id']
    assert _balance(project) == 202 and provider.posts == ['container', 'upload']


def test_unconfirmed_upload_does_not_settle_as_tool_only(client, monkeypatch):
    from app.adapters.models.openai_responses import ModelProviderError
    from app.core.exceptions import StorageError
    from app.domain.model_usage.reconciliation import ModelReconciliationService
    from tests.integration.test_boxplot_execution import run
    from tests.integration.test_model_reconciliation import evidence
    project, _, _, task, _, provider = _paid_plot(client, monkeypatch)
    pending = run(task, provider)

    def uncertain(**kwargs):
        provider.posts.append('upload')
        raise ModelProviderError('plot_container_expired', status_code=503)

    provider.upload_input = uncertain
    waiting = run(pending, provider)
    assert waiting['status'] == 'waiting_confirmation' and waiting['reason_code'] == 'submission_unknown'
    assert run(waiting, provider) is None and provider.posts == ['container', 'upload']
    totals, calls = _usage(project)
    call, = calls.values()
    assert totals['pending_count'] == 1 and totals['cost_micro_usd'] == 25
    service = ModelReconciliationService(call['user_id'])
    proof = {**evidence('tool', 27), 'provider_object_id': call['tool_object_id']}
    with pytest.raises(StorageError) as invalid:
        service.reconcile(call['call_id'], proof)
    assert invalid.value.code == 'model_reconciliation_transition_invalid' and _balance(project) == 202


def test_disabled_during_container_post_keeps_receipt_without_more_network(client, monkeypatch):
    from tests.integration.test_boxplot_execution import run
    project, _, _, task, _, provider = _paid_plot(client, monkeypatch)
    owner = task_owner(client)

    def disable(phase):
        assert phase == 'container'
        with database_connection(write=True) as db:
            db.execute('UPDATE users SET active=false WHERE id=%s', (owner,))

    provider.on_post = disable
    pending = run(task, provider)
    totals, calls = _usage(project)
    call, = calls.values()
    assert call['tool_object_id'] and totals['cost_micro_usd'] == 25
    if pending and pending['status'] == 'running':
        run(pending, provider)
    assert provider.posts == ['container'] and not provider.gets
    assert _balance(project) == 202


def test_explanation_freeze_after_queue_does_not_wait_for_lease_expiry(client, cloud, writer, monkeypatch):
    from app.domain.tasks.explanation_execution import run_explanation_task
    from tests.integration.test_explanations import ready
    from tests.queue.external_confirmation import confirm
    _synthetic_plot_statistics(monkeypatch)
    base, _, _, figure, url = ready(client)
    project = base.split('/')[4]
    _set_paid(project, 120)
    body = dict(figure_id=figure['id'], expected_revision=figure['setup_revision'],
                external_processing=confirm(client, url))
    response = client.post(url, json=body, headers={'Idempotency-Key': 'freeze-before-explanation'})
    assert response.status_code == 202
    task = response.json()['task']
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET frozen=true WHERE project_id=%s', (project,))
    stopped = run_explanation_task(task['id'], task['revision'])
    assert stopped and (stopped['status'], stopped['error_code']) == ('failed', 'billing_frozen')
    assert not writer.calls and _balance(project) == 120
    assert _usage(project)[0]['call_count'] == 0


def test_plot_slices_one_container_charge_and_zero_balance_cache(client, monkeypatch):
    from tests.integration.test_boxplot_execution import run, until_response
    project, request, tasks, task, policy, provider = _paid_plot(client, monkeypatch)
    pending = until_response(task, provider)
    assert pending['status'] == 'running'
    assert _balance(project) == 202
    provider.pending = False
    assert run(pending, provider)['status'] == 'succeeded'
    assert _balance(project) == 0
    totals, _ = _usage(project)
    assert (totals['cost_micro_usd'], totals['charged_micro_usd'], totals['platform_micro_usd']) == (225, 202, 23)
    cached, created = tasks.create(project, request, idempotency_key='cached-plot', boxplot_policy=policy)
    assert created and run(cached, provider)['status'] == 'succeeded'
    assert provider.posts == ['container', 'upload', 'response']
    assert _usage(project)[0] == totals
    with database_connection() as db:
        assert usage_totals(db, project_id=project, live_only=True)['call_count'] == 0


def test_rejected_manual_payment_blocks_queued_writing_but_not_saved_receipt_reads():
    from collections import defaultdict
    from app.domain.manuscript_writing.execution import run_manuscript_writing_task
    from tests.integration.test_billing_writing_live import _prepare
    from tests.integration.test_customer_sci_to_word import SciFixtureProvider
    from tests.helpers.billing import B, act, ok, signed_in

    customer, admin = signed_in('customer'), signed_in('admin')
    project, task, path, material = _prepare(customer)
    order = ok(customer.get(B + '/orders'))['items'][0]
    provider = SciFixtureProvider(defaultdict(lambda: dict(text='Fictional classroom example.')), pending=True)
    ok(act(admin, order, 'reject', True, reason='manual payment not received'))
    stopped = run_manuscript_writing_task(task['id'], task['revision'], provider=provider)
    assert (stopped['status'], stopped['error_code']) == ('failed', 'billing_frozen')
    assert not provider.posts and _usage(project)[0]['call_count'] == 0
    assert _balance(project) == 8_000_000
    ok(act(admin, order, 'restore', True, reason='payment investigation reopened'))
    queued = ok(customer.post(path, json=material, headers={'Idempotency-Key': 'write-restored'}), 202)['task']
    waiting = run_manuscript_writing_task(queued['id'], queued['revision'], provider=provider)
    assert waiting['status'] == 'running' and len(provider.posts) == 1
    ok(act(admin, order, 'reject', True, reason='manual payment not received'))
    provider.pending = False
    finished = run_manuscript_writing_task(queued['id'], waiting['revision'], provider=provider)
    assert finished['status'] == 'succeeded'
    assert len(provider.gets) == len(provider.posts) == 1
    totals, _ = _usage(project)
    assert totals['call_count'] == 1 and totals['charged_micro_usd'] == 8_000_000 - _balance(project) > 0
    assert ok(customer.get(B + '/projects/' + project))['frozen']


def test_writing_deferred_response_then_deliberate_regeneration(client):
    from app.domain.manuscript_writing.execution import run_manuscript_writing_task
    from tests.api.test_literature_evidence import post
    from tests.api.test_manuscript_writing_live import LiveFixture, authorize, preview, request_v2

    class Writer(LiveFixture):
        def receipt(self):
            receipt = super().receipt()
            receipt['usage']['input_tokens_details']['cache_write_tokens'] = 0
            return receipt

    root, bundle = preview(client)
    project = root.split('/')[4]
    _set_paid(project, 1200)
    _, auth = authorize(client, root, bundle)
    body = request_v2(bundle, auth)
    url = root + '/writing-requests'
    task = post(client, url, body, 'writing-paid').json()['task']
    provider = Writer(pending=True)
    pending = run_manuscript_writing_task(task['id'], task['revision'], provider=provider)
    assert pending['status'] == 'running' and _balance(project) == 1200
    provider.pending = False
    assert run_manuscript_writing_task(task['id'], pending['revision'], provider=provider)['status'] == 'succeeded'
    assert _balance(project) == 0
    assert post(client, url, body, 'writing-paid').json()['task']['id'] == task['id']
    assert post(client, url, body, 'writing-redo').status_code == 409
    _topup(project)
    next_task = post(client, url, body, 'writing-redo').json()['task']
    assert next_task['id'] != task['id']
    second = Writer()
    assert run_manuscript_writing_task(next_task['id'], next_task['revision'], provider=second)['status'] == 'succeeded'
    assert _balance(project) == 5_000_000 - 1200
    assert _usage(project)[0]['charged_micro_usd'] == 2400
    assert len(provider.posts) == len(provider.gets) == len(second.posts) == 1


def test_report_invalid_output_free_fresh_attempt_charged_reuse_free(client, reader_policy):
    from tests.api.test_reader_report_narratives import (
        Fixture, narrative_fixture, queue_narrative, report_request, worker,
    )

    class Reader(Fixture):
        def receipt(self, policy):
            receipt = super().receipt(policy)
            receipt['usage']['input_tokens_details'] = dict(cached_tokens=0, cache_write_tokens=0)
            return receipt

    endpoint, report = report_request(client)
    project = endpoint.split('/')[4]
    _set_paid(project, 40)
    request, queued = queue_narrative(client, endpoint, report)
    invalid = Reader({'narrative': {'abstract': 'Incomplete response'}, 'figures': []})
    assert worker(queued, invalid)['status'] == 'failed'
    assert _balance(project) == 40
    replacement = client.post(endpoint, json=request, headers={'Idempotency-Key': 'regenerate'})
    assert replacement.status_code == 202
    assert worker(replacement.json(), Reader(narrative_fixture()))['status'] == 'succeeded'
    assert _balance(project) == 0
    saved = client.post(endpoint, json=request, headers={'Idempotency-Key': 'cache-hit'})
    assert saved.status_code == 200 and saved.json()['id'] == replacement.json()['id']
    totals, _ = _usage(project)
    assert totals['call_count'] == 2 and totals['charged_micro_usd'] == totals['platform_micro_usd'] == 40


def test_paid_customer_thesis_chapters_corrections_and_later_topup(monkeypatch):
    from pathlib import Path
    from app.domain.manuscript_writing.execution import run_manuscript_writing_task
    from app.domain.tasks.execution import run_task
    from tests.api.test_customer_project_types import project_body
    from tests.api.test_customer_thesis_permissions import bind
    from tests.api.test_manuscript_writing_live import request_v2
    from tests.integration.test_customer_thesis_to_word import (
        ChapterFixture, observed_records, parse_template, request, start_template, synthetic_layout_cache,
        template_confirmation, thesis_request, upload_illustration,
    )
    from tests.helpers.billing import A, B, P, act, draft, ok, order, signed_in

    class Chapter(ChapterFixture):
        reject_posts = {2}

        def receipt(self):
            receipt = super().receipt()
            receipt['usage']['input_tokens_details'] = dict(cached_tokens=0, cache_write_tokens=0)
            return receipt

    monkeypatch.setenv('PAPERASSIST_SKILL_WORKFLOWS', 'thesis_initial_draft')
    monkeypatch.setenv('PAPERASSIST_SKILLS_DIR', str(Path(__file__).resolve().parents[3] / 'SKILLS'))
    monkeypatch.setattr('app.adapters.pdf_renderer.update_layout_fields', synthetic_layout_cache)
    with signed_in('customer') as buyer, signed_in('admin') as admin:
        purchase = ok(order(buyer, draft(buyer, project_body('thesis'))))
        declared = ok(act(buyer, purchase, 'declare'))
        assert declared['grant_status'] == 'granted' and declared['project_id']
        pid = declared['project_id']
        project = P + '/' + pid
        assert _balance(pid) == 8_000_000
        ok(admin.post(f'{A}/projects/{pid}/adjust', headers={'Idempotency-Key': 'last-credit'},
                      json={'reason': 'test last credit', 'delta_micro_usd': -7_999_999}))
        template = parse_template(buyer, project, start_template(buyer, project, 'paid-chapter'))
        confirmation = request(buyer, 'POST', project + '/school-templates/' + template['id'] + '/confirm',
                               status=201, key='confirm', json=template_confirmation(template))
        profile = bind(buyer, project, confirmation, 0)
        sources, _ = upload_illustration(buyer, project)
        observed, _ = observed_records(buyer, project)
        versions = request(buyer, 'GET', project + f"/files/{observed['file_id']}/document-versions")
        sources.append(observed | dict(kind='document_version', id=versions['items'][0]['id']))
        data = thesis_request(confirmation, profile, sources=sources, methods={'study_design': '计划整理8条示例记录。'},
                              method_source_ids={'study_design': [sources[0]['id']]})
        base = request(buyer, 'POST', project + '/manuscripts', status=201, key='plan', json=data)
        assert run_task(base['versions'][0]['task_id'], 1)['status'] == 'succeeded'
        path = project + '/manuscripts/' + base['id']
        selection = dict(schema_version=3, base_revision=1, mode='full_draft', output_language='zh-CN',
                         document_context_version='selected-text-v1', selected_source_ids=[s['id'] for s in sources],
                         selected_evidence_ids=[])
        bundle = request(buyer, 'POST', path + '/writing-previews', status=201, key='preview', json=selection)
        reference = dict(bundle_id=bundle['id'], bundle_sha256=bundle['bundle_sha256'])
        auth = request(buyer, 'POST', project + '/writing-authorizations', status=201, key='allow', json=dict(
            schema_version=2, confirmed=True, tasks=[dict(logical_task_id='task-0', bundles=[reference])]))
        assert _balance(pid) == 1 and _usage(pid)[0]['call_count'] == 0
        task = request(buyer, 'POST', path + '/writing-requests', status=202, key='write',
                       json=request_v2(bundle, auth))['task']
        provider = Chapter()
        for _ in range(64):
            assert _balance(pid) == 1
            task = run_manuscript_writing_task(task['id'], task['revision'], provider=provider)
            if task['status'] != 'running':
                break
        assert task['status'] == 'succeeded' and len(provider.posts) > 3
        assert _balance(pid) == 0
        totals, usage = _usage(pid)
        assert totals['call_count'] == len(provider.posts)
        assert totals['charged_micro_usd'] == 1 and totals['cost_micro_usd'] == totals['platform_micro_usd'] + 1
        assert {'invalid', 'correction', 'overrun'} == {call['reason'] for call in usage.values()}
        assert ok(buyer.get(B + '/projects/' + pid))['remaining_percent'] == 0
        assert ok(buyer.get(path + '/writing-requests/' + task['id'] + '/draft-reader?revision=1'))['draft']
        extra = ok(order(buyer, pid, 'topup', 'stripe'))
        assert ok(act(buyer, extra, 'declare'))['project_id'] == pid
        assert _balance(pid) == 5_000_000
        assert ok(admin.get(A + '/stats'))['usage']['call_count'] == 0
