"""Local PostgreSQL and HTTP acceptance for one-off purchases, without a payment network."""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.db.database import database_connection, migrate_database, verify_runtime_permissions
from app.main import app
from tests.helpers.billing import A, B, P, ANALYSIS, act, draft, ok, order, signed_in

THESIS = dict(
    name='Thesis',
    research_topic='Research question',
    project_type='thesis',
    thesis_requirements=dict(
        education_level='硕士', school='School', title='Title', keywords=['one', 'two', 'three', 'four']
    ),
)
SCI = dict(
    name='SCI',
    research_topic='Results',
    project_type='sci',
    sci_settings=dict(
        article_type='research',
        proposed_title='A title',
        target_journal={'choice': 'science'},
        keywords=['one', 'two', 'three', 'four'],
    ),
)


def test_checkout_preserves_saved_output_language_and_defaults_new_projects_to_english():
    buyer = signed_in('customer')
    old = draft(buyer, dict(ANALYSIS, default_output_language='zh-CN'), key='saved')
    prior_order = ok(order(buyer, old))
    current = draft(buyer, key='new')
    assert ok(buyer.get(f'{B}/drafts/{current}'))['project']['default_output_language'] == 'en'
    assert draft(buyer, key='saved') == old
    assert buyer.post(P, json=dict(ANALYSIS, default_output_language='en'),
                      headers={'Idempotency-Key': 'saved'}).status_code == 409
    assert ok(buyer.get(f'{B}/drafts/{old}'))['project']['default_output_language'] == 'zh-CN'
    for item, expected in ((prior_order, 'zh-CN'), (ok(order(buyer, current)), 'en')):
        assert item['test']
        pid = ok(act(buyer, item, 'declare'))['project_id']
        assert ok(buyer.get(f'{P}/{pid}'))['default_output_language'] == expected
    replay = ok(buyer.post(P, json=ANALYSIS, headers={'Idempotency-Key': 'saved'}))
    assert replay['default_output_language'] == 'zh-CN'


def test_form_validation_receipts_and_exemption():
    buyer, admin = signed_in('customer'), signed_in('admin')
    bad = dict(ANALYSIS, delivery_kinds=['sci_draft'])
    assert buyer.post(P, json=bad, headers={'Idempotency-Key': 'bad'}).status_code == 422
    assert (
        buyer.post(P, json=dict(ANALYSIS, exempt=True), headers={'Idempotency-Key': 'bad'}).status_code == 422
    )
    assert buyer.post(P, json=ANALYSIS).status_code == 422
    first = draft(buyer, key='first')
    assert draft(buyer, key='first') == first
    for target in ({'draft_id': first, 'project_id': '  '}, {'draft_id': ' ', 'project_id': 'p'}):
        invalid = dict(target, product='basic' if target['draft_id'] == first else 'topup', channel='alipay')
        response = buyer.post(B + '/orders', json=invalid, headers={'Idempotency-Key': uuid4().hex})
        assert response.status_code == 422
    assert ok(buyer.get(B + '/orders'))['total'] == 0
    assert buyer.get('/api/v1/project-create-requests/first').status_code == 404
    assert ok(buyer.get(P)) == []
    assert ok(buyer.get(B + '/drafts'))['total'] == 1
    assert (
        buyer.post(P, json=dict(ANALYSIS, name='changed'), headers={'Idempotency-Key': 'first'}).status_code
        == 409
    )
    assert buyer.get(A + '/settings').status_code == 403
    for flag in (True, False):
        ok(admin.put(f'{A}/users/{buyer.uid}', json={'exempt': flag, 'reason': 'pilot'}))
        if flag:
            free = ok(buyer.post(P, json=ANALYSIS, headers={'Idempotency-Key': 'pilot'}), 201)
    assert ok(buyer.get(f"{B}/projects/{free['id']}"))['kind'] == 'exempt'
    assert draft(buyer) != first
    assert ok(buyer.post(P, json=ANALYSIS, headers={'Idempotency-Key': 'pilot'}))['id'] == free['id']


@pytest.mark.initial_revision('0098_analysis_task_receipts')
def test_upgrade_tags_only_previous_projects(postgres_migration_config):
    from tests.db.test_task_schema import seed_owner

    with database_connection(write=True) as db:
        seed_owner(db)
    migrate_database()
    with database_connection() as db:
        verify_runtime_permissions(db.raw_connection, db.config)
        assert (
            db.execute("SELECT kind FROM billing_projects WHERE project_id='p'").fetchone()['kind']
            == 'legacy'
        )
        activated = db.execute('SELECT activated_at FROM billing_activation').fetchone()['activated_at']
    buyer = signed_in('customer')
    o = ok(order(buyer, draft(buyer)))
    project = ok(act(buyer, o, 'declare'))['project_id']
    migrate_database()
    with database_connection() as db:
        assert (
            db.execute('SELECT activated_at FROM billing_activation').fetchone()['activated_at'] == activated
        )
        assert (
            db.execute('SELECT kind FROM billing_projects WHERE project_id=%s', (project,)).fetchone()['kind']
            == 'paid'
        )


def test_billing_admin_can_identify_accounts_and_projects_without_research_details():
    buyer, admin = signed_in('customer'), signed_in('admin')
    item = ok(order(buyer, draft(buyer, dict(ANALYSIS, research_topic='PRIVATE TOPIC'))))
    pid = ok(act(buyer, item, 'declare'))['project_id']
    ok(act(admin, item, 'verify', True, transaction_id='test-receipt'))
    history = ok(admin.get(f"{A}/orders/{item['id']}/audit"))['items']
    assert any(row['actor_email'] == 'buyer-admin@billing.test' for row in history)
    events = ok(admin.get(A + '/audit', params={'project_id':pid}))['items']
    assert any(row['project_name'] == 'Study' and row['user_email'] == 'buyer-customer@billing.test' for row in events)
    assert 'PRIVATE TOPIC' not in str(events)
    assert 'actor_email' in ok(admin.get(f'{A}/projects/{pid}/ledger'))['items'][0]


def test_both_channels_all_products_access_and_snapshot():
    buyer, admin, other = signed_in('customer'), signed_in('admin'), signed_in('customer', 'other')
    for index, (body, plan, channel, price) in enumerate(
        [
            (SCI, 'basic', 'stripe', 1900),
            (SCI, 'pro', 'alipay', 24900),
            (THESIS, 'basic', 'alipay', 14900),
            (THESIS, 'pro', 'stripe', 2900),
            (ANALYSIS, 'basic', 'stripe', 1900),
            (ANALYSIS, 'pro', 'alipay', 24900),
        ]
    ):
        key = f'form-{index}'
        target = draft(buyer, body, key)
        assert ok(buyer.get(f'{B}/drafts/{target}'))['project']['name'] == body['name']
        assert other.get(f'{B}/drafts/{target}').status_code == 404
        item = ok(order(buyer, target, plan, channel, key))
        assert item['test'] and item['amount_minor'] == price and item['payment_status'] == 'unpaid'
        assert ok(order(buyer, target, plan, channel, key))['id'] == item['id']
        assert other.get(f"{B}/orders/{item['id']}").status_code == 404
        assert act(other, item, 'declare').status_code == 404
        assert not any('micro_usd' in k for k in item)
        opened = ok(act(buyer, item, 'declare'))
        pid = opened['project_id']
        assert pid and opened['payment_status'] == 'pending' and opened['grant_status'] == 'granted'
        assert ok(buyer.get(f'{B}/projects/{pid}'))['pending'] is True
        assert ok(buyer.get(B + '/projects', params={'ids': pid}))['items'][0]['pending'] is True
        assert ok(buyer.get('/api/v1/project-create-requests/' + key))['id'] == pid
        assert ok(act(buyer, item, 'declare'))['project_id'] == pid
        extra = ok(order(buyer, pid, 'topup', channel))
        assert extra['amount_minor'] == (1000 if channel == 'stripe' else 7900)
        assert ok(act(buyer, extra, 'declare'))['project_id'] == pid
        assert order(other, pid, 'topup').status_code == 404
        assert other.get(f'{B}/projects/{pid}').status_code == 404
        for it in (item, extra):
            for _ in range(2):
                assert (
                    ok(act(admin, it, 'verify', True, transaction_id='receipt-' + it['id']))['payment_status']
                    == 'verified'
                )
        balance = ok(buyer.get(f'{B}/projects/{pid}'))
        assert balance == dict(
            project_id=pid, plan=plan, kind='paid', remaining_percent=100, frozen=False, pending=False
        )
        ledger = ok(admin.get(f'{A}/projects/{pid}/ledger'))['items']
        assert (
            len(ledger) == 2
            and sum(v['delta_micro_usd'] for v in ledger) == (13 if plan == 'basic' else 20) * 10**6
        )
    assert len(ok(buyer.get(P))) == 6
    assert sum(s['verified_minor'] for s in ok(admin.get(A + '/stats'))['sales']) == 0


