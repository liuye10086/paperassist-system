"""Opt-in synthetic, single-request OpenAI billing check in the disposable test schema.

PAPERASSIST_BILLING_MODEL_CHECK=prepare stops before the worker starts.
PAPERASSIST_BILLING_MODEL_CHECK=live submits one real, tool-free recommendation.
prepare_last and live_last exercise a one-microdollar balance before the same task.
"""

import json
import os
import re
import time

import pytest

from app.core.safe_logging import configure_safe_logging
from app.db.database import database_connection
from app.domain.model_usage.contracts import ModelPolicy
from app.domain.model_usage.pricing import reserve_micro_usd
from app.domain.tasks.recommendation_execution import run_recommendation_task
from tests.api.test_dataset_analysis import version
from tests.api.test_excel import workbook_bytes
from tests.api.test_project_assignments import assign
from tests.integration.test_batch07_quality_pipeline import quality_task
from tests.integration.test_batch09_filter_pipeline import accept
from tests.helpers.billing import A, B, P, act, draft, order, signed_in


MODE = os.getenv('PAPERASSIST_BILLING_MODEL_CHECK')
pytestmark = pytest.mark.skipif(MODE not in ('prepare', 'live', 'prepare_last', 'live_last'),
                                reason='Explicit billing model check disabled')
LAST = MODE in ('prepare_last', 'live_last')
INITIAL = 1 if LAST else 8_000_000


def _check(condition, stage):
    if not condition:
        pytest.fail('Billing check failed at ' + stage, pytrace=False)


def _json(response, status=200):
    _check(response.status_code == status, f'local HTTP {response.status_code}, expected {status}')
    return response.json()


def _prepare(customer, analyst, admin):
    item = _json(order(customer, draft(customer), 'basic', 'alipay'))
    _check(item['test'] and item['mode'] == 'manual' and not item['qr_image'], 'isolated manual fixture')
    paid = _json(act(customer, item, 'declare'))
    _check(paid['payment_status'] == 'pending' and paid['grant_status'] == 'granted', 'provisional payment record')
    project = P + '/' + paid['project_id']
    if LAST:
        _check(_balance(paid['project_id']) == 8_000_000, 'full Basic grant')
        _json(admin.post(f"{A}/projects/{paid['project_id']}/adjust",
                         headers={'Idempotency-Key': 'one-microdollar-fixture'},
                         json={'delta_micro_usd': INITIAL - 8_000_000, 'reason': 'Synthetic last-task exercise'}))
    _json(assign(admin, project, analyst.uid, 0))
    upload = _json(customer.post(project + '/files', files={'file': ('synthetic.xlsx', workbook_bytes())}), 201)
    base = project + '/files/' + upload['file']['id']
    raw = version(analyst, base)
    defaults = _json(analyst.get(base + '/dataset-versions/' + raw['id'] + '/preparation-defaults'))
    prepared = _json(analyst.post(base + '/dataset-preparations', headers={'Idempotency-Key': 'prepare'},
                                  json={'dataset_id': raw['id'], 'recipe': defaults['recipe']}), 202)
    source, _, _ = accept(analyst, prepared)
    qc, _ = quality_task(analyst, base, source)
    quality, _, _ = accept(analyst, qc)
    path = base + '/analysis-recommendations'
    payload = {
        'schema_version': 5, 'dataset_id': quality['id'], 'sheet_name': quality['source']['sheet_name'],
        'candidate_columns': ['B'], 'output_language': 'en',
        'research_summary': 'Describe the distribution of column B.',
    }
    preview = _json(analyst.post(path + '/preview', json=payload))
    payload['external_processing'] = {
        'version': 1, 'confirmed': True, 'source_digest': preview['source_digest'],
        'labels': {item['key']: item['value'] for item in preview['labels']},
    }
    headers = {'Idempotency-Key': 'single-recommendation'}
    task = _json(analyst.post(path, json=payload, headers=headers), 202)
    return paid['project_id'], task, path, payload, headers


def _balance(project_id):
    with database_connection() as db:
        return db.execute('SELECT balance_micro_usd FROM billing_projects WHERE project_id=%s',
                          (project_id,)).fetchone()['balance_micro_usd']


