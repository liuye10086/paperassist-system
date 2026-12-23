"""HTTP tests against the isolated PostgreSQL schema. No external delivery."""
from concurrent.futures import ThreadPoolExecutor
import time

import pytest
from fastapi.testclient import TestClient

from app.auth.service import bootstrap_admin, create_user, set_user_active, password_hash
from app.db.database import database_connection
from app.main import app
from tests.auth.test_account_roles import HEADERS, PASSWORD, login, write_headers

AUTH = '/api/v1/auth/'
ADMIN = 'owner@example.test'
EMAIL = 'member@example.test'
NEW = 'new@example.test'


def test_registration_requires_verified_address():
    with TestClient(app) as client:
        response = client.post(AUTH+'register', headers=HEADERS, json={})
        assert response.status_code == 410
        assert client.post(AUTH+'email-code/request', json={}).status_code == 403
        assert client.post(AUTH+'email-code/request', headers=HEADERS,
                           json={'email': EMAIL, 'purpose': 'bind'}).status_code == 422


@pytest.fixture
def inbox(monkeypatch, tmp_path):
    from app.auth import mail_service
    captured = {}
    key = tmp_path / 'otp.key'
    key.write_bytes(b'local-test-key-only-do-not-deploy-0123456789')
    monkeypatch.setenv('PAPERASSIST_OTP_SECRET_FILE', str(key))
    monkeypatch.setenv('PAPERASSIST_EMAIL_AUTH_ENABLED', '1')
    monkeypatch.setenv('PAPERASSIST_EMAIL_SIGNUP_ENABLED', '1')
    monkeypatch.setattr(mail_service, 'available', lambda: True)

    transmit = mail_service.send_code
    monkeypatch.setattr(mail_service, '_transmit', lambda *_: ('accepted', None))

    def capture(**kwargs):
        captured[kwargs['request_id']] = kwargs
        return transmit(**kwargs)

    monkeypatch.setattr(mail_service, 'send_code', capture)
    bootstrap_admin(ADMIN, PASSWORD)
    return captured


def request_code(client, inbox, email=EMAIL, purpose='login', **extra):
    private = purpose not in ('login', 'reset')
    url = AUTH + ('email-code/private' if private else 'email-code/request')
    response = client.post(url, json=dict(email=email, purpose=purpose, language='en', **extra))
    assert response.status_code == 202, response.text
    identifier = response.json()['request_id']
    sent = inbox[identifier]
    assert sent['email'] == email.lower() and sent['purpose'] == purpose
    assert 'code' not in response.json()
    return dict(request_id=identifier, code=sent['code'])


def sign_in(client, inbox, email=EMAIL):
    proof = request_code(client, inbox, email)
    response = client.post(AUTH+'email-code/login', json=dict(email=email, **proof))
    assert response.status_code == 200, response.text
    client.headers.update(write_headers(response))
    return response.json()['user']


@pytest.mark.parametrize(('options', 'expected'), [({}, 'en'), ({'language': 'zh-CN'}, 'zh-CN')])
def test_signup_uses_default_or_selected_language_for_mail_and_workspace(inbox, options, expected):
    with TestClient(app, headers=HEADERS) as client:
        requested = client.post(AUTH+'email-code/request', json=dict(email=EMAIL, purpose='login', **options))
        assert requested.status_code == 202
        request_id = requested.json()['request_id']
        sent = inbox[request_id]
        assert sent['language'] == expected
        proof = dict(email=EMAIL, request_id=request_id, code=sent['code'], **options)
        response = client.post(AUTH+'email-code/login', json=proof)
        assert response.status_code == 200
        assert response.json()['user']['ui_language'] == expected
        assert client.get(AUTH+'me').json()['user']['ui_language'] == expected


