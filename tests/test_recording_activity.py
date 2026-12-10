import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from importlib import import_module
from queue import Queue
from threading import Barrier, Event
from uuid import UUID, uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, text
from sqlalchemy.orm import Session
from test_integration import ASRStub, EmbeddingStub, account, consent, upload
from test_unit import wav

from openlife import api, pipeline, storage
from openlife.activity import Attempt
from openlife.db import engine
from openlife.models import RecordingActivity, RecordingRetry

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        os.getenv("OPENLIFE_INTEGRATION") != "1", reason="requires isolated PostgreSQL and S3"
    ),
]

BASE = "/api/v2/activity"
STAGES = ["normalizing", "transcribing", "diarizing", "extracting", "saving"]


@pytest.fixture(autouse=True)
def bounded_database_waits():
    # Catch application-level lock inversions too (PG can't see a worker waiting on a Python callback).
    def limit(connection):
        connection.exec_driver_sql("SET LOCAL statement_timeout = '10s'")

    event.listen(engine(), "begin", limit)
    try:
        yield
    finally:
        event.remove(engine(), "begin", limit)


@pytest.fixture
def client():
    with TestClient(api.app) as test_client:
        yield test_client


@pytest.fixture
def owner(client):
    auth, _ = account(client)
    consent(client, auth)
    return auth


@pytest.fixture
def audio(tmp_path):
    return wav(tmp_path / "synthetic.wav", 1).read_bytes()


@pytest.fixture
def recording(client, owner, audio, monkeypatch):
    class Speakers:
        def speakers(self, _path):
            return [(0, 0.9, "speaker-1")]

    monkeypatch.setattr(pipeline, "asr_provider", ASRStub)
    monkeypatch.setattr(pipeline, "embedding_provider", EmbeddingStub)
    monkeypatch.setattr(pipeline, "diarizer", Speakers)
    response = upload(client, owner, audio)
    assert response.status_code == 202
    return response.json()["id"]


def process(rid):
    with Session(engine()) as session, session.begin():
        return pipeline.process(session, UUID(rid))


def live(client, auth, rid):
    response = client.get(f"{BASE}/{rid}", headers=auth)
    assert response.status_code == 200, response.text
    return response.json()


def test_receipt_during_storage_and_same_key_recovery(client, owner, audio, monkeypatch):
    outsider, _ = account(client)
    key = uuid4().hex
    headers = {**owner, "Idempotency-Key": key}
    other = {**outsider, "Idempotency-Key": key}
    path = f"{BASE}/receipt"
    assert client.post(path, headers=headers).status_code == 404
    assert client.post(path, headers=owner).status_code == 422
    assert client.post(path, headers={"Idempotency-Key": key}).status_code == 401

    entered, release = Event(), Event()
    put = storage.upload

    def interrupted(_key, _path):
        entered.set()
        assert release.wait(12)
        raise OSError("private storage payload")

    monkeypatch.setattr(storage, "upload", interrupted)
    with ThreadPoolExecutor() as pool:
        upload_request = pool.submit(upload, client, owner, audio, key)
        try:
            assert entered.wait(5)
            reserved = client.post(path, headers=headers).json()
            rid = reserved["record"]["id"]
            assert (reserved["record"]["status"], reserved["sequence"], reserved["events"]) == (
                "uploading",
                0,
                [],
            )
            assert reserved == live(client, owner, rid)
            assert client.post(path, headers=other).status_code == 404
            assert client.get(f"{BASE}/{rid}", headers=outsider).status_code == 404
        finally:
            release.set()
        assert upload_request.result(timeout=5).status_code == 503

    failed = client.post(path, headers=headers).json()
    assert failed["record"]["status"] == "upload_failed" and failed["sequence"] > reserved["sequence"]
    assert failed["record"]["error_code"] == "storage_unavailable"
    assert "private storage payload" not in str(failed)
    body = {"run_id": reserved["run_id"], "command_id": str(uuid4())}
    assert client.post(f"{BASE}/{rid}/retry", headers=owner, json=body).status_code == 409
    monkeypatch.setattr(storage, "upload", put)
    assert upload(client, owner, audio, key).json()["id"] == rid
    queued = client.post(path, headers=headers).json()
    assert queued["record"]["status"] == "queued" and queued["sequence"] > failed["sequence"]
    assert queued["generation"] == 1 and queued["run_id"] == reserved["run_id"]
    assert [(e["stage"], e["attempt"]) for e in queued["events"]] == [("queued", 0)]
    assert upload(client, owner, audio, key).json() == queued["record"]
    assert client.post(path, headers=headers).json() == queued


