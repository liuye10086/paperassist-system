"""Preserve per-call estimates and serialize paid work by project."""
from alembic import op
import sqlalchemy as sa

from app.db.billing_usage_schema import define_billing_usage_tables
from app.db.schema import metadata


revision = '0100_billing_usage'
down_revision = '0099_project_billing'
branch_labels = depends_on = None
TABLES = ('billing_model_prices', 'billing_tasks', 'billing_usage_events', 'billing_closed_costs')
ESTIMATES = ('billing_tool_micro_usd', 'billing_tool_estimate_micro_usd', 'billing_token_estimate_micro_usd')


def upgrade():
    for name in ESTIMATES:
        op.add_column('model_calls', sa.Column(name, sa.BigInteger()))
    op.create_check_constraint('model_calls_billing_estimate', 'model_calls',
                               ' AND '.join(f'{name} >= 0' for name in ESTIMATES))
    schema = sa.MetaData()
    for name in ('users', 'tasks', 'model_calls', 'billing_projects'):
        metadata.tables[name].to_metadata(schema)
    for table in define_billing_usage_tables(schema):
        table.create(op.get_bind())


def downgrade():
    binding = op.get_bind()
    # A late receipt can update a pre-cutover call without opening a billing task.
    has_estimate = ' OR '.join(f'{name} IS NOT NULL' for name in ESTIMATES)
    if (any(binding.exec_driver_sql(f'SELECT EXISTS (SELECT 1 FROM {name})').scalar_one() for name in TABLES)
            or binding.exec_driver_sql(f'SELECT EXISTS (SELECT 1 FROM model_calls WHERE {has_estimate})').scalar_one()):
        raise RuntimeError('Billing history exists. Preserve pricing, tasks and charges before downgrading.')
    for name in reversed(TABLES):
        op.drop_table(name)
    op.drop_constraint('model_calls_billing_estimate', 'model_calls', type_='check')
    for name in ESTIMATES:
        op.drop_column('model_calls', name)
