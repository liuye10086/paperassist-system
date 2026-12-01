"""Recover two actual failed publication checkpoints from one synthetic asset snapshot."""
import importlib.util
import hashlib
from pathlib import Path
import shutil
import pytest

from app.adapters.bio_insights_store import BioInsightsObjects
from app.adapters.bio_objects import BioAnalysisObjects
from app.core.config import get_data_dir
from app.db.database import database_connection
from app.domain.bio_insights.execution import run_bio_insight_task
from tests.api.test_bio_insight_publication import create_run, synthetic_engine
from tests.api.test_projects import client
from tests.integration.test_bio_analysis_wait import confirm, create, payload_engine, run

spec=importlib.util.spec_from_file_location('backup_research',Path(__file__).resolve().parents[3]/'script/release/backup_research.py')
backup=importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


def test_only_unpromoted_checkpoint_bytes_are_captured_and_both_retries_use_restored_assets(client,monkeypatch,tmp_path):
    live=get_data_dir(); snapshot=tmp_path/'snapshot'; absent=tmp_path/'unmounted'
    with database_connection() as db:
        assert backup.prepared_bio_assets(db,live,absent,absent)==[]
    base,analysis,stage,_=create(client,monkeypatch,tmp_path)
    assert run(analysis['task'],stage)['status']=='waiting_confirmation'
    queued=confirm(client,base,analysis,client.get(base+'/bio-analysis-runs/'+analysis['id']).json()).json()
    _,insight=create_run(client,monkeypatch)
    insight_stage=tmp_path/'insight-stage'
    def interrupt(*args):
        raise OSError('synthetic interruption before object promotion')
    def computation(payload,output,mode):
        result=payload_engine(payload,output,mode)
        leaf=next(entry for entry in result['outputs'] if entry['key']=='methods')
        content=b'Synthetic compute methods with distinct bytes from QC.'
        Path(leaf['path']).write_bytes(content)
        leaf.update(size_bytes=len(content),sha256=hashlib.sha256(content).hexdigest())
        return result
    with monkeypatch.context() as stop:
        stop.setattr(BioAnalysisObjects,'write_path',interrupt)
        stop.setattr(BioInsightsObjects,'write',interrupt)
        failed=[run(queued,stage,computation),run_bio_insight_task(insight['task_id'],insight['task_revision'],
                    task_type='bio_result_import',engine=synthetic_engine,staging_directory=insight_stage)]
    assert [(t['status'],t['error_code']) for t in failed]==[('failed','storage_unavailable')]*2
    (stage/'orphan.txt').write_bytes(b'unreferenced data')
    (insight_stage/'orphan.txt').write_bytes(b'unreferenced data')
    shutil.copytree(live,snapshot)
    with database_connection() as db:
        with pytest.raises(backup.BioRecoveryUnavailable):
            backup.prepared_bio_assets(db,live,absent,absent,snapshot)
        entries=backup.prepared_bio_assets(db,live,stage,insight_stage,snapshot)
        assert {'bio-analysis','bio-insights'}=={row['path'].split('/')[0] for row in entries}
        assert all(not (live/row['path']).exists() for row in entries)
        assert not list(snapshot.rglob('orphan.txt'))
        assert backup.prepared_bio_assets(db,snapshot,absent,absent)==[]
        path=snapshot/entries[0]['path']; content=path.read_bytes();path.write_bytes(b'corrupt')
        with pytest.raises(backup.BioRecoveryUnavailable):backup.prepared_bio_assets(db,snapshot,absent,absent)
        path.write_bytes(content)
    monkeypatch.setenv('PAPERASSIST_DATA_DIR',str(snapshot))
    monkeypatch.setenv('PAPERASSIST_BIO_STAGING_DIR',str(absent/'bio'))
    def must_reuse(*args):pytest.fail('Retried publication attempted to recompute its result')
    for task in failed:
        response=client.post('/api/v1/tasks/'+task['id']+'/retry',json={'expected_revision':task['revision']})
        assert response.status_code==202,response.text
        retried=response.json()
        if task['id']==queued['id']:
            result=run(retried,absent/'bio',must_reuse)
        else:
            result=run_bio_insight_task(task['id'],retried['revision'],task_type='bio_result_import',
                                       engine=must_reuse,staging_directory=absent/'insights')
        assert result['status']=='succeeded',result
