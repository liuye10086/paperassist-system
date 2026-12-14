"""Queued reader reports retain their rendering code and saved Word."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
from zipfile import ZipFile

import pytest

from tests.api.test_research_findings import client, selected_cell


BASE_LF = '3ae2c176d6924c528ae59a4e0a32b14dec0f5cdb84c9b0dbd11318dd88782b1e'
BASE_CRLF = '9a06e9ae035f1323fe614ae50f4b3883af0b9d1ea56841b6100063d6bbdb6704'
PREVIOUS_BASE_LF = 'ec81c24e6a1923650da64356b59e57614892d7b4872f7b79314ef4cfbd36f864'
PREVIOUS_BASE_CRLF = '1919d9853a835a73306dc0c12c6ac9cb18cdcaa2e930ddf3e7d6f9915d472fda'
BATCH1_BASE_LF = '2574c86440ea6b092a09c2dd46778939a4b1b29d337ed068535a02fe3beb498f'
BATCH1_BASE_CRLF = 'c060a667f5cffb3d610c83b3a567f2f87c93e8b5a1853a44d41a5d196b283d09'
PRE_WORD_LAYOUT_LF = '46b6973bfb6749531f6ef370a32264c06d4509d58fb82ac0538715690501d6b2'
PRE_WORD_LAYOUT_CRLF = 'e17c87ed30f689340a9b1e1468833407ee265e5944071f9a9781140396b6a63c'
LAYOUT3_LF = '9d1eb19ff65d7ccf67a3c2d884f3853eee05016b109b1ba37068e7200f8da804'
LAYOUT3_CRLF = 'ad08bed647e9c60768f6ef4c4c5d441e204558cff97abf26cc4764bafbe675f3'


@pytest.mark.skipif(sys.platform != 'linux', reason='The frozen renderer runs as a Linux subprocess')
@pytest.mark.parametrize('old_digest,needs_retry', [(BASE_LF, False), (BASE_CRLF, True),
                                                    (PREVIOUS_BASE_LF, False), (PREVIOUS_BASE_CRLF, True),
                                                    (BATCH1_BASE_LF, False), (BATCH1_BASE_CRLF, True),
                                                    (PRE_WORD_LAYOUT_LF, False), (PRE_WORD_LAYOUT_CRLF, True)])
def test_queued_reader_finishes_with_original_sources_and_download(client, research_reader_narrative, tmp_path,
                                                                   monkeypatch, old_digest, needs_retry):
    from app.adapters import research_report_render
    from app.domain.research_results.execution import run_research_report_task
    from app.domain.statistics_reader_reports import render as statistics_render

    base, source = selected_cell(client)
    finding = client.post(base + '/research-findings', json={'title': 'Recorded measurements', 'sources': [source]},
                          headers={'Idempotency-Key': 'fixed-measurements'})
    assert finding.status_code == 201, finding.text
    identity = research_report_render.renderer_identity()
    # Load and check the live wrapper before substituting the historical submitter's identity.
    assert statistics_render.renderer_identity()['base'] == identity
    original = {**identity, 'code_digest': old_digest}
    with monkeypatch.context() as previous:
        previous.setattr(research_report_render, 'renderer_identity', lambda: original)
        response = client.post(base + '/research-reports', headers={'Idempotency-Key': 'frozen-reader-report'},
                               json={'title': 'Original reader report', 'language': 'en',
                                     'finding_version_id': finding.json()['id'], 'reader_narrative_id': research_reader_narrative})
    assert response.status_code == 201, response.text
    report = response.json()
    monkeypatch.setattr(research_report_render, 'renderer_identity', lambda: {**identity, 'code_digest': 'f' * 64})
    revision = report['task']['revision']
    if needs_retry:
        from app.adapters.task_execution_store import TaskExecutionStore

        task_url = '/api/v1/tasks/' + report['task_id']
        repository = TaskExecutionStore()
        lease = repository.claim(report['task_id'], revision, task_type='research_report')
        repository.fail(lease, 'research_source_conflict')
        workspace = client.get(task_url + '/workspace').json()
        assert workspace['allowed_actions'] == ['retry']
        retry = client.post(task_url + '/resume', headers={'Idempotency-Key': 'retry-fixed-reader'},
                            json={'operation': 'retry', 'wait_id': None, 'expected_task_revision': workspace['task']['revision'],
                                  'input_version': workspace['task']['input_version']})
        assert retry.status_code == 202, retry.text
        revision = retry.json()['revision']
    completed = run_research_report_task(report['task_id'], revision, staging_directory=tmp_path / 'stage')
    assert completed['status'] == 'succeeded', completed
    def no_render(*args):
        pytest.fail('Downloading a completed report must read its already published members')
    monkeypatch.setattr('app.domain.research_results.report_renderer.frozen_report_renderer', no_render)
    detail = client.get(base + '/research-reports/' + report['id'])
    assert detail.status_code == 200, detail.text
    saved = detail.json()
    assert saved['manifest']['renderer_identity'] == original
    word = next(member for member in saved['members'] if member['role'] == 'docx')
    downloaded = client.get(word['download_url'])
    assert downloaded.status_code == 200
    assert sha256(downloaded.content).hexdigest() == word['sha256']
    package = next(member for member in saved['members'] if member['role'] == 'zip')
    with ZipFile(BytesIO(client.get(package['download_url']).content)) as contents:
        assert contents.read('analysis.docx') == downloaded.content
        assert json.loads(contents.read('report_snapshot.json'))['reader_report'] == saved['content']['reader_report']


def test_unknown_hash_and_changed_historical_dependencies_are_rejected():
    from app.adapters.research_report_render import renderer_identity
    from app.core.exceptions import StorageError
    from app.domain.research_results.report_renderer import frozen_report_renderer, is_archived_renderer

    identity = renderer_identity()
    for change in ({'code_digest': '0' * 64}, {'code_digest': BASE_LF, 'dependencies': {}}):
        with pytest.raises(StorageError):
            frozen_report_renderer({**identity, **change})
    unknown_wrapper = dict(renderer_version='statistics_reader_render_v1', adapter_sha256='0' * 64,
                           base={**identity, 'code_digest': BASE_LF})
    assert not is_archived_renderer(unknown_wrapper)
    with pytest.raises(StorageError):
        frozen_report_renderer(unknown_wrapper)


@pytest.mark.skipif(sys.platform != 'linux', reason='The frozen renderer runs as a Linux subprocess')
@pytest.mark.parametrize('digest,adapter', [
    (BASE_LF, '64a1253b15b7e8ea5e65c8dd564e8829fc19103aac6ed18f733771a2b3ca15e9'),
    (BASE_CRLF, '85f8d22e8f8891f0afb4e1f69d8252b1e90e3ba253f4eb791d6d86107e558dfb'),
    (PREVIOUS_BASE_LF, 'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63'),
    (PREVIOUS_BASE_CRLF, '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9'),
    (BATCH1_BASE_LF, 'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63'),
    (BATCH1_BASE_CRLF, '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9'),
    (PRE_WORD_LAYOUT_LF, 'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63'),
    (PRE_WORD_LAYOUT_CRLF, '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9'),
    ('cdcac4a2909ccb63ccf1c054c2d0ca300c57bcc231c5a9a21d0d54a22cec499d', LAYOUT3_LF),
    ('c99fb4f7341811536082a522c0e689e2ec7dc9b54b100a594faa85d23170609a', LAYOUT3_CRLF),
    ('f5ae7992eab51b7fd294e6edf7bf0cafa39ca7feb7cc8c3a2da7287b7de1500a', LAYOUT3_LF),
    ('4dbcbfbe6a73494bfb18cb419285c418a6602923f0f39a1495cf3abc96c4d6b2', LAYOUT3_CRLF),
    ('efdd139fbd305de6b458a93783881f080759d8ec22d34b76f21ccaf929a29bed', LAYOUT3_CRLF),
])
def test_frozen_statistics_wrapper_uses_its_original_base_and_labels(tmp_path, digest, adapter):
    from app.adapters.research_report_render import renderer_identity, stage_report_payload
    from app.domain.research_results.report_renderer import frozen_report_renderer
    from tests.domain.test_research_reports import sample

    saved = dict(renderer_version='statistics_reader_render_v1', adapter_sha256=adapter,
                 base={**renderer_identity(), 'code_digest': digest})
    snapshot = {**sample(), 'tables': []}
    payload = stage_report_payload(dict(snapshot=snapshot, tables=[], table_raws=[], figures=[], package_files=[]),
                                   tmp_path)
    result = frozen_report_renderer(saved)(payload, tmp_path)
    assert result['manifest']['renderer_identity'] == saved
    package = next(Path(member['path']) for member in result['outputs'] if member['role'] == 'zip')
    with ZipFile(package) as contents:
        assert json.loads(contents.read('rebuild_support/statistics_labels.json'))['excluded_count'] == ['排除计数', 'Excluded count']
        if adapter in (LAYOUT3_LF, LAYOUT3_CRLF):
            terms = json.loads(contents.read('rebuild_support/statistics_labels.json'))
            assert terms['paired_t'] == ['配对 t 检验', 'Paired t test']
            frozen = contents.read('rebuild_support/statistics_labels.py').replace(b'\r\n', b'\n')
            assert sha256(frozen.replace(b'\n', b'\r\n')).hexdigest() == '3f1c4706f16cdb960c62c0b3c5072e3e1bcb2e51dabbb322aedcbfc8e1cebe22'
