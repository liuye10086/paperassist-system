"""Email authentication. Consume a proof and apply its single action atomically."""
from contextlib import contextmanager
import hmac
import time

from fastapi import APIRouter, BackgroundTasks, Request, Response

from app.auth import email_models as models
from app.auth import passwords, registration as identity
from app.auth.middleware import COOKIE_NAME
from app.auth.routes import AuthRoute, cleared_session_response, login_response
from app.auth.service import auth_connection, digest, password_hash, password_matches
from app.core.exceptions import StorageError
from app.db.database import ensure_schema_current
from app.domain.admin_operations import require_identity

router = APIRouter(prefix='/api/v1', tags=['auth'], route_class=AuthRoute)


class _Rejected(Exception):
    """Expected proof failures must commit attempt counts before responding."""

    def __init__(self, error):
        self.error = error


@contextmanager
def transaction(*, needs_mail=True):
    if needs_mail:
        identity.require_email_auth()
    failure = None
    with auth_connection(write=True) as db:
        ensure_schema_current(db)
        try:
            yield db
        except _Rejected as exc:
            failure = exc.error
    if failure:
        raise failure


def client_ip(request):
    return request.client.host if request.client else 'unknown'


def session_key(request):
    return digest(request.cookies[COOKIE_NAME])


def self_account(db, request):
    row = identity.find_account(db, user_id=request.state.user['id'])
    if not identity.active(row):
        raise StorageError('authentication_required', '请重新登录。', 401)
    return row


def require_bound(row):
    if identity.requires_binding(row):
        raise StorageError('email_binding_required', '请先使用原密码登录并验证邮箱。', 403)


def prove_password(db, row, password, ip, *, proof_step=None):
    now = time.time()
    if passwords._rate_limited(db, row['id'], None, ip, now):
        if proof_step is not None:
            proof_step.rollback()
        raise _Rejected(passwords._limited_error())
    if not password_matches(row, password or ''):
        if proof_step is not None:
            proof_step.rollback()
        passwords._failure(db, row['id'], None, ip, now)
        raise _Rejected(StorageError('invalid_current_password', '请验证当前密码。', 400))


def send(db, background, body, ip, email, purpose, context, deliver=True):
    from app.auth import otp
    return otp.issue(db, background, email=email, purpose=purpose, ip=ip, language=body.language,
                     context=context, deliver=deliver, captcha_id=body.captcha_id, captcha_answer=body.captcha_answer)


def consume(db, request, proof, email, purpose):
    from app.auth import otp
    context, error = otp.consume(db, request_id=proof.request_id, code=proof.code, email=email,
                                 purpose=purpose, ip=client_ip(request))
    if error:
        raise _Rejected(error)
    return context


def consume_private(db, request, proof, row, purpose, email=None):
    context = consume(db, request, proof, email or row['email'], purpose)
    if context != identity.account_context(row, session=session_key(request)):
        raise identity.invalid_proof()


@router.post('/auth/captcha')
def captcha(body: models.CaptchaInput, request: Request):
    from app.auth import otp
    identity.require_email_auth()
    return otp.captcha(body.email, body.purpose, client_ip(request))


@router.post('/auth/email-code/request', status_code=202)
def public_code(body: models.PublicCode, request: Request, background: BackgroundTasks):
    with transaction() as db:
        row = identity.find_account(db, email=body.email)
        if body.purpose == 'reset':
            deliver = identity.active(row) and not identity.requires_binding(row)
        else:
            deliver = identity.may_login(row)
            if deliver and (row is None or row['review_status'] == 'pending'):
                try:
                    identity.check_signup(db)
                except StorageError as exc:
                    if exc.code != 'registration_unavailable':
                        raise
                    deliver = False
        return send(db, background, body, client_ip(request), body.email, body.purpose,
                    identity.account_context(row), deliver)


@router.post('/auth/email-code/login')
def email_login(body: models.LoginProof, request: Request, response: Response):
    with transaction() as db:
        context = consume(db, request, body, body.email, 'login')
        token, result = identity.verified_login(db, body.email, context, body.request_id, body.language)
    return login_response(response, token, result)


