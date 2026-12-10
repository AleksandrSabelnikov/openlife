import io
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import UUID, uuid4
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from test_integration import account, consent, upload
from test_unit import wav

from openlife import free
from openlife.api import app
from openlife.config import settings
from openlife.db import engine
from openlife.models import User, now

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(os.getenv("OPENLIFE_INTEGRATION") != "1", reason="disposable PostgreSQL/S3 required"),
]


def test_closed_beta_budget_is_atomic_supports_grants_and_protects_other_tenant(tmp_path, monkeypatch):
    client = TestClient(app)
    auth, credentials = account(client)
    admin, op = account(client)
    consent(client, auth)
    consent(client, admin)
    with Session(engine()) as db, db.begin():
        db.scalar(select(User).where(User.email == op["email"])).is_admin = True
        owner = db.scalar(select(User.id).where(User.email == credentials["email"]))
    cfg = settings()
    assert client.get("/api/v2/usage?deployment_mode=cloud", headers=auth).json() == {
        "mode": "community",
        "plan": None,
    }
    monkeypatch.setattr(cfg, "deployment_mode", "cloud")
    monkeypatch.setattr(cfg, "free_transcription_seconds_monthly", 1)
    assert client.get("/api/v2/usage?mode=community", headers=auth).json()["plan"] == "free"
    assert client.get("/api/v2/admin/free", headers=auth).status_code == 403
    data = wav(tmp_path / "tone", 1).read_bytes()
    barrier = Barrier(2)

    def submit(_):
        barrier.wait()
        return upload(client, auth, data, uuid4().hex)

    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(submit, range(2)))
    assert sorted(r.status_code for r in responses) == [202, 429], [
        (r.status_code, r.text) for r in responses
    ]
    key = UUID(next(r for r in responses if r.status_code == 202).json()["id"])

    def snapshot():
        return client.get("/api/v2/usage", headers=auth).json()

    assert snapshot()["reserved"][free.AUDIO] == 1
    with Session(engine()) as db, db.begin():
        free.settle(db, owner, key, True)
        free.settle(db, owner, key, True)
    assert snapshot()["used"][free.AUDIO] == 1
    assert client.get("/api/v1/recordings/" + str(key), headers=auth).status_code == 200
    g = client.post(
        "/api/v2/admin/free",
        headers=admin,
        json={
            "owner": str(owner),
            "action": "grant",
            "reason": "beta",
            "expires": (now() + timedelta(days=1)).isoformat(),
            "data": {free.AUDIO: 2},
        },
    )
    assert g.status_code == 200, g.text
    assert snapshot()["remaining"][free.AUDIO] == 2
    assert upload(client, auth, data).status_code == 202
    other = upload(client, admin, data)
    assert other.status_code == 202
    for action in ("block", "unblock"):
        resp = client.post(
            "/api/v2/admin/free", headers=admin, json={"owner": str(owner), "action": action, "reason": "QA"}
        )
        assert resp.status_code == 200, resp.text
        if action == "block":
            assert client.get("/api/v2/usage", headers=auth).status_code == 401
            assert client.post("/api/v1/auth/login", json=credentials).status_code == 401
    login = client.post("/api/v1/auth/login", json=credentials)
    auth = {"Authorization": "Bearer " + login.json()["access_token"]}
    exp = client.get("/api/v1/auth/export.zip", headers=auth)
    with ZipFile(io.BytesIO(exp.content)) as archive:
        assert archive.read("audio/" + str(key)) == data
        assert other.json()["id"].encode() not in archive.read("recordings.jsonl")
    assert client.delete("/api/v1/auth/account", headers=auth).status_code == 204
    assert client.get("/api/v1/recordings/" + other.json()["id"], headers=admin).status_code == 200


