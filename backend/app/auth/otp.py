"""Transactional email challenges. The caller owns the issue/consume transaction."""
from contextvars import Context
import hmac
import json
import math
from pathlib import Path
import re
import secrets
import time

from fastapi import BackgroundTasks

from app.auth import captcha_media, mail_service
from app.auth.service import auth_connection, normalize_email
from app.core.config import local_config
from app.core.exceptions import StorageError
from app.db.database import DatabaseConnection, database_connection


_PURPOSES = frozenset({
    "login", "reset", "bind", "set_password", "change_password", "change_old", "change_new", "assisted",
})
_WINDOW = 900
_DAY = 86400
_BEIJING = 8 * 3600
_CAPTCHA_LIFETIME = 120
_CAPTCHA_LIMIT = 30
_FAILURE_LIMIT = 30


def now():
    return time.time()


def _unavailable():
    return StorageError("mail_unavailable", "邮箱验证暂不可用，请稍后重试。", 503)


def _invalid():
    return StorageError("otp_invalid", "验证码无效或已过期。", 400)


def _rate_limited(seconds):
    return StorageError("otp_rate_limited", "尝试次数过多，请稍后重试。", 429,
                        params={"retry_after": max(1, math.ceil(seconds))})


def _secret() -> bytes:
    values = local_config()
    location = values.get("PAPERASSIST_OTP_SECRET_FILE")
    smtp_file = values.get("PAPERASSIST_SMTP_PASSWORD_FILE")
    if not location:
        raise _unavailable()
    try:
        path = Path(location).expanduser()
        if smtp_file and path.resolve() == Path(smtp_file).expanduser().resolve():
            raise _unavailable()
        with path.open("rb") as file:
            key = file.read(4097).rstrip(b"\r\n")
    except (OSError, ValueError, RuntimeError):
        raise _unavailable() from None
    if not 32 <= len(key) <= 4096 or not key.strip():
        raise _unavailable()
    return key


def configured() -> bool:
    try:
        _secret()
    except StorageError:
        return False
    return True


def _digest(key, domain, *parts):
    # Delimit fields unambiguously and keep the different uses of this key separate.
    payload = json.dumps([domain, *parts], separators=(",", ":")).encode("utf-8")
    return hmac.digest(key, payload, "sha256").hex()


def email_hash(email):
    return _digest(_secret(), "email", normalize_email(email))


def _target(key, email, purpose, ip):
    if purpose not in _PURPOSES or re.search(r"[,;<>\x00-\x1f\x7f-\x9f]", email):
        raise _invalid()
    try:
        email = normalize_email(email)
    except ValueError:
        raise _invalid() from None
    if not mail_service.is_mailbox(email):
        raise _invalid()
    return email, _digest(key, "email", email), _digest(key, "ip", ip)


def _lock(db, fingerprint):
    # Serialize rolling counts even on connections without the application write lock.
    db.execute("""SELECT pg_catalog.pg_advisory_xact_lock(
                  pg_catalog.hashtextextended(current_schema() || ':otp:' || %s, 0))""", (fingerprint,))


def _window_wait(db, table, client, limit, stamp):
    row = db.execute(
        f"""SELECT created_at FROM {table} WHERE ip_hash=%s AND created_at>%s
            ORDER BY created_at DESC OFFSET %s LIMIT 1""",
        (client, stamp - _WINDOW, limit - 1),
    ).fetchone()
    return row["created_at"] + _WINDOW - stamp if row else 0


def _captcha_answer():
    return "".join(secrets.choice("123456789") for _ in range(5))


def captcha(email: str, purpose: str, ip: str) -> dict:
    key = _secret()
    _, target, client = _target(key, email, purpose, ip)
    identifier = secrets.token_urlsafe(24)
    answer = _captcha_answer()
    with auth_connection(write=True, serialize_writes=False) as db:
        _lock(db, client)
        stamp = now()
        wait = _window_wait(db, "auth_otp_captchas", client, _CAPTCHA_LIMIT, stamp)
        if wait > 0:
            raise _rate_limited(wait)
        db.execute("DELETE FROM auth_otp_captchas WHERE created_at<=%s", (stamp - _WINDOW,))
        db.execute("""UPDATE auth_otp_captchas SET answer_hash=NULL
                      WHERE created_at<=%s AND answer_hash IS NOT NULL""", (stamp - _CAPTCHA_LIFETIME,))
        db.execute(
            """INSERT INTO auth_otp_captchas (captcha_id,email_hash,ip_hash,created_at,purpose,answer_hash)
               VALUES (%s,%s,%s,%s,%s,%s)""",
            (identifier, target, client, stamp, purpose, _digest(key, "captcha", identifier, answer)),
        )
    return {"captcha_id": identifier, "image": captcha_media.image_url(answer),
            "audio": captcha_media.audio_url(answer)}


