"""Separate manual placeholder orders from live income and gateway tests."""

from alembic import op

revision = '0101_placeholder_orders'
down_revision = '0100_billing_usage'
branch_labels = depends_on = None

ORIGINAL = "mode IN ('manual','automatic') AND environment IN ('test','live')"


def upgrade():
    op.drop_constraint('billing_order_mode', 'billing_orders', type_='check')
    op.create_check_constraint(
        'billing_order_mode',
        'billing_orders',
        f"""({ORIGINAL}) OR (
            mode='manual' AND environment='placeholder' AND qr_image IS NULL AND payment_url IS NULL
            AND provider_order_id IS NULL AND checkout_expires_at IS NULL)""",
    )


def downgrade():
    if op.get_bind().exec_driver_sql(
        "SELECT EXISTS(SELECT FROM billing_orders WHERE environment='placeholder')"
    ).scalar_one():
        raise RuntimeError('Placeholder orders exist. Preserve the database and use a compatible application.')
    op.drop_constraint('billing_order_mode', 'billing_orders', type_='check')
    op.create_check_constraint('billing_order_mode', 'billing_orders', ORIGINAL)
