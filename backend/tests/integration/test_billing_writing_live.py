"""Opt-in, single-submission paid SCI writing check. The default suite never contacts OpenAI."""

import json
import os
import re
import time
from threading import Event, Thread

import pytest

from app.adapters.task_execution_store import TaskExecutionStore
from app.core.safe_logging import configure_safe_logging
from app.db.database import database_connection
from app.domain.manuscript_writing.live_execution import execute_live
from app.domain.model_usage.contracts import ModelPolicy
from app.domain.model_usage.pricing import reserve_micro_usd
from app.domain.model_usage.sol_policy import DEFAULT_MODEL, standard_price
from app.domain.tasks.execution import run_task
from tests.api.test_customer_sci_workflow import article_request
from tests.api.test_manuscripts import body
from tests.integration.test_billing_live import INITIAL, _balance, _check, _check_customer_views, _json
from tests.helpers.billing import A, P, act, order, signed_in


MODE = os.getenv('PAPERASSIST_BILLING_WRITING_CHECK')
pytestmark = pytest.mark.skipif(MODE not in ('prepare', 'fixture', 'live'), reason='Explicit paid writing check disabled')
TITLE = 'How a fictional class describes shapes on illustrated cards'
METHOD = 'A fictional classroom exercise grouped invented descriptions of illustrated cards by shape.'
FINDING = 'In this fictional exercise, the descriptions grouped round cards separately from angular cards.'
INSTRUCTIONS = ('Write a brief English classroom demonstration. Use one short paragraph per required section. '
                'Keep the example explicitly fictional. Use no figures, citations, quantities or external facts.')


def _report(**summary):
    print('BILLING_WRITING_CHECK ' + json.dumps(summary, sort_keys=True, separators=(',', ':')))


def _post(client, path, material, key, status):
    return _json(client.post(path, json=material, headers={'Idempotency-Key': key}), status)


def _prepare(customer):
    settings = dict(article_type='research', proposed_title=TITLE,
                    target_journal=dict(choice='other', name='Fictional Classroom Journal'),
                    keywords=['education', 'cards', 'shapes', 'classification'],
                    figure_findings=[dict(id='classroom-exercise', finding=FINDING)],
                    body_length=dict(unit='words', min=60, max=180))
    draft = _post(customer, P, dict(name='Illustrated cards', research_topic=TITLE,
                                  project_type='sci', sci_settings=settings), 'classroom', 202)
    item = _json(order(customer, draft['draft_id'], 'basic', 'alipay'))
    _check(item['test'] and item['mode'] == 'manual' and not item['qr_image'], 'manual test order')
    grant = _json(act(customer, item, 'declare'))
    _check(grant['payment_status'] == 'pending' and grant['grant_status'] == 'granted', 'test grant')
    pid = grant['project_id']
    project = P + '/' + pid
    manuscripts = project + '/manuscripts'
    plan = _json(customer.get(manuscripts + '/candidates'))['paper_plan']
    base = body(title=plan['title'], methods={'study_design': METHOD}, paper_plan_token=plan['token'])
    manuscript = _post(customer, manuscripts, base, 'base', 201)
    task = run_task(manuscript['versions'][0]['task_id'], 1)
    _check(task['status'] == 'succeeded', 'local base manuscript')
    root = manuscripts + '/' + manuscript['id']
    preview = _post(customer, root + '/writing-previews',
                    article_request('research', instructions=INSTRUCTIONS), 'preview', 201)
    _check('reserved_micro_usd' not in preview and 'input_token_allowance' not in preview, 'customer preview')
    reference = dict(bundle_id=preview['id'], bundle_sha256=preview['bundle_sha256'])
    consent = dict(schema_version=2, confirmed=True,
                   tasks=[dict(logical_task_id='classroom', bundles=[reference])])
    authorization = _post(customer, project + '/writing-authorizations', consent, 'consent', 201)
    material = dict(schema_version=2, logical_task_id='classroom', authorization_id=authorization['id'], **reference)
    path = root + '/writing-requests'
    queued = _post(customer, path, material, 'write', 202)['task']
    return pid, queued, path, material


