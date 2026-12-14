"""Delivery may combine methods, but cannot infer a common dataset from a filename."""
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile

from app.adapters.research_report_render import render_report
from app.domain.delivery_packages.service import run_delivery_package_task
from app.domain.research_results.execution import run_research_report_task
from tests.api.test_analysis import client, selection
from tests.api.test_delivery_snapshots import synthetic_capacity
from tests.api.test_statistics_reader_reports import prepare, call_count
from tests.domain.test_correlation_plan_contracts import selection as correlation
from tests.helpers.statistics import statistics_post
from tests.integration.test_comparison_artifact_chain import (
    comparison_task, ModernExplanationProvider, plotted_result, run_explanation,
)
from tests.integration.test_comparison_plan import approve
from tests.integration.test_correlation_plan import create_correlation
from tests.integration.test_reports import export


def test_report_and_summary_share_only_the_exact_frozen_dataset(client, tmp_path, synthetic_capacity):
    base, file, paired, figure, plot = plotted_result(client, 'paired_t', 'zh-CN')
    source = paired['source']
    project = base.split('/')[4]
    scope = f'/api/v1/projects/{project}'
    task, _ = comparison_task(client, base, file, paired, 'explanation', figure)
    done = run_explanation(task, ModernExplanationProvider())
    assert done['status'] == 'succeeded', done
    word = export(client, base + '/analysis-runs/' + paired['id'] + '/report', figure,
                  {'id': done['result_explanation_id']})
    assert word.status_code == 200, word.text
    full = word.json()['report']['reader_export']['report_version_id']
    count = call_count()

    def summary(revision, language):
        result = statistics_post(client, base + '/analysis-runs', json={'expected_revision': revision})
        assert result.status_code == 200, result.text
        selected = dict(kind='statistics_summary', file_id=file['id'],
                        analysis_run_id=result.json()['id'], setup_revision=revision)
        key = f'summary-{revision}'
        prepared = prepare(client, project, selected, language, key)
        assert prepared.status_code == 201, prepared.text
        created = client.post(scope + '/research-reports', json=prepared.json()['report'],
                              headers={'Idempotency-Key': key})
        assert created.status_code == 201, created.text
        version = created.json()
        completed = run_research_report_task(version['task_id'], version['task']['revision'],
                                             engine=render_report, staging_directory=tmp_path / key)
        assert completed['status'] == 'succeeded', completed
        return version['id']

    choice = dict(correlation(), sheet_name=source['sheet_name'], columns=['B', 'C'], units={'B': '', 'C': ''})
    second, _ = create_correlation(client, base, {'id': source['dataset_id'], 'source': source},
                                   changes=dict(expected_setup_revision=1, selection=choice))
    approve(client, second)
    pearson = summary(2, 'en')
    # The unprepared parent has the same upload hash and sheet but a different dataset version.
    saved = client.put(base + '/analysis-setup', json=selection(dataset_id=source['parent_dataset_id'],
                       expected_revision=2, numeric_column='B', group_column=None, unit=''))
    assert saved.status_code == 200, saved.text
    parent = summary(3, 'zh-CN')

    intake = client.get(scope + '/research-intake').json()
    requirement = client.post(scope + '/requirements', json=dict(
        expected_revision=intake['revision'], operation='save', material_refs=[],
        content=dict(schema_version=1, services=['analysis'])), headers={'Idempotency-Key': 'requirement'})
    assert requirement.status_code == 201, requirement.text
    delivery = next(item['id'] for item in client.get(scope + '/research-intake').json()['deliveries']
                    if item['kind'] == 'analysis')
    path = scope + '/deliveries/' + delivery
    candidates = client.get(path + '/candidates').json()['items']
    words = {item['selection']['version_id']: item['selection'] for item in candidates
             if item['format'] == 'docx' and item['selection']['kind'] == 'research_report_member'}
    picture, = [item['selection'] for item in candidates
                if item['selection']['kind'] == 'research_report_figure' and item['selection']['version_id'] == full]
    members = [words[full], words[pearson], picture]
    body = dict(stage='first', expected_revision=0, requirement_version_id=requirement.json()['version']['id'],
                change_note='Paired analysis and correlation', opinion_round='First', members=members)
    endpoint = path + '/snapshots'
    for extra in (words[parent], dict(kind='file', file_id=file['id'])):
        invalid = client.post(endpoint + '/preview', json=dict(body, members=members + [extra]))
        assert invalid.status_code == 409 and invalid.json()['detail']['code'] == 'delivery_source_mismatch'
    preview = client.post(endpoint + '/preview', json=body)
    assert preview.status_code == 200, preview.text
    saved = client.post(endpoint, json=body, headers={'Idempotency-Key': 'joint'})
    assert saved.status_code == 201, saved.text
    snapshot = saved.json()
    assert [member['selection'] for member in snapshot['members']] == members
    assert snapshot['members'][-1]['sha256'] == sha256(plot.png).hexdigest()
    frozen = endpoint + '/' + snapshot['id']
    queued = client.post(frozen + '/package', json={}, headers={'Idempotency-Key': 'zip'}).json()['task']
    done = run_delivery_package_task(queued['id'], queued['revision'], staging_directory=tmp_path / 'joint')
    assert done['status'] == 'succeeded', done
    download = client.get(frozen + '/download')
    assert download.status_code == 200
    with ZipFile(BytesIO(download.content)) as package:
        for member in snapshot['members']:
            assert sha256(package.read(member['name'])).hexdigest() == member['sha256']
    assert call_count() == count