def test_ready_reuse_receipts_and_isolation(client, owner, audio, monkeypatch):
    prefer = {"Prefer": "return-existing"}
    original_key, reuse_key = uuid4().hex, uuid4().hex
    original = upload(client, owner, audio, original_key, **prefer)
    rid = original.json()["id"]
    assert original.status_code == 202
    pending = upload(client, owner, audio, **prefer)
    assert pending.status_code == 202 and pending.json()["id"] != rid
    monkeypatch.setattr(pipeline, "asr_provider", ASRStub)
    monkeypatch.setattr(pipeline, "embedding_provider", EmbeddingStub)
    monkeypatch.setattr(pipeline, "diarizer", lambda: None)
    assert process(rid) == ("ready", None)

    def receipt(auth, key):
        return client.post(f"{BASE}/receipt", headers={**auth, "Idempotency-Key": key})

    with monkeypatch.context() as patch:
        patch.setattr(storage, "upload", lambda *_: pytest.fail("reused upload reached S3"))
        reused = upload(client, owner, audio, reuse_key, **prefer)
        assert reused.status_code == 200 and reused.headers["Preference-Applied"] == "return-existing"
        assert reused.json() == receipt(owner, original_key).json()["record"]
        alias = receipt(owner, reuse_key)
        assert (
            alias.json()["record"] == reused.json()
            and alias.headers["Preference-Applied"] == "return-existing"
        )
        assert "Preference-Applied" not in receipt(owner, original_key).headers
        assert upload(client, owner, audio, original_key, **prefer).status_code == 202
        assert upload(client, owner, audio, reuse_key).json() == reused.json()
        assert upload(client, owner, audio + b"x", reuse_key, **prefer).status_code == 409
        assert (
            upload(client, owner, audio, reuse_key, **{"X-Recorded-At": "2026-01-01T00:00:00Z"}).status_code
            == 409
        )

    for headers in ({}, {**prefer, "X-Recorded-At": "2026-01-01T00:00:00Z"}):
        normal = upload(client, owner, audio, **headers)
        assert normal.status_code == 202 and normal.json()["id"] != rid
    other, _ = account(client)
    consent(client, other)
    assert receipt(other, reuse_key).status_code == 404
    different_owner = upload(client, other, audio, reuse_key, **prefer)
    assert different_owner.status_code == 202 and different_owner.json()["id"] != rid
    assert client.delete(f"/api/v1/recordings/{rid}", headers=owner).status_code == 204
    assert receipt(owner, reuse_key).status_code == 404 and receipt(owner, original_key).status_code == 404
    after_delete = upload(client, owner, audio, reuse_key, **prefer)
    assert after_delete.status_code == 202 and after_delete.json()["id"] != rid

    broken = upload(client, owner, b"invalid audio", **prefer)
    assert process(broken.json()["id"]) == ("failed", "invalid_audio")
    fresh = upload(client, owner, b"invalid audio", **prefer)
    assert fresh.status_code == 202 and fresh.json()["id"] != broken.json()["id"]


