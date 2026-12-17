"""A single price book with immutable amounts and payment instructions copied onto orders."""

import base64
from functools import cache
from io import BytesIO
from uuid import uuid4
from urllib.parse import urlsplit

from PIL import Image, UnidentifiedImageError

from app.adapters import payment_gateways as gateways
from app.core.exceptions import StorageError
from app.db.billing_schema import PRODUCTS, CHANNELS

LIMIT = 2


def audit(db, actor, action, *, order=None, project_id=None, user_id=None, reason=None, transaction_id=None):
    db.execute(
        """INSERT INTO billing_audit(id, actor_id, action, order_id, project_id, user_id, reason, transaction_id, created_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,clock_timestamp())""",
        (
            uuid4().hex,
            actor,
            action,
            order['id'] if order else None,
            project_id or (order and order['project_id']),
            user_id or (order and order['user_id']),
            reason,
            transaction_id,
        ),
    )


def missing():
    return StorageError('billing_not_found', '订单、草稿或项目不存在。', 404)


def conflict(message='订单状态已改变，请刷新后重试。'):
    return StorageError('billing_order_conflict', message, 409)


def unavailable():
    return StorageError('billing_unavailable', '当前收款方式不可用，请选择其他渠道或稍后重试。', 409)


def pending_count(db, owner):
    return db.execute(
        """SELECT count(*) AS n FROM billing_orders
        WHERE user_id=%s AND mode='manual' AND payment_status='pending'""",
        (owner,),
    ).fetchone()['n']


def is_exempt(db, owner):
    return bool(db.execute('SELECT 1 FROM billing_exemptions WHERE user_id=%s', (owner,)).fetchone())


def environment(channel):
    return 'test' if channel['test'] else 'live'


def payment_channels(db):
    channels = {row['code']: dict(row) for row in db.execute('SELECT * FROM billing_channels ORDER BY code')}
    automatic_enabled = any(ch['enabled'] and ch['mode'] == 'automatic' for ch in channels.values())
    return channels, automatic_enabled


def checkout_environment(db, channel, product, *, automatic_enabled):
    """Resolve the same payment policy for the catalog and the immutable order snapshot."""
    if not channel['enabled'] or channel['test'] != (db.config.environment != 'production'):
        return None
    env = environment(channel)
    if channel['mode'] == 'automatic':
        return env if gateways.gateway_configured(channel['code'], env) else None
    # Never offer a free alternative to a configured checkout for this product.
    if env == 'live' and not automatic_enabled and not product['qr_image'] and not product['payment_link']:
        return 'placeholder'
    if channel['code'] == 'stripe' and product['payment_link']:
        try:
            gateways.stripe_payment_link(product['payment_link'], 'check', env)
        except gateways.GatewayError:
            return None
        return env
    if channel['test'] or (channel['code'] == 'alipay' and product['qr_image']):
        return env
    return None


def settings_revision(db):
    # Each saved price book has exactly one immutable settings event. Readers
    # use a repeatable snapshot, and writers hold the existing DB write lock.
    return db.execute("SELECT count(*) AS n FROM billing_audit WHERE action='settings'").fetchone()['n']


def catalog(db, owner=None):
    products = [dict(row) for row in db.execute('SELECT * FROM billing_products ORDER BY code')]
    by_code, automatic_enabled = payment_channels(db)
    channels = list(by_code.values())
    for ch in channels:
        if ch['mode'] == 'automatic':
            modes = dict.fromkeys(PRODUCTS, checkout_environment(db, ch, None, automatic_enabled=automatic_enabled))
        else:
            modes = {
                p['code']: checkout_environment(db, ch, p, automatic_enabled=automatic_enabled) for p in products
            }
        ch['placeholder_products'] = [code for code, env in modes.items() if env == 'placeholder']
        if owner:
            ch['available'] = [code for code, env in modes.items() if env]
        else:
            for env in ('test', 'live'):
                ch[env + '_configured'] = gateways.gateway_configured(ch['code'], env)
    if not owner:
        return dict(products=products, channels=channels, revision=settings_revision(db))
    public = [{k: p[k] for k in ('code', 'usd_cents', 'cny_fen')} for p in products]
    return dict(
        products=public,
        channels=channels,
        pending_count=pending_count(db, owner),
        limit=LIMIT,
        exempt=is_exempt(db, owner),
    )