def _use_captcha(config, key, identifier, answer, target, client, purpose):
    # A wrong answer must commit even if issuing a new address code rolls back an
    # old address proof. Use a short independent transaction, locking just this row.
    with database_connection(write=True, config=config, serialize_writes=False, capture=True) as db:
        row = db.execute("""SELECT answer_hash,created_at FROM auth_otp_captchas
                            WHERE captcha_id=%s AND email_hash=%s AND ip_hash=%s AND purpose=%s
                            AND answer_hash IS NOT NULL FOR UPDATE""",
                         (identifier, target, client, purpose)).fetchone()
        if not row:
            return False
        db.execute("UPDATE auth_otp_captchas SET answer_hash=NULL WHERE captcha_id=%s", (identifier,))
        return row["created_at"] + _CAPTCHA_LIFETIME > now() and hmac.compare_digest(
            row["answer_hash"], _digest(key, "captcha", identifier, answer),
        )


def _check_issue_limits(db, key, target, client, purpose, policy, stamp, captcha_id, captcha_answer):
    start = (stamp + _BEIJING) // _DAY * _DAY - _BEIJING
    since = min(start, stamp - _WINDOW, stamp - policy["cooldown"])
    attempts = [row["created_at"] for row in db.execute(
        """SELECT created_at FROM auth_otp_requests WHERE email_hash=%s AND created_at>=%s
           ORDER BY created_at DESC""", (target, since))]
    addresses = [row["created_at"] for row in db.execute(
        """SELECT created_at FROM auth_otp_requests WHERE ip_hash=%s AND created_at>%s
           ORDER BY created_at DESC""", (client, stamp - _WINDOW))]
    retry = attempts[0] + policy["cooldown"] - stamp if attempts else 0
    if sum(t >= start for t in attempts) >= policy["daily_limit"]:
        retry = max(retry, start + _DAY - stamp)
    if len(addresses) >= policy["ip_limit"]:
        retry = max(retry, addresses[policy["ip_limit"] - 1] + _WINDOW - stamp)
    if retry > 0:
        raise _rate_limited(retry)
    challenge = (sum(t > stamp - _WINDOW for t in attempts) + 1 >= policy["email_captcha"]
                 or sum(t > stamp - 600 for t in addresses) + 1 >= policy["ip_captcha"])
    if challenge and not (captcha_id and re.fullmatch(r"[A-Za-z0-9_-]{32}", captcha_id) and Context().run(
            _use_captcha, db.config, key, captcha_id, captcha_answer, target, client, purpose)):
        raise StorageError("captcha_required", "请完成图形验证。", 403)


def issue(db: DatabaseConnection, background: BackgroundTasks, *, email, purpose, ip, language,
          context, deliver=True, captcha_id=None, captcha_answer=None) -> dict:
    """Reserve immediately, including indistinguishable reservations for suppressed mail."""
    key = _secret()
    email, target, client = _target(key, email, purpose, ip)
    if not mail_service.available():
        raise _unavailable()
    _lock(db, client)
    _lock(db, target)
    policy = mail_service.policy(db)
    stamp = now()
    _check_issue_limits(db, key, target, client, purpose, policy, stamp, captcha_id, captcha_answer)
    identifier = secrets.token_urlsafe(24)
    db.execute("DELETE FROM auth_otp_requests WHERE created_at<=%s", (stamp - _DAY,))
    db.execute("""UPDATE auth_otp_requests SET state='closed',code_hash=NULL
                  WHERE state <> 'closed' AND (expires_at<=%s OR (email_hash=%s AND purpose=%s))""",
               (stamp, target, purpose))
    db.execute(
        """INSERT INTO auth_otp_requests
           (request_id,email_hash,ip_hash,created_at,purpose,user_id,version,session_hash,actor,
            state,expires_at,max_errors)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,'pending',%s,%s)""",
        (identifier, target, client, stamp, purpose, context.get("user_id"), context.get("version"),
         context.get("session"), context.get("actor"), stamp + policy["ttl"], policy["max_errors"]),
    )
    # FastAPI runs this after the response. Never inherit a user's write session.
    background.add_task(Context().run, _dispatch, db.config, identifier, email, language, deliver)
    return {"request_id": identifier, "retry_after": policy["cooldown"]}


def _code_hash(key, row, code):
    return _digest(key, "otp", row["request_id"], row["email_hash"], row["purpose"], row["user_id"],
                   row["version"], row["session_hash"], row["actor"], row["change_target_hash"],
                   row["parent_request_id"], code)


def _current(db, row):
    # The login transaction separately rechecks whether a new address is still unowned.
    if row["user_id"] is None:
        return row["version"] is None
    return db.execute("""SELECT 1 FROM users WHERE id=%s AND auth_version=%s
                         AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id=users.id)""",
                      (row["user_id"], row["version"])).fetchone() is not None


