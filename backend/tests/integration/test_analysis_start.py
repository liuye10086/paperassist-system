"""Explicit start binds the chosen worksheet, checks the plan and queues one run."""
import pytest

from app.db.database import database_connection
from tests.api.test_analysis import client, selection
from tests.helpers.analysis_plan import run_plan, review_plan, decide_plan, prepared_sample
from tests.integration.test_dataset_preparation import create_preparation, run, review, decide, decision
from tests.integration.test_research_plan import research
from tests.test_batch09_research_flow import decision as plan_decision


def clean_sheet(client):
    base, file, _, request, task = create_preparation(
        client, rows=[['读数'], [1], [2], [3], [4]])
    run(task)
    recipe = request['recipe']
    recipe['fields'][0]['unit'] = dict(status='confirmed', value='mg/L')
    revised = decide(client, task, decision(review(client, task), 'revise', recipe), 'unit')
    run(revised.json())
    approved = decide(client, task, decision(review(client, task)), 'publish')
    assert run(approved.json())['status'] == 'succeeded'
    return base, file, review(client, task)['result']


def start(client, sample, **changes):
    base, file, prepared = sample
    body = dict(schema_version=5, input_kind='data', file_id=file['id'], dataset_id=prepared['id'],
                expected_setup_revision=0, run_after_check=True, selection=selection(group_column=None),
                research_request=research())
    body.update(changes)
    response = client.post(base+'/analysis-plans', json=body, headers={'Idempotency-Key': 'start'})
    assert response.status_code == 202, response.text
    return response.json(), body


def test_clean_start_has_one_audited_plan_and_one_bound_run(client):
    sample = clean_sheet(client)
    base = sample[0]
    task, body = start(client, sample)
    replay = client.post(base+'/analysis-plans', json=body, headers={'Idempotency-Key': 'another-tab'})
    assert replay.status_code == 200 and replay.json()['id'] == task['id']
    checked = run_plan(task)
    assert checked['status'] == 'queued', checked
    assert run_plan(checked)['status'] == 'succeeded'
    plan = review_plan(client, task)['result']
    assert plan['source']['dataset_id'] == sample[2]['id'] and plan['source_resolution']['confirmed']
    assert not plan['resolutions'] and plan['research_request'] == body['research_request']
    state = client.get(base+'/analysis-result').json()
    compute = state['active_task']
    assert compute['status'] == 'queued' and compute['input_version']['analysis_plan_id'] == plan['id']
    assert compute['input_version']['output_language'] == 'en'
    followed = review_plan(client, task)
    assert followed['statistics_task']['id'] == compute['id']
    assert followed['statistics_task']['input_version']['analysis_plan_id'] == plan['id']
    again = client.post(base+'/analysis-runs', json={'expected_revision': 1, 'idempotency_key': 'second'})
    assert again.json()['id'] == compute['id']
    repeat = client.post(base+'/analysis-plans', json={**body, 'expected_setup_revision': 1},
                         headers={'Idempotency-Key': 'refresh'})
    assert repeat.json()['id'] == task['id']
    with database_connection() as db:
        assert db.execute("SELECT count(*) AS n FROM tasks WHERE task_type='statistics_compute'").fetchone()['n'] == 1
        assert db.execute("SELECT count(*) AS n FROM analysis_plan_decisions WHERE operation='approve'").fetchone()['n'] == 1


def unlabelled_sheet(client, extra_rows=()):
    rows = [['读数', '分组'], [1, 'A'], [2, 'A'], [3, 'B'], [4, 'B'], *extra_rows]
    base, file, _, _, task = create_preparation(client, rows=rows)
    assert run(task)['status'] == 'waiting_confirmation'
    approved = decide(client, task, decision(review(client, task)))
    assert run(approved.json())['status'] == 'succeeded'
    return base, file, review(client, task)['result']


def test_start_preserves_unknown_units_in_the_approval_and_queues_once(client):
    sample = unlabelled_sheet(client)
    task, body = start(client, sample, selection=selection(unit=''))
    checked = run_plan(task)
    assert checked['status'] == 'queued', checked
    assert run_plan(checked)['status'] == 'succeeded'
    view = review_plan(client, task)
    expected = {'unit_unconfirmed:A': 'unknown', 'unit_unconfirmed:B': 'unknown'}
    assert view['result']['resolutions'] == expected
    assert view['result']['selection'] == body['selection']
    assert view['statistics_task']['input_version']['analysis_plan_id'] == view['result']['id']
    with database_connection() as db:
        approvals = db.execute("SELECT request_json FROM analysis_plan_decisions WHERE task_id=%s AND operation='approve'",
                               (task['id'],)).fetchall()
        assert [row['request_json']['resolutions'] for row in approvals] == [expected]
        assert db.execute("SELECT count(*) AS n FROM tasks WHERE task_type='statistics_compute'").fetchone()['n'] == 1


