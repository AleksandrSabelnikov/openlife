from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from openlife import desktop_lock as lock
from openlife.models import Login


def test_idle_lock_is_not_reset_by_reads_or_late_activity(tmp_path, monkeypatch):
    clock = [100]
    monkeypatch.setattr(lock, "time", SimpleNamespace(monotonic=lambda: clock[0]))
    guard = lock.DesktopLock(tmp_path)
    first, other = Login(token_hash="a" * 64), Login(token_hash="b" * 64)
    guard.status(first, "activity")
    guard.state(first).minutes = 1
    clock[0] += 59
    assert not guard.status(first)["locked"]
    clock[0] += 2
    assert guard.status(first, "activity")["locked"]
    assert not guard.status(other)["locked"]
    assert lock.DesktopLock(tmp_path).status(first)["locked"]
    guard.lock_all()
    assert guard.status(other)["locked"]


def test_touch_id_rejects_changed_enrollment_and_stale_approval(tmp_path, monkeypatch):
    login = Login(token_hash="c" * 64)
    guard = lock.DesktopLock(tmp_path)
    guard.state(login).enrollment = "initial"
    guard.status(login, "lock")
    monkeypatch.setattr(lock, "touch_id", lambda _: "changed")
    with pytest.raises(HTTPException) as changed:
        guard.authorize(login, None, lock.Unlock())
    assert changed.value.status_code == 403

    def relock(_):
        guard.lock_all()
        return "initial"

    monkeypatch.setattr(lock, "touch_id", relock)
    with pytest.raises(HTTPException) as stale:
        guard.authorize(login, None, lock.Unlock())
    assert stale.value.status_code == 409
    assert guard.status(login)["locked"]
    monkeypatch.setattr(lock, "touch_id", lambda _: "initial")
    assert not guard.authorize(login, None, lock.Unlock())["locked"]


def test_password_cooldown_does_not_unlock_or_change_options(tmp_path, monkeypatch):
    clock = [100]
    monkeypatch.setattr(lock, "time", SimpleNamespace(monotonic=lambda: clock[0]))
    login = Login(token_hash="d" * 64)
    session = SimpleNamespace(get=lambda *_: SimpleNamespace(email="demo"))
    guard = lock.DesktopLock(tmp_path)

    def verify(_, email, password):
        assert email == "demo"
        if password != "synthetic-valid":
            raise HTTPException(401, "invalid_credentials")

    monkeypatch.setattr(lock, "verify", verify)
    guard.status(login, "lock")
    for _ in range(5):
        with pytest.raises(HTTPException) as denied:
            guard.authorize(login, session, lock.Unlock(password="wrong"))
        assert denied.value.status_code == 401
    valid = lock.Unlock(password="synthetic-valid")
    with pytest.raises(HTTPException) as limited:
        guard.authorize(login, session, valid)
    assert limited.value.status_code == 429
    assert guard.status(login)["locked"]
    clock[0] += 31
    assert not guard.authorize(login, session, valid)["locked"]
    assert not lock.DesktopLock(tmp_path).status(login)["locked"]