def qr_target(image):
    # A mislabeled image must never turn the development placeholder into a live collection method.
    import cv2
    import numpy as np

    invalid = StorageError(
        'billing_config_invalid', '请上传可识别的支付宝个人或商家收款码（PNG/JPEG，512 KB 以内）。', 422
    )
    prefix, _, encoded = image.partition(',')
    if prefix not in ('data:image/png;base64', 'data:image/jpeg;base64'):
        raise invalid
    try:
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > 524288:
            raise invalid
        with Image.open(BytesIO(raw), formats=['PNG', 'JPEG']) as source:
            if source.width * source.height > 9_000_000:
                raise invalid
            pixels = np.array(source.convert('L'))
        data, _, _ = cv2.QRCodeDetector().detectAndDecode(pixels)
        target = urlsplit(data)
        if (
            target.scheme.lower() != 'https'
            or target.netloc.lower() not in ('qr.alipay.com', 'render.alipay.com')
            or not target.path.strip('/')
        ):
            raise invalid
        return data
    except (ValueError, UnidentifiedImageError, OSError, Image.DecompressionBombError, cv2.error):
        raise invalid from None


def check_fixed_prices(previous, products, stripe_environment):
    # A different image file or attribution parameter can still lead to the
    # same fixed charge. Compare the destinations across both price books.
    amounts = {}
    decode = cache(qr_target)

    def record(destination, amount):
        seen = amounts.setdefault(destination, set())
        seen.add(amount)
        if len(seen) > 1:
            raise StorageError('billing_config_invalid', '不同金额请使用不同的收款码和链接。', 409)

    for item in previous:
        if item['payment_link']:
            amounts.setdefault(urlsplit(item['payment_link']).path, set()).add(item['usd_cents'])
        if item['qr_image']:
            amounts.setdefault(decode(item['qr_image']), set()).add(item['cny_fen'])
    for product in products:
        if product.payment_link:
            try:
                link = gateways.stripe_payment_link(product.payment_link, 'check', stripe_environment)
            except gateways.GatewayError:
                raise StorageError(
                    'billing_config_invalid', '请填写与当前环境匹配的 Stripe Payment Link。', 422
                ) from None
            record(urlsplit(link).path, product.usd_cents)
        if product.qr_image:
            record(decode(product.qr_image), product.cny_fen)


def update_settings(db, actor, config):
    if config.revision != settings_revision(db):
        raise StorageError('billing_settings_changed', '收款设置已被更新，请重新加载后再编辑。', 409)
    products = {p.code: p for p in config.products}
    channels = {ch.code: ch for ch in config.channels}
    if set(products) != set(PRODUCTS) or set(channels) != set(CHANNELS):
        raise StorageError('billing_config_invalid', '须提供三个商品和两个渠道。', 422)
    if any(ch.test != (db.config.environment != 'production') for ch in channels.values()):
        raise StorageError('billing_config_invalid', '测试与正式环境不可混用。', 422)
    check_fixed_prices(
        db.execute('SELECT * FROM billing_products'), products.values(), environment(channels['stripe'].model_dump())
    )
    for p in products.values():
        db.execute(
            """UPDATE billing_products SET usd_cents=%s,cny_fen=%s,grant_micro_usd=%s,
            qr_image=%s,payment_link=%s WHERE code=%s""",
            (p.usd_cents, p.cny_fen, p.grant_micro_usd, p.qr_image or None, p.payment_link or None, p.code),
        )
    for ch in channels.values():
        db.execute(
            'UPDATE billing_channels SET enabled=%s,mode=%s,test=%s WHERE code=%s',
            (ch.enabled, ch.mode, ch.test, ch.code),
        )
    audit(db, actor, 'settings')
    updated = catalog(db)
    for ch in updated['channels']:
        # Keep drafts and granted credits. Old checkout windows must not bypass newly enabled collection.
        for stale in db.execute(
            """UPDATE billing_orders SET payment_status='expired'
            WHERE environment='placeholder' AND payment_status='unpaid'
            AND channel=%s AND NOT (product=ANY(%s::text[])) RETURNING id,project_id,user_id""",
            (ch['code'], ch['placeholder_products']),
        ):
            audit(db, actor, 'cancel', order=stale, reason='placeholder_closed')
    return updated
