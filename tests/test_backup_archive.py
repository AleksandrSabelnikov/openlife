import errno
from types import SimpleNamespace

import pytest
from cryptography.exceptions import InvalidTag
from fastapi import HTTPException

from openlife import backup_archive as archive
from openlife.desktop_backup import Reader, encode, operation


def test_stream_boundaries_and_authentication_before_read(tmp_path):
    password = "synthetic-only"
    audio = b"a" * (archive.BLOCK + 13)
    with (tmp_path / "sample").open("w+b") as out:
        archive.encrypt(out, password, [encode({"count": 1}), audio, encode("конец")])
        reader = Reader(archive.verify(out, password))
        assert reader.row() == {"count": 1}
        assert b"".join(reader.take(len(audio))) == audio
        assert reader.row() == "конец"
        reader.finish()
        out.seek(archive.BLOCK)
        byte = out.read(1)[0]
        out.seek(archive.BLOCK)
        out.write(bytes([byte ^ 1]))
        with pytest.raises(InvalidTag):
            archive.verify(out, password)


def test_no_space_before_or_during_backup(tmp_path, monkeypatch):
    monkeypatch.setattr(archive.shutil, "disk_usage", lambda _: SimpleNamespace(free=100))
    with pytest.raises(HTTPException) as early:
        archive.space(tmp_path, 200)
    assert early.value.status_code == 507
    with pytest.raises(HTTPException) as late, operation():
        raise OSError(errno.ENOSPC, "disk full")
    assert late.value.status_code == 507
    with operation():
        pass
