"""Payment network operations stay outside DB locks. Callbacks and queries share one transition."""

from datetime import datetime, timedelta, timezone

from app.adapters import payment_gateways as gw
from app.core.exceptions import StorageError
from app.db.database import database_connection
from .catalog import audit, conflict
from .fulfillment import close_unpaid_attempts, fulfill, manual_action, verify
from .orders import archived, get_order, lookup, new_order


def _has_decision(order):
    return (
        archived(order)
        or order['payment_status'] in ('verified', 'expired')
        or (order['payment_status'] == 'cancelled' and order['reason'] in ('failed', 'cancelled'))
        or order['reason'] == 'payment_transaction_conflict'
    )


def _gateway_failure(order, error):
    code = str(error)
    with database_connection(write=True) as db:
        current = lookup(db, order['id'], lock=True)
        if _has_decision(current) or (
            current['payment_status'] == 'cancelled' and not current['provider_order_id']
        ):
            return
        db.execute(
            """UPDATE billing_orders SET reason=%s,next_check_at=CASE
            WHEN created_at<now()-interval '30 days' THEN NULL
            WHEN created_at<now()-interval '1 day' THEN now()+interval '6 hours'
            ELSE now()+interval '5 minutes' END WHERE id=%s""",
            (code, order['id']),
        )
        if code != current['reason']:
            audit(db, None, 'channel_error', order=current, reason=code)


def checkout(order, *, mobile=False, renew=False):
    if order['mode'] != 'automatic' or order['payment_status'] != 'unpaid' or order.get('project_frozen'):
        return
    if not renew and (order['payment_url'] or order['qr_image']):
        return
    # Apply the same age guard to client retries, admin queries and worker recovery.
    # A lost checkout response must not trigger a new chargeable session on a later day.
    now = datetime.now(timezone.utc)
    deadline = order.get('checkout_expires_at')
    # Alipay requires at least one minute for a newly signed checkout. Never
    # extend the original deadline when a buyer reopens a signed redirect.
    too_late = deadline is not None and deadline <= now + timedelta(minutes=1)
    if order['provider_order_id'] and too_late:
        return
    if not order['provider_order_id'] and (too_late or order['created_at'] < now - timedelta(hours=23)):
        with database_connection(write=True) as db:
            stale = db.execute(
                """UPDATE billing_orders SET payment_status='expired',next_check_at=NULL
                WHERE id=%s AND provider_order_id IS NULL AND payment_status='unpaid' RETURNING *""",
                (order['id'],),
            ).fetchone()
            if stale:
                audit(db, None, 'channel_expired', order=stale)
        return
    try:
        session = gw.create_checkout(order | {'mobile': mobile})
    except gw.GatewayError as exc:
        _gateway_failure(order, exc)
        return
    with database_connection(write=True) as db:
        current = lookup(db, order['id'], lock=True)
        if archived(current):
            return
        if current['payment_status'] != 'unpaid':
            if current['payment_status'] == 'cancelled' and not current['provider_order_id']:
                db.execute(
                    """UPDATE billing_orders SET provider_order_id=%s,next_check_at=now()+interval '1 minute'
                    WHERE id=%s""",
                    (session['provider_order_id'], order['id']),
                )
            return
        if current['provider_order_id'] and current['provider_order_id'] != session['provider_order_id']:
            raise conflict()
        db.execute(
            """UPDATE billing_orders SET payment_url=%s,qr_image=%s,provider_order_id=%s,
            reason=NULL,next_check_at=now()+interval '1 minute' WHERE id=%s""",
            (
                session['payment_url'] or None,
                session['qr_code'] or None,
                session['provider_order_id'],
                order['id'],
            ),
        )


