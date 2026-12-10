"""Loopback wire probe for the disposable baseline environment; no external ASR."""

import json
import os
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path
from uuid import uuid4

import httpx
from websockets.sync.client import connect


def main():
    if os.getenv("OPENLIFE_INTEGRATION") != "1" or os.environ.get("OPENLIFE_REMOTE_ASR_URL"):
        raise SystemExit("use the isolated baseline runner")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        sock.listen()
        port = sock.getsockname()[1]
        browser = os.getenv("OPENLIFE_CHECK_BROWSER") == "1"
        origin = f"http://127.0.0.1:{port}"
        server = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "scripts.convergence_web_fixture:app" if browser else "openlife.api:app",
                "--fd",
                str(sock.fileno()),
                "--ws",
                "websockets",
                "--ws-max-size",
                "33000",
                "--ws-max-queue",
                "2",
                "--no-access-log",
            ],
            pass_fds=(sock.fileno(),),
            env={**os.environ, "OPENLIFE_REALTIME_ENABLED": "1", "OPENLIFE_PUBLIC_URL": origin},
        )
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=5) as api:
            for _ in range(100):
                try:
                    if api.get("/readyz").is_success:
                        break
                except httpx.TransportError:
                    pass
                time.sleep(0.1)
            auth = api.post(
                "/api/v1/auth/register", json={"email": f"{uuid4()}@example.test", "password": uuid4().hex}
            )
            auth.raise_for_status()
            token = auth.json()["access_token"]
            api.headers["Authorization"] = f"Bearer {token}"
            policy = api.get("/api/v1/settings/privacy").json()["policy_version"]
            api.put(
                "/api/v1/settings/consent", json={"accepted": True, "policy_version": policy}
            ).raise_for_status()
            hello = {
                "v": 1,
                "token": token,
                "session_id": str(uuid4()),
                "channels": 1,
                "sample_rate": 16000,
                "recorded_at": "2026-12-04T07:00:00Z",
            }
            receipts = []
            started = time.monotonic()
            for frames in (2, 4, 4):
                with connect(f"ws://127.0.0.1:{port}/api/v2/realtime", proxy=None, compression=None) as ws:
                    ws.send(json.dumps(hello))
                    assert json.loads(ws.recv(timeout=5))["next_seq"] == 0
                    for seq in range(frames):
                        ws.send(struct.pack(">I", seq) + bytes(32000))
                        assert json.loads(ws.recv(timeout=5))["next_seq"] == seq + 1
                    if frames == 4:
                        ws.send(json.dumps({"type": "finish", "chunks": frames}))
                        receipts.append(json.loads(ws.recv(timeout=5))["recording_id"])
            assert len(set(receipts)) == 1
            assert api.get("/api/v1/recordings/" + receipts[0]).json()["size_bytes"] == 128044
            print(
                f"wire: disconnect/replay + two receipts, one 128044-byte WAV, {time.monotonic() - started:.3f}s"
            )
            if browser:
                api.put("/api/v1/settings/onboarding", json={"step": 4}).raise_for_status()
                script = Path(__file__).with_name("check-live-browser.cjs")
                subprocess.run(
                    ["node", str(script), origin, receipts[0]], input=token, text=True, check=True, timeout=90
                )
    finally:
        server.terminate()
        server.wait(timeout=10)


if __name__ == "__main__":
    main()
