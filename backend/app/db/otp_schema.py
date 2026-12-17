"""Short-lived authentication challenges and their rolling abuse limits."""
from sqlalchemy import BigInteger, CheckConstraint, Column, Index, Integer, Table, Text, text
from sqlalchemy.dialects.postgresql import DOUBLE_PRECISION


TABLE_NAMES = ("auth_otp_requests", "auth_otp_captchas", "auth_otp_failures")


def define_otp_tables(metadata):
    def fingerprints():
        return (
            Column("email_hash", Text, nullable=False),
            Column("ip_hash", Text, nullable=False),
            Column("created_at", DOUBLE_PRECISION, nullable=False),
        )

    # User and actor are snapshots, including a null identity before first sign-up.
    Table(
        "auth_otp_requests", metadata,
        Column("request_id", Text, primary_key=True),
        *fingerprints(),
        Column("purpose", Text, nullable=False),
        Column("user_id", Text),
        Column("actor", Text),
        Column("version", BigInteger),
        Column("session_hash", Text),
        Column("change_target_hash", Text),
        Column("parent_request_id", Text),
        Column("state", Text, nullable=False),
        Column("code_hash", Text),
        Column("expires_at", DOUBLE_PRECISION, nullable=False),
        Column("max_errors", Integer, nullable=False),
        Column("errors", Integer, nullable=False, server_default="0"),
        CheckConstraint("state IN ('pending','active','closed') AND "
                        "(state='active')=(code_hash IS NOT NULL)", name="otp_request_state"),
        CheckConstraint("max_errors > 0 AND errors BETWEEN 0 AND max_errors AND expires_at > created_at",
                        name="otp_request_bounds"),
        Index("otp_request_outstanding", "email_hash", "purpose", unique=True,
              postgresql_where=text("state <> 'closed'")),
        Index("otp_request_email", "email_hash", "created_at"),
        Index("otp_request_ip", "ip_hash", "created_at"),
        Index("otp_request_expiry", "expires_at", postgresql_where=text("state <> 'closed'")),
        Index("otp_request_created", "created_at"),
    )
    Table(
        "auth_otp_captchas", metadata,
        Column("captcha_id", Text, primary_key=True),
        *fingerprints(),
        Column("purpose", Text, nullable=False),
        Column("answer_hash", Text),
        Index("otp_captcha_ip", "ip_hash", "created_at"),
        Index("otp_captcha_created", "created_at"),
    )
    Table(
        "auth_otp_failures", metadata,
        Column("id", Text, primary_key=True),
        *fingerprints(),
        Index("otp_failure_ip", "ip_hash", "created_at"),
        Index("otp_failure_created", "created_at"),
    )