def _validate_outbound(pid, customer, task, material):
    with database_connection() as db:
        row = db.execute("""SELECT b.bundle_json, a.actor_id, a.active, a.paid FROM billing_tasks a
            JOIN manuscript_writing_bundles b ON a.project_id=b.project_id
            WHERE a.task_id=%s AND a.project_id=%s AND b.user_id=%s AND b.id=%s AND b.bundle_sha256=%s""",
            (task['id'], pid, customer.uid, material['bundle_id'], material['bundle_sha256'])).fetchone()
        _check(row and row['actor_id'] == customer.uid and row['paid'] and row['active'], 'customer admission')
        _check(db.execute('SELECT count(*) AS n FROM model_calls').fetchone()['n'] == 0, 'no initial calls')
    frozen = row['bundle_json']
    wire = json.loads(frozen['wire_json'])
    _check(isinstance(wire['input'], str) and not wire.get('tools') and not frozen.get('school_chapter_posts'),
           'one text-only request')
    payload = json.loads(wire['input'])
    _check(payload['document_kind'] == 'sci' and payload['article_type'] == 'research'
           and payload['mode'] == 'full_draft' and payload['instructions'] == INSTRUCTIONS, 'SCI input')
    _check(not payload['sources'] and not payload['evidence'] and not payload.get('illustrations')
           and [note['text'] for note in payload['paper_notes']] == [FINDING], 'only fictional material')
    _check(not any(value in frozen['wire_json'] for value in
                   (pid, customer.uid, task['id'], 'api_key', 'file_path', '@billing.test')), 'no local identifiers')
    policy = ModelPolicy.model_validate(frozen['policy_json'])
    quote = reserve_micro_usd(policy, frozen['input_token_allowance'])
    _check(not policy.tools and wire['model'] == policy.model == DEFAULT_MODEL and policy.price == standard_price()
           and wire['max_output_tokens'] == policy.max_output_tokens <= 12000
           and 0 < quote == frozen['reserved_micro_usd'] <= 500_000, 'single request budget')
    return quote


def _slice(repository, task, provider):
    # The general-purpose test worker accepts fixture providers only. Exercise the
    # actual writing operation with its own lease and the official adapter here.
    lease = repository.claim(task['id'], task['revision'], task_type='manuscript_writing')
    _check(lease is not None, 'writing lease')
    stop = Event()

    def keep_lease():
        while not stop.wait(10):
            if not repository.heartbeat(lease):
                return

    renewal = Thread(target=keep_lease, daemon=True)
    renewal.start()
    try:
        return execute_live(repository, lease, provider)
    finally:
        stop.set()
        renewal.join(timeout=2)


def _execute(task, monkeypatch):
    if MODE == 'fixture':
        from collections import defaultdict
        from tests.integration.test_customer_sci_to_word import SciFixtureProvider
        provider = SciFixtureProvider(defaultdict(lambda: dict(text='Fictional classroom example.')))
        return _slice(TaskExecutionStore(), task, provider), 0
    _check(MODE == 'live', 'explicit live authorization')
    from app.adapters.models.openai_responses import OpenAIResponsesProvider
    from app.domain.explanation_policy import explanation_api_key

    # Restore only the authorized local server setting during client construction.
    # OPENAI_API_KEY_FILE stays disabled, as do normal live workers in this test DB.
    with monkeypatch.context() as config:
        config.delenv('OPENAI_API_KEY', raising=False)
        provider = OpenAIResponsesProvider(api_key=explanation_api_key())
    repository = TaskExecutionStore()
    deadline = time.monotonic() + 300
    polls = 0
    try:
        while True:
            current = _slice(repository, task, provider)
            if not current or current['status'] not in ('running', 'queued'):
                return current, polls
            with database_connection() as db:
                rows = db.execute('SELECT provider_response_id FROM model_calls WHERE task_id=%s',
                                  (task['id'],)).fetchall()
            if len(rows) != 1 or not rows[0]['provider_response_id'] or time.monotonic() >= deadline:
                return current, polls
            # A saved response is required to enter the gateway's read-only resume path.
            time.sleep(5)
            polls += 1
            task = current
    finally:
        provider.close()