def test_atomic_two_slots_exception_review_and_correction():
    c, a = signed_in('customer'), signed_in('admin')
    first = ok(order(c, draft(c), 'pro', 'stripe'))
    pid = ok(act(c, first, 'declare'))['project_id']
    extras = [ok(order(c, pid, 'topup')) for _ in range(3)]
    with ThreadPoolExecutor(3) as pool:
        result = list(pool.map(lambda item: ok(act(c, item, 'declare')), extras))
    assert sorted(r['payment_status'] for r in result) == ['pending', 'review', 'review']
    assert ok(c.get(B + '/catalog'))['pending_count'] == 2
    assert order(c, pid, 'topup', 'stripe').status_code == 409
    assert ok(act(a, first, 'unmatched', True))['payment_status'] == 'pending'
    assert (
        ok(act(c, first, 'reference', transaction_id='test-reference'))['transaction_id'] == 'test-reference'
    )
    assert ok(act(a, first, 'reject', True, reason='missing'))['grant_status'] == 'frozen'
    assert ok(c.get(B + '/projects/' + pid))['frozen']
    assert not ok(act(a, first, 'restore', True, reason='found'))['grant_status'] == 'frozen'
    assert not ok(c.get(B + '/projects/' + pid))['frozen']
    ok(act(a, first, 'verify', True, transaction_id='receipt'))
    review = next(i for i in result if i['payment_status'] == 'review')
    assert act(a, review, 'verify', True, transaction_id='receipt-2').status_code == 200
    dup = next(i for i in result if i['payment_status'] == 'pending')
    duplicate = act(a, dup, 'verify', True, transaction_id='receipt-2')
    assert duplicate.status_code == 409
    assert duplicate.json()['detail']['code'] == 'billing_transaction_claimed'
    assert ok(order(c, pid, 'topup', 'stripe'))['can_pay']
    assert len(ok(a.get(f'{A}/projects/{pid}/ledger'))['items']) == 3


def test_new_prices_do_not_mutate_old_orders_and_adjustments_preserve_percentage():
    c, a = signed_in('customer'), signed_in('admin')
    item = ok(order(c, draft(c)))
    config = ok(a.get(A + '/settings'))
    basic = next(p for p in config['products'] if p['code'] == 'basic')
    basic.update(cny_fen=15900, grant_micro_usd=9000000)
    ok(a.put(A + '/settings', json=config))
    assert ok(order(c, draft(c)))['amount_minor'] == 15900
    old = ok(act(c, item, 'declare'))
    pid = old['project_id']
    assert old['amount_minor'] == 14900
    row = ok(a.get(A + '/projects', params={'user_id': c.uid}))['items'][0]
    assert row['balance_micro_usd'] == 8000000
    assert a.post(f'{A}/projects/{pid}/adjust', json={'delta_micro_usd': -1}).status_code == 422
    ok(
        a.post(
            f'{A}/projects/{pid}/adjust',
            headers={'Idempotency-Key': 'correction'},
            json={'reason': 'correction', 'delta_micro_usd': -1},
        )
    )
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_projects SET balance_micro_usd=1 WHERE project_id=%s', (pid,))
    assert ok(c.get(B + '/projects/' + pid))['remaining_percent'] == 1
    assert ok(c.get(B + '/projects', params={'ids': pid}))['items'][0]['remaining_percent'] == 1
    assert (
        a.post(
            f'{A}/projects/{pid}/adjust',
            headers={'Idempotency-Key': 'invalid'},
            json={'reason': 'invalid', 'delta_micro_usd': -2},
        ).status_code
        == 409
    )
    assert ok(a.get(A + '/orders', params={'amount_minor': 14900, 'q': item['number']}))['total'] == 1
    assert ok(a.get(A + '/orders', params={'q': 'absent'}))['total'] == 0
    assert ok(a.get(A + '/orders/' + item['id'] + '/audit'))['items']
    assert (
        c.post(f'{A}/projects/{pid}/adjust', json={'reason': 'mine', 'delta_micro_usd': 5}).status_code == 403
    )
    assert signed_in('analyst').get(A + '/orders').status_code == 403


def test_draft_edit_and_concurrent_declaration():
    c = signed_in('customer')
    d = draft(c)
    saved = ok(c.post(P, json=THESIS, headers={'Idempotency-Key': 'v2', 'Billing-Draft-Id': d}), 202)
    assert ok(c.get(B + '/drafts'))['total'] == 1
    d = saved['draft_id']
    before = ok(order(c, d))
    assert ok(c.get(B + '/drafts/' + d))['order_id'] == before['id']
    assert (
        c.post(P, json=ANALYSIS, headers={'Idempotency-Key': 'v3', 'Billing-Draft-Id': d}).status_code == 409
    )
    ok(act(c, before, 'cancel'))
    o = ok(order(c, d, 'pro', 'stripe'))
    with ThreadPoolExecutor(3) as pool:
        pids = set(pool.map(lambda _: ok(act(c, o, 'declare'))['project_id'], range(3)))
    assert len(pids) == 1 and len(ok(c.get(P))) == 1
    assert ok(c.get(f'{P}/{pids.pop()}/thesis-requirements'))['school'] == 'School'


