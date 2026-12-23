"""Signed provider fixtures through FastAPI and the isolated PostgreSQL schema.

The gateway itself runs unchanged. Only its server configuration and outbound HTTP
transport use local test data, and unexpected outbound requests fail the test.
"""

import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from threading import Barrier
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi.testclient import TestClient

from app.adapters.payment_gateways import qr_data_url
from app.db.database import database_connection
from app.domain.billing import payments
from app.main import app
from tests.test_payment_gateways import (
    ACCOUNT,
    ali_result,
    alipay,
    alipay_notice,
    alipay_response,
    check_alipay_request,
    network,
    session,
    signed_event,
    signing_keys,
    stripe_config,
)
from tests.helpers.billing import A, B, P, act, draft, ok, order, signed_in


def automatic(channel):
    customer, admin = signed_in('customer'), signed_in('admin')
    settings = ok(admin.get(A + '/settings'))
    selected = next(row for row in settings['channels'] if row['code'] == channel)
    assert selected['test_configured'] and not selected['live_configured']
    selected['mode'] = 'automatic'
    ok(admin.put(A + '/settings', json=settings))
    return customer, admin


def read_order(customer, item):
    return ok(customer.get(f"{B}/orders/{item['id']}"))


def stripe_order(customer, network, *, target=None):
    def create(request):
        form = parse_qs(request.content.decode())
        reference = form['client_reference_id'][0]
        assert form['line_items[0][price_data][unit_amount]'] == ['1900']
        assert form['metadata[paperassist_order_id]'] == [reference]
        assert form['metadata[paperassist_account_id]'] == [ACCOUNT['id']]
        identifier = 'cs_test_' + reference
        return stripe_session(
            reference,
            status='open',
            payment_status='unpaid',
            payment_intent=None,
            url='https://checkout.stripe.com/c/pay/' + identifier + '#local',
        )

    network[1].extend([ACCOUNT, create])
    target = target or draft(customer)
    item = ok(order(customer, target, 'basic', 'stripe', key=target))
    assert item['payment_url'].startswith('https://checkout.stripe.com/c/pay/cs_test_')
    assert ok(order(customer, target, 'basic', 'stripe', key=target))['id'] == item['id']
    assert not network[1]
    return item


def stripe_session(reference, **changes):
    record = session(
        id='cs_test_' + reference,
        client_reference_id=reference,
        payment_intent='pi_' + reference,
        metadata={'paperassist_order_id': reference, 'paperassist_account_id': ACCOUNT['id']},
    )
    return record | changes


def stripe_send(client, event, path='test'):
    body, signature = event
    return client.post(
        B + '/webhooks/stripe/' + path,
        content=body,
        headers={'Stripe-Signature': signature, 'Content-Type': 'application/json'},
    )


def ali_send(client, body):
    return client.post(
        B + '/webhooks/alipay/test',
        content=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded'},
    )


def assert_one_grant(customer, admin, item):
    current = read_order(customer, item)
    assert current['payment_status'] == 'verified' and current['grant_status'] == 'granted'
    assert current['project_id'] and not current['payment_url'] and not current['qr_image']
    assert not any('micro_usd' in k or k in ('provider_order_id', 'reason') for k in current)
    ledger = ok(admin.get(f"{A}/projects/{current['project_id']}/ledger"))['items']
    assert len(ledger) == 1 and ledger[0]['delta_micro_usd'] == 8_000_000
    assert len(ok(customer.get(P))) == 1
    assert sum(row['verified_minor'] for row in ok(admin.get(A + '/stats'))['sales']) == 0
    return current


def test_stripe_automatic_checkout_does_not_use_or_replace_a_manual_qr_snapshot(network):
    customer, admin = signed_in('customer'), signed_in('admin')
    settings = ok(admin.get(A + '/settings'))
    basic = next(row for row in settings['products'] if row['code'] == 'basic')
    basic['stripe_qr_image'] = qr_data_url('https://buy.stripe.com/test_ManualOnly')
    settings = ok(admin.put(A + '/settings', json=settings))
    manual = ok(order(customer, draft(customer), 'basic', 'stripe'))
    assert manual['qr_image'] == basic['stripe_qr_image'] and manual['payment_url'] is None
    assert not network[0]

    next(row for row in settings['channels'] if row['code'] == 'stripe')['mode'] = 'automatic'
    ok(admin.put(A + '/settings', json=settings))
    automatic_item = stripe_order(customer, network)
    assert automatic_item['mode'] == 'automatic' and not automatic_item['qr_image']
    assert read_order(customer, manual) == manual