@pytest.mark.parametrize("pause", ["transcribing", "provider_error", "saving"])
def test_cooperative_cancel_wins_before_commit(client, owner, recording, monkeypatch, pause):
    url = f"{BASE}/{recording}"
    initial = live(client, owner, recording)
    body = {"run_id": initial["run_id"]}
    entered, release = Event(), Event()
    if pause == "saving":
        settle = Attempt.lock_for_outcome

        def before_commit(self, worker):
            entered.set()
            assert release.wait(12)
            return settle(self, worker)

        monkeypatch.setattr(Attempt, "lock_for_outcome", before_commit)
    else:

        class DelayedASR(ASRStub):
            def transcribe(self, path):
                entered.set()
                assert release.wait(12)
                if pause == "provider_error":
                    raise RuntimeError("private provider payload")
                return super().transcribe(path)

        monkeypatch.setattr(pipeline, "asr_provider", DelayedASR)

    with ThreadPoolExecutor() as pool:
        worker = pool.submit(process, recording)
        try:
            assert entered.wait(5)
            snapshot = live(client, owner, recording)
            assert snapshot["record"]["status"] == "queued" and not snapshot["cancel_requested"]
            assert snapshot["events"][-1]["stage"] == ("saving" if pause == "saving" else "transcribing")
            assert process(recording) is None  # A duplicate delivery can't enter derive.
            premature = {**body, "command_id": str(uuid4())}
            assert client.post(f"{url}/retry", headers=owner, json=premature).status_code == 409
            ack = pool.submit(client.post, f"{url}/cancel", headers=owner, json=body).result(timeout=5)
            assert ack.status_code == 200
            pending = ack.json()
            assert pending["cancel_requested"] and pending["record"]["status"] == "queued"
            assert pending["sequence"] > snapshot["sequence"] and not worker.done()
            assert client.post(f"{url}/cancel", headers=owner, json=body).json() == pending
            assert client.get(f"/api/v1/recordings/{recording}/transcript", headers=owner).status_code == 404
        finally:
            release.set()
        assert worker.result(timeout=5) == ("cancelled", None)

    stopped = live(client, owner, recording)
    assert stopped["record"]["status"] == "cancelled" and stopped["sequence"] > pending["sequence"]
    assert stopped["events"] == pending["events"]
    assert client.get(f"/api/v1/recordings/{recording}/transcript", headers=owner).status_code == 404
    assert client.get(f"{url}/tasks", headers=owner).json() == []
    assert client.post(f"{url}/cancel", headers=owner, json=body).json() == stopped


def wait_for_blocked_request(pid):
    deadline = time.monotonic() + 5
    with engine().connect() as conn:
        while not conn.scalar(
            text("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE :pid = ANY(pg_blocking_pids(pid)))"),
            {"pid": pid},
        ):
            conn.rollback()  # New pg_stat_activity snapshot, including newly opened connections.
            assert time.monotonic() < deadline, "cancel did not reach the worker's commit gate"
            time.sleep(0.01)


@pytest.mark.parametrize("outcome", ["ready", "failed"])
def test_late_cancel_rereads_committed_owner_join(client, owner, recording, monkeypatch, outcome):
    chosen, release = Queue(), Event()
    initial = live(client, owner, recording)
    error = None
    if outcome == "failed":

        def unavailable():
            raise RuntimeError("private provider failure")

        monkeypatch.setattr(pipeline, "asr_provider", unavailable)
        error = "processing_unavailable"
        for attempt in (1, 2):
            assert process(recording) == ("queued", error)
            queued = live(client, owner, recording)
            assert (queued["events"][-1]["stage"], queued["events"][-1]["attempt"]) == ("queued", attempt)

    def hold_commit():
        with Session(engine()) as session, session.begin():
            result = pipeline.process(session, UUID(recording))
            chosen.put((session.scalar(text("SELECT pg_backend_pid()")), result))
            assert release.wait(12)

    with ThreadPoolExecutor() as pool:
        worker = pool.submit(hold_commit)
        try:
            pid, result = chosen.get(timeout=5)
            assert result == (outcome, error)
            before = live(client, owner, recording)
            assert before["record"]["status"] == "queued"
            assert before["events"][-1]["stage"] == ("saving" if outcome == "ready" else "transcribing")
            cancel = pool.submit(
                client.post, f"{BASE}/{recording}/cancel", headers=owner, json={"run_id": initial["run_id"]}
            )
            wait_for_blocked_request(pid)
        finally:
            release.set()
        worker.result(timeout=5)
        assert cancel.result(timeout=5).status_code == 409
    after = live(client, owner, recording)
    assert after["record"]["status"] == outcome and not after["cancel_requested"]
    assert after["record"]["error_code"] == error and "private provider failure" not in str(after)
    assert after["sequence"] > before["sequence"] and after["events"] == before["events"]


