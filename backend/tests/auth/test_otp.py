"""PostgreSQL integration tests for email challenges. All sends stay in memory."""
import asyncio
from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Barrier, Event

import pytest
from fastapi import BackgroundTasks

from app.core.exceptions import StorageError
from app.db.database import database_connection

EMAIL, IP = "otp@example.test", "192.0.2.4"
CONTEXT = dict(user_id="member", version=7, actor="operator", session="a" * 64)


def test_otp_storage_contains_only_fingerprints():
    with database_connection() as db:
        rows = db.execute(
            """SELECT table_name, column_name FROM information_schema.columns
               WHERE table_schema = current_schema() AND table_name LIKE 'auth_otp_%%'"""
        ).fetchall()
    assert {row["table_name"] for row in rows} == {
        "auth_otp_requests", "auth_otp_captchas", "auth_otp_failures",
    }
    assert not {row["column_name"] for row in rows}.intersection(
        {"email", "code", "captcha_answer", "ip", "session", "password"},
    )


@pytest.fixture
def clock(monkeypatch, tmp_path):
    from app.auth import mail_service, otp
    key = tmp_path / "otp.key"
    key.write_bytes(b"isolated-test-key-only-no-smtp-123456789")
    monkeypatch.setenv("PAPERASSIST_OTP_SECRET_FILE", str(key))
    stamp = [datetime(2026, 12, 17, 6, tzinfo=timezone.utc).timestamp()]
    monkeypatch.setattr(otp, "now", lambda: stamp[0])
    monkeypatch.setattr(mail_service, "available", lambda: True)
    received = {}

    def capture(**payload):
        received[payload["request_id"]] = payload
        return True

    monkeypatch.setattr(mail_service, "send_code", capture)
    with database_connection(write=True) as db:
        db.execute("""INSERT INTO users
                      (id,email,role,auth_version,active,created_at,updated_at)
                      VALUES (%s,%s,'customer',7,true,1,1)""", (CONTEXT["user_id"], EMAIL))
    return stamp, received


def reserve(email=EMAIL, purpose="login", ip=IP, **kwargs):
    from app.auth import otp
    background = BackgroundTasks()
    with database_connection(write=True, serialize_writes=False) as db:
        result = otp.issue(db, background, email=email, purpose=purpose, ip=ip,
                           context=CONTEXT, language="en", **kwargs)
    return result, background


def request(*args, **kwargs):
    result, background = reserve(*args, **kwargs)
    asyncio.run(background())
    return result["request_id"]


def submit(identifier, code, email=EMAIL, purpose="login", ip=IP):
    from app.auth import otp
    with database_connection(write=True, serialize_writes=False) as db:
        return otp.consume(db, request_id=identifier, code=code, email=email, purpose=purpose, ip=ip)


def rejected(*args, **kwargs):
    context, error = submit(*args, **kwargs)
    assert context is None and error.status == 400 and error.code == "otp_invalid"


def test_issue_then_consume_after_commit(clock, monkeypatch):
    from app.auth import otp
    stamp, received = clock
    monkeypatch.setattr(otp.secrets, "randbelow", lambda bound: 42)
    result, background = reserve(" OTP@EXAMPLE.TEST ")
    identifier = result["request_id"]
    assert result == {"request_id": identifier, "retry_after": 60}
    assert not received
    rejected(identifier, "000042")
    asyncio.run(background())
    assert received[identifier] == dict(email=EMAIL, language="en", purpose="login",
                                       code="000042", request_id=identifier, ttl=300)
    with database_connection() as db:
        row = db.execute("SELECT * FROM auth_otp_requests").fetchone()
        assert row["email_hash"] == otp.email_hash(EMAIL)
        assert len(row["code_hash"]) == 64 and EMAIL not in str(row) and IP not in str(row)
    rejected(identifier, "000042", purpose="reset")
    rejected(identifier, "000042", email="other@example.test")
    stamp[0] += 299
    with pytest.raises(RuntimeError):
        with database_connection(write=True) as db:
            assert otp.consume(db, request_id=identifier, code="000042",
                               email=EMAIL, purpose="login", ip=IP) == (CONTEXT, None)
            raise RuntimeError("business transaction rolled back")
    assert submit(identifier, "000042") == (CONTEXT, None)
    rejected(identifier, "000042")