def test_stripe_signed_delayed_success_survives_switch_to_manual_and_concurrent_replay(network, caplog):
    customer, admin = automatic('stripe')
    other = signed_in('customer', 'other')
    public = TestClient(app)
    item = stripe_order(customer, network)
    assert act(other, item, 'query').status_code == 404
    assert other.get(f"{B}/orders/{item['id']}").status_code == 404
    record = stripe_session(item['id'])
    paid = signed_event('checkout.session.async_payment_succeeded', record, id='evt_paid')
    for invalid in [
        (paid[0] + b' ', paid[1]),
        signed_event(checkout=record, account='acct_other'),
        signed_event(checkout=record | {'amount_total': 1901}),
        signed_event(checkout=record | {'currency': 'eur'}),
        signed_event(checkout=record | {'id': 'cs_test_other'}),
        signed_event(checkout=record, timestamp=1),
        signed_event(checkout=record | {'client_reference_id': 'OTHER'}),
    ]:
        assert stripe_send(public, invalid).status_code == 400
    assert stripe_send(public, paid, 'live').status_code == 400
    pending = signed_event(checkout=record | {'payment_status': 'unpaid'}, id='evt_pending')
    assert stripe_send(public, pending).status_code == 200
    processing = read_order(customer, item)
    assert processing['payment_status'] == 'processing' and not processing['can_pay']
    assert processing['payment_url'] is None and processing['project_id'] is None
    assert act(customer, item, 'cancel').status_code == 409
    assert order(customer, item['draft_id'], 'pro', 'alipay').status_code == 409
    settings = ok(admin.get(A + '/settings'))
    next(row for row in settings['channels'] if row['code'] == 'stripe')['mode'] = 'manual'
    ok(admin.put(A + '/settings', json=settings))
    with ThreadPoolExecutor(2) as pool:
        statuses = list(pool.map(lambda _: stripe_send(public, paid).status_code, range(2)))
    assert statuses == [200, 200]
    assert stripe_send(public, pending).status_code == 200
    current = assert_one_grant(customer, admin, item)
    assert current['transaction_id'] == record['payment_intent']
    assert len(network[0]) == 2
    audit = ok(admin.get(f"{A}/orders/{item['id']}/audit"))
    exposed = str([settings, item, current, audit, caplog.text])
    assert all(value not in exposed for key, value in stripe_config().items() if 'SECRET' in key)


def test_stripe_expiry_and_background_query_recover_offline_receipt_without_browser(network, caplog):
    customer, admin = automatic('stripe')
    public = TestClient(app)
    expired = stripe_order(customer, network)
    record = stripe_session(expired['id'], status='expired', payment_status='unpaid', payment_intent=None)
    assert stripe_send(public, signed_event('checkout.session.expired', record)).status_code == 200
    assert read_order(customer, expired)['payment_status'] == 'expired'
    assert ok(customer.get(P)) == []
    item = stripe_order(customer, network)
    network[1].extend(
        [ACCOUNT, httpx.ReadTimeout('hidden-provider-error'), ACCOUNT, stripe_session(item['id'])]
    )
    for expected in ('unpaid', 'verified'):
        with database_connection(write=True) as db:
            db.execute('UPDATE billing_orders SET next_check_at=now() WHERE id=%s', (item['id'],))
        payments.poll_due()
        assert read_order(customer, item)['payment_status'] == expected
    current = assert_one_grant(customer, admin, item)
    audit = ok(admin.get(f"{A}/orders/{item['id']}/audit"))
    assert 'hidden-provider-error' not in str([caplog.text, current, audit])
    assert not network[1]


