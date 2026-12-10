"""Local QA: measure event arrival through Nginx using a licensed, synthetic evaluation conversation."""

import argparse
import json
import time
from pathlib import Path
from uuid import uuid4

import httpx


def run(base, audio):
    with httpx.Client(base_url=base, timeout=180, trust_env=False) as client:
        auth = client.post(
            "/api/v1/auth/register",
            json={
                "email": f"{uuid4().hex}@companion.example.test",
                "password": uuid4().hex,
            },
        )
        auth.raise_for_status()
        client.headers["Authorization"] = "Bearer " + auth.json()["access_token"]
        policy = client.get("/api/v1/settings/privacy").json()
        client.put(
            "/api/v1/settings/consent",
            json={
                "accepted": True,
                "policy_version": policy["policy_version"],
            },
        ).raise_for_status()
        with audio.open("rb") as clip:
            response = client.post(
                "/api/v1/recordings",
                content=clip,
                headers={
                    "Content-Type": "application/octet-stream",
                    "Idempotency-Key": uuid4().hex,
                },
            )
        response.raise_for_status()
        ident = response.json()["id"]
        try:
            deadline = time.monotonic() + 240
            while time.monotonic() < deadline:
                snapshot = client.get(f"/api/v2/activity/{ident}").json()
                if snapshot["record"]["status"] != "queued":
                    break
                time.sleep(0.7)
            assert snapshot["record"]["status"] == "ready", snapshot["record"]["status"]
            started, kind = time.monotonic(), ""
            history, stage_ids, stage_sequences = [], set(), []
            citations = 0
            with client.stream(
                "POST",
                "/api/v2/chat",
                headers={"Accept": "text/event-stream"},
                json={"query": "Where did we agree to meet at the library?", "mode": "llm"},
            ) as stream:
                stream.raise_for_status()
                assert stream.headers["content-type"].startswith("text/event-stream")
                for line in stream.iter_lines():
                    if line.startswith("event:"):
                        kind = line[6:].strip()
                    elif line.startswith("data:"):
                        payload = json.loads(line[5:])
                        detail = payload.get("phase", payload.get("event", payload.get("kind")))
                        history.append(
                            {
                                "event": kind,
                                "detail": detail,
                                "ms": round((time.monotonic() - started) * 1000),
                            }
                        )
                        if kind == "stage":
                            stage_ids.add(payload["run_id"])
                            stage_sequences.append(payload["sequence"])
                        elif kind == "answer":
                            assert payload["kind"] == "grounded" and payload["mode"] == "llm"
                            citations = len(payload["claims"])
                            assert all(x["source"]["recording_id"] == ident for x in payload["claims"])
            assert stage_sequences == [1, 2, 3] and len(stage_ids) == 1 and citations
            assert history[0]["detail"] == "request_started" and history[-1]["detail"] == "completed"
            return {
                "server_events": history,
                "citations": citations,
                "observed_stages": [e["stage"] for e in snapshot["events"]],
            }
        finally:
            client.delete(f"/api/v1/recordings/{ident}").raise_for_status()
            client.post("/api/v1/auth/logout").raise_for_status()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8080")
    parser.add_argument("--audio", type=Path, default=Path(".local/phase002/corpus/en_meeting.wav"))
    args = parser.parse_args()
    print(json.dumps(run(args.base, args.audio), ensure_ascii=False, indent=2))
