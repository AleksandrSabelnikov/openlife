"""Measure the configured local speaker models on the synthetic meeting corpus."""

import argparse
import itertools
import json
import math
import time
from pathlib import Path

from openlife.diarization import SherpaDiarization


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("embeddings", type=Path, nargs="+")
    parser.add_argument("--corpus", type=Path, default=Path(".local/qa/corpus"))
    parser.add_argument(
        "--segmentation",
        type=Path,
        default=Path(".local/qa/weights/sherpa-onnx-pyannote-segmentation-3-0/model.onnx"),
    )
    args = parser.parse_args()
    cases = json.loads((args.corpus / "manifest.json").read_text())["meetings"]
    for path in args.embeddings:
        model = SherpaDiarization(str(args.segmentation), str(path))
        for case in cases:
            start = time.monotonic()
            turns = model.speakers(args.corpus / f"{case['id']}.wav")
            print(
                json.dumps(
                    {
                        "embedding": path.name,
                        "sample": case["id"],
                        "seconds": time.monotonic() - start,
                        "speakers": len({row[2] for row in turns}),
                        "der": der(case["reference_turns"], turns),
                    }
                )
            )


if __name__ == "__main__":
    main()
