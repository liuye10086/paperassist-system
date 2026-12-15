"""Payment provider boundary. Only server-owned order snapshots enter this module."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping
from urllib.parse import parse_qsl, urlencode, urlsplit
from zoneinfo import ZoneInfo

import httpx
from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from app.core.config import local_config


Order = Mapping[str, Any]
_CURRENCY = {'stripe': 'USD', 'alipay': 'CNY'}
_STATUS = {'pending', 'processing', 'paid', 'expired', 'failed', 'cancelled'}
ALIPAY_CHECKOUT_MINUTES = 30
_STRIPE_EVENTS = {
    'checkout.session.completed', 'checkout.session.expired',
    'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed',
}
_ALIPAY_URL = {
    'test': 'https://openapi-sandbox.dl.alipaydev.com/gateway.do',
    'live': 'https://openapi.alipay.com/gateway.do',
}
_ALIPAY_PRODUCT = {'page': 'P', 'wap': 'W', 'precreate': 'Q'}


class GatewayError(ValueError):
    """Only application-defined error codes may leave the provider boundary."""


@dataclass(frozen=True)
class PaymentResult:
    order_id: str
    channel: str
    environment: str
    provider_order_id: str
    transaction_id: str
    amount_minor: int
    currency: str
    status: str
    event_id: str = ''


@dataclass(frozen=True)
class _Stripe:
    account: str
    secret: str = field(repr=False)
    webhook: str = field(repr=False)


@dataclass(frozen=True)
class _Alipay:
    app_id: str
    seller_id: str
    product: str
    private_key: rsa.RSAPrivateKey = field(repr=False)
    public_key: rsa.RSAPublicKey = field(repr=False)


def _matches(pattern: str, value: object) -> bool:
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def _config(channel: str, environment: str) -> tuple[str, _Stripe | _Alipay]:
    settings = local_config()
    mode = {'production': 'live', 'test': 'test', 'development': 'test'}.get(
        settings.get('PAPERASSIST_ENV', 'development')
    )
    if channel not in _CURRENCY or environment not in ('test', 'live') or environment != mode:
        raise GatewayError('payment_environment_mismatch')
    prefix = f'PAPERASSIST_{channel.upper()}_{environment.upper()}_'

    def value(name: str) -> str:
        return (settings.get(prefix + name) or '').strip()

    def secret(name: str) -> str:
        path = value(name + '_FILE')
        return Path(path).read_text(encoding='utf-8-sig').strip() if path else value(name)

    try:
        base = (settings.get('PAPERASSIST_PAYMENT_BASE_URL') or '').strip().rstrip('/')
        parsed = urlsplit(base)
        local = environment == 'test' and parsed.hostname in ('localhost', '127.0.0.1', '::1')
        if (not parsed.hostname or parsed.port == 0 or parsed.username is not None
                or parsed.path or parsed.query or parsed.fragment or re.search(r'[\\\s?#]', base)
                or (parsed.scheme != 'https' and not (local and parsed.scheme == 'http'))):
            raise ValueError
        if channel == 'stripe':
            stripe = _Stripe(value('ACCOUNT_ID'), secret('SECRET_KEY'), secret('WEBHOOK_SECRET'))
            if (_matches(r'acct_[A-Za-z0-9]+', stripe.account)
                    and _matches(rf'(sk|rk)_{environment}_[A-Za-z0-9]+', stripe.secret)
                    and _matches(r'whsec_[A-Za-z0-9]+', stripe.webhook)):
                return base, stripe
        else:
            app_id, seller_id = value('APP_ID'), value('SELLER_ID')
            product = value('PRODUCT') or 'page'
            if (product in (*_ALIPAY_PRODUCT, 'auto')
                    and _matches(r'[0-9]{16}', app_id) and _matches(r'[0-9]{16}', seller_id)):
                private = serialization.load_pem_private_key(Path(value('PRIVATE_KEY_FILE')).read_bytes(), None)
                public = serialization.load_pem_public_key(Path(value('PUBLIC_KEY_FILE')).read_bytes())
                if (isinstance(private, rsa.RSAPrivateKey) and isinstance(public, rsa.RSAPublicKey)
                        and min(private.key_size, public.key_size) >= 2048
                        and private.public_key().public_numbers() != public.public_numbers()):
                    return base, _Alipay(app_id, seller_id, product, private, public)
    except (OSError, ValueError, TypeError, UnsupportedAlgorithm):
        pass
    raise GatewayError('payment_not_configured')


def gateway_configured(channel: str, environment: str) -> bool:
    """Local readiness only. Does not send secrets or make a network request."""
    try:
        _config(channel, environment)
    except GatewayError:
        return False
    return True


def stripe_payment_link(url: str, reference: str, environment: str) -> str:
    """Only allow a standard Payment Link for the selected mode and an opaque reference."""
    try:
        parsed = urlsplit(url)
        params = parse_qsl(parsed.query, strict_parsing=True, errors='strict', max_num_fields=12)
    except ValueError:
        raise GatewayError('invalid_payment_link') from None
    path = r'/test_[A-Za-z0-9]+' if environment == 'test' else r'/[A-Za-z0-9]+'
    allowed = {'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'client_reference_id'}
    if (environment not in ('test', 'live') or parsed.scheme != 'https' or parsed.netloc != 'buy.stripe.com'
            or not _matches(path, parsed.path) or re.search(r'[\x00-\x20#\\]', url)
            or not _matches(r'[a-zA-Z0-9_-]{1,200}', reference) or any(key not in allowed for key, _ in params)):
        raise GatewayError('invalid_payment_link')
    query = [(key, val) for key, val in params if key != 'client_reference_id']
    query.append(('client_reference_id', reference))
    return parsed._replace(query=urlencode(query)).geturl()


def _check_order(order: Order) -> None:
    if (order.get('mode', 'automatic') != 'automatic'
            or order.get('channel') not in _CURRENCY or order.get('environment') not in ('test', 'live')
            or order.get('currency') != _CURRENCY[order['channel']]
            or not _matches(r'[A-Za-z0-9_-]{1,64}', order.get('id'))
            or type(order.get('amount_minor')) is not int or order['amount_minor'] <= 0):
        raise GatewayError('invalid_payment_order')


def validate_result(order: Order, result: PaymentResult) -> None:
    """Check against the locked local order, never against the browser's return URL."""
    _check_order(order)
    transaction_pattern = r'pi_[a-zA-Z0-9]+' if result.channel == 'stripe' else r'[0-9]{1,64}'
    if (result.order_id != order['id'] or result.environment != order['environment']
            or result.channel != order['channel'] or result.currency != order['currency']
            or type(result.amount_minor) is not int or result.amount_minor != order['amount_minor']
            or not result.provider_order_id or result.status not in _STATUS
            or (order.get('provider_order_id') and result.provider_order_id != order['provider_order_id'])
            or (result.status == 'paid' and not _matches(transaction_pattern, result.transaction_id))
            or (order.get('transaction_id') and result.transaction_id
                and result.transaction_id != order['transaction_id'])):
        raise GatewayError('payment_order_mismatch')


