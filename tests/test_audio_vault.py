import hashlib
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from openlife import audio_vault as vault
from openlife import desktop_protection as protection
from openlife.local_storage import LocalObjects


@pytest.fixture
def keys(monkeypatch):
    entries = {}
    store = SimpleNamespace(
        get_password=lambda service, alias: entries.get((service, alias)),
        set_password=lambda service, alias, value: entries.update({(service, alias): value}),
    )
    monkeypatch.setattr(vault, "backend", lambda: store)
    return entries


def test_vault_random_access_integrity_and_isolation(tmp_path, keys):
    owner, other = uuid4(), uuid4()
    store = LocalObjects(tmp_path)
    key = f"recordings/{owner}/{uuid4()}"
    secret = vault.owner_key(tmp_path, owner, create=True)
    audio = os.urandom(vault.BLOCK * 3 + 87)
    store.write(key, len(audio), [audio], secret)
    encoded = store.path(key).read_bytes()
    assert audio[:64] not in encoded
    for pos in (0, vault.BLOCK - 9, len(audio) - 25):
        body = store.get_object(Bucket="", Key=key, Range=f"bytes={pos}-{pos + 24}")["Body"]
        try:
            assert body.read() == audio[pos : pos + 25]
        finally:
            body.close()
    wrong = f"recordings/{other}/{uuid4()}"
    vault.owner_key(tmp_path, other, create=True)
    store.path(wrong).write_bytes(encoded)
    with pytest.raises(OSError):
        store.reader(wrong)
    for offset in (0, vault.HEADER, vault.BLOCK + 56, len(encoded) - 1):
        corrupt = bytearray(encoded)
        corrupt[offset] ^= 1
        store.path(key).write_bytes(corrupt)
        with pytest.raises(OSError), store.path(key).open("rb") as src:
            vault.AudioReader(src, key, secret).read()
    keys.clear()
    with pytest.raises(vault.Unavailable):
        store.secret(key)
    assert protection.state(tmp_path, owner) == "unavailable"


def test_migration_resumes_without_replacing_unverified_originals(tmp_path, keys, monkeypatch):
    owner = uuid4()
    store = LocalObjects(tmp_path)
    key = f"recordings/{owner}/{uuid4()}"
    secret = vault.owner_key(tmp_path, owner, create=True)
    audio = b"synthetic" * 80000
    path = store.path(key)
    path.write_bytes(audio)
    expected = hashlib.sha256(audio).hexdigest()
    with monkeypatch.context() as patch:
        patch.setattr("shutil.disk_usage", lambda _: SimpleNamespace(free=0))
        with pytest.raises(HTTPException) as low:
            protection.migrate(store, key, secret, expected)
        assert low.value.status_code == 507
    with pytest.raises(OSError):
        protection.migrate(store, key, secret, "0" * 64)
    assert path.read_bytes() == audio
    with monkeypatch.context() as patch:
        patch.setattr(os, "replace", interrupted)
        with pytest.raises(InterruptedError):
            protection.migrate(store, key, secret, expected)
    assert path.read_bytes() == audio
    protection.migrate(store, key, secret, expected)
    encrypted = path.read_bytes()
    protection.migrate(store, key, secret, expected)
    assert path.read_bytes() == encrypted and audio not in encrypted
    assert list(store.root.iterdir()) == [path]


def interrupted(*_):
    raise InterruptedError