@router.get('/auth/profile')
def get_profile(request: Request):
    with auth_connection() as db:
        ensure_schema_current(db)
        return identity.profile(db, self_account(db, request))


@router.patch('/auth/profile')
def save_profile(body: models.Profile, request: Request):
    with transaction(needs_mail=False) as db:
        row = self_account(db, request)
        db.execute("""INSERT INTO account_profiles(user_id,nickname,full_name,organization)
            VALUES (%s,%s,%s,%s) ON CONFLICT (user_id) DO UPDATE SET nickname=excluded.nickname,
            full_name=excluded.full_name,organization=excluded.organization""",
            (row['id'], body.nickname, body.full_name, body.organization))
        return identity.profile(db, row)


@router.post('/auth/activity', status_code=204)
def activity(request: Request):
    # bind_write_session checks expiry again under the write fence before this update.
    with transaction(needs_mail=False) as db:
        db.execute('UPDATE sessions SET activity_at=%s WHERE token_hash=%s', (time.time(), session_key(request)))


@router.post('/auth/email-code/private', status_code=202)
def private_code(body: models.PrivateCode, request: Request, background: BackgroundTasks):
    with transaction() as db:
        row = self_account(db, request)
        session = session_key(request)
        if body.email != row['email']:
            raise identity.invalid_proof()
        if body.purpose == 'bind':
            if row['email_verified_at'] is not None:
                raise StorageError('invalid_request', '当前邮箱已经验证。', 409)
            stamp = db.execute('SELECT password_at FROM sessions WHERE token_hash=%s', (session,)).fetchone()
            if body.current_password or not stamp['password_at'] or stamp['password_at'] <= time.time() - 600:
                prove_password(db, row, body.current_password, client_ip(request))
        else:
            require_bound(row)
            if ((body.purpose == 'set_password' and row['password_hash'])
                    or (body.purpose == 'change_password' and not row['password_hash'])):
                raise StorageError('invalid_request', '密码状态已变化，请刷新个人设置。', 409)
        result = send(db, background, body, client_ip(request), row['email'], body.purpose,
                      identity.account_context(row, session=session))
        if body.purpose == 'change_old':
            from app.auth.otp import email_hash
            db.execute("""UPDATE auth_otp_requests SET state='closed',code_hash=NULL
                          WHERE user_id=%s AND purpose='change_new' AND state<>'closed'""", (row['id'],))
            db.execute('UPDATE auth_otp_requests SET change_target_hash=%s WHERE request_id=%s',
                       (email_hash(body.new_email), result['request_id']))
        return result


@router.post('/auth/email/verify', status_code=204)
def verify_email(body: models.Proof, request: Request):
    with transaction() as db:
        row = self_account(db, request)
        consume_private(db, request, body, row, 'bind')
        identity.mark_verified(db, row['id'], body.request_id)


def save_password(db, row, body, action):
    if not row['email_verified_at']:
        identity.mark_verified(db, row['id'], body.request_id)
    passwords._update_password(db, row['id'], password_hash(body.new_password), time.time(), action)
    identity.event(db, row['id'], action, request_id=body.request_id)


@router.post('/auth/password/by-email', status_code=204)
def set_password(body: models.PasswordProof, request: Request):
    with transaction() as db:
        row = self_account(db, request)
        require_bound(row)
        purpose = 'change_password' if row['password_hash'] else 'set_password'
        consume_private(db, request, body, row, purpose)
        save_password(db, row, body, 'password_changed')
    return cleared_session_response()


@router.post('/auth/password/reset-by-email', status_code=204)
def reset_password(body: models.ResetProof, request: Request):
    with transaction() as db:
        context = consume(db, request, body, body.email, 'reset')
        row = identity.find_account(db, email=body.email)
        if not identity.active(row) or identity.requires_binding(row) or context != identity.account_context(row):
            raise identity.invalid_proof()
        save_password(db, row, body, 'password_recovered')
    return cleared_session_response()


