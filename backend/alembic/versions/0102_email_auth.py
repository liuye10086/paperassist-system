"""Support verified email identities while retaining existing users and sessions."""
from pathlib import Path

from alembic import op
import sqlalchemy as sa

from app.core.config import local_config
from app.db.database import get_database_config
from app.db.schema import email_auth_tables

revision = '0102_email_auth'
down_revision = '0101_placeholder_orders'
branch_labels = depends_on = None


def _install_erasure(db, *, include_email):
    # Keep the 0081 permission checks, dynamic FK traversal and both retry paths.
    schema = db.dialect.identifier_preparer.quote_identifier(get_database_config().schema)
    sql = Path(__file__).with_name('0081_account_deletion_sessions.sql').read_text(encoding='utf-8')
    if include_email:
        anchor = 'DELETE FROM auth_login_attempts WHERE email = target.email;'
        if sql.count(anchor) != 2:
            raise RuntimeError('Unexpected account deletion function')
        sql = sql.replace(anchor, anchor + """
        DELETE FROM mail_delivery_events WHERE user_id = target_id OR actor_user_id = target_id
            OR request_id IN (SELECT request_id FROM auth_otp_requests WHERE user_id=target_id OR actor=target_id);
        DELETE FROM auth_otp_requests WHERE user_id = target_id OR actor = target_id;
        DELETE FROM account_profiles WHERE user_id = target_id;
        DELETE FROM auth_security_events WHERE user_id = target_id;""")
    # CREATE OR REPLACE preserves the existing owner and function grants.
    db.exec_driver_sql(sql.replace('__APP_SCHEMA__', schema), execution_options={'no_parameters': True})


def upgrade():
    db = op.get_bind()
    op.alter_column('users', 'password_hash', nullable=True)
    op.add_column('users', sa.Column('email_verified_at', sa.Double))
    op.add_column('users', sa.Column('auth_version', sa.BigInteger, nullable=False, server_default='1'))
    op.add_column('sessions', sa.Column('activity_at', sa.Double))
    op.add_column('sessions', sa.Column('password_at', sa.Double))
    op.add_column('sessions', sa.Column('auth_method', sa.Text))
    op.add_column('sessions', sa.Column('legacy_idle_seconds', sa.Integer))
    # Preserve the pre-cutover idle policy even if the deployment switches to 24 hours.
    values = local_config()
    default = 28800 if values.get('PAPERASSIST_ENV', 'development') == 'development' else 1800
    previous = min(default, int(values.get('PAPERASSIST_AUTH_IDLE_SECONDS', default)))
    legacy_idle = int(values.get('PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS', previous))
    if legacy_idle <= 0:
        raise ValueError('Invalid pre-cutover session lifetime')
    db.exec_driver_sql('UPDATE sessions SET legacy_idle_seconds=%s, activity_at=last_seen_at', (legacy_idle,))
    for table in email_auth_tables:
        table.create(db)
    _install_erasure(db, include_email=True)
    schema = db.dialect.identifier_preparer.quote_identifier(get_database_config().schema)
    db.exec_driver_sql(f"""CREATE FUNCTION close_user_email_proofs() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, {schema}, pg_temp AS $$
        BEGIN
            UPDATE auth_otp_requests SET state='closed',code_hash=NULL
            WHERE state<>'closed' AND (user_id=NEW.id OR actor=NEW.id);
            RETURN NEW;
        END $$""")
    db.exec_driver_sql("""CREATE TRIGGER revoke_email_proofs AFTER UPDATE OF auth_version ON users
        FOR EACH ROW WHEN (OLD.auth_version IS DISTINCT FROM NEW.auth_version)
        EXECUTE FUNCTION close_user_email_proofs()""")
    db.exec_driver_sql("""INSERT INTO account_profiles(user_id,nickname,full_name,organization)
        SELECT u.id, left(split_part(u.email,'@',1),80), r.display_name,r.organization
        FROM users u JOIN account_registrations r ON r.user_id=u.id
        WHERE u.review_status='approved'""")


def downgrade():
    db = op.get_bind()
    if db.exec_driver_sql("""SELECT EXISTS(SELECT FROM users WHERE password_hash IS NULL OR email_verified_at IS NOT NULL)
            OR EXISTS(SELECT FROM auth_security_events) OR EXISTS(SELECT FROM mail_config_versions)
            OR EXISTS(SELECT FROM sessions WHERE auth_method='email')
            OR EXISTS(SELECT FROM auth_otp_requests) OR EXISTS(SELECT FROM mail_delivery_events)
            OR EXISTS(SELECT FROM account_profiles p LEFT JOIN account_registrations a ON p.user_id=a.user_id
                      JOIN users u ON u.id=p.user_id WHERE a.user_id IS NULL OR p.full_name<>a.display_name
                      OR p.organization<>a.organization OR p.nickname<>left(split_part(u.email,'@',1),80))""").scalar_one():
        raise RuntimeError('Email authentication data exists. Run a compatible application instead.')
    db.exec_driver_sql('DROP TRIGGER revoke_email_proofs ON users')
    db.exec_driver_sql('DROP FUNCTION close_user_email_proofs()')
    _install_erasure(db, include_email=False)
    for table in reversed(email_auth_tables):
        table.drop(db)
    for name in ('activity_at','password_at','auth_method','legacy_idle_seconds'):
        op.drop_column('sessions', name)
    op.drop_column('users', 'auth_version')
    op.drop_column('users', 'email_verified_at')
    op.alter_column('users', 'password_hash', nullable=False)
