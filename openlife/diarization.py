import math
import threading
import wave
from functools import lru_cache
from pathlib import Path

from .config import model_settings


class SherpaDiarization:
    """Recording-local pseudonyms; speaker vectors exist only in the ONNX process memory."""

    def __init__(self, segmentation: str, embedding: str, count: int = -1):
        import sherpa_onnx as sx

        cfg = sx.OfflineSpeakerDiarizationConfig(
            segmentation=sx.OfflineSpeakerSegmentationModelConfig(
                pyannote=sx.OfflineSpeakerSegmentationPyannoteModelConfig(model=segmentation), num_threads=2
            ),
            embedding=sx.SpeakerEmbeddingExtractorConfig(model=embedding, num_threads=2),
            clustering=sx.FastClusteringConfig(num_clusters=count, threshold=0.5),
            min_duration_on=0.35,
            min_duration_off=0.25,
        )
        if not cfg.validate():
            raise ValueError("invalid diarization assets")
        self.operator = sx.OfflineSpeakerDiarization(cfg)
        self.lock = threading.Lock()

    def speakers(self, path: Path) -> list[tuple[float, float, str]]:
        import numpy as np

        with wave.open(str(path)) as wav:
            if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
                raise ValueError("expected 16 kHz mono PCM")
            signal = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768
        duration = len(signal) / 16000
        labels = {}
        result = []
        with self.lock:
            rows = self.operator.process(signal).sort_by_start_time()
        for row in rows:
            if not (math.isfinite(row.start) and math.isfinite(row.end)):
                continue
            start, end = max(0.0, row.start), min(duration, row.end)
            if end > start:
                label = labels.setdefault(row.speaker, f"speaker-{len(labels) + 1}")
                result.append((start, end, label))
        return result


@lru_cache(maxsize=1)
def _detector(segmentation, embedding):
    return SherpaDiarization(segmentation, embedding)


def diarizer():
    cfg = model_settings()
    if cfg.diarization_segmentation and cfg.diarization_embedding:
        return _detector(cfg.diarization_segmentation, cfg.diarization_embedding)
    return None


def speaker_for(start: float, end: float, turns: list[tuple[float, float, str]]) -> str | None:
    overlaps: dict[str, float] = {}
    for left, right, label in turns:
        overlap = max(0, min(right, end) - max(left, start))
        overlaps[label] = overlaps.get(label, 0) + overlap
    ranked = sorted(overlaps.items(), key=lambda item: item[1], reverse=True)
    duration = end - start
    if not ranked or duration <= 0 or ranked[0][1] < duration * 0.5:
        return None
    if len(ranked) > 1 and ranked[0][1] - ranked[1][1] < duration * 0.2:
        return None
    return ranked[0][0]
