import struct
import wave
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from openlife import live_priority, realtime
from openlife.api import app
from openlife.live_review import LiveReview
from openlife.pcm_windows import WindowClock


def frame(seq, pcm):
    return struct.pack(">I", seq) + pcm


def test_preview_tags_are_provisional_and_respect_negation():
    assert realtime.live_tags("Я отправлю афишу в печать до среды.") == ["commitment", "deadline"]
    assert realtime.live_tags("Мы договорились открыть выставку.") == ["decision"]
    assert realtime.live_tags("Мы не договорились открыть выставку.") == []
    assert realtime.live_tags("Мы решили это?") == ["question"]


def test_window_clock_never_discards_quiet_audio_or_moves_with_packet_boundaries():
    voice = b"\xff\x07" * 16000
    quiet = b"\x03\x00" * 16000
    pcm = voice * 3 + quiet + voice * 10

    def windows(block):
        clock = WindowClock()
        buf = bytearray()
        windows = []
        for i in range(0, len(pcm), block):
            buf.extend(pcm[i : i + block])
            while pair := clock.pop(buf):
                windows.append(pair)
        return windows

    assert windows(640) == windows(32000) == [(0, 128000), (128000, 384000)]


def test_window_identity_review_and_repeated_statement():
    review = LiveReview(uuid4())
    sample = {"start": 2, "end": 3, "text": "We decided to publish on Friday."}
    one = review.offer(0, [sample])[0]["id"]
    with pytest.raises(ValueError):
        review.confirm(["not-issued"])
    decision = review.confirm([one])[0]
    with pytest.raises(ValueError):
        review.confirm([one])
    two = review.offer(128000, [{**sample, "start": 6, "end": 7}])[0]["id"]
    updated = review.confirm([two])[0]
    assert decision["id"] == updated["id"] and updated["version"] == 2
    assert updated["source"]["window_segment_id"] == two and updated["state"] == "proposed"


def test_model_input_cannot_contain_source_text_or_account_identifiers(monkeypatch):
    import asyncio

    from openlife.llm import ProviderEvent

    window = live_priority.PriorityWindow()
    for i, kind in enumerate(["task", "decision", "deadline"]):
        window.update(
            [{"kind": kind, "id": str(i), "text": "alice@example.test", "source": {"quote": "private"}}]
        )
    batch = window.batch()
    assert not window.batch()

    async def stream(system, payload):
        assert payload == {
            "signals": [{"index": i, "kind": kind} for i, kind in enumerate(["task", "decision", "deadline"])]
        }
        yield ProviderEvent(kind="delta", text='{"indices":[2]}')

    monkeypatch.setattr(live_priority, "completions", stream)
    assert asyncio.run(live_priority.prioritize(batch)) == ["2"]


def test_replay_preserves_samples_and_detects_conflict(tmp_path):
    take = realtime.Capture()
    assert take.append(frame(0, b"\x01\x80")) == "ack"
    assert take.append(frame(2, b"aa")) == "resend"
    assert take.append(frame(0, b"\x01\x80")) == "ack"
    with pytest.raises(ValueError, match="conflicting"):
        take.append(frame(0, b"xx"))
    take.append(frame(1, b"\x00\x7f"))
    realtime.wav(tmp_path / "out.wav", take.audio)
    with wave.open(str(tmp_path / "out.wav")) as audio:
        assert audio.getframerate() == 16000
        assert audio.readframes(99) == b"\x01\x80\x00\x7f"


@pytest.mark.integration
def test_reconnect_receipt_and_tenant_consent(monkeypatch):
    import os

    if os.getenv("OPENLIFE_INTEGRATION") != "1":
        pytest.skip("isolated PostgreSQL + S3 required")
    from test_integration import account, consent

    monkeypatch.setenv("OPENLIFE_REALTIME_ENABLED", "1")
    client = TestClient(app, client=("127.0.0.1", 5001))
    owner, _ = account(client)
    other, _ = account(client)
    hello = {
        "v": 1,
        "token": owner["Authorization"].split()[1],
        "session_id": str(uuid4()),
        "recorded_at": "2026-12-04T07:00:00Z",
        "sample_rate": 16000,
        "channels": 1,
    }

    def connect():
        return client.websocket_connect("/api/v2/realtime")

    with connect() as ws:
        ws.send_json(hello)
        with pytest.raises(WebSocketDisconnect) as denied:
            ws.receive_json()
        assert denied.value.code == 1008
    consent(client, owner)
    consent(client, other)
    enroll = {"label": "Recorder", "platform": "desktop"}
    registered = client.put("/api/v2/devices/current", headers=owner, json=enroll).json()
    assert registered["current"] and "login_hash" not in registered
    assert client.put("/api/v2/devices/current", headers=owner, json=enroll).json()["id"] == registered["id"]
    assert client.get("/api/v2/devices", headers=other).json() == []
    revoke = "/api/v2/devices/" + registered["id"]
    assert client.delete(revoke, headers=other).status_code == 404
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/api/v2/realtime", headers={"origin": "https://unrelated.example"}):
            pytest.fail("cross-origin connection admitted")
    receipts = []
    for finish in [False, True, True]:
        with connect() as ws:
            ws.send_json(hello)
            assert ws.receive_json()["next_seq"] == 0
            ws.send_bytes(frame(1, b"xx"))
            assert ws.receive_json()["type"] == "resend"
            for _ in range(2):
                ws.send_bytes(frame(0, bytes(3200)))
                assert ws.receive_json()["next_seq"] == 1
            active = "/api/v2/realtime/active"
            assert client.get(active, headers=owner).json()["session"]["samples"] == 1600
            assert client.get(active, headers=other).json()["session"] is None
            if finish:
                ws.send_json({"type": "finish", "chunks": 1})
                receipts.append(ws.receive_json()["recording_id"])
    assert receipts[0] == receipts[1]
    assert client.get("/api/v2/realtime/active", headers=owner).json()["session"] is None
    url = f"/api/v1/recordings/{receipts[0]}"
    assert client.get(url, headers=owner).json()["size_bytes"] == 3244
    assert client.get(url, headers=other).status_code == 404
    params = {"since": "2026-12-04T00:00:00Z", "until": "2026-12-05T00:00:00Z"}
    timeline = "/api/v2/life/timeline"
    assert client.get(timeline, params=params, headers=owner).json()["items"][0]["id"] == receipts[0]
    assert client.get(timeline, params=params, headers=other).json()["items"] == []
    with connect() as ws:
        ws.send_json(hello)
        assert ws.receive_json()["type"] == "ready"
        consent(client, owner, accepted=False)
        ws.send_bytes(frame(0, bytes(3200)))
        with pytest.raises(WebSocketDisconnect) as revoked:
            ws.receive_json()
        assert revoked.value.code == 1008
    consent(client, owner)
    with connect() as ws:
        ws.send_json(hello)
        assert ws.receive_json()["type"] == "ready"
        assert client.delete(revoke, headers=owner).status_code == 204
        ws.send_bytes(frame(0, bytes(3200)))
        with pytest.raises(WebSocketDisconnect) as revoked_device:
            ws.receive_json()
        assert revoked_device.value.code == 1008
    assert client.get(url, headers=owner).status_code == 401