@pytest.mark.parametrize('execute,unit,extra_rows,expected', [
    (False, '', [], 'unknown'),
    (True, 'mg/L', [], 'declare_label'),
    (True, '', [[100, 'B']], 'retain'),
    (True, '', [[None, 'B']], 'exclude_selected_missing'),
])
def test_unknown_units_do_not_authorize_other_choices_or_save_only(client, execute, unit, extra_rows, expected):
    sample = unlabelled_sheet(client, extra_rows)
    task, _ = start(client, sample, selection=selection(unit=unit), run_after_check=execute, bind_selected_source=True)
    assert run_plan(task)['status'] == 'waiting_confirmation'
    view = review_plan(client, task)
    issues = view['check']['data_check']['issues']
    assert any(i['code'] == 'unit_unconfirmed' and i['allowed_resolutions'] == ['unknown'] for i in issues)
    assert any(i['allowed_resolutions'] == [expected] for i in issues)
    assert not view['resolutions'] and not view['result'] and not view['statistics_task']
    assert client.get(sample[0]+'/analysis-setup').json() is None


def test_start_cannot_treat_a_conflicting_prepared_unit_as_unknown(client):
    sample = clean_sheet(client)
    task, _ = start(client, sample, selection=selection(group_column=None, unit=''))
    assert run_plan(task)['status'] == 'waiting_confirmation'
    view = review_plan(client, task)
    assert any(i['code'] == 'unit_conflict' and i['severity'] == 'blocking'
               for i in view['check']['data_check']['issues'])
    assert not view['resolutions'] and not view['result'] and not view['statistics_task']


def test_start_keeps_scientific_choices_and_runs_after_resolution(client):
    sample = prepared_sample(client)
    task, _ = start(client, sample, selection=selection(numeric_column='D', group_column='C', unit='mg'))
    assert run_plan(task)['status'] == 'waiting_confirmation'
    view = review_plan(client, task)
    assert any(i['code'] == 'selected_missing' for i in view['check']['data_check']['issues'])
    assert client.get(sample[0]+'/analysis-setup').json() is None
    approval = plan_decision(view)
    assert decide_plan(client, task, {**approval, 'resolutions': {}}, 'blind').status_code == 422
    approved = decide_plan(client, task, {**approval, 'run_after_publish': True}, 'resolve')
    assert approved.status_code == 202, approved.text
    assert run_plan(approved.json())['status'] == 'succeeded'
    assert client.get(sample[0]+'/analysis-result').json()['active_task']['status'] == 'queued'


def test_start_never_invents_research_declarations(client):
    sample = prepared_sample(client)
    task, _ = start(client, sample, research_request=research(observation_structure='unknown'))
    assert run_plan(task)['status'] == 'waiting_input'
    view = review_plan(client, task)
    assert view['check']['research_missing'] == ['observation_structure']
    assert view['result'] is None and view['check']['data_check'] is None
    assert decide_plan(client, task, plan_decision(view), 'early').status_code == 409


def test_raw_descriptive_start_reuses_setup_and_never_skips_a_prepared_plan(client):
    base, _, raw, _, _ = create_preparation(client)
    body = {**selection(), 'dataset_id': raw['id'], 'expected_revision': 0, 'run_after_save': True}
    response = client.put(base+'/analysis-setup', json=body)
    assert response.status_code == 200 and response.json()['revision'] == 1
    queued = client.get(base+'/analysis-result').json()['active_task']
    assert queued['status'] == 'queued' and queued['input_version']['setup_revision'] == 1
    assert client.put(base+'/analysis-setup', json={**body, 'expected_revision': 1}).json() == response.json()
    assert client.get(base+'/analysis-result').json()['active_task']['id'] == queued['id']
    assert client.put(base+'/analysis-setup', json={**body, 'unit': 'kg'}).status_code == 409


def test_prepared_source_requires_a_plan_even_when_submit_and_run_are_combined(client):
    base, _, prepared = clean_sheet(client)
    body = {**selection(group_column=None), 'dataset_id': prepared['id'], 'expected_revision': 0,
            'run_after_save': True}
    response = client.put(base+'/analysis-setup', json=body)
    assert response.status_code == 409 and response.json()['detail']['code'] == 'analysis_plan_required'
    assert client.get(base+'/analysis-setup').json() is None


