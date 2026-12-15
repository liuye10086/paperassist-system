"""Opt-in real HTTP, RabbitMQ, dispatcher, Celery and Linux numerical worker.

From the repository root use script/dev/compose.single-cell-acceptance.yml. Its
private network has a fresh test database and synthetic accounts, with no model
configuration, host credentials, customer assets, published ports or Internet.
"""
from contextlib import contextmanager, ExitStack
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from uuid import uuid4

from docx import Document
import httpx
import numpy as np
import pytest

from tests.api.test_customer_workspace import sign_in, write_requirements
from tests.helpers.billing import A, B, P, act, draft, ok, order
from tests.api.test_project_assignments import assign
from tests.api.test_single_cell_mainline import _bundle


@contextmanager
def service(command, log_path):
    env = {k: v for k, v in os.environ.items() if 'MIGRATION_DATABASE_URL' not in k}
    with log_path.open('w') as log:
        process = subprocess.Popen([sys.executable, '-B', '-m', *command], stdout=log, stderr=log, env=env)
        try:
            yield process
        finally:
            process.terminate()
            try:
                process.wait(30)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(10)


def checked(response, status=200):
    assert response.status_code == status, (response.request.url.path, response.status_code, response.text[:800])
    return response


def wait_for(actor, resource, expected, services):
    deadline = time.monotonic() + 360
    while time.monotonic() < deadline:
        assert all(process.poll() is None for process in services), 'An acceptance service exited'
        value = checked(actor.get(resource)).json()
        task = value['task']
        if task['status'] == expected:
            return value
        assert task['status'] not in ('cancelled', 'failed'), (resource, task)
        time.sleep(0.5)
    pytest.fail(f'{resource} did not enter {expected}')


def submit(actor, resource, data, key):
    return checked(actor.post(resource, json=data, headers={'Idempotency-Key': key}), 202).json()


def confirm(actor, resource, review, revision):
    candidate = review['candidate']
    return submit(actor, resource+'/confirm', {
        'task_revision': review['task']['revision'], 'checkpoint_id': review['checkpoint_id'],
        'wait_id': review['wait_id'], 'candidate_sha256': candidate['sha256'], revision: review[revision],
    }, 'confirm-'+review['task']['id'])


