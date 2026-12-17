import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import free, storage
from .activity import Attempt, Cancelled, observe
from .audio import AudioTooLong, InvalidAudio, normalize, peaks
from .chat import INJECTION, auto_protocol_allowed
from .config import model_context
from .config import model_settings as settings
from .diarization import SherpaDiarization, diarizer, speaker_for
from .extract import extract
from .intelligence import analyze, fingerprint
from .llm import ProviderError
from .local_speech import LocalWhisper
from .meetings.domain import (
    default_workspace,
    explicit_assignment,
    generate,
    participant_id,
    task_rows,
    transcript,
)
from .meetings.models import Meeting
from .meetings.summary import build_protocol, transcript_chunks
from .model_keys import personal_settings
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
from .models_v2 import Insight, RemoteASRConsent, Speaker, SpeakerTurn, VoiceProfile
from .privacy import can_process
from .remote_asr import GROQ_URL, LOCAL_MODELS, TailnetWhisper, consent_scope


def process(session: Session, record_id):
    """Public processing result: status and error, or None for a skipped delivery."""
    outcome = process_with_task_count(session, record_id)
    return outcome[:2] if outcome else None


def process_with_task_count(session: Session, record_id):
    claim = session.execute(
        select(Recording, RecordingActivity.run_id, RecordingActivity.attempt)
        .join(RecordingActivity)
        .where(Recording.id == record_id)
        # Exclusive worker claim, compatible with FK references from upload receipts.
        .with_for_update(of=Recording, skip_locked=True, key_share=True)
        .execution_options(populate_existing=True)
    ).one_or_none()
    if claim is None:
        return
    record, run_id, previous_attempt = claim
    if record.status != "queued" or not can_process(session, record.user_id):
        return
    if not free.worker_slot(session):
        record.next_run_at = now() + timedelta(seconds=5)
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
            token = model_context.set(personal_settings(session, record.user_id))
            try:
                tasks_created = derive(session, record, run) or 0
            finally:
                model_context.reset(token)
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
    if status != "queued" and free.cloud():
        delivered = (
            status == "ready"
            and session.scalar(
                select(TranscriptSegment.id)
                .where(
                    TranscriptSegment.recording_id == record.id, TranscriptSegment.user_id == record.user_id
                )
                .limit(1)
            )
            is not None
        )
        free.settle(session, record.user_id, record.id, delivered)
    if status == "queued":
        record.next_run_at = now() + timedelta(seconds=30 * run.number)
        observe(activity, "queued")
    else:
        activity.sequence += 1
        activity.finished_at = now()
    return record.status, record.error_code, tasks_created


def join_continuations(segments):
    """Keep a split time or place with the utterance that gives it meaning."""
    result = []
    for item in segments:
        prev = result[-1] if result else None
        if (
            prev
            and prev.speaker == item.speaker
            and -0.05 <= item.start - prev.end <= 0.25
            and item.end > prev.end
            and prev.text[-1:].isalnum()
            and len(prev.text) + len(item.text) < 500
            and item.text.startswith(("в ", "во ", "на ", "до ", "к ", "после ", "с ", "через "))
        ):
            result[-1] = replace(prev, end=item.end, text=f"{prev.text} {item.text}")
        else:
            result.append(item)
    return result