def test_api_lifespan_recovers_one_checkout_then_retries_failed_grant_without_a_browser(network, monkeypatch):
    from app.adapters.storage import ProjectStore

    customer, admin = automatic('stripe')
    item = stripe_order(customer, network)
    receipt = stripe_session(item['id'])
    network[1].extend([ACCOUNT, receipt])
    monkeypatch.setenv('PAPERASSIST_PLOT_WORKER_ENABLED', '0')
    monkeypatch.setenv('PAPERASSIST_BILLING_WORKER_ENABLED', '1')

    def run_recovery(expected):
        # Advance the lease in PostgreSQL instead of sleeping through the five-minute retry.
        with database_connection(write=True) as db:
            updated = db.execute(
                'UPDATE billing_orders SET next_check_at=now() WHERE id=%s AND next_check_at IS NOT NULL',
                (item['id'],),
            )
            assert updated.rowcount == 1
        with TestClient(app), TestClient(app):
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                with database_connection() as db:
                    row = db.execute(
                        'SELECT payment_status, grant_status, next_check_at, project_id FROM billing_orders WHERE id=%s',
                        (item['id'],),
                    ).fetchone()
                if row['grant_status'] == expected:
                    assert row['payment_status'] == 'verified'
                    return row
                time.sleep(0.1)
            raise AssertionError(f'Background recovery did not reach {expected}')

    def offline(*args, **kwargs):
        raise RuntimeError('temporary project storage outage')

    with monkeypatch.context() as outage:
        outage.setattr(ProjectStore, '_insert_project', offline)
        failed = run_recovery('failed')
        assert not failed['project_id'] and failed['next_check_at']
    restored = run_recovery('granted')
    assert restored['project_id'] and restored['next_check_at'] is None
    assert stripe_send(TestClient(app), signed_event(checkout=receipt)).status_code == 200
    assert assert_one_grant(customer, admin, item)['project_id'] == restored['project_id']
    assert [r.method for r in network[0]] == ['GET', 'POST', 'GET', 'GET']
    assert not network[1]
    customer.close()
    admin.close()


def test_alipay_signed_wap_webhook_rejects_cross_merchant_and_replayed_changes(network, alipay, signing_keys):
    alipay['PAPERASSIST_ALIPAY_TEST_PRODUCT'] = 'auto'
    customer, admin = automatic('alipay')
    customer.headers['User-Agent'] = 'Mozilla/5.0 (iPhone) Mobile'
    public = TestClient(app)
    item = ok(order(customer, draft(customer), 'basic', 'alipay'))
    params, biz = check_alipay_request(urlsplit(item['payment_url']).query, signing_keys)
    assert params['method'] == 'alipay.trade.wap.pay'
    number = biz['out_trade_no']
    body = alipay_notice(signing_keys, number)
    for invalid in [
        body + b'&total_amount=149.00',
        body.replace(b'149.00', b'249.00'),
        alipay_notice(signing_keys, number, seller_id='incorrect'),
        alipay_notice(signing_keys, number, app_id='incorrect'),
        alipay_notice(signing_keys, number, total_amount='148.99'),
        alipay_notice(signing_keys, number, trans_currency='USD'),
        alipay_notice(signing_keys, number, trade_no=''),
    ]:
        response = ali_send(public, invalid)
        assert response.status_code == 400 and response.text.strip() != 'success'
    assert read_order(customer, item)['project_id'] is None
    cancelled = alipay_notice(signing_keys, number, trade_status='TRADE_CLOSED', notify_id='closed')
    assert ali_send(public, cancelled).text.strip() == 'success'
    assert read_order(customer, item)['payment_status'] == 'cancelled'
    for event in (body, body, cancelled):
        assert ali_send(public, event).text.strip() == 'success'
    assert_one_grant(customer, admin, item)
    assert ali_send(public, alipay_notice(signing_keys, number, trade_no='999999')).status_code == 400
    assert not network[0]


def test_alipay_authenticated_query_only_grants_after_matching_signed_receipt(network, alipay, signing_keys):
    customer, admin = automatic('alipay')
    item = ok(order(customer, draft(customer), 'basic', 'alipay'))
    _, biz = check_alipay_request(urlsplit(item['payment_url']).query, signing_keys)
    number = biz['out_trade_no']
    body = {'code': '10000', **ali_result(number)}
    good = alipay_response(signing_keys, body)
    network[1].extend(
        [
            alipay_response(signing_keys, {'code': '40004', 'sub_code': 'ACQ.TRADE_NOT_EXIST'}),
            httpx.Response(200, content=good.content.replace(b'149.00', b'249.00')),
            alipay_response(signing_keys, body | {'total_amount': '148.99'}),
            good,
        ]
    )
    for _ in range(3):
        assert ok(act(customer, item, 'query'))['project_id'] is None
    assert ok(act(admin, item, 'query', admin=True))['payment_status'] == 'verified'
    assert_one_grant(customer, admin, item)
    assert not network[1]
    for request in network[0]:
        params, payload = check_alipay_request(request.content.decode(), signing_keys)
        assert params['method'] == 'alipay.trade.query' and payload['out_trade_no'] == number


