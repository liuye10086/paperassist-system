"""Isolated contract tests. Never use local .env credentials or a payment network."""

import base64
import hashlib
import hmac
import json
import time
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from app.adapters import payment_gateways as gateway


REFERENCE = 'ORDER0123456789ABCDEF'
STRIPE_ORDER = {
    'id': REFERENCE, 'environment': 'test', 'channel': 'stripe',
    'amount_minor': 1900, 'currency': 'USD', 'provider_order_id': 'cs_test_0123456789',
}


@pytest.fixture(autouse=True)
def postgres_schema():
    """These pure adapter tests never connect to a database. HTTP tests use the full schema fixture."""
    yield None


def test_payment_link_uses_only_current_reference():
    url = 'https://buy.stripe.com/test_A1B2C3D4E5F6?utm_source=pa&client_reference_id=stale'
    assert gateway.stripe_payment_link(url, REFERENCE, 'test') == (
        'https://buy.stripe.com/test_A1B2C3D4E5F6?utm_source=pa&client_reference_id=' + REFERENCE
    )
    assert gateway.stripe_payment_link('https://buy.stripe.com/A1B2C3D4E5F6', REFERENCE, 'live').endswith(
        '?client_reference_id=' + REFERENCE
    )


@pytest.mark.parametrize('url', [
    '', 'javascript:alert(1)', 'https://buy.stripe.com', 'http://buy.stripe.com/test_A1B2C3D4',
    'https://buy.stripe.com@evil.invalid/test_A1B2C3D4', 'https://buy.stripe.com.evil.invalid/test_A1B2C3D4',
    'https://evil.invalid@buy.stripe.com/test_A1B2C3D4', 'https://buy.stripe.com/test_A1B2C3D4#bad',
    'https://buy.stripe.com/test_A1B2C3D4?prefilled_email=bad', 'https://buy.stripe.com/test_A1B2C3D4%2F..',
    'https://buy.stripe.com/A1B2C3D4E5F6', 'https://buy.stripe.com/test_', 'https://buy.stripe.com/test_A1B2C3D4\n',
])
def test_payment_link_rejects_wrong_destination_mode_or_unsafe_arguments(url):
    with pytest.raises(gateway.GatewayError):
        gateway.stripe_payment_link(url, REFERENCE, 'test')


def test_payment_link_rejects_test_identifiers_in_live_mode_and_private_references():
    with pytest.raises(gateway.GatewayError):
        gateway.stripe_payment_link('https://buy.stripe.com/test_A1B2C3D4E5F6', REFERENCE, 'live')
    with pytest.raises(gateway.GatewayError):
        gateway.stripe_payment_link('https://buy.stripe.com/test_A1B2C3D4E5F6', 'title&email', 'test')


def stripe_config():
    return {
        'PAPERASSIST_ENV': 'test',
        'PAPERASSIST_PAYMENT_BASE_URL': 'https://paperassist.invalid',
        'PAPERASSIST_STRIPE_TEST_SECRET_KEY': 'sk_test_' + 'a' * 24,
        'PAPERASSIST_STRIPE_TEST_WEBHOOK_SECRET': 'whsec_' + 'b' * 24,
        'PAPERASSIST_STRIPE_TEST_ACCOUNT_ID': 'acct_localtest',
    }


def test_gateway_requires_matching_environment_and_server_settings(monkeypatch):
    config = stripe_config()
    monkeypatch.setattr(gateway, 'local_config', lambda: config)
    assert gateway.gateway_configured('stripe', 'test')
    assert not gateway.gateway_configured('stripe', 'live')
    assert not gateway.gateway_configured('other', 'test')
    assert not gateway.gateway_configured('alipay', 'test')
    for key, bad in [
        ('PAPERASSIST_ENV', 'production'),
        ('PAPERASSIST_ENV', 'unknown'),
        ('PAPERASSIST_STRIPE_TEST_SECRET_KEY', 'sk_live_' + 'a' * 24),
        ('PAPERASSIST_STRIPE_TEST_WEBHOOK_SECRET', ''),
        ('PAPERASSIST_STRIPE_TEST_ACCOUNT_ID', ''),
        ('PAPERASSIST_PAYMENT_BASE_URL', 'https://app.invalid@other.invalid'),
        ('PAPERASSIST_PAYMENT_BASE_URL', 'https://app.invalid/?a=1'),
        ('PAPERASSIST_PAYMENT_BASE_URL', 'https://app.invalid:bad-port'),
        ('PAPERASSIST_PAYMENT_BASE_URL', 'http://app.invalid'),
    ]:
        with monkeypatch.context() as patch:
            patch.setitem(config, key, bad)
            assert not gateway.gateway_configured('stripe', 'test')
    config.update({key.replace('_TEST_', '_LIVE_'): val.replace('sk_test_', 'sk_live_')
                   for key, val in list(config.items()) if '_TEST_' in key})
    assert not gateway.gateway_configured('stripe', 'live')
    config['PAPERASSIST_ENV'] = 'production'
    assert gateway.gateway_configured('stripe', 'live')
    assert not gateway.gateway_configured('stripe', 'test')


