"""Strict, reproducible lexical task match on the synthetic corpus; no LLM judge."""

import argparse
import json
import re
from pathlib import Path

from openlife.intelligence import analyze


def norm(text):
    return " ".join(re.findall(r"[^\W_]+", text.casefold().replace("ё", "е")))


samples = json.loads(Path("tests/evaluation/corpus.json").read_text())["meetings"]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("paired", type=Path, help="Local cpu-asr-paired.json evaluation artifact")
args = parser.parse_args()
paired = json.loads(args.paired.read_text())["rows"]
en, ru = (norm(s["task"]) for s in samples)
targets = {
    "en_meeting": [en],
    "ru_meeting": [ru],
    "mixed": [en, ru],
    "quiet": [ru],
    "noise": [en],
    "repeated": [ru],
    "silence": [],
}
results = {}
for mode in ("batch", "windows_4s", "bounded_pause"):
    tp = fp = fn = 0
    examples = []
    for row in paired:
        expected = list(targets[row["case"]])
        predicted = [r.value for r in analyze(row[mode]["text"]) if r.kind == "task"]
        missing = list(expected)
        matches = 0
        for value in predicted:
            hit = next((x for x in missing if x in norm(value)), None)
            if hit is not None:
                missing.remove(hit)
                matches += 1
        tp += matches
        fp += len(predicted) - matches
        fn += len(missing)
        examples.append(
            {"case": row["case"], "expected": len(expected), "proposed": len(predicted), "matched": matches}
        )
    results[mode] = {
        "true_positive": tp,
        "false_positive": fp,
        "false_negative": fn,
        "precision": tp / (tp + fp) if tp + fp else None,
        "recall": tp / (tp + fn) if tp + fn else None,
        "cases": examples,
    }
args.paired.with_name("task-metrics.json").write_text(
    json.dumps(
        {
            "metric": "normalized reference phrase within a distinct proposed task; no semantic adjudication",
            "modes": results,
        },
        indent=2,
    )
    + "\n"
)
