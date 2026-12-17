"""Identity transitions after a single-use email proof, inside the caller's write transaction."""
import time
from uuid import uuid4

from app.auth.revocations import invalidate_recovery_codes, revoke_sessions
from app.auth.service import issue_session
from app.core.config import local_config
from app.core.exceptions import StorageError
from app.domain.account_deletion import DELETED_ACTOR_ID, DELETION_PENDING


def require_email_auth():
    if local_config().get('PAPERASSIST_EMAIL_AUTH_ENABLED', '1') != '1':
        raise StorageError('mail_unavailable', '邮箱验证暂不可用，请稍后再试或使用密码登录。', 503)


def check_signup(db):
    values = local_config()
    if (values.get('PAPERASSIST_EMAIL_SIGNUP_ENABLED', '1') != '1'
            or not db.execute("SELECT 1 FROM users WHERE role='admin' AND active LIMIT 1").fetchone()):
        raise StorageError('registration_unavailable', '注册尚未开放，请联系管理员。', 503)


def find_account(db, *, email=None, user_id=None):
    column, key = ('id', user_id) if user_id is not None else ('email', email)
    return db.execute(f"""SELECT users.*, {DELETION_PENDING} AS deleting FROM users WHERE {column}=%s""",
                      (key,)).fetchone()


def active(row):
    return bool(row and row['id'] != DELETED_ACTOR_ID and not row['deleting']
                and row['active'] and row['review_status'] == 'approved')


def requires_binding(row):
    return row['role'] in ('admin', 'analyst') and row['email_verified_at'] is None


def may_login(row):
    if row is None:
        return True
    return (row['id'] != DELETED_ACTOR_ID and not row['deleting']
            and (row['review_status'] == 'pending' or (active(row) and not requires_binding(row))))


def invalid_proof():
    return StorageError('otp_invalid', '验证码无效或已过期，请重新获取。', 400)


def event(db, user_id, kind, *, actor=None, request_id=None, reason=None, operator=None):
    db.execute("""INSERT INTO auth_security_events(id,user_id,kind,actor_id,request_id,reason,operator,created_at)
                  VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
               (str(uuid4()), user_id, kind, actor, request_id, reason, operator, time.time()))


def account_context(row, *, session=None, actor=None):
    return dict(user_id=row['id'] if row else None, version=row['auth_version'] if row else None,
                session=session, actor=actor)


def profile(db, row):
    data = db.execute('SELECT nickname,full_name,organization FROM account_profiles WHERE user_id=%s',
                      (row['id'],)).fetchone()
    details = data or dict(nickname=row['email'].split('@')[0][:80], full_name='', organization='')
    return dict(**details, email=row['email'], has_password=bool(row['password_hash']),
                email_verified=row['email_verified_at'] is not None, requires_binding=requires_binding(row))


def verified_login(db, email, context, request_id, language):
    row = find_account(db, email=email)
    if not may_login(row) or context != account_context(row):
        raise invalid_proof()
    now = time.time()
    if row is None or row['review_status'] == 'pending':
        check_signup(db)
        if row is None:
            row = db.execute("""INSERT INTO users
                (id,email,role,active,review_status,ui_language,created_at,updated_at,email_verified_at)
                VALUES (%s,%s,'customer',true,'approved',%s,%s,%s,%s) RETURNING *""",
                (str(uuid4()), email, language, now, now, now)).fetchone()
            from app.auth.otp import claim_address
            claim_address(db, row['id'], email)
            action = 'email_signup'
        else:
            row = db.execute("""UPDATE users SET password_hash=NULL,role='customer',active=true,
                review_status='approved',auth_version=auth_version+1,admin_revision=admin_revision+1,
                updated_at=%s,email_verified_at=%s WHERE id=%s RETURNING *""", (now, now, row['id'])).fetchone()
            invalidate_recovery_codes(db, row['id'], now)
            revoke_sessions(db, user_id=row['id'], reason='email_activation', source='web', revoked_at=now)
            action = 'pending_email_activation'
        from app.domain.storage_governance.service import initialize_policy
        initialize_policy(db, 'user', row['id'])
        db.execute("""INSERT INTO account_profiles(user_id,nickname) VALUES (%s,%s)
                      ON CONFLICT (user_id) DO NOTHING""", (row['id'], email.split('@')[0][:80]))
        event(db, row['id'], action, request_id=request_id)
    elif row['email_verified_at'] is None:
        mark_verified(db, row['id'], request_id)
    return issue_session(db, row, 'email')


def mark_verified(db, user_id, request_id):
    db.execute("""UPDATE users SET email_verified_at=%s,auth_version=auth_version+1,
                  admin_revision=admin_revision+1 WHERE id=%s""", (time.time(), user_id))
    event(db, user_id, 'email_verified', request_id=request_id)


def check_available(db, email):
    if find_account(db, email=email):
        raise StorageError('email_unavailable', '该邮箱暂不可用于换绑。', 409)


def change_email(db, row, new_email, request_id, *, actor=None, assisted=False):
    from app.auth.otp import claim_address
    check_available(db, new_email)
    claim_address(db, row['id'], row['email'], releasing=True)
    claim_address(db, row['id'], new_email)
    now = time.time()
    db.execute("""UPDATE users SET email=%s,email_verified_at=%s,auth_version=auth_version+1,
                  admin_revision=admin_revision+1,updated_at=%s WHERE id=%s""",
               (new_email, now, now, row['id']))
    db.execute('DELETE FROM auth_login_attempts WHERE email=%s', (row['email'],))
    invalidate_recovery_codes(db, row['id'], now)
    revoke_sessions(db, user_id=row['id'], reason='email_changed', source='web', revoked_at=now)
    event(db, row['id'], 'assisted_email_changed' if assisted else 'email_changed',
          actor=actor, request_id=request_id)
