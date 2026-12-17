"""Record payment separately from a recoverable, exactly-once benefit grant."""

from uuid import uuid4

from app.core.exceptions import StorageError
from app.domain.research_intake.service import request_key
from app.domain.report_collections.service import scoped_store
from .catalog import LIMIT, audit, conflict, missing, pending_count, unavailable
from .orders import archived, verification_pending


def ledger(db, actor, project_id, delta, *, order_id=None, reason=None, key=None):
    db.execute(
        """INSERT INTO billing_ledger(id,actor_id,project_id,delta_micro_usd,order_id,reason,request_key,created_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,clock_timestamp())""",
        (uuid4().hex, actor, project_id, delta, order_id, reason, key),
    )


def _deliver(db, order, actor):
    owner, pid, amount = order['user_id'], order['project_id'], order['grant_micro_usd']
    if order['product'] != 'topup':
        draft = db.execute(
            'SELECT * FROM billing_drafts WHERE user_id=%s AND id=%s', (owner, order['draft_id'])
        ).fetchone()
        if not draft:
            raise missing()
        # An old checkout can settle after cancellation and a new attempt. The first
        # grant owns the project and plan. A *distinct* verified receipt for this draft
        # credits its own snapshot once, without recreating the project or changing plan.
        sibling = db.execute(
            """SELECT project_id FROM billing_orders WHERE user_id=%s AND draft_id=%s
            AND granted_at IS NOT NULL ORDER BY granted_at LIMIT 1""",
            (owner, order['draft_id']),
        ).fetchone()
        if sibling:
            pid = sibling['project_id']
            audit(db, actor, 'additional_receipt', order=order, project_id=pid)
        else:
            store = scoped_store(owner, config=db.config)
            store.customer = True
            pid = store._insert_project(db, draft['payload'], draft['request_key'], draft['digest'])
            db.execute(
                "UPDATE billing_projects SET kind='paid',plan=%s WHERE project_id=%s", (order['product'], pid)
            )
    balance = db.execute(
        """UPDATE billing_projects SET granted_micro_usd=granted_micro_usd+%s,
        balance_micro_usd=balance_micro_usd+%s WHERE project_id=%s AND user_id=%s AND kind='paid'
        RETURNING project_id""",
        (amount, amount, pid, owner),
    ).fetchone()
    if not balance:
        raise missing()
    ledger(db, actor, pid, amount, order_id=order['id'])
    db.execute(
        """UPDATE billing_orders SET project_id=%s,grant_status='granted',granted_at=now(),
        reason=NULL,next_check_at=NULL WHERE id=%s""",
        (pid, order['id']),
    )
    audit(db, actor, 'granted', order=order, project_id=pid)


def close_unpaid_attempts(db, order, actor, *, reason='draft_paid'):
    if order['draft_id']:
        # Stop offering another payment even when the project insert needs a retry.
        # Existing channel checkouts still accept late notifications and server queries.
        for other in db.execute(
            """UPDATE billing_orders SET payment_status='cancelled',
                next_check_at=CASE WHEN provider_order_id IS NULL THEN NULL ELSE next_check_at END
                WHERE user_id=%s AND draft_id=%s AND id<>%s AND payment_status='unpaid' RETURNING *""",
            (order['user_id'], order['draft_id'], order['id']),
        ):
            audit(db, actor, 'cancel', order=other, reason=reason)


def fulfill(db, order, actor):
    # A trusted late receipt still counts exactly once. Erased projects and
    # research drafts must never be restored by a callback or a retry.
    if order['granted_at'] or archived(order):
        return
    if order['payment_status'] != 'verified' and not (
        order['mode'] == 'manual' and order['payment_status'] == 'pending'
    ):
        raise conflict()
    close_unpaid_attempts(db, order, actor)
    # A failed project insert rolls back only the entitlement, retaining the verified receipt.
    try:
        with db.raw_connection.begin_nested():
            _deliver(db, order, actor)
    except Exception as exc:
        code = exc.code if isinstance(exc, StorageError) else type(exc).__name__
        db.execute(
            """UPDATE billing_orders SET grant_status='failed',reason=%s,
            next_check_at=now()+interval '5 minutes' WHERE id=%s""",
            (code, order['id']),
        )
        audit(db, actor, 'grant_failed', order=order, reason=code)


def refresh_freeze(db, pid):
    if pid:
        db.execute(
            """UPDATE billing_projects SET frozen=admin_frozen OR EXISTS
            (SELECT FROM billing_orders o WHERE o.project_id=%s AND payment_status='rejected')
            WHERE project_id=%s""",
            (pid, pid),
        )


