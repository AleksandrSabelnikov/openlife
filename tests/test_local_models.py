import hashlib
import io
import tarfile
from contextlib import nullcontext
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from openlife import local_models
from openlife.remote_asr import GROQ_URL, LOCAL_MODELS, consent_scope


def archive():
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:bz2") as bundle:
        for part in (*local_models.PARTS, "extra"):
            item = tarfile.TarInfo(f"sherpa-onnx-whisper-base/base-{part}")
            item.size = 3
            bundle.addfile(item, io.BytesIO(b"abc"))
    return data.getvalue()


def serve(monkeypatch, payload):
    data = archive()
    monkeypatch.setitem(local_models.ARCHIVES, "base", (len(data), hashlib.sha256(data).hexdigest()))
    response = httpx.Response(200, request=httpx.Request("GET", "https://example.test"), content=payload)
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: nullcontext(response))


@pytest.mark.parametrize("broken", ["truncated", "checksum"])
def test_bad_archive_preserves_selected_model(tmp_path, monkeypatch, broken):
    data = archive()
    serve(monkeypatch, data[:-1] if broken == "truncated" else bytes(len(data)))
    local_models.select(tmp_path, "tiny")
    with pytest.raises(ValueError, match="checksum"):
        local_models.install(tmp_path, "base", {})
    assert not (tmp_path / "base").exists()
    assert not (tmp_path / ".install").exists()
    assert (tmp_path / "selected").read_text() == "tiny"


def test_install_and_selection_are_separate_and_account_scoped(tmp_path, monkeypatch):
    cfg = SimpleNamespace(desktop_dir=tmp_path)
    owner, other = uuid4(), uuid4()
    root = local_models.directory(cfg, owner)
    serve(monkeypatch, archive())
    local_models.install(root, "base", {})
    assert len(list((root / "base").iterdir())) == 3
    assert not local_models.preference(cfg, owner)
    local_models.select(root, "base")
    assert local_models.preference(cfg, owner)["whisper_variant"] == "base"
    assert not local_models.preference(cfg, other)
    with pytest.raises(ValueError):
        local_models.select(root, "../other")
    (root / "base/base-tokens.txt").unlink()
    assert local_models.preference(cfg, owner) == {"remote_asr_url": None}
    local_models.select(root, "default")
    assert not local_models.preference(cfg, owner)


def test_cancel_download_and_account_cleanup(tmp_path, monkeypatch):
    serve(monkeypatch, archive())
    local_models.select(tmp_path, "tiny")
    job = {"state": "downloading", "name": "base"}
    monkeypatch.setitem(local_models._jobs, tmp_path, job)
    local_models.cancel(tmp_path)
    local_models._download(tmp_path, "base", job)
    assert local_models.catalog(tmp_path)["job"] is None
    assert not (tmp_path / "base").exists()
    assert (tmp_path / "selected").is_file()
    local_models.cancel(tmp_path, purge=True)
    assert not tmp_path.exists()


def test_local_scopes_are_distinct_and_tiny_keeps_previous_consent(monkeypatch):
    monkeypatch.setattr(
        "openlife.config.model_settings", lambda: SimpleNamespace(speech_model="whisper-large-v3")
    )
    assert set(LOCAL_MODELS.values()) == {"tiny", *local_models.ARCHIVES}
    assert consent_scope("local:whisper-tiny") == hashlib.sha256(b"local-asr-1|whisper-tiny").hexdigest()
    assert len({consent_scope(source) for source in (*LOCAL_MODELS, GROQ_URL)}) == 5
