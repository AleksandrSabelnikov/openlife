"""Six-digit e-mail OTP: issue, delivery and one-time verification.

Limits (per e-mail address and purpose):
  * code TTL: 15 minutes, max 5 verification attempts per code;
  * a new code can be requested no earlier than 60 seconds after the last one;
  * no more than 5 codes per hour;
  * no more than 10 verification attempts per 15 minutes.

The code is stored only as a SHA-256 digest and never logged.
"""

import logging
import secrets
from datetime import timedelta
from time import monotonic

from fastapi import HTTPException
from sqlalchemy import func, select, text, update
from sqlalchemy.orm import Session

from .auth import digest
from .config import settings
from .mail import configured as mail_configured
from .mail import send_code
from .models import EmailOtp, User, now

OTP_TTL = timedelta(minutes=15)
OTP_RESEND = timedelta(seconds=60)
OTP_MAX_ATTEMPTS = 5
OTP_HOURLY_LIMIT = 5
OTP_VERIFY_WINDOW = timedelta(minutes=15)
OTP_VERIFY_LIMIT = 10
CODE_DIGITS = 6


def _active_rows(session: Session, email: str, purpose: str):
    return select(EmailOtp).where(
        EmailOtp.email == email.casefold(),
        EmailOtp.purpose == purpose,
        EmailOtp.used_at.is_(None),
        EmailOtp.expires_at > now(),
    )


def issue(session: Session, email: str, purpose: str) -> str | None:
    """Create a code, deliver it by e-mail.

    Returns the code only in self-hosted mode (no SMTP), so local test stacks
    stay usable; with SMTP configured the answer is always an empty 202.
    """
    started = monotonic()
    if not mail_configured() and not settings().test_auth:
        raise HTTPException(503, "otp_send_failed")
    stamped = now()
    since_hour = stamped - timedelta(hours=1)
    # A missing OTP row cannot be locked via FOR UPDATE. Serialize the first
    # issue too, using a transaction-scoped lock without storing the address.
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
        {"k": "otp:" + purpose + ":" + email.casefold()},
    )
    if settings().deployment_mode == "cloud":
        session.execute(text("SELECT pg_advisory_xact_lock(83010117)"))
        if (
            session.scalar(select(func.count()).select_from(EmailOtp).where(EmailOtp.created_at > since_hour))
            >= settings().cloud_otp_hourly
        ):
            raise HTTPException(429, "otp_rate_limited")
    count = session.scalar(
        select(func.count())
        .select_from(EmailOtp)
        .where(
            EmailOtp.email == email.casefold(),
            EmailOtp.purpose == purpose,
            EmailOtp.created_at > since_hour,
        )
    )
    if count and count >= OTP_HOURLY_LIMIT:
        raise HTTPException(429, "otp_rate_limited")
    latest = session.scalar(
        select(EmailOtp)
        .where(EmailOtp.email == email.casefold(), EmailOtp.purpose == purpose)
        .order_by(EmailOtp.created_at.desc())
        .limit(1)
    )
    if latest is not None and latest.created_at > stamped - OTP_RESEND:
        raise HTTPException(429, "otp_resend_limited")
    # A reset code is useless without an account; do not issue (or e-mail) for
    # unknown addresses so the endpoint cannot be used for enumeration.
    if purpose == "reset":
        user = session.scalar(select(User).where(User.email == email.casefold()))
        if user is None:
            return None
    session.execute(
        update(EmailOtp)
        .where(
            EmailOtp.email == email.casefold(),
            EmailOtp.purpose == purpose,
            EmailOtp.used_at.is_(None),
        )
        .values(used_at=stamped)
    )
    code = f"{secrets.randbelow(10**CODE_DIGITS):0{CODE_DIGITS}d}"
    row = EmailOtp(
        email=email.casefold(),
        purpose=purpose,
        code_hash=digest(code),
        created_at=stamped,
        expires_at=stamped + OTP_TTL,
    )
    session.add(row)
    session.flush()
    if mail_configured():
        smtp_started = monotonic()
        outcome = "failed"
        try:
            send_code(email.casefold(), code, purpose, int(OTP_TTL.total_seconds() // 60))
            outcome = "accepted"
        except (OSError, ValueError):
            session.rollback()
            raise HTTPException(502, "otp_send_failed") from None
        finally:
            end = monotonic()
            logging.getLogger("uvicorn.error").info(
                "otp_delivery purpose=%s outcome=%s smtp_ms=%.0f total_ms=%.0f",
                purpose,
                outcome,
                (end - smtp_started) * 1000,
                (end - started) * 1000,
            )
        return None
    return code


def verify(session: Session, email: str, purpose: str, code: str) -> EmailOtp:
    """Check the code against the newest active challenge; consume on success.

    Failed attempts are recorded irrevocably; the response never distinguishes
    "no code" from "wrong code" beyond the fixed otp_invalid detail.
    """
    stamped = now()
    code = "".join(str(code).split())
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
        {"k": "otp:" + purpose + ":" + email.casefold()},
    )
    window_attempts = session.scalar(
        select(func.coalesce(func.sum(EmailOtp.attempts), 0)).where(
            EmailOtp.email == email.casefold(),
            EmailOtp.purpose == purpose,
            EmailOtp.created_at > stamped - OTP_VERIFY_WINDOW,
        )
    )
    if window_attempts and window_attempts >= OTP_VERIFY_LIMIT:
        raise HTTPException(429, "otp_rate_limited")
    row = session.scalar(
        _active_rows(session, email, purpose).order_by(EmailOtp.created_at.desc()).limit(1).with_for_update()
    )
    if row is None:
        raise HTTPException(409, "otp_invalid")
    if row.attempts >= OTP_MAX_ATTEMPTS:
        raise HTTPException(409, "otp_limit")
    if len(code) != CODE_DIGITS or not code.isdigit():
        row.attempts += 1
        session.flush()
        raise HTTPException(409, "otp_invalid")
    if secrets.compare_digest(digest(code), row.code_hash):
        row.used_at = stamped
        return row
    row.attempts += 1
    session.flush()
    raise HTTPException(409, "otp_invalid")