@pytest.mark.parametrize('channel', ['stripe', 'alipay'])
def test_automatic_verification_retry_and_late_receipts(monkeypatch, channel):
    from app.adapters import payment_gateways as gw
    from app.adapters.storage import ProjectStore

    c, a = signed_in('customer'), signed_in('admin')
    manual = ok(order(c, draft(c), 'basic', channel))
    ok(act(c, manual, 'declare'))
    ok(act(c, ok(order(c, draft(c), 'basic', channel)), 'declare'))
    monkeypatch.setattr(gw, 'gateway_configured', lambda *args: True)
    config = ok(a.get(A + '/settings'))
    next(ch for ch in config['channels'] if ch['code'] == channel)['mode'] = 'automatic'
    ok(a.put(A + '/settings', json=config))
    assert ok(c.get(B + '/catalog'))['pending_count'] == 2
    monkeypatch.setattr(
        gw,
        'create_checkout',
        lambda o: dict(provider_order_id='provider' + o['id'], payment_url='', qr_code=''),
    )
    auto = ok(order(c, draft(c), 'pro', channel))
    assert auto['mode'] == 'automatic'
    assert act(c, auto, 'declare').status_code == 409
    assert act(a, auto, 'verify', True, transaction_id='not-valid').status_code == 409
    assert ok(act(c, auto, 'cancel'))['payment_status'] == 'cancelled'
    assert ok(act(a, manual, 'verify', True, transaction_id='existing'))['payment_status'] == 'verified'
    transaction = 'pi_1234' if channel == 'stripe' else '12345'

    def event(status='paid', **changes):
        return gw.PaymentResult(
            **(
                dict(
                    order_id=auto['id'],
                    channel=channel,
                    environment='test',
                    provider_order_id='provider' + auto['id'],
                    transaction_id=transaction if status == 'paid' else '',
                    amount_minor=auto['amount_minor'],
                    currency=auto['currency'],
                    status=status,
                    event_id='evt',
                )
                | changes
            )
        )

    webhook = B + '/webhooks/' + channel + '/test'
    public = TestClient(app)
    assert public.post(webhook, content=b'forged').status_code == 400
    for bad in [event(amount_minor=1), event(currency='EUR'), event(provider_order_id='mismatch')]:
        monkeypatch.setattr(gw, 'verify_webhook', lambda *args: bad)
        assert public.post(webhook, content=b'bad').status_code == 400
    monkeypatch.setattr(gw, 'verify_webhook', lambda *args: event('pending'))
    assert public.post(webhook, content=b'pending').status_code == 200
    assert ok(c.get(B + '/orders/' + auto['id']))['project_id'] is None
    monkeypatch.setattr(gw, 'verify_webhook', lambda *args: event())
    with monkeypatch.context() as m:

        def fail(*args):
            raise RuntimeError('private details')

        m.setattr(ProjectStore, '_insert_project', fail)
        assert public.post(webhook, content=b'paid').status_code == 200
        failed = ok(c.get(B + '/orders/' + auto['id']))
        assert (failed['payment_status'], failed['grant_status']) == ('verified', 'failed')
    granted = ok(act(c, auto, 'retry'))
    assert granted['grant_status'] == 'granted'
    assert public.post(webhook, content=b'replay').status_code == 200
    monkeypatch.setattr(gw, 'verify_webhook', lambda *args: event('expired'))
    assert public.post(webhook, content=b'late').status_code == 200
    assert ok(c.get(B + '/orders/' + auto['id']))['payment_status'] == 'verified'
    assert len(ok(a.get(f"{A}/projects/{granted['project_id']}/ledger"))['items']) == 1
    assert ok(a.get(A + '/orders/' + auto['id'] + '/audit'))['items']
    # A client that lost the checkout response recovers through its original order.
    with monkeypatch.context() as m:

        def offline(*args):
            raise gw.GatewayError('payment_timeout')

        m.setattr(gw, 'create_checkout', offline)
        lost = ok(order(c, draft(c), 'pro', channel))
        assert lost['payment_status'] == 'unpaid'
    ok(act(c, lost, 'query'))
    paid = event(
        order_id=lost['id'], provider_order_id='provider' + lost['id'], transaction_id=transaction + '2'
    )
    monkeypatch.setattr(gw, 'query_payment', lambda *args: paid)
    assert ok(act(c, lost, 'query'))['grant_status'] == 'granted'


def test_non_admin_cannot_read_usage_or_embedded_model_budget(monkeypatch):
    import hashlib
    import json
    from app.adapters.storage import ProjectStore

    analyst, customer, admin = signed_in('analyst'), signed_in('customer'), signed_in('admin')
    for client in (customer, analyst):
        for path in (
            '/api/v1/projects/x/model-usage',
            '/api/v1/tasks/x/model-usage',
            '/api/v1/me/usage',
            A + '/usage',
        ):
            assert client.get(path).status_code == 403
    editorial = 'This single response has 256 output tokens for all prose, numeric bindings, citations and JSON.'
    user_text = 'max_output_tokens in an article. ' + editorial
    wire = json.dumps({'model': 'test', 'max_output_tokens': 256, 'input': user_text,
                       'instructions': 'Keep the evidence. ' + editorial + ' Use compact JSON.'})
    payload = {
        'wire_json': wire,
        'wire_sha256': 'original',
        'wire_bytes': len(wire),
        'bundle_sha256': 'signed',
        'policy_json': {'model': 'test', 'price': {'version': 'test', 'input_micro_usd_per_million': 1}},
        'input_token_allowance': 8,
        'reserved_micro_usd': 50,
        'input_token_limit': 250,
        'price_version': 'internal',
        'article': {'wire_json': 'customer field', 'wire_sha256': 'experiment field'},
        'items': [{'usage': {'input_tokens': 10, 'output_tokens': 11}, 'estimated_cost_micro_usd': 20}],
    }
    monkeypatch.setattr(ProjectStore, 'project_creation_request', lambda self, key: payload)
    path = '/api/v1/project-create-requests/a'
    for client in (customer, analyst):
        view = ok(client.get(path))
        assert view['policy_json'] == {'model': 'test'}
        assert view['items'] == [{'usage': {}}]
        assert view['bundle_sha256'] == 'signed'
        preview = json.loads(view['wire_json'])
        assert 'max_output_tokens' not in preview
        assert preview['input'] == user_text
        assert 'output tokens' not in preview['instructions']
        assert 'Keep the evidence.' in preview['instructions'] and 'Use compact JSON.' in preview['instructions']
        assert view['wire_bytes'] == len(view['wire_json'].encode())
        assert view['wire_sha256'] == hashlib.sha256(view['wire_json'].encode()).hexdigest()
        assert all(
            k not in view
            for k in ('reserved_micro_usd', 'input_token_allowance', 'input_token_limit', 'price_version')
        )
        assert view['article'] == payload['article']
    assert ok(admin.get(path)) == payload


def test_recovery_closes_ambiguous_checkouts_without_duplicate_collection(monkeypatch):
    from app.adapters import payment_gateways as gw
    from app.domain.billing.payments import poll_due

    c, a = signed_in('customer'), signed_in('admin')
    monkeypatch.setattr(gw, 'gateway_configured', lambda *args: True)

    def offline(*args):
        raise gw.GatewayError('payment_timeout')

    monkeypatch.setattr(gw, 'create_checkout', offline)
    config = ok(a.get(A + '/settings'))
    for ch in config['channels']:
        ch['mode'] = 'automatic'
    ok(a.put(A + '/settings', json=config))
    stale = ok(order(c, draft(c), 'basic', 'stripe'))
    cancelled = ok(order(c, draft(c), 'basic', 'alipay'))
    ok(act(c, cancelled, 'cancel'))
    with database_connection(write=True) as db:
        db.execute("UPDATE billing_orders SET created_at=now()-interval '26 hours',next_check_at=now()")

    def unexpected(*args):
        raise AssertionError('An old payment attempt cannot start a new checkout.')

    monkeypatch.setattr(gw, 'create_checkout', unexpected)
    assert ok(act(c, stale, 'query'))['payment_status'] == 'expired'
    poll_due()
    with database_connection() as db:
        assert not db.execute('SELECT id FROM billing_orders WHERE next_check_at IS NOT NULL').fetchall()
    paid = gw.PaymentResult(stale['id'], 'stripe', 'test', 'session', 'pi_Late', 1900, 'USD', 'paid')
    monkeypatch.setattr(gw, 'verify_webhook', lambda *args: paid)
    assert TestClient(app).post(B + '/webhooks/stripe/test', content=b'signed').status_code == 200
    assert ok(c.get(B + '/orders/' + stale['id']))['grant_status'] == 'granted'


