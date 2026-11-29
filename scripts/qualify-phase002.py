"""Compare a running Phase 001 with Phase 002 on the predeclared paired corpus."""

import argparse
import itertools
import json
import math
import re
import subprocess
import time
from pathlib import Path
from uuid import uuid4

import httpx

WORD = re.compile(r"[^\W_]+")


def words(value):
    return WORD.findall(value.casefold().replace("ё", "е"))


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, e in enumerate(a, 1):
        current = [i]
        for j, f in enumerate(b, 1):
            current.append(min(row[j] + 1, current[j - 1] + 1, row[j - 1] + (e != f)))
        row = current
    return row[-1]


def der(reference, hypothesis):
    end = max([right for _, right, _ in reference + hypothesis], default=0)
    points = [(i + 0.5) / 100 for i in range(math.ceil(end * 100))]
    ref_labels = sorted({name for _, _, name in reference})
    hyp_labels = sorted({name for _, _, name in hypothesis}) + [None] * len(ref_labels)
    ref = [{name for start, stop, name in reference if start <= p < stop} for p in points]
    hyp = [{name for start, stop, name in hypothesis if start <= p < stop} for p in points]
    maximum = sum(max(len(a), len(b)) for a, b in zip(ref, hyp, strict=True))
    correct = max(
        sum(
            sum(target in h for label, target in zip(ref_labels, mapping, strict=True) if label in r)
            for r, h in zip(ref, hyp, strict=True)
        )
        for mapping in itertools.permutations(hyp_labels, len(ref_labels))
    )
    return (maximum - correct) / sum(map(len, ref))


def call(client, method, path, **kwargs):
    result = client.request(method, path, **kwargs)
    if not result.is_success:
        raise RuntimeError(f"{method} {path.split('?')[0]} failed with HTTP {result.status_code}")
    return result.json() if result.status_code != 204 else None


def one(client, corpus_dir, item, *, v2, remote_asr=False):
    creds = {"email": f"{uuid4().hex}@evaluation.example.test", "password": uuid4().hex}
    token = call(client, "POST", "/api/v1/auth/register", json=creds)["access_token"]
    client.headers["Authorization"] = f"Bearer {token}"
    policy = call(client, "GET", "/api/v1/settings/privacy")
    call(
        client,
        "PUT",
        "/api/v1/settings/consent",
        json={"accepted": True, "policy_version": policy["policy_version"]},
    )
    if remote_asr:
        cfg = call(client, "GET", "/api/v2/asr/config")
        if not cfg["available"]:
            raise RuntimeError("GPU ASR profile is not enabled")
        grant = call(client, "PUT", "/api/v2/asr/consent", json={"accepted": True, "scope": cfg["scope"]})
        if not grant["enabled"]:
            raise RuntimeError("evaluation account could not opt in to GPU ASR")
    data = (corpus_dir / f"{item['id']}.wav").read_bytes()
    start = time.monotonic()
    record = call(
        client,
        "POST",
        "/api/v1/recordings",
        content=data,
        headers={
            "Content-Type": "application/octet-stream",
            "Idempotency-Key": uuid4().hex,
        },
    )
    path = f"/api/v1/recordings/{record['id']}"
    try:
        for _ in range(150):
            state = call(client, "GET", path)["status"]
            if state == "ready":
                break
            if state == "failed":
                raise RuntimeError("audio pipeline failed")
            time.sleep(1)
        else:
            raise TimeoutError("audio pipeline did not finish")
        processing = time.monotonic() - start
        transcript = call(client, "GET", f"{path}/transcript")
        if remote_asr and transcript["provider"] != "tailnet-whisper:large-v3-turbo":
            raise RuntimeError("GPU run did not use Whisper Large V3 Turbo")
        segments = transcript["segments"]
        truth = words(" ".join(phrase for _, phrase in item["turns"]))
        spoken = words(" ".join(part["text"] for part in segments))
        ref_chars, hyp_chars = "".join(truth), "".join(spoken)
        turns = [(row["start"], row["end"], "baseline") for row in segments]
        families, kinds = [], []
        if v2:
            conv = call(client, "GET", f"/api/v2/conversations/{record['id']}")
            turns = [(row["start"], row["end"], row["label"]) for row in conv["turns"]]
            families = sorted({row["family"] for row in conv["observations"]})
            kinds = sorted({row["kind"] for row in conv["observations"]})
        task_rows = call(client, "GET", "/api/v1/tasks")
        expected = " ".join(words(item["task"]))
        tp = int(any(expected in " ".join(words(row["description"])) for row in task_rows))
        result = {
            "wer": distance(truth, spoken) / len(truth),
            "cer": distance(ref_chars, hyp_chars) / len(ref_chars),
            "der": der(item["reference_turns"], turns),
            "processing_seconds": processing,
            "turn_count": len(turns),
            "speaker_count": len({name for _, _, name in turns}),
            "language_detected": transcript["language"],
            "asr_provider": transcript["provider"],
            "task_tp": tp,
            "task_fp": len(task_rows) - tp,
            "task_fn": 1 - tp,
            "families": families,
            "kinds": kinds,
            "questions": [],
        }
        by_segment = {row["id"]: row for row in segments}
        for entry in item["questions"]:
            query = {"query": entry["query"], "limit": 5}
            expected = entry["evidence"]
            then = time.monotonic()
            hits = call(client, "POST", f"/api/v{2 if v2 else 1}/search", json=query)
            hits_s = time.monotonic() - then
            rr = next(
                (
                    1 / rank
                    for rank, hit in enumerate(hits, 1)
                    if expected and expected in hit["source"]["quote"].lower()
                ),
                0,
            )
            then = time.monotonic()
            answer = call(client, "POST", "/api/v2/chat" if v2 else "/api/v1/answers", json=query)
            chat_s = time.monotonic() - then
            claims = answer.get("claims", expectation(answer))
            valid = []
            for claim in claims:
                cite = claim["source"]
                original = by_segment.get(cite["segment_id"], {})
                valid.append(
                    original.get("text") == cite["quote"]
                    and cite["recording_id"] == record["id"]
                    and original.get("start") == cite["start"]
                    and original.get("end") == cite["end"]
                    and claim["text"] in cite["quote"]
                )
            result["questions"].append(
                {
                    "is_answerable": bool(expected),
                    "reciprocal_rank": rr,
                    "answered": any(expected in c["text"].lower() for c in claims) if expected else False,
                    "abstained": not claims and answer["kind"] in ("insufficient", "no_matching_sources"),
                    "unsupported": sum(not item for item in valid),
                    "citations": len(claims),
                    "kind": answer["kind"],
                    "mode": answer.get("mode", "phase001_extractive"),
                    "retrieval_seconds": hits_s,
                    "answer_seconds": chat_s,
                    "usage": answer.get("usage"),
                }
            )
        return result
    finally:
        call(client, "DELETE", path)
        if remote_asr:
            call(client, "PUT", "/api/v2/asr/consent", json={"accepted": False, "scope": cfg["scope"]})