def _verify(customer, admin, pid, task, path, material, quote, state, polls):
    remaining = _balance(pid)
    rows = _json(admin.get(A + '/usage', params={'project_id': pid}))['items']
    summary = dict(mode=MODE, calls=len(rows), polls=polls, quote_micro_usd=quote,
                   before_micro_usd=INITIAL, after_micro_usd=remaining)
    if len(rows) != 1:
        _report(**summary)
        pytest.fail('Billing check failed at single call', pytrace=False)
    row = rows[0]
    for key in ('model', 'provider_provenance', 'task_status', 'status', 'input_tokens', 'cached_input_tokens',
                'output_tokens', 'cost_status', 'cost_micro_usd', 'charged_micro_usd', 'platform_micro_usd', 'reason'):
        summary[key] = row[key]
    with database_connection() as db:
        proof = db.execute("""SELECT provider_state->'submission_provenance' AS origin,
                provider_response_id IS NOT NULL AS has_receipt,
                (SELECT count(*) FROM billing_usage_events e WHERE e.call_id=c.id) AS settlements,
                (SELECT u.provider_usage->'input_tokens_details'->'cache_write_tokens'
                 FROM usage_events u WHERE u.call_id=c.id AND u.event_type='observation'
                 ORDER BY u.created_at DESC,u.id DESC LIMIT 1) AS cache_writes
            FROM model_calls c WHERE c.id=%s""", (row['call_id'],)).fetchone()
    evidence = proof['origin'] or {}
    official = (proof['has_receipt'] and evidence.get('kind') == 'openai_live'
                and evidence.get('transport') == 'official_default' and evidence.get('adapter') == 'openai_responses'
                and evidence.get('operation') == 'frozen_writing')
    summary.update(cache_write_tokens=proof['cache_writes'], settlements=proof['settlements'],
                   price_version=row['price_snapshot']['version'], official_receipt=official)
    _report(stage='receipt', **summary)
    replay = _post(customer, path, material, 'write', 200)
    after = _json(admin.get(A + '/usage', params={'project_id': pid}))
    _check(replay['task']['id'] == task['id'] and _balance(pid) == remaining and after['total'] == 1,
           'idempotent replay')
    saved = _json(customer.get(path + '/' + task['id']))
    candidate = saved.get('candidate') or {}
    _check(state and state['status'] == 'succeeded' and candidate.get('sections')
           and saved['published_revision'] is None, 'unpublished candidate')
    expected = official if MODE == 'live' else evidence.get('kind') == 'synthetic_fixture'
    _check(expected and row['status'] == 'completed' and row['model'] == DEFAULT_MODEL, 'response origin')
    _check(row['user_id'] == customer.uid == row['actor_id'] and row['project_id'] == pid, 'owner and actor')
    _check(0 < row['charged_micro_usd'] == row['cost_micro_usd'] == INITIAL - remaining <= quote
           and row['platform_micro_usd'] == 0 and proof['settlements'] == 1, 'one project debit')
    percent = _check_customer_views(customer, pid, task['id'])
    _check(percent == max(1, 100 * remaining // INITIAL), 'customer percentage')
    _report(stage='verified', sections=len(candidate['sections']), customer_redacted=True,
            remaining_percent=percent, replay_charged=False, **summary)


def test_one_paid_sci_writing_task(postgres_schema, monkeypatch):
    _check(postgres_schema.environment == 'test' and postgres_schema.url.database == 'paperassist_system_test'
           and postgres_schema.url.host in ('localhost', '127.0.0.1', '::1')
           and re.fullmatch(r'pa_test_[0-9a-f]{32}', postgres_schema.schema), 'local disposable PostgreSQL')
    configure_safe_logging()
    customer = signed_in('customer')
    pid, task, path, material = _prepare(customer)
    quote = _validate_outbound(pid, customer, task, material)
    _check(_balance(pid) == INITIAL and _check_customer_views(customer, pid, task['id']) == 100, 'free preparation')
    if MODE == 'prepare':
        _report(mode=MODE, calls=0, quote_micro_usd=quote, customer_redacted=True)
        return
    admin = signed_in('admin')
    state, polls = _execute(task, monkeypatch)
    _verify(customer, admin, pid, task, path, material, quote, state, polls)