def test_new_customer_and_profile(inbox):
    with TestClient(app, headers=HEADERS) as client:
        proof = request_code(client, inbox, EMAIL.upper())
        with database_connection() as db:
            assert not db.execute('SELECT id FROM users WHERE email=%s', (EMAIL,)).fetchone()
        wrong = client.post(AUTH+'password/reset-by-email', json=dict(email=EMAIL, new_password=PASSWORD, **proof))
        assert wrong.status_code == 400
        body = dict(email=EMAIL, **proof)
        response = client.post(AUTH+'email-code/login', json=body)
        assert response.status_code == 200, response.text
        assert response.json()['user']['role'] == 'customer'
        assert response.json()['user']['ui_language'] == 'en'
        client.headers.update(write_headers(response))
        assert client.post(AUTH+'email-code/login', json=body).status_code == 400
        profile = client.get(AUTH+'profile').json()
        assert profile['nickname'] == 'member' and not profile['has_password'] and profile['email_verified']
        fields = dict(nickname='J', full_name='Jane', organization='Lab')
        assert client.patch(AUTH+'profile', json={**fields, 'role': 'admin'}).status_code == 422
        assert client.patch(AUTH+'profile', json=fields).json() == {**profile, **fields}
        assert login(client, EMAIL).status_code == 401
        assert client.post(AUTH+'activity', json={}).status_code == 204


@pytest.mark.parametrize('role', ['admin', 'analyst'])
def test_staff_password_then_bind_only(inbox, role, monkeypatch):
    from app.auth import otp
    create_user(EMAIL, PASSWORD, role)
    with TestClient(app, headers=HEADERS) as client:
        response = client.post(AUTH+'email-code/request', json=dict(email=EMAIL, purpose='reset'))
        assert response.status_code == 202 and not inbox
        later = otp.now() + 61
        monkeypatch.setattr(otp, 'now', lambda: later)
        client.headers.update(write_headers(login(client, EMAIL)))
        assert client.get(AUTH+'profile').json()['requires_binding']
        proof = request_code(client, inbox, EMAIL, 'bind', current_password=PASSWORD)
        assert client.post(AUTH+'email/verify', json=proof).status_code == 204
        assert not client.get(AUTH+'profile').json()['requires_binding']
        later += 61
        assert sign_in(client, inbox)['role'] == role


def test_pending_activation_invalidates_old_password(inbox):
    with database_connection(write=True) as db:
        db.execute("""INSERT INTO users (id,email,password_hash,role,active,review_status,ui_language,created_at,updated_at)
                      VALUES ('applicant',%s,%s,NULL,false,'pending','zh-CN',1,1)""", (EMAIL, password_hash(PASSWORD)))
        db.execute("INSERT INTO account_registrations VALUES ('applicant','Name','Lab','historical')")
    with TestClient(app, headers=HEADERS) as client:
        user = sign_in(client, inbox)
        assert user['id'] == 'applicant' and user['role'] == 'customer'
        assert user['ui_language'] == 'zh-CN'
        assert login(client, EMAIL).status_code == 401
        assert not client.get(AUTH+'profile').json()['has_password']
        with database_connection() as db:
            assert db.execute('SELECT note FROM account_registrations').fetchone()['note'] == 'historical'


def test_password_reset_and_session_revocation(inbox):
    account = create_user(EMAIL, PASSWORD, 'customer')
    with TestClient(app, headers=HEADERS) as client:
        assert login(client, EMAIL).status_code == 200
        proof = request_code(client, inbox, purpose='reset')
        new = 'new-isolated-password'
        result = client.post(AUTH+'password/reset-by-email', json=dict(email=EMAIL, new_password=new, **proof))
        assert result.status_code == 204
        assert client.get(AUTH+'me').status_code == 401
        assert login(client, EMAIL).status_code == 401
        assert login(client, EMAIL, new).json()['user']['id'] == account['id']