@pytest.mark.skipif(os.environ.get('PAPERASSIST_SC_QUEUE_ACCEPTANCE') != '1', reason='Dedicated live queue acceptance')
def test_customer_matrix_assigned_analyst_real_worker(tmp_path, monkeypatch):
    from app.db.database import database_connection
    from app.domain.bioinformatics.single_cell_settings import runtime_identity
    started = time.monotonic()
    runtime = runtime_identity()
    assert runtime['available'], runtime
    assert runtime['image_digest'] == os.environ['PAPERASSIST_SC_TEST_IMAGE_ID']
    output = Path(os.environ['PAPERASSIST_SC_QUEUE_EVIDENCE'])
    endpoint = 'http://127.0.0.1:18182'
    monkeypatch.setenv('PAPERASSIST_AUTH_TRUSTED_ORIGINS', endpoint)
    monkeypatch.setenv('PAPERASSIST_BIO_STAGING_DIR', str(tmp_path/'bio-staging'))
    monkeypatch.setenv('PAPERASSIST_EXECUTION_LOCK_FILE', str(tmp_path/'worker.lock'))
    with ExitStack() as stack:
        services = [stack.enter_context(service(command, output/(name+'.log'))) for name, command in (
            ('api', ['uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '18182', '--no-access-log']),
            ('worker', ['app.workers', 'worker']), ('dispatcher', ['app.workers', 'dispatch']))]
        customer, admin, analyst = [stack.enter_context(httpx.Client(base_url=endpoint, headers={'Origin':endpoint},
                                      timeout=120, trust_env=False)) for _ in range(3)]
        for _ in range(120):
            try:
                if customer.get('/api/v1/health').status_code == 200:
                    break
            except httpx.ConnectError:
                pass
            assert all(process.poll() is None for process in services), 'See service logs'
            time.sleep(.25)
        else:
            pytest.fail('HTTP API did not start')

        owner = sign_in(customer, 'customer@matrix.test', 'customer')
        sign_in(admin, 'admin@matrix.test', 'admin')
        analyst_id = sign_in(analyst, 'analyst@matrix.test', 'analyst')
        # Use a paid order so an accidental debit cannot hide behind the default
        # workspace fixture's exemption. Only the isolated test channel is used.
        ok(admin.put(f'{A}/users/{owner}', json={'exempt': False, 'reason': 'Synthetic paid workflow'}))
        purchase = ok(order(customer, draft(customer), 'pro', 'alipay'))
        assert purchase['test'] and purchase['mode'] == 'manual'
        active = ok(act(customer, purchase, 'declare'))
        assert active['grant_status'] == 'granted' and active['payment_status'] == 'pending'
        project = P + '/' + active['project_id']
        balance_path = B + '/projects/' + active['project_id']
        initial = ok(customer.get(balance_path))
        assert initial['kind'] == 'paid' and initial['plan'] == 'pro' and initial['remaining_percent'] == 100
        counts = np.random.default_rng(9).poisson(3, (48,24))
        counts[:24,:8] += 6
        counts[24:,8:16] += 6
        item = str(uuid4())
        body = _bundle(counts)
        batch = checked(customer.post(project+'/bio-upload-batches', headers={'Idempotency-Key':'synthetic-upload'},
                json={'items':[dict(client_id=item,filename='synthetic.tar.gz',size_bytes=len(body))]}), 201).json()
        upload = checked(customer.post(f"{project}/bio-upload-batches/{batch['id']}/items/{item}",
                         files={'file':('synthetic.tar.gz',body)}), 202).json()
        write_requirements(customer, project, 1, 'confirm')
        checked(assign(admin, project, analyst_id, 0))
        request = dict(workflow_version='bio_import_v4',assay='single_cell',file_ids=[upload['file_id']],
                       name='Synthetic matrix 48x24', expected_dataset_revision=0,matrix_representation='mtx')
        job = submit(analyst, project+'/bio-imports', request, 'matrix-import')
        import_url = project+'/bio-imports/'+job['id']
        review = wait_for(analyst, import_url, 'waiting_confirmation', services)
        confirm(analyst, import_url, review, 'expected_dataset_revision')
        source = wait_for(analyst, import_url, 'succeeded', services)['result_source']
        ability = checked(analyst.get(project+'/bio-analysis-capabilities', params={
            'dataset_id':source['dataset_id'], 'version_id':source['dataset_version_id']})).json()
        assert ability['available'] and ability['requires_qc_confirmation'] is True, ability
        params = {**ability['default_params'], 'min_counts':1, 'min_genes':1, 'min_spots':1, 'hvg_count':16,
                  'pca_components':5,'neighbors':5,'resolution':0.8,'seed':9}
        start = submit(analyst, project+'/single-cell-analysis-runs', dict(name='Synthetic clusters',raw_source=source,
                       params=params), 'matrix-analysis')
        run_url = project+'/bio-analysis-runs/'+start['id']
        qc = wait_for(analyst, run_url, 'waiting_confirmation', services)
        confirm(analyst, run_url, qc, 'expected_setup_revision')
        finished = wait_for(analyst, run_url, 'succeeded', services)
        version = finished['result_source']['processed_dataset_version_id']
        result_url = project+'/bio-processed-datasets/'+version
        result = checked(analyst.get(result_url)).json()
        assert result['shape']['raw_observations'] == result['shape']['retained_observations'] == 48
        assert checked(analyst.get(result_url)).json()['shape'] == result['shape']
        kinds = {f['config']['kind'] for f in result['figures']}
        assert {'umap','marker_heatmap'} <= kinds
        figure_dir = output/'figures'
        figure_dir.mkdir(exist_ok=True)
        png_hashes = {}
        for figure in result['figures']:
            png = next(m for m in figure['members'] if m['format']=='png')
            data = checked(analyst.get(png['download_url'])).content
            assert data.startswith(b'\x89PNG') and hashlib.sha256(data).hexdigest() == png['sha256']
            filename = f"{figure['config']['kind']}-{figure['id']}.png"
            (figure_dir/filename).write_bytes(data)
            png_hashes[filename] = png['sha256']
        h5ad = next(m for m in result['members'] if m['format']=='h5ad')
        data = checked(analyst.get(h5ad['download_url'])).content
        assert hashlib.sha256(data).hexdigest() == h5ad['sha256']
        (output/'synthetic-single-cell.h5ad').write_bytes(data)
        word = checked(analyst.get(result_url+'/report.docx')).content
        assert len(Document(io.BytesIO(word)).inline_shapes) == len(result['figures'])
        with database_connection() as db:
            model_calls = db.execute('SELECT count(*) AS n FROM model_calls').fetchone()['n']
            credit = db.execute('SELECT granted_micro_usd,balance_micro_usd FROM billing_projects WHERE project_id=%s',
                                (active['project_id'],)).fetchone()
        assert model_calls == 0
        assert credit['granted_micro_usd'] == credit['balance_micro_usd'] == 15_000_000
        assert ok(customer.get(balance_path)) == initial
        (output/'synthetic-single-cell.docx').write_bytes(word)
        summary = dict(project_id=project.rsplit('/',1)[1], import_task=job['task']['id'],
                       analysis_task=start['task']['id'],processed_version=version, shape=result['shape'],
                       figures=sorted(kinds), png_downloads=len(result['figures']), png_sha256=png_hashes, h5ad_sha256=h5ad['sha256'],
                       docx_sha256=hashlib.sha256(word).hexdigest(), image=runtime['image_digest'],
                       environment=runtime['environment_digest'], code=runtime['code_digest'],
                       model_calls=model_calls, plan=initial['plan'], remaining_percent=initial['remaining_percent'],
                       charge_micro_usd=credit['granted_micro_usd']-credit['balance_micro_usd'],
                       elapsed_seconds=round(time.monotonic()-started,2))
        (output/'queued-acceptance.json').write_text(json.dumps(summary,indent=2)+'\n',encoding='utf-8')
        print(json.dumps(summary))
