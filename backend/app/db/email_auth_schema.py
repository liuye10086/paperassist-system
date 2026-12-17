"""Personal profiles, security events and email verification tables."""
import sqlalchemy as sa

from .mail_schema import define_mail_tables
from .otp_schema import define_otp_tables


def define_email_auth(metadata):
    before = set(metadata.tables)
    sa.Table(
        'account_profiles', metadata,
        sa.Column('user_id', sa.Text, sa.ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('nickname', sa.Text, nullable=False),
        sa.Column('full_name', sa.Text, nullable=False, server_default=''),
        sa.Column('organization', sa.Text, nullable=False, server_default=''),
        sa.CheckConstraint("length(btrim(nickname)) BETWEEN 1 AND 80 AND length(full_name)<=80 "
                           "AND length(organization)<=160", name='account_profile_lengths'),
    )
    sa.Table(
        'auth_security_events', metadata,
        sa.Column('id', sa.Text, primary_key=True),
        sa.Column('user_id', sa.Text, sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('actor_id', sa.Text, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('operator', sa.Text),
        sa.Column('kind', sa.Text, nullable=False),
        sa.Column('request_id', sa.Text),
        sa.Column('reason', sa.Text),
        sa.Column('created_at', sa.Double, nullable=False),
        sa.Index('security_event_user_time', 'user_id', 'created_at'),
    )
    define_otp_tables(metadata)
    define_mail_tables(metadata)
    return tuple(table for name, table in metadata.tables.items() if name not in before)