def test_automatic_topup_ignores_manual_cap_but_never_claims_one_transaction_twice(
    network, alipay, signing_keys
):
    customer, admin = automatic('alipay')
    public = TestClient(app)
    manual = ok(order(customer, draft(customer), 'basic', 'stripe'))
    pid = ok(act(customer, manual, 'declare'))['project_id']
    ok(act(customer, ok(order(customer, pid, 'topup', 'stripe')), 'declare'))
    assert ok(customer.get(B + '/catalog'))['pending_count'] == 2
    first, second = [ok(order(customer, pid, 'topup', 'alipay')) for _ in range(2)]
    assert first['id'] != second['id']
    assert act(customer, first, 'declare').status_code == 409

    def notification(item, transaction):
        _, biz = check_alipay_request(urlsplit(item['payment_url']).query, signing_keys)
        assert biz['total_amount'] == '79.00'
        return alipay_notice(signing_keys, biz['out_trade_no'], total_amount='79.00', trade_no=transaction)

    assert ali_send(public, notification(first, '2026000000001')).text == 'success'
    assert ali_send(public, notification(first, '2026000000001')).text == 'success'
    assert ali_send(public, notification(second, '2026000000001')).status_code == 400
    held = read_order(customer, second)
    assert held['grant_status'] == 'waiting' and held['payment_status'] == 'processing'
    assert not held['can_pay'] and not held['payment_url']
    assert act(customer, second, 'cancel').status_code == 409
    assert ali_send(public, notification(second, '2026000000002')).text == 'success'
    assert read_order(customer, first)['project_id'] == read_order(customer, second)['project_id'] == pid
    assert len(ok(customer.get(P))) == 1
    assert ok(customer.get(B + '/catalog'))['pending_count'] == 2
    ledger = ok(admin.get(f'{A}/projects/{pid}/ledger'))['items']
    assert len(ledger) == 4 and sum(row['delta_micro_usd'] for row in ledger) == 23_000_000
    assert not network[0]


def test_reported_manual_receipt_pauses_replacement_but_accepts_a_late_signed_payment(network):
    customer, admin = automatic('stripe')
    target = draft(customer)
    manual = ok(order(customer, target, 'pro', 'alipay'))
    ok(act(customer, manual, 'cancel'))
    replacement = stripe_order(customer, network, target=target)
    assert ok(act(customer, manual, 'declare'))['payment_status'] == 'review'
    held = read_order(customer, replacement)
    assert held['payment_status'] == 'cancelled' and not held['can_pay'] and not held['payment_url']
    assert not ok(customer.get(P))
    # The checkout might already have completed at Stripe. Keep the original
    # provider identifier for queries, and honor a trusted late receipt just once.
    with database_connection() as db:
        row = db.execute('SELECT provider_order_id,next_check_at FROM billing_orders WHERE id=%s',
                         (replacement['id'],)).fetchone()
    assert row['provider_order_id'] and row['next_check_at'] is not None
    signed = signed_event(checkout=stripe_session(replacement['id']))
    for _ in range(2):
        assert stripe_send(TestClient(app), signed).status_code == 200
    granted = assert_one_grant(customer, admin, replacement)
    second = ok(act(admin, manual, 'verify', True, transaction_id='unrelated-alipay-receipt'))
    assert second['project_id'] == granted['project_id'] and len(ok(customer.get(P))) == 1
    ledger = ok(admin.get(f"{A}/projects/{granted['project_id']}/ledger"))['items']
    assert sorted(entry['delta_micro_usd'] for entry in ledger) == [8_000_000, 15_000_000]


def test_stripe_server_query_locks_delayed_payment_until_signed_async_failure(network):
    customer, _ = automatic('stripe')
    public = TestClient(app)
    item = stripe_order(customer, network)
    delayed = stripe_session(item['id'], payment_status='unpaid')
    network[1].extend([ACCOUNT, delayed])
    assert ok(act(customer, item, 'query'))['payment_status'] == 'processing'
    assert act(customer, item, 'cancel').status_code == 409
    for kind in ('checkout.session.async_payment_failed', 'checkout.session.completed'):
        assert stripe_send(public, signed_event(kind, delayed)).status_code == 200
        assert read_order(customer, item)['payment_status'] == 'cancelled'
    assert ok(order(customer, item['draft_id'], 'pro', 'alipay'))['can_pay']
    assert not ok(customer.get(P))


