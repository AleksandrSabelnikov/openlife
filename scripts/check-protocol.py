"""Time a new local protocol from the first upload byte to opening its genuine DOCX. Synthetic QA only."""

import argparse
import json
import time
import wave
from datetime import datetime
from io import BytesIO
from pathlib import Path
from time import monotonic
from uuid import uuid4
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import httpx


def run(path, gpu):
    with wave.open(str(path)) as audio:
        duration = audio.getnframes() / audio.getframerate()
    with httpx.Client(base_url="http://127.0.0.1:8080", timeout=300, trust_env=False) as c:
        user = {"email": f"{uuid4().hex}@protocol.example.test", "password": uuid4().hex}
        c.headers["Authorization"] = (
            "Bearer " + c.post("/api/v1/auth/register", json=user).raise_for_status().json()["access_token"]
        )
        version = c.get("/api/v1/settings/privacy").raise_for_status().json()["policy_version"]
        c.put(
            "/api/v1/settings/consent", json={"accepted": True, "policy_version": version}
        ).raise_for_status()
        if gpu:
            scope = c.get("/api/v2/asr/config").raise_for_status().json()["scope"]
            assert (
                scope
                and c.put("/api/v2/asr/consent", json={"accepted": True, "scope": scope})
                .raise_for_status()
                .json()["enabled"]
            )
        rid = None
        try:
            start = monotonic()
            with path.open("rb") as f:
                receipt = c.post(
                    "/api/v1/recordings",
                    headers={
                        "Idempotency-Key": uuid4().hex,
                        "Content-Type": "application/octet-stream",
                        "Content-Length": str(path.stat().st_size),
                    },
                    content=f,
                )
            receipt.raise_for_status()
            rid = receipt.json()["id"]
            upload = monotonic() - start
            while monotonic() - start < 1800:
                try:
                    reply = c.get(f"/api/v2/activity/{rid}")
                    if reply.status_code in (502, 503, 504):
                        time.sleep(1)
                        continue
                    snap = reply.raise_for_status().json()
                except httpx.TransportError:
                    time.sleep(1)
                    continue
                if snap["record"]["status"] not in ("uploading", "queued"):
                    break
                time.sleep(0.35)
            assert snap["record"]["status"] == "ready", (
                snap["record"]["status"],
                snap["record"]["error_code"],
                snap["events"],
            )
            ready = monotonic() - start
            url = f"/api/v2/conversations/{rid}/minutes"
            doc = c.get(url).raise_for_status().json()
            preview = monotonic() - start
            response = c.get(url + ".docx").raise_for_status()
            with ZipFile(BytesIO(response.content)) as z:
                root = ET.fromstring(z.read("word/document.xml"))
            text = " ".join(root.itertext()).casefold()
            assert "протокол встречи" in text and any(s["items"] for s in doc["sections"])
            export = monotonic() - start
            transcript = c.get(f"/api/v1/recordings/{rid}/transcript").raise_for_status().json()
            assert transcript["segments"] and max(s["end"] for s in transcript["segments"]) > duration * 0.95
            if gpu:
                assert transcript["provider"].startswith("tailnet-whisper:")

            repeat_start = monotonic()
            with path.open("rb") as f:
                repeat = c.post(
                    "/api/v1/recordings",
                    headers={
                        "Idempotency-Key": uuid4().hex,
                        "Content-Type": "application/octet-stream",
                        "Content-Length": str(path.stat().st_size),
                        "Prefer": "return-existing",
                    },
                    content=f,
                )
            assert (
                repeat.status_code == 200
                and repeat.json()["id"] == rid
                and repeat.headers["Preference-Applied"] == "return-existing"
            )
            assert c.get(url + ".docx").raise_for_status().content.startswith(b"PK")
            repeated = monotonic() - repeat_start

            def secs(e):
                return datetime.fromisoformat(e["at"]).timestamp()

            return {
                "fixture": "Repeated original eSpeak Russian meeting; 48 kHz stereo PCM16",
                "bytes": path.stat().st_size,
                "audio_seconds": round(duration, 3),
                "provider": transcript["provider"],
                "new_upload": True,
                "upload_receipt_seconds": round(upload, 3),
                "ready_after_upload_start_seconds": round(ready, 3),
                "minutes_preview_seconds": round(preview, 3),
                "docx_verified_seconds": round(export, 3),
                "same_owner_repeat_upload_and_docx_seconds": round(repeated, 3),
                "transcript_segments": len(transcript["segments"]),
                "last_transcript_end_seconds": transcript["segments"][-1]["end"],
                "sections": {s["id"]: len(s["items"]) for s in doc["sections"]},
                "docx_bytes": len(response.content),
                "phase_seconds_to_next_event": {
                    e["stage"]: round(secs(n) - secs(e), 3)
                    for e, n in zip(snap["events"], snap["events"][1:])
                },
            }
        finally:
            if rid:
                c.delete(f"/api/v1/recordings/{rid}").raise_for_status()
            c.post("/api/v1/auth/logout").raise_for_status()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("path", type=Path)
    p.add_argument(
        "--gpu", action="store_true", help="Consent to configured GPU for this synthetic fixture only"
    )
    args = p.parse_args()
    print(json.dumps(run(args.path, args.gpu), indent=2, ensure_ascii=False))
