"""Optional local speaker suggestions. A match never authenticates or confirms memory."""

import asyncio
import wave
from hashlib import file_digest
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import delete, update

from .audio import InvalidAudio, normalize
from .audio_cache import AudioModel
from .auth import DB, Owner
from .config import model_settings as settings
from .diarization import diarizer
from .model_keys import ModelOwner
from .models_v2 import Speaker, VoiceProfile
from .privacy import can_process, lock_user

router = APIRouter(prefix="/voice")
inference = Lock()


@AudioModel
def extractor(path: str):
    import sherpa_onnx as sx

    model = sx.SpeakerEmbeddingExtractor(sx.SpeakerEmbeddingExtractorConfig(model=path, num_threads=2))
    with Path(path).open("rb") as weights:
        return model, file_digest(weights, "sha256").hexdigest()


def signature(path: Path, intervals=None, *, preview=False):
    import numpy as np

    with wave.open(str(path)) as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
            raise ValueError("invalid format")
        samples = []
        remaining = 16000 * 15
        for start, end in intervals or [(0, wav.getnframes() / 16000)]:
            if end - start < 0.6:
                continue
            wav.setpos(int(start * 16000))
            chunk = wav.readframes(min(remaining, int((end - start) * 16000)))
            samples.append(chunk)
            remaining -= len(chunk) // 2
            if remaining <= 0:
                break
    pcm = np.frombuffer(b"".join(samples), dtype="<i2").astype(np.float32) / 32768
    minimum = 1.25 if preview and intervals else (3 if intervals else 5)
    if len(pcm) < 16000 * minimum or np.mean(pcm**2) < 1e-6:
        raise ValueError("insufficient speech")
    with inference:
        model, digest = extractor(settings().diarization_embedding)
        stream = model.create_stream()
        stream.accept_waveform(16000, pcm)
        stream.input_finished()
        if not model.is_ready(stream):
            raise ValueError("insufficient speech")
        vector = np.asarray(model.compute(stream), dtype="<f4")
    norm = np.linalg.norm(vector)
    if not np.isfinite(norm) or norm < 1e-6:
        raise ValueError("invalid signature")
    return digest, vector / norm


def match_voice(path, turns, profile):
    import numpy as np

    if profile is None or not turns:
        return None
    reference = np.frombuffer(profile.signature, dtype="<f4")
    groups = {}
    for start, end, label in turns:
        groups.setdefault(label, []).append((start, end))
    scores = []
    for label, intervals in groups.items():
        try:
            digest, vector = signature(path, intervals)
        except ValueError:
            continue
        if profile.model != digest or reference.shape != vector.shape:
            return None
        scores.append((float(reference @ vector), label))
    scores.sort(reverse=True)
    if not scores or scores[0][0] < 0.65 or (len(scores) > 1 and scores[0][0] - scores[1][0] < 0.12):
        return None
    return scores[0][1]


def enrollment_intervals(turns):
    intervals = [(start, end) for start, end, _ in turns if end - start >= 0.6]
    if len({label for start, end, label in turns if end - start >= 0.6}) > 1:
        raise HTTPException(422, "multiple_voices")
    if sum(end - start for start, end in intervals) < 5:
        raise HTTPException(422, "insufficient_speech")
    return intervals


def enroll(data):
    with TemporaryDirectory(prefix="voice-") as tmp:
        source, pcm = Path(tmp) / "input", Path(tmp) / "sample.wav"
        source.write_bytes(data)
        normalize(source, pcm, 20)
        with inference:
            detector = diarizer()
            if not detector:
                raise HTTPException(409, "voice_unavailable")
            intervals = enrollment_intervals(detector.speakers(pcm))
        digest, vector = signature(pcm, intervals)
        return digest, vector.tobytes()


@router.get("")
def status(user: Owner, session: DB):
    cfg = settings()
    available = bool(cfg.diarization_embedding and cfg.diarization_segmentation)
    if cfg.desktop_dir:
        from .local_models import directory, speaker_options

        available = bool(speaker_options(directory(cfg, user)))
    return {
        "available": available,
        "enrolled": session.get(VoiceProfile, user) is not None,
    }


def clear_hints(session, user):
    session.execute(
        update(Speaker).where(Speaker.user_id == user, Speaker.owner_hint).values(owner_hint=False)
    )


@router.delete("")
def forget(user: Owner, session: DB):
    lock_user(session, user)
    session.execute(delete(VoiceProfile).where(VoiceProfile.user_id == user))
    clear_hints(session, user)
    session.commit()
    return status(user, session)


@router.put("")
async def register(request: Request, user: ModelOwner, session: DB):
    if not (settings().diarization_embedding and settings().diarization_segmentation):
        raise HTTPException(409, "voice_unavailable")
    if request.headers.get("x-voice-consent") != "enroll-v1" or not can_process(session, user):
        raise HTTPException(403, "voice_consent_required")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 2_000_000:
            raise HTTPException(413, "voice_sample_too_large")
        data.extend(chunk)
    try:
        digest, vector = await asyncio.to_thread(enroll, data)
    except (InvalidAudio, ValueError, wave.Error):
        raise HTTPException(422, "invalid_sample") from None
    lock_user(session, user)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    clear_hints(session, user)
    session.merge(VoiceProfile(user_id=user, model=digest, signature=vector))
    session.commit()
    return status(user, session)
