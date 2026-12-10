"""Measure the configured local speaker models on the fixed Phase 002 corpus."""

import argparse
import json
import runpy
import time
from pathlib import Path

from openlife.diarization import SherpaDiarization


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("embeddings", type=Path, nargs="+")
    parser.add_argument("--corpus", type=Path, default=Path(".local/phase002/corpus"))
    parser.add_argument(
        "--segmentation",
        type=Path,
        default=Path(".local/phase002/weights/sherpa-onnx-pyannote-segmentation-3-0/model.onnx"),
    )
    args = parser.parse_args()
    cases = json.loads((args.corpus / "manifest.json").read_text())["meetings"]
    der = runpy.run_path(str(Path(__file__).with_name("qualify-phase002.py")))["der"]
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
