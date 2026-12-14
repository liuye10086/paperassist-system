"""The R1 governed task consumes the native context, with synthetic model output only."""
import io
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from zipfile import ZipFile

import pytest

from tests.api.test_projects import client
from tests.api.test_bio_reader_reports import service_for
from tests.api.test_bio_reader_report_annotation import parent_result, native_figure, freeze
from tests.api.test_reader_report_narratives import reader_policy, worker


@pytest.mark.parametrize('versioned', [False, True], ids=['new-report', 'exact-version-request'])
def test_native_context_shares_real_r1_binding_exports_and_offline_rebuild(client, parent_result, monkeypatch, tmp_path, versioned):
    from app.adapters.research_report_render import render_report
    from app.domain.research_results.execution import run_research_report_task
    from app.domain.research_results.reports import ResearchReportService
    from tests.helpers.research_report import sample_reader_record
    from tests.api.test_school_rule_suggestions import Fixture
    f = parent_result
    project = f['source']['project_id']
    svc = service_for(project)
    figure, png = native_figure(client, f, monkeypatch, 'export-image', 'navy')
    request = dict(title='Selected cells', language='en', selection=dict(kind='processed',
        processed_version_id=f['source']['processed_dataset_version_id'], annotation_version_id=None, figure_version_ids=[figure]))
    view, _ = svc.prepare(project, request, 'prepare-export')
    snapshot, _, payload = freeze(svc, project, view)
    report_request = view['report'] | {'title': 'Customized single-cell report'}
    report_url = f['base'] + '/research-reports'
    if versioned:
        from app.adapters.task_execution_store import TaskExecutionStore
        from app.domain.reader_reports.service import ReaderReportService

        with monkeypatch.context() as patch:
            patch.setattr(ReaderReportService, 'record_for', lambda *args: sample_reader_record(args[-1]))
            parent = client.post(report_url, json=view['report'] | {'reader_narrative_id': 'prior-narrative'},
                                 headers={'Idempotency-Key': 'prior-report'})
        assert parent.status_code == 201, parent.text
        parent = parent.json()
        repo = TaskExecutionStore()
        lease = repo.claim(parent['task_id'], parent['task']['revision'], task_type='research_report')
        repo.fail(lease, 'research_source_conflict')
        report_request.update(root_id=parent['root_id'], expected_revision=parent['revision'])
        report_url += f"/{parent['root_id']}/versions"
    endpoint = f['base'] + '/research-report-narratives'
    preview = client.post(endpoint + '/preview', json=report_request)
    assert preview.status_code == 200, preview.text
    assert preview.json()['figures'][0]['number'] == 1
    response = client.post(endpoint, json=dict(report=report_request, bundle_sha256=preview.json()['bundle_sha256'],
        confirmed_external_processing=True), headers={'Idempotency-Key': 'native-narrative'})
    assert response.status_code == 202, response.text
    queued = response.json()
    workspace = client.get('/api/v1/tasks/' + queued['task']['id'] + '/workspace')
    assert workspace.status_code == 200, workspace.text
    assert workspace.json()['artifacts']['bio_reader_report_context_id'] == view['id']
    assert workspace.json()['artifacts']['bio_reader_report_request'] == report_request
    assert workspace.json()['task']['input_version'] == queued['task']['input_version']
    sample = sample_reader_record(snapshot)
    provider = Fixture(dict(narrative=sample['narrative'], figures=[{k: v for k, v in figure.items() if k != 'caption'} for figure in sample['figures']]))
    done = worker(queued, provider)
    assert done['status'] == 'succeeded', done
    completed_workspace = client.get('/api/v1/tasks/' + queued['task']['id'] + '/workspace')
    assert completed_workspace.status_code == 200, completed_workspace.text
    assert completed_workspace.json()['artifacts']['bio_reader_report_context_id'] == view['id']
    recovered = completed_workspace.json()['artifacts']['bio_reader_report_request']
    assert len(provider.posts) == 1
    stale = client.post(report_url, json=report_request | {'title': view['title'], 'reader_narrative_id': queued['id']},
                        headers={'Idempotency-Key': 'default-title-does-not-match'})
    assert stale.status_code == 409, stale.text
    from app.core.exceptions import StorageError
    from app.domain.bio_reader_reports import exports

    monkeypatch.setattr(exports, 'PAGE_SIZE', 1)
    report_body = recovered | {'reader_narrative_id': queued['id']}
    catalog_url = f"{f['base']}/bio-reader-reports/{view['id']}/reports"

    def fail_render(_payload, _output):
        raise StorageError('research_source_conflict', 'Controlled source conflict', 422)

    failed_response = client.post(report_url, json=report_body, headers={'Idempotency-Key': 'native-report-failed'})
    assert failed_response.status_code == 201, failed_response.text
    failed = failed_response.json()
    failed_task = run_research_report_task(failed['task_id'], failed['task']['revision'], engine=fail_render,
                                           staging_directory=tmp_path / 'report')
    assert failed_task['status'] == 'failed', failed_task
    failed_workspace = client.get('/api/v1/tasks/' + failed['task_id'] + '/workspace').json()
    assert 'retry' not in failed_workspace['allowed_actions']
    failed_catalog = client.get(catalog_url).json()
    assert failed_catalog['export_state'] == 'available'
    assert [(item['id'], item['task']['status']) for item in failed_catalog['items']] == [(failed['id'], 'failed')]
    replay = client.post(report_url, json=report_body, headers={'Idempotency-Key': 'native-report-failed'})
    assert replay.status_code == 200 and replay.json()['id'] == failed['id'], replay.text

    def submit(key):
        return client.post(report_url, json=report_body, headers={'Idempotency-Key': key})

    with ThreadPoolExecutor(max_workers=2) as pool:
        submissions = list(pool.map(submit, ('native-report', 'native-report-duplicate')))
    assert sorted(item.status_code for item in submissions) == [200, 201], [item.text for item in submissions]
    created = next(item.json() for item in submissions if item.status_code == 201)
    assert created['id'] != failed['id']
    assert {item.json()['id'] for item in submissions} == {created['id']}
    if versioned:
        assert created['parent_id'] == failed['id'] and created['revision'] == failed['revision'] + 1
        stale = client.post(report_url, json=report_body | {'title': 'Another change'},
                            headers={'Idempotency-Key': 'stale-unrelated-request'})
        assert stale.status_code == 409 and stale.json()['detail']['code'] == 'research_revision_conflict', stale.text
    total = 3 if versioned else 2
    historical = client.get(catalog_url, params={'page': 2}).json()
    assert historical['export_state'] == 'active' and historical['total'] == total
    assert [item['id'] for item in historical['items']] == [failed['id']]
    done = run_research_report_task(created['task_id'], created['task']['revision'], engine=render_report, staging_directory=tmp_path / 'report')
    assert done['status'] == 'succeeded', done
    historical = client.get(catalog_url, params={'page': 2}).json()
    assert historical['export_state'] == 'completed' and historical['total'] == total
    assert [item['id'] for item in historical['items']] == [failed['id']]
    duplicate = submit('native-report-completed')
    assert duplicate.status_code == 200 and duplicate.json()['id'] == created['id'], duplicate.text
    saved = ResearchReportService(svc.assets).get(project, created['id'])
    assert saved['content']['title'] == report_request['title']
    assert saved['content']['reader_report']['provenance']['narrative_id'] == queued['id']
    wrapped = client.post(f['base'] + '/research-findings', json=dict(title='Wrapped native report', sources=[
        dict(source_kind='research_report_version', source_id=created['id'])]), headers={'Idempotency-Key': 'wrapped'})
    assert wrapped.status_code == 201, wrapped.text
    rejected = client.post(endpoint + '/preview', json=dict(title='Wrapped selection', language='en',
        finding_version_id=wrapped.json()['id'], figure_version_ids=[]))
    assert rejected.status_code == 422, rejected.text
    from app.domain.research_results.source_changes import dependency_impact
    with svc.store.connection() as db:
        affected = dependency_impact(db, project, svc.store.user_id, 'original_file', f['source']['raw_source']['source_file_ids'][0])['affected']
        assert {('bio_report_context', view['id']), ('research_finding_version', view['report']['finding_version_id']),
                ('research_report_version', created['id'])} <= {(r['source_kind'], r['source_id']) for r in affected}
    files = {m['role']: ResearchReportService(svc.assets).member(project, created['id'], m['id'])[1] for m in saved['members']}
    with ZipFile(io.BytesIO(files['zip'])) as archive:
        assert archive.read('analysis.docx') == files['docx']
        assert archive.read('results.xlsx') == files['xlsx']
        assert archive.read('figures/figure_01/selected_png.png') == png
        offline = tmp_path / 'offline'
        archive.extractall(offline)
    run = subprocess.run([sys.executable, str(offline / 'rebuild_report.py')], cwd=offline, capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stdout + run.stderr
    assert (offline / 'rebuilt' / 'analysis.docx').is_file()
    from app.adapters import research_report_render
    monkeypatch.setattr(research_report_render, 'renderer_identity', lambda: {'future_renderer': True})
    assert ResearchReportService(svc.assets).get(project, created['id'])['sha256'] == saved['sha256']
    for member in saved['members']:
        assert ResearchReportService(svc.assets).member(project, created['id'], member['id'])[1] == files[member['role']]
    assert len(provider.posts) == 1


def test_native_context_language_cannot_be_replaced_at_standard_r1_preview(client, parent_result):
    f = parent_result
    service = service_for(f['source']['project_id'])
    view, _ = service.prepare(f['source']['project_id'], dict(title='English selection', language='en', selection=dict(
        kind='processed', processed_version_id=f['source']['processed_dataset_version_id'], annotation_version_id=None,
        figure_version_ids=[])), 'fixed-language')
    catalog = client.get(f"{f['base']}/bio-reader-reports/{view['id']}/reports")
    assert catalog.status_code == 200, catalog.text
    assert catalog.json()['export_state'] == 'available'
    endpoint = f['base'] + '/research-report-narratives/preview'
    assert client.post(endpoint, json=view['report']).status_code == 200
    rejected = client.post(endpoint, json=view['report'] | {'language': 'zh-CN'})
    assert rejected.status_code == 422, rejected.text


def test_old_native_layout_reuses_only_original_interpretation(client, parent_result, monkeypatch, tmp_path):
    from app.adapters import research_report_render
    from app.domain.bio_reader_reports import exports
    from app.domain.research_results.execution import run_research_report_task
    from tests.helpers.research_report import sample_reader_record
    from tests.api.test_school_rule_suggestions import Fixture

    project = parent_result['source']['project_id']
    base = parent_result['base']
    svc = service_for(project)
    view, _ = svc.prepare(project, dict(title='Selected cells', language='en', selection=dict(
        kind='processed', processed_version_id=parent_result['source']['processed_dataset_version_id'],
        annotation_version_id=None, figure_version_ids=[])), 'layout-selection')
    report = view['report']
    endpoint = base + '/research-report-narratives'
    preview = client.post(endpoint + '/preview', json=report)
    assert preview.status_code == 200, preview.text
    queued = client.post(endpoint, json=dict(report=report, bundle_sha256=preview.json()['bundle_sha256'],
        confirmed_external_processing=True), headers={'Idempotency-Key': 'layout-narrative'})
    assert queued.status_code == 202, queued.text
    sample = sample_reader_record(freeze(svc, project, view)[0])
    provider = Fixture(dict(narrative=sample['narrative'], figures=[]))
    assert worker(queued.json(), provider)['status'] == 'succeeded'
    narrative_id = queued.json()['id']
    catalog = f"{base}/bio-reader-reports/{view['id']}/reports"
    monkeypatch.setattr(exports, 'PAGE_SIZE', 1)

    def enqueue(key, narrative):
        return client.post(base + '/research-reports', json=report | {'reader_narrative_id': narrative},
                           headers={'Idempotency-Key': key})

    def publish(response):
        assert response.status_code == 201, response.text
        data = response.json()
        done = run_research_report_task(data['task_id'], data['task']['revision'],
            engine=research_report_render.render_report, staging_directory=tmp_path / 'report')
        assert done['status'] == 'succeeded', done

    # Simulate the previous renderer identity without rewriting a stored task.
    previous = dict(research_report_render.renderer_identity(),
                    code_digest='f5ae7992eab51b7fd294e6edf7bf0cafa39ca7feb7cc8c3a2da7287b7de1500a')
    with monkeypatch.context() as patch:
        patch.setattr(research_report_render, 'renderer_identity', lambda: previous)
        publish(enqueue('previous-layout', narrative_id))
        assert 'reexport_narrative_id' not in client.get(catalog).json()['items'][0]

    history = client.get(catalog).json()
    assert history['export_state'] == 'completed'
    original = history['items'][0]
    assert original['reexport_narrative_id'] == narrative_id
    updated = enqueue('new-layout', original['reexport_narrative_id'])
    pending = client.get(catalog, params={'page': 2}).json()
    assert pending['export_state'] == 'active' and 'reexport_narrative_id' not in pending['items'][0]
    publish(updated)
    assert updated.json()['id'] != original['id']
    for page in (1, 2):
        result = client.get(catalog, params={'page': page}).json()
        assert result['export_state'] == 'completed'
        assert 'reexport_narrative_id' not in result['items'][0]
        assert {m['role'] for m in result['items'][0]['members']} == {'docx', 'xlsx', 'zip'}
    replay = enqueue('new-layout-again', narrative_id)
    assert replay.status_code == 200 and replay.json()['id'] == updated.json()['id']
    assert len(provider.posts) == 1


def test_update_expression_requires_legacy_evidence_across_pages(client, parent_result, monkeypatch, tmp_path):
    from app.adapters.research_report_render import render_report
    from app.domain.bio_reader_reports import exports
    from app.domain.reader_reports import table_evidence
    from app.domain.research_results.execution import run_research_report_task
    from tests.api.test_school_rule_suggestions import Fixture
    from tests.helpers.research_report import sample_reader_record

    project, base = parent_result['source']['project_id'], parent_result['base']
    svc = service_for(project)
    view, _ = svc.prepare(project, dict(title='Selected cells', language='en', selection=dict(
        kind='processed', processed_version_id=parent_result['source']['processed_dataset_version_id'],
        annotation_version_id=None, figure_version_ids=[])), 'expression-selection')
    report = view['report']
    endpoint = base + '/research-report-narratives'
    catalog = f"{base}/bio-reader-reports/{view['id']}/reports"
    sample = sample_reader_record(freeze(svc, project, view)[0])
    providers = []
    monkeypatch.setattr(exports, 'PAGE_SIZE', 1)

    def enqueue(key):
        preview = client.post(endpoint + '/preview', json=report)
        assert preview.status_code == 200 and not preview.json()['cached'], preview.text
        queued = client.post(endpoint, json=dict(report=report, bundle_sha256=preview.json()['bundle_sha256'],
            confirmed_external_processing=True), headers={'Idempotency-Key': 'read-' + key})
        assert queued.status_code == 202, queued.text
        provider = Fixture(dict(narrative=sample['narrative'], figures=[]))
        providers.append(provider)
        done = worker(queued.json(), provider)
        assert done['status'] == 'succeeded', done
        created = client.post(base + '/research-reports', json=report | {'reader_narrative_id': queued.json()['id']},
                              headers={'Idempotency-Key': 'publish-' + key})
        assert created.status_code == 201, created.text
        return created.json()

    def publish(data):
        done = run_research_report_task(data['task_id'], data['task']['revision'],
            engine=render_report, staging_directory=tmp_path / 'report')
        assert done['status'] == 'succeeded', done

    publish(enqueue('legacy'))
    assert 'can_update_expression' not in client.get(catalog).json()
    # Present synthetic DE metadata only to the eligibility check. Keep the
    # original tasks, signed narrative inputs and published files unchanged.
    check = exports._can_update_expression
    design = dict(single_cell_selection={'labels_confirmed': True})
    science = dict(study_design=design, summary=dict(result_member_key='comparison_results'))
    table = dict(key='comparison_results', expected_rows=2,
                 source=dict(source_kind='bio_insight_result_member', result_version_id='de'))
    selection = dict(kind='insight', result_version_id='de')
    monkeypatch.setattr(exports, '_can_update_expression', lambda db, scope, params, content:
        check(db, scope, params, dict(content, scientific=science, selection=selection, tables=[table])))
    assert client.get(catalog).json()['can_update_expression'] is True
    table['expected_rows'] = 0
    assert 'can_update_expression' not in client.get(catalog).json()
    table['expected_rows'] = 2
    science['summary']['result_member_key'] = 'composition_results'
    assert 'can_update_expression' not in client.get(catalog).json()
    science['summary']['result_member_key'] = 'comparison_results'
    assert [len(provider.posts) for provider in providers] == [1]
    monkeypatch.setattr(table_evidence, 'project_table_evidence',
                        lambda *args, **kwargs: {'single_cell_expression': [{'observations': []}]})
    current = enqueue('updated')
    pending = client.get(catalog, params={'page': 2}).json()
    assert pending['export_state'] == 'active' and 'can_update_expression' not in pending
    publish(current)
    for page in (1, 2):
        saved = client.get(catalog, params={'page': page}).json()
        assert saved['export_state'] == 'completed' and saved['total'] == 2
        assert 'can_update_expression' not in saved
        assert {m['role'] for m in saved['items'][0]['members']} == {'docx', 'xlsx', 'zip'}
    assert [len(provider.posts) for provider in providers] == [1, 1]
