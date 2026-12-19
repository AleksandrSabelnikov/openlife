import io
import json
import os
import struct
import wave
from pathlib import Path
from uuid import UUID, uuid4
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from openlife import pipeline
from openlife.api import app
from openlife.db import engine
from openlife.meetings.domain import explicit_assignment
from openlife.meetings.models import Meeting, MeetingChange
from openlife.meetings.summary import ProtocolDraft
from openlife.models import ChatTurn
from openlife.models_gateway import Segment

ROOT = Path(__file__).resolve().parents[1]
BASE = "/api/v2/meetings"
integration = pytest.mark.skipif(
    os.getenv("OPENLIFE_INTEGRATION") != "1", reason="disposable PostgreSQL/S3/Redis required"
)


def envelope(files, info):
    head = json.dumps(
        {"files": [{"name": n, "type": t, "size": len(b)} for n, t, b in files], "info": info}
    ).encode()
    return struct.pack(">I", len(head)) + head + b"".join(b for _, _, b in files)


def fixture_audio(frames=bytes(32000)):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        w.writeframes(frames)
    return buf.getvalue()


@integration
@pytest.mark.integration
def test_meetings_lazy_workspace_for_classic_uploads():
    """Web uploads have no Meeting row; the shared conversation page must still
    open and become editable (provisioned on first GET, idempotently)."""
    from test_integration import account, consent

    c = TestClient(app)
    a, _ = account(c)
    consent(c, a)
    upload = c.post(
        "/api/v1/recordings",
        headers={
            **a,
            "content-type": "application/octet-stream",
            "idempotency-key": str(uuid4()),
        },
        content=fixture_audio(b"\x02\x03" * 20000),
    )
    assert upload.status_code == 202, upload.text
    rid = upload.json()["id"]
    url = BASE + "/" + rid

    # Unknown recordings stay 404 (no implicit row).
    assert c.get(BASE + "/" + str(uuid4()), headers=a).status_code == 404

    first = c.get(url, headers=a)
    assert first.status_code == 200, first.text
    w = first.json()
    assert w["version"] == 1 and w["protocol"] == {} and w["rows"] == []
    assert w["info"]["template_spec"]["name"] == "Стандартная встреча"
    assert c.get(url, headers=a).json()["version"] == 1  # idempotent, no new version

    # The provisioned workspace is fully editable.
    ans = c.post(
        url + "/changes", headers=a, json={"op": "archive", "data": {"archived": True}, "version": 1}
    )
    assert ans.status_code == 200, ans.text
    with Session(engine()) as db:
        assert db.get(Meeting, UUID(rid)) is not None

    assert c.delete("/api/v1/recordings/" + rid, headers=a).status_code == 204
    with Session(engine()) as db:
        assert db.get(Meeting, UUID(rid)) is None


def test_assignment_needs_explicit_unique_identity_and_date():
    ps = [{"first": "Анна", "last": "Иванова"}]
    assert explicit_assignment("Анна Иванова обсуждала 2026-12-10.", ps) == (None, None)
    owner, d = explicit_assignment("Исполнитель: Анна Иванова. Срок: 2026-12-10", ps)
    assert owner == "Анна Иванова" and d.isoformat() == "2026-12-10"
    assert explicit_assignment("Исполнитель: Анна Иванова. Срок: 2026-02-31", ps * 2) == (None, None)


