from concurrent.futures import ThreadPoolExecutor
import json

from alembic import command
from fastapi.testclient import TestClient

from app.auth.service import bootstrap_admin, create_user, password_hash
from app.db.database import alembic_config, database_connection, migration_connection
from app.main import app
from tests.auth.test_account_roles import HEADERS, PASSWORD, login, write_headers


REGISTER = '/api/v1/auth/register'
USERS = '/api/v1/admin/users'
REGISTRATIONS = '/api/v1/admin/registrations'


def test_legacy_applications_remain_visible_to_admin_only_and_cannot_be_approved():
    administrator = bootstrap_admin('admin@registration.test', PASSWORD)
    for role in ('customer','analyst'):
        create_user(f'{role}@registration.test', PASSWORD, role)
    with database_connection(write=True) as db:
        for status in ('pending','rejected'):
            db.execute("""INSERT INTO users (id,email,password_hash,role,active,review_status,created_at,updated_at)
                          VALUES (%s,%s,%s,NULL,false,%s,1,1)""",
                       (status, f'{status}@registration.test', password_hash(PASSWORD), status))
            db.execute("INSERT INTO account_registrations VALUES (%s,'Name','Lab','note')", (status,))
    with TestClient(app) as admin, TestClient(app) as other:
        headers = write_headers(login(admin, administrator['email']))
        for role in ('customer','analyst'):
            assert login(other, f'{role}@registration.test').status_code == 200
            assert other.get(REGISTRATIONS).status_code == 403
        assert admin.get(REGISTRATIONS, params={'review_status':'all','page_size':1}).json()['total'] == 2
        assert admin.get(REGISTRATIONS, params={'q':'%'}).json()['items'] == []
        result = admin.get(USERS, params={'review_status':'pending'}).json()['items'][0]
        assert result['allowed_actions'] == ['view_registration']
        detail = admin.get(USERS+'/pending/registration').json()
        assert detail['note'] == 'note' and 'password_hash' not in detail
        body = {'decision': 'approve', 'role': 'admin', 'expected_revision': 1}
        def attempt(_):
            return admin.post(USERS+'/pending/registration/review', headers=headers, json=body).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            assert list(pool.map(attempt, range(2))) == [410, 410]
        assert admin.get(REGISTRATIONS).json()['total'] == 1
        assert login(other, 'pending@registration.test').json()['detail']['code'] == 'account_pending_review'
        assert login(other, 'rejected@registration.test').json()['detail']['code'] == 'account_review_rejected'


def test_legacy_registration_no_longer_stores_credentials():
    bootstrap_admin('admin@registration.test', PASSWORD)
    with TestClient(app) as client:
        body = {'email': 'new@registration.test', 'password': PASSWORD, 'display_name': 'Name'}
        assert client.post(REGISTER, json=body).status_code == 403
        assert client.post(REGISTER, headers={**HEADERS, 'Origin': 'https://untrusted.test'}, json=body).status_code == 403
        large = b' ' * (32 * 1024) + json.dumps(body).encode()
        result = client.post(REGISTER, headers={**HEADERS, 'Content-Type': 'application/json'}, content=iter([large]))
        assert result.status_code == 413
        response = client.post(REGISTER, headers=HEADERS, json=body)
        assert response.status_code == 410 and PASSWORD not in response.text
        with database_connection() as db:
            assert not db.execute('SELECT id FROM users WHERE email=%s', (body['email'],)).fetchone()


def test_registration_migration_retains_existing_account_and_audit(postgres_migration_config):
    settings = alembic_config()
    with migration_connection(write=True) as db:
        settings.attributes.update(connection=db.raw_connection, database_config=postgres_migration_config)
        command.downgrade(settings, '0075_account_roles')
        db.execute("""INSERT INTO users(id,email,password_hash,role,active,created_at,updated_at)
            VALUES ('legacy','legacy@registration.test',%s,'analyst',true,1,2)""", (password_hash(PASSWORD),))
        db.execute("""INSERT INTO admin_audit_events(id,source,target_user_id,after_role,after_active,reason,effective_at)
            VALUES ('audit','cli','legacy','analyst',true,'Existing account',1)""")
        user = dict(db.execute("SELECT * FROM users WHERE id='legacy'").fetchone())
        audit = dict(db.execute("SELECT * FROM admin_audit_events WHERE id='audit'").fetchone())
        command.upgrade(settings, 'head')
        assert dict(db.execute("SELECT * FROM users WHERE id='legacy'").fetchone()) == {**user, "auth_version": 1, "email_verified_at": None}
        assert dict(db.execute("SELECT * FROM admin_audit_events WHERE id='audit'").fetchone()) == {
            **audit, 'before_review_status': None, 'after_review_status': None,
        }
