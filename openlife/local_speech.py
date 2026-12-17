"""Offline Whisper on the CPU. No network or weight downloads at runtime."""

import threading
import wave
from functools import lru_cache

from .config import model_settings
from .models_gateway import Segment
from .remote_asr import chunk_ranges

_lock = threading.Lock()


@lru_cache(maxsize=1)
def recognizer(root, variant):
    import sherpa_onnx

    return sherpa_onnx.OfflineRecognizer.from_whisper(
        encoder=str(root / f"{variant}-encoder.int8.onnx"),
        decoder=str(root / f"{variant}-decoder.int8.onnx"),
        tokens=str(root / f"{variant}-tokens.txt"),
        language="",
        num_threads=2,
    )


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
                if not samples.any():
                    continue
                with _lock:
                    model = recognizer(self.root, self.variant)
                    stream = model.create_stream()
                    stream.accept_waveform(rate, samples)
                    model.decode_stream(stream)
                    result = stream.result
                    text = result.text.strip()
                    language = result.lang.strip("<|>") or language
                if text:
                    parts.append(Segment(start / rate, end / rate, text))
        return language, parts