def test_validation_rejects_misapplied_or_incomplete_transactions():
    result = gateway.PaymentResult(REFERENCE, 'stripe', 'test', 'cs_test_0123456789',
                                   'pi_123456', 1900, 'USD', 'paid', 'evt_123456')
    gateway.validate_result(STRIPE_ORDER, result)
    for wrong in [
        {'order_id': 'OTHER'}, {'channel': 'alipay'}, {'environment': 'live'},
        {'provider_order_id': 'cs_test_other'}, {'transaction_id': ''}, {'transaction_id': 'wrong'},
        {'amount_minor': 1901}, {'amount_minor': 1900.0}, {'currency': 'CNY'}, {'status': 'ready'},
    ]:
        with pytest.raises(gateway.GatewayError):
            gateway.validate_result(STRIPE_ORDER, replace(result, **wrong))
    with pytest.raises(gateway.GatewayError):
        gateway.validate_result({**STRIPE_ORDER, 'transaction_id': 'pi_other'}, result)
    # A late signed expiry has no transaction ID. The application acknowledges the event
    # without replacing a previously settled receipt or reversing a grant.
    gateway.validate_result({**STRIPE_ORDER, 'transaction_id': result.transaction_id},
                            replace(result, status='expired', transaction_id=''))


def test_already_known_manual_orders_cannot_consume_automatic_receipts():
    result = gateway.PaymentResult(REFERENCE, 'stripe', 'test', 'cs_test_0123456789',
                                   'pi_123456', 1900, 'USD', 'paid')
    with pytest.raises(gateway.GatewayError):
        gateway.validate_result({**STRIPE_ORDER, 'mode': 'manual'}, result)


def test_stripe_uses_mounted_secrets_without_leaking_path_or_contents(monkeypatch, tmp_path):
    config = stripe_config()
    monkeypatch.setattr(gateway, 'local_config', lambda: config)
    for name in ('PAPERASSIST_STRIPE_TEST_SECRET_KEY', 'PAPERASSIST_STRIPE_TEST_WEBHOOK_SECRET'):
        path = tmp_path / name
        path.write_text(config.pop(name) + '\n')
        config[name + '_FILE'] = str(path)
    assert gateway.gateway_configured('stripe', 'test')
    config['PAPERASSIST_STRIPE_TEST_SECRET_KEY_FILE'] = str(tmp_path / 'do-not-show')
    assert not gateway.gateway_configured('stripe', 'test')
    with pytest.raises(gateway.GatewayError) as failure:
        gateway.create_checkout(STRIPE_ORDER)
    assert 'do-not-show' not in str(failure.value)


@pytest.fixture
def network(monkeypatch):
    """Route every httpx request in this fixture to an in-process provider."""
    client = httpx.Client
    replies = []
    requests = []

    def handle(request):
        requests.append(request)
        assert replies, f'Unexpected provider request #{len(requests)}'
        result = replies.pop(0)
        if callable(result):
            result = result(request)
        if isinstance(result, Exception):
            raise result
        return result if isinstance(result, httpx.Response) else httpx.Response(200, json=result)

    monkeypatch.setattr(httpx, 'Client', lambda **kw: client(transport=httpx.MockTransport(handle), **kw))
    monkeypatch.setattr(gateway, 'local_config', stripe_config)
    return requests, replies