def _request(client: httpx.Client, method: str, url: str, **kwargs: Any) -> bytes:
    try:
        response = client.request(method, url, **kwargs)
    except httpx.HTTPError:
        raise GatewayError('payment_gateway_unavailable') from None
    if not response.is_success:
        raise GatewayError('payment_gateway_rejected')
    return response.content


def _unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise GatewayError('invalid_payment_response')
    return result


def _json(body: bytes) -> dict:
    try:
        parsed = json.loads(body.decode(), object_pairs_hook=_unique)
        if isinstance(parsed, dict):
            return parsed
    except (ValueError, RecursionError):
        pass
    raise GatewayError('invalid_payment_response')


def _stripe_result(session: dict, environment: str, config: _Stripe, event: str = '',
                   event_id: str = '') -> PaymentResult:
    metadata = session.get('metadata')
    reference = session.get('client_reference_id')
    amount = session.get('amount_total')
    if (session.get('object') != 'checkout.session' or session.get('mode') != 'payment'
            or session.get('livemode') is not (environment == 'live') or session.get('payment_link')
            or not _matches(rf'cs_{environment}_[A-Za-z0-9]+', session.get('id'))
            or not _matches(r'[A-Za-z0-9_-]{1,64}', reference) or not isinstance(metadata, dict)
            or metadata.get('paperassist_order_id') != reference
            or metadata.get('paperassist_account_id') != config.account
            or session.get('currency') != 'usd' or type(amount) is not int or amount <= 0):
        raise GatewayError('payment_order_mismatch')

    state, payment = session.get('status'), session.get('payment_status')
    intent = session.get('payment_intent')
    expanded = intent if isinstance(intent, dict) else None
    if expanded is not None:
        if (expanded.get('object') != 'payment_intent'
                or not _matches(r'pi_[a-zA-Z0-9]+', expanded.get('id'))
                or expanded.get('livemode') is not session['livemode']
                or expanded.get('currency') != session['currency']
                or type(expanded.get('amount')) is not int or expanded['amount'] != amount
                or type(expanded.get('amount_received')) is not int):
            raise GatewayError('payment_order_mismatch')
    transaction = ''
    if state == 'complete' and payment == 'paid':
        if expanded and (expanded['amount_received'] != amount or expanded.get('status') != 'succeeded'):
            raise GatewayError('payment_order_mismatch')
        transaction = expanded['id'] if expanded else intent
        if not _matches(r'pi_[a-zA-Z0-9]+', transaction):
            raise GatewayError('invalid_payment_response')
        status = 'paid'
    elif state in ('open', 'complete', 'expired') and payment == 'unpaid':
        status = {'open': 'pending', 'complete': 'processing', 'expired': 'expired'}[state]
        if state == 'complete':
            # A missed delayed-failure webhook otherwise leaves a completed, unpaid
            # session locked forever. An unattempted intent alone is not a failure.
            if event == 'checkout.session.async_payment_failed':
                status = 'failed'
            elif not event and expanded and expanded['amount_received'] == 0 and (
                    expanded.get('status') == 'canceled' or
                    (expanded.get('status') == 'requires_payment_method' and expanded.get('last_payment_error'))):
                status = 'failed'
    else:
        raise GatewayError('invalid_payment_response')
    if ((event == 'checkout.session.completed' and state != 'complete')
            or (event == 'checkout.session.expired' and status != 'expired')
            or (event == 'checkout.session.async_payment_succeeded' and status != 'paid')
            or (event == 'checkout.session.async_payment_failed' and status != 'failed')):
        raise GatewayError('invalid_payment_response')
    return PaymentResult(reference, 'stripe', environment, session['id'], transaction, amount, 'USD', status, event_id)


