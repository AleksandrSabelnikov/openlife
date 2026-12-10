"""Provider-only QA on the synthetic corpus; no accounts, user audio or writes to services."""

import argparse
import json
import random
import time
import wave
from array import array
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

from openlife.config import settings
from openlife.diarization import diarizer
from openlife.remote_asr import TailnetWhisper


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--corpus", type=Path, default=Path(".local/phase002/corpus"))
    parser.add_argument(
        "--hour", action="store_true", help="Run the one-hour load only in an authorized window"
    )
    args = parser.parse_args()
    provider = TailnetWhisper(settings().remote_asr_url)
    material = []
    for lang in ("ru", "en"):
        with wave.open(str(args.corpus / f"{lang}_meeting.wav")) as audio:
            assert (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) == (16000, 1, 2)
            material.append(audio.readframes(audio.getnframes()))
    rng = random.Random(1)
    noise = array("h", (rng.randint(-300, 300) for _ in range(16000 * 8))).tobytes()
    cases = {
        "ru": material[0],
        "en": material[1],
        "mixed": b"".join(material),
        "digital_silence": bytes(16000 * 2 * 8),
        "noise_only": noise,
        "quiet_ru": array("h", (int(x / 20) for x in array("h", material[0]))).tobytes(),
    }
    with TemporaryDirectory() as folder:
        path = Path(folder) / "test.wav"

        def write(pcm, size):
            with wave.open(str(path), "wb") as w:
                w.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                for i in range(0, size, len(pcm)):
                    w.writeframesraw(pcm[: size - i])

        def recognize(label):
            with wave.open(str(path)) as w:
                seconds = w.getnframes() / 16000
            start = time.monotonic()
            language, segments = provider.transcribe(path)
            elapsed = time.monotonic() - start
            print(
                json.dumps(
                    dict(
                        case=label,
                        language=language,
                        audio_s=seconds,
                        wall_s=round(elapsed, 2),
                        rtf=round(elapsed / seconds, 4),
                        segments=len(segments),
                        valid=all(0 <= s.start < s.end <= seconds for s in segments),
                    )
                ),
                flush=True,
            )

        for label, pcm in cases.items():
            write(pcm, len(pcm))
            recognize(label)
        if args.hour:
            write(cases["mixed"], 3600 * 32000)

            def identify():
                start = time.monotonic()
                turns = diarizer().speakers(path)
                print(
                    json.dumps(
                        dict(
                            case="diar_hour",
                            wall_s=round(time.monotonic() - start, 2),
                            turns=len(turns),
                            voices=len({r[2] for r in turns}),
                        )
                    ),
                    flush=True,
                )

            with ThreadPoolExecutor(1) as pool:
                future = pool.submit(identify)
                recognize("asr_hour")
                future.result()


if __name__ == "__main__":
    main()
