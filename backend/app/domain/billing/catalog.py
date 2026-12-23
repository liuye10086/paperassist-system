"""A single price book with immutable amounts and payment instructions copied onto orders."""

import base64
from functools import lru_cache
from io import BytesIO
from uuid import uuid4

from PIL import Image

from app.adapters import payment_gateways as gateways
from app.core.exceptions import StorageError
from app.db.billing_schema import PRODUCTS, CHANNELS

LIMIT = 2
QR_FIELDS = {'alipay': 'qr_image', 'stripe': 'stripe_qr_image'}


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
    if env == 'live' and not automatic_enabled and not any(product[field] for field in QR_FIELDS.values()):
        return 'placeholder'
    image = product[QR_FIELDS[channel['code']]]
    if not image:
        return env if channel['test'] else None
    try:
        validate_manual_image(image)
    except StorageError:
        return None
    return env


def settings_revision(db):
    # Each saved price book has exactly one immutable settings event. Readers
    # use a repeatable snapshot, and writers hold the existing DB write lock.
    return db.execute("SELECT count(*) AS n FROM billing_audit WHERE action='settings'").fetchone()['n']


def catalog(db, owner=None):
    rows = db.execute(
        """SELECT code,usd_cents,cny_fen,grant_micro_usd,qr_image,stripe_qr_image
        FROM billing_products ORDER BY code"""
    )
    products = [dict(row) for row in rows]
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


@lru_cache(maxsize=12)  # Avoid loading the same image for every catalog read.
def validate_manual_image(image):
    """Validate only the image file. The administrator checks the payment details."""
    invalid = StorageError(
        'billing_image_invalid', '请上传有效的 PNG 或 JPEG 图片，大小不超过 512 KB，总像素不超过 900 万。', 422
    )
    prefix, _, encoded = image.partition(',')
    formats = {'data:image/png;base64': 'PNG', 'data:image/jpeg;base64': 'JPEG'}
    if prefix not in formats:
        raise invalid
    try:
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > 512 * 1024:
            raise invalid
        with Image.open(BytesIO(raw), formats=[formats[prefix]]) as source:
            if source.width * source.height > 9_000_000:
                raise invalid
            source.load()
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        raise invalid from None


def update_settings(db, actor, config):
    if config.revision != settings_revision(db):
        raise StorageError('billing_settings_changed', '收款设置已被更新，请重新加载后再编辑。', 409)
    products = {p.code: p for p in config.products}
    channels = {ch.code: ch for ch in config.channels}
    if set(products) != set(PRODUCTS) or set(channels) != set(CHANNELS):
        raise StorageError('billing_config_invalid', '须提供三个商品和两个渠道。', 422)
    if any(ch.test != (db.config.environment != 'production') for ch in channels.values()):
        raise StorageError('billing_config_invalid', '测试与正式环境不可混用。', 422)
    for product in products.values():
        for image in (product.qr_image, product.stripe_qr_image):
            if image:
                validate_manual_image(image)
    for p in products.values():
        db.execute(
            """UPDATE billing_products SET usd_cents=%s,cny_fen=%s,grant_micro_usd=%s,
            qr_image=%s,stripe_qr_image=%s WHERE code=%s""",
            (p.usd_cents, p.cny_fen, p.grant_micro_usd, p.qr_image or None, p.stripe_qr_image or None, p.code),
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