def _dispatch(config, identifier, email, language, deliver):
    with database_connection(config=config) as db:
        row = db.execute("""SELECT * FROM auth_otp_requests
                            WHERE request_id=%s AND state='pending'""", (identifier,)).fetchone()
        if not row:
            return
        deliver = deliver and _current(db, row)
    digest = None
    if deliver and row["expires_at"] > now():
        try:
            key = _secret()
            if hmac.compare_digest(_digest(key, "email", email), row["email_hash"]):
                code = f"{secrets.randbelow(1_000_000):06d}"
                accepted = mail_service.send_code(
                    email=email, purpose=row["purpose"], language=language, code=code,
                    ttl=max(1, math.ceil(row["expires_at"] - now())), request_id=identifier,
                )
                if accepted is True:
                    digest = _code_hash(key, row, code)
        except Exception:
            # Provider exceptions can contain the address, credentials or full body.
            # The mail service owns redacted diagnostics; an unknown result fails closed.
            digest = None
    with database_connection(write=True, config=config) as db:
        if row["expires_at"] <= now() or not _current(db, row):
            digest = None
        db.execute("""UPDATE auth_otp_requests SET state=%s,code_hash=%s
                      WHERE request_id=%s AND state='pending'""",
                   ("active" if digest else "closed", digest, identifier))


def consume(db: DatabaseConnection, *, request_id, code, email, purpose, ip) -> tuple[dict | None, StorageError | None]:
    """Raise the returned error *after* commit. Successful consumption is rollbackable."""
    try:
        key = _secret()
        _, target, client = _target(key, email, purpose, ip)
    except StorageError as error:
        return None, error
    _lock(db, client)
    stamp = now()
    wait = _window_wait(db, "auth_otp_failures", client, _FAILURE_LIMIT, stamp)
    if wait > 0:
        return None, _rate_limited(wait)
    row = db.execute(
        """SELECT * FROM auth_otp_requests WHERE request_id=%s AND email_hash=%s
           AND purpose=%s AND state='active' FOR UPDATE""", (request_id, target, purpose),
    ).fetchone()
    if row:
        valid = hmac.compare_digest(row["code_hash"], _code_hash(key, row, code))
        expired = row["expires_at"] <= now() or not _current(db, row)
        errors = row["errors"] + int(not valid and not expired)
        if valid or expired or errors >= row["max_errors"]:
            db.execute("""UPDATE auth_otp_requests SET state='closed',code_hash=NULL,errors=%s
                          WHERE request_id=%s""", (errors, request_id))
            if valid and not expired:
                return dict(user_id=row["user_id"], version=row["version"],
                            session=row["session_hash"], actor=row["actor"]), None
        else:
            db.execute("UPDATE auth_otp_requests SET errors=%s WHERE request_id=%s", (errors, request_id))
    db.execute("DELETE FROM auth_otp_failures WHERE created_at<=%s", (stamp - _WINDOW,))
    db.execute("""INSERT INTO auth_otp_failures (id,email_hash,ip_hash,created_at)
                  VALUES (%s,%s,%s,%s)""", (secrets.token_urlsafe(24), target, client, stamp))
    return None, _invalid()


def claim_address(db: DatabaseConnection, user_id, email, *, releasing=False):
    """Keep anonymous attempts with this verified owner, even after a later rebind."""
    target = email_hash(email)
    db.execute("""UPDATE auth_otp_requests SET user_id=%s,state='closed',code_hash=NULL
                  WHERE user_id IS NULL AND email_hash=%s""", (user_id, target))
    db.execute("""UPDATE mail_delivery_events SET user_id=%s
                  WHERE user_id IS NULL AND email_hash=%s""", (user_id, target))
    if releasing:
        db.execute('DELETE FROM auth_otp_captchas WHERE email_hash=%s', (target,))
        db.execute('DELETE FROM auth_otp_failures WHERE email_hash=%s', (target,))


def erase(db: DatabaseConnection, user_id, email):
    """Erase linked records even when the current secret is no longer available."""
    # A previous, unconfirmed change target can belong to someone else now.
    # Match only anonymous rows by address and only for the account's current address.
    target = None
    if email:
        try:
            target = email_hash(email)
        except (StorageError, ValueError):
            pass
    db.execute("""DELETE FROM mail_delivery_events WHERE user_id=%s OR actor_user_id=%s
                  OR (user_id IS NULL AND email_hash=%s) OR request_id IN
                    (SELECT request_id FROM auth_otp_requests WHERE user_id=%s OR actor=%s)""",
               (user_id, user_id, target, user_id, user_id))
    db.execute("""DELETE FROM auth_otp_requests WHERE user_id=%s OR actor=%s
                  OR (user_id IS NULL AND email_hash=%s)""", (user_id, user_id, target))
    if target:
        db.execute("DELETE FROM auth_otp_captchas WHERE email_hash=%s", (target,))
        db.execute("DELETE FROM auth_otp_failures WHERE email_hash=%s", (target,))
