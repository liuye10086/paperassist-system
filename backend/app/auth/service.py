"""Accounts and revocable opaque sessions backed exclusively by PostgreSQL."""

import hashlib
import hmac
import re
import secrets
import time
from uuid import uuid4
from argon2 import PasswordHasher, Type
from argon2.exceptions import VerificationError, InvalidHashError
from app.adapters.storage import _storage_connection
from app.core.exceptions import StorageError
from contextlib import contextmanager
from app.db.database import ensure_schema_current
from app.auth.accounts import canonical_role
from app.auth.config import settings
from app.auth.revocations import invalidate_recovery_codes, revoke_sessions, session_expiry_reason


DEFAULT_UI_LANGUAGE = "en"


class AccountValidationError(ValueError):
    pass


@contextmanager
def auth_connection(write=False, *, serialize_writes=True):
    try:
        with _storage_connection(write=write, serialize_writes=serialize_writes) as db:
            yield db
    except StorageError as exc:
        if isinstance(exc.__cause__, AccountValidationError):
            raise ValueError(str(exc.__cause__)) from None
        raise


hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1, type=Type.ID)
_dummy_hash = hasher.hash(secrets.token_urlsafe(32))


def normalize_email(email):
    value = email.strip().lower()
    if len(value) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+", value):
        raise ValueError("请输入有效邮箱。")
    return value


def validate_password(password):
    if not 12 <= len(password) <= 128:
        raise ValueError("密码须为12至128个字符。")


def password_hash(password):
    validate_password(password)
    return hasher.hash(password)


def public_user(row):
    return {key: row[key] for key in ("id", "email", "role", "ui_language")}


def _create(email, password, role, bootstrap, operator=None):
    email = normalize_email(email)
    role = canonical_role(role)
    hashed = password_hash(password)
    result = dict(id=str(uuid4()), email=email, role=role, ui_language=DEFAULT_UI_LANGUAGE)
    with auth_connection(write=True) as db:
        ensure_schema_current(db)
        if bootstrap and db.execute("SELECT id FROM users LIMIT 1").fetchone():
            raise AccountValidationError("初始化仅允许首个账号。")
        if db.execute("SELECT id FROM users WHERE email = %s", (email,)).fetchone():
            raise AccountValidationError("邮箱已存在。")
        now = time.time()
        db.execute(
            "INSERT INTO users (id,email,password_hash,role,active,ui_language,created_at,updated_at) "
            "VALUES (%s,%s,%s,%s,true,%s,%s,%s)",
            (result["id"], email, hashed, role, result["ui_language"], now, now),
        )
        from app.domain.admin_operations import audit_account
        from app.domain.storage_governance.service import initialize_policy
        initialize_policy(db,'user',result['id'])
        audit_account(db,None,{**result,'active':True,'updated_at':now},
                      'CLI bootstrap account' if bootstrap else 'CLI create account',operator=operator)
        if bootstrap:
            ids = [
                row["id"]
                for row in db.execute(
                    "UPDATE projects SET owner_id = %s WHERE owner_id IS NULL RETURNING id",
                    (result["id"],),
                )
            ]
            result.update(
                claimed_project_ids=sorted(ids), claimed_project_count=len(ids)
            )
    return result


def create_user(email, password, role="analyst", claim_legacy=False, *, operator=None):
    if claim_legacy:
        raise ValueError("历史项目只能通过 bootstrap_admin 认领。")
    return _create(email, password, role, False,operator)


def bootstrap_admin(email, password, *, operator=None):
    return _create(email, password, "admin", True,operator)


def _change(email, field, value, reason, operator=None):
    from app.domain.account_deletion import DELETION_PENDING

    email = normalize_email(email)
    with auth_connection(write=True) as db:
        ensure_schema_current(db)
        row = db.execute(f'SELECT id,role,active,review_status,{DELETION_PENDING} AS deletion_pending FROM users WHERE email=%s',
                         (email,)).fetchone()
        if not row:
            raise AccountValidationError("账号不存在。")
        if row['deletion_pending']:
            raise AccountValidationError('账号正在永久删除。')
        if row['review_status'] != 'approved':
            raise AccountValidationError('账号须先通过审核。')
        from app.domain.admin_operations import audit_account, guard_last_admin
        if field=='active':
            guard_last_admin(db,row,row['role'],value)
        now = time.time()
        db.execute(
            f"UPDATE users SET {field} = %s, updated_at = %s,admin_revision=admin_revision+1,auth_version=auth_version+1 WHERE id = %s",
            (value, now, row["id"]),
        )
        audit_account(db,row,{**dict(row),'active':value if field=='active' else row['active'],'updated_at':now},
                      'CLI '+reason,operator=operator)
        invalidate_recovery_codes(db, row["id"], now)
        revoke_sessions(db, user_id=row["id"], reason=reason, source="cli", revoked_at=now)


def reset_password(email, password, operator=None):
    _change(email, "password_hash", password_hash(password), "admin_password_reset",operator)


def set_user_active(email, active, operator=None):
    _change(email, "active", bool(active), "account_enabled" if active else "account_disabled",operator)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def password_matches(row, password):
    stored = row['password_hash'] if row else None
    try:
        return hasher.verify(stored or _dummy_hash, password) and bool(stored)
    except (VerificationError, InvalidHashError):
        return False