def derive(session: Session, record: Recording, run: Attempt) -> int:
    meeting = session.get(Meeting, record.id)
    with TemporaryDirectory(prefix="openlife-audio-") as tmp:
        source, wav = Path(tmp) / "input", Path(tmp) / "normalized.wav"
        storage.download(record.object_key, source)
        run.checkpoint()
        if meeting and meeting.info.get("upload_digest"):
            # Meeting uploads are assembled by our importer as canonical mono s16 WAV.
            import wave

            with wave.open(str(source)) as prepared:
                n = prepared.getnframes()
                if (
                    (prepared.getnchannels(), prepared.getsampwidth(), prepared.getframerate())
                    != (1, 2, 16000)
                    or n <= 0
                    or source.stat().st_size != 44 + 2 * n
                ):
                    raise InvalidAudio
                if n > settings().max_audio_seconds * 16000:
                    raise AudioTooLong
            measured, format_name = n // 16000, "wav"
            source.replace(wav)
        else:
            measured, format_name = normalize(source, wav, settings().max_audio_seconds)
            source.unlink()
        record.duration_seconds, record.media_format = measured, format_name or None
        silent = False
        try:
            wave_path = Path(tmp) / "peaks.json"
            envelope = peaks(wav)
            # Unrounded digital silence check below; a very quiet speaker is not silence.
            if not any(envelope):
                import wave

                with wave.open(str(wav)) as reader:
                    silent = not any(any(block) for block in iter(lambda: reader.readframes(32768), b""))
            wave_path.write_text(json.dumps(envelope))
            storage.upload(
                f"recordings/{record.user_id}/{record.id}/peaks.json", wave_path, "application/json"
            )
        except Exception:  # noqa: BLE001 - the player falls back to a flat waveform
            pass
        cfg = settings()
        grant = (
            session.get(RemoteASRConsent, record.user_id, with_for_update={"read": True})
            if cfg.speech_source
            else None
        )
        authorized = grant and grant.scope == consent_scope(cfg.speech_source)
        local = authorized and cfg.speech_source in LOCAL_MODELS
        split_first = local and cfg.diarization_segmentation and not silent
        run.checkpoint("diarizing" if split_first else "transcribing")
        if authorized:
            asr = LocalWhisper() if local else TailnetWhisper(cfg.speech_source)
        else:
            asr = None if silent else asr_provider()
        if meeting and isinstance(asr, TailnetWhisper) and meeting.info["language"] in ("ru", "en"):
            asr.language_hint = meeting.info["language"]
        if isinstance(asr, (TailnetWhisper, LocalWhisper)):
            asr.checkpoint = run.checkpoint
        count_hint = meeting.info.get("speaker_count") if meeting else None

        def identify():
            try:
                provider = (
                    SherpaDiarization(cfg.diarization_segmentation, cfg.diarization_embedding, count_hint)
                    if count_hint and cfg.diarization_segmentation and cfg.diarization_embedding
                    else diarizer()
                )
                turns = provider.speakers(wav) if provider else []
                return provider, turns, ("ready" if turns else "inconclusive" if provider else "disabled")
            except (OSError, ImportError, ValueError, RuntimeError):
                return None, [], "failed"

        provider_diar, turns, speaker_status = None, [], "no_speech"
        if silent:
            language, segments = "und", []
        elif split_first:
            # A local Whisper chunk can contain several voices. Split the audio, not the text.
            provider_diar, turns, speaker_status = identify()
            run.checkpoint("transcribing")
            language, segments = asr.transcribe(wav, turns=turns)
            if not segments:
                provider_diar, turns, speaker_status = None, [], "no_speech"
        else:
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = (
                    pool.submit(copy_context().run, identify)
                    if cfg.diarization_segmentation and cfg.diarization_embedding
                    else None
                )
                language, segments = asr.transcribe(wav)
                run.checkpoint()
                if segments:
                    run.checkpoint("diarizing")
                    provider_diar, turns, speaker_status = pending.result() if pending else identify()
        run.checkpoint()
        owner_hint = None
        if turns:
            from .voice import match_voice

            profile = session.get(VoiceProfile, record.user_id, with_for_update={"read": True})
            if profile:
                try:
                    owner_hint = match_voice(wav, turns, profile)
                except (ImportError, OSError, ValueError, RuntimeError):
                    pass
        if meeting is not None:
            meeting.info = {**meeting.info, "speaker_status": speaker_status}
    run.checkpoint("extracting" if segments else "saving")
    session.add(
        Transcript(
            recording_id=record.id,
            user_id=record.user_id,
            language=language,
            provider="digital-silence" if silent else asr.name,
        )
    )
    session.flush()
    origin_recording = {"recording_id": record.id, "user_id": record.user_id}
    for label in dict.fromkeys(label for _, _, label in turns):
        session.add(Speaker(**origin_recording, label=label, owner_hint=owner_hint == label))
    session.flush()
    for start, end, label in turns:
        session.add(SpeakerTurn(**origin_recording, label=label, start=start, end=end))
    chunks = []
    if provider_diar is not None:
        segments = [replace(s, speaker=speaker_for(s.start, s.end, turns)) for s in segments]
    if isinstance(asr, TailnetWhisper) and cfg.remote_asr_url == GROQ_URL:
        segments = join_continuations(segments)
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
            speaker=item.speaker,
        )
        session.add(segment)
        chunks.append((segment, extract(item.text)))
    session.flush()
    if meeting is not None:
        count = 0
        for segment, excerpt in chunks:
            if meeting.info["analysis"] and excerpt.task:
                assignee, deadline = explicit_assignment(segment.text, meeting.info["participants"])
                session.add(
                    Task(
                        user_id=record.user_id,
                        segment_id=segment.id,
                        description=excerpt.task,
                        assignee=assignee,
                        meeting_assignee_id=participant_id(assignee, meeting.info["participants"]),
                        deadline=deadline,
                    )
                )
                count += 1
        if not meeting.protocol:
            session.flush()
            rows = transcript(meeting, [segment for segment, _ in chunks])
            draft_protocol(session, meeting, rows, run)
        run.checkpoint("saving")
        return count
    count = 0
    for segment, excerpt in chunks:
        origin = {"user_id": record.user_id, "segment_id": segment.id}
        session.add(
            Event(
                **origin,
                occurred_at=record.recorded_at + timedelta(seconds=segment.start),
                description=segment.text,
            )
        )
        if excerpt.task:
            session.add(Task(**origin, description=excerpt.task))
            count += 1
    if chunks and auto_protocol_allowed(session, record.user_id):
        meeting = default_workspace(record)
        session.add(meeting)
        session.flush()
        rows = transcript(meeting, [segment for segment, _ in chunks])
        draft_protocol(session, meeting, rows, run)
    run.checkpoint("saving")
    return count