@router.post('/auth/email/change/request', status_code=202)
def change_request(body: models.ChangeRequest, request: Request, background: BackgroundTasks):
    from app.auth.otp import email_hash
    with transaction() as db:
        row = self_account(db, request)
        require_bound(row)
        consume_private(db, request, body, row, 'change_old')
        old = db.execute('SELECT change_target_hash,expires_at FROM auth_otp_requests WHERE request_id=%s',
                         (body.request_id,)).fetchone()
        if not hmac.compare_digest(old['change_target_hash'] or '', email_hash(body.new_email)):
            raise identity.invalid_proof()
        identity.check_available(db, body.new_email)
        result = send(db, background, body, client_ip(request), body.new_email, 'change_new',
                      identity.account_context(row, session=session_key(request)))
        if not db.execute("""UPDATE auth_otp_requests SET parent_request_id=%s,expires_at=LEAST(expires_at,%s)
                             WHERE request_id=%s AND created_at<%s RETURNING request_id""",
                          (body.request_id, old['expires_at'], result['request_id'], old['expires_at'])).fetchone():
            raise identity.invalid_proof()
        return result


@router.post('/auth/email/change/confirm', status_code=204)
def change_confirm(body: models.ChangeProof, request: Request):
    with transaction() as db:
        row = self_account(db, request)
        require_bound(row)
        consume_private(db, request, body, row, 'change_new', body.new_email)
        if not db.execute("""SELECT 1 FROM auth_otp_requests n JOIN auth_otp_requests o
                             ON o.request_id=n.parent_request_id WHERE n.request_id=%s AND o.state='closed'
                             AND o.purpose='change_old' AND o.change_target_hash=n.email_hash
                             AND o.user_id=n.user_id AND o.session_hash=n.session_hash AND o.version=n.version
                             AND o.expires_at>=n.expires_at""", (body.request_id,)).fetchone():
            raise identity.invalid_proof()
        identity.change_email(db, row, body.new_email, body.request_id)
    return cleared_session_response()


def start_assisted(db, background, user_id, body, ip, *, actor=None, operator=None):
    row = identity.find_account(db, user_id=user_id)
    if actor == user_id or not identity.active(row):
        raise StorageError('permission_denied', '无法为该账号发起协助换绑。', 403)
    if row['admin_revision'] != body.expected_revision:
        raise StorageError('admin_revision_conflict', '账号版本已变化，请刷新后重试。', 409)
    identity.check_available(db, body.new_email)
    result = send(db, background, body, ip, body.new_email, 'assisted', identity.account_context(row, actor=actor))
    identity.event(db, row['id'], 'assisted_email_requested', actor=actor, operator=operator,
                   request_id=result['request_id'], reason=body.reason)
    return result


@router.post('/admin/users/{user_id}/email-change', status_code=202)
def assisted_request(user_id: str, body: models.AssistedRequest, request: Request, background: BackgroundTasks):
    with transaction() as db:
        actor = require_identity(db, request.state.user['id'])
        return start_assisted(db, background, user_id, body, client_ip(request), actor=actor['id'])


@router.post('/auth/email/assisted', status_code=204)
def assisted_confirm(body: models.AssistedProof, request: Request):
    with transaction() as db:
        # A valid email proof may be retried after a mistyped staff password.
        # Roll back only its consumption, never the password or OTP attempt limits.
        proof_step = db.raw_connection.begin_nested()
        try:
            context = consume(db, request, body, body.new_email, 'assisted')
        except _Rejected:
            proof_step.commit()
            raise
        actor = context['actor']
        if actor:
            require_identity(db, actor)
        row = identity.find_account(db, user_id=context['user_id'])
        if not identity.active(row) or context != identity.account_context(row, actor=actor):
            raise identity.invalid_proof()
        if identity.requires_binding(row):
            prove_password(db, row, body.current_password, client_ip(request), proof_step=proof_step)
        proof_step.commit()
        identity.change_email(db, row, body.new_email, body.request_id, actor=actor, assisted=True)
    return cleared_session_response()
