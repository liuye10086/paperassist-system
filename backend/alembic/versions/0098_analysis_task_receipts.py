"""Retain alternate request keys for shared statistics and recommendation tasks."""
from alembic import op

revision = '0098_analysis_task_receipts'
down_revision = '0097_delivery_release_audit'
branch_labels = depends_on = None
TABLE = 'analysis_request_receipts'
ORIGINAL = "'bio_analysis_run','bio_insight_run','research_report'"
TASKS = "'statistics_compute','analysis_recommendation'"


def upgrade():
    op.drop_constraint('analysis_receipt_kind', TABLE, type_='check')
    op.create_check_constraint('analysis_receipt_kind', TABLE, f'kind IN ({ORIGINAL},{TASKS})')


def downgrade():
    if op.get_bind().exec_driver_sql(
        f'SELECT EXISTS (SELECT 1 FROM analysis_request_receipts WHERE kind IN ({TASKS}))'
    ).scalar_one():
        raise RuntimeError('Shared task receipts exist. Preserve them before downgrading.')
    op.drop_constraint('analysis_receipt_kind', TABLE, type_='check')
    op.create_check_constraint('analysis_receipt_kind', TABLE, f'kind IN ({ORIGINAL})')
