"""Versioned, non-secret mail settings and redacted SMTP evidence."""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB


def define_mail_tables(metadata):
    versions = sa.Table(
        'mail_config_versions', metadata,
        sa.Column('revision', sa.Integer, primary_key=True, autoincrement=False),
        sa.Column('settings', JSONB, nullable=False),
        sa.Column('operation', sa.Text, nullable=False),
        sa.Column('actor_user_id', sa.Text, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('clock_timestamp()')),
        sa.CheckConstraint("revision > 0 AND operation IN ('save','rollback')", name='mail_version_valid'),
    )
    events = sa.Table(
        'mail_delivery_events', metadata,
        sa.Column('request_id', sa.Text, primary_key=True),
        sa.Column('user_id', sa.Text),
        sa.Column('email_hash', sa.Text),
        sa.Column('actor_user_id', sa.Text, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('recipient_mask', sa.Text, nullable=False),
        sa.Column('purpose', sa.Text, nullable=False),
        sa.Column('language', sa.Text, nullable=False),
        sa.Column('is_test', sa.Boolean, nullable=False),
        sa.Column('revision', sa.Integer, nullable=False),
        sa.Column('status', sa.Text, nullable=False),
        sa.Column('duration_ms', sa.Integer),
        sa.Column('error_code', sa.Text),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('clock_timestamp()')),
        sa.CheckConstraint("status IN ('pending','accepted','failed','unknown')", name='mail_delivery_status'),
        sa.CheckConstraint("language IN ('zh-CN','en')", name='mail_delivery_language'),
    )
    sa.Index('mail_delivery_recent', events.c.created_at.desc())
    sa.Index('mail_delivery_test_actor', events.c.actor_user_id, events.c.created_at.desc(),
             postgresql_where=events.c.is_test)
    sa.Index('mail_delivery_email', events.c.email_hash)
    return versions, events
