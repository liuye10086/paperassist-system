"""Allow thesis grants to cover their frozen chapter count."""
from alembic import op

revision = '0095_thesis_chapter_writing'
down_revision = '0094_sci_revision_chat'
branch_labels = depends_on = None

TABLE = 'manuscript_writing_authorizations'
ORIGINAL = ("status IN ('active','closed','revoked') AND revision>=1 AND max_posts>=1 AND max_posts<=6 "
            "AND cap_micro_usd>=0 AND cap_micro_usd<=12000000 AND manifest_sha256 ~ '^[0-9a-f]{64}$' "
            "AND jsonb_typeof(manifest_json)='object'")


def upgrade():
    op.drop_constraint('mwl_auth_check', TABLE, type_='check')
    op.create_check_constraint('mwl_auth_check', TABLE,
                               ORIGINAL.replace('max_posts<=6', "(max_posts<=6 OR manifest_json ? 'school_chapter_posts')"))


def downgrade():
    op.drop_constraint('mwl_auth_check', TABLE, type_='check')
    op.create_check_constraint('mwl_auth_check', TABLE, ORIGINAL)
