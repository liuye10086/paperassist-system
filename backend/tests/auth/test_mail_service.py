"""The SMTP boundary is replaced in this module, including availability checks."""
import smtplib

import pytest
from fastapi.testclient import TestClient

from app.db.database import database_connection
from app.main import app
from tests.helpers.auth import login_test_client

ENDPOINT = '/api/v1/admin/mail'


@pytest.fixture(autouse=True)
def isolated_smtp(monkeypatch):
    monkeypatch.setenv('PAPERASSIST_SMTP_PASSWORD_FILE', '')
    monkeypatch.setenv('PAPERASSIST_OTP_SECRET_FILE', '')
    monkeypatch.setattr(smtplib, 'SMTP_SSL', lambda *a, **k: pytest.fail('Unexpected SMTP'))


@pytest.mark.parametrize('role', ['analyst', 'customer'])
def test_mail_reserved_for_admin(role):
    with TestClient(app) as client:
        login_test_client(client, role=role)
        assert client.get(ENDPOINT).status_code == 403
        for path in ('/save', '/rollback', '/preview', '/test'):
            assert client.post(ENDPOINT + path, json={}).status_code == 403


def test_mail_defaults_and_storage(cost_admin):
    response = cost_admin.get(ENDPOINT)
    assert response.status_code == 200
    state = response.json()
    assert state['revision'] == 0
    assert not state['smtp']['configured']
    assert state['stats']['business']['acceptance_rate'] is None
    assert state['stats']['test']['acceptance_rate'] is None
    with database_connection() as db:
        from app.auth.mail_service import policy
        assert state['settings']['policy'] == policy(db) == {
            'ttl': 300, 'cooldown': 60, 'max_errors': 5, 'daily_limit': 20,
            'ip_captcha': 6, 'email_captcha': 4, 'ip_limit': 30,
        }
        for table in ('mail_config_versions', 'mail_delivery_events'):
            assert not list(db.execute('SELECT * FROM ' + table))


def test_mail_template_preview_validation_and_config_cas(cost_admin):
    original = cost_admin.get(ENDPOINT).json()['settings']
    draft = {**original, 'sender_name': '我的 PaperAssist', 'policy': {**original['policy'], 'ttl': 420}}
    assert len(draft['templates']) == 8
    for purpose, languages in draft['templates'].items():
        assert set(languages) == {'en', 'zh-CN'}
    body = {'settings': draft, 'expected_revision': 0}
    preview = cost_admin.post(ENDPOINT + '/preview', json={**body, 'language': 'en', 'purpose': 'login'})
    assert preview.status_code == 200
    assert '420' in preview.json()['body'] and '{' not in preview.json()['body']
    assert cost_admin.get(ENDPOINT).json()['revision'] == 0
    for invalid in (
        {**draft, 'sender_name': 'Test\r\nBcc: a@b.co'},
        {**draft, 'credentials': 'secret-data'},
        {**draft, 'policy': {**draft['policy'], 'cooldown': 0}},
        {**draft, 'policy': {**draft['policy'], 'max_errors': True}},
        {**draft, 'templates': {}},
    ):
        result = cost_admin.post(ENDPOINT + '/save', json={**body, 'settings': invalid})
        assert result.status_code == 422 and 'secret-data' not in result.text
    template = draft['templates']['login']['en']
    for field, malicious in [('subject', 'A\nBcc: test@example.test'), ('body', '{code.__class__}'),
                             ('body', '{code}{extra}'), ('body', 'no placeholder')]:
        previous, template[field] = template[field], malicious
        assert cost_admin.post(ENDPOINT + '/save', json=body).status_code == 422
        template[field] = previous
    assert cost_admin.post(ENDPOINT + '/save', json=body).json()['revision'] == 1
    assert cost_admin.post(ENDPOINT + '/save', json=body).status_code == 409
    assert cost_admin.get(ENDPOINT).json()['settings'] == draft
    assert cost_admin.post(ENDPOINT + '/rollback', json={'expected_revision': 0}).status_code == 409
    assert cost_admin.post(ENDPOINT + '/rollback', json={'expected_revision': 1}).json()['revision'] == 2
    state = cost_admin.get(ENDPOINT).json()
    assert state['settings'] == original
    assert [item['operation'] for item in state['versions']] == ['rollback', 'save']
    assert all('***@' in item['actor_mask'] and 'actor_email' not in item for item in state['versions'])


def mock_server(monkeypatch, tmp_path):
    from app.auth import mail_service
    from unittest.mock import MagicMock
    from types import SimpleNamespace

    password = tmp_path / 'fake'
    password.write_text('isolated-smtp-fixture\n')
    fake = {
        'PAPERASSIST_SMTP_HOST': 'mail.example.test', 'PAPERASSIST_SMTP_PORT': '465',
        'PAPERASSIST_SMTP_USER': 'sender@example.test', 'PAPERASSIST_SMTP_PASSWORD_FILE': str(password),
    }
    monkeypatch.setattr(mail_service, 'local_config', lambda: fake)
    monkeypatch.setattr(mail_service, 'get_database_config', lambda: SimpleNamespace(environment='development'))
    smtp = MagicMock()
    smtp.return_value.__enter__.return_value.send_message.return_value = {}
    monkeypatch.setattr(smtplib, 'SMTP_SSL', smtp)
    return smtp