def test_alipay_qr_status_query_never_reissues_precreation(monkeypatch):
    from app.adapters import payment_gateways as gw

    c, a = signed_in('customer'), signed_in('admin')
    monkeypatch.setattr(gw, 'gateway_configured', lambda *args: True)
    config = ok(a.get(A + '/settings'))
    next(ch for ch in config['channels'] if ch['code'] == 'alipay')['mode'] = 'automatic'
    ok(a.put(A + '/settings', json=config))
    calls = []

    def checkout(data):
        calls.append(data['id'])
        return dict(provider_order_id='once', payment_url='local-placeholder', qr_code='local-qr')

    monkeypatch.setattr(gw, 'create_checkout', checkout)
    item = ok(order(c, draft(c)))

    def result(status):
        return gw.PaymentResult(
            item['id'], 'alipay', 'test', 'once', '123456' if status == 'paid' else '', 14900, 'CNY', status
        )

    monkeypatch.setattr(gw, 'query_payment', lambda o: result('pending'))
    assert ok(act(c, item, 'query'))['payment_status'] == 'unpaid'
    assert calls == [item['id']]
    monkeypatch.setattr(gw, 'query_payment', lambda o: result('paid'))
    assert ok(act(c, item, 'query'))['payment_status'] == 'verified'
    with database_connection() as db:
        row = db.execute('SELECT * FROM billing_orders WHERE id=%s', (item['id'],)).fetchone()
        assert not row['payment_url'] and not row['qr_image'] and not row['next_check_at']


def test_statistics_are_separate_by_currency_period_and_payment_state():
    c, a = signed_in('customer'), signed_in('admin')
    basic = ok(order(c, draft(c), 'basic', 'stripe'))
    pid = ok(act(c, basic, 'declare'))['project_id']
    topup = ok(order(c, pid, 'topup', 'alipay'))
    review = ok(order(c, pid, 'topup', 'stripe'))
    ok(act(c, topup, 'declare'))
    assert ok(act(c, review, 'declare'))['payment_status'] == 'review'
    ok(act(a, basic, 'verify', True, transaction_id='example-sale-one'))
    test = ok(order(c, draft(c), 'pro', 'alipay'))
    ok(act(c, test, 'declare'))
    ok(act(a, test, 'verify', True, transaction_id='example-sale-test'))

    def sales(**params):
        result = ok(a.get(A + '/stats', params=params))
        return {row['currency']: row for row in result['sales']}, result['gross_micro_usd']

    # Only local synthetic rows are tagged to exercise production aggregation.
    assert all(
        row['verified_minor'] == row['pending_minor'] == row['review_minor'] == 0
        for row in sales()[0].values()
    )
    for period in ('month', 'day'):
        assert a.get(A + '/stats', params={'period': period, 'date': '9999-12-31'}).status_code == 422
    assert a.get(A + '/orders', params={'end': '9999-12-31'}).status_code == 422
    with database_connection(write=True) as db:
        assert db.config.environment == 'test'
        db.execute(
            """UPDATE billing_orders SET environment='live', declared_at='2024-02-28 23:10:00Z',
            verified_at=CASE WHEN payment_status='verified' THEN '2024-02-29 00:00:00Z'::timestamptz END
            WHERE project_id=%s""",
            (pid,),
        )
    rows, gross = sales(period='day', date='2024-02-29')
    assert rows['USD']['basic_count'] == 1 and rows['USD']['verified_minor'] == 1900 and gross == 19_000_000
    assert rows['CNY']['pending_minor'] == 0
    rows, gross = sales(period='month', date='2024-02-02', project_id=pid)
    assert rows['CNY']['pending_minor'] == 7900 and rows['CNY']['verified_minor'] == 0
    assert rows['USD']['topup_count'] == 0 and rows['USD']['pro_count'] == 0
    assert rows['USD']['review_minor'] == 1000 and rows['USD']['pending_minor'] == 0
    ok(act(a, topup, 'verify', True, transaction_id='example-sale-two'))
    rows, gross = sales()
    assert rows['CNY']['verified_minor'] == rows['CNY']['topup_minor'] == 7900
    assert rows['CNY']['topup_count'] == 1 and rows['CNY']['pending_minor'] == 0
    assert gross is None
    assert sum(row['verified_minor'] for row in sales(project_id='another-project')[0].values()) == 0


def test_frozen_project_is_read_only_for_customer_and_assigned_analyst():
    from tests.api.test_project_assignments import assign

    c, a, analyst = signed_in('customer'), signed_in('admin'), signed_in('analyst')
    pid = ok(act(c, ok(order(c, draft(c))), 'declare'))['project_id']
    other = ok(act(c, ok(order(c, draft(c))), 'declare'))['project_id']
    assert assign(a, P + '/' + pid, analyst.uid, 0).status_code == 200
    ok(a.post(f'{A}/projects/{pid}/freeze', json={'reason': 'investigate receipt'}))
    language = {'default_output_language': 'zh-CN'}
    assert ok(c.get(f'{P}/{pid}'))['id'] == pid
    blocked = c.patch(f'{P}/{pid}/language', json=language)
    assert blocked.status_code == 409 and blocked.json()['detail']['code'] == 'billing_frozen'
    from tests.api.test_excel import workbook_bytes

    upload = analyst.post(f'{P}/{pid}/files', files={'file': ('study.xlsx', workbook_bytes())})
    assert upload.status_code == 409 and upload.json()['detail']['code'] == 'billing_frozen'
    assert ok(c.patch(f'{P}/{other}/language', json=language))['default_output_language'] == 'zh-CN'
    ok(a.post(f'{A}/projects/{pid}/unfreeze', json={'reason': 'resolved'}))
    assert ok(c.patch(f'{P}/{pid}/language', json=language))['default_output_language'] == 'zh-CN'


def test_adjustments_are_idempotent_and_require_a_reason_and_key():
    c, a = signed_in('customer'), signed_in('admin')
    pid = ok(act(c, ok(order(c, draft(c))), 'declare'))['project_id']
    endpoint = f'{A}/projects/{pid}/adjust'
    body = dict(reason='one correction', delta_micro_usd=200_000)
    headers = {'Idempotency-Key': 'adjust-1'}
    assert a.post(endpoint, json=body).status_code == 422
    with ThreadPoolExecutor(3) as pool:
        results = list(pool.map(lambda _: a.post(endpoint, json=body, headers=headers).status_code, range(3)))
    assert results == [200, 200, 200]
    assert a.post(endpoint, json=body | {'delta_micro_usd': 123}, headers=headers).status_code == 409
    assert ok(a.get(f'{A}/projects/{pid}/ledger'))['total'] == 2
    assert ok(a.get(f'{A}/projects', params={'q': pid}))['items'][0]['balance_micro_usd'] == 8_200_000


def test_manual_placeholders_require_empty_materials_and_keep_real_asset_checks():
    from types import SimpleNamespace
    from app.adapters import payment_gateways as gw
    from app.domain.billing.catalog import checkout_environment as resolve

    fake = SimpleNamespace(config=SimpleNamespace(environment='production'))
    empty = dict(stripe_qr_image=None, qr_image=None)
    for channel, field, other_field, target in (
        ('stripe', 'stripe_qr_image', 'qr_image', 'https://buy.stripe.com/OfflineFixture'),
        ('alipay', 'qr_image', 'stripe_qr_image', 'https://qr.alipay.com/fixture'),
    ):
        settings = dict(code=channel, mode='manual', test=False, enabled=True)
        assert resolve(fake, settings, empty, automatic_enabled=False) == 'placeholder'
        assert resolve(fake, settings, empty, automatic_enabled=True) is None
        assert resolve(fake, settings | dict(test=True), empty, automatic_enabled=False) is None
        assert resolve(fake, settings | dict(enabled=False), empty, automatic_enabled=False) is None
        image = gw.qr_data_url(target)
        assert resolve(fake, settings, empty | {field: image}, automatic_enabled=False) == 'live'
        assert resolve(fake, settings, empty | {other_field: image}, automatic_enabled=False) is None
        assert resolve(fake, settings, empty | {field: 'broken'}, automatic_enabled=False) is None