def test_expiration_and_five_failures_survive_policy_update(clock, monkeypatch):
    from app.auth import mail_service
    stamp, received = clock
    first = request()
    stamp[0] += 60
    second = request(purpose="reset")
    previous = mail_service.policy
    monkeypatch.setattr(mail_service, "policy", lambda db: {**previous(db), "max_errors": 10, "ttl": 600})
    for _ in range(5):
        rejected(second, "invalid", purpose="reset")
    rejected(second, received[second]["code"], purpose="reset")
    stamp[0] += 240
    rejected(first, received[first]["code"])
    with database_connection() as db:
        rows = list(db.execute("SELECT state, code_hash, errors FROM auth_otp_requests ORDER BY created_at"))
        assert [row["errors"] for row in rows] == [0, 5]
        assert all(row["state"] == "closed" and row["code_hash"] is None for row in rows)


def test_cross_purpose_cooldown_and_resend(clock):
    stamp, received = clock
    first = request()
    stamp[0] += 59
    with pytest.raises(StorageError) as caught:
        request(EMAIL.upper(), purpose="reset")
    assert caught.value.code == "otp_rate_limited" and caught.value.params == {"retry_after": 1}
    stamp[0] += 1
    other = request(purpose="reset")
    stamp[0] += 60
    latest = request()
    rejected(first, received[first]["code"])
    assert submit(other, received[other]["code"], purpose="reset") == (CONTEXT, None)
    assert submit(latest, received[latest]["code"]) == (CONTEXT, None)


def test_concurrent_issue_and_consume(clock):
    barrier = Barrier(2)

    def simultaneous_issue(_):
        barrier.wait(timeout=10)
        try:
            return request()
        except StorageError as exc:
            return exc.code

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(simultaneous_issue, range(2)))
        assert results.count("otp_rate_limited") == 1
        identifier, = clock[1]

        def simultaneous_submit(i):
            barrier.wait(timeout=10)
            return submit(identifier, clock[1][identifier]["code"], ip=f"192.0.2.{i}")

        attempts = list(pool.map(simultaneous_submit, [10, 11]))
        assert attempts.count((CONTEXT, None)) == 1
        assert [err.code for _, err in attempts if err] == ["otp_invalid"]


def test_late_smtp_completion_cannot_reactivate_superseded_request(clock, monkeypatch):
    from app.auth import mail_service
    stamp, received = clock
    first, background = reserve()
    entered, release = Event(), Event()
    capture = mail_service.send_code

    def delayed(**payload):
        if payload["request_id"] == first["request_id"]:
            entered.set()
            assert release.wait(timeout=10)
        return capture(**payload)

    monkeypatch.setattr(mail_service, "send_code", delayed)
    with ThreadPoolExecutor(1) as pool:
        sending = pool.submit(asyncio.run, background())
        try:
            assert entered.wait(timeout=10)
            stamp[0] += 60
            current = request()
        finally:
            release.set()
        sending.result()
    previous = first["request_id"]
    rejected(previous, received[previous]["code"])
    assert submit(current, received[current]["code"]) == (CONTEXT, None)


def test_day_limit_and_beijing_midnight(clock):
    stamp, _ = clock
    # 22:12 Beijing. Space requests to stay below the rolling captcha thresholds.
    stamp[0] = datetime(2026, 12, 17, 14, 12, tzinfo=timezone.utc).timestamp()
    for _ in range(20):
        request(deliver=False)
        stamp[0] += 300
    with pytest.raises(StorageError) as caught:
        request()
    assert caught.value.status == 429 and caught.value.params == {"retry_after": 480}
    stamp[0] += 480
    assert request()