def test_retry_command_replay_generation_and_purge(client, owner, recording, monkeypatch):
    outsider, _ = account(client)
    url = f"{BASE}/{recording}"
    initial = live(client, owner, recording)
    first = {"run_id": initial["run_id"], "command_id": str(uuid4())}
    for method, suffix, payload in (
        ("GET", "", None),
        ("GET", "/tasks", None),
        ("POST", "/cancel", {"run_id": initial["run_id"]}),
        ("POST", "/retry", first),
    ):
        assert client.request(method, url + suffix, headers=outsider, json=payload).status_code == 404
    assert client.post(f"{url}/retry", headers=owner, json=first).status_code == 409
    with monkeypatch.context() as patch:

        def invalid(*_args):
            raise pipeline.InvalidAudio

        patch.setattr(pipeline, "normalize", invalid)
        assert process(recording) == ("failed", "invalid_audio")

    start = Barrier(2)

    def submit():
        start.wait(timeout=5)
        return client.post(f"{url}/retry", headers=owner, json=first)

    with ThreadPoolExecutor(2) as pool:
        a, b = [pool.submit(submit) for _ in range(2)]
        responses = [f.result(timeout=5) for f in (a, b)]
    assert all(r.status_code == 200 for r in responses)
    accepted = responses[0].json()
    assert accepted == responses[1].json() == live(client, owner, recording)
    assert accepted["run_id"] == first["command_id"] and accepted["generation"] == 2
    assert accepted["sequence"] == 1 and accepted["events"][0]["attempt"] == 0
    assert accepted["record"]["status"] == "queued" and accepted["record"]["error_code"] is None
    assert client.post(f"{url}/cancel", headers=owner, json={"run_id": first["run_id"]}).status_code == 409
    second = {"run_id": accepted["run_id"], "command_id": str(uuid4())}
    assert client.post(f"{url}/cancel", headers=owner, json={"run_id": second["run_id"]}).json()[
        "cancel_requested"
    ]
    with monkeypatch.context() as patch:
        patch.setattr(storage, "download", lambda *_: pytest.fail("cancelled queue entry reached storage"))
        assert process(recording) == ("cancelled", None)
    next_run = client.post(f"{url}/retry", headers=owner, json=second).json()
    assert next_run["generation"] == 3 and next_run["run_id"] == second["command_id"]
    assert not next_run["cancel_requested"] and next_run["sequence"] == 1
    assert process(recording) == ("ready", None)
    ready = live(client, owner, recording)
    assert ready["generation"] == 3 and ready["record"]["status"] == "ready"
    assert ready["events"][-1]["attempt"] == 1 and len(client.get(f"{url}/tasks", headers=owner).json()) == 1
    assert client.post(f"{url}/retry", headers=owner, json=first).json() == accepted
    assert client.post(f"{url}/retry", headers=owner, json=second).json() == next_run
    for source, command in (
        (first["run_id"], str(uuid4())),
        (ready["run_id"], first["command_id"]),
        (ready["run_id"], first["run_id"]),
        (ready["run_id"], str(uuid4())),
    ):
        body = {"run_id": source, "command_id": command}
        assert client.post(f"{url}/retry", headers=owner, json=body).status_code == 409
    assert live(client, owner, recording) == ready
    rid = UUID(recording)
    with Session(engine()) as session:
        count = select(func.count()).select_from(RecordingRetry).where(RecordingRetry.recording_id == rid)
        assert session.scalar(count) == 2
    consent(client, owner, False)
    assert client.get(url, headers=owner).status_code == 404
    assert client.post(f"{url}/retry", headers=owner, json=first).status_code == 404
    with Session(engine()) as session:
        assert session.get(RecordingActivity, rid) is None and session.scalar(count) == 0