def test_unscanned_alipay_code_expires_only_after_signed_absence_and_accepts_late_notice(
    network, alipay, signing_keys
):
    alipay['PAPERASSIST_ALIPAY_TEST_PRODUCT'] = 'precreate'
    customer, admin = automatic('alipay')
    issued = []

    def create(request):
        params, biz = check_alipay_request(request.content.decode(), signing_keys)
        assert params['method'] == 'alipay.trade.precreate' and 'time_expire' in biz
        assert 'timeout_express' not in biz
        issued.append(biz['out_trade_no'])
        return alipay_response(
            signing_keys,
            dict(code='10000', out_trade_no=issued[0], qr_code='https://qr.alipay.com/offline-fixture-only'),
            'precreate',
        )

    network[1].append(create)
    item = ok(order(customer, draft(customer), 'basic', 'alipay'))
    assert item['qr_image']
    absent = alipay_response(signing_keys, {'code': '40004', 'sub_code': 'ACQ.TRADE_NOT_EXIST'})
    wait = alipay_response(
        signing_keys, {'code': '10000', **ali_result(issued[0], trade_status='WAIT_BUYER_PAY')}
    )
    network[1].extend([absent, wait, absent])
    assert ok(act(customer, item, 'query'))['payment_status'] == 'unpaid'
    with database_connection(write=True) as db:
        db.execute(
            "UPDATE billing_orders SET checkout_expires_at=now()-interval '1 second' WHERE id=%s", (item['id'],)
        )
    assert ok(act(customer, item, 'query'))['payment_status'] == 'unpaid'
    stale = ok(act(customer, item, 'query'))
    assert stale['payment_status'] == 'expired' and not stale['can_pay'] and not stale['qr_image']
    assert not network[1] and len(issued) == 1
    assert ali_send(TestClient(app), alipay_notice(signing_keys, issued[0])).text.strip() == 'success'
    assert_one_grant(customer, admin, item)


def test_missing_async_failure_webhook_recovers_from_stripe_query(network):
    customer, admin = automatic('stripe')
    item = stripe_order(customer, network)
    public = TestClient(app)
    delayed = stripe_session(item['id'], payment_status='unpaid')
    assert stripe_send(public, signed_event('checkout.session.completed', delayed)).status_code == 200
    assert read_order(customer, item)['payment_status'] == 'processing'
    failed = dict(object='payment_intent', id=delayed['payment_intent'], livemode=False, amount=1900,
                  currency='usd', amount_received=0, status='requires_payment_method',
                  last_payment_error={'type': 'card_error'})
    network[1].extend([ACCOUNT, dict(delayed, payment_intent=failed)])
    assert ok(act(admin, item, 'query', admin=True))['payment_status'] == 'cancelled'
    # A transient failure on a later manual check must not erase the terminal decision.
    network[1].extend([ACCOUNT, httpx.ReadTimeout('connection lost after failure')])
    assert ok(act(admin, item, 'query', admin=True))['payment_status'] == 'cancelled'
    assert stripe_send(public, signed_event('checkout.session.completed', delayed)).status_code == 200
    assert read_order(customer, item)['payment_status'] == 'cancelled'
    assert not ok(customer.get(P))
    assert ok(order(customer, item['draft_id'], 'basic', 'alipay'))['can_pay']
    assert not network[1]