def session(**overrides):
    return {
        'object': 'checkout.session', 'id': STRIPE_ORDER['provider_order_id'],
        'mode': 'payment', 'status': 'complete', 'payment_status': 'paid', 'payment_intent': 'pi_123456',
        'currency': 'usd', 'amount_total': 1900, 'client_reference_id': REFERENCE, 'livemode': False,
        'metadata': {'paperassist_order_id': REFERENCE, 'paperassist_account_id': 'acct_localtest'},
        'payment_link': None, 'url': None, **overrides,
    }


ACCOUNT = {'object': 'account', 'id': 'acct_localtest'}
SESSION_URL = 'https://checkout.stripe.com/c/pay/cs_test_0123456789#fragment'


def test_stripe_creates_one_off_checkout_and_reuses_identifiers_after_timeout(network):
    requests, replies = network
    order = {**STRIPE_ORDER, 'provider_order_id': None, 'project_title': 'PRIVATE TITLE',
             'email': 'private@example.invalid'}
    opened = session(status='open', payment_status='unpaid', payment_intent=None, url=SESSION_URL)
    replies.extend([ACCOUNT, httpx.ReadTimeout('not-for-browser'), ACCOUNT, opened])
    with pytest.raises(gateway.GatewayError) as failure:
        gateway.create_checkout(order)
    assert 'not-for-browser' not in str(failure.value)
    checkout = gateway.create_checkout(order)
    assert checkout == {'provider_order_id': opened['id'], 'payment_url': SESSION_URL, 'qr_code': ''}
    assert requests[0].url == 'https://api.stripe.com/v1/account'
    assert requests[1].url == 'https://api.stripe.com/v1/checkout/sessions'
    assert requests[1].method == 'POST'
    assert requests[1].headers['idempotency-key'] == requests[3].headers['idempotency-key']
    assert requests[1].content == requests[3].content
    form = parse_qs(requests[1].content.decode())
    assert form['mode'] == ['payment']
    assert form['client_reference_id'] == [REFERENCE]
    assert form['line_items[0][price_data][unit_amount]'] == ['1900']
    assert form['line_items[0][price_data][currency]'] == ['usd']
    assert form['line_items[0][quantity]'] == ['1']
    assert form['adaptive_pricing[enabled]'] == ['false']
    assert form['success_url'] == form['cancel_url'] == ['https://paperassist.invalid/?billing_order=' + REFERENCE]
    assert form['metadata[paperassist_order_id]'] == [REFERENCE]
    assert form['metadata[paperassist_account_id]'] == ['acct_localtest']
    assert 'private' not in str(form).lower()
    replies.extend([ACCOUNT, opened])
    assert gateway.create_checkout(STRIPE_ORDER) == checkout
    assert requests[-1].method == 'GET'


def test_stripe_account_mismatch_stops_checkout_and_sensitive_http_errors_are_sanitized(network):
    requests, replies = network
    replies.extend([{'object': 'account', 'id': 'acct_wrong'}, httpx.Response(401, text='sensitive-body')])
    with pytest.raises(gateway.GatewayError):
        gateway.create_checkout({**STRIPE_ORDER, 'provider_order_id': None})
    assert len(requests) == 1
    with pytest.raises(gateway.GatewayError) as failure:
        gateway.query_payment(STRIPE_ORDER)
    assert 'sensitive-body' not in str(failure.value)
    assert not gateway.gateway_configured('stripe', 'live')


def test_stripe_query_uses_locally_stored_session_and_checks_receipt(network):
    requests, replies = network
    replies.extend([ACCOUNT, session()])
    receipt = gateway.query_payment(STRIPE_ORDER)
    assert receipt.status == 'paid' and receipt.transaction_id == 'pi_123456'
    assert str(requests[1].url.copy_with(query=None)) == 'https://api.stripe.com/v1/checkout/sessions/cs_test_0123456789'
    assert requests[1].url.params.multi_items() == [('expand[]', 'payment_intent')]
    assert requests[1].method == 'GET'
    for wrong in [
        {'amount_total': 1}, {'amount_total': 1900.0}, {'currency': 'eur'},
        {'id': 'cs_test_other'}, {'livemode': True}, {'client_reference_id': 'wrong'},
        {'metadata': {'paperassist_order_id': REFERENCE, 'paperassist_account_id': 'acct_other'}},
        {'metadata': {'paperassist_order_id': 'wrong', 'paperassist_account_id': 'acct_localtest'}},
        {'mode': 'subscription'}, {'payment_intent': None}, {'payment_status': 'no_payment_required'},
        {'status': 'open'}, {'payment_link': 'plink_manual'},
    ]:
        replies.extend([ACCOUNT, session(**wrong)])
        with pytest.raises(gateway.GatewayError):
            gateway.query_payment(STRIPE_ORDER)
    with pytest.raises(gateway.GatewayError):
        gateway.query_payment({**STRIPE_ORDER, 'provider_order_id': 'cs_test_a/../other'})
    with pytest.raises(gateway.GatewayError):
        gateway.query_payment({**STRIPE_ORDER, 'provider_order_id': None})