def _validate_outbound(task, analyst, project_id):
    with database_connection() as db:
        row = db.execute("""SELECT t.input_snapshot, b.actor_id, b.paid, b.active FROM tasks t
            JOIN billing_tasks b ON b.task_id=t.id WHERE t.id=%s AND t.project_id=%s""",
                         (task['id'], project_id)).fetchone()
        _check(row and row['paid'] and row['active'] and row['actor_id'] == analyst.uid, 'analyst admission')
        _check(db.execute('SELECT count(*) AS n FROM model_calls').fetchone()['n'] == 0, 'no prior calls')
    snapshot = row['input_snapshot']
    material = snapshot['payload']
    _check(set(material) == {'fields', 'allowed_methods', 'allowed_modes', 'schema_version',
                             'output_language', 'research_summary', 'source_aliases'}, 'metadata-only request')
    _check(len(material['fields']) == 1 and material['fields'][0]['column'] == 'B'
           and material['fields'][0]['non_missing_count'] == 25 and not material['source_aliases'],
           'single synthetic column')
    frozen = snapshot['recommendation_policy']
    _check(frozen, 'local model policy')
    policy = ModelPolicy.model_validate(frozen['policy'])
    quote = reserve_micro_usd(policy, frozen['input_token_allowance'])
    _check(not policy.tools and policy.max_output_tokens <= 2_000 and quote <= 100_000,
           'small tool-free policy budget')
    return quote


def _execute(task):
    deadline = time.monotonic() + 300
    while True:
        state = run_recommendation_task(task['id'], task['revision'])
        _check(state is not None, 'worker lease or receipt persistence')
        if state['status'] not in ('running', 'queued'):
            return state
        # Resume the same saved response only. Never retry a POST with an uncertain outcome.
        with database_connection() as db:
            calls = db.execute('SELECT provider_response_id FROM model_calls WHERE task_id=%s',
                               (task['id'],)).fetchall()
        _check(len(calls) == 1 and calls[0]['provider_response_id'], 'safe GET continuation')
        _check(time.monotonic() < deadline, 'saved response still running')
        time.sleep(5)
        task = state


def _check_customer_views(customer, project_id, task_id):
    def public_keys(value):
        if isinstance(value, list):
            for item in value:
                yield from public_keys(item)
        elif isinstance(value, dict):
            for key, item in value.items():
                yield key
                yield from public_keys(item)

    balance = _json(customer.get(B + '/projects/' + project_id))
    views = [balance, _json(customer.get(B + '/orders')), _json(customer.get(P + '/' + project_id))]
    _check(customer.get(A + '/usage').status_code == 403, 'admin ledger isolation')
    for suffix in ('', '/workspace', '/events'):
        result = customer.get('/api/v1/tasks/' + task_id + suffix)
        if result.status_code == 200:
            views.append(result.json())
        else:
            _check(result.status_code in (403, 404), 'restricted task visibility')
    private = re.compile(r'micro_usd|tokens?|^usage$|^price_snapshot$|^provider_(object|response)_id$')
    _check(not any(private.search(k) for k in public_keys(views)), 'customer redaction')
    return balance['remaining_percent']


def _report(summary):
    print('BILLING_MODEL_CHECK ' + json.dumps(summary, sort_keys=True, separators=(',', ':')))