def test_polling_trade_conflict_preserves_unrelated_receipt_and_audits_error(network):
    customer, admin = automatic('stripe')
    public = TestClient(app)
    previous = stripe_order(customer, network)
    assert stripe_send(public, signed_event(checkout=stripe_session(previous['id']))).status_code == 200
    already_used = assert_one_grant(customer, admin, previous)['transaction_id']
    conflict = stripe_order(customer, network)
    other = stripe_order(customer, network)
    with database_connection(write=True) as db:
        db.execute("UPDATE billing_orders SET next_check_at=now() WHERE id=ANY(%s)",
                   ([conflict['id'], other['id']],))

    def query(request):
        reference = request.url.path.split('cs_test_')[-1]
        assert reference in (other['id'], conflict['id'])
        if reference == conflict['id']:
            return stripe_session(reference, payment_intent=already_used)
        return stripe_session(reference)

    network[1].extend([ACCOUNT, query, ACCOUNT, query])
    payments.poll_due()
    assert read_order(customer, other)['payment_status'] == 'verified'
    affected = read_order(customer, conflict)
    assert affected['project_id'] is None and not affected['can_pay']
    assert affected['payment_status'] == 'processing'
    audit = ok(admin.get(f"{A}/orders/{conflict['id']}/audit"))['items']
    conflict_entries = [row for row in audit if row['reason'] == 'payment_transaction_conflict']
    assert len(conflict_entries) == 1 and conflict_entries[0]['transaction_id'] == already_used
    assert affected['transaction_id'] is None and already_used not in str(affected)
    linked = ok(admin.get(A + '/orders', params={'q': already_used}))['items']
    assert {row['id'] for row in linked} == {conflict['id'], previous['id']}
    assert len(ok(customer.get(P))) == 2
    network[1].extend([ACCOUNT, stripe_session(conflict['id'])])
    assert ok(act(admin, conflict, 'query', admin=True))['payment_status'] == 'verified'
    assert len(ok(customer.get(P))) == 3
    history = ok(admin.get(f"{A}/orders/{conflict['id']}/audit"))['items']
    assert {entry['transaction_id'] for entry in history if entry['transaction_id']} == {
        already_used, 'pi_' + conflict['id']
    }


def test_cancelled_session_blocks_account_erasure_until_authoritative_closure_or_delivery(network):
    from tests.api.test_account_deletion import delete

    customer, admin = automatic('stripe')
    public = TestClient(app)
    delayed = stripe_order(customer, network)
    assert ok(act(customer, delayed, 'cancel'))['payment_status'] == 'cancelled'
    # Even at the end of scheduled polling, a local cancellation is not a channel decision.
    with database_connection(write=True) as db:
        db.execute('UPDATE billing_orders SET next_check_at=NULL WHERE id=%s', (delayed['id'],))
    blocked = delete(admin, {'id': customer.uid})
    assert blocked.status_code == 409 and blocked.json()['detail']['code'] == 'account_billing_unsettled'
    assert stripe_send(public, signed_event(checkout=stripe_session(delayed['id']))).status_code == 200
    assert_one_grant(customer, admin, delayed)
    other = stripe_order(customer, network)
    ok(act(customer, other, 'cancel'))
    assert delete(admin, {'id': customer.uid}).status_code == 409
    record = stripe_session(other['id'], status='expired', payment_status='unpaid', payment_intent=None)
    assert stripe_send(public, signed_event('checkout.session.expired', record)).status_code == 200
    assert delete(admin, {'id': customer.uid}).status_code == 200


def test_alipay_redirect_uses_one_signed_expiry_and_does_not_extend_on_reentry(network, alipay, signing_keys):
    from datetime import datetime
    from zoneinfo import ZoneInfo
    from tests.api.test_account_deletion import delete

    customer, admin = automatic('alipay')
    item = ok(order(customer, draft(customer), 'basic', 'alipay'))
    _, original = check_alipay_request(urlsplit(item['payment_url']).query, signing_keys)
    deadline = datetime.strptime(original['time_expire'], '%Y-%m-%d %H:%M:%S').replace(tzinfo=ZoneInfo('Asia/Shanghai'))
    with database_connection() as db:
        created = db.execute('SELECT created_at FROM billing_orders WHERE id=%s', (item['id'],)).fetchone()['created_at']
    assert 1799 <= (deadline - created).total_seconds() <= 1800
    absent = alipay_response(signing_keys, {'code': '40004', 'sub_code': 'ACQ.TRADE_NOT_EXIST'})
    network[1].extend([absent, absent])
    refreshed = ok(act(customer, item, 'query'))
    _, current = check_alipay_request(urlsplit(refreshed['payment_url']).query, signing_keys)
    assert current['time_expire'] == original['time_expire'] and current['out_trade_no'] == original['out_trade_no']
    ok(act(customer, item, 'cancel'))
    assert delete(admin, {'id': customer.uid}).status_code == 409
    with database_connection(write=True) as db:
        db.execute("UPDATE billing_orders SET checkout_expires_at=now()-interval '1 second' WHERE id=%s", (item['id'],))
    assert ok(act(admin, item, 'query', admin=True))['payment_status'] == 'expired'
    assert delete(admin, {'id': customer.uid}).status_code == 200
    assert not network[1]


