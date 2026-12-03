from hashlib import sha256

from tests.api.test_statistics_reader_reports import prepare, selection_for
from tests.integration.test_reports import client, cloud, report_ready, writer


def test_original_figure_candidate_follows_its_frozen_report(client, cloud, writer, tmp_path):
    from app.adapters.research_report_render import render_report
    from app.adapters.storage import get_project_store
    from app.domain.research_results.execution import run_research_report_task

    base, file, result, figure, explanation, _ = report_ready(client)
    project, selection = selection_for(base, file, result, figure, explanation)
    scope = f'/api/v1/projects/{project}'
    ready = prepare(client, project, selection)
    assert ready.status_code == 201, ready.text
    def render_version(path, request, key):
        response = client.post(scope + '/research-reports' + path, json=request, headers={'Idempotency-Key': key})
        assert response.status_code == 201, response.text
        report = response.json()
        done = run_research_report_task(report['task_id'], report['task']['revision'],
                                        engine=render_report, staging_directory=tmp_path / key)
        assert done['status'] == 'succeeded', done
        return report

    created = render_version('', ready.json()['report'], 'report-for-delivery')
    intake = client.get(scope + '/research-intake').json()
    requirement = client.post(scope + '/requirements', json={
        'expected_revision': intake['revision'], 'operation': 'save', 'material_refs': [],
        'content': {'schema_version': 1, 'services': ['analysis']},
    }, headers={'Idempotency-Key': 'delivery-requirement'})
    assert requirement.status_code == 201, requirement.text
    intake = client.get(scope + '/research-intake').json()
    path = scope + '/deliveries/' + next(item['id'] for item in intake['deliveries'] if item['kind'] == 'analysis')
    candidates = client.get(path + '/candidates').json()['items']
    picture, = [c for c in candidates if c['selection']['kind'] == 'research_report_figure']
    original = get_project_store().figure_png(figure)
    assert picture['sha256'] == sha256(original).hexdigest()
    assert picture['selection']['version_id'] == created['id']
    assert '图 1' in picture['label']
    members = [c['selection'] for c in candidates if c['selection'].get('version_id') == created['id']
               and c['format'] in ('docx', 'xlsx')]
    body = dict(stage='first', expected_revision=0, requirement_version_id=requirement.json()['version']['id'],
                change_note='交付同版原件', opinion_round='首次交付', members=members + [picture['selection']])
    broken = {**picture['selection'], 'member_id': 'figure_99'}
    invalid = client.post(path + '/snapshots/preview', json={**body, 'members': [broken]})
    assert invalid.status_code == 404
    frozen = client.post(path + '/snapshots', json=body, headers={'Idempotency-Key': 'freeze-together'})
    assert frozen.status_code == 201, frozen.text
    image = frozen.json()['members'][-1]
    assert image['display_name'].startswith('图 1') and image['display_name'].endswith('.png')
    assert image['source_metadata']['source_identity']['id'] == created['id']
    revised = render_version('/' + created['root_id'] + '/versions',
                             {**ready.json()['report'], 'title': '统计结果复核', 'root_id': created['root_id'],
                              'expected_revision': created['revision']}, 'revised-report')
    revised_pic = next(c for c in client.get(path + '/candidates').json()['items']
                       if c['selection']['kind'] == 'research_report_figure' and c['selection']['version_id'] == revised['id'])
    assert (picture['report_revision'], revised_pic['report_revision']) == (1, 2)
    assert picture['selection']['member_id'] == revised_pic['selection']['member_id']
    combined = client.post(path + '/snapshots/preview', json={**body, 'stage': 'revision', 'expected_revision': 1,
                           'parent_snapshot_id': frozen.json()['id'], 'members': [picture['selection'], revised_pic['selection']]})
    assert combined.status_code == 200, combined.text
    assert [m['source_metadata']['source_identity']['id'] for m in combined.json()['members']] == [created['id'], revised['id']]
    assert client.get(image['download_url']).content == original