def test_restarting_failed_raw_run_preserves_setup_and_queues_once(client, monkeypatch):
    from app.domain.regression.common import NumericError
    from app.domain.statistics_execution.execution import run_statistics_task
    base, _, raw, _, preparation = create_preparation(client)
    assert run(preparation)['status'] == 'waiting_confirmation'
    body = {**selection(), 'dataset_id': raw['id'], 'expected_revision': 0, 'run_after_save': True}
    first = client.put(base+'/analysis-setup', json=body).json()
    queued = client.get(base+'/analysis-result').json()['active_task']

    def timeout(*args, **kwargs):
        raise NumericError('numeric_timeout', 'bounded timeout')

    with monkeypatch.context() as patch:
        patch.setattr('app.domain.descriptive.execute', timeout)
        assert run_statistics_task(queued['id'], queued['revision'])['status'] == 'failed'
    for _ in range(2):
        assert client.put(base+'/analysis-setup', json={**body, 'expected_revision': 1}).json() == first
    retry = client.get(base+'/analysis-result').json()['active_task']
    assert retry['id'] != queued['id'] and retry['status'] == 'queued'
    with database_connection() as db:
        assert db.execute("SELECT count(*) AS n FROM tasks WHERE task_type='statistics_compute'").fetchone()['n'] == 2


def test_scientific_check_runs_once_per_plan_node(client, monkeypatch):
    from app.domain.analysis_plan import requirements
    sample = clean_sheet(client)
    task, _ = start(client, sample)
    calls = []
    original = requirements.requirement_check

    def count(*args, **kwargs):
        calls.append(kwargs.get('schema_version'))
        return original(*args, **kwargs)

    monkeypatch.setattr(requirements, 'requirement_check', count)
    monkeypatch.setattr('app.domain.analysis_plan.requirements_service.requirement_check', count)
    checked = run_plan(task)
    assert checked['status'] == 'queued'
    assert run_plan(checked)['status'] == 'succeeded'
    assert calls == [5, 5]


def test_replayed_statistics_recovery_does_not_queue_or_charge_twice(client):
    from app.adapters.task_execution_store import TaskExecutionStore
    sample = clean_sheet(client)
    plan, _ = start(client, sample)
    verified = run_plan(plan)
    assert verified['status'] == 'queued'
    assert run_plan(verified)['status'] == 'succeeded'
    queued = client.get(sample[0]+'/analysis-result').json()['active_task']
    worker = TaskExecutionStore()
    failed = worker.fail(worker.claim(queued['id'], queued['revision']), 'storage_unavailable')
    path = '/api/v1/tasks/'+queued['id']+'/retry'
    payload = {'expected_revision':failed['revision']}
    first = client.post(path, json=payload)
    assert first.status_code == 202 and first.json()['status']=='queued', first.text
    replay = client.post(path, json=payload)
    assert replay.status_code == 202 and replay.json()==first.json(), replay.text
    stale = client.post(path, json={'expected_revision':queued['revision']})
    assert stale.status_code == 409 and stale.json()['detail']['code']=='task_revision_conflict'
    with database_connection() as db:
        assert db.execute("SELECT count(*) AS n FROM task_events WHERE task_id=%s AND event_type='requeued'",(queued['id'],)).fetchone()['n'] == 1
        assert db.execute("SELECT count(*) AS n FROM task_outbox WHERE task_id=%s AND task_revision=%s",(queued['id'],first.json()['revision'])).fetchone()['n'] == 1