def _stripe_session(order: Order, base: str, config: _Stripe, *, create: bool) -> tuple[PaymentResult, dict]:
    provider_id, environment = order.get('provider_order_id'), order['environment']
    if (provider_id or not create) and not _matches(rf'cs_{environment}_[A-Za-z0-9]+', provider_id):
        raise GatewayError('invalid_payment_order')
    url = 'https://api.stripe.com/v1/checkout/sessions'
    headers = {'Authorization': 'Bearer ' + config.secret, 'Stripe-Version': '2026-11-18.endive'}
    with httpx.Client(headers=headers, timeout=10, trust_env=False) as client:
        # Direct merchant accounts only. A valid key for the wrong account must not start a checkout.
        account = _json(_request(client, 'GET', 'https://api.stripe.com/v1/account'))
        if account.get('object') != 'account' or account.get('id') != config.account:
            raise GatewayError('payment_merchant_mismatch')
        if provider_id:
            session = _json(_request(client, 'GET', f'{url}/{provider_id}', params={'expand[]': 'payment_intent'}))
        else:
            reference = order['id']
            return_url = f'{base}/?billing_order={reference}'
            data = {
                'mode': 'payment', 'client_reference_id': reference,
                'success_url': return_url, 'cancel_url': return_url,
                'adaptive_pricing[enabled]': 'false',
                'metadata[paperassist_order_id]': reference, 'metadata[paperassist_account_id]': config.account,
                'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'usd',
                'line_items[0][price_data][unit_amount]': str(order['amount_minor']),
                'line_items[0][price_data][product_data][name]': 'PaperAssist',
            }
            key = f'paperassist-{environment}-{reference}'
            session = _json(_request(client, 'POST', url, data=data, headers={'Idempotency-Key': key}))
    result = _stripe_result(session, environment, config)
    validate_result(order, result)
    return result, session