def signed_event(kind='checkout.session.completed', checkout=None, timestamp=None, **overrides):
    event = {
        'id': 'evt_123', 'type': kind, 'object': 'event', 'livemode': False,
        'data': {'object': checkout or session()}, **overrides,
    }
    ts = str(int(time.time()) if timestamp is None else timestamp)
    body = json.dumps(event, indent=1).encode()
    secret = stripe_config()['PAPERASSIST_STRIPE_TEST_WEBHOOK_SECRET'].encode()
    digest = hmac.new(secret, ts.encode() + b'.' + body, hashlib.sha256).hexdigest()
    return body, 't=' + ts + ',v1=' + '0' * 64 + ',v1=' + digest


@pytest.mark.parametrize(('kind', 'checkout', 'expected'), [
    ('checkout.session.completed', session(), 'paid'),
    ('checkout.session.completed', session(payment_status='unpaid', payment_intent=None), 'processing'),
    ('checkout.session.async_payment_succeeded', session(), 'paid'),
    ('checkout.session.async_payment_failed', session(payment_status='unpaid'), 'failed'),
    ('checkout.session.expired', session(payment_status='unpaid', status='expired'), 'expired'),
])
def test_stripe_signed_webhook_classifies_delayed_and_expired_sessions(network, kind, checkout, expected):
    raw, signature = signed_event(kind, checkout)
    result = gateway.verify_webhook('stripe', 'test', raw, signature)
    assert result.status == expected
    assert result.event_id == 'evt_123'
    gateway.validate_result(STRIPE_ORDER, result)
    assert result == gateway.verify_webhook('stripe', 'test', raw, signature)
    assert not network[0]


def test_stripe_rejects_bad_or_expired_signatures_and_wrong_event_scope(network):
    body, signature = signed_event()
    for candidate, header in [
        (body + b' ', signature), (body, None), (body, ''), (body, signature + ',t=1'), (body, 't=garbage,v1=x'),
        signed_event(timestamp=int(time.time()) - 301), signed_event(timestamp=int(time.time()) + 301),
        signed_event(livemode=True), signed_event(account='acct_other'),
        signed_event(checkout=session(livemode=True)), signed_event(checkout=session(currency='eur')),
        signed_event(checkout=session(payment_intent=None)),
        signed_event('checkout.session.async_payment_succeeded', session(payment_status='unpaid')),
        signed_event('checkout.session.expired', session()),
    ]:
        with pytest.raises(gateway.GatewayError):
            gateway.verify_webhook('stripe', 'test', candidate, header)
    assert gateway.verify_webhook('stripe', 'test', *signed_event('product.created')) is None
    assert gateway.verify_webhook('stripe', 'test', *signed_event(checkout=session(payment_link='plink_manual'))) is None


@pytest.fixture
def ali_order():
    # Pytest can collect these tests more than 30 minutes before running them.
    return {
        **STRIPE_ORDER, 'channel': 'alipay', 'currency': 'CNY', 'amount_minor': 14900,
        'provider_order_id': None, 'checkout_expires_at': datetime.now(timezone.utc) + timedelta(minutes=30),
    }


ALI_URL = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do'
APP_ID = '9000000000000001'
SELLER_ID = '2000000000000002'


@pytest.fixture(scope='module')
def signing_keys(tmp_path_factory):
    root = tmp_path_factory.mktemp('ephemeral-test-keys')
    merchant = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    platform = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private, public = root / 'app.pem', root / 'platform.pem'
    private.write_bytes(merchant.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ))
    public.write_bytes(platform.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ))
    try:
        yield merchant, platform, str(private), str(public)
    finally:
        private.unlink(missing_ok=True)
        public.unlink(missing_ok=True)