def test_manual_settings_keep_separate_order_snapshots_without_checking_qr_contents(monkeypatch):
    from app.adapters import payment_gateways as gw

    c, a = signed_in('customer'), signed_in('admin')
    config = ok(a.get(A + '/settings'))
    assert (
        a.put(
            A + '/settings', json={**config, 'channels': [ch | {'test': False} for ch in config['channels']]}
        ).status_code
        == 422
    )
    basic = next(p for p in config['products'] if p['code'] == 'basic')
    assert all('stripe_qr_image' in p and 'payment_link' not in p for p in config['products'])
    basic['payment_link'] = 'https://buy.stripe.com/test_OfflineExampleOnly'
    assert a.put(A + '/settings', json=config).status_code == 422
    del basic['payment_link']
    alipay = gw.qr_data_url('https://example.invalid/opaque-image')
    stripe = gw.qr_data_url('https://buy.stripe.com/OfflineLiveOnly')
    basic.update(qr_image=alipay, stripe_qr_image=stripe)
    config['revision'] = ok(a.put(A + '/settings', json=config))['revision']
    assert all('qr_image' not in p and 'stripe_qr_image' not in p for p in ok(c.get(B + '/catalog'))['products'])
    qr_order = ok(order(c, draft(c), 'basic', 'alipay'))
    assert qr_order['qr_image'] == alipay and qr_order['payment_url'] is None
    first = ok(order(c, draft(c), 'basic', 'stripe'))
    assert first['qr_image'] == stripe and first['payment_url'] is None
    assert 'stripe_qr_image' not in first and 'payment_link' not in first
    basic['cny_fen'] += 100
    basic['usd_cents'] += 100
    config['revision'] = ok(a.put(A + '/settings', json=config))['revision']
    for channel, original in [('alipay', qr_order), ('stripe', first)]:
        current = ok(order(c, draft(c), 'basic', channel))
        assert current['amount_minor'] == original['amount_minor'] + 100
        assert current['qr_image'] == original['qr_image']
    basic.update(qr_image=None, stripe_qr_image=None)
    config['revision'] = ok(a.put(A + '/settings', json=config))['revision']
    assert ok(c.get(B + '/orders/' + first['id'])) == first
    assert ok(c.get(B + '/orders/' + qr_order['id'])) == qr_order
    empty_test_order = ok(order(c, draft(c), 'basic', 'stripe'))
    assert empty_test_order['qr_image'] is None and empty_test_order['payment_url'] is None
    readiness = []
    monkeypatch.setattr(gw, 'gateway_configured', lambda code, env: readiness.append((code, env)) or True)
    next(ch for ch in config['channels'] if ch['code'] == 'alipay')['mode'] = 'automatic'
    ok(a.put(A + '/settings', json=config))
    readiness.clear()
    ok(c.get(B + '/catalog'))
    assert readiness == [('alipay', 'test')]


def test_old_draft_rechecks_exemption_and_open_topup_respects_freeze():
    c, a = signed_in('customer'), signed_in('admin')
    pid = ok(act(c, ok(order(c, draft(c))), 'declare'))['project_id']
    old = draft(c, dict(ANALYSIS, default_output_language='zh-CN'))
    ok(a.put(f'{A}/users/{c.uid}', json={'exempt': True, 'reason': 'trial account'}))
    assert order(c, old, 'basic', 'alipay').status_code == 409
    opened = ok(
        c.post(P, json=ANALYSIS, headers={'Idempotency-Key': 'free-resume', 'Billing-Draft-Id': old}), 201
    )
    assert ok(c.get(B + '/projects/' + opened['id']))['kind'] == 'exempt'
    assert opened['default_output_language'] == 'zh-CN'
    extra = ok(order(c, pid, 'topup', 'stripe'))
    ok(a.post(f'{A}/projects/{pid}/freeze', json={'reason': 'check payment'}))
    assert not ok(c.get(B + '/orders/' + extra['id']))['can_pay']
    assert not next(r for r in ok(c.get(B + '/orders'))['items'] if r['id'] == extra['id'])['can_pay']
    review = ok(act(c, extra, 'declare'))
    assert (review['payment_status'], review['grant_status']) == ('review', 'waiting')
    ok(a.post(f'{A}/projects/{pid}/unfreeze', json={'reason': 'resolved'}))
    assert ok(act(a, extra, 'verify', True, transaction_id='existing-payment'))['grant_status'] == 'granted'
    assert ok(a.get(f'{A}/projects', params={'q': pid}))['items'][0]['balance_micro_usd'] == 13_000_000


def test_erasure_refuses_unsettled_receipts_and_removes_research_from_order_history():
    c, a = signed_in('customer'), signed_in('admin')
    from tests.api.test_account_deletion import delete

    secret = 'Sensitive study name for erasure'
    target = draft(c, ANALYSIS | dict(name=secret), key='sensitive-form')
    opened = ok(act(c, ok(order(c, target, key='sensitive-payment')), 'declare'))
    assert delete(a, {'id': c.uid}).status_code == 409
    ok(act(a, opened, 'verify', True, transaction_id='test-financial-receipt'))
    assert delete(a, {'id': c.uid}).status_code == 200
    row = ok(a.get(A + '/orders', params={'q': opened['id']}))['items'][0]
    assert row['payment_status'] == 'verified' and row['transaction_id'] == 'test-financial-receipt'
    assert secret not in str(row) and c.uid != row['user_id']
    with database_connection() as db:
        record = db.execute('SELECT * FROM billing_orders WHERE id=%s', (opened['id'],)).fetchone()
        assert record['request_key'] != 'sensitive-payment'
        assert not db.execute('SELECT 1 FROM billing_drafts WHERE id=%s', (target,)).fetchone()


def test_paid_analysis_result_is_free_to_reuse_and_writing_only_charges_target_project():
    from io import BytesIO
    from docx import Document
    from tests.api.test_customer_workspace import freeze_delivery, publish_delivery, write_requirements
    from tests.api.test_customer_project_types import SCI_SETTINGS
    from tests.api.test_customer_sci_workflow import article_request
    from tests.api.test_manuscripts import body
    from tests.api.test_manuscript_writing_live import LiveFixture
    from tests.integration.test_customer_sci_to_word import create_fact, request, submit_candidate

    class Writer(LiveFixture):
        def receipt(self):
            result = super().receipt()
            result['usage']['input_tokens_details']['cache_write_tokens'] = 0
            return result

    c, a = signed_in('customer'), signed_in('admin')
    source = ok(act(c, ok(order(c, draft(c), 'pro')), 'declare'))['project_id']
    paper = ok(
        act(c, ok(order(c, draft(c, SCI | dict(sci_settings=SCI_SETTINGS)), 'basic', 'stripe')), 'declare')
    )['project_id']

    def balances():
        return {
            v['project_id']: v['balance_micro_usd']
            for v in ok(a.get(A + '/projects', params={'user_id': c.uid}))['items']
        }

    analysis, writing = P + '/' + source, P + '/' + paper
    submitted = write_requirements(c, analysis, 1, 'confirm')
    _, snapshot, _, original = freeze_delivery(c, analysis, c.uid, submitted['id'])
    publish_delivery(snapshot)
    initial = {source: 15_000_000, paper: 8_000_000}
    assert balances() == initial
    # The existing paper workflow reads a published result, then the customer
    # selects the downloaded material in the target manuscript.
    docs = analysis + '/customer-workspace/deliveries/'
    detail = ok(c.get(docs + snapshot['id']))
    content = c.get(detail['members'][0]['download_url'])
    assert content.status_code == 200 and content.content == original
    upload = c.post(writing + '/files', files={'file': ('reference.xlsx', content.content)})
    assert upload.status_code == 201, upload.text
    plan = request(c, 'GET', writing + '/manuscripts/candidates')['paper_plan']
    root, _ = create_fact(c, writing, body(title=plan['title'], paper_plan_token=plan['token']))
    preview = request(
        c, 'POST', root + '/writing-previews', key='preview', status=201, json=article_request('research')
    )
    assert balances() == initial
    writer = Writer()
    reader, candidate = submit_candidate(c, writing, root, preview, writer)
    charged = balances()
    assert charged[source] == initial[source] and 0 < charged[paper] < initial[paper]
    usage = ok(a.get(A + '/usage', params={'project_id': paper}))
    assert usage['total'] == 1
    assert usage['items'][0]['charged_micro_usd'] == initial[paper] - charged[paper]
    assert ok(a.get(A + '/usage', params={'project_id': source}))['total'] == 0
    for _ in range(2):
        doc = c.get(reader + '/word?revision=1')
        assert (
            doc.status_code == 200 and Document(BytesIO(doc.content)).paragraphs[0].text == candidate['title']
        )
    assert balances() == charged and len(writer.posts) == 1