def test_two_addresses_one_account(inbox):
    account = create_user(EMAIL, PASSWORD, 'customer')
    with TestClient(app, headers=HEADERS) as client, TestClient(app, headers=HEADERS) as other:
        client.headers.update(write_headers(login(client, EMAIL)))
        other.headers.update(write_headers(login(other, EMAIL)))
        proof = request_code(client, inbox, purpose='change_old', new_email=NEW)
        assert other.post(AUTH+'email/change/request', json=dict(new_email=NEW, **proof)).status_code == 400
        unbound = client.post(AUTH+'email/change/request', json=dict(new_email='other@example.test', **proof))
        assert unbound.status_code == 400
        result = client.post(AUTH+'email/change/request', json=dict(new_email=NEW, **proof))
        assert result.status_code == 202, result.text
        identifier = result.json()['request_id']
        assert inbox[identifier]['email'] == NEW
        data = dict(new_email=NEW, request_id=identifier, code=inbox[identifier]['code'])
        assert client.post(AUTH+'email/change/request', json=dict(new_email=NEW, **proof)).status_code == 400
        assert other.post(AUTH+'email/change/confirm', json=data).status_code == 400
        assert client.post(AUTH+'email/change/confirm', json=data).status_code == 204
        assert other.get(AUTH+'me').status_code == 401
        assert client.get(AUTH+'me').status_code == 401
        assert login(client, NEW).json()['user']['id'] == account['id']
        assert login(client, EMAIL).status_code == 401


def test_password_change_from_email_invalidates_other_sessions(inbox):
    account = create_user(EMAIL, PASSWORD, 'customer')
    with TestClient(app, headers=HEADERS) as first, TestClient(app, headers=HEADERS) as second:
        for session in (first, second):
            session.headers.update(write_headers(login(session, EMAIL)))
        proof = request_code(first, inbox, purpose='change_password')
        update = dict(new_password='test-changed-password', **proof)
        assert second.post(AUTH+'password/by-email', json=update).status_code == 400
        assert first.post(AUTH+'password/by-email', json=update).status_code == 204
        assert first.get(AUTH+'me').status_code == second.get(AUTH+'me').status_code == 401
        assert login(first, EMAIL).status_code == 401
        assert login(second, EMAIL, update['new_password']).json()['user']['id'] == account['id']


def test_disable_and_enable_cancels_inflight(inbox):
    create_user(EMAIL, PASSWORD, 'customer')
    with TestClient(app, headers=HEADERS) as client:
        proof = request_code(client, inbox)
        set_user_active(EMAIL, False)
        set_user_active(EMAIL, True)
        assert client.post(AUTH+'email-code/login', json=dict(email=EMAIL, **proof)).status_code == 400


def test_single_consumer(inbox):
    def submit(payload):
        with TestClient(app, headers=HEADERS) as client:
            return client.post(AUTH+'email-code/login', json=payload).status_code

    with TestClient(app, headers=HEADERS) as client:
        payload = dict(email=EMAIL, **request_code(client, inbox))
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(submit, [payload, payload])) == [200, 400]


def test_background_polls_do_not_prolong_idle_session():
    create_user(EMAIL, PASSWORD, 'customer')
    with TestClient(app, headers=HEADERS) as client:
        client.headers.update(write_headers(login(client, EMAIL)))
        with database_connection(write=True) as db:
            db.execute('UPDATE sessions SET activity_at=%s', (time.time()-86401,))
        assert client.get(AUTH+'me').status_code == 401


def test_first_password_and_login_cooldown(inbox, monkeypatch):
    from app.auth import otp
    with TestClient(app, headers=HEADERS) as client:
        user = sign_in(client, inbox)
        response = client.post(AUTH+'email-code/private', json=dict(email=EMAIL, purpose='set_password'))
        assert response.status_code == 429
        assert 0 < int(response.headers['Retry-After']) <= 60
        later = otp.now() + 61
        monkeypatch.setattr(otp, 'now', lambda: later)
        proof = request_code(client, inbox, purpose='set_password')
        result = client.post(AUTH+'password/by-email', json=dict(new_password=PASSWORD, **proof))
        assert result.status_code == 204 and client.get(AUTH+'me').status_code == 401
        assert login(client, EMAIL).json()['user']['id'] == user['id']


