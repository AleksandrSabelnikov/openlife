from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from openlife.api_product import conversation_count
from openlife.media import parse_range
from openlife.models import Base, Recording, User


def test_count_is_owner_scoped_half_open_and_not_a_page_length():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine, tables=[User.__table__, Recording.__table__])
    start = datetime(2026, 3, 10, tzinfo=UTC)
    end = start + timedelta(days=30)
    with Session(engine) as db:
        owner, other = (User(email=f"{uuid4()}@example.test", password_hash="fixture") for _ in range(2))
        db.add_all([owner, other])
        db.flush()
        for user, when in [(owner, start)] * 101 + [(owner, end), (other, start)]:
            db.add(
                Recording(
                    user_id=user.id, recorded_at=when, request_key=uuid4().hex, sha256="0" * 64, size_bytes=1
                )
            )
        assert conversation_count(owner.id, db, start, end) == {"count": 101, "audio_seconds": 0}
        assert conversation_count(other.id, db, start, end) == {"count": 1, "audio_seconds": 0}
        with pytest.raises(HTTPException) as error:
            conversation_count(owner.id, db, end, start)
        assert error.value.status_code == 422


def test_audio_byte_ranges_support_initial_probe_seek_and_tail():
    assert parse_range(None, 1000) is None
    assert parse_range("bytes=0-1", 1000) == (0, 1)
    assert parse_range("bytes=940-", 1000) == (940, 999)
    assert parse_range("bytes=-32", 1000) == (968, 999)
    with pytest.raises(HTTPException) as error:
        parse_range("bytes=1000-", 1000)
    assert error.value.status_code == 416 and error.value.headers["Content-Range"] == "bytes */1000"