def test_crash_recovery_and_automatic_attempts_keep_run_and_bounded_sequence(
    client, owner, recording, monkeypatch
):
    # Confirmation moved embedding outside this job. Use a short history so
    # the shorter successful path still exercises actual eviction.
    from openlife import activity

    limit = 12
    monkeypatch.setattr(activity, "EVENT_LIMIT", limit)
    initial = live(client, owner, recording)
    # Worker dies after saving, before committing the recording transaction.
    with Session(engine()) as session:
        assert pipeline.process(session, UUID(recording)) == ("ready", None)
        session.rollback()
    lost = live(client, owner, recording)
    assert lost["record"]["status"] == "queued"
    assert [e["stage"] for e in lost["events"]] == ["queued", *STAGES]
    assert client.get(f"{BASE}/{recording}/tasks", headers=owner).json() == []

    with monkeypatch.context() as patch:

        def unavailable():
            raise RuntimeError("synthetic private provider content")

        patch.setattr(pipeline, "asr_provider", unavailable)
        assert process(recording) == ("queued", "processing_unavailable")
    waiting = live(client, owner, recording)
    assert waiting["events"][-1]["stage"] == "queued" and waiting["events"][-1]["attempt"] == 2
    assert waiting["record"]["status"] == "queued" and "synthetic private" not in str(waiting)
    assert process(recording) == ("ready", None)
    ready = live(client, owner, recording)
    assert initial["sequence"] < lost["sequence"] < waiting["sequence"] < ready["sequence"]
    assert all(s["run_id"] == initial["run_id"] and s["generation"] == 1 for s in (lost, waiting, ready))
    assert ready["record"]["status"] == "ready" and ready["record"]["error_code"] is None
    events = ready["events"]
    assert len(events) == limit and events[0]["sequence"] > 1
    assert [e["stage"] for e in events if e["attempt"] == 3] == STAGES
    assert [e["sequence"] for e in events] == sorted({e["sequence"] for e in events})
    assert all(set(e) == {"sequence", "stage", "at", "attempt"} for e in events)
    assert all(datetime.fromisoformat(e["at"]).tzinfo is not None for e in events)
    assert "send the report" not in str(ready)
    assert len(client.get(f"{BASE}/{recording}/tasks", headers=owner).json()) == 1


def test_scoped_task_edits_require_explicit_confirmation(client, owner, recording, audio):
    outsider, _ = account(client)
    other = upload(client, owner, audio).json()["id"]
    for rid in (recording, other):
        assert process(rid) == ("ready", None)
    assert len(client.get("/api/v1/tasks", headers=owner).json()) == 2
    url = f"{BASE}/{recording}/tasks"
    (task,) = client.get(url, headers=owner).json()
    assert task["source"]["recording_id"] == recording and task["status"] == "suggested"
    assert client.get(url, headers=outsider).status_code == 404
    edit = f"/api/v1/tasks/{task['id']}"
    assert client.patch(edit, headers=outsider, json={"description": "edited"}).status_code == 404
    for invalid in ({}, {"description": " "}, {"description": "x" * 601}, {"status": None}):
        assert client.patch(edit, headers=owner, json=invalid).status_code == 422
    description = {"description": "x" * 600}
    edited = client.patch(edit, headers=owner, json=description).json()
    assert edited == {**task, **description}
    confirmed = {"description": "edited by owner", "status": "accepted"}
    assert client.patch(edit, headers=owner, json=confirmed).json() == {**task, **confirmed}
    assert client.patch(edit, headers=owner, json={"status": "done"}).json() == {
        **task,
        **confirmed,
        "status": "done",
    }
    (untouched,) = client.get(f"{BASE}/{other}/tasks", headers=owner).json()
    assert untouched["status"] == "suggested" and untouched["description"] == task["description"]


def test_migration_backfills_existing_queue_without_inventing_history():
    migration = import_module("migrations.versions.0004_recording_activity")
    # A disposable, rolled-back schema in the integration DB; don't downgrade any shared tables.
    with engine().connect() as conn:
        schema = "activity_test_" + uuid4().hex
        conn.exec_driver_sql(f"CREATE SCHEMA {schema}")
        conn.exec_driver_sql(f"SET LOCAL search_path TO {schema}")
        conn.exec_driver_sql("CREATE TABLE recordings (id uuid PRIMARY KEY, attempts int, status text)")
        for status in ("queued", "ready", "failed", "uploading"):
            conn.execute(
                text("INSERT INTO recordings VALUES (:id, 2, :status)"), {"id": uuid4(), "status": status}
            )
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
        result = conn.execute(
            text("SELECT * FROM recordings r JOIN recording_activity a ON r.id = a.recording_id")
        )
        values = result.mappings().all()
        assert len(values) == 4
        for row in values:
            assert row["run_id"] == row["id"] and row["generation"] == 1 and row["attempt"] == 2
            if row["status"] == "queued":
                (event,) = row["events"]
                assert event["stage"] == "queued" and event["sequence"] == 1 and event["attempt"] == 2
            else:
                assert row["events"] == []