def test_cancelled_checkout_late_receipt_reuses_draft_and_closes_unpaid_replacement():
    customer, admin = signed_in('customer'), signed_in('admin')
    target = draft(customer, SCI)
    original = ok(order(customer, target, 'basic', 'stripe'))
    ok(act(customer, original, 'cancel'))
    replacement = ok(order(customer, target, 'pro', 'alipay'))
    # A customer who already paid through the old page can still present their receipt.
    assert ok(act(customer, original, 'declare', transaction_id='first'))['payment_status'] == 'review'
    # This claim has not been verified yet. No other window should still offer a second payment.
    sibling = ok(customer.get(B + '/orders/' + replacement['id']))
    assert sibling['payment_status'] == 'cancelled' and not sibling['can_pay']
    assert not sibling['qr_image'] and not sibling['payment_url']
    assert ok(customer.get(B + '/drafts/' + target))['order_id'] == original['id']
    assert not ok(customer.get(P))
    assert order(customer, target, 'pro', 'alipay').status_code == 409
    first = ok(act(admin, original, 'verify', True, transaction_id='first'))
    assert first['grant_status'] == 'granted'
    closed = ok(customer.get(B + '/orders/' + replacement['id']))
    assert closed['payment_status'] == 'cancelled'
    assert not closed['can_pay']
    assert ok(act(customer, replacement, 'declare'))['payment_status'] == 'review'
    pid = first['project_id']
    assert len(ok(admin.get(f"{A}/projects/{pid}/ledger"))['items']) == 1
    # If there really were two distinct payments, both are accounted for on this one project.
    second = ok(act(admin, replacement, 'verify', True, transaction_id='second'))
    assert second['grant_status'] == 'granted' and second['project_id'] == pid
    assert ok(act(admin, replacement, 'verify', True, transaction_id='second')) == second
    assert len(ok(customer.get(P))) == 1
    assert ok(customer.get(f"{B}/projects/{pid}"))['plan'] == 'basic'
    ledger = ok(admin.get(f"{A}/projects/{pid}/ledger"))['items']
    assert sorted(r['delta_micro_usd'] for r in ledger) == [8_000_000, 15_000_000]


@pytest.mark.initial_revision('0098_analysis_task_receipts')
def test_upgrade_downgrade_preserves_history_and_protects_both_billing_revisions(postgres_migration_config):
    from alembic import command
    from app.db.database import SCHEMA_HEAD, alembic_config, migration_connection
    from tests.db.test_task_schema import seed_owner

    settings = alembic_config()
    settings.attributes['database_config'] = postgres_migration_config
    with migration_connection(write=True) as db:
        settings.attributes['connection'] = db.raw_connection
        seed_owner(db)
        command.upgrade(settings, 'head')
        assert (
            db.execute("SELECT kind FROM billing_projects WHERE project_id='p'").fetchone()['kind']
            == 'legacy'
        )
        command.downgrade(settings, '0098_analysis_task_receipts')
        assert db.execute("SELECT to_regclass('billing_projects') AS name").fetchone()['name'] is None
        assert db.execute("SELECT id FROM projects WHERE id='p'").fetchone()['id'] == 'p'
        command.upgrade(settings, 'head')
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == SCHEMA_HEAD
        with pytest.raises(RuntimeError, match='Billing history exists'), db.raw_connection.begin_nested():
            db.execute(
                """INSERT INTO billing_model_prices(version,model,price_snapshot,actor_id)
                SELECT 'test','offline','{"version":"test","model":"offline"}',owner_id FROM projects WHERE id='p'"""
            )
            command.downgrade(settings, '0099_project_billing')
        with pytest.raises(RuntimeError, match='Billing records exist'), db.raw_connection.begin_nested():
            db.execute("""INSERT INTO billing_drafts(id,user_id,request_key,digest,payload)
                SELECT 'test',owner_id,'test','test','{}' FROM projects WHERE id='p'""")
            command.downgrade(settings, '0098_analysis_task_receipts')
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == SCHEMA_HEAD


def test_competing_draft_keys_rejected_before_payment_and_rejected_ungranted_claim_is_recoverable():
    customer, admin = signed_in('customer'), signed_in('admin')
    target = draft(customer, THESIS)
    original = ok(order(customer, target, 'basic', 'stripe', 'original'))
    for product, channel in [('pro', 'alipay'), ('basic', 'stripe')]:
        assert order(customer, target, product, channel, 'other').status_code == 409
    assert ok(customer.get(B + '/drafts/' + target))['order_id'] == original['id']
    ok(act(customer, original, 'cancel'))
    assert ok(act(customer, original, 'declare'))['payment_status'] == 'review'
    assert ok(act(admin, original, 'reject', True, reason='unpaid'))['grant_status'] == 'waiting'
    assert ok(customer.get(B + '/drafts/' + target))['order_id'] is None
    assert ok(customer.get(B + '/drafts'))['total'] == 1
    replacement = ok(order(customer, target, 'pro', 'alipay', 'other'))
    assert replacement['product'] == 'pro' and replacement['channel'] == 'alipay'
    restored = ok(act(admin, original, 'restore', True, reason='needs review'))
    assert restored['payment_status'] == 'review' and not restored['project_id']
    assert ok(customer.get(B + '/orders/' + replacement['id']))['payment_status'] == 'cancelled'
    assert ok(customer.get(B + '/drafts/' + target))['order_id'] == original['id']


def test_restore_cannot_create_three_granted_unverified_orders():
    customer, admin = signed_in('customer'), signed_in('admin')

    def grant():
        return ok(act(customer, ok(order(customer, draft(customer))), 'declare'))

    a, b = grant(), grant()
    ok(act(admin, a, 'reject', True, reason='no receipt'))
    grant()
    assert act(admin, a, 'restore', True, reason='wrong order').status_code == 409
    assert ok(customer.get(f"{B}/projects/{a['project_id']}"))['frozen']
    ok(act(admin, b, 'verify', True, transaction_id='payment-b'))
    assert ok(act(admin, a, 'restore', True, reason='wrong order'))['payment_status'] == 'pending'
    assert ok(customer.get(B + '/catalog'))['pending_count'] == 2
    assert order(customer, draft(customer)).status_code == 409
    assert len(ok(admin.get(f"{A}/projects/{a['project_id']}/ledger"))['items']) == 1


