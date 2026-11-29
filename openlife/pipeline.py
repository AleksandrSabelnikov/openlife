import json
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import storage
from .activity import Attempt, Cancelled, observe
from .audio import AudioTooLong, InvalidAudio, normalize, peaks
from .config import settings
from .diarization import diarizer, speaker_for
from .extract import extract
from .intelligence import analyze, fingerprint
from .models import (
    Entity,
    Event,
    Memory,
    MemorySource,
    Recording,
    RecordingActivity,
    Task,
    Transcript,
    TranscriptSegment,
    now,
)
from .models_gateway import asr_provider, embedding_provider, vectors
from .models_v2 import Insight, RemoteASRConsent, Speaker, SpeakerTurn
from .privacy import can_process
from .remote_asr import TailnetWhisper, consent_scope


def process(session: Session, record_id):
    claim = session.execute(
        select(Recording, RecordingActivity.run_id, RecordingActivity.attempt)
        .join(RecordingActivity)
        .where(Recording.id == record_id)
        .with_for_update(of=Recording, skip_locked=True)
        .execution_options(populate_existing=True)
    ).one_or_none()
    if claim is None:
        return
    record, run_id, previous_attempt = claim
    if record.status != "queued" or not can_process(session, record.user_id):
        return
    run = Attempt.start(session, record.id, run_id, previous_attempt)
    if run is None:
        return
    record.attempts = run.number
    tasks_created = 0
    try:
        with session.begin_nested():
            if run.cancelled_at_start:
                raise Cancelled
            tasks_created = derive(session, record, run) or 0
            session.flush()
            activity = run.lock_for_outcome(session)
            if activity.cancel_requested:
                raise Cancelled
    except Cancelled:
        status, error = "cancelled", None
    except AudioTooLong:
        status, error = "failed", "audio_too_long"
    except InvalidAudio:
        status, error = "failed", "invalid_audio"
    except Exception:  # noqa: BLE001 - sanitize provider errors and retry atomically
        status, error = ("failed" if run.number >= 3 else "queued"), "processing_unavailable"
    else:
        status, error = "ready", None
    if status != "ready":
        # Savepoint rollback discards artifacts and releases locks taken inside it.
        activity = run.lock_for_outcome(session)
        if activity.cancel_requested:
            status, error = "cancelled", None
    record.status, record.error_code = status, error
    if status == "queued":
        record.next_run_at = now() + timedelta(seconds=30 * run.number)
        observe(activity, "queued")
    else:
        activity.sequence += 1
    return record.status, record.error_code, tasks_created


def derive(session: Session, record: Recording, run: Attempt) -> int:
    with TemporaryDirectory(prefix="openlife-audio-") as tmp:
        source, wav = Path(tmp) / "input", Path(tmp) / "normalized.wav"
        storage.download(record.object_key, source)
        run.checkpoint()
        measured, format_name = normalize(source, wav, settings().max_audio_seconds)
        source.unlink()
        record.duration_seconds, record.media_format = measured, format_name or None
        try:
            wave_path = Path(tmp) / "peaks.json"
            wave_path.write_text(json.dumps(peaks(wav)))
            storage.upload(
                f"recordings/{record.user_id}/{record.id}/peaks.json", wave_path, "application/json"
            )
        except Exception:  # noqa: BLE001 - the player falls back to a flat waveform
            pass
        run.checkpoint("transcribing")
        cfg = settings()
        grant = (
            session.get(RemoteASRConsent, record.user_id, with_for_update={"read": True})
            if cfg.remote_asr_url
            else None
        )
        asr = (
            TailnetWhisper(cfg.remote_asr_url)
            if grant and grant.scope == consent_scope(cfg.remote_asr_url)
            else asr_provider()
        )
        language, segments = asr.transcribe(wav)
        run.checkpoint()
        provider_diar = diarizer()
        turns = []
        if provider_diar is not None:
            run.checkpoint("diarizing")
            turns = provider_diar.speakers(wav)
    run.checkpoint("extracting" if segments else "saving")
    session.add(
        Transcript(recording_id=record.id, user_id=record.user_id, language=language, provider=asr.name)
    )
    session.flush()
    origin_recording = {"recording_id": record.id, "user_id": record.user_id}
    for label in dict.fromkeys(label for _, _, label in turns):
        session.add(Speaker(**origin_recording, label=label))
    session.flush()
    for start, end, label in turns:
        session.add(SpeakerTurn(**origin_recording, label=label, start=start, end=end))
    chunks = []
    for position, item in enumerate(segments):
        if position and position % 32 == 0:
            run.checkpoint()
        segment = TranscriptSegment(
            user_id=record.user_id,
            recording_id=record.id,
            position=position,
            start=item.start,
            end=item.end,
            text=item.text,
            speaker=speaker_for(item.start, item.end, turns) if provider_diar is not None else item.speaker,
        )
        session.add(segment)
        chunks.append((segment, extract(item.text), analyze(item.text) if cfg.conversation_v2 else []))
    session.flush()
    if not chunks:
        return
    run.checkpoint("embedding")
    provider = embedding_provider()
    for offset in range(0, len(chunks), 32):
        if offset:
            run.checkpoint()
        batch = chunks[offset : offset + 32]
        embeddings = vectors(provider, [segment.text for segment, _, _ in batch])
        # Earlier batches can be flushed inside the savepoint; only the last save/commit
        # can make any artifact visible. Keep just one batch of vectors in memory.
        run.checkpoint("saving" if offset + len(batch) == len(chunks) else None)
        memories = []
        for (segment, excerpt, observations), vector in zip(batch, embeddings, strict=True):
            origin = {"user_id": record.user_id, "segment_id": segment.id}
            timestamp = record.recorded_at + timedelta(seconds=segment.start)
            for row in observations:
                session.add(
                    Insight(
                        **origin,
                        observed_at=timestamp,
                        kind=row.kind,
                        family=row.family,
                        value=row.value,
                        fingerprint=fingerprint(row.value),
                        polarity=row.polarity,
                    )
                )
            memory = Memory(
                **origin,
                observed_at=timestamp,
                summary=excerpt.summary,
                embedding_model=provider.name,
                embedding=vector,
            )
            session.add_all([memory, Event(**origin, occurred_at=timestamp, description=segment.text)])
            if excerpt.task:
                session.add(Task(**origin, description=excerpt.task))
            for name in excerpt.entities:
                session.add(Entity(**origin, kind="mention" if name.startswith("@") else "tag", label=name))
            memories.append(memory)
        session.flush()
        session.add_all(
            MemorySource(user_id=m.user_id, segment_id=m.segment_id, memory_id=m.id) for m in memories
        )
    return (
        session.scalar(
            select(func.count())
            .select_from(Task)
            .join(TranscriptSegment, TranscriptSegment.id == Task.segment_id)
            .where(Task.user_id == record.user_id, TranscriptSegment.recording_id == record.id)
        )
        or 0
    )
