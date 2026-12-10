"""QA only: paired, offline Whisper inference on licensed synthetic audio.

The CPU surrogate is deliberately not labelled as the production GPU or upstream engine.
Install faster-whisper in an isolated environment, pass a pinned local model directory.
"""

import argparse
import hashlib
import json
import re
import resource
import time
import wave
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel

from openlife.pcm_windows import WindowClock


def norm(text):
    return re.findall(r"[^\W_]+", text.lower().replace("ё", "е"))


def edits(a, b):
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        curr = [i]
        for j, y in enumerate(b, 1):
            curr.append(min(prev[j] + 1, curr[-1] + 1, prev[j - 1] + (x != y)))
        prev = curr
    return prev[-1]


def load(file):
    with wave.open(str(file)) as w:
        assert (w.getframerate(), w.getsampwidth(), w.getnchannels()) == (16000, 2, 1)
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768


def compare(model, audio, language, reference, step):
    text = []
    first = None
    start = time.monotonic()
    cpu = time.process_time()
    if step == 0:
        pcm = (audio * 32768).clip(-32768, 32767).astype("<i2").tobytes()
        clock = WindowClock()
        ranges = []
        while pair := clock.pop(pcm):
            ranges.append((pair[0] // 2, pair[1] // 2))
        if clock.start < len(pcm):
            ranges.append((clock.start // 2, len(audio)))
    else:
        ranges = [(base, base + step) for base in range(0, len(audio), step)]
    for base, end in ranges:
        chunk = audio[base:end]
        if not np.any(chunk):
            continue
        segments, _ = model.transcribe(
            chunk,
            language=language,
            beam_size=1,
            temperature=0,
            condition_on_previous_text=False,
            vad_filter=False,
        )
        for s in segments:
            if s.text.strip():
                if first is None:
                    first = time.monotonic() - start
                text.append(s.text.strip())
    elapsed = time.monotonic() - start
    ref = norm(reference)
    hyp = norm(" ".join(text))
    chars = "".join(ref)
    return {
        "text": " ".join(text),
        "wall_s": round(elapsed, 3),
        "cpu_s": round(time.process_time() - cpu, 3),
        "first_nonempty_inference_s": None if first is None else round(first, 3),
        "rtf": round(elapsed / (len(audio) / 16000), 3),
        "wer": round(edits(ref, hyp) / len(ref), 3) if ref else None,
        "cer": round(edits(chars, "".join(hyp)) / len(chars), 3) if chars else None,
        "silence_extra_words": len(hyp) if not ref else None,
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--model", type=Path, required=True)
    p.add_argument("--corpus", type=Path, default=Path(".local/phase002/corpus"))
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    manifest = json.loads(Path("tests/evaluation/corpus.json").read_text())["meetings"]
    cases = []
    for m in manifest:
        cases.append(
            (
                m["id"],
                load(args.corpus / (m["id"] + ".wav")),
                m["language"],
                " ".join(t[1] for t in m["turns"]),
            )
        )
    (_, en, _, ent), (_, ru, _, rut) = cases
    noise = np.random.default_rng(401).uniform(-0.1, 0.1, len(en)).astype(np.float32)
    cases.extend(
        [
            ("mixed", np.concatenate([en, ru]), None, ent + " " + rut),
            ("quiet", ru / 32, "ru", rut),
            ("noise", np.clip(en + noise, -1, 1), "en", ent),
            ("repeated", np.concatenate([ru, ru]), "ru", rut + " " + rut),
            ("silence", np.zeros(160000, dtype=np.float32), None, ""),
        ]
    )
    model = WhisperModel(
        str(args.model),
        device="cpu",
        compute_type="int8",
        cpu_threads=2,
        num_workers=1,
        local_files_only=True,
    )
    # Warm both paths before timing. Feed the exact same PCM to each measured pair.
    list(model.transcribe(en[:64000], language="en", beam_size=1)[0])
    rows = []
    for name, audio, language, ref in cases:
        rows.append(
            {
                "case": name,
                "duration_s": len(audio) / 16000,
                "pcm_f32_sha256": hashlib.sha256(audio.tobytes()).hexdigest(),
                "batch": compare(model, audio, language, ref, len(audio)),
                "windows_4s": compare(model, audio, language, ref, 64000),
                "bounded_pause": compare(model, audio, language, ref, 0),
            }
        )
    args.output.write_text(
        json.dumps(
            {
                "model": "Systran/faster-whisper-tiny@d90ca5fe260221311c53c58e660288d3deb8d356",
                "device": "CPU int8, 2 threads",
                "warmup": True,
                "network": False,
                "timing": "inference only, excludes accumulation and network",
                "peak_rss_kib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                "rows": rows,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n"
    )