def expectation(answer):
    return [{"source": item, "text": item["quote"]} for item in answer.get("citations", [])]


def summarize(rows):
    questions = [entry for row in rows.values() for entry in row["questions"]]
    answerable = [row for row in questions if row["is_answerable"]]
    negative = [row for row in questions if not row["is_answerable"]]
    tp = sum(row["task_tp"] for row in rows.values())
    fp = sum(row["task_fp"] for row in rows.values())
    fn = sum(row["task_fn"] for row in rows.values())
    warm = sorted(row["answer_seconds"] for row in answerable[1:])
    return {
        "recall_at_5": sum(bool(row["reciprocal_rank"]) for row in answerable) / len(answerable),
        "mrr": sum(row["reciprocal_rank"] for row in answerable) / len(answerable),
        "grounded_coverage": sum(row["answered"] for row in answerable) / len(answerable),
        "negative_abstention": sum(row["abstained"] for row in negative) / len(negative),
        "unsupported_claims": sum(row["unsupported"] for row in questions),
        "citations_checked": sum(row["citations"] for row in questions),
        "task_f1": 2 * tp / max(1, 2 * tp + fp + fn),
        "first_answer_seconds": answerable[0]["answer_seconds"],
        "warm_answer_p95_seconds": warm[math.ceil(len(warm) * 0.95) - 1] if warm else None,
    }


def failures(result):
    measurements = result["phase002"]["summary"]
    problems = []
    for name, value in (
        ("recall_at_5", 0.80),
        ("mrr", 0.65),
        ("grounded_coverage", 0.80),
        ("negative_abstention", 1.0),
        ("task_f1", 0.75),
    ):
        if measurements[name] < value:
            problems.append(name)
    for name in ("recall_at_5", "mrr"):
        if measurements[name] < result["phase001"]["summary"][name] - 0.05:
            problems.append(f"regression:{name}")
    if measurements["unsupported_claims"] or not measurements["citations_checked"]:
        problems.append("citation_integrity")
    if measurements["warm_answer_p95_seconds"] is None or measurements["warm_answer_p95_seconds"] > 45:
        problems.append("warm_latency")
    peak = result["phase002"].get("llm_peak_bytes")
    if peak is None or peak > 4 * 1024**3:
        problems.append("llm_memory_missing_or_excessive")
    for name, meeting in result["phase002"]["by_meeting"].items():
        for metric, ceiling in (("wer", 0.35), ("cer", 0.25), ("der", 0.40)):
            if meeting[metric] > ceiling:
                problems.append(f"{name}:{metric}")
        if not any(q["mode"] == "llm" and q["answered"] and q["usage"] for q in meeting["questions"]):
            problems.append(f"{name}:no_successful_llm_answer")
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", default="http://127.0.0.1:8080")
    parser.add_argument("--candidate", default="http://127.0.0.1:8082")
    parser.add_argument("--corpus", type=Path, default=Path(".local/phase002/corpus"))
    parser.add_argument("--llm-container")
    parser.add_argument(
        "--remote-asr", action="store_true", help="Explicit GPU opt-in for synthetic candidate audio"
    )
    parser.add_argument("--output", type=Path, default=Path(".local/phase002/evaluation.json"))
    parser.add_argument(
        "--gate", action="store_true", help="Exit nonzero if a predeclared smoke threshold fails"
    )
    args = parser.parse_args()
    spec = json.loads((args.corpus / "manifest.json").read_text())
    result = {"corpus": spec["version"], "gpu": None}
    for name, base in (("phase001", args.baseline), ("phase002", args.candidate)):
        with httpx.Client(base_url=base, timeout=180, trust_env=False) as client:
            rows = {
                item["id"]: one(
                    client,
                    args.corpus,
                    item,
                    v2=name == "phase002",
                    remote_asr=args.remote_asr and name == "phase002",
                )
                for item in spec["meetings"]
            }
        result[name] = {"by_meeting": rows, "summary": summarize(rows)}
    if args.llm_container:
        result["phase002"]["llm_peak_bytes"] = int(
            subprocess.check_output(
                ["docker", "exec", args.llm_container, "cat", "/sys/fs/cgroup/memory.peak"],
            ).strip()
        )
    result["quality_threshold_failures"] = failures(result)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({k: v["summary"] for k, v in result.items() if k.startswith("phase")}, indent=2))
    print("Quality threshold failures:", result["quality_threshold_failures"])
    if args.gate and result["quality_threshold_failures"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