def test_assisted_internal_account_requires_both_proofs(inbox):
    account = create_user(EMAIL, PASSWORD, 'analyst')
    with TestClient(app, headers=HEADERS) as admin, TestClient(app, headers=HEADERS) as client:
        admin.headers.update(write_headers(login(admin, ADMIN)))
        result = admin.post('/api/v1/admin/users/'+account['id']+'/email-change', json={
            'new_email': NEW, 'expected_revision': 1, 'reason': 'Verified in person.',
        })
        assert result.status_code == 202, result.text
        identifier = result.json()['request_id']
        data = dict(new_email=NEW, request_id=identifier, code=inbox[identifier]['code'])
        assert client.post(AUTH+'email/assisted', json=data).status_code == 400
        assert client.post(AUTH+'email/assisted', json=dict(data, current_password=PASSWORD)).status_code == 204
        assert login(client, NEW).json()['user']['id'] == account['id']
        with database_connection() as db:
            events = db.execute('SELECT kind,actor_id FROM auth_security_events WHERE user_id=%s',
                                (account['id'],)).fetchall()
            assert len(events) == 2 and all(item['actor_id'] for item in events)


def test_signup_disabled_existing_password_and_mail_login_stay_available(inbox, monkeypatch):
    monkeypatch.setenv('PAPERASSIST_EMAIL_SIGNUP_ENABLED', '0')
    create_user(EMAIL, PASSWORD, 'customer')
    with TestClient(app, headers=HEADERS) as client:
        assert client.post(AUTH+'email-code/request', json=dict(email=NEW, purpose='login')).status_code == 202
        assert not inbox
        assert sign_in(client, inbox)['role'] == 'customer'
        monkeypatch.setenv('PAPERASSIST_EMAIL_AUTH_ENABLED', '0')
        assert client.post(AUTH+'email-code/request', json=dict(email=EMAIL, purpose='login')).status_code == 503
        assert login(client, EMAIL).status_code == 200


def test_unavailable_and_rejected_accounts_do_not_receive_mail(inbox):
    create_user(EMAIL, PASSWORD, 'customer')
    set_user_active(EMAIL, False)
    with database_connection(write=True) as db:
        db.execute("""INSERT INTO users (id,email,password_hash,role,active,review_status,created_at,updated_at)
                      VALUES ('rejected',%s,%s,NULL,false,'rejected',1,1)""", (NEW, password_hash(PASSWORD)))
    with TestClient(app, headers=HEADERS) as client:
        for address in (EMAIL, NEW):
            response = client.post(AUTH+'email-code/request', json=dict(email=address, purpose='login'))
            assert response.status_code == 202 and set(response.json()) == {'request_id', 'retry_after'}
        assert not inbox


def test_local_assisted_recovery_needs_explicit_operator_and_verification(inbox):
    from app.manage_users import assist_email_change
    with pytest.raises(ValueError):
        assist_email_change(ADMIN, NEW, '')
    request_id = assist_email_change(ADMIN, NEW, 'local-operator')
    assert inbox[request_id]['email'] == NEW
    with TestClient(app, headers=HEADERS) as client:
        result = client.post(AUTH+'email/assisted', json=dict(
            request_id=request_id, new_email=NEW, code=inbox[request_id]['code'], current_password=PASSWORD))
        assert result.status_code == 204
        assert login(client, NEW).json()['user']['role'] == 'admin'


def test_address_change_cannot_extend_old_proof(inbox, monkeypatch):
    from app.auth import otp
    create_user(EMAIL, PASSWORD, 'customer')
    now = otp.now()
    monkeypatch.setattr(otp, 'now', lambda: now)
    with TestClient(app, headers=HEADERS) as client:
        client.headers.update(write_headers(login(client, EMAIL)))
        proof = request_code(client, inbox, purpose='change_old', new_email=NEW)
        now += 290
        result = client.post(AUTH+'email/change/request', json=dict(new_email=NEW, **proof))
        identifier = result.json()['request_id']
        now += 10
        data = dict(new_email=NEW, request_id=identifier, code=inbox[identifier]['code'])
        assert client.post(AUTH+'email/change/confirm', json=data).status_code == 400
        assert client.get(AUTH+'profile').json()['email'] == EMAIL