def _stripe_notification(body: bytes, signature: str, environment: str, config: _Stripe) -> PaymentResult | None:
    if not isinstance(signature, str):
        raise GatewayError('invalid_payment_signature')
    fields = [item.strip().partition('=') for item in signature.split(',')]
    timestamps = [value for key, _, value in fields if key == 't']
    signatures = [value for key, _, value in fields if key == 'v1' and _matches('[a-f0-9]{64}', value)]
    if (len(timestamps) != 1 or not _matches('[0-9]{1,12}', timestamps[0])
            or abs(time.time() - int(timestamps[0])) > 300):
        raise GatewayError('invalid_payment_signature')
    signed = timestamps[0].encode() + b'.' + body
    digest = hmac.new(config.webhook.encode(), signed, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(digest, candidate) for candidate in signatures):
        raise GatewayError('invalid_payment_signature')
    event = _json(body)
    if (event.get('object') != 'event' or not _matches(r'evt_[A-Za-z0-9]+', event.get('id'))
            or event.get('livemode') is not (environment == 'live')
            or event.get('account', config.account) != config.account):
        raise GatewayError('payment_merchant_mismatch')
    kind = event.get('type')
    if not isinstance(kind, str) or kind not in _STRIPE_EVENTS:
        return None
    data = event.get('data')
    if not isinstance(data, dict) or not isinstance(data.get('object'), dict):
        raise GatewayError('invalid_payment_response')
    session = data['object']
    if session.get('payment_link'):
        return None  # Manual Payment Links never turn into automatic receipts.
    return _stripe_result(session, environment, config, kind, event['id'])


def _alipay_number(reference: str, environment: str, config: _Alipay, product: str) -> str:
    # Direct Alipay queries do not always echo seller_id. Keep the stored order number bound
    # to the original merchant, application, environment and product even after a settings change.
    if not _matches(r'[A-Za-z0-9_]{1,46}', reference) or product not in _ALIPAY_PRODUCT.values():
        raise GatewayError('invalid_payment_order')
    merchant = f'{environment}:{config.app_id}:{config.seller_id}:{product}'
    return f'{reference}_{product}{hashlib.sha256(merchant.encode()).hexdigest()[:16]}'


def _alipay_reference(number: str, environment: str, config: _Alipay) -> str:
    if not _matches(r'[A-Za-z0-9_]{1,46}_[PWQ][a-f0-9]{16}', number):
        raise GatewayError('invalid_payment_order')
    reference, suffix = number.rsplit('_', 1)
    if _alipay_number(reference, environment, config, suffix[0]) != number:
        raise GatewayError('payment_merchant_mismatch')
    return reference


def _alipay_content(params: Mapping[str, str]) -> bytes:
    return '&'.join(f'{key}={val}' for key, val in sorted(params.items()) if val).encode()


def _alipay_params(config: _Alipay, method: str, biz: dict, **urls: str) -> dict[str, str]:
    params = {
        'app_id': config.app_id, 'method': method, 'format': 'JSON', 'charset': 'utf-8',
        'sign_type': 'RSA2', 'version': '1.0',
        'timestamp': datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M:%S'),
        'biz_content': json.dumps(biz, ensure_ascii=False, separators=(',', ':')), **urls,
    }
    signed = config.private_key.sign(_alipay_content(params), padding.PKCS1v15(), hashes.SHA256())
    params['sign'] = base64.b64encode(signed).decode()
    return params


def _alipay_verify(config: _Alipay, content: bytes, signature: str) -> None:
    try:
        decoded = base64.b64decode(signature, validate=True)
        config.public_key.verify(decoded, content, padding.PKCS1v15(), hashes.SHA256())
    except (InvalidSignature, TypeError, ValueError):
        raise GatewayError('invalid_payment_signature') from None