def test_dataset_scoped_history_is_lightweight_and_keeps_current_question_across_pages(client, monkeypatch):
    from app.domain.analysis_plan.service import AnalysisPlanService

    sample = clean_sheet(client)
    base = sample[0]
    task, body = start(client, sample)
    assert run_plan(run_plan(task))['status'] == 'succeeded'
    published = review_plan(client, task)['result']

    def forbid_full_review(*args, **kwargs):
        raise AssertionError("History must not open each review or reparse its workbook")

    import app.domain.analysis_plan.service as plans
    import app.domain.dataset_analysis as datasets
    reads = []
    original = datasets.load_dataset
    def observe(*args, **kwargs):
        reads.append(args[3])
        return original(*args, **kwargs)
    monkeypatch.setattr(datasets, 'load_dataset', observe)
    monkeypatch.setattr(plans, 'load_dataset', observe)
    monkeypatch.setattr(AnalysisPlanService, 'get_task', forbid_full_review)
    def page(dataset, number=1):
        response = client.get(base+'/analysis-plans', params={'page': number, 'dataset_id': dataset})
        assert response.status_code == 200, response.text
        return response.json()

    first = page(sample[2]['id'])
    assert first['total'] == 1
    assert first['items'][0]['task']['id'] == task['id']
    assert set(first['items'][0]) == {'task', 'plan_revision'}
    assert reads == []
    setup = client.get(base+'/analysis-setup').json()
    assert setup['research_request'] == body['research_request']
    assert setup['revision'] == published['setup_revision']
    assert setup['analysis_plan']['plan_id'] == published['id']
    assert setup['source']['dataset_id'] == sample[2]['id']
    assert reads == [sample[2]['id']]
    second = page(sample[2]['id'], 2)
    assert second['items'] == [] and second['total'] == 1
    other = page('unrelated-dataset')
    assert other['total'] == 0 and other['items'] == []
    for history in (first, second, other):
        assert set(history) == {'items', 'page', 'page_size', 'total'}
        assert 'research_request' not in str(history)
    assert reads == [sample[2]['id']]
    assert client.get(base+'/analysis-setup').json() == setup
    assert reads == [sample[2]['id']] * 2
    with database_connection() as db:
        stored = db.execute('SELECT setup_json FROM analysis_setups WHERE file_id=%s',
                            (setup['file_id'],)).fetchone()
    import json
    assert 'research_request' not in json.loads(stored['setup_json'])


def test_revised_start_runs_with_its_own_explicit_intent_and_a_complete_clean_check(client):
    sample = clean_sheet(client)
    task, body = start(client, sample, research_request=research(observation_structure='unknown'))
    assert run_plan(task)['status'] == 'waiting_input'
    view = review_plan(client, task)
    decision = plan_decision(view, 'revise', selection=body['selection'], research_request=research(),
                             run_after_check=True)
    revised = decide_plan(client, task, decision, 'fill-and-run')
    assert revised.status_code == 202, revised.text
    assert decide_plan(client, task, decision, 'fill-and-run').json() == revised.json()
    checked = run_plan(revised.json())
    assert checked['status'] == 'queued', checked
    assert run_plan(checked)['status'] == 'succeeded'
    result = review_plan(client, task)
    assert result['plan_revision'] == 2
    assert result['result']['research_request'] == research()
    assert result['result']['source_resolution'] == view['source_resolution']
    assert result['statistics_task']['input_version']['analysis_plan_id'] == result['result']['id']
    with database_connection() as db:
        decisions = db.execute('SELECT operation,request_json FROM analysis_plan_decisions WHERE task_id=%s', (task['id'],)).fetchall()
        by_operation = {r['operation']:r['request_json'] for r in decisions}
        assert len(decisions) == 2 and by_operation['revise']['run_after_check'] is True
        assert by_operation['approve']['plan_revision'] == 2 and by_operation['approve']['run_after_publish'] is True


def test_revised_start_never_reuses_old_resolutions_or_implies_approval_for_an_ordinary_edit(client):
    sample = prepared_sample(client)
    task, body = start(client, sample, selection=selection(numeric_column='D', group_column='C', unit='mg'))
    assert run_plan(task)['status'] == 'waiting_confirmation'
    view = review_plan(client, task)
    assert decide_plan(client, task, {**plan_decision(view), 'run_after_check': True}, 'invalid').status_code == 422
    change = plan_decision(view, 'revise', selection=body['selection'], research_request=body['research_request'],
                           run_after_check=True)
    response = decide_plan(client, task, change, 'again')
    assert response.status_code == 202, response.text
    assert run_plan(response.json())['status'] == 'waiting_confirmation'
    view = review_plan(client, task)
    assert not view['resolutions'] and not view['statistics_task']
    assert any(i['code']=='selected_missing' for i in view['check']['data_check']['issues'])
    revise_only = plan_decision(view, 'revise', selection=body['selection'], research_request=research(question='New aim'))
    response = decide_plan(client, task, revise_only, 'only')
    assert response.status_code == 202
    assert run_plan(response.json())['status'] == 'waiting_input'
    view = review_plan(client, task)
    assert not view['source_resolution'] and not view['statistics_task']
    assert 'source_confirmation' in view['check']['research_missing']


def test_save_only_binds_the_selected_sheet_without_approving_or_running(client):
    sample = clean_sheet(client)
    task, _ = start(client, sample, run_after_check=False, bind_selected_source=True)
    assert run_plan(task)['status'] == 'waiting_confirmation'
    view = review_plan(client, task)
    assert view['source_resolution']['confirmed']
    assert sample[2]['id'] in view['source_resolution']['note']
    assert not view['run_after_check'] and not view['statistics_task'] and not view['result']
    assert client.get(sample[0]+'/analysis-setup').json() is None