def test_one_assigned_recommendation(postgres_schema, monkeypatch):
    _check(postgres_schema.environment == 'test' and postgres_schema.url.database == 'paperassist_system_test'
           and postgres_schema.url.host in ('localhost', '127.0.0.1', '::1')
           and re.fullmatch(r'pa_test_[0-9a-f]{32}', postgres_schema.schema), 'disposable local PostgreSQL')
    # The shared conftest disables credentials for all normal tests. Only these keys are
    # read from local configuration, and no secret is copied into output or test data.
    for key in ('OPENAI_API_KEY', 'OPENAI_API_KEY_FILE', 'PAPERASSIST_ANALYSIS_RECOMMENDATION_POLICY_FILE'):
        monkeypatch.delenv(key, raising=False)
    configure_safe_logging()
    customer, analyst, admin = (signed_in(role) for role in ('customer', 'analyst', 'admin'))
    pid, task, path, material, headers = _prepare(customer, analyst, admin)
    quote = _validate_outbound(task, analyst, pid)
    _check(_balance(pid) == INITIAL, 'free preparation and quality control')
    _check(_check_customer_views(customer, pid, task['id']) == 100, 'initial percentage')
    if MODE in ('prepare', 'prepare_last'):
        _report({'mode': MODE, 'calls': 0, 'quote_micro_usd': quote,
                 'before_micro_usd': INITIAL, 'customer_redacted': True})
        return
    state = _execute(task)
    rows = _json(admin.get(A + '/usage', params={'project_id': pid}))['items']
    _check(len(rows) == 1, 'exactly one model call')
    row = rows[0]
    remaining = _balance(pid)
    summary = {key: row[key] for key in (
        'model', 'provider_provenance', 'task_status', 'status', 'input_tokens', 'cached_input_tokens',
        'output_tokens', 'cost_status', 'cost_micro_usd', 'charged_micro_usd', 'platform_micro_usd', 'reason',
    )}
    summary.update(mode=MODE, calls=len(rows), before_micro_usd=INITIAL, after_micro_usd=remaining,
                   quote_micro_usd=quote, price_version=row['price_snapshot']['version'])
    with database_connection() as db:
        receipt = db.execute("""SELECT provider_usage FROM usage_events WHERE call_id=%s
            AND event_type='observation' ORDER BY created_at DESC, id DESC LIMIT 1""",
                             (row['call_id'],)).fetchone()
        details = (receipt['provider_usage'] or {}).get('input_tokens_details', {}) if receipt else {}
        summary['cache_write_tokens'] = details.get('cache_write_tokens')
        count = db.execute('SELECT count(*) AS n FROM billing_usage_events WHERE task_id=%s',
                           (task['id'],)).fetchone()['n']
    if state['status'] != 'succeeded':
        summary['error_code'] = state.get('error_code')
        _report(summary)
        pytest.fail('Billing check failed at provider completion', pytrace=False)
    _report(dict(summary, stage='receipt'))
    _check(row['user_id'] == customer.uid and row['actor_id'] == analyst.uid and row['project_id'] == pid,
           'owner, delegate and billed project')
    _check(row['provider_provenance'] == 'openai_live' and row['status'] == 'completed', 'live provider evidence')
    cost = row['cost_micro_usd']
    _check(0 < cost <= quote and min(INITIAL, cost) == row['charged_micro_usd'] == INITIAL - remaining,
           'ledger and balance reconciliation')
    _check(count == 1 and row['platform_micro_usd'] == max(0, cost - INITIAL), 'single charge')
    replay = _json(analyst.post(path, json=material, headers=headers))
    _check(replay['id'] == task['id'] and _balance(pid) == remaining, 'idempotent replay')
    _check(_json(admin.get(A + '/usage', params={'project_id': pid}))['total'] == 1, 'single model submission')
    percent = _check_customer_views(customer, pid, task['id'])
    _check(percent == (max(1, 100 * remaining // INITIAL) if remaining else 0), 'customer percentage')
    summary.update(customer_redacted=True, remaining_percent=percent, replay_charged=False, analyst_attributed=True)
    if LAST:
        _check(cost > INITIAL and percent == remaining == 0, 'last task finishes at zero')
        topup = _json(order(customer, pid, 'topup', 'stripe'))
        _check(topup['mode'] == 'manual' and topup['test'] and not topup['payment_url'], 'test top-up')
        for _ in range(2):
            actual = _json(act(customer, topup, 'declare'))
            _check(actual['project_id'] == pid and _balance(pid) == 5_000_000, 'entire top-up retained')
        _json(act(admin, topup, 'verify', True, transaction_id='synthetic-test-topup'))
        _check(_balance(pid) == 5_000_000, 'no double grant on verification')
        after = _check_customer_views(customer, pid, task['id'])
        _check(after == 100 * 5_000_000 // (INITIAL + 5_000_000), 'post-top-up percentage')
        summary.update(after_topup_micro_usd=_balance(pid), after_topup_percent=after)
    _report(summary)