def test_settings_stale_tab_cannot_reenable_disabled_payment_channel():
    buyer, admin = signed_in('customer'), signed_in('admin')
    alternate = signed_in('admin', 'second')
    page, stale = [ok(person.get(A + '/settings')) for person in (admin, alternate)]
    next(ch for ch in page['channels'] if ch['code'] == 'stripe')['enabled'] = False
    current = ok(admin.put(A + '/settings', json=page))
    next(ch for ch in stale['channels'] if ch['code'] == 'alipay')['enabled'] = False
    result = alternate.put(A + '/settings', json=stale)
    assert result.status_code == 409 and result.json()['detail']['code'] == 'billing_settings_changed'
    assert current['revision'] == page['revision'] + 1
    assert ok(alternate.get(A + '/settings')) == current
    assert order(buyer, draft(buyer), 'basic', 'stripe').status_code == 409
    assert 'revision' not in ok(buyer.get(B + '/catalog'))
    del current['revision']
    assert admin.put(A + '/settings', json=current).status_code == 422


def test_stale_admin_decision_does_not_replace_new_customer_reference_or_status():
    buyer, admin = signed_in('customer'), signed_in('admin')
    opened = ok(act(buyer, ok(order(buyer, draft(buyer))), 'declare'))
    path = f"{A}/orders/{opened['id']}/"
    initial = dict(expected_transaction_id=None, expected_payment_status='pending')
    ok(act(buyer, opened, 'reference', transaction_id='current-evidence'))
    for action in ('verify', 'reference', 'reject', 'unmatched'):
        response = admin.post(path + action, json={**initial, 'transaction_id': 'obsolete', 'reason': 'previous'})
        assert response.status_code == 409 and response.json()['detail']['code'] == 'billing_order_conflict'
    latest = dict(expected_transaction_id='current-evidence', expected_payment_status='pending')
    denied = ok(admin.post(path + 'reject', json={**latest, 'reason': 'checked'}))
    assert denied['payment_status'] == 'rejected' and denied['transaction_id'] == 'current-evidence'
    assert admin.post(path + 'verify', json={**latest, 'transaction_id': 'current-evidence'}).status_code == 409
    body = {**latest, 'expected_payment_status': 'rejected', 'transaction_id': 'final-confirmed'}
    result = ok(admin.post(path + 'verify', json=body))
    assert result['payment_status'] == 'verified'
    assert ok(admin.post(path + 'verify', json=body)) == result
    assert len(ok(admin.get(f"{A}/projects/{result['project_id']}/ledger"))['items']) == 1


def test_anonymized_orders_remain_visible_but_reject_admin_mutations():
    from tests.api.test_account_deletion import delete

    c, a = signed_in('customer'), signed_in('admin')
    unclaimed = ok(order(c, draft(c)))
    rejected = ok(act(c, ok(order(c, draft(c))), 'declare'))
    ok(act(a, rejected, 'reject', True, reason='Confirmed missing'))
    assert delete(a, {'id': c.uid}).status_code == 200
    for item, action, payload in [
        (unclaimed, 'verify', dict(transaction_id='archived-payment')),
        (unclaimed, 'reference', dict(transaction_id='archived-payment')),
        (rejected, 'restore', dict(reason='Reopen')),
        (rejected, 'retry', {}),
    ]:
        result = act(a, item, action, True, **payload)
        assert result.status_code == 409
        assert result.json()['detail']['code'] == 'billing_order_conflict'
    for item, status in [(unclaimed, 'cancelled'), (rejected, 'rejected')]:
        row = ok(a.get(A + '/orders', params={'q': item['id']}))['items'][0]
        assert row['archived'] and row['payment_status'] == status and not row['transaction_id']
        assert ok(a.get(f"{A}/orders/{item['id']}/audit"))['items']


def test_late_automatic_payment_after_erasure_records_receipt_without_recreating_project(monkeypatch):
    from app.adapters import payment_gateways as gw
    from app.domain.billing.payments import accept_result
    from tests.api.test_account_deletion import delete

    c, a = signed_in('customer'), signed_in('admin')
    monkeypatch.setattr(gw, 'gateway_configured', lambda *args: True)
    config = ok(a.get(A + '/settings'))
    next(ch for ch in config['channels'] if ch['code'] == 'stripe')['mode'] = 'automatic'
    ok(a.put(A + '/settings', json=config))
    monkeypatch.setattr(gw, 'create_checkout', lambda o: dict(
        provider_order_id='cs_archived', payment_url='', qr_code=''))
    item = ok(order(c, draft(c), 'basic', 'stripe'))

    def notify(status):
        return accept_result(gw.PaymentResult(
            order_id=item['id'], channel='stripe', environment='test',
            provider_order_id='cs_archived', transaction_id='pi_archived' if status == 'paid' else '',
            amount_minor=item['amount_minor'], currency=item['currency'], status=status, event_id='synthetic',
        ))

    assert notify('expired')
    assert delete(a, {'id': c.uid}).status_code == 200
    monkeypatch.setattr(gw, 'query_payment', lambda *_: pytest.fail('No lookup for an erased buyer'))
    assert act(a, item, 'query', True).status_code == 409
    assert notify('paid') and notify('paid') and notify('pending')
    row = ok(a.get(A + '/orders', params={'q': item['id']}))['items'][0]
    assert row['archived'] and row['payment_status'] == 'verified'
    assert row['transaction_id'] == 'pi_archived' and not row['project_id']
    assert not row['granted_at'] and row['grant_status'] != 'failed'
    with database_connection() as db:
        assert db.execute('SELECT next_check_at FROM billing_orders WHERE id=%s',
                          (item['id'],)).fetchone()['next_check_at'] is None
        logs = db.execute('SELECT action FROM billing_audit WHERE order_id=%s', (item['id'],)).fetchall()
        assert [r['action'] for r in logs].count('verified') == 1
        assert not db.execute('SELECT 1 FROM billing_ledger WHERE order_id=%s', (item['id'],)).fetchone()


def test_stripe_manual_repricing_preserves_existing_order_and_its_credit_grant():
    from app.adapters.payment_gateways import qr_data_url

    buyer, admin = signed_in('customer'), signed_in('admin')
    config = ok(admin.get(A + '/settings'))
    basic = next(p for p in config['products'] if p['code'] == 'basic')
    basic['stripe_qr_image'] = qr_data_url('https://buy.stripe.com/test_FirstPrice')
    config['revision'] = ok(admin.put(A + '/settings', json=config))['revision']
    target = draft(buyer)
    original = ok(order(buyer, target, 'basic', 'stripe', 'original'))
    assert original['qr_image'] == basic['stripe_qr_image'] and original['amount_minor'] == 1900

    basic.update(stripe_qr_image=qr_data_url('https://buy.stripe.com/test_SecondPrice'),
                 usd_cents=2200, grant_micro_usd=9_000_000)
    ok(admin.put(A + '/settings', json=config))
    assert ok(order(buyer, target, 'basic', 'stripe', 'original')) == original
    assert ok(buyer.get(f"{B}/orders/{original['id']}")) == original
    current = ok(order(buyer, draft(buyer), 'basic', 'stripe'))
    assert current['qr_image'] == basic['stripe_qr_image'] and current['amount_minor'] == 2200
    for item, grant in ((original, 8_000_000), (current, 9_000_000)):
        assert item['payment_url'] is None
        pid = ok(act(buyer, item, 'declare'))['project_id']
        ledger = ok(admin.get(f'{A}/projects/{pid}/ledger'))['items']
        assert len(ledger) == 1 and ledger[0]['delta_micro_usd'] == grant