def test_signup_records_follow_account_and_erase_after_rebind(inbox, monkeypatch):
    from app.auth import otp
    from app.domain.account_deletion import delete_account
    now = otp.now()
    monkeypatch.setattr(otp, 'now', lambda: now)
    with TestClient(app, headers=HEADERS) as client:
        request_code(client, inbox)
        now += 61
        account = sign_in(client, inbox)
        with database_connection() as db:
            for table in ('auth_otp_requests', 'mail_delivery_events'):
                rows = db.execute(f"SELECT user_id FROM {table} WHERE purpose='login'").fetchall()
                assert len(rows) == 2 and all(row['user_id'] == account['id'] for row in rows)
            admin = db.execute("SELECT id FROM users WHERE role='admin'").fetchone()['id']
        now += 61
        proof = request_code(client, inbox, purpose='change_old', new_email=NEW)
        result = client.post(AUTH+'email/change/request', json=dict(new_email=NEW, **proof)).json()
        identifier = result['request_id']
        data = dict(new_email=NEW, request_id=identifier, code=inbox[identifier]['code'])
        assert client.post(AUTH+'email/change/confirm', json=data).status_code == 204
        now += 1000
        replacement = sign_in(client, inbox)
        assert replacement['id'] != account['id']
        monkeypatch.delenv('PAPERASSIST_OTP_SECRET_FILE')
        delete_account(admin, account['id'], 2)
        with database_connection() as db:
            for table in ('auth_otp_requests', 'mail_delivery_events', 'account_profiles', 'auth_security_events'):
                rows = db.execute(f'SELECT user_id FROM {table}').fetchall()
                assert [row['user_id'] for row in rows] == [replacement['id']], table


def test_actor_reset_invalidates_unfinished_assistance(inbox):
    from app.auth.service import reset_password
    account = create_user(EMAIL, PASSWORD, 'customer')
    with TestClient(app, headers=HEADERS) as client:
        client.headers.update(write_headers(login(client, ADMIN)))
        result = client.post('/api/v1/admin/users/'+account['id']+'/email-change', json={
            'new_email': NEW, 'expected_revision': 1, 'reason': 'Verified in person.',
        })
        identifier = result.json()['request_id']
        reset_password(ADMIN, 'changed-staff-password')
        result = client.post(AUTH+'email/assisted', json=dict(
            new_email=NEW, request_id=identifier, code=inbox[identifier]['code']))
        assert result.status_code == 400


def test_invalid_recipients_never_reserve_mail(inbox):
    with TestClient(app, headers=HEADERS) as client:
        for address in ('.member@example.test', 'a..b@example.test', 'a@b.test\r\n', 'a@b.test,c@d.test'):
            assert client.post(AUTH+'email-code/request', json=dict(email=address, purpose='login')).status_code == 422
        assert not inbox
        with database_connection() as db:
            assert not db.execute('SELECT request_id FROM auth_otp_requests').fetchone()


@pytest.mark.initial_revision('0101_placeholder_orders')
def test_cutover_preserves_shorter_old_idle_policy(postgres_migration_config, monkeypatch):
    from app.auth.service import digest, resolve_session
    from app.db.database import migrate_database, migration_connection
    monkeypatch.setenv('PAPERASSIST_AUTH_IDLE_SECONDS', '600')
    monkeypatch.delenv('PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS', raising=False)
    now = time.time()
    with migration_connection() as db:
        db.execute("""INSERT INTO users(id,email,password_hash,role,active,created_at,updated_at)
            VALUES ('old',%s,%s,'customer',true,1,1)""", (EMAIL, password_hash(PASSWORD)))
        db.execute("""INSERT INTO sessions(token_hash,user_id,csrf_token,created_at,last_seen_at,expires_at)
            VALUES (%s,'old','csrf',%s,%s,%s)""", (digest('legacy'), now-1200, now-900, now+3600))
    migrate_database(postgres_migration_config)
    monkeypatch.setenv('PAPERASSIST_AUTH_IDLE_SECONDS', '86400')
    assert resolve_session('legacy') is None
