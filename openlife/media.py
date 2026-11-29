"""Read-only artifacts for the browser; authorization never travels in media URLs."""

from uuid import UUID

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from .auth import DB, Owner
from .config import settings
from .models import Recording, TranscriptSegment
from .storage import s3

router = APIRouter(prefix="/api/v2/media")

MEDIA_TYPES = {
    "wav": "audio/wav",
    "webm": "audio/webm",
    "matroska": "audio/webm",
    "m4a": "audio/m4a",
    "mp4": "audio/m4a",
    "mov": "audio/m4a",
    "3g2": "audio/m4a",
    "mp3": "audio/mpeg",
    "ogg": "audio/ogg",
    "flac": "audio/flac",
    "aac": "audio/aac",
}


def format_of(record: Recording) -> str:
    return MEDIA_TYPES.get(record.media_format or "", "application/octet-stream")


def ready_record(session, owner, recording_id) -> Recording:
    row = session.scalar(select(Recording).where(Recording.id == recording_id, Recording.user_id == owner))
    if row is None:
        raise HTTPException(404, "not_found")
    if row.status != "ready":
        raise HTTPException(409, "artifact_unavailable")
    return row


@router.get("/{recording_id}/source")
def original(recording_id: UUID, user: Owner, session: DB):
    row = ready_record(session, user, recording_id)
    try:
        obj = s3().get_object(Bucket=settings().s3_bucket, Key=row.object_key)
    except (BotoCoreError, ClientError):
        raise HTTPException(503, "source_unavailable") from None
    body = obj["Body"]

    def chunks():
        try:
            yield from body.iter_chunks(chunk_size=64 * 1024)
        finally:
            body.close()

    return StreamingResponse(
        chunks(),
        media_type="application/octet-stream",
        headers={
            "Content-Length": str(obj["ContentLength"]),
            "Content-Disposition": 'attachment; filename="recording"',
            "X-Content-Type-Options": "nosniff",
        },
    )


def parse_range(header: str | None, length: int) -> tuple[int, int] | None:
    if not header or not header.startswith("bytes="):
        return None
    part = header.removeprefix("bytes=").split(",")[0].strip()
    if "-" not in part:
        return None
    start_text, _, end_text = part.partition("-")
    start = int(start_text) if start_text else 0
    end = int(end_text) if end_text else length - 1
    if start > end or start >= length:
        return None
    return start, min(end, length - 1)


@router.get("/{recording_id}/audio")
def audio_stream(recording_id: UUID, request: Request, user: Owner, session: DB):
    """Original audio with Range support so the browser player can seek."""
    row = ready_record(session, user, recording_id)
    bucket, key = settings().s3_bucket, row.object_key
    try:
        head = s3().head_object(Bucket=bucket, Key=key)
    except (BotoCoreError, ClientError):
        raise HTTPException(503, "source_unavailable") from None
    length = int(head["ContentLength"])
    range_spec = parse_range(request.headers.get("range"), length)
    content_type = format_of(row)
    if range_spec is None:
        try:
            obj = s3().get_object(Bucket=bucket, Key=key)
        except (BotoCoreError, ClientError):
            raise HTTPException(503, "source_unavailable") from None
        body = obj["Body"]

        def chunks():
            try:
                yield from body.iter_chunks(chunk_size=64 * 1024)
            finally:
                body.close()

        return StreamingResponse(
            chunks(),
            status_code=200,
            media_type=content_type,
            headers={
                "Accept-Ranges": "bytes",
                "Content-Length": str(length),
                "X-Content-Type-Options": "nosniff",
            },
        )
    start, end = range_spec
    try:
        obj = s3().get_object(Bucket=bucket, Key=key, Range=f"bytes={start}-{end}")
    except (BotoCoreError, ClientError):
        raise HTTPException(416, "range_not_satisfiable") from None
    body = obj["Body"]

    def partial():
        try:
            yield from body.iter_chunks(chunk_size=64 * 1024)
        finally:
            body.close()

    return StreamingResponse(
        partial(),
        status_code=206,
        media_type=content_type,
        headers={
            "Accept-Ranges": "bytes",
            "Content-Range": f"bytes {start}-{end}/{length}",
            "Content-Length": str(end - start + 1),
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/{recording_id}/peaks")
def peaks_file(recording_id: UUID, user: Owner, session: DB):
    row = ready_record(session, user, recording_id)
    try:
        obj = s3().get_object(Bucket=settings().s3_bucket, Key=f"{row.object_key}/peaks.json")
    except (BotoCoreError, ClientError):
        raise HTTPException(404, "peaks_unavailable") from None
    return Response(
        obj["Body"].read(),
        media_type="application/json",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


def timecode(seconds: float) -> str:
    hours, remainder = divmod(max(0, int(seconds)), 3600)
    minutes, secs = divmod(remainder, 60)
    return f"{hours:02}:{minutes:02}:{secs:02}" if hours else f"{minutes:02}:{secs:02}"


@router.get("/{recording_id}/transcript.txt")
def transcript_file(recording_id: UUID, user: Owner, session: DB):
    ready_record(session, user, recording_id)
    segments = session.scalars(
        select(TranscriptSegment)
        .where(
            TranscriptSegment.user_id == user,
            TranscriptSegment.recording_id == recording_id,
        )
        .order_by(TranscriptSegment.position)
    )
    text = "\n\n".join(f"[{timecode(s.start)}–{timecode(s.end)}] {s.text}" for s in segments)
    return Response(
        text,
        media_type="text/plain",
        headers={
            "Content-Disposition": f'attachment; filename="openlife-{recording_id}.txt"',
            "X-Content-Type-Options": "nosniff",
        },
    )
