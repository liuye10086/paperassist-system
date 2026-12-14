"""Link new customer releases to the responsible assignment and reviewed contents."""
from alembic import op
import sqlalchemy as sa

revision = '0097_delivery_release_audit'
down_revision = '0096_statistics_report_context'
branch_labels = depends_on = None
TABLE = 'customer_delivery_publications'


def upgrade():
    # Earlier releases do not record the actor. Do not attribute them to today's assignee.
    op.add_column(TABLE, sa.Column('assignment_revision', sa.BigInteger()))
    op.add_column(TABLE, sa.Column('preview_sha256', sa.Text()))
    op.create_foreign_key('publication_assignment_fk', TABLE, 'project_assignment_events',
                          ['project_id', 'assignment_revision'], ['project_id', 'revision'])
    op.create_check_constraint('publication_preview_hash', TABLE,
                               "preview_sha256 IS NULL OR (assignment_revision IS NOT NULL AND preview_sha256 ~ '^[0-9a-f]{64}$')")


def downgrade():
    if op.get_bind().exec_driver_sql(
        'SELECT EXISTS (SELECT 1 FROM customer_delivery_publications WHERE assignment_revision IS NOT NULL)'
    ).scalar_one():
        raise RuntimeError('Customer release audit history exists. Downgrade would discard attribution.')
    op.drop_constraint('publication_preview_hash', TABLE, type_='check')
    op.drop_constraint('publication_assignment_fk', TABLE, type_='foreignkey')
    op.drop_column(TABLE, 'preview_sha256')
    op.drop_column(TABLE, 'assignment_revision')