def draft_protocol(session, meeting, rows, run):
    doc = generate(meeting, rows, task_rows(session, meeting))
    user = meeting.user_id
    eligible = meeting.info["analysis"] and bool(rows)
    if eligible and settings().llm_mode == "external" and not auto_protocol_allowed(session, user):
        meeting.info = {**meeting.info, "auto_protocol_not_enabled": True}
    elif eligible and settings().llm_mode == "external":
        run.checkpoint("structuring_protocol")

        def verify_consent():
            run.checkpoint()
            if not auto_protocol_allowed(session, user):
                raise HTTPException(403, "model_consent_required")

        try:
            chunks = transcript_chunks(r for r in rows if not INJECTION.search(r["text"]))
            with free.ai_request(user):
                result = asyncio.run(
                    build_protocol(
                        chunks, meeting.info["template_spec"]["sections"], before_request=verify_consent
                    )
                )
                verify_consent()
            for name, value in result.fields.items():
                if value:
                    doc["fields"][name] = value
                    doc["refs"][name] = result.refs[name]
            if result.partial:
                meeting.info = {**meeting.info, "auto_protocol_partial": True}
        except (HTTPException, ProviderError, TimeoutError, ValueError):
            meeting.info = {**meeting.info, "auto_protocol_fallback": True}
    meeting.protocol = doc


def remember_segment(session, segment, record):
    """Called only after the owner confirms this exact source quote."""
    existing = session.scalar(
        select(Memory).where(Memory.user_id == record.user_id, Memory.segment_id == segment.id)
    )
    if existing:
        return existing.id
    origin = {"user_id": record.user_id, "segment_id": segment.id}
    timestamp = record.recorded_at + timedelta(seconds=segment.start)
    excerpt = extract(segment.text)
    # A missing embedding model should not prevent confirmed, searchable memory.
    # Reindex can fill these nullable vectors after a provider is configured.
    model, vector = "lexical", None
    if settings().embedding_model:
        provider = embedding_provider()
        (vector,) = vectors(provider, [segment.text])
        model = provider.name
    memory = Memory(
        **origin,
        observed_at=timestamp,
        summary=excerpt.summary,
        embedding_model=model,
        embedding=vector,
    )
    session.add(memory)
    for row in analyze(segment.text):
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
    for name in excerpt.entities:
        session.add(Entity(**origin, kind="mention" if name.startswith("@") else "tag", label=name))
    session.flush()
    session.add(MemorySource(**origin, memory_id=memory.id))
    return memory.id
