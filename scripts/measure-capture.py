"""Reproducible *ingress-only* comparison, using the existing synthetic RU/EN corpus."""

import argparse
import array
import hashlib
import itertools
import json
import random
import resource
import struct
import sys
import time
import wave
from pathlib import Path
from tempfile import TemporaryDirectory

from openlife.realtime import MAX_AUDIO, RATE, Capture, wav


def load(path):
    with wave.open(str(path)) as clip:
        if (clip.getframerate(), clip.getnchannels(), clip.getsampwidth()) != (RATE, 1, 2):
            raise ValueError(f"{path.name}: expected 16 kHz PCM16LE mono")
        return clip.readframes(clip.getnframes())


def transform(pcm, fn):
    samples = array.array("h")
    samples.frombytes(pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    result = array.array("h", (max(-32768, min(32767, fn(n))) for n in samples))
    if sys.byteorder != "little":
        result.byteswap()
    return result.tobytes()


def run(name, pcm, path, replay):
    started = time.perf_counter()
    cpu = time.process_time()
    state = Capture()
    sent = 0
    seqs = list(range((len(pcm) + 31999) // 32000))
    # One disconnect loses server RAM. Recovery replays from a retained source.
    for pass_no, seq in itertools.chain(((0, i) for i in seqs[:3] if replay), ((1, i) for i in seqs)):
        if seq == 0 and pass_no == 1:
            state = Capture()
        frame = struct.pack(">I", seq) + pcm[seq * 32000 : (seq + 1) * 32000]
        assert state.append(frame) == "ack"
        sent += len(frame)
        if replay and seq == 1:
            assert state.append(frame) == "ack"
            sent += len(frame)
    wav(path, state.audio)
    actual = load(path)
    if actual != pcm:
        raise AssertionError("audio changed")
    elapsed = time.perf_counter() - started
    return {
        "case": name,
        "duration_s": len(pcm) / 32000,
        "input_sha256": hashlib.sha256(pcm).hexdigest(),
        "frame_bytes_sent": sent,
        "output_pcm_identical": True,
        "wall_s": round(elapsed, 6),
        "cpu_s": round(time.process_time() - cpu, 6),
        "ingress_rtf": round(elapsed / (len(pcm) / 32000), 6),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--corpus", type=Path, default=Path(".local/phase002/corpus"))
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    en, ru = (load(args.corpus / f"{lang}_meeting.wav") for lang in ["en", "ru"])
    mixed = ru + en
    rng = random.Random(401)
    report = []
    with TemporaryDirectory() as d:
        for name, pcm, replay in [
            ("ru", ru, False),
            ("en", en, False),
            ("mixed", mixed, False),
            ("quiet", transform(ru, lambda n: n // 32), False),
            ("silence", bytes(320000), False),
            ("noise", transform(en, lambda n: n + rng.randint(-3500, 3500)), False),
            ("repeat/reconnect", ru * 2, True),
            ("240s-bound", (mixed * (1 + MAX_AUDIO // len(mixed)))[:MAX_AUDIO], True),
        ]:
            report.append(run(name, pcm, Path(d) / "out.wav", replay))
    args.output.write_text(
        json.dumps(
            {
                "scope": "PCM ingress + WAV round trip; no ASR or network in this benchmark",
                "seed": 401,
                "process_peak_rss_kib_linux": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                "rows": report,
            },
            indent=2,
        )
        + "\n"
    )
