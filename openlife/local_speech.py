"""Offline Whisper on the CPU. No network or weight downloads at runtime."""

import math
import multiprocessing
import threading
import time
import wave
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool

from .audio_cache import IDLE_SECONDS, AudioModel
from .config import model_settings
from .models_gateway import Segment
from .remote_asr import chunk_ranges

_lock = threading.Lock()
_worker = None
_last_decode = 0.0


@AudioModel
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


def _decode(root, variant, language, pcm, start, end, rate):
    import numpy as np

    samples = np.frombuffer(pcm, dtype="<i2").astype("float32")
    samples *= 1 / 32768
    active = samples != 0
    # Keep the original timestamp origin even when skipping digital silence on seek.
    padding = rate // 4
    first = start + max(0, int(active.argmax()) - padding)
    last = end - max(0, int(active[::-1].argmax()) - padding)
    model = recognizer(root, variant, language)
    stream = model.create_stream()
    stream.accept_waveform(rate, samples)
    model.decode_stream(stream)
    result = stream.result
    return language or result.lang.strip("<|>"), timed_phrases(
        result, start / rate, end / rate, fallback_bounds=(first / rate, last / rate)
    )


def expire_whisper(now):
    """Release native allocator arenas too. Never interrupt an active window."""
    global _worker
    if not _lock.acquire(blocking=False):
        return
    try:
        if _worker is not None and now - _last_decode >= IDLE_SECONDS:
            _worker.shutdown(wait=False)
            _worker = None
    finally:
        _lock.release()


def _desktop_decode(*args):
    # Called under _lock. Only a bounded PCM window and model parameters cross
    # the pipe; spawn avoids inheriting the desktop API's connections.
    global _worker, _last_decode
    if _worker is None:
        _worker = ProcessPoolExecutor(max_workers=1, mp_context=multiprocessing.get_context("spawn"))
    try:
        return _worker.submit(_decode, *args).result()
    except BrokenProcessPool as exc:
        _worker.shutdown(wait=False)
        _worker = None
        raise RuntimeError("local speech worker stopped") from exc
    finally:
        _last_decode = time.monotonic()


class LocalWhisper:
    checkpoint = None
    language_hint = ""

    def __init__(self):
        cfg = model_settings()
        self.root = cfg.whisper_dir
        self.variant = cfg.whisper_variant
        self.desktop = cfg.desktop_dir is not None
        self.name = f"local:whisper-{self.variant}"

    def transcribe(self, path, *, turns=()):
        parts = []
        language = "und"
        decode = _desktop_decode if self.desktop else _decode
        with wave.open(str(path)) as wav:
            rate = wav.getframerate()
            if (rate, wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
                raise ValueError("expected mono 16 kHz PCM")
            for start, end in speech_ranges(wav, turns):
                if self.checkpoint:
                    self.checkpoint()
                wav.setpos(start)
                pcm = wav.readframes(end - start)
                if pcm.count(0) == len(pcm):
                    continue
                with _lock:
                    detected, phrases = decode(
                        self.root, self.variant, self.language_hint, pcm, start, end, rate
                    )
                language = detected or language
                parts.extend(phrases)
        return language, parts