@pytest.mark.parametrize('field,destination', [
    ('qr_image', 'https://qr.alipay.com/fixture-size'),
    ('stripe_qr_image', 'https://buy.stripe.com/test_FixtureSize'),
])
def test_manual_qr_accepts_jpeg_and_caps_decoded_png_at_512_kib(field, destination):
    from base64 import b64decode, b64encode
    from io import BytesIO
    from PIL import Image, PngImagePlugin
    from app.adapters.payment_gateways import qr_data_url

    admin = signed_in('admin')
    config = ok(admin.get(A + '/settings'))
    basic = next(p for p in config['products'] if p['code'] == 'basic')
    with Image.open(BytesIO(b64decode(qr_data_url(destination).split(',')[1]))) as image:
        def png(padding):
            metadata = PngImagePlugin.PngInfo()
            metadata.add_text('padding', 'x' * padding)
            stream = BytesIO()
            image.save(stream, 'PNG', pnginfo=metadata)
            return stream.getvalue()

        jpeg = BytesIO()
        image.save(jpeg, 'JPEG')
        basic[field] = 'data:image/jpeg;base64,' + b64encode(jpeg.getvalue()).decode()
        config['revision'] = ok(admin.put(A + '/settings', json=config))['revision']
        # Pad a valid PNG with metadata to isolate the decoded byte limit from format validation.
        padding = 512 * 1024 - len(png(0))
        for extra, expected in ((1, 422), (0, 200)):
            raw = png(padding + extra)
            assert len(raw) == 512 * 1024 + extra
            basic[field] = 'data:image/png;base64,' + b64encode(raw).decode()
            assert admin.put(A + '/settings', json=config).status_code == expected


def _manual_image(format='PNG', size=(64, 64)):
    from base64 import b64encode
    from io import BytesIO
    from PIL import Image

    stream = BytesIO()
    Image.new('L', size, 170).save(stream, format)
    return f'data:image/{format.lower()};base64,' + b64encode(stream.getvalue()).decode()


def test_manual_collection_reuses_plain_images_for_all_prices():
    buyer, admin = signed_in('customer'), signed_in('admin')
    config = ok(admin.get(A + '/settings'))
    png, jpeg = _manual_image(), _manual_image('JPEG')
    for plan in config['products']:
        plan.update(qr_image=png, stripe_qr_image=jpeg)
    ok(admin.put(A + '/settings', json=config))
    assert ok(admin.get(A + '/settings'))['products'] == config['products']
    prices = {p['code']: p for p in config['products']}
    for channel, image, amount in [('alipay', png, 'cny_fen'), ('stripe', jpeg, 'usd_cents')]:
        basic = ok(order(buyer, draft(buyer), 'basic', channel))
        project = ok(act(buyer, basic, 'declare'))['project_id']
        topup = ok(order(buyer, project, 'topup', channel))
        assert basic['qr_image'] == topup['qr_image'] == image
        assert basic['amount_minor'] == prices['basic'][amount]
        assert topup['amount_minor'] == prices['topup'][amount]
        assert basic['amount_minor'] != topup['amount_minor']
        ok(act(admin, basic, 'verify', True, transaction_id='test-' + channel))


def test_manual_image_errors_reject_only_invalid_files_and_do_not_save_partial_settings():
    admin = signed_in('admin')
    config = ok(admin.get(A + '/settings'))
    original = ok(admin.get(A + '/settings'))
    config['products'][0].update(qr_image=_manual_image(), usd_cents=2350)
    invalid = [
        'data:image/png;base64,bm90LWEtcXI=', 'data:image/png;base64,%%%',
        'https://example.invalid/image.png', _manual_image('GIF'), _manual_image()[:-60],
        _manual_image(size=(3001, 3000)),
    ]
    for field in ('qr_image', 'stripe_qr_image'):
        for image in invalid:
            config['products'][1][field] = image
            response = admin.put(A + '/settings', json=config)
            assert response.status_code == 422
            assert response.json()['detail']['code'] == 'billing_image_invalid'
        config['products'][1][field] = None
    assert ok(admin.get(A + '/settings')) == original


def test_admin_search_uses_body_and_old_filter_does_not_reach_access_log():
    buyer, admin = signed_in('customer'), signed_in('admin')
    receipt = 'synthetic-receipt-search'
    opened = ok(act(buyer, ok(order(buyer, draft(buyer))), 'declare', transaction_id=receipt))
    with database_connection() as db:
        email = db.execute('SELECT email FROM users WHERE id=%s', (buyer.uid,)).fetchone()['email']
    for path, q in (('orders', receipt), ('users', email), ('projects', email)):
        url = f'{A}/{path}/search'
        response = admin.post(url, params={'page': 1, 'page_size': 10}, json={'q': q})
        assert ok(response)['total'] == 1
        assert q not in str(response.request.url)
        assert ok(admin.post(url, json={'q': 'no-match'}))['total'] == 0
        assert buyer.post(url, json={'q': q}).status_code == 403
    assert ok(admin.post(A + '/orders/search', params={'channel': 'stripe'}, json={'q': receipt}))['total'] == 0

    scope_query = []

    async def capture(scope, receive, send):
        async def record(message):
            if message['type'] == 'http.response.start':
                scope_query.append(scope['query_string'])
            await send(message)
        await app(scope, receive, record)

    old = TestClient(capture, cookies=admin.cookies)
    assert ok(old.get(A + '/orders', params={'q': receipt}))['items'][0]['id'] == opened['id']
    assert scope_query == [b'']


@pytest.mark.parametrize('channel,field,destination', [
    ('alipay', 'qr_image', 'https://qr.alipay.com/synthetic-status'),
    ('stripe', 'stripe_qr_image', 'https://buy.stripe.com/test_SyntheticStatus'),
])
def test_buyer_order_summary_omits_image_and_reports_project_freeze_without_revoking_grant(channel, field, destination):
    from app.adapters.payment_gateways import qr_data_url

    buyer, admin = signed_in('customer'), signed_in('admin')
    settings = ok(admin.get(A + '/settings'))
    product = next(p for p in settings['products'] if p['code'] == 'basic')
    product[field] = qr_data_url(destination)
    ok(admin.put(A + '/settings', json=settings))
    item = ok(order(buyer, draft(buyer), channel=channel))
    assert item['qr_image'] == product[field] and item['payment_url'] is None
    summary_url = f"{B}/orders/{item['id']}?summary=true"
    assert ok(buyer.get(summary_url)) == item | {'qr_image': None}
    assert ok(buyer.get(B + '/orders'))['items'][0]['qr_image'] is None
    activated = ok(act(buyer, item, 'declare'))
    assert activated['project_frozen'] is False
    pid = activated['project_id']
    freeze = {'reason': 'receipt check', 'expected_frozen': False}
    ok(admin.post(f'{A}/projects/{pid}/freeze', json=freeze))
    summary = ok(buyer.get(summary_url))
    assert summary['project_frozen'] is True
    assert summary['grant_status'] == 'granted' and summary['payment_status'] == 'pending'
    assert ok(buyer.get(B + '/orders'))['items'][0]['project_frozen'] is True
    stale = admin.post(f'{A}/projects/{pid}/freeze', json=freeze)
    assert stale.status_code == 409 and stale.json()['detail']['code'] == 'billing_state_changed'
    restored = admin.post(f'{A}/projects/{pid}/unfreeze', json={'expected_frozen': True, 'reason': 'matched'})
    assert ok(restored)['project_id'] == pid
    assert ok(buyer.get(summary_url))['project_frozen'] is False
    path = f'{A}/users/{buyer.uid}'
    enable = {'exempt': True, 'expected_exempt': False, 'reason': 'teaching'}
    ok(admin.put(path, json=enable))
    stale = admin.put(path, json=enable)
    assert stale.status_code == 409 and stale.json()['detail']['code'] == 'billing_state_changed'
    assert ok(buyer.get(B + '/catalog'))['exempt'] is True
