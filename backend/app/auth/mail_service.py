"""Plain-text verification mail. Only redacted delivery metadata crosses the SMTP boundary."""
from dataclasses import dataclass, field
from email.headerregistry import Address
from email.message import EmailMessage
from pathlib import Path
import re
import smtplib
import ssl
from threading import BoundedSemaphore
from time import monotonic

from app.core.config import local_config
from app.core.exceptions import StorageError
from app.db.database import database_connection, get_database_config

# (default, minimum, maximum). Admin clients use these same bounds.
LIMITS = {
    'ttl': (300, 60, 900), 'cooldown': (60, 30, 300),
    'max_errors': (5, 1, 10), 'daily_limit': (20, 1, 50),
    'ip_captcha': (6, 2, 15), 'email_captcha': (4, 2, 10), 'ip_limit': (30, 5, 100),
}
PURPOSES = {
    'login': ('登录或注册', 'sign in or register'),
    'bind': ('首次验证邮箱', 'verify your email'),
    'set_password': ('首次设置密码', 'set a password'),
    'change_password': ('修改密码', 'change your password'),
    'reset': ('重置密码', 'reset your password'),
    'change_old': ('确认原邮箱', 'confirm your current email'),
    'change_new': ('确认新邮箱', 'confirm your new email'),
    'assisted': ('管理员协助换绑', 'confirm an assisted email change'),
}
LANGUAGES = ('zh-CN', 'en')
_slots = BoundedSemaphore(4)


def defaults():
    templates = {}
    for key, (zh, en) in PURPOSES.items():
        templates[key] = {
            'zh-CN': {
                'subject': f'PaperAssist · {zh}验证码',
                'body': f'你正在申请{zh}。\n' + '验证码为 {code}，{ttl} 秒内有效。\n请勿向任何人透露验证码。若非本人操作，请忽略本邮件。',
            },
            'en': {
                'subject': f'PaperAssist · Code to {en}',
                'body': f'You requested a code to {en}.\n' + 'Your code is {code}. It expires in {ttl} seconds.\nNever share this code. If you did not request it, ignore this message.',
            },
        }
    return {'sender_name': 'PaperAssist', 'policy': {key: value[0] for key, value in LIMITS.items()},
            'templates': templates}


def current(db):
    row = db.execute('SELECT revision,settings FROM mail_config_versions ORDER BY revision DESC LIMIT 1').fetchone()
    return dict(row) if row else {'revision': 0, 'settings': defaults()}


def policy(db) -> dict:
    return current(db)['settings']['policy']


def require(condition):
    if not condition:
        raise StorageError('configuration_invalid', '请检查邮件模板、发件人名称和限流参数。', 422)


def _shape(value, keys):
    require(isinstance(value, dict) and set(value) == set(keys))


def _plain(value, limit, multiline=False):
    require(isinstance(value, str) and value.strip() and len(value) <= limit)
    require(all(char.isprintable() or multiline and char == '\n' for char in value))
    require(not re.search(r'[\ud800-\udfff]', value))


def validate_settings(settings):
    _shape(settings, ('sender_name', 'policy', 'templates'))
    _plain(settings['sender_name'], 60)
    limits = settings['policy']
    _shape(limits, LIMITS)
    for name, (_, low, high) in LIMITS.items():
        require(type(limits[name]) is int and low <= limits[name] <= high)
    require(limits['ip_captcha'] <= limits['ip_limit'])
    templates = settings['templates']
    _shape(templates, PURPOSES)
    for languages in templates.values():
        _shape(languages, LANGUAGES)
        for entry in languages.values():
            _shape(entry, ('subject', 'body'))
            _plain(entry['subject'], 120)
            _plain(entry['body'], 1500, multiline=True)
            # Plain subjects keep codes out of lock-screen titles. Literal substitutions only.
            require(not re.search('[{}]', entry['subject']))
            body = entry['body']
            require(body.count('{code}') == 1)
            require(not re.search('[{}]', body.replace('{code}', '').replace('{ttl}', '')))


def render(settings, purpose, language, code, ttl):
    template = settings['templates'][purpose][language]
    return {'subject': template['subject'],
            'body': template['body'].replace('{code}', code).replace('{ttl}', str(ttl))}


def is_mailbox(value):
    # A single mailbox only, without display names, groups or routing syntax.
    if not isinstance(value, str) or len(value) > 254 or not re.fullmatch(
            r"[a-zA-Z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+", value):
        return False
    return not value.startswith('.') and '..' not in value and '.@' not in value


def mask(email):
    user, host = email.split('@')
    return f'{user[:1]}***@{host[:1]}***'


@dataclass(frozen=True)
class _Server:
    host: str
    port: int
    user: str
    password: str = field(repr=False)