@pytest.fixture
def alipay(network, monkeypatch, signing_keys):
    _, _, private, public = signing_keys
    config = {
        'PAPERASSIST_ENV': 'test', 'PAPERASSIST_PAYMENT_BASE_URL': 'https://paperassist.invalid',
        'PAPERASSIST_ALIPAY_TEST_APP_ID': APP_ID, 'PAPERASSIST_ALIPAY_TEST_SELLER_ID': SELLER_ID,
        'PAPERASSIST_ALIPAY_TEST_PRIVATE_KEY_FILE': private, 'PAPERASSIST_ALIPAY_TEST_PUBLIC_KEY_FILE': public,
    }
    monkeypatch.setattr(gateway, 'local_config', lambda: config)
    return config


def check_alipay_request(payload, signing_keys):
    params = {key: values[0] for key, values in parse_qs(payload).items()}
    signature = base64.b64decode(params.pop('sign'), validate=True)
    content = '&'.join(f'{key}={params[key]}' for key in sorted(params))
    signing_keys[0].public_key().verify(signature, content.encode(), padding.PKCS1v15(), hashes.SHA256())
    assert params['app_id'] == APP_ID and params['sign_type'] == 'RSA2'
    assert params['charset'] == 'utf-8' and params['version'] == '1.0'
    return params, json.loads(params['biz_content'])


def alipay_response(signing_keys, body, method='query'):
    # Preserve original JSON spacing, escaping and non-ASCII characters for signature verification.
    raw = json.dumps(body, ensure_ascii=False, indent=1)
    signature = signing_keys[1].sign(raw.encode(), padding.PKCS1v15(), hashes.SHA256())
    signed = base64.b64encode(signature).decode()
    envelope = '{"alipay_trade_' + method + '_response": ' + raw + ', "sign":"' + signed + '"}'
    return httpx.Response(200, content=envelope.encode())


def ali_result(provider_order_id, **overrides):
    return {
        'out_trade_no': provider_order_id, 'trade_status': 'TRADE_SUCCESS',
        'trade_no': '202601010000000000000001', 'total_amount': '149.00', **overrides,
    }


def alipay_notice(signing_keys, provider_order_id, **overrides):
    values = {
        'app_id': APP_ID, 'seller_id': SELLER_ID, 'notify_id': 'notify_001',
        'notify_type': 'trade_status_sync', 'charset': 'utf-8', 'subject': '中文测试 + Demo',
        **ali_result(provider_order_id), **overrides,
    }
    content = '&'.join(f'{k}={v}' for k, v in sorted(values.items()) if v)
    signature = signing_keys[1].sign(content.encode(), padding.PKCS1v15(), hashes.SHA256())
    return urlencode({**values, 'sign_type': 'RSA2', 'sign': base64.b64encode(signature)}).encode()


