"""Drafts, order snapshots and customer reads. Writes share the project's existing DB write fence."""

from secrets import choice
from uuid import uuid4

from psycopg.types.json import Jsonb

from app.adapters import payment_gateways as gateways
from app.core.exceptions import StorageError
from app.domain.account_deletion import DELETED_ACTOR_ID
from app.domain.research_intake.service import request_key
from .catalog import (
    LIMIT,
    audit,
    checkout_environment,
    conflict,
    is_exempt,
    missing,
    payment_channels,
    pending_count,
    unavailable,
)

ACTIVE_ORDER = """payment_status NOT IN ('cancelled','expired')
    AND (payment_status <> 'rejected' OR granted_at IS NOT NULL)"""
PUBLIC_ORDER = (
    'id',
    'project_name',
    'project_type',
    'project_id',
    'draft_id',
    'product',
    'channel',
    'mode',
    'currency',
    'amount_minor',
    'payment_status',
    'grant_status',
    'created_at',
    'verified_at',
    'transaction_id',
)
ADMIN_ORDER = ('user_id', 'username', 'environment', 'grant_micro_usd', 'granted_at', 'reason', 'declared_at')
SUMMARY_FIELDS = ','.join('o.' + key for key in PUBLIC_ORDER + ('environment', 'reason', 'provider_order_id'))
ORDER_SOURCE = '''billing_orders o LEFT JOIN users u ON u.id=o.user_id
                LEFT JOIN billing_projects b ON b.project_id=o.project_id'''


def page_rows(db, select, source, params, order_by, page, page_size):
    total = db.execute('SELECT count(*) AS n FROM ' + source, params).fetchone()['n']
    rows = db.execute(
        f'SELECT {select} FROM {source} ORDER BY {order_by} LIMIT %s OFFSET %s',
        (*params, page_size, (page - 1) * page_size),
    )
    return dict(items=[dict(r) for r in rows], total=total, page=page, page_size=page_size)


def active_order(db, draft_id):
    return db.execute(
        f"""SELECT * FROM billing_orders WHERE draft_id=%s AND {ACTIVE_ORDER}
        ORDER BY granted_at DESC NULLS LAST, created_at DESC LIMIT 1""",
        (draft_id,),
    ).fetchone()


def prepare_draft(db, owner, body, key, digest, previous):
    saved = db.execute(
        'SELECT * FROM billing_drafts WHERE user_id=%s AND request_key=%s', (owner, key)
    ).fetchone()
    if saved:
        if saved['digest'] != digest or saved['superseded']:
            raise StorageError('research_request_conflict', '相同请求键已用于不同项目。', 409)
        return saved['id']
    if previous:
        draft = read_draft(db, owner, previous)
        if draft['order_id']:
            raise conflict('请先核对或取消原订单。')
        # Preserve the original validated snapshot for a possible late channel receipt.
        db.execute('UPDATE billing_drafts SET superseded=true WHERE id=%s', (previous,))
    if is_exempt(db, owner):
        return None
    identifier = uuid4().hex
    db.execute(
        """INSERT INTO billing_drafts(id,user_id,request_key,digest,payload)
        VALUES (%s,%s,%s,%s,%s)""",
        (identifier, owner, key, digest, Jsonb(body)),
    )
    return identifier


def read_draft(db, owner, identifier):
    row = db.execute(
        """SELECT id,payload AS project,created_at FROM billing_drafts
        WHERE id=%s AND user_id=%s AND NOT superseded""",
        (identifier, owner),
    ).fetchone()
    if not row:
        raise missing()
    current = active_order(db, identifier)
    return dict(row, order_id=current['id'] if current else None)


def drafts(db, owner, page, page_size):
    return page_rows(
        db,
        "id,created_at,payload->>'name' AS project_name,payload->>'project_type' AS project_type",
        f"""billing_drafts d WHERE d.user_id=%s AND NOT superseded AND NOT EXISTS
        (SELECT FROM billing_orders WHERE draft_id=d.id AND {ACTIVE_ORDER})""",
        (owner,),
        'created_at DESC,id',
        page,
        page_size,
    )