def _alipay_call(environment: str, config: _Alipay, params: dict[str, str]) -> dict:
    with httpx.Client(timeout=10, trust_env=False) as client:
        body = _request(client, 'POST', _ALIPAY_URL[environment], data=params)
    envelope = _json(body)
    # Verify the original bytes of the response object. Serializing a parsed dictionary
    # changes whitespace, escaping and number formatting, invalidating correct signatures.
    key = params['method'].replace('.', '_') + '_response'
    raw = body.decode()
    match = re.search(r'"' + key + r'"\s*:\s*(?=\{)', raw)
    if not match or not isinstance(envelope.get(key), dict):
        raise GatewayError('invalid_payment_response')
    try:
        result, end = json.JSONDecoder(object_pairs_hook=_unique).raw_decode(raw, match.end())
    except (ValueError, RecursionError):
        raise GatewayError('invalid_payment_response') from None
    if result != envelope[key]:
        raise GatewayError('invalid_payment_response')
    _alipay_verify(config, raw[match.end():end].encode(), envelope.get('sign'))
    if (result.get('app_id', config.app_id) != config.app_id
            or result.get('seller_id', config.seller_id) != config.seller_id):
        raise GatewayError('payment_merchant_mismatch')
    return result


def _alipay_result(data: dict, environment: str, config: _Alipay, event_id: str = '') -> PaymentResult:
    number = data.get('out_trade_no')
    reference = _alipay_reference(number, environment, config)
    # Domestic CNY contracts omit trans_currency. Explicit conflicting currencies never qualify.
    if any(data.get(key, 'CNY') != 'CNY' for key in ('currency', 'trans_currency', 'settle_currency')):
        raise GatewayError('payment_order_mismatch')
    total = data.get('total_amount')
    if not _matches(r'[0-9]{1,9}(\.[0-9]{1,2})?', total):
        raise GatewayError('invalid_payment_response')
    yuan, _, fen = total.partition('.')
    amount = int(yuan) * 100 + int(fen.ljust(2, '0'))
    statuses = {
        'TRADE_SUCCESS': 'paid', 'TRADE_FINISHED': 'paid',
        'TRADE_CLOSED': 'cancelled', 'WAIT_BUYER_PAY': 'pending',
    }
    status = statuses.get(str(data.get('trade_status')))
    transaction = data.get('trade_no') if status == 'paid' else ''
    if not status or amount <= 0 or (status == 'paid' and not _matches(r'[0-9]{1,64}', transaction)):
        raise GatewayError('invalid_payment_response')
    return PaymentResult(reference, 'alipay', environment, number, transaction, amount, 'CNY', status, event_id)


def _alipay_notification(body: bytes, environment: str, config: _Alipay) -> PaymentResult:
    try:
        params = _unique(parse_qsl(body.decode(), keep_blank_values=True, strict_parsing=True,
                                   errors='strict', max_num_fields=128))
    except ValueError:
        raise GatewayError('invalid_payment_response') from None
    signature = params.pop('sign', '')
    if params.pop('sign_type', '') != 'RSA2' or not all(_matches('[a-zA-Z0-9_]+', key) for key in params):
        raise GatewayError('invalid_payment_signature')
    _alipay_verify(config, _alipay_content(params), signature)
    if params.get('app_id') != config.app_id or params.get('seller_id') != config.seller_id:
        raise GatewayError('payment_merchant_mismatch')
    if params.get('notify_type', 'trade_status_sync') != 'trade_status_sync':
        raise GatewayError('invalid_payment_response')
    event_id = params.get('notify_id') or hashlib.sha256(body).hexdigest()
    return _alipay_result(params, environment, config, event_id)


