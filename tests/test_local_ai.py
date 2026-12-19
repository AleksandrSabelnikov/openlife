import hashlib
import io
import zipfile

import httpx
import pytest

from openlife import local_ai


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def test_download_survives_multiple_drops_without_double_counting(tmp_path):
    block = b"a" * (256 * 1024)
    blob = block * 5
    offsets = []

    def serve(request):
        start = int(request.headers["range"].split("=")[1].split("-")[0])
        offsets.append(start)

        def stream():
            yield block
            if start + len(block) < len(blob):
                raise httpx.ReadError("interrupted")

        return httpx.Response(
            206, headers={"Content-Range": f"bytes {start}-{len(blob) - 1}/{len(blob)}"}, content=stream()
        )

    job = {"received": 42}
    with httpx.Client(transport=httpx.MockTransport(serve)) as client:
        local_ai.fetch(client, "https://example.test", tmp_path / "part", len(blob), digest(blob), job)
    assert offsets == [i * len(block) for i in range(5)]
    assert job["received"] == 42 + len(blob)


def test_resume_verifies_existing_bytes_and_rejects_bad_range(tmp_path):
    path = tmp_path / "model.part"
    job = {"received": 0}
    path.write_bytes(b"bad")

    def serve(request):
        assert request.headers["range"] == "bytes=3-5"
        return httpx.Response(206, headers={"Content-Range": "bytes 3-5/6"}, content=b"def")

    with httpx.Client(transport=httpx.MockTransport(serve)) as client:
        with pytest.raises(ValueError, match="checksum"):
            local_ai.fetch(client, "https://example.test", path, 6, digest(b"abcdef"), job)
        assert not path.exists()
        path.write_bytes(b"abc")
        job["received"] = 0
        local_ai.fetch(client, "https://example.test", path, 6, digest(b"abcdef"), job)
        assert job["received"] == 6 and path.read_bytes() == b"abcdef"

    with httpx.Client(
        transport=httpx.MockTransport(lambda req: httpx.Response(206, content=b"zzz"))
    ) as client:
        with pytest.raises(ValueError, match="invalid_range"):
            local_ai.fetch(client, "https://example.test", path, 9, digest(b"abcdefzzz"), job)
        assert path.read_bytes() == b"abcdef"


def test_local_runtime_is_published_only_after_both_checks(tmp_path, monkeypatch):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr(local_ai.EXE, b"fixture")
    engine = data.getvalue()
    weights = b"synthetic"
    monkeypatch.setattr(local_ai, "BUILD", ("fixture.zip", len(engine), digest(engine)))
    monkeypatch.setattr(local_ai, "SIZE", len(weights))
    monkeypatch.setattr(local_ai, "WEIGHTS", digest(weights))
    root = tmp_path / "owner"
    root.mkdir()
    (root / f"{local_ai.VERSION}.part").write_bytes(engine)
    (root / "model.part").write_bytes(b"x" * len(weights))
    with pytest.raises(ValueError, match="checksum"):
        local_ai.install(root, "qwen", {"received": 0})
    assert not local_ai.installed(root)
    (root / "model.part").write_bytes(weights)
    local_ai.install(root, "qwen", {"received": 0})
    assert local_ai.installed(root) and not local_ai.installed(tmp_path / "other")
    assert local_ai.partial_size(root) == 0