def verify(db, order, transaction, actor) -> bool:
    """Post one receipt. Quarantine a conflicting automatic receipt without losing its audit."""
    if order['payment_status'] == 'verified':
        if order['transaction_id'] != transaction:
            raise conflict('该订单已经关联其他到账交易。')
        fulfill(db, order, actor)
        return True
    if not transaction:
        raise StorageError('billing_reference_required', '核销前请填写渠道交易号。', 422)
    used = db.execute(
        """SELECT id FROM billing_orders WHERE channel=%s AND environment=%s
        AND transaction_id=%s AND payment_status='verified'""",
        (order['channel'], order['environment'], transaction),
    ).fetchone()
    if used:
        if order['mode'] == 'manual':
            raise StorageError(
                'billing_transaction_claimed', '该交易号已核销其他订单。请核对原单和渠道收款记录。', 409
            )
        # The gateway reports payment. Hide any further checkout while an operator
        # checks both records. A corrected, unique paid receipt can still be accepted.
        if order['reason'] != 'payment_transaction_conflict':
            close_unpaid_attempts(db, order, actor)
            db.execute(
                """UPDATE billing_orders SET payment_status='processing',reason='payment_transaction_conflict',
                payment_url=NULL,qr_image=NULL,next_check_at=NULL WHERE id=%s""",
                (order['id'],),
            )
            audit(db, actor, 'channel_error', order=order, reason='payment_transaction_conflict',
                  transaction_id=transaction)
        return False
    db.execute(
        """UPDATE billing_orders SET transaction_id=%s,payment_status='verified',
        verified_at=now(),reason=NULL,next_check_at=NULL,payment_url=NULL,qr_image=NULL,
        grant_status=CASE WHEN granted_at IS NOT NULL THEN 'granted' ELSE grant_status END WHERE id=%s""",
        (transaction, order['id']),
    )
    audit(db, actor, 'verified', order=order, transaction_id=transaction)
    if order['payment_status'] == 'rejected':
        refresh_freeze(db, order['project_id'])
    fulfill(db, order | {'payment_status': 'verified'}, actor)
    return True


def _reference(db, order, transaction, actor):
    if not transaction or order['payment_status'] == 'verified':
        raise conflict('只能补记尚未核实的渠道交易号。')
    db.execute('UPDATE billing_orders SET transaction_id=%s WHERE id=%s', (transaction, order['id']))
    audit(db, actor, 'reference', order=order, transaction_id=transaction)


def _declare(db, order, actor, transaction):
    status = order['payment_status']
    if order['environment'] == 'placeholder' and status in ('expired', 'cancelled'):
        raise unavailable()
    if status not in ('unpaid', 'cancelled'):
        if status == 'pending' and order['grant_status'] == 'failed':
            fulfill(db, order, actor)
        return
    allowed = ('live', 'placeholder') if db.config.environment == 'production' else ('test',)
    if order['environment'] not in allowed:
        raise unavailable()
    if order['environment'] == 'live' and not (
        order['qr_image'] if order['channel'] == 'alipay' else order['payment_url']
    ):
        raise unavailable()
    if transaction:
        _reference(db, order, transaction, actor)
    # Concurrent windows may already have shown instructions. Preserve actual-payment claims for staff.
    review = status == 'cancelled' or order.get('project_frozen') or pending_count(db, actor) >= LIMIT
    state = 'review' if review else 'pending'
    db.execute(
        """UPDATE billing_orders SET payment_status=%s,declared_at=now() WHERE id=%s""", (state, order['id'])
    )
    audit(db, actor, 'review' if review else 'declare', order=order)
    if review:
        # A customer may return to an old window after opening a replacement.
        # Do not continue to invite payment while this receipt is investigated.
        close_unpaid_attempts(db, order, actor, reason='draft_review')
    else:
        fulfill(db, order | {'payment_status': 'pending'}, actor)


