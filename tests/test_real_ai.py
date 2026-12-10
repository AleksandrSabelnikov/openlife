import hashlib
import os
import time
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from test_integration import account, consent, upload

pytestmark = [
    pytest.mark.real_ai,
    pytest.mark.skipif(
        not os.getenv("OPENLIFE_E2E_URL"), reason="requires a running full Compose deployment"
    ),
]


@pytest.mark.parametrize(
    ("filename", "sha256", "expected", "question"),
    [
        (
            "jfk.flac",
            "63a4b1e4c1dc655ac70961ffbf518acd249df237e5a0152faae9a4a836949715",
            "country",
            "What did he say about serving your country?",
        ),
        (
            "librispeech.wav",
            "799f78ed4beb4de7ceae3a809262d4ce242394342ccd1d58cef7d49dbc2def46",
            "middle classes",
            "What was said about the middle classes and their gospel?",
        ),
    ],
)
def test_audio_to_grounded_answer(filename, sha256, expected, question):
    path = Path(".local/fixtures") / filename
    data = path.read_bytes()
    assert hashlib.sha256(data).hexdigest() == sha256
    with httpx.Client(base_url=os.environ["OPENLIFE_E2E_URL"], timeout=240) as client:
        assert client.get("/readyz").status_code == 200
        auth, _ = account(client)
        consent(client, auth)
        scope = client.get("/api/v2/asr/config", headers=auth).raise_for_status().json()["scope"]
        client.put(
            "/api/v2/asr/consent", headers=auth, json={"accepted": True, "scope": scope}
        ).raise_for_status()
        key = uuid4().hex
        result = upload(client, auth, data, key)
        assert result.status_code == 202, result.text
        rid = result.json()["id"]
        assert upload(client, auth, data, key).json()["id"] == rid
        path = f"/api/v1/recordings/{rid}"
        try:
            deadline = time.monotonic() + 420
            while time.monotonic() < deadline:
                row = client.get(path, headers=auth).json()
                if row["status"] in ("ready", "failed"):
                    break
                time.sleep(2)
            assert row["status"] == "ready", row
            transcript = client.get(f"{path}/transcript", headers=auth).json()
            assert transcript["provider"].startswith("tailnet-whisper:")
            assert transcript["language"] == "en"
            assert any(
                expected in item["text"].lower() and item["end"] > item["start"]
                for item in transcript["segments"]
            ), transcript
            for seg in transcript["segments"]:
                assert (
                    client.post(
                        f"/api/v2/conversations/{rid}/memory",
                        headers=auth,
                        json={"segment_id": seg["id"], "quote": seg["text"]},
                    ).status_code
                    == 200
                )
            events = client.get("/api/v1/timeline", headers=auth).json()
            assert events and all(item["evidence"] == "reported_speech" for item in events)
            memories = client.get("/api/v1/memories", headers=auth).json()
            assert memories and all(item["source"]["recording_id"] == rid for item in memories)
            query = {"query": question}
            result = client.post("/api/v1/search", headers=auth, json=query)
            assert result.status_code == 200 and result.json(), result.text
            answer = client.post("/api/v1/answers", headers=auth, json=query).json()
            assert answer["kind"] == "asr_excerpts", answer
            segments = {item["id"]: item["text"] for item in transcript["segments"]}
            assert any(expected in cite["quote"].lower() for cite in answer["citations"]), answer
            assert all(
                cite["quote"] == segments[cite["segment_id"]] and cite["recording_id"] == rid
                for cite in answer["citations"]
            )
        finally:
            assert client.delete(path, headers=auth).status_code == 204
        assert client.get(f"{path}/transcript", headers=auth).status_code == 404
