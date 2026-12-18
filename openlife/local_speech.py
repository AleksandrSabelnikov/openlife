"""Offline Whisper on the CPU. No network or weight downloads at runtime."""

import math
import threading
import wave
from functools import lru_cache

from .config import model_settings
from .models_gateway import Segment
from .remote_asr import chunk_ranges

_lock = threading.Lock()


@lru_cache(maxsize=1)
def recognizer(root, variant, language=""):
    import sherpa_onnx

    return sherpa_onnx.OfflineRecognizer.from_whisper(
        encoder=str(root / f"{variant}-encoder.int8.onnx"),
        decoder=str(root / f"{variant}-decoder.int8.onnx"),
        tokens=str(root / f"{variant}-tokens.txt"),
        language=language,
        enable_segment_timestamps=variant in ("small", "medium"),
        num_threads=2,
    )


def timed_phrases(result, start, end, *, fallback_bounds=None):
    """Keep the original decode if timestamps are incomplete or change its text."""
    text = result.text.strip()
    if not text:
        return []
    first, last = fallback_bounds or (start, end)
    fallback = [Segment(first, last, text)]
    chunks = result.segment_texts
    offsets = result.segment_timestamps
    durations = result.segment_durations
    if not chunks or not len(chunks) == len(offsets) == len(durations):
        return fallback
    if "".join(chunks).strip() != text:
        return fallback

    phrases = []
    pending = ""
    previous = start
    for chunk, offset, duration in zip(chunks, offsets, durations, strict=True):
        if not math.isfinite(offset) or not math.isfinite(duration) or offset < 0 or duration <= 0:
            return fallback
        # Whisper uses 20 ms frames. Float rounding can put adjacent edges slightly out of order.
        if start + offset < previous - 0.001 or not chunk.strip():
            return fallback
        begin = max(previous, start + offset)
        stop = min(end, start + offset + duration)
        if stop <= begin:
            return fallback
        if not pending:
            phrase_start = begin
        pending += chunk
        previous = stop
        # The decoder can insert a boundary mid-sentence or even mid-word.
        if pending.rstrip().endswith((".", "!", "?", "…")):
            phrases.append(Segment(phrase_start, stop, pending.strip()))
            pending = ""
    if pending:
        phrases.append(Segment(phrase_start, previous, pending.strip()))
    if " ".join(p.text for p in phrases) != text:
        return fallback
    return phrases


def speech_ranges(wav, turns):
    """Keep the entire recording, cutting between voices before Whisper decodes."""
    rate = wav.getframerate()
    total = wav.getnframes()
    start = 0
    for (_, end, label), (begin, _, following) in zip(turns, turns[1:]):
        if label == following or end > begin:
            continue
        cut = round((end + begin) * rate / 2)
        if cut - start < rate // 2 or total - cut < rate // 2:
            continue
        yield from chunk_ranges(wav, 20, start=start, stop=cut)
        start = cut
    yield from chunk_ranges(wav, 20, start=start, stop=total)


class LocalWhisper:
    checkpoint = None
    language_hint = ""

    def __init__(self):
        cfg = model_settings()
        self.root = cfg.whisper_dir
        self.variant = cfg.whisper_variant
        self.name = f"local:whisper-{self.variant}"

    def transcribe(self, path, *, turns=()):
        import numpy as np

        parts = []
        language = "und"
        with wave.open(str(path)) as wav:
            rate = wav.getframerate()
            if (rate, wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
                raise ValueError("expected mono 16 kHz PCM")
            for start, end in speech_ranges(wav, turns):
                if self.checkpoint:
                    self.checkpoint()
                wav.setpos(start)
                samples = np.frombuffer(wav.readframes(end - start), dtype="<i2").astype("float32") / 32768
                active = samples != 0
                if not active.any():
                    continue
                # Tiny/Base return one segment per window. Skip digital silence when
                # seeking, but keep the decoder input and its timestamp origin intact.
                padding = rate // 4
                first = start + max(0, int(active.argmax()) - padding)
                last = end - max(0, int(active[::-1].argmax()) - padding)
                with _lock:
                    model = recognizer(self.root, self.variant, self.language_hint)
                    stream = model.create_stream()
                    stream.accept_waveform(rate, samples)
                    model.decode_stream(stream)
                    result = stream.result
                    language = self.language_hint or result.lang.strip("<|>") or language
                    parts.extend(
                        timed_phrases(
                            result, start / rate, end / rate, fallback_bounds=(first / rate, last / rate)
                        )
                    )
        return language, parts