def test_captcha_bound_one_use_and_refresh(clock, monkeypatch):
    from app.auth import otp
    stamp, _ = clock
    monkeypatch.setattr(otp, "_captcha_answer", lambda: "12635")
    for _ in range(3):
        request()
        stamp[0] += 60

    def expect_challenge(**kwargs):
        with pytest.raises(StorageError) as exc:
            request(**kwargs)
        assert exc.value.code == "captcha_required" and exc.value.status == 403

    expect_challenge()
    expect_challenge(captcha_id="invalid\x00", captcha_answer="12345")
    challenge = otp.captcha(EMAIL, "login", IP)
    assert challenge["image"].startswith("data:image/png;base64,")
    assert b64decode(challenge["audio"].split(",")[1]).startswith(b"RIFF")
    expect_challenge(captcha_id=challenge["captcha_id"], captcha_answer="11111")
    expect_challenge(captcha_id=challenge["captcha_id"], captcha_answer="12635")
    for email, purpose, ip in [(EMAIL, "reset", IP), ("other@example.test", "login", IP), (EMAIL, "login", "::1")]:
        wrong = otp.captcha(email, purpose, ip)
        expect_challenge(captcha_id=wrong["captcha_id"], captcha_answer="12635")
    expired = otp.captcha(EMAIL, "login", IP)
    stamp[0] += 120
    expect_challenge(captcha_id=expired["captcha_id"], captcha_answer="12635")
    fresh = otp.captcha(EMAIL, "login", IP)
    assert request(captcha_id=fresh["captcha_id"], captcha_answer="12635")
    stamp[0] += 60
    expect_challenge(captcha_id=fresh["captcha_id"], captcha_answer="12635")
    with database_connection() as db:
        assert db.execute("SELECT count(*) AS n FROM auth_otp_requests").fetchone()["n"] == 4


def test_ip_challenge_hard_cap_and_independent_attempt_limits(clock, monkeypatch):
    from app.auth import mail_service, otp
    stamp, _ = clock
    monkeypatch.setattr(otp, "_captcha_answer", lambda: "11111")
    previous = mail_service.policy
    monkeypatch.setattr(mail_service, "policy", lambda db: {**previous(db), "ip_limit": 6})
    for i in range(5):
        request(f"{i}@example.test")
    with pytest.raises(StorageError) as caught:
        request()
    assert caught.value.code == "captcha_required"
    challenge = otp.captcha(EMAIL, "login", IP)
    request(captcha_id=challenge["captcha_id"], captcha_answer="11111")
    for _ in range(29):
        otp.captcha(EMAIL, "login", IP)
    with pytest.raises(StorageError) as caught:
        otp.captcha(EMAIL, "login", IP)
    assert caught.value.status == 429
    stamp[0] += 61
    with pytest.raises(StorageError) as caught:
        request(captcha_id=challenge["captcha_id"], captcha_answer="11111")
    assert caught.value.status == 429 and caught.value.params == {"retry_after": 839}
    for _ in range(30):
        rejected("unknown", "111111")
    assert submit("unknown", "111111")[1].status == 429
    stamp[0] += 900
    assert request()
    rejected("unknown", "111111")


def test_unconfigured_suppressed_and_failed_delivery(clock, monkeypatch, caplog):
    from app.auth import mail_service, otp
    stamp, received = clock
    with monkeypatch.context() as patch:
        patch.setenv("PAPERASSIST_OTP_SECRET_FILE", "")
        assert not otp.configured()
        with pytest.raises(StorageError) as caught:
            request()
        assert caught.value.code == "mail_unavailable"
    with monkeypatch.context() as patch:
        patch.setattr(mail_service, "available", lambda: False)
        with pytest.raises(StorageError) as caught:
            request()
        assert caught.value.code == "mail_unavailable"
    hidden = request(deliver=False)
    rejected(hidden, "000000")
    assert not received

    def broken(**payload):
        received[payload["request_id"]] = payload
        raise RuntimeError("smtp leaked " + payload["code"])

    monkeypatch.setattr(mail_service, "send_code", broken)
    stamp[0] += 60
    failed = request()
    rejected(failed, received[failed]["code"])
    assert "smtp leaked" not in caplog.text and EMAIL not in caplog.text
    with database_connection() as db:
        rows = list(db.execute("SELECT state, code_hash FROM auth_otp_requests"))
        assert len(rows) == 2 and all(r["state"] == "closed" and not r["code_hash"] for r in rows)