def test_admin_test_message_is_self_only_with_a_cooldown(cost_admin, monkeypatch, tmp_path):
    payload = {'purpose': 'reset', 'language': 'en', 'expected_revision': 0}
    assert cost_admin.post(ENDPOINT + '/test', json=payload).status_code == 503
    smtp = mock_server(monkeypatch, tmp_path)
    assert cost_admin.post(ENDPOINT + '/test', json={**payload, 'email': 'other@example.test'}).status_code == 422
    result = cost_admin.post(ENDPOINT + '/test', json=payload)
    assert result.status_code == 200 and result.json()['status'] == 'accepted'
    call = smtp.return_value.__enter__.return_value.send_message.call_args
    assert call.kwargs['to_addrs'] == ['business-test@paperassist.local']
    assert 'TEST' in str(call.args[0]['Subject'])
    assert 'SAMPLE' in call.args[0].get_content()
    limited = cost_admin.post(ENDPOINT + '/test', json=payload)
    assert limited.status_code == 429 and 0 < int(limited.headers['Retry-After']) <= 60
    smtp.assert_called_once()
    response = cost_admin.get(ENDPOINT)
    state = response.json()
    assert 'business-test' not in response.text and 'sender@' not in response.text
    assert 'isolated-smtp-fixture' not in response.text and 'SAMPLE' not in response.text
    assert state['stats']['test']['acceptance_rate'] == 1
    assert state['stats']['business']['acceptance_rate'] is None
    assert state['records'][0]['is_test']
    assert state['records'][0]['actor_mask'] == state['records'][0]['recipient_mask']
    assert 'actor_email' not in state['records'][0]
    with database_connection() as db:
        assert not list(db.execute('SELECT * FROM auth_otp_requests'))


def test_business_send_tls_redaction_errors_and_receipts(cost_admin, monkeypatch, tmp_path, caplog):
    from app.auth import mail_service
    import ssl

    assert not mail_service.available()
    smtp = mock_server(monkeypatch, tmp_path)
    assert mail_service.available()
    client = smtp.return_value.__enter__.return_value
    code = '001243'
    address = 'member@example.test'
    args = dict(email=address, purpose='change_old', language='zh-CN', code=code, ttl=300)
    for attempt, failure in enumerate([None, smtplib.SMTPAuthenticationError(535, b'001243 secret'),
                                       TimeoutError('001243 secret'), smtplib.SMTPDataError(452, b'quota')]):
        key = f'event-{attempt}'
        with database_connection(write=True) as db:
            db.execute("""INSERT INTO auth_otp_requests
                (request_id, email_hash, ip_hash, created_at, purpose, state, expires_at, max_errors)
                VALUES (%s,%s,'ip',1,'change_old','pending',301,5)""", (key, key))
        client.send_message.side_effect = failure
        assert mail_service.send_code(request_id=key, **args) is (failure is None)
    assert smtp.call_count == 4
    kwargs = smtp.call_args.kwargs
    assert 0 < kwargs['timeout'] <= 15
    assert kwargs['context'].verify_mode == ssl.CERT_REQUIRED and kwargs['context'].check_hostname
    client.login.assert_called_with('sender@example.test', 'isolated-smtp-fixture')
    message = client.send_message.call_args.args[0]
    assert message['To'] == address and code in message.get_content() and '300' in message.get_content()
    assert not mail_service.send_code(request_id='deleted', **args)
    assert not mail_service.send_code(request_id='event-0', **args)
    assert smtp.call_count == 4
    response = cost_admin.get(ENDPOINT)
    state = response.json()
    assert state['stats']['business']['acceptance_rate'] == pytest.approx(1/3)
    assert state['stats']['business']['unknown'] == 1
    records = state['records']
    assert [row['error_code'] for row in records] == ['quota', 'timeout', 'credentials', None]
    assert all(row['duration_ms'] >= 0 and len(row['recipient_mask']) < len(address) for row in records)
    with database_connection() as db:
        evidence = str([dict(row) for row in db.execute('SELECT * FROM mail_delivery_events')])
    for secret in (address, 'isolated-smtp-fixture', '001243 secret', code, message.get_content()):
        assert secret not in evidence + response.text + caplog.text


def test_never_use_an_otp_secret_or_a_test_schema_for_smtp(monkeypatch, tmp_path):
    from app.auth import mail_service
    secret = tmp_path / 'fake-shared'
    secret.write_text('test-value-only-' * 3)
    settings = {
        'PAPERASSIST_SMTP_USER': 'sender@example.test', 'PAPERASSIST_SMTP_HOST': 'mail.example.test',
        'PAPERASSIST_SMTP_PASSWORD_FILE': str(secret),
    }
    monkeypatch.setattr(mail_service, 'local_config', lambda: settings)
    assert not mail_service.available()
    from types import SimpleNamespace
    monkeypatch.setattr(mail_service, 'get_database_config', lambda: SimpleNamespace(environment='development'))
    settings['PAPERASSIST_OTP_SECRET_FILE'] = str(secret)
    assert not mail_service.available()
    settings.pop('PAPERASSIST_OTP_SECRET_FILE')
    settings['PAPERASSIST_SMTP_USER'] = 'sender@example.test,other@example.test'
    assert not mail_service.available()