def _alipay_create(order: Order, base: str, config: _Alipay) -> dict[str, str]:
    environment = order['environment']
    number = order.get('provider_order_id')
    if number:
        if _alipay_reference(number, environment, config) != order['id']:
            raise GatewayError('payment_order_mismatch')
        product = number.rsplit('_', 1)[1][0]
    else:
        selected = config.product
        if selected == 'auto':
            selected = 'wap' if order.get('mobile') else 'page'
        product = _ALIPAY_PRODUCT[selected]
        number = _alipay_number(order['id'], environment, config, product)
    yuan, fen = divmod(order['amount_minor'], 100)
    expires = order.get('checkout_expires_at')
    if not isinstance(expires, datetime) or expires.tzinfo is None:
        raise GatewayError('invalid_payment_order')
    biz = {
        'out_trade_no': number, 'subject': 'PaperAssist', 'total_amount': f'{yuan}.{fen:02d}',
        'time_expire': expires.astimezone(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M:%S'),
    }
    notify_url = f'{base}/api/v1/billing/webhooks/alipay/{environment}'
    if product in ('P', 'W'):
        method = 'alipay.trade.page.pay' if product == 'P' else 'alipay.trade.wap.pay'
        biz['product_code'] = 'FAST_INSTANT_TRADE_PAY' if product == 'P' else 'QUICK_WAP_WAY'
        return_url = f"{base}/api/v1/billing/return/alipay/{order['id']}"
        params = _alipay_params(config, method, biz, notify_url=notify_url, return_url=return_url)
        return {'provider_order_id': number, 'payment_url': _ALIPAY_URL[environment] + '?' + urlencode(params),
                'qr_code': ''}

    biz['seller_id'] = config.seller_id
    params = _alipay_params(config, 'alipay.trade.precreate', biz, notify_url=notify_url)
    result = _alipay_call(environment, config, params)
    qr = result.get('qr_code')
    if (result.get('code') != '10000' or result.get('out_trade_no') != number
            or not _matches(r'https://qr\.alipay\.com/[A-Za-z0-9_?&=./%+-]{1,1024}', qr)):
        raise GatewayError('payment_checkout_unavailable')
    return {'provider_order_id': number, 'payment_url': qr, 'qr_code': qr_data_url(qr)}


def qr_data_url(target: str) -> str:
    """Use the project's locked OpenCV build for local encoding and integer scaling."""
    import cv2

    options = cv2.QRCodeEncoder_Params()
    options.correction_level = cv2.QRCodeEncoder_CORRECT_LEVEL_M
    try:
        modules = cv2.QRCodeEncoder_create(options).encode(target)
        bordered = cv2.copyMakeBorder(modules, 4, 4, 4, 4, cv2.BORDER_CONSTANT, value=255)
        pixels = cv2.resize(bordered, None, fx=8, fy=8, interpolation=cv2.INTER_NEAREST)
        ok, image = cv2.imencode('.png', pixels)
    except cv2.error:
        raise GatewayError('payment_checkout_unavailable') from None
    if not ok:
        raise GatewayError('payment_checkout_unavailable')
    return 'data:image/png;base64,' + base64.b64encode(image).decode()


def create_checkout(order: Order) -> dict[str, str]:
    _check_order(order)
    base, config = _config(order['channel'], order['environment'])
    if isinstance(config, _Stripe):
        result, session = _stripe_session(order, base, config, create=True)
        url = session.get('url')
        if session.get('status') != 'open' or not _matches(
                rf'https://checkout\.stripe\.com/(c/)?pay/{result.provider_order_id}([?#]\S*)?', url):
            raise GatewayError('payment_checkout_unavailable')
        return {'provider_order_id': result.provider_order_id, 'payment_url': url, 'qr_code': ''}
    return _alipay_create(order, base, config)


def query_payment(order: Order) -> PaymentResult:
    _check_order(order)
    base, config = _config(order['channel'], order['environment'])
    if isinstance(config, _Stripe):
        return _stripe_session(order, base, config, create=False)[0]
    environment, number = order['environment'], order.get('provider_order_id')
    if _alipay_reference(number, environment, config) != order['id']:
        raise GatewayError('payment_order_mismatch')
    params = _alipay_params(config, 'alipay.trade.query', {'out_trade_no': number})
    data = _alipay_call(environment, config, params)
    if data.get('code') == '40004' and data.get('sub_code') == 'ACQ.TRADE_NOT_EXIST':
        # A signed redirect or unscanned QR may not have created a trade on Alipay yet.
        deadline = order.get('checkout_expires_at')
        status = 'expired' if deadline and deadline <= datetime.now(timezone.utc) else 'pending'
        return PaymentResult(order['id'], 'alipay', environment, number, '', order['amount_minor'], 'CNY', status)
    if data.get('code') != '10000':
        raise GatewayError('payment_gateway_rejected')
    result = _alipay_result(data, environment, config)
    validate_result(order, result)
    return result


def verify_webhook(channel: str, environment: str, body: bytes, signature: str = '') -> PaymentResult | None:
    """Verify original bytes first. Caller must validate against the locked order before fulfillment."""
    if len(body) > 1_048_576:
        raise GatewayError('invalid_payment_response')
    _, config = _config(channel, environment)
    if isinstance(config, _Stripe):
        return _stripe_notification(body, signature, environment, config)
    return _alipay_notification(body, environment, config)
