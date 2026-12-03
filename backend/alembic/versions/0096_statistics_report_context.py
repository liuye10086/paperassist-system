"""Keep each commissioned Word alongside earlier reports on the same result."""
from alembic import op
import sqlalchemy as sa

revision = '0096_statistics_report_context'
down_revision = '0095_thesis_chapter_writing'
branch_labels = depends_on = None


def upgrade():
    op.add_column('reports', sa.Column('report_context_id', sa.Text(), nullable=False, server_default=sa.text("''")))
    op.drop_constraint('reports_input_key', 'reports', type_='unique')
    op.create_unique_constraint('reports_input_key', 'reports', ['explanation_id', 'renderer_version', 'report_context_id'])


def downgrade():
    op.drop_constraint('reports_input_key', 'reports', type_='unique')
    op.create_unique_constraint('reports_input_key', 'reports', ['explanation_id', 'renderer_version'])
    op.drop_column('reports', 'report_context_id')