def accept_result(result, *, actor=None, expected=None) -> bool:
    if expected and expected != result.order_id:
        raise gw.GatewayError('payment_order_mismatch')
    with database_connection(write=True) as db:
        order = lookup(db, result.order_id, lock=True)
        if order['mode'] != 'automatic':
            raise gw.GatewayError('payment_order_mismatch')
        gw.validate_result(order, result)
        # A later paid receipt always wins. Old open or processing events cannot
        # restart a finished, failed or expired checkout.
        if _has_decision(order) and result.status != 'paid':
            return True
        if not order['provider_order_id']:
            db.execute(
                'UPDATE billing_orders SET provider_order_id=%s WHERE id=%s',
                (result.provider_order_id, order['id']),
            )
        if result.status == 'paid':
            return verify(db, order, result.transaction_id, actor)
        if result.status in ('pending', 'processing'):
            if result.status == 'processing' and order['payment_status'] != 'processing':
                close_unpaid_attempts(db, order, actor)
                db.execute(
                    """UPDATE billing_orders SET payment_status='processing',payment_url=NULL,
                    qr_image=NULL WHERE id=%s""",
                    (order['id'],),
                )
                audit(db, actor, 'channel_processing', order=order)
            # A delayed method may complete after the browser is closed or cancellation is requested.
            db.execute(
                """UPDATE billing_orders SET reason=NULL,next_check_at=CASE
                WHEN created_at < now()-interval '30 days' THEN NULL
                WHEN created_at < now()-interval '1 day' THEN now()+interval '6 hours'
                WHEN created_at < now()-interval '2 hours' THEN now()+interval '30 minutes'
                ELSE now()+interval '1 minute' END WHERE id=%s""",
                (order['id'],),
            )
        else:
            status = 'expired' if result.status == 'expired' else 'cancelled'
            if order['payment_status'] != status or order['reason'] != result.status or order['next_check_at']:
                db.execute(
                    """UPDATE billing_orders SET payment_status=%s,reason=%s,next_check_at=NULL,
                    payment_url=NULL,qr_image=NULL WHERE id=%s""",
                    (status, result.status, order['id']),
                )
                audit(db, actor, 'channel_' + result.status, order=order)
        return True


def refresh(order, actor=None, mobile=False):
    if order['mode'] != 'automatic':
        raise conflict('人工订单请通过支付平台核对到账记录。')
    if order['payment_status'] == 'verified':
        if order['grant_status'] == 'failed':
            with database_connection(write=True) as db:
                fulfill(db, lookup(db, order['id'], lock=True), actor)
        return
    if not order['provider_order_id']:
        if order['payment_status'] != 'unpaid':
            with database_connection(write=True) as db:
                db.execute(
                    """UPDATE billing_orders SET next_check_at=NULL
                WHERE id=%s AND provider_order_id IS NULL AND payment_status IN ('expired','cancelled')""",
                    (order['id'],),
                )
            return
        return checkout(order, mobile=mobile)
    try:
        result = gw.query_payment(order)
        accept_result(result, actor=actor, expected=order['id'])
    except gw.GatewayError as exc:
        _gateway_failure(order, exc)
        return
    if (
        actor
        and order['channel'] == 'alipay'
        and result.status == 'pending'
        and order['payment_url']
        and not order['qr_image']
    ):
        checkout(order, mobile=mobile, renew=True)


def create_order(owner, body, key, mobile):
    with database_connection(write=True) as db:
        order = new_order(db, owner, body, key)
    checkout(order, mobile=mobile)
    with database_connection() as db:
        return get_order(db, order['id'], owner)


def action_for(identifier, actor, action, body, *, admin=False, mobile=False):
    owner = None if admin else actor
    if action == 'query':
        with database_connection() as db:
            order = lookup(db, identifier, owner, for_action=True)
        refresh(order, actor, mobile)
    else:
        with database_connection(write=True) as db:
            order = lookup(db, identifier, owner, lock=True, for_action=True)
            manual_action(db, order, actor, action, body, admin=admin)
    with database_connection() as db:
        return get_order(db, identifier, owner)


def callback(channel, environment, body, signature):
    try:
        result = gw.verify_webhook(channel, environment, body, signature)
        if result:
            if (result.channel, result.environment) != (channel, environment):
                return False
            return accept_result(result)
        return True
    except (gw.GatewayError, StorageError):
        return False


def poll_due():
    """Claim short leases so concurrent API workers do not poll the same session together."""
    with database_connection() as db:
        if not db.execute('SELECT 1 FROM billing_orders WHERE next_check_at<=now() LIMIT 1').fetchone():
            return
    with database_connection(write=True) as db:
        rows = db.execute("""UPDATE billing_orders SET next_check_at=now()+interval '5 minutes'
            WHERE id IN (SELECT id FROM billing_orders WHERE next_check_at<=now()
            ORDER BY next_check_at LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING *""").fetchall()
    for row in rows:
        if row['grant_status'] == 'failed':
            with database_connection(write=True) as db:
                current = lookup(db, row['id'], lock=True)
                if current['grant_status'] == 'failed':
                    fulfill(db, current, None)
        elif row['mode'] == 'automatic':
            refresh(dict(row))
