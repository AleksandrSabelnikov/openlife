"""Exercise a fresh local profile, offline inference, restart and byte-range playback."""

import argparse
import io
import math
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import wave
from array import array
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import ZipFile

import httpx


def tone():
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", ""))
        wav.writeframes(array("h", (int(6000 * math.sin(i * 0.17)) for i in range(32000))).tobytes())
    return out.getvalue()


@contextmanager
def launch(command, state):
    stop_file = state / f"stop-{uuid4().hex}"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with subprocess.Popen(
        [
            *command,
            "--data-dir",
            str(state),
            "--headless",
            "--stop-file",
            str(stop_file),
            "--port",
            str(port),
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        text=True,
    ) as proc:
        try:
            if "OpenLife:" not in proc.stdout.readline():
                raise RuntimeError("Unable to start OpenLife")
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=30) as c:
                c.get("/readyz").raise_for_status()
                assert 'id="root"' in c.get("/app").raise_for_status().text
                assert c.get("/app", headers={"Host": "invalid.example"}).status_code == 400
                assert c.get("/app", headers={"Origin": "https://invalid.example"}).status_code == 403
                yield c
        finally:
            stop_file.touch()
            if proc.wait(timeout=45):
                raise RuntimeError("Desktop exited unsuccessfully")


def check(command, state, audio, expect_speech, dialog=False):
    credentials = {"username": "demo", "password": secrets.token_urlsafe(24)}
    with launch(command, state) as c:
        catalog = "/api/v2/desktop/whisper"
        ai = "/api/v2/desktop/ai"
        assert c.get(ai).status_code == 401
        assert c.post(ai).status_code == 401
        assert c.delete(ai).status_code == 401
        updates = "/api/v2/desktop/updates"
        assert c.get(updates).status_code == 401
        assert c.post(updates + "/enable").status_code == 401
        assert c.get(catalog).status_code == 401
        assert c.post(catalog + "/base").status_code == 401
        speakers = "/api/v2/desktop/speakers"
        assert c.put(speakers, params={"enabled": True}).status_code == 401
        token = c.post("/api/v1/auth/register", json=credentials).raise_for_status().json()["access_token"]
        c.headers["Authorization"] = "Bearer " + token
        assert c.get(catalog).raise_for_status().json()["active"] == "tiny"
        setup = c.get(ai).raise_for_status().json()
        assert not setup["installed"] and not setup["partial"] and not setup["job"]
        assert c.put("/api/v2/model-key", json={"provider": "builtin"}).status_code == 409
        assert not c.get("/api/v2/chat/config").raise_for_status().json()["local_ai"]
        info = c.get(updates).raise_for_status().json()
        assert not info["automatic"] and info["state"] == "idle" and info["current"]
        assert c.post(updates + "/unknown").status_code == 404
        assert c.put(catalog + "/base").status_code == 409
        assert c.put(speakers, params={"enabled": True}).status_code == 409
        assert c.post(catalog + "/unknown").status_code == 404
        c.put(catalog + "/tiny").raise_for_status()
        privacy = c.get("/api/v1/settings/privacy").raise_for_status().json()
        c.put(
            "/api/v1/settings/consent", json={"accepted": True, "policy_version": privacy["policy_version"]}
        ).raise_for_status()
        speech = c.get("/api/v2/asr/config").raise_for_status().json()
        assert speech["local"] and not speech["enabled"]
        c.put("/api/v2/asr/consent", json={"accepted": True, "scope": speech["scope"]}).raise_for_status()
        if dialog:
            c.post(catalog + "/speakers").raise_for_status()
            deadline = time.monotonic() + 180
            while time.monotonic() < deadline:
                status = c.get(catalog).raise_for_status().json()
                if status["job"]["state"] in ("failed", "done"):
                    break
                time.sleep(1)
            assert status["speakers"]["installed"] and not status["speakers"]["enabled"], status["job"]
            c.put(speakers, params={"enabled": True}).raise_for_status()
        row = (
            c.post(
                "/api/v1/recordings",
                content=audio,
                headers={"content-type": "application/octet-stream", "idempotency-key": uuid4().hex},
            )
            .raise_for_status()
            .json()
        )
        rid = row["id"]
        deadline = time.monotonic() + 90
        while row["status"] == "queued" and time.monotonic() < deadline:
            time.sleep(0.5)
            row = c.get("/api/v1/recordings").raise_for_status().json()[0]
        assert row["status"] == "ready", (row["status"], row.get("error_code"))
    with launch(command, state) as c:
        url = f"/api/v2/media/{rid}/audio"
        assert c.post("/api/v2/desktop/stop").status_code == 401
        assert c.get(url).status_code in (401, 403)
        token = c.post("/api/v1/auth/login", json=credentials).raise_for_status().json()["access_token"]
        c.headers["Authorization"] = "Bearer " + token
        assert c.get(catalog).raise_for_status().json()["override"]
        transcript = c.get(f"/api/v1/recordings/{rid}/transcript").raise_for_status().json()
        assert transcript["provider"] == "local:whisper-tiny"
        if expect_speech:
            assert transcript["segments"]
        # Recorder uploads have no explicit title. Open the workspace just as the UI does.
        meeting = f"/api/v2/meetings/{rid}"
        workspace = c.get(meeting).raise_for_status().json()
        title = workspace["title"] or workspace["info"]["title"]
        word = c.get(f"{meeting}/export/docx").raise_for_status()
        with ZipFile(io.BytesIO(word.content)) as archive:
            document = ElementTree.fromstring(archive.read("word/document.xml"))
            assert title in "".join(document.itertext())
        markdown = c.get(f"{meeting}/export/md").raise_for_status()
        assert markdown.text.startswith(f"# {title}\n")
        if dialog:
            result = c.get(f"/api/v2/conversations/{rid}").raise_for_status().json()
            labels = [s["speaker"] for s in result["segments"]]
            assert labels == ["speaker-1", "speaker-2"] * 2, labels
            assert c.get("/api/v2/voice").json() == {"available": True, "enrolled": False}
            c.put(speakers, params={"enabled": False}).raise_for_status()
            assert not c.get("/api/v2/voice").json()["available"]
            print("Two alternating speakers, four segments, no voice enrollment OK")
        response = c.get(url, headers={"Range": "bytes=20-128"})
        assert response.status_code == 206 and response.content == audio[20:129]
        assert c.get(url).content == audio
        playback = c.post(f"/api/v2/meetings/{rid}/playback").raise_for_status().json()
        del c.headers["Authorization"]
        assert c.get(playback["url"], headers={"Range": "bytes=-100"}).content == audio[-100:]
        c.post("/api/v2/desktop/stop", headers={"Authorization": "Bearer " + token}).raise_for_status()
        print("Offline transcription, restart, original audio and media cookie OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path)
    parser.add_argument("--model-dir", type=Path)
    parser.add_argument("--synthetic-speech", type=Path)
    parser.add_argument(
        "--dialog", action="store_true", help="Download speaker models and check A-B-A-B speech"
    )
    args = parser.parse_args()
    if args.dialog and not args.synthetic_speech:
        parser.error("--dialog requires --synthetic-speech")
    cmd = [str(args.binary.resolve())] if args.binary else [sys.executable, "-m", "openlife.desktop"]
    if args.model_dir:
        cmd.extend(["--model-dir", str(args.model_dir.resolve())])
    with tempfile.TemporaryDirectory(prefix="OpenLife test ", dir=os.environ.get("LOCALAPPDATA")) as temp:
        check(
            cmd,
            Path(temp),
            args.synthetic_speech.read_bytes() if args.synthetic_speech else tone(),
            bool(args.synthetic_speech),
            args.dialog,
        )