def test_ai_failure_releases_slot_and_completed_operation_cannot_be_charged_twice(monkeypatch):
    from fastapi import HTTPException

    c = TestClient(app)
    headers, _ = account(c)
    owner = UUID(c.get("/api/v1/settings/profile", headers=headers).json()["id"])
    cfg = settings()
    monkeypatch.setattr(cfg, "deployment_mode", "cloud")
    monkeypatch.setattr(cfg, "free_ai_requests_monthly", 1)
    tok = free.request_key.set("qa-test-operation")
    try:
        with pytest.raises(RuntimeError), free.ai_request(owner):
            raise RuntimeError("controlled provider failure")
        with free.ai_request(owner):
            free.token_counts.get().update(prompt_tokens=5, completion_tokens=2)
        with pytest.raises(HTTPException) as conflict, free.ai_request(owner):
            pytest.fail("duplicate AI call")
        assert conflict.value.status_code == 409
        with Session(engine()) as db:
            assert free.usage(db, owner)["remaining"][free.AI] == 0
            assert db.scalars(
                text("SELECT state FROM free_usage_events WHERE owner=:u ORDER BY id"), {"u": owner}
            ).all() == ["reserved", "released", "reserved", "committed"]
            assert (
                db.scalar(text("SELECT completion_tokens FROM free_usage WHERE owner=:u"), {"u": owner}) == 2
            )
        with pytest.raises(HTTPException) as exhausted, Session(engine()) as db, db.begin():
            free.reserve(db, owner, free.AI, "another")
        assert exhausted.value.status_code == 429
    finally:
        free.request_key.reset(tok)


def test_storage_and_month_rollover(tmp_path, monkeypatch):
    c = TestClient(app)
    auth, _ = account(c)
    consent(c, auth)
    u = UUID(c.get("/api/v1/settings/profile", headers=auth).json()["id"])
    cfg = settings()
    monkeypatch.setattr(cfg, "deployment_mode", "cloud")
    data = wav(tmp_path / "meter", 1).read_bytes()
    monkeypatch.setattr(cfg, "free_storage_bytes", len(data))
    k = uuid4().hex
    r = upload(c, auth, data, k)
    assert r.status_code == 202
    assert upload(c, auth, data, k).json()["id"] == r.json()["id"]
    assert upload(c, auth, data).json()["detail"]["resource"] == free.STORAGE
    assert c.delete("/api/v1/recordings/" + r.json()["id"], headers=auth).status_code == 204
    assert c.get("/api/v2/usage", headers=auth).json()["remaining"][free.AUDIO] == 10800
    from openlife.scheduler import delete_objects

    with Session(engine()) as db, db.begin():
        delete_objects(db)
    assert c.get("/api/v2/usage", headers=auth).json()["remaining"][free.STORAGE] == len(data)
    with Session(engine()) as db, db.begin():
        free.reserve(db, u, free.AI, "paid-in-time")
        free.settle(db, u, "paid-in-time", True)
        new_month = free.period()[1]
        monkeypatch.setattr(
            free, "now", lambda: now().replace(year=new_month.year, month=new_month.month, day=1)
        )
        assert free.usage(db, u)["remaining"][free.AI] == 20
        assert (
            db.scalar(
                text("SELECT count(*) FROM free_usage_events WHERE owner=:u AND resource=:r"),
                {"u": u, "r": free.AI},
            )
            == 2
        )


def test_site_budget_and_silent_result_release(tmp_path, monkeypatch):
    import wave

    from openlife import pipeline

    client = TestClient(app)
    auth, _ = account(client)
    other, _ = account(client)
    for who in (auth, other):
        consent(client, who)
    monkeypatch.setattr(settings(), "deployment_mode", "cloud")
    # Other tests may have used cloud resources this month in this same DB.
    with Session(engine()) as db:
        initial = db.scalar(
            text(
                "SELECT coalesce(sum(amount),0) FROM free_usage WHERE resource=:r AND period=:p AND state IN ('reserved','committed')"
            ),
            {"r": free.AUDIO, "p": free.period()[0]},
        )
    monkeypatch.setattr(settings(), "cloud_audio_budget_seconds_monthly", int(initial) + 1)
    path = tmp_path / "silent.wav"
    with wave.open(str(path), "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        w.writeframes(bytes(32000))
    data = path.read_bytes()
    accepted = upload(client, auth, data)
    assert accepted.status_code == 202
    assert upload(client, other, data).json()["detail"]["resource"] == "cloud_audio_budget"
    with Session(engine()) as db, db.begin():
        assert pipeline.process(db, UUID(accepted.json()["id"])) == ("ready", None)
    snapshot = client.get("/api/v2/usage", headers=auth).json()
    assert snapshot["remaining"][free.AUDIO] == 10800 and snapshot["used"][free.STORAGE] == len(data)
    assert upload(client, other, data).status_code == 202
