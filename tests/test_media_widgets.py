import os
from io import BytesIO
from uuid import UUID
from xml.etree import ElementTree
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from test_integration import ASRStub, EmbeddingStub, account, consent, upload
from test_unit import wav

from openlife import api, pipeline
from openlife.db import engine

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        os.getenv("OPENLIFE_INTEGRATION") != "1", reason="isolated DB and object storage required"
    ),
]


def test_independent_source_and_export_follow_record_ownership_and_deletion(monkeypatch, tmp_path):
    monkeypatch.setattr(pipeline, "asr_provider", ASRStub)
    monkeypatch.setattr(pipeline, "embedding_provider", EmbeddingStub)
    client = TestClient(api.app)
    owner, _ = account(client)
    other, _ = account(client)
    consent(client, owner)
    audio = wav(tmp_path / "sample.wav", 1).read_bytes()
    response = upload(client, owner, audio)
    assert response.status_code == 202
    ident = response.json()["id"]
    base = f"/api/v2/media/{ident}"
    minutes = f"/api/v2/conversations/{ident}/minutes"
    assert client.get(minutes, headers=owner).status_code == 409
    assert client.get(minutes + ".docx", headers=other).status_code == 404
    assert client.get(base + "/source", headers=other).status_code == 404
    assert client.get(base + "/source", headers=owner).status_code == 409
    with Session(engine()) as session, session.begin():
        assert pipeline.process(session, UUID(ident)) == ("ready", None)
    source = client.get(base + "/source", headers=owner)
    assert source.content == audio and source.headers["content-disposition"].startswith("attachment;")
    text = client.get(base + "/transcript.txt", headers=owner)
    assert text.status_code == 200 and "I need to send the report." in text.text
    assert text.headers["cache-control"] == "no-store"
    task = client.get(f"/api/v2/activity/{ident}/tasks", headers=owner).json()[0]
    client.patch(
        f"/api/v1/tasks/{task['id']}",
        headers=owner,
        json={"description": "Отчёт <А&Б>", "status": "accepted"},
    ).raise_for_status()
    section = next(s for s in client.get(minutes, headers=owner).json()["sections"] if s["id"] == "tasks")
    assert section["items"][0]["text"] == "Отчёт <А&Б>"
    assert section["items"][0]["quote"] == task["source"]["quote"]
    binary = client.get(minutes + ".docx", headers=owner)
    assert binary.status_code == 200
    with ZipFile(BytesIO(binary.content)) as docx:
        body = ElementTree.fromstring(docx.read("word/document.xml"))
        assert "Подтверждено: Отчёт <А&Б>" in "".join(body.itertext())
    assert client.get(base + "/transcript.txt", headers=other).status_code == 404
    assert client.delete(f"/api/v1/recordings/{ident}", headers=owner).status_code == 204
    assert client.get(base + "/source", headers=owner).status_code == 404
    assert client.get(base + "/transcript.txt", headers=owner).status_code == 404
    assert client.get(minutes + ".docx", headers=owner).status_code == 404