def manual_action(db, order, actor, action, body, *, admin):
    status, pid = order['payment_status'], order['project_id']
    if action == 'retry':
        return fulfill(db, order, actor)
    if action == 'cancel' and status in ('unpaid', 'cancelled'):
        if verification_pending(order):
            raise conflict('渠道暂时无法确认付款结果，请先查询原订单。')
        db.execute(
            """UPDATE billing_orders SET payment_status='cancelled',
            next_check_at=CASE WHEN provider_order_id IS NULL THEN NULL ELSE next_check_at END
            WHERE id=%s""",
            (order['id'],),
        )
        return audit(db, actor, action, order=order)
    if order['mode'] != 'manual':
        raise conflict('自动支付订单须由支付渠道核实。')
    if order['environment'] == 'placeholder':
        # There can be no external receipt for an unclaimed placeholder.
        if not admin and (action == 'reference' or body.transaction_id):
            raise conflict('占位订单无需提交渠道交易号。')
        if action in ('reference', 'verify') and status in ('unpaid', 'cancelled', 'expired'):
            raise conflict('该占位订单未申报，无法核销。')
    if admin:
        if action == 'verify' and status == 'verified' and body.transaction_id == order['transaction_id']:
            return verify(db, order, body.transaction_id, actor)
        if (body.expected_payment_status, body.expected_transaction_id) != (status, order['transaction_id']):
            raise conflict('订单状态或交易号已有变更，请重新核对。')
    if action == 'declare' and not admin:
        return _declare(db, order, actor, body.transaction_id)
    if action == 'reference':
        if status not in ('pending', 'review', 'unpaid', 'rejected', 'cancelled'):
            raise conflict()
        return _reference(db, order, body.transaction_id, actor)
    if not admin:
        raise conflict()
    if action == 'verify':
        return verify(db, order, body.transaction_id or order['transaction_id'], actor)
    if action == 'unmatched' and status in ('pending', 'review'):
        return audit(db, actor, action, order=order, reason=body.reason)
    if action not in ('reject', 'restore') or not body.reason:
        raise StorageError('billing_reason_required', '请填写操作原因。', 422)
    if action == 'reject' and status in ('pending', 'review', 'rejected'):
        new_status = 'rejected'
    elif action == 'restore' and status == 'rejected':
        # Already-open orders must not gain a second entitlement after a mistaken rejection.
        if order['granted_at'] and pending_count(db, order['user_id']) >= LIMIT:
            raise StorageError(
                'billing_restore_limit',
                '已有两笔已开通待核销订单。请先核销一笔，或凭此单到账交易号直接核销解冻。',
                409,
            )
        new_status = 'pending' if order['granted_at'] else 'review'
    else:
        raise conflict()
    grant_status = ('frozen' if new_status == 'rejected' else 'granted') if order['granted_at'] else 'waiting'
    db.execute(
        """UPDATE billing_orders SET payment_status=%s,grant_status=%s,reason=%s,next_check_at=NULL
        WHERE id=%s""",
        (new_status, grant_status, body.reason, order['id']),
    )
    if new_status == 'review':
        close_unpaid_attempts(db, order, actor, reason='draft_review')
    refresh_freeze(db, pid)
    audit(db, actor, action, order=order, reason=body.reason)


def change_project(db, pid, actor, action, reason, delta, key, *, expected_frozen=None):
    row = db.execute('SELECT * FROM billing_projects WHERE project_id=%s FOR UPDATE', (pid,)).fetchone()
    if not row:
        raise missing()
    if action == 'adjust':
        request_key(key)
        replay = db.execute(
            """SELECT project_id,delta_micro_usd,reason FROM billing_ledger
             WHERE actor_id=%s AND request_key=%s""",
            (actor, key),
        ).fetchone()
        if replay:
            if dict(replay) != dict(project_id=pid, delta_micro_usd=delta, reason=reason):
                raise conflict('同一调整请求的项目、金额或原因已变更。')
            return
        if not delta or row['kind'] != 'paid' or row['balance_micro_usd'] + delta < 0:
            raise conflict('请核对项目类型和调整金额，可用额度不能为负。')
        db.execute(
            """UPDATE billing_projects SET granted_micro_usd=granted_micro_usd+%s,
            balance_micro_usd=balance_micro_usd+%s WHERE project_id=%s""",
            (delta, delta, pid),
        )
        ledger(db, actor, pid, delta, reason=reason, key=key)
    else:
        if expected_frozen is not None and expected_frozen != row['frozen']:
            raise StorageError('billing_state_changed', '项目状态已变更，请刷新后重新核对。', 409)
        if (
            action == 'unfreeze'
            and db.execute(
                """SELECT FROM billing_orders WHERE project_id=%s
                AND payment_status='rejected'""",
                (pid,),
            ).fetchone()
        ):
            raise conflict('请先纠正该项目的未付款判定。')
        db.execute(
            'UPDATE billing_projects SET admin_frozen=%s WHERE project_id=%s', (action == 'freeze', pid)
        )
        refresh_freeze(db, pid)
    audit(db, actor, action, project_id=pid, user_id=row['user_id'], reason=reason)