@pytest.mark.parametrize(('product', 'mobile', 'method', 'code'), [
    ('', False, 'page', 'FAST_INSTANT_TRADE_PAY'),
    ('auto', False, 'page', 'FAST_INSTANT_TRADE_PAY'),
    ('auto', True, 'wap', 'QUICK_WAP_WAY'),
    ('wap', False, 'wap', 'QUICK_WAP_WAY'),
])
def test_alipay_signed_web_checkout_resumes_same_product_without_sending_private_fields(
        network, alipay, ali_order, signing_keys, product, mobile, method, code):
    alipay['PAPERASSIST_ALIPAY_TEST_PRODUCT'] = product
    assert gateway.gateway_configured('alipay', 'test')
    checkout = gateway.create_checkout({**ali_order, 'mobile': mobile, 'title': 'unpublished'})
    assert checkout['payment_url'].startswith(ALI_URL + '?') and checkout['qr_code'] == ''
    params, biz = check_alipay_request(urlsplit(checkout['payment_url']).query, signing_keys)
    assert params['method'] == 'alipay.trade.' + method + '.pay'
    assert params['return_url'] == 'https://paperassist.invalid/api/v1/billing/return/alipay/' + REFERENCE
    assert params['notify_url'] == 'https://paperassist.invalid/api/v1/billing/webhooks/alipay/test'
    assert biz['product_code'] == code
    assert biz['total_amount'] == '149.00'
    assert biz['time_expire'] == ali_order['checkout_expires_at'].astimezone(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M:%S')
    assert 'timeout_express' not in biz
    assert biz['out_trade_no'] == checkout['provider_order_id']
    assert biz['out_trade_no'].startswith(REFERENCE + '_') and len(biz['out_trade_no']) <= 64
    assert 'unpublished' not in str(params)
    alipay['PAPERASSIST_ALIPAY_TEST_PRODUCT'] = 'precreate'
    retry = gateway.create_checkout({**ali_order, 'provider_order_id': checkout['provider_order_id']})
    other, other_biz = check_alipay_request(urlsplit(retry['payment_url']).query, signing_keys)
    assert params['method'] == other['method'] and biz == other_biz
    assert not network[0]


def test_alipay_precreate_signs_request_and_renders_the_verified_qr_locally(network, alipay, ali_order, signing_keys):
    import cv2
    import numpy as np

    alipay['PAPERASSIST_ALIPAY_TEST_PRODUCT'] = 'precreate'
    requests, replies = network
    replies.append(httpx.ReadTimeout('disconnected'))
    with pytest.raises(gateway.GatewayError):
        gateway.create_checkout(ali_order)
    params, biz = check_alipay_request(requests[0].content.decode(), signing_keys)
    assert str(requests[0].url) == ALI_URL and requests[0].method == 'POST'
    assert params['method'] == 'alipay.trade.precreate'
    assert params['notify_url'].endswith('/webhooks/alipay/test')
    assert biz['seller_id'] == SELLER_ID
    assert biz['total_amount'] == '149.00'
    assert biz['time_expire'] == ali_order['checkout_expires_at'].astimezone(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M:%S')
    assert 'timeout_express' not in biz
    qr = 'https://qr.alipay.com/local-test-only-placeholder'
    body = {'code': '10000', 'msg': '成功', 'out_trade_no': biz['out_trade_no'], 'qr_code': qr}
    replies.append(alipay_response(signing_keys, body, 'precreate'))
    checkout = gateway.create_checkout(ali_order)
    assert checkout['provider_order_id'] == biz['out_trade_no']
    assert checkout['qr_code'].startswith('data:image/png;base64,')
    png = base64.b64decode(checkout['qr_code'].split(',')[1])
    image = cv2.imdecode(np.frombuffer(png, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    assert cv2.QRCodeDetector().detectAndDecode(image)[0] == qr
    for wrong in [{'out_trade_no': 'other'}, {'qr_code': 'https://evil.invalid/p'}, {'code': '40004'}]:
        replies.append(alipay_response(signing_keys, {**body, **wrong}, 'precreate'))
        with pytest.raises(gateway.GatewayError):
            gateway.create_checkout(ali_order)


def test_alipay_query_verifies_signed_bytes_and_uses_integer_minor_units(network, alipay, ali_order, signing_keys):
    requests, replies = network
    provider_id = gateway.create_checkout(ali_order)['provider_order_id']
    order = {**ali_order, 'provider_order_id': provider_id}
    body = {'code': '10000', 'msg': '成功，含特殊字符 }', **ali_result(provider_id)}
    replies.append(alipay_response(signing_keys, body))
    result = gateway.query_payment(order)
    assert result.status == 'paid' and result.amount_minor == 14900
    assert result.order_id == REFERENCE and result.transaction_id == body['trade_no']
    params, biz = check_alipay_request(requests[0].content.decode(), signing_keys)
    assert params['method'] == 'alipay.trade.query' and biz['out_trade_no'] == provider_id
    assert 'notify_url' not in params and 'return_url' not in params
    for wrong in [
        {'out_trade_no': 'other'}, {'trade_no': ''}, {'trade_status': 'UNKNOWN'},
        {'total_amount': '149.001'}, {'total_amount': '148.99'}, {'total_amount': '1.49e2'},
        {'trans_currency': 'USD'}, {'currency': 'EUR'}, {'seller_id': 'other'}, {'app_id': 'other'},
    ]:
        replies.append(alipay_response(signing_keys, {**body, **wrong}))
        with pytest.raises(gateway.GatewayError):
            gateway.query_payment(order)
    valid = alipay_response(signing_keys, body).content
    for bad in [
        valid.replace(b'149.00', b'199.00'), valid.replace(b': ', b':'), b'{}', b'not JSON',
        valid.replace(b'"msg":', b'"code":"40004","msg":'),
    ]:
        assert bad != valid
        replies.append(httpx.Response(200, content=bad))
        with pytest.raises(gateway.GatewayError):
            gateway.query_payment(order)
    replies.append(alipay_response(signing_keys, {'code': '40004', 'sub_code': 'ACQ.TRADE_NOT_EXIST'}))
    assert gateway.query_payment(order).status == 'pending'
    replies.append(alipay_response(signing_keys, {'code': '40004', 'sub_code': 'ACQ.TRADE_NOT_EXIST'}))
    expired = order | {'checkout_expires_at': datetime.now(timezone.utc) - timedelta(minutes=1)}
    assert gateway.query_payment(expired).status == 'expired'
    alipay['PAPERASSIST_ALIPAY_TEST_SELLER_ID'] = '2000000000000003'
    with pytest.raises(gateway.GatewayError):
        gateway.query_payment(order)


@pytest.mark.parametrize(('state', 'expected'), [
    ('TRADE_SUCCESS', 'paid'), ('TRADE_FINISHED', 'paid'),
    ('WAIT_BUYER_PAY', 'pending'), ('TRADE_CLOSED', 'cancelled'),
])
def test_alipay_notification_and_query_have_matching_states(network, alipay, ali_order, signing_keys, state, expected):
    provider_id = gateway.create_checkout(ali_order)['provider_order_id']
    body = alipay_notice(signing_keys, provider_id, trade_status=state)
    result = gateway.verify_webhook('alipay', 'test', body)
    assert result.event_id == 'notify_001' and result.status == expected
    assert gateway.verify_webhook('alipay', 'test', body) == result
    order = {**ali_order, 'provider_order_id': provider_id}
    gateway.validate_result(order, result)
    network[1].append(alipay_response(signing_keys, {'code': '10000', **ali_result(provider_id, trade_status=state)}))
    assert gateway.query_payment(order) == replace(result, event_id='')


def test_alipay_rejects_invalid_signatures_duplicate_fields_wrong_merchant_or_wrong_currency(alipay, ali_order, signing_keys):
    provider_id = gateway.create_checkout(ali_order)['provider_order_id']
    body = alipay_notice(signing_keys, provider_id)
    for bad in [
        body.replace(b'149.00', b'249.00'), body.replace(b'RSA2', b'RSA'), body + b'&total_amount=149.00',
        body + b'&sign=other', b'%xx', b'bad=\xff', b'sign=bad&sign_type=RSA2', b'',
        alipay_notice(signing_keys, provider_id, seller_id='wrong'),
        alipay_notice(signing_keys, provider_id, app_id='wrong'),
        alipay_notice(signing_keys, provider_id, trans_currency='USD'),
        alipay_notice(signing_keys, provider_id, trade_no=''),
        alipay_notice(signing_keys, provider_id + 'x'),
    ]:
        with pytest.raises(gateway.GatewayError):
            gateway.verify_webhook('alipay', 'test', bad)
    assert not gateway.gateway_configured('alipay', 'live')
    alipay['PAPERASSIST_ALIPAY_TEST_PRODUCT'] = 'invalid'
    assert not gateway.gateway_configured('alipay', 'test')


def test_stripe_expanded_intent_must_match_checkout_and_confirm_full_amount(network):
    _, replies = network
    intent = dict(object='payment_intent', id='pi_123456', livemode=False, amount=1900,
                  amount_received=1900, currency='usd', status='succeeded')
    replies.extend([ACCOUNT, session(payment_intent=intent)])
    assert gateway.query_payment(STRIPE_ORDER).transaction_id == 'pi_123456'
    for wrong in [
        dict(id='ch_123'), dict(amount=2900), dict(livemode=True), dict(currency='eur'),
        dict(status='processing'), dict(object='charge'), dict(amount_received=1800),
    ]:
        replies.extend([ACCOUNT, session(payment_intent=intent | wrong)])
        with pytest.raises(gateway.GatewayError):
            gateway.query_payment(STRIPE_ORDER)
    for state, error, expected in [
        ('canceled', None, 'failed'),
        ('requires_payment_method', None, 'processing'),
        ('requires_payment_method', {'type': 'card_error'}, 'failed'),
        ('processing', None, 'processing'),
    ]:
        incomplete = dict(intent, status=state, amount_received=0, last_payment_error=error)
        replies.extend([ACCOUNT, session(payment_status='unpaid', payment_intent=incomplete)])
        assert gateway.query_payment(STRIPE_ORDER).status == expected
