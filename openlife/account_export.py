"""Stream an owner's data as ZIP; neither audio nor the archive is buffered in full."""

import io
import json
from contextlib import closing
from zipfile import ZipFile

from fastapi.responses import StreamingResponse
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from . import storage
from .config import settings
from .db import engine
from .models import Base, Recording, User


class Sink(io.RawIOBase):
    def __init__(self):
        self.pending = bytearray()

    def write(self, data):
        self.pending.extend(data)
        return len(data)

    def take(self):
        block = bytes(self.pending)
        self.pending.clear()
        return block


def archive(owner):
    def generate():
        sink = Sink()
        with Session(engine()) as db, ZipFile(sink, "w") as out:
            profile = db.get(User, owner)
            out.writestr(
                "profile.json",
                json.dumps(
                    {k: getattr(profile, k) for k in ("id", "email", "name", "created_at", "email_verified")},
                    default=str,
                ),
            )
            yield sink.take()
            names = (
                "recordings transcripts transcript_segments speakers speaker_turns meeting_workspaces "
                "meeting_changes meeting_templates insights insight_revisions tasks entities events memories "
                "memory_sources chat_turns notifications bookmarks conversation_marks capture_devices consents "
                "chat_consents remote_asr_consents retention_policies webhooks calendar_events personal_notes reminder_pauses"
            ).split()
            for name in names:
                table = Base.metadata.tables[name]
                columns = [
                    c for c in table.c if c.name not in ("secret", "embedding", "search_vector", "login_hash")
                ]
                condition = (
                    table.c.user_id == owner
                    if "user_id" in table.c
                    else table.c.recording_id.in_(select(Recording.id).where(Recording.user_id == owner))
                )
                with out.open(name + ".jsonl", "w", force_zip64=True) as f:
                    for row in db.execute(
                        select(*columns).where(condition).execution_options(yield_per=100)
                    ).mappings():
                        f.write((json.dumps(dict(row), ensure_ascii=False, default=str) + "\n").encode())
                        yield sink.take()
            with out.open("usage.jsonl", "w") as f:
                for row in db.execute(
                    text(
                        "SELECT resource,amount,period,state,created FROM free_usage_events WHERE owner=:u ORDER BY id"
                    ),
                    {"u": owner},
                ).mappings():
                    f.write((json.dumps(dict(row), default=str) + "\n").encode())
                    yield sink.take()
            for rec in db.scalars(
                select(Recording).where(
                    Recording.user_id == owner, Recording.status.not_in(("uploading", "upload_failed"))
                )
            ):
                obj = storage.s3().get_object(Bucket=settings().s3_bucket, Key=rec.object_key)
                with (
                    closing(obj["Body"]) as src,
                    out.open("audio/" + str(rec.id), "w", force_zip64=True) as f,
                ):
                    while block := src.read(262144):
                        f.write(block)
                        yield sink.take()
        yield sink.take()

    return StreamingResponse(
        generate(),
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="openlife.zip"', "Cache-Control": "no-store"},
    )