def test_alipay_browser_return_discards_query_before_access_logging():
    scopes = []

    async def app_with_access_log(scope, receive, send):
        await app(scope, receive, send)
        if scope['type'] == 'http':
            scopes.append(scope['query_string'])

    client = TestClient(app_with_access_log, follow_redirects=False)
    path = '/api/v1/billing/return/alipay/XY1234567890ABCD'
    result = client.get(path, params={
        'sign': 'synthetic', 'trade_no': '123456', 'billing_order': 'wrong',
        'redirect': 'https://untrusted.invalid/', 'trade_status': 'TRADE_SUCCESS',
    })
    assert result.status_code == 303
    assert result.headers['location'] == '/?billing_order=XY1234567890ABCD'
    assert result.headers['cache-control'] == 'no-store'
    assert result.headers['referrer-policy'] == 'no-referrer'
    assert scopes == [b'']
    assert client.post(path).status_code == 401
    assert client.get(path + '/nested').status_code == 401
    assert client.get(path + '%3Fother').status_code == 401


def assert_verification_on_hold(customer, admin, item):
    for record in (read_order(customer, item), ok(customer.get(B + '/orders'))['items'][0],
                   ok(admin.get(A + '/orders'))['items'][0]):
        assert record['id'] == item['id']
        assert record['payment_status'] == 'unpaid'
        assert not record['can_pay'] and record['verification_pending']
        assert not record['payment_url'] and not record['qr_image']
    assert 'reason' not in read_order(customer, item)
    assert act(customer, item, 'cancel').status_code == 409
    assert order(customer, item['draft_id'], 'pro', 'alipay').status_code == 409


def test_stripe_return_timeout_hides_old_link_until_authoritative_payment(network):
    customer, admin = automatic('stripe')
    item = stripe_order(customer, network)
    network[1].extend([ACCOUNT, httpx.ReadTimeout('unconfirmed'), ACCOUNT, stripe_session(item['id'])])
    ok(act(customer, item, 'query'))
    assert_verification_on_hold(customer, admin, item)
    resolved = ok(act(admin, item, 'query', admin=True))
    assert not resolved['verification_pending'] and resolved['payment_status'] == 'verified'
    assert_one_grant(customer, admin, item)
    assert not network[1]


def test_alipay_query_failure_hides_payment_until_signed_pending_result(network, alipay, signing_keys):
    customer, admin = automatic('alipay')
    item = ok(order(customer, draft(customer), 'basic', 'alipay'))
    absent = alipay_response(signing_keys, {'code': '40004', 'sub_code': 'ACQ.TRADE_NOT_EXIST'})
    network[1].extend([httpx.ReadTimeout('unconfirmed'), absent])
    ok(act(customer, item, 'query'))
    assert_verification_on_hold(customer, admin, item)
    resolved = ok(act(customer, item, 'query'))
    assert not resolved['verification_pending'] and resolved['can_pay'] and resolved['payment_url']
    assert ok(act(customer, resolved, 'cancel'))['payment_status'] == 'cancelled'
    assert not network[1]


def _race(actions):
    gate = Barrier(len(actions), timeout=30)

    def release(action):
        gate.wait()
        return action()

    with ThreadPoolExecutor(len(actions)) as pool:
        return list(pool.map(release, actions))


