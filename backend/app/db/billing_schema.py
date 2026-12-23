"""Project purchases. Prices are in minor currency units, credits in micro-USD."""

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Table,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB

TIME = DateTime(timezone=True)
PRODUCTS = ('basic', 'pro', 'topup')
CHANNELS = ('alipay', 'stripe')
ORDER_MODE_0099 = "mode IN ('manual','automatic') AND environment IN ('test','live')"
ORDER_MODE = f"""({ORDER_MODE_0099}) OR (
    mode='manual' AND environment='placeholder' AND qr_image IS NULL AND payment_url IS NULL
    AND provider_order_id IS NULL AND checkout_expires_at IS NULL)"""


def define_billing_tables(metadata, *, order_mode=ORDER_MODE, stripe_asset='stripe_qr_image'):
    def created():
        return Column('created_at', TIME, nullable=False, server_default=text('now()'))

    activation = Table(
        'billing_activation',
        metadata,
        Column('id', Integer, primary_key=True, autoincrement=False),
        Column('activated_at', TIME, nullable=False, server_default=text('now()')),
        CheckConstraint('id=1', name='billing_cutover'),
    )
    products = Table(
        'billing_products',
        metadata,
        Column('code', Text, primary_key=True),
        Column('usd_cents', Integer, nullable=False),
        Column('cny_fen', Integer, nullable=False),
        Column('grant_micro_usd', BigInteger, nullable=False),
        Column('qr_image', Text),
        Column(stripe_asset, Text),
        CheckConstraint(
            "code IN ('basic','pro','topup') AND usd_cents>0 AND cny_fen>0 AND grant_micro_usd>0",
            name='billing_product_values',
        ),
    )
    channels = Table(
        'billing_channels',
        metadata,
        Column('code', Text, primary_key=True),
        Column('enabled', Boolean, nullable=False),
        Column('mode', Text, nullable=False),
        Column('test', Boolean, nullable=False),
        CheckConstraint(
            "code IN ('stripe','alipay') AND mode IN ('manual','automatic')", name='billing_channel_values'
        ),
    )
    exemptions = Table(
        'billing_exemptions',
        metadata,
        Column('user_id', Text, ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        created(),
    )
    projects = Table(
        'billing_projects',
        metadata,
        Column('project_id', Text, ForeignKey('projects.id', ondelete='CASCADE'), primary_key=True),
        Column('user_id', Text),
        Column('kind', Text, nullable=False),
        Column('plan', Text),
        Column('granted_micro_usd', BigInteger, nullable=False, server_default='0'),
        Column('balance_micro_usd', BigInteger, nullable=False, server_default='0'),
        Column('frozen', Boolean, nullable=False, server_default=text('false')),
        Column('admin_frozen', Boolean, nullable=False, server_default=text('false')),
        Column('created_at', Text, nullable=False),
        CheckConstraint(
            """(kind='paid' AND plan IS NOT NULL AND plan IN ('basic','pro') AND user_id IS NOT NULL)
                        OR (kind IN ('legacy','exempt') AND plan IS NULL AND granted_micro_usd=0)""",
            name='billing_project_kind',
        ),
        CheckConstraint(
            'balance_micro_usd >= 0 AND balance_micro_usd <= granted_micro_usd', name='billing_credit_bounds'
        ),
    )
    Index('billing_owner', projects.c.user_id)
    drafts = Table(
        'billing_drafts',
        metadata,
        Column('id', Text, primary_key=True),
        Column('user_id', Text, ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        Column('request_key', Text, nullable=False),
        Column('digest', Text, nullable=False),
        Column('payload', JSONB, nullable=False),
        Column('superseded', Boolean, nullable=False, server_default=text('false')),
        created(),
        UniqueConstraint('user_id', 'request_key'),
    )
    orders = Table(
        'billing_orders',
        metadata,
        Column('id', Text, primary_key=True),
        Column('user_id', Text, nullable=False),
        Column('request_key', Text, nullable=False),
        Column('draft_id', Text),
        Column('project_id', Text),
        Column('project_name', Text, nullable=False),
        Column('project_type', Text, nullable=False),
        Column('product', Text, nullable=False),
        Column('channel', Text, nullable=False),
        Column('mode', Text, nullable=False),
        Column('environment', Text, nullable=False),
        Column('currency', Text, nullable=False),
        Column('amount_minor', Integer, nullable=False),
        Column('grant_micro_usd', BigInteger, nullable=False),
        Column('payment_status', Text, nullable=False, server_default='unpaid'),
        Column('grant_status', Text, nullable=False, server_default='waiting'),
        Column('payment_url', Text),
        Column('qr_image', Text),
        Column('provider_order_id', Text),
        Column('checkout_expires_at', TIME),
        Column('transaction_id', Text),
        Column('reason', Text),
        Column('declared_at', TIME),
        Column('verified_at', TIME),
        Column('granted_at', TIME),
        Column('next_check_at', TIME),
        created(),
        UniqueConstraint('user_id', 'request_key'),
        UniqueConstraint('channel', 'environment', 'provider_order_id'),
        CheckConstraint(
            "payment_status IN ('unpaid','pending','verified','cancelled','expired','rejected','review','processing')",
            name='billing_payment_state',
        ),
        CheckConstraint(
            """(mode='automatic' AND payment_status IN ('unpaid','processing','verified','cancelled','expired'))
            OR (mode='manual' AND payment_status<>'processing')""",
            name='billing_status_by_mode',
        ),
        CheckConstraint(
            "grant_status IN ('waiting','granted','failed','frozen')", name='billing_grant_state'
        ),
        CheckConstraint(order_mode, name='billing_order_mode'),
        CheckConstraint(
            "(channel='alipay' AND currency='CNY') OR (channel='stripe' AND currency='USD')",
            name='billing_order_currency',
        ),
        CheckConstraint("amount_minor>0 AND grant_micro_usd>0", name='billing_order_amounts'),
        CheckConstraint(
            """(product='topup' AND project_id IS NOT NULL AND draft_id IS NULL)
                         OR (product IN ('basic','pro') AND draft_id IS NOT NULL)""",
            name='billing_order_target',
        ),
        CheckConstraint(
            "(payment_status='verified')=(verified_at IS NOT NULL)", name='billing_verification_time'
        ),
        CheckConstraint(
            "payment_status<>'verified' OR transaction_id IS NOT NULL", name='billing_verified_trade'
        ),
        CheckConstraint(
            "(grant_status IN ('granted','frozen'))=(granted_at IS NOT NULL)", name='billing_grant_time'
        ),
    )
    Index('billing_order_user', orders.c.user_id, orders.c.created_at.desc())
    Index('billing_order_project', orders.c.project_id)
    Index('billing_order_draft', orders.c.draft_id)
    Index('billing_order_due', orders.c.next_check_at, postgresql_where=text('next_check_at IS NOT NULL'))
    Index(
        'billing_verified_transaction',
        orders.c.channel,
        orders.c.environment,
        orders.c.transaction_id,
        unique=True,
        postgresql_where=text("payment_status='verified'"),
    )
    ledger = Table(
        'billing_ledger',
        metadata,
        Column('id', Text, primary_key=True),
        Column('project_id', Text, nullable=False),
        Column('order_id', Text, ForeignKey('billing_orders.id'), unique=True),
        Column('request_key', Text),
        Column('delta_micro_usd', BigInteger, nullable=False),
        Column('actor_id', Text),
        Column('reason', Text),
        created(),
        UniqueConstraint('actor_id', 'request_key'),
        CheckConstraint(
            'delta_micro_usd<>0 AND ((order_id IS NOT NULL AND request_key IS NULL) OR (order_id IS NULL AND request_key IS NOT NULL AND reason IS NOT NULL))',
            name='billing_ledger_source',
        ),
    )
    Index('billing_ledger_project', ledger.c.project_id)
    audit = Table(
        'billing_audit',
        metadata,
        Column('id', Text, primary_key=True),
        Column('actor_id', Text),
        Column('action', Text, nullable=False),
        Column('order_id', Text),
        Column('project_id', Text),
        Column('user_id', Text),
        Column('reason', Text),
        Column('transaction_id', Text),
        created(),
    )
    Index('billing_order_history', audit.c.order_id)
    Index('billing_settings_history', audit.c.action, postgresql_where=audit.c.action == 'settings')
    return activation, products, channels, exemptions, projects, drafts, orders, ledger, audit