def issue_session(db, row, method):
    now = time.time()
    token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    db.execute(
        """INSERT INTO sessions (token_hash,user_id,csrf_token,created_at,last_seen_at,expires_at,
                activity_at,auth_method,password_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (digest(token), row['id'], csrf, now, now, now + settings().absolute_seconds,
         now, method, now if method == 'password' else None),
    )
    return token, {"user": public_user(row), "csrf_token": csrf}


def authenticate(email, password, ip):
    try:
        email = normalize_email(email)
    except ValueError:
        email = email.strip().lower()[:254]
    now = time.time()
    limited = False
    result = None
    blocked = None
    with auth_connection(write=True) as db:
        ensure_schema_current(db)
        db.execute(
            "DELETE FROM auth_login_attempts WHERE attempted_at < %s", (now - 900,)
        )
        count = db.execute(
            "SELECT count(*) FILTER (WHERE email = %s) AS emails, count(*) FILTER (WHERE client_ip = %s) AS ips FROM auth_login_attempts",
            (email, ip),
        ).fetchone()
        if count["emails"] >= 5 or count["ips"] >= 30:
            limited = True
        else:
            row = db.execute(
                "SELECT * FROM users WHERE email = %s", (email,)
            ).fetchone()
            valid = password_matches(row, password)
            if not row or not valid or not row['active'] or row['review_status'] != 'approved' or row['id'] == 'deleted-account':
                db.execute(
                    "INSERT INTO auth_login_attempts (email,client_ip,attempted_at) VALUES (%s,%s,%s)",
                    (email, ip, now),
                )
                if row and valid:
                    if row['review_status'] == 'pending':
                        blocked = StorageError('account_pending_review', '请使用原申请邮箱的验证码激活账号。', 403)
                    elif row['review_status'] == 'rejected':
                        blocked = StorageError('account_review_rejected', '账号注册申请未通过审核。', 403)
                    else:
                        blocked = StorageError('account_disabled', '账号已停用。', 401)
            else:
                if hasher.check_needs_rehash(row["password_hash"]):
                    db.execute(
                        "UPDATE users SET password_hash = %s WHERE id = %s",
                        (hasher.hash(password), row["id"]),
                    )
                result = issue_session(db, row, 'password')
    if limited:
        raise StorageError("login_rate_limited", "登录尝试过多，请稍后重试。", 429)
    if blocked is not None:
        raise blocked
    if result is None:
        raise StorageError("invalid_credentials", "账号或密码错误。", 401)
    return result


def resolve_session(token):
    # Every authenticated request touches its session. Do not make reads wait
    # behind filesystem reconciliation and unrelated project writes.
    with auth_connection(write=True, serialize_writes=False) as db:
        ensure_schema_current(db)
        token_hash = digest(token)
        session = db.execute(
            "SELECT user_id,csrf_token,last_seen_at,expires_at,activity_at,legacy_idle_seconds FROM sessions WHERE token_hash = %s FOR UPDATE",
            (token_hash,),
        ).fetchone()
        if session is None:
            return None
        # Read the account after acquiring the session row, using READ COMMITTED.
        # Do not lock users here: account changes lock users before deleting
        # sessions, so locking in the opposite order would introduce deadlocks.
        user = db.execute(
            "SELECT id,email,role,ui_language,active FROM users WHERE id = %s",
            (session["user_id"],),
        ).fetchone()
        if user is None:
            return None
        row = {**user, **session}
        now = time.time()
        reason = session_expiry_reason(row, now, settings().idle_seconds)
        if reason:
            revoke_sessions(db, token_hash=token_hash, reason=reason, source="session", revoked_at=now)
            return None
        db.execute(
            "UPDATE sessions SET last_seen_at = %s WHERE token_hash = %s",
            (now, token_hash),
        )
        return {"user": public_user(row), "csrf_token": row["csrf_token"]}


def revoke_session(token):
    with auth_connection(write=True) as db:
        ensure_schema_current(db)
        revoke_sessions(db, token_hash=digest(token), reason="logout", source="web", revoked_at=time.time())


def update_preferences(token, csrf_token, ui_language):
    if ui_language not in ("zh-CN", "en"):
        raise StorageError("invalid_request", "认证请求格式无效。", 422)
    error, result = None, None
    with auth_connection(write=True) as db:
        ensure_schema_current(db)
        token_hash = digest(token)
        # No key changes here. KEY SHARE taken by a concurrent revocation audit
        # must remain compatible while this transaction waits for the session.
        row = db.execute(
            """SELECT users.id,users.active,sessions.csrf_token,sessions.last_seen_at,sessions.expires_at,
                sessions.activity_at,sessions.legacy_idle_seconds
            FROM sessions JOIN users ON users.id=sessions.user_id WHERE token_hash = %s
            FOR NO KEY UPDATE OF users, sessions""", (token_hash,),
        ).fetchone()
        now = time.time()
        reason = session_expiry_reason(row, now, settings().idle_seconds) if row else None
        if row is None or reason:
            if row:
                revoke_sessions(db, token_hash=token_hash, reason=reason, source="session", revoked_at=now)
            error = StorageError("authentication_required", "请登录后继续。", 401)
        elif not hmac.compare_digest(csrf_token.encode("utf-8"), row["csrf_token"].encode("ascii")):
            error = StorageError("csrf_invalid", "请求安全凭据无效，请重新登录。", 403)
        else:
            updated = db.execute(
                "UPDATE users SET ui_language = %s, updated_at = %s WHERE id = %s RETURNING ui_language",
                (ui_language, now, row["id"]),
            ).fetchone()
            result = dict(updated)
    # Commit expiry revocation before raising the response error.
    if error:
        raise error
    return result
