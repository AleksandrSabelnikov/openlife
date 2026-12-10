import asyncio
import io
import wave
from contextlib import nullcontext
from uuid import uuid4

import httpx
import pytest
from starlette.requests import Request
from starlette.responses import Response

from openlife import api, remote_asr
from openlife.audio import normalize
from openlife.config import Settings


@pytest.fixture
def cfg(monkeypatch):
    for key in ("MAX_UPLOAD_BYTES", "MAX_AUDIO_SECONDS", "REMOTE_ASR_BEAM_SIZE"):
        monkeypatch.delenv(f"OPENLIFE_{key}", raising=False)
    return Settings(
        _env_file=None,
        database_url="unused",
        redis_url="unused",
        s3_endpoint="unused",
        s3_access_key="unused",
        s3_secret_key="unused",
        compatible_url="https://gateway.example/v1",
        embedding_model="test-model",
    )


def test_chunked_264_mib_wav_upload_and_normalization(monkeypatch, cfg):
    # Synthetic CD-quality stereo PCM. Exercise streaming and ffmpeg without external services.
    size = 264 * 1024 * 1024
    header = io.BytesIO()
    with wave.open(header, "wb") as wav:
        wav.setparams((2, 2, 44100, 0, "NONE", "not compressed"))
    prefix = bytearray(header.getvalue())
    prefix[4:8] = (size - 8).to_bytes(4, "little")
    prefix[40:44] = (size - 44).to_bytes(4, "little")
    monkeypatch.setattr(api, "settings", lambda: cfg)
    monkeypatch.setattr(api, "engine", lambda: None)
    monkeypatch.setattr(api, "Session", lambda _: nullcontext())
    monkeypatch.setattr(api, "can_process", lambda *_: True)
    block = bytes(1024 * 1024)
    remaining = size

    async def receive():
        nonlocal remaining
        chunk = bytes(prefix) if remaining == size else block[:remaining]
        remaining -= len(chunk)
        return {"type": "http.request", "body": chunk, "more_body": remaining > 0}

    def check_staged(_user, _key, path, count, _digest, _time, _prefer):
        assert path.stat().st_size == count == size
        normalized = path.with_suffix(".wav")
        normalize(path, normalized, cfg.max_audio_seconds)
        with wave.open(str(normalized)) as wav:
            assert abs(wav.getnframes() / wav.getframerate() - (size - 44) / (44100 * 4)) < 0.001
        return "staged", False

    monkeypatch.setattr(api, "ingest", check_staged)
    request = Request({"type": "http", "headers": [(b"content-type", b"application/octet-stream")]}, receive)
    assert asyncio.run(api.upload_recording(request, Response(), uuid4(), uuid4().hex)) == "staged"


def test_gpu_request_uses_verified_model_and_anonymous_audio(monkeypatch, tmp_path, cfg):
    from openlife import config

    path = tmp_path / "private-original-name.wav"
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(32000))
    monkeypatch.setattr(config, "settings", lambda: cfg)
    routes = []

    def handle(request):
        routes.append(request.url.path)
        if request.method == "GET":
            return httpx.Response(200, json={"data": [{"id": remote_asr.MODEL}]})
        body = request.read()
        assert path.name.encode() not in body
        assert b'filename="audio.wav"' in body and path.read_bytes() in body
        assert b'name="beam_size"\r\n\r\n1\r\n' in body and b'name="vad_filter"\r\n\r\ntrue\r\n' in body
        return httpx.Response(200, json={"language": "ru", "segments": []})

    client = httpx.Client
    monkeypatch.setattr(
        httpx, "Client", lambda **kwargs: client(transport=httpx.MockTransport(handle), **kwargs)
    )
    provider = remote_asr.TailnetWhisper("http://100.64.0.1:8091/v1/transcriptions")
    assert provider.transcribe(path) == ("ru", [])
    assert routes == ["/v1/models", "/v1/transcriptions"]


def test_chunked_asr_keeps_every_frame_and_absolute_times(tmp_path, cfg, monkeypatch):
    from io import BytesIO
    from threading import Barrier, Lock

    from openlife import config
    from openlife.models_gateway import Segment

    rate = 16000
    # Distinct PCM on either side of a pause close to the nominal cut.
    frames = b"\x30\x00" * (9 * rate) + bytes(2 * rate) + b"\x60\x00" * (8 * rate)
    path = tmp_path / "meeting.wav"
    with wave.open(str(path), "wb") as w:
        w.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        w.writeframes(frames)
    monkeypatch.setattr(
        config,
        "settings",
        lambda: cfg.model_copy(update={"remote_asr_chunk_seconds": 10, "remote_asr_parallel_chunks": 2}),
    )
    client = httpx.Client
    transport = httpx.MockTransport(
        lambda req: httpx.Response(200, json={"data": [{"id": remote_asr.MODEL}]})
    )
    monkeypatch.setattr(httpx, "Client", lambda **kw: client(transport=transport, **kw))
    provider = remote_asr.TailnetWhisper("http://100.64.0.1:8091/v1/transcriptions")
    parts = {}
    lock, both = Lock(), Barrier(2)

    def recognize(client, audio, duration, beam_size):
        with wave.open(BytesIO(audio.read())) as w:
            pcm = w.readframes(w.getnframes())
        key = "first" if pcm.startswith(b"\x30\x00") else "second"
        with lock:
            parts[key] = pcm
        both.wait(timeout=5)
        return "ru", [Segment(0, duration, key)]

    monkeypatch.setattr(provider, "_request", recognize)
    language, segments = provider.transcribe(path)
    assert language == "ru" and [s.text for s in segments] == ["first", "second"]
    assert parts["first"] + parts["second"] == frames
    assert 9 < segments[0].end == segments[1].start < 10
    assert segments[0].start == 0 and segments[-1].end == 18
