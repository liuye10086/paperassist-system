"""Admin-only SMTP health, redacted receipts and versioned plaintext templates."""
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Query, Request
from psycopg.types.json import Jsonb

from app.auth import mail_service as mail
from app.core.exceptions import StorageError
from app.db.database import database_connection
from app.domain.admin_operations import require_identity

router = APIRouter(prefix='/api/v1/admin/mail', tags=['邮件服务'])


def admin_id(request: Request):
    actor = request.state.user['id']
    with database_connection() as db:
        require_identity(db, actor)
    return actor


Admin = Annotated[str, Depends(admin_id)]


def checked(db, actor, body, *fields):
    require_identity(db, actor)
    mail.require(set(body) == {'expected_revision', *fields} and type(body['expected_revision']) is int)
    config = mail.current(db)
    if body['expected_revision'] != config['revision']:
        raise StorageError('configuration_revision_conflict', '邮件配置已更新，请刷新后核对。', 409)
    if 'settings' in fields:
        mail.validate_settings(body['settings'])
    if 'purpose' in fields:
        mail.require(isinstance(body['purpose'], str) and body['purpose'] in mail.PURPOSES
                     and body['language'] in mail.LANGUAGES)
    return config


# A process may exit between admitting the message and recording the SMTP result.
# Never report a stale pending attempt as a delivery or a confirmed failure.
_OUTCOME = """CASE WHEN status='pending' AND created_at < now()-interval '2 minutes'
    THEN 'unknown' ELSE status END"""
_WINDOW = "FROM mail_delivery_events WHERE created_at >= now()-interval '30 days'"
PAGE_SIZE = 20


def statistics(db):
    counts = {key: dict(pending=0, accepted=0, failed=0, unknown=0) for key in ('business', 'test')}
    for row in db.execute(f"SELECT is_test, {_OUTCOME} AS outcome, count(*) AS n {_WINDOW} GROUP BY is_test,outcome"):
        counts['test' if row['is_test'] else 'business'][row['outcome']] = row['n']
    total = sum(sum(group.values()) for group in counts.values())
    for group in counts.values():
        known = group['accepted'] + group['failed']
        group['acceptance_rate'] = group['accepted'] / known if known else None
    return counts, total


@router.get('')
def dashboard(actor: Admin, page: int = Query(1, ge=1, le=100000)):
    from app.auth import otp

    with database_connection() as db:
        require_identity(db, actor)
        config = mail.current(db)
        versions = db.execute("""SELECT revision,operation,actor_user_id,created_at,
            (SELECT email FROM users WHERE id=actor_user_id) AS actor_email FROM mail_config_versions
            ORDER BY revision DESC LIMIT 20""").fetchall()
        stats, total = statistics(db)
        records = db.execute(f"""SELECT request_id,recipient_mask,revision,purpose,language,is_test,
            created_at,{_OUTCOME} AS status,duration_ms,error_code,actor_user_id,
            (SELECT email FROM users WHERE id=actor_user_id) AS actor_email {_WINDOW}
            ORDER BY created_at DESC,request_id LIMIT %s OFFSET %s""", (PAGE_SIZE, (page-1)*PAGE_SIZE)).fetchall()
        latest = db.execute(f"""SELECT created_at,{_OUTCOME} AS status,error_code {_WINDOW}
            AND ({_OUTCOME}) <> 'pending' ORDER BY created_at DESC LIMIT 1""").fetchone()
    def masked_actor(row):
        data = dict(row)
        email = data.pop('actor_email')
        return dict(data, actor_mask=mail.mask(email) if email else None)

    return {**config, 'smtp': {**mail.server_status(), 'latest': latest}, 'otp_configured': otp.configured(),
            'bounds': {name: [low, high] for name, (_, low, high) in mail.LIMITS.items()},
            'versions': [masked_actor(v) for v in versions], 'stats': stats,
            'records': [masked_actor(r) for r in records], 'total': total, 'page_size': PAGE_SIZE}


@router.post('/preview')
def preview(actor: Admin, body: dict):
    with database_connection() as db:
        checked(db, actor, body, 'settings', 'purpose', 'language')
    settings = body['settings']
    return mail.render(settings, body['purpose'], body['language'], 'SAMPLE', settings['policy']['ttl'])


def save_revision(db, actor, operation, revision, settings):
    db.execute("""INSERT INTO mail_config_versions (revision,settings,operation,actor_user_id)
        VALUES (%s,%s,%s,%s)""", (revision, Jsonb(settings), operation, actor))
    return {'revision': revision}


@router.post('/save')
def save(actor: Admin, body: dict):
    # The normal write fence serializes compare-and-swap, including the first revision.
    with database_connection(write=True) as db:
        config = checked(db, actor, body, 'settings')
        return save_revision(db, actor, 'save', config['revision'] + 1, body['settings'])


@router.post('/rollback')
def rollback(actor: Admin, body: dict):
    with database_connection(write=True) as db:
        revision = checked(db, actor, body)['revision']
        if revision == 0:
            raise StorageError('configuration_rollback_invalid', '当前已是初始配置。', 409)
        previous = db.execute('SELECT settings FROM mail_config_versions WHERE revision=%s', (revision-1,)).fetchone()
        settings = previous['settings'] if previous else mail.defaults()
        mail.validate_settings(settings)
        return save_revision(db, actor, 'rollback', revision + 1, settings)


@router.post('/test')
def send_test(actor: Admin, body: dict):
    request_id = str(uuid4())
    with database_connection(write=True) as db:
        config = checked(db, actor, body, 'purpose', 'language')
        if not mail.available():
            raise StorageError('mail_unavailable', '邮件服务尚未配置。', 503)
        wait = db.execute("""SELECT ceil(extract(epoch FROM max(created_at)+interval '60 seconds'-clock_timestamp()))::int AS seconds
            FROM mail_delivery_events WHERE actor_user_id=%s AND is_test""", (actor,)).fetchone()['seconds']
        if wait and wait > 0:
            raise StorageError('mail_test_rate_limited', '请稍后再发测试邮件。', 429, params={'retry_after': wait})
        email = db.execute('SELECT email FROM users WHERE id=%s', (actor,)).fetchone()['email']
        purpose, language = body['purpose'], body['language']
        mail.reserve(db, request_id, email, purpose, language, config['revision'], test_actor=actor)
    settings = config['settings']
    content = mail.render(settings, purpose, language, 'SAMPLE', settings['policy']['ttl'])
    content['subject'] = ('[TEST] ' if language == 'en' else '【测试】') + content['subject']
    return mail.deliver(request_id, email, settings, content)
