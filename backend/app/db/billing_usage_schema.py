"""Task admission and project debits. Model calls and provider evidence stay in their original tables."""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB


def define_billing_usage_tables(metadata):
    prices = sa.Table(
        'billing_model_prices', metadata,
        sa.Column('version', sa.Text, primary_key=True),
        sa.Column('model', sa.Text, nullable=False),
        sa.Column('price_snapshot', JSONB, nullable=False),
        sa.Column('tool_micro_usd', sa.BigInteger),
        sa.Column('actor_id', sa.Text, sa.ForeignKey('users.id'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('clock_timestamp()')),
        sa.CheckConstraint("price_snapshot->>'version'=version AND price_snapshot->>'model'=model",
                           name='billing_price_identity'),
        sa.CheckConstraint('tool_micro_usd >= 0', name='billing_price_tool_amount'),
    )
    sa.Index('billing_latest_price', prices.c.model, prices.c.created_at.desc(), prices.c.version.desc())
    tasks = sa.Table(
        'billing_tasks', metadata,
        sa.Column('task_id', sa.Text, primary_key=True),
        sa.Column('project_id', sa.Text, sa.ForeignKey('billing_projects.project_id'), nullable=False),
        sa.Column('actor_id', sa.Text, sa.ForeignKey('users.id'), nullable=False),
        sa.Column('paid', sa.Boolean, nullable=False),
        sa.Column('active', sa.Boolean, nullable=False),
        sa.Column('opening_balance_micro_usd', sa.BigInteger, nullable=False),
        sa.Column('opening_granted_micro_usd', sa.BigInteger, nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('clock_timestamp()')),
        sa.ForeignKeyConstraint(['task_id', 'project_id'], ['tasks.id', 'tasks.project_id'],
                                name='billing_task_scope'),
        sa.CheckConstraint('opening_balance_micro_usd >= 0 AND opening_granted_micro_usd >= 0',
                           name='billing_opening_balance'),
    )
    sa.Index('billing_one_paid_task', tasks.c.project_id, unique=True,
             postgresql_where=sa.text('active AND paid'))
    events = sa.Table(
        'billing_usage_events', metadata,
        sa.Column('call_id', sa.Text, sa.ForeignKey('model_calls.id'), primary_key=True),
        sa.Column('revision', sa.Integer, primary_key=True),
        sa.Column('task_id', sa.Text, sa.ForeignKey('billing_tasks.task_id'), nullable=False),
        sa.Column('cost_micro_usd', sa.BigInteger, nullable=False),
        sa.Column('charged_micro_usd', sa.BigInteger, nullable=False),
        sa.Column('delta_micro_usd', sa.BigInteger, nullable=False),
        sa.Column('cost_status', sa.Text, nullable=False),
        sa.Column('reason', sa.Text, nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('clock_timestamp()')),
        sa.CheckConstraint('revision > 0 AND charged_micro_usd >= 0 AND charged_micro_usd <= cost_micro_usd',
                           name='billing_usage_amount'),
        sa.CheckConstraint("cost_status IN ('estimated','pending','actual')", name='billing_cost_status'),
    )
    sa.Index('billing_task_debits', events.c.task_id, events.c.call_id, events.c.revision.desc())
    # Account erasure removes the calls and all user-linked rows in one transaction.
    # Only one anonymous aggregate per project and UTC day may outlive that graph.
    archive = sa.Table(
        'billing_closed_costs', metadata,
        sa.Column('project_id', sa.Text, primary_key=True),
        sa.Column('usage_day', sa.Date, primary_key=True),
        sa.Column('cost_micro_usd', sa.Numeric(38, 0), nullable=False),
        sa.Column('charged_micro_usd', sa.Numeric(38, 0), nullable=False),
        sa.Column('pending_count', sa.BigInteger, nullable=False),
        sa.Column('estimated_count', sa.BigInteger, nullable=False),
        sa.Column('actual_count', sa.BigInteger, nullable=False),
        sa.CheckConstraint('charged_micro_usd >= (0)::numeric AND charged_micro_usd <= cost_micro_usd',
                           name='billing_closed_cost_amount'),
        sa.CheckConstraint('pending_count >= 0 AND estimated_count >= 0 AND actual_count >= 0',
                           name='billing_closed_cost_counts'),
    )
    sa.Index('billing_closed_cost_day', archive.c.usage_day)
    return prices, tasks, events, archive
