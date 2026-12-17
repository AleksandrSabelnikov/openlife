import hashlib
import sys
from pathlib import Path

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from openlife import desktop_updates as updates

ROOT = Path(__file__).resolve().parents[1]
NAME = updates.TARGETS["linux", "x86_64"]
PAYLOAD = b"synthetic release"


def release(tag="v0.6.0"):
    return {
        "tag_name": tag,
        "draft": False,
        "prerelease": False,
        "assets": [
            {"name": name, "size": len(PAYLOAD), "state": "uploaded"}
            for name in [*updates.TARGETS.values(), "SHA256SUMS", "SHA256SUMS.sig"]
        ],
    }


def test_only_new_complete_stable_desktop_releases():
    assert updates.candidate(release("v0.5.0"), "0.5.0-preview.1", NAME)
    assert updates.candidate(release("v0.10.0"), "0.9.9", NAME)
    for tag in ("v0.4.0", "v0.5.0", "v0.5.1-rc.1", "v1.0.0/other"):
        assert not updates.candidate(release(tag), "0.5.0", NAME)
    for field in ("draft", "prerelease"):
        assert not updates.candidate({**release(), field: True}, "0.5.0", NAME)
    incomplete = release()
    incomplete["assets"][0]["size"] = 0
    assert not updates.candidate(incomplete, "0.5.0", NAME)


def setup_update(tmp_path, monkeypatch, fault=""):
    manager = updates.Updates(ROOT, tmp_path)
    manager.name = NAME
    manager.current = "0.5.0"
    manager.target = tmp_path / "old.AppImage"
    manager.target.write_bytes(b"old")
    key = Ed25519PrivateKey.generate()
    manager.key = key.public_key()
    sums = f"{hashlib.sha256(PAYLOAD).hexdigest()}  {NAME}\n".encode()
    tag = b"v0.5.1" if fault == "replay" else b"v0.6.0"
    signature = key.sign(b"OpenLife:" + tag + b"\n" + sums)
    calls = []

    def respond(request):
        url = str(request.url)
        calls.append(url)
        assert "authorization" not in request.headers
        if url == updates.LATEST:
            return httpx.Response(200, json=release())
        assert url.startswith(updates.RELEASES + "/download/v0.6.0/")
        if url.endswith("/SHA256SUMS"):
            return httpx.Response(200, content=sums)
        if url.endswith(".sig"):
            return httpx.Response(200, content=bytes(64) if fault == "signature" else signature)
        assert url.endswith(NAME)
        if fault == "cancel":
            manager.cancel()
        return httpx.Response(
            200, content={"short": PAYLOAD[:-1], "corrupt": bytes(len(PAYLOAD))}.get(fault, PAYLOAD)
        )

    client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: client(transport=httpx.MockTransport(respond), **kw))
    return manager, calls


@pytest.mark.parametrize("fault", ["signature", "replay", "short", "corrupt", "cancel"])
def test_rejected_updates_never_replace_program(tmp_path, monkeypatch, fault):
    manager, calls = setup_update(tmp_path, monkeypatch, fault)
    manager.check(True)
    assert manager.snapshot()["state"] == ("idle" if fault == "cancel" else "invalid")
    if fault in ("signature", "replay"):
        assert not any(url.endswith(NAME) for url in calls)
    assert not manager.pending
    assert not list(manager.root.iterdir())
    manager.finish()
    assert manager.target.read_bytes() == b"old"


@pytest.mark.parametrize("action", ["install", "disable", "tamper"])
def test_signed_update_only_installs_at_shutdown(tmp_path, monkeypatch, action):
    manager, calls = setup_update(tmp_path, monkeypatch)
    assert not manager.snapshot()["automatic"]
    manager.check(False)
    assert calls == [updates.LATEST]
    assert manager.snapshot()["state"] == "available"
    manager.automatic(True)
    assert updates.Updates(ROOT, tmp_path).snapshot()["automatic"]
    manager.check(True)
    assert manager.snapshot()["state"] == "ready"
    assert manager.target.read_bytes() == b"old"
    if action == "tamper":
        manager.pending[0].write_bytes(b"changed")
    if action == "disable":
        manager.automatic(False)
    monkeypatch.setattr(sys, "platform", "linux")
    manager.finish()
    assert manager.target.read_bytes() == (PAYLOAD if action == "install" else b"old")


def test_unkeyed_build_only_checks_metadata(tmp_path, monkeypatch):
    manager, calls = setup_update(tmp_path, monkeypatch)
    manager.target = None
    manager.key = None
    manager.check(True)
    assert calls == [updates.LATEST]
    assert manager.snapshot()["state"] == "available"
    assert not manager.pending