def test_manual_claims_racing_signed_receipts_and_two_admins_settle_each_order_once(network):
    """One account, two open manual slots and a signed receipt from the previous channel mode."""
    buyer, admin = automatic('stripe')
    staff = [admin, signed_in('admin', 'second')]
    public = TestClient(app)
    automatic_order = stripe_order(buyer, network)
    settings = ok(admin.get(A + '/settings'))
    next(v for v in settings['channels'] if v['code'] == 'stripe')['mode'] = 'manual'
    ok(admin.put(A + '/settings', json=settings))

    target = draft(buyer)
    purchase = partial(order, buyer, target, 'pro', 'alipay', key='repeat-key')
    orders = [ok(response) for response in _race([purchase] * 12)]
    assert len({row['id'] for row in orders}) == 1
    base = ok(act(buyer, orders[0], 'declare'))
    pid = base['project_id']
    ok(act(admin, base, 'verify', True, transaction_id='demo-verified-initial'))

    # Open all windows before the first declaration, then deliver duplicate and out-of-order events.
    record = stripe_session(automatic_order['id'])
    paid = signed_event('checkout.session.async_payment_succeeded', record, id='evt_paid')
    processing = signed_event(checkout=record | {'payment_status': 'unpaid'}, id='evt_pending')
    claims, mixed = [], []
    for _ in range(3):
        for channel, product in [('stripe', 'basic'), ('alipay', 'pro')]:
            items = (ok(order(buyer, pid, 'topup', channel)), ok(order(buyer, draft(buyer), product, channel)))
            for item, event in zip(items, (paid, processing), strict=True):
                claim = partial(act, buyer, item, 'declare')
                claims.append(claim)
                mixed.extend((claim, partial(stripe_send, public, event)))
    results = _race(mixed)
    assert all(response.status_code == 200 for response in results[1::2])
    initial = [ok(response) for response in results[::2]]
    assert Counter(row['payment_status'] for row in initial) == {'pending': 2, 'review': 10}
    assert sum(row['grant_status'] == 'granted' for row in initial) == 2
    assert ok(buyer.get(B + '/catalog'))['pending_count'] == 2
    assert order(buyer, pid, 'topup', 'stripe').status_code == 409
    assert read_order(buyer, automatic_order)['grant_status'] == 'granted'
    assert Counter(ok(response)['payment_status'] for response in _race(claims)) == {'pending': 2, 'review': 10}

    def verify(row, actor, number):
        return actor.post(A + '/orders/' + row['id'] + '/verify', json={
            'expected_payment_status': row['payment_status'],
            'expected_transaction_id': row['transaction_id'], 'transaction_id': number,
        })

    # Only one order per channel can claim its contested transaction.
    contested = ['demo-contended-' + row['channel'] for row in initial]
    attempts = _race([
        partial(verify, row, staff[i % 2], contested[i]) for i, row in enumerate(initial)
    ])
    assert Counter(r.status_code for r in attempts) == {200: 2, 409: 10}
    assert {r.json()['channel'] for r in attempts if r.status_code == 200} == {'stripe', 'alipay'}
    assert all('billing_transaction_claimed' in r.text for r in attempts if r.status_code == 409)

    # Staff retry successful verifications, and replace disputed IDs with independent test receipts.
    adjustment = partial(
        staff[1].post, A + '/projects/' + pid + '/adjust', headers={'Idempotency-Key': 'one-adjustment'},
        json={'reason': 'single test credit', 'delta_micro_usd': 1_000_000},
    )
    corrected, mixed = [], []
    for i, (row, attempt) in enumerate(zip(initial, attempts, strict=True)):
        number = contested[i] if attempt.status_code == 200 else 'demo-resolved-' + str(i)
        approve = partial(verify, row, staff[1 - i % 2], number)
        corrected.append(approve)
        mixed.extend((approve, adjustment))
    final = [ok(response) for response in _race(mixed)]
    assert all(row['payment_status'] == 'verified' and row['grant_status'] == 'granted' for row in final[::2])
    assert all(ok(response)['payment_status'] == 'verified' for response in _race(corrected))
    assert ok(buyer.get(B + '/catalog'))['pending_count'] == 0
    assert len(ok(buyer.get(P))) == 8
    assert sum(s['verified_minor'] for s in ok(admin.get(A + '/stats'))['sales']) == 0
    assert len(network[0]) == 2 and not network[1]

    with database_connection() as db:
        balances = db.execute('SELECT project_id,balance_micro_usd FROM billing_projects WHERE user_id=%s',
                              (buyer.uid,)).fetchall()
        # Base Pro + six top-ups + one adjustment. Separate projects have four Basic and three Pro grants.
        assert next(r['balance_micro_usd'] for r in balances if r['project_id'] == pid) == 46_000_000
        assert len(balances) == 8 and sum(r['balance_micro_usd'] for r in balances) == 123_000_000
        entries = db.execute('SELECT order_id,delta_micro_usd FROM billing_ledger').fetchall()
        assert len(entries) == 15 and sum(r['delta_micro_usd'] for r in entries) == 123_000_000
        assert len({r['order_id'] for r in entries if r['order_id']}) == 14
        assert db.execute("""SELECT count(*) n FROM billing_orders
            WHERE payment_status='verified' AND grant_status='granted'""").fetchone()['n'] == 14
