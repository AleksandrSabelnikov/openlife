"""E-mail OTP: code issuance, one-time verification and rate limits.

Runs against the disposable loopback stack, which has no SMTP configured:
codes are returned in the response body only with OPENLIFE_TEST_AUTH enabled, so the
full verify path is covered without a real mail channel.
"""

import os
import re
from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from openlife.api import app
from openlife.db import engine
from openlife.models import EmailOtp, now
from openlife.otp import digest

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        os.getenv("OPENLIFE_INTEGRATION") != "1", reason="requires a dedicated test DB, Redis and S3"
    ),
]


def register(client, email, password, **extra):
    return client.post("/api/v1/auth/register", json={"email": email, "password": password, **extra})


def other_than(code):
    return "000000" if code != "000000" else "000001"


def test_register_with_code_is_one_shot():
    client = TestClient(app)
    password = "long-enough-password-123"
    first = f"{uuid4().hex}@example.test"
    # Self-hosted stack: legacy registration without a code still works.
    assert register(client, first, password).status_code == 201
    second = f"{uuid4().hex}@example.test"
    sent = client.post("/api/v1/auth/otp", json={"email": second, "purpose": "register"})
    assert sent.status_code == 202, sent.text
    code = sent.json()["code"]
    assert re.fullmatch(r"\d{6}", code)
    # A wrong code is rejected and the account is not created.
    wrong = register(client, second, password, email_otp=other_than(code))
    assert wrong.status_code == 409
    assert wrong.json()["detail"] == "otp_invalid"
    ok = register(client, second, password, email_otp=code)
    assert ok.status_code == 201, ok.text
    # The consumed code cannot register a different account either.
    assert register(client, f"{uuid4().hex}@example.test", password, email_otp=code).status_code == 409


def test_otp_resend_and_attempt_limits():
    client = TestClient(app)
    email, password = f"{uuid4().hex}@example.test", "long-enough-password-123"
    first = client.post("/api/v1/auth/otp", json={"email": email, "purpose": "register"})
    assert first.status_code == 202, first.text
    code = first.json()["code"]
    again = client.post("/api/v1/auth/otp", json={"email": email, "purpose": "register"})
    assert again.status_code == 429
    assert again.json()["detail"] == "otp_resend_limited"
    for _ in range(5):
        resp = register(client, email, password, email_otp=other_than(code))
        assert resp.status_code == 409, resp.text
    blocked = register(client, email, password, email_otp=other_than(code))
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "otp_limit"


def test_otp_hourly_limit():
    client = TestClient(app)
    email = f"{uuid4().hex}@example.test"
    with Session(engine()) as session, session.begin():
        for i in range(5):
            session.add(
                EmailOtp(
                    email=email,
                    purpose="register",
                    code_hash=digest(str(i)),
                    created_at=now() - timedelta(minutes=5 * i),
                    expires_at=now() + timedelta(minutes=5),
                )
            )
    resp = client.post("/api/v1/auth/otp", json={"email": email, "purpose": "register"})
    assert resp.status_code == 429
    assert resp.json()["detail"] == "otp_rate_limited"


def test_expired_code_and_concurrent_first_issue():
    from concurrent.futures import ThreadPoolExecutor

    c = TestClient(app)
    email = f"{uuid4().hex}@example.test"

    def issue(_):
        return c.post("/api/v1/auth/otp", json={"email": email, "purpose": "register"})

    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(issue, range(2)))
    assert sorted(r.status_code for r in replies) == [202, 429]
    with Session(engine()) as db, db.begin():
        db.query(EmailOtp).filter(EmailOtp.email == email).one().expires_at = now() - timedelta(seconds=1)
    code = next(r for r in replies if r.status_code == 202).json()["code"]
    assert register(c, email, "test-password-for-expiry", email_otp=code).status_code == 409


def test_reset_verification_precedes_password_change():
    client = TestClient(app)
    email, password = f"{uuid4().hex}@example.test", "existing-password-123"
    result = register(client, email, password)
    assert result.status_code == 201
    headers = {"Authorization": f"Bearer {result.json()['access_token']}"}
    assert not client.get("/api/v1/settings/profile", headers=headers).json()["is_admin"]
    code = client.post("/api/v1/auth/otp", json={"email": email, "purpose": "reset"}).json()["code"]
    verify_url = "/api/v1/auth/reset/verify"
    assert client.post(verify_url, json={"email": email, "code": other_than(code)}).status_code == 409
    challenge = {"email": email, "code": code}
    verified = client.post(verify_url, json=challenge)
    assert verified.status_code == 200
    assert client.post(verify_url, json=challenge).status_code == 409
    assert client.post("/api/v1/auth/login", json={"email": email, "password": password}).status_code == 200
    change = {"token": verified.json()["reset_token"], "password": "replacement-password-456"}
    assert client.post("/api/v1/auth/reset", json=change).status_code == 200
    assert client.get("/api/v1/settings/profile", headers=headers).status_code == 401
    assert client.post("/api/v1/auth/reset", json=change).status_code == 409


def test_unverified_code_cannot_set_password():
    client = TestClient(app)
    resp = client.post("/api/v1/auth/reset", json={"token": "123456", "password": "replacement-password"})
    assert resp.status_code == 422


def test_local_accounts_without_mail(monkeypatch):
    from openlife.config import settings

    monkeypatch.setattr(settings(), "test_auth", False)
    monkeypatch.setattr(settings(), "smtp_host", None)
    client = TestClient(app)
    email = f"{uuid4().hex}@example.test"
    assert register(client, email, "long-enough-password").status_code == 422
    login = "Тест_" + uuid4().hex[:12]
    credentials = {"username": login, "password": "long-enough-password"}
    created = client.post("/api/v1/auth/register", json=credentials)
    assert created.status_code == 201
    headers = {"Authorization": f"Bearer {created.json()['access_token']}"}
    profile = client.get("/api/v1/settings/profile", headers=headers).json()
    assert profile["email_verified"] is False
    credentials["username"] = login.upper()
    assert client.post("/api/v1/auth/register", json=credentials).status_code == 409
    assert client.post("/api/v1/auth/login", json=credentials).status_code == 200
    assert register(client, "bad login", "long-enough-password").status_code == 422
    for purpose in ("register", "reset"):
        assert client.post("/api/v1/auth/otp", json={"email": email, "purpose": purpose}).status_code == 503
    monkeypatch.setattr(settings(), "deployment_mode", "cloud")
    assert client.get("/api/v1/public/access").json()["registration"] is False
    assert client.post("/api/v1/auth/register", json=credentials).status_code == 403