def _server():
    # No credentials or live transports in isolated test schemas.
    if get_database_config().environment == 'test':
        return None
    values = local_config()
    host = values.get('PAPERASSIST_SMTP_HOST') or ''
    user = values.get('PAPERASSIST_SMTP_USER')
    path = values.get('PAPERASSIST_SMTP_PASSWORD_FILE')
    if not path or not is_mailbox(user) or not re.fullmatch(r'[a-zA-Z0-9.-]{1,253}', host):
        return None
    try:
        port = int(values.get('PAPERASSIST_SMTP_PORT', '465'))
        password_path = Path(path).expanduser()
        if not 1 <= port <= 65535 or not password_path.is_file():
            return None
        # A test message must never authenticate to SMTP with the OTP HMAC key.
        otp_file = values.get('PAPERASSIST_OTP_SECRET_FILE')
        if otp_file and password_path.samefile(Path(otp_file).expanduser()):
            return None
        with password_path.open(encoding='utf-8-sig') as source:
            password = source.read(4097).rstrip('\r\n')
        if not password or len(password) > 4096 or not password.isascii() or not password.isprintable():
            return None
        return _Server(host, port, user, password)
    except (OSError, ValueError, TypeError, RuntimeError):
        return None


def available() -> bool:
    return _server() is not None


def server_status():
    server = _server()
    return {'configured': bool(server), 'sender_mask': mask(server.user) if server else None}


def reserve(db, request_id, email, purpose, language, revision, *, test_actor=None):
    if test_actor is None:
        row = db.execute("""SELECT user_id, actor, email_hash FROM auth_otp_requests
            WHERE request_id=%s AND purpose=%s AND state='pending'""", (request_id, purpose)).fetchone()
        if not row:
            return False
        user, actor, fingerprint = row['user_id'], row['actor'], row['email_hash']
    else:
        user, actor, fingerprint = test_actor, test_actor, None
    db.execute("DELETE FROM mail_delivery_events WHERE created_at < now() - interval '30 days'")
    result = db.execute("""INSERT INTO mail_delivery_events
        (request_id,user_id,actor_user_id,email_hash,recipient_mask,purpose,language,is_test,revision,status)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,'pending') ON CONFLICT (request_id) DO NOTHING""",
        (request_id, user, actor, fingerprint, mask(email), purpose, language, test_actor is not None, revision))
    return result.rowcount == 1


def _transmit(server, email, name, content):
    if not server:
        return 'failed', 'not_configured'
    if not is_mailbox(email):
        return 'failed', 'invalid_recipient'
    if not _slots.acquire(blocking=False):
        return 'failed', 'busy'
    submitting = False
    try:
        message = EmailMessage()
        message['From'] = Address(name, addr_spec=server.user)
        message['To'] = Address(addr_spec=email)
        message['Subject'] = content['subject']
        message.set_content(content['body'])
        with smtplib.SMTP_SSL(server.host, server.port, timeout=10, context=ssl.create_default_context()) as client:
            client.login(server.user, server.password)
            submitting = True
            refused = client.send_message(message, from_addr=server.user, to_addrs=[email])
            if refused:
                return 'failed', 'rejected'
        return 'accepted', None
    except smtplib.SMTPAuthenticationError:
        return 'failed', 'credentials'
    except smtplib.SMTPRecipientsRefused:
        return 'failed', 'rejected'
    except smtplib.SMTPResponseException as error:
        return 'failed', 'quota' if error.smtp_code in (452, 552) else 'rejected'
    except ssl.SSLError:
        return 'unknown' if submitting else 'failed', 'tls'
    except TimeoutError:
        return 'unknown' if submitting else 'failed', 'timeout'
    except (OSError, UnicodeError, ValueError):
        return 'unknown' if submitting else 'failed', 'connection'
    finally:
        _slots.release()


def deliver(request_id, email, settings, content):
    # No database transaction is held while contacting the SMTP service.
    start = monotonic()
    status, error = _transmit(_server(), email, settings['sender_name'], content)
    duration = int((monotonic() - start) * 1000)
    with database_connection(write=True) as db:
        # Account erasure can remove this event while the network call is in progress.
        result = db.execute("""UPDATE mail_delivery_events SET status=%s,error_code=%s,duration_ms=%s
            WHERE request_id=%s AND status='pending'""", (status, error, duration, request_id))
    return {'request_id': request_id, 'status': status if result.rowcount else 'unknown', 'error_code': error}


def send_code(*, email, purpose, language, code, ttl, request_id) -> bool:
    if not is_mailbox(email) or purpose not in PURPOSES or language not in LANGUAGES or not re.fullmatch('[0-9]{6}', code):
        return False
    with database_connection(write=True) as db:
        config = current(db)
        if not reserve(db, request_id, email, purpose, language, config['revision']):
            return False
    settings = config['settings']
    content = render(settings, purpose, language, code, ttl)
    return deliver(request_id, email, settings, content)['status'] == 'accepted'