def balances(db, owner, ids):
    rows = db.execute(
        """SELECT b.project_id,b.kind,b.plan,b.frozen,b.granted_micro_usd,b.balance_micro_usd,
        EXISTS(SELECT FROM billing_orders o WHERE o.project_id=b.project_id AND o.user_id=b.user_id
            AND o.mode='manual' AND o.payment_status='pending') AS pending
        FROM billing_projects b WHERE b.user_id=%s AND b.project_id=ANY(%s)""",
        (owner, ids),
    )
    result = []
    for row in rows:
        total, remaining = row['granted_micro_usd'], row['balance_micro_usd']
        pct = None if row['kind'] != 'paid' else (max(1, 100 * remaining // total) if remaining else 0)
        result.append(
            {k: row[k] for k in ('project_id', 'kind', 'plan', 'frozen', 'pending')}
            | {'remaining_percent': pct}
        )
    return result


def archived(row):
    return row['user_id'] == DELETED_ACTOR_ID


def lookup(db, identifier, owner=None, *, lock=False, for_action=False, summary=False):
    clause = ' AND o.user_id=%s' if owner else ''
    params = (identifier, owner) if owner else (identifier,)
    fields = SUMMARY_FIELDS if summary else 'o.*,u.email AS username'
    row = db.execute(
        f"""SELECT {fields},b.frozen AS project_frozen FROM {ORDER_SOURCE} WHERE o.id=%s{clause}"""
        + (' FOR UPDATE OF o' if lock else ''),
        params,
    ).fetchone()
    if not row:
        raise missing()
    if for_action and archived(row):
        raise conflict('账号已删除，归档订单仅供查阅。')
    return dict(row)


def verification_pending(order):
    # A channel session was issued but we cannot currently confirm that it
    # remains unpaid. Never offer a second checkout during this interval.
    return bool(
        order['mode'] == 'automatic' and order['payment_status'] == 'unpaid'
        and order['provider_order_id'] and order['reason']
    )


def order_view(row, *, admin=False, pending=0, detail=True):
    fields = PUBLIC_ORDER + ADMIN_ORDER if admin else PUBLIC_ORDER
    manual = row['mode'] == 'manual'
    checking = verification_pending(row)
    can_pay = (
        not checking
        and row['payment_status'] == 'unpaid'
        and not row.get('project_frozen')
        and (not manual or pending < LIMIT)
    )
    display = can_pay and detail and not admin
    visible = {k: row[k] for k in fields}
    if admin:
        visible['archived'] = archived(row)
    elif row['environment'] == 'placeholder':
        # The operator's internal reference is not a customer payment receipt.
        visible['transaction_id'] = None
    return visible | dict(
        number=row['id'],
        test=row['environment'] == 'test',
        placeholder=row['environment'] == 'placeholder',
        can_pay=can_pay,
        project_frozen=bool(row.get('project_frozen')),
        verification_pending=checking,
        payment_url=row['payment_url'] if display else None,
        qr_image=row['qr_image'] if display else None,
    )


def get_order(db, identifier, owner=None, *, summary=False):
    row = lookup(db, identifier, owner, summary=summary and bool(owner))
    return order_view(row, admin=not owner, pending=pending_count(db, owner) if owner else 0, detail=not summary)


def list_orders(
    db,
    owner,
    page,
    page_size,
    *,
    q=None,
    amount_minor=None,
    start=None,
    end=None,
    payment_status=None,
    channel=None,
    user_id=None,
    project_id=None,
):
    clauses, values = ['true'], []
    for column, value in (
        ('user_id', owner or user_id),
        ('amount_minor', amount_minor),
        ('project_id', project_id),
        ('payment_status', payment_status),
        ('channel', channel),
    ):
        if value is not None:
            clauses.append(f'o.{column}=%s')
            values.append(value)
    if q:
        clauses.append("""(strpos(lower(concat_ws(' ',o.id,o.user_id,u.email,o.transaction_id,o.project_name,
                        o.project_id)),lower(%s))>0 OR EXISTS (
                        SELECT 1 FROM billing_audit a WHERE a.order_id=o.id AND a.transaction_id=%s))""")
        values.extend((q, q))
    if start:
        clauses.append('o.created_at>=%s')
        values.append(start)
    if end:
        clauses.append('o.created_at<%s')
        values.append(end)
    fields = SUMMARY_FIELDS + ',b.frozen AS project_frozen'
    if not owner:
        fields += ',o.user_id,u.email AS username,o.grant_micro_usd,o.granted_at,o.declared_at'
    result = page_rows(
        db,
        fields,
        ORDER_SOURCE + ' WHERE ' + ' AND '.join(clauses),
        tuple(values),
        'o.created_at DESC,o.id',
        page,
        page_size,
    )
    count = pending_count(db, owner) if owner else 0
    result['items'] = [
        order_view(row, admin=not owner, pending=count, detail=False) for row in result['items']
    ]
    return result


def new_order(db, owner, data, key):
    request_key(key)
    replay = db.execute(
        'SELECT * FROM billing_orders WHERE user_id=%s AND request_key=%s', (owner, key)
    ).fetchone()
    if replay:
        if (
            replay['product'] != data.product
            or replay['channel'] != data.channel
            or replay['draft_id'] != data.draft_id
            or (data.project_id and data.project_id != replay['project_id'])
        ):
            raise conflict('请勿将同一请求键用于不同订单。')
        return lookup(db, replay['id'], owner)
    if data.draft_id:
        draft = read_draft(db, owner, data.draft_id)
        if draft['order_id']:
            raise conflict('该草稿已有订单，请在原订单上继续操作。')
        if is_exempt(db, owner):
            raise conflict('当前账号已获免付费资格，请返回草稿直接创建项目。')
        project = draft['project']
    else:
        project = db.execute(
            """SELECT p.name,p.project_type,b.kind,b.frozen FROM projects p
            JOIN billing_projects b ON b.project_id=p.id WHERE p.id=%s AND p.owner_id=%s""",
            (data.project_id, owner),
        ).fetchone()
        if not project:
            raise missing()
        if project['kind'] != 'paid':
            raise conflict('免付费项目无需追加额度。')
        if project['frozen']:
            raise StorageError('billing_frozen', '项目已冻结，请联系管理员核实。', 409)
    product = db.execute('SELECT * FROM billing_products WHERE code=%s', (data.product,)).fetchone()
    channels, automatic_enabled = payment_channels(db)
    channel = channels[data.channel]
    env = checkout_environment(db, channel, product, automatic_enabled=automatic_enabled)
    if not env:
        raise unavailable()
    manual = channel['mode'] == 'manual'
    if manual and pending_count(db, owner) >= LIMIT:
        raise StorageError('billing_manual_limit', '已有两笔待核销订单，请等待核销或使用自动支付。', 409)
    identifier = ''.join(choice('23456789ABCDEFGHJKLMNPQRSTUVWXYZ') for _ in range(16))
    stripe = data.channel == 'stripe'
    link = qr = None
    if manual and stripe and product['payment_link']:
        link = gateways.stripe_payment_link(product['payment_link'], identifier, env)
    if manual and not stripe:
        qr = product['qr_image']
    row = db.execute(
        """INSERT INTO billing_orders(id,user_id,request_key,draft_id,project_id,project_name,
        project_type,product,channel,mode,environment,currency,amount_minor,grant_micro_usd,
        payment_url,qr_image,next_check_at,checkout_expires_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,
        CASE WHEN %s THEN NULL ELSE now()+interval '2 minutes' END,
        CASE WHEN %s THEN date_trunc('second',now())+make_interval(mins => %s) END) RETURNING *""",
        (
            identifier,
            owner,
            key,
            data.draft_id,
            data.project_id,
            project['name'],
            project['project_type'],
            data.product,
            data.channel,
            channel['mode'],
            env,
            'USD' if stripe else 'CNY',
            product['usd_cents' if stripe else 'cny_fen'],
            product['grant_micro_usd'],
            link,
            qr,
            manual,
            not manual and not stripe,
            gateways.ALIPAY_CHECKOUT_MINUTES,
        ),
    ).fetchone()
    audit(db, owner, 'created', order=row)
    return dict(row)