@integration
@pytest.mark.integration
def test_meetings_lifecycle(monkeypatch, tmp_path):
    from test_integration import account, consent

    c = TestClient(app)
    a, _ = account(c)
    b, _ = account(c)
    p = str(uuid4())
    info = {
        "title": "Инженерный совет",
        "date": "2026-12-07T08:30:00Z",
        "informed": True,
        "participants": [{"id": p, "first": "Анна", "last": "Иванова"}],
        "organization": "Испытательная группа",
    }
    files = [
        ("tone.wav", "audio/wav", fixture_audio(b"\x00\x01\x00\xff" * 40000)),
        ("silence.wav", "audio/wav", fixture_audio()),
    ]
    data = envelope(files, info)
    hdr = {**a, "content-type": "application/vnd.openlife.meeting", "idempotency-key": str(uuid4())}

    def upload(body):
        return c.post(BASE + "/upload", headers=hdr, content=body)

    assert upload(data).status_code == 403
    consent(c, a)
    assert upload(envelope([("bad.wav", "audio/wav", b"not audio")], info)).status_code == 415
    uploaded = upload(data)
    assert uploaded.status_code == 201, uploaded.text
    rid = uploaded.json()["id"]
    url = BASE + "/" + rid
    assert upload(data).json()["id"] == rid
    duplicate_header = {**hdr, "idempotency-key": str(uuid4())}
    duplicate = c.post(BASE + "/upload", headers=duplicate_header, content=data)
    assert duplicate.json() == {"id": rid, "status": "queued", "reused": True}
    assert (
        c.post(
            BASE + "/upload", headers=duplicate_header, content=envelope(files, {**info, "title": "Changed"})
        ).status_code
        == 409
    )
    assert upload(envelope(files, {**info, "title": "Changed"})).status_code == 409
    assert c.get(url, headers=b).status_code == 404

    class Words:
        name = "contract-fixture"

        def transcribe(self, path):
            return "ru", [
                Segment(0.1, 2.1, "Мы решили принять проект."),
                Segment(2.2, 4.4, "Мне нужно отправить отчёт. Исполнитель: Анна Иванова. Срок: 2026-12-10."),
            ]

    class Turns:
        def speakers(self, path):
            return [(0, 2, "speaker-1"), (1, 2, "speaker-2"), (2.1, 5, "speaker-2")]

    monkeypatch.setattr(pipeline, "asr_provider", Words)
    monkeypatch.setattr(pipeline, "diarizer", Turns)
    monkeypatch.setattr(
        pipeline, "embedding_provider", lambda: pytest.fail("corporate audio entered personal memory")
    )
    monkeypatch.setattr(pipeline.settings(), "llm_mode", "external")
    config = c.get("/api/v2/chat/config", headers=a).json()
    scope = config["external_consent_scope"]
    assert not config["auto_protocol"]
    assert not c.put("/api/v2/chat/consent", headers=a, json={"accepted": True, "scope": scope}).json()[
        "auto_protocol"
    ]
    assert c.put(
        "/api/v2/chat/consent", headers=a, json={"accepted": True, "scope": scope, "auto_protocol": True}
    ).json()["auto_protocol"]

    async def structured(chunks, sections, *, before_request=None):
        assert before_request is not None
        before_request()
        assert "Решения" in sections and "принять проект" in chunks[0][0]["text"]
        return ProtocolDraft({"Решения": "Проект одобрен."}, {"Решения": []}, partial=False)

    monkeypatch.setattr(pipeline, "build_protocol", structured)
    with Session(engine()) as db, db.begin():
        assert pipeline.process(db, UUID(rid)) == ("ready", None)

    def get():
        return c.get(url, headers=a).json()

    w = get()
    assert len(w["info"]["tracks"]) == 2 and len(w["turns"]) == 3 and w["mapping"] == {}
    assert c.get(BASE + "/dashboard", headers=a).json()["count"] == 1
    assert (
        c.get(BASE + "/tasks", headers=b).json() == []
        and c.get(BASE + "/notifications", headers=a).status_code == 200
    )
    assert c.get(BASE + "?q=отчёт", headers=a).json()[0]["id"] == rid
    assert w["protocol"]["status"] == "draft"
    assert w["protocol"]["fields"]["Решения"] == "Проект одобрен."
    assert [item["id"] for item in c.get(BASE + "?protocols=true", headers=a).json()] == [rid]
    v = w["version"]

    def mutate(op, data, code=200):
        nonlocal v
        ans = c.post(url + "/changes", headers=a, json={"op": op, "data": data, "version": v})
        assert ans.status_code == code, ans.text
        if code == 200:
            v = ans.json()["version"]

    def export(fmt):
        ans = c.get(url + "/export/" + fmt, headers=a)
        assert ans.is_success
        return ans.content

    lines = w["rows"]
    x, y = [r["id"] for r in lines]
    mutate("speaker_review", {"mapping": {}, "lines": {}, "people": [], "merges": {"speaker-2": "speaker-1"}})
    assert {t["speaker"] for t in get()["turns"]} == {"speaker-1"}
    mutate("undo", {})
    assert len({t["speaker"] for t in get()["turns"]}) == 2
    mutate("participant", {**get()["participants"][0], "last": "Смирнова"})
    assert get()["tasks"][0]["assignee"] == "Анна Смирнова"
    mutate("undo", {})
    assert get()["tasks"][0]["assignee"] == "Анна Иванова"
    mutate("mapping", {"speaker": "speaker-2", "person": p})
    mutate("assign", {"ids": [x, y], "speaker": "new-group"})
    assert {r["speaker"] for r in get()["rows"]} == {"new-group"}
    mutate("undo", {})
    mutate("split", {"id": x, "at": 1, "left": "Мы решили", "right": "принять проект."})
    rows = get()["rows"]
    assert len(rows) == 3 and rows[1]["sources"] == [x]
    mutate("merge", {"ids": [r["id"] for r in rows[:2]]})
    mutate("edit", {"id": x, "text": "Мы решили согласовать проект."})
    assert "принять" in c.get(url + "/machine", headers=a).json()[0]["text"]
    assert (
        c.post(
            url + "/changes", headers=a, json={"version": 1, "op": "archive", "data": {"archived": True}}
        ).status_code
        == 409
    )
    mutate("comment", {"id": x, "text": "Проверить", "important": True})
    t = w["tasks"][0]
    assert t["status"] == "suggested" and t["assignee"] == "Анна Иванова" and t["deadline"] == "2026-12-10"
    mutate(
        "task",
        {
            "id": t["id"],
            "patch": {"status": "accepted", "assignee": "Анна Иванова"},
            "coassignees": ["Секретарь"],
        },
    )
    mutate("generate", {})
    mutate("protocol", {"status": "approved", "fields": {"Номер протокола": "7"}})
    frozen = v
    doc = get()["protocol"]
    assert doc["refs"]["Решения"][0]["source"] == x
    mutate("generate", {}, 409)
    for fmt in ["srt", "txt", "md", "json", "vtt", "csv"]:
        assert export(fmt)
    with ZipFile(io.BytesIO(export("docx"))) as z:
        classic = ET.fromstring(z.read("word/document.xml"))
        assert classic.find(".//{*}tblHeader") is not None
        assert classic.find(".//{*}pPr/{*}pBdr/{*}bottom") is not None
        headings = [node.text for node in classic.findall(".//{*}t") if node.text and " / " in node.text]
        assert headings[-5:] == [
            "01 / Участники",
            "02 / Краткое содержание",
            "03 / Принятые решения",
            "04 / Поручения и ответственные",
            "05 / Открытые вопросы",
        ]
        assert classic.find(".//{*}hyperlink") is not None
        assert any(
            "?tab=transcript&t=" in rel.attrib["Target"]
            for rel in ET.fromstring(z.read("word/_rels/document.xml.rels"))
        )
    with ZipFile(io.BytesIO(export("docx?style=compact"))) as z:
        compact = ET.fromstring(z.read("word/document.xml"))
        assert classic.find(".//{*}pgMar").attrib != compact.find(".//{*}pgMar").attrib
    with ZipFile(io.BytesIO(export("xlsx"))) as z:
        assert "hyperlink" in z.read("xl/worksheets/sheet1.xml").decode()
    mutate("protocol", {"new_draft": True})
    assert c.get(url + f"/history/{frozen}/protocol", headers=a).json() == doc
    assert c.post(url + "/ask", headers=a, json={"query": "проект"}).json()[0]["source"] == x
    assert c.post(url + "/playback", headers=b).status_code == 404
    assert c.post(url + "/playback", headers=a).is_success
    partial = c.get(url + "/audio", headers={"Range": "bytes=0-43"})
    assert partial.status_code == 206 and partial.content[:4] == b"RIFF"
    assert "no-store" in partial.headers["Cache-Control"].split(", ")
    import_headers = {"idempotency-key": str(uuid4())}
    for who, code in [(b, 404), (a, 201)]:
        imported = c.post(
            BASE + "/import/" + rid, headers={**who, **import_headers}, json={**info, "title": "Imported"}
        )
        assert imported.status_code == code, imported.text
    assert imported.json()["id"] != rid
    assert c.delete("/api/v1/recordings/" + imported.json()["id"], headers=a).status_code == 204
    # Exercise the actual revision guard inside a rollback-only DB transaction.
    import importlib

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with engine().connect() as conn, conn.begin(), Operations.context(MigrationContext.configure(conn)):
        with pytest.raises(RuntimeError, match="refusing lossy downgrade"):
            importlib.import_module("migrations.versions.0011_meetings").downgrade()
    full = c.get(url + "/audio").content
    personal = c.post(
        "/api/v1/recordings",
        headers={
            **a,
            "content-type": "application/octet-stream",
            "idempotency-key": str(uuid4()),
            "Prefer": "return-existing",
        },
        content=full,
    )
    assert personal.status_code == 202 and personal.json()["id"] != rid
    assert c.get(BASE + "/tasks", headers=a).json()[0]["coassignees"] == ["Секретарь"]
    assert (
        c.post(url + "/changes", headers=b, json={"op": "delete_protocol", "version": v}).status_code == 404
    )
    mutate("delete_protocol", {})
    assert get()["protocol"] == {"status": "deleted", "fields": {}, "refs": {}, "tasks": []}
    assert c.get(BASE + "?protocols=true", headers=a).json() == []
    assert c.get(url + f"/history/{frozen}/protocol", headers=a).status_code == 404
    assert c.get(url + "/export/docx", headers=a).status_code == 404
    assert export("txt") and c.get(url + "/audio").status_code == 200
    assert c.get(BASE + "/tasks", headers=a).json()[0]["coassignees"] == ["Секретарь"]
    mutate("generate", {})
    assert get()["protocol"]["status"] == "draft"
    assert c.get(url + f"/history/{frozen}/protocol", headers=a).status_code == 404
    with Session(engine()) as db, db.begin():
        db.add(
            ChatTurn(
                user_id=db.get_one(Meeting, UUID(rid)).user_id,
                question="Что решили?",
                kind="answer",
                mode="extractive",
                claims=[
                    {"text": "Решили согласовать проект.", "source": {"recording_id": rid, "segment_id": x}}
                ],
            )
        )
    assert (
        c.post(url + "/changes", headers=b, json={"op": "delete_transcript", "version": v}).status_code == 404
    )
    mutate("delete_transcript", {})
    assert get()["info"]["transcript_deleted"]
    assert get()["rows"] == [] and get()["tasks"] == [] and get()["turns"] == []
    assert get()["protocol"]["status"] == "deleted"
    assert c.get(url + "/export/txt", headers=a).status_code == 404
    assert c.get(f"/api/v1/recordings/{rid}/transcript", headers=a).status_code == 404
    assert c.get(f"/api/v2/conversations/{rid}/minutes", headers=a).status_code == 404
    assert c.get(url + "/audio").content == full
    assert c.get(BASE + "/tasks", headers=a).json() == []
    assert [row["operation"] for row in c.get(url + "/history", headers=a).json()] == ["delete_transcript"]
    fresh = c.post(BASE + "/upload", headers={**hdr, "idempotency-key": str(uuid4())}, content=data)
    assert fresh.status_code == 201 and fresh.json()["id"] != rid and not fresh.json()["reused"]
    assert get()["info"]["transcript_deleted"]
    with Session(engine()) as db:
        owner = db.get_one(Meeting, UUID(rid)).user_id
        assert db.scalar(select(func.count()).select_from(ChatTurn).where(ChatTurn.user_id == owner)) == 0
    mutate("generate", {}, 409)
    mutate("archive", {"archived": True})
    assert c.get(BASE + "?archived=true", headers=a).json()[0]["id"] == rid
    assert c.get("/api/v1/memories", headers=a).json() == []
    assert c.delete("/api/v1/recordings/" + rid, headers=a).status_code == 204
    assert c.get(url + "/audio").status_code == 404
    with Session(engine()) as db:
        assert db.get(Meeting, UUID(rid)) is None and not db.scalar(
            select(func.count()).select_from(MeetingChange).where(MeetingChange.recording_id == UUID(rid))
        )
