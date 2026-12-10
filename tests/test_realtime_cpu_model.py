"""Optional real CPU ASR, PG/S3, WS, provenance and deletion on a synthetic meeting.

Only the GPU adapter and embedding service are substituted. The former calls a real
local model in an isolated interpreter; the latter is the existing controlled test double.
"""

import json
import os
import struct
import subprocess
import wave
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from openlife import api_v2, pipeline, realtime
from openlife.api import app
from openlife.config import settings
from openlife.db import engine
from openlife.models_gateway import Segment


@pytest.mark.integration
def test_cpu_live_to_final_sources(monkeypatch):
    binary = os.getenv("OPENLIFE_QA_WHISPER_PYTHON")
    if not binary or os.getenv("OPENLIFE_INTEGRATION") != "1":
        pytest.skip("optional offline CPU model and disposable storage required")
    from test_integration import EmbeddingStub, account, consent

    root = Path(__file__).resolve().parents[1]
    model = os.environ["OPENLIFE_QA_WHISPER_MODEL"]
    cli = """
import sys,json,wave,numpy as np
from faster_whisper import WhisperModel
m=WhisperModel(sys.argv[1],device='cpu',compute_type='int8',cpu_threads=2,local_files_only=True)
with wave.open(sys.argv[2]) as w:
    assert (w.getframerate(),w.getnchannels(),w.getsampwidth())==(16000,1,2)
    samples=np.frombuffer(w.readframes(w.getnframes()),dtype='<i2').astype(np.float32)/32768
rows,_=m.transcribe(samples,language='en',beam_size=1,temperature=0,condition_on_previous_text=False)
print(json.dumps([[s.start,s.end,s.text] for s in rows]))
"""

    def offline(self, path):
        result = subprocess.run(
            [binary, "-c", cli, model, str(path)],
            capture_output=True,
            check=True,
            timeout=60,
            env={"PATH": os.environ["PATH"], "HF_HUB_OFFLINE": "1", "OPENBLAS_NUM_THREADS": "1"},
        )
        return "en", [Segment(*s) for s in json.loads(result.stdout)]

    cfg = settings().model_copy(update={"remote_asr_url": "http://100.64.0.10:8091/v1/transcriptions"})
    for module in (api_v2, pipeline, realtime):
        monkeypatch.setattr(module, "settings", lambda: cfg)
    monkeypatch.setattr(realtime.TailnetWhisper, "transcribe", offline)
    monkeypatch.setattr(realtime.TailnetWhisper, "name", "cpu-qa:tiny")
    monkeypatch.setattr(pipeline, "embedding_provider", EmbeddingStub)
    monkeypatch.setenv("OPENLIFE_REALTIME_ENABLED", "1")
    client = TestClient(app, client=("127.0.0.1", 5002))
    owner, _ = account(client)
    stranger, _ = account(client)
    consent(client, owner)
    remote = client.get("/api/v2/asr/config", headers=owner).json()
    assert client.put(
        "/api/v2/asr/consent", headers=owner, json={"accepted": True, "scope": remote["scope"]}
    ).is_success
    hello = {
        "v": 1,
        "token": owner["Authorization"].split()[1],
        "session_id": str(uuid4()),
        "recorded_at": "2026-12-04T07:00:00Z",
        "sample_rate": 16000,
        "channels": 1,
    }
    proposals = []
    with (
        client.websocket_connect("/api/v2/realtime") as ws,
        wave.open(str(root / ".local/phase002/corpus/en_meeting.wav")) as audio,
    ):
        ws.send_json(hello)
        assert ws.receive_json()["asr"]
        n = 0
        while raw := audio.readframes(16000):
            ws.send_bytes(struct.pack(">I", n) + raw)
            n += 1
            msg = ws.receive_json()
            if msg["type"] == "interim":
                seg = msg["segments"]
                assert ws.receive_json()["type"] == "ack"
                if seg:
                    ws.send_json({"type": "confirm_segments", "ids": [s["id"] for s in seg]})
                    result = ws.receive_json()
                    assert result["type"] == "proposals"
                    assert all(
                        p["source"]["window_segment_id"] in {s["id"] for s in seg} for p in result["items"]
                    )
                    proposals.extend(result["items"])
            else:
                assert msg["type"] == "ack"
        assert proposals
        assert client.get("/api/v1/memories", headers=owner).json() == []
        assert client.get("/api/v1/tasks", headers=owner).json() == []
        ws.send_json({"type": "finish", "chunks": n})
        ident = ws.receive_json()["recording_id"]
    with Session(engine()) as session, session.begin():
        assert pipeline.process(session, UUID(ident)) == ("ready", None)
    path = f"/api/v1/recordings/{ident}"
    transcript = client.get(path + "/transcript", headers=owner).json()
    assert transcript["provider"] == "cpu-qa:tiny"
    ids = {s["id"] for s in transcript["segments"]}
    memories = client.get("/api/v1/memories", headers=owner).json()
    assert memories and all(m["source"]["segment_id"] in ids for m in memories)
    assert all(t["status"] == "suggested" for t in client.get("/api/v1/tasks", headers=owner).json())
    assert client.get(path + "/transcript", headers=stranger).status_code == 404
    assert client.delete(path, headers=owner).status_code == 204
    assert client.get("/api/v1/memories", headers=owner).json() == []