def test_erase_while_queued(clock):
    from app.auth import otp
    result, background = reserve()
    otp.captcha(EMAIL, "login", IP)
    rejected(result["request_id"], "111111")
    with database_connection(write=True) as db:
        db.execute("""INSERT INTO mail_delivery_events
            (request_id, email_hash, recipient_mask, purpose, language, is_test, revision, status)
            VALUES (%s,%s,'o***','login','en',false,0,'pending')""",
            (result["request_id"], otp.email_hash(EMAIL)))
        otp.erase(db, "member", EMAIL)
    asyncio.run(background())
    assert not clock[1]
    with database_connection() as db:
        for table in ("auth_otp_requests", "auth_otp_captchas", "auth_otp_failures", "mail_delivery_events"):
            assert not list(db.execute(f"SELECT * FROM {table}"))


def test_erasing_a_previous_change_request_preserves_unrelated_accounts(clock, monkeypatch):
    from app.auth import otp
    target = "unrelated@example.test"
    prior = request(target, purpose="change_new")
    clock[0][0] += 60
    later = request(target)
    otp.captcha(target, "login", IP)
    with database_connection(write=True) as db:
        db.execute("UPDATE auth_otp_requests SET user_id='unrelated' WHERE request_id=%s", (later,))
        db.execute("""INSERT INTO mail_delivery_events
            (request_id,user_id,email_hash,recipient_mask,purpose,language,is_test,revision,status)
            VALUES (%s,'unrelated',%s,'u***','login','en',false,0,'accepted')""",
            (later, otp.email_hash(target)))
        monkeypatch.setenv("PAPERASSIST_OTP_SECRET_FILE", "")
        otp.erase(db, "member", EMAIL)
        assert not db.execute("SELECT 1 FROM auth_otp_requests WHERE request_id=%s", (prior,)).fetchone()
        assert db.execute("SELECT 1 FROM auth_otp_requests WHERE request_id=%s", (later,)).fetchone()
        assert db.execute("SELECT 1 FROM mail_delivery_events WHERE request_id=%s", (later,)).fetchone()
        assert db.execute("SELECT 1 FROM auth_otp_captchas").fetchone()


def test_changed_account_version_blocks_delayed_delivery_and_activation(clock, monkeypatch):
    from app.auth import mail_service
    stamp, received = clock

    def invalidate():
        with database_connection(write=True) as db:
            db.execute("UPDATE users SET auth_version=auth_version+1 WHERE id='member'")

    capture = mail_service.send_code

    def interrupted(**payload):
        invalidate()
        return capture(**payload)

    live = request()
    stamp[0] += 60
    queued, background = reserve(purpose="reset")
    stamp[0] += 60
    monkeypatch.setattr(mail_service, "send_code", interrupted)
    delayed = request(purpose="bind")
    asyncio.run(background())
    assert queued["request_id"] not in received
    rejected(delayed, received[delayed]["code"], purpose="bind")
    rejected(live, received[live]["code"])


def test_independent_secret_and_single_recipient(clock, monkeypatch):
    from app.auth import otp
    from app.core.config import local_config
    for address in ("friend;other@example.test", "friend,other@example.test", EMAIL + "\r\n"):
        with pytest.raises(StorageError):
            request(address)
    monkeypatch.setenv("PAPERASSIST_SMTP_PASSWORD_FILE", local_config()["PAPERASSIST_OTP_SECRET_FILE"])
    assert not otp.configured()
