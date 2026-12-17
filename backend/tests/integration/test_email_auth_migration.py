"""Rehearse the email-auth cutover on a 0101 test schema with existing purchases."""
import secrets
import time

import pytest
from alembic import command

from app.auth import service as auth
from app.db.database import alembic_config, database_connection, migration_connection


def _seed_purchase(db):
    db.execute("""INSERT INTO projects
        (id,owner_id,name,research_topic,project_type,created_at,updated_at,default_output_language)
        VALUES ('study','buyer','Study','Analysis','research','2026-12-01','2026-12-02','en')""")
    db.execute("""INSERT INTO project_assignments(project_id,owner_id,analyst_id,revision,updated_by)
        VALUES ('study','buyer','analyst',3,'admin')""")
    # The 0099 trigger created the project's credit account. Keep a partially used grant.
    updated = db.execute("""UPDATE billing_projects SET kind='paid',plan='basic',
        granted_micro_usd=8000000,balance_micro_usd=3750000
        WHERE project_id='study' AND user_id='buyer'""")
    assert updated.rowcount == 1
    db.execute("""INSERT INTO billing_drafts(id,user_id,request_key,digest,payload)
        VALUES ('draft','buyer','create-study','digest','{"name":"Study","project_type":"research"}')""")
    db.execute("""INSERT INTO billing_orders
        (id,user_id,request_key,draft_id,project_id,project_name,project_type,product,channel,mode,
         environment,currency,amount_minor,grant_micro_usd,payment_status,grant_status,
         transaction_id,verified_at,granted_at) VALUES
        ('purchase','buyer','buy','draft','study','Study','research','basic','alipay','manual',
         'test','CNY',14900,8000000,'verified','granted','synthetic-trade',now(),now()),
        ('topup','buyer','add',NULL,'study','Study','research','topup','stripe','manual',
         'placeholder','USD',1000,5000000,'unpaid','waiting',NULL,NULL,NULL)""")
    db.execute("""INSERT INTO billing_ledger(id,project_id,order_id,delta_micro_usd,actor_id)
        VALUES ('credit','study','purchase',8000000,'admin')""")


def _assets(db):
    return {table: db.execute(f'SELECT * FROM {table} ORDER BY 1').fetchall()
            for table in ('projects', 'project_assignments', 'billing_projects', 'billing_drafts',
                          'billing_orders', 'billing_ledger')}


@pytest.mark.initial_revision('0101_placeholder_orders')
def test_email_auth_upgrade_preserves_accounts_paid_project_and_sessions(postgres_migration_config, monkeypatch):
    config = postgres_migration_config
    assert config.environment == 'test' and config.schema.startswith('pa_test_')
    passwords = {user: secrets.token_urlsafe(24) for user in ('admin', 'analyst', 'buyer')}
    now = time.time()
    live, idle = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    with database_connection(write=True) as db:
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == '0101_placeholder_orders'
        for user, password in passwords.items():
            db.execute("""INSERT INTO users(id,email,password_hash,role,active,created_at,updated_at,ui_language)
                VALUES (%s,%s,%s,%s,true,1,2,'en')""",
                (user, f'{user}@migration.test', auth.password_hash(password), 'customer' if user == 'buyer' else user))
        for token, age in ((live, 60), (idle, 900)):
            db.execute("""INSERT INTO sessions(token_hash,user_id,csrf_token,created_at,last_seen_at,expires_at)
                VALUES (%s,'buyer',%s,%s,%s,%s)""",
                (auth.digest(token), secrets.token_urlsafe(32), now - 1200, now - age, now + 3600))
        _seed_purchase(db)
        assets = _assets(db)
        users = {row['id']: dict(row) for row in db.execute('SELECT * FROM users')}
        sessions = {row['token_hash']: dict(row) for row in db.execute('SELECT * FROM sessions')}

    monkeypatch.setenv('PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS', '600')
    monkeypatch.setenv('PAPERASSIST_AUTH_IDLE_SECONDS', '86400')
    with migration_connection(config=config) as db:
        settings = alembic_config()
        settings.attributes.update(connection=db.raw_connection, database_config=config)
        command.upgrade(settings, '0102_email_auth')

    with database_connection() as db:
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == '0102_email_auth'
        assert _assets(db) == assets
        upgraded = {row['id']: dict(row) for row in db.execute('SELECT * FROM users')}
        assert upgraded == {key: {**row, 'auth_version': 1, 'email_verified_at': None} for key, row in users.items()}
        for user, password in passwords.items():
            assert auth.password_matches(upgraded[user], password)
        current = {row['token_hash']: dict(row) for row in db.execute('SELECT * FROM sessions')}
        assert current == {
            key: {**row, 'activity_at': row['last_seen_at'], 'legacy_idle_seconds': 600,
                  'auth_method': None, 'password_at': None}
            for key, row in sessions.items()
        }

    assert auth.resolve_session(live) == {
        'user': auth.public_user(users['buyer']), 'csrf_token': sessions[auth.digest(live)]['csrf_token'],
    }
    assert auth.resolve_session(idle) is None
