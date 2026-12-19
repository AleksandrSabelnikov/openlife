"""Desktop session gate. Only the local service can approve an unlock."""

import json
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, SecretStr

from .auth import DB, LoginSession, authenticated_session, verify
from .models import Login, User

router = APIRouter(prefix="/api/v2/desktop/lock")
Current = Annotated[Login, Depends(authenticated_session)]
HELPER = Path(sys.executable).parent.parent / "OpenLifeLock"


def touch_id(action: str) -> str:
    if sys.platform != "darwin" or not getattr(sys, "frozen", False):
        return ""
    try:
        result = subprocess.run(
            [HELPER, action], stdin=subprocess.DEVNULL, capture_output=True, timeout=45, check=True
        )
        return result.stdout.decode("ascii").strip()
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return ""


class Options(BaseModel):
    minutes: Literal[0, 1, 5, 15, 30]
    biometric: bool
    password: SecretStr = Field(max_length=256)


class Unlock(BaseModel):
    password: SecretStr | None = Field(default=None, max_length=256)


@dataclass
class State:
    file: Path
    minutes: int = 0
    enrollment: str = ""
    locked: bool = False
    last: float = 0
    retry: float = 0
    attempts: int = 0
    busy: bool = False
    generation: int = 0

    def persist(self):
        # A marker always means locked on next service start. No bearer or password is stored.
        if self.locked or self.minutes or self.enrollment:
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps({"minutes": self.minutes, "enrollment": self.enrollment}))
            tmp.replace(self.file)
        else:
            self.file.unlink(missing_ok=True)

    def lock(self):
        self.generation += 1
        self.locked = True
        self.persist()


class DesktopLock:
    def __init__(self, root: Path):
        self.root = root / "locks"
        self.root.mkdir(mode=0o700, exist_ok=True)
        self.sessions: dict[str, State] = {}
        self.mutex = threading.RLock()
        self.touch = bool(touch_id("available"))

    def state(self, login: Login):
        key = login.token_hash
        if key not in self.sessions:
            state = State(self.root / key)
            if state.file.exists():
                state.locked = True
                try:
                    saved = json.loads(state.file.read_text())
                    if saved["minutes"] in (0, 1, 5, 15, 30) and isinstance(saved["enrollment"], str):
                        state.minutes = saved["minutes"]
                        state.enrollment = saved["enrollment"]
                except (ValueError, KeyError, TypeError):
                    pass  # A damaged marker still requires the account password.
            self.sessions[key] = state
        state = self.sessions[key]
        if not state.locked and state.minutes and time.monotonic() - state.last >= state.minutes * 60:
            state.lock()
        return state

    def lock_all(self):
        with self.mutex:
            for state in self.sessions.values():
                state.lock()

    def watch(self, stop):
        if sys.platform == "darwin":
            if not getattr(sys, "frozen", False) or not HELPER.is_file():
                return
            with subprocess.Popen([HELPER, "watch"], stdout=subprocess.PIPE) as proc:
                try:
                    for line in proc.stdout:
                        if stop.is_set():
                            break
                        if line.strip() == b"locked":
                            self.lock_all()
                finally:
                    proc.terminate()
            return
        was_locked = False
        while not stop.wait(2):
            try:
                locked = system_locked()
            except (OSError, subprocess.SubprocessError):
                continue
            if locked and not was_locked:
                self.lock_all()
            was_locked = locked

    def status(self, login: Login, action="status"):
        with self.mutex:
            state = self.state(login)
            if action == "lock":
                state.lock()
            elif action == "activity" and not state.locked:
                state.last = time.monotonic()
            return {
                "locked": state.locked,
                "minutes": state.minutes,
                "biometric": bool(state.enrollment),
                "available": self.touch,
            }

    def authorize(self, login: Login, session, body: Options | Unlock):
        configure = isinstance(body, Options)
        with self.mutex:
            state = self.state(login)
            if (configure and state.locked) or (not configure and not state.locked):
                raise HTTPException(409, "lock_state_changed")
            if state.busy or time.monotonic() < state.retry:
                raise HTTPException(429, "unlock_rate_limited")
            generation = state.generation
            state.busy = True
        try:
            enrollment = state.enrollment
            if body.password is not None:
                verify(session, session.get(User, login.user_id).email, body.password.get_secret_value())
            elif not enrollment or touch_id("verify") != enrollment:
                raise HTTPException(403, "touch_unavailable")
            if configure:
                if not body.biometric:
                    enrollment = ""
                elif not enrollment:
                    enrollment = touch_id("verify")
                    if not enrollment:
                        raise HTTPException(403, "touch_unavailable")
            with self.mutex:
                if self.state(login).generation != generation:
                    raise HTTPException(409, "lock_state_changed")
                if configure:
                    state.minutes = body.minutes
                    state.enrollment = enrollment
                state.locked = False
                state.last = time.monotonic()
                state.attempts = 0
                try:
                    state.persist()
                except OSError:
                    state.locked = True
                    raise HTTPException(503, "lock_storage_unavailable") from None
                return self.status(login)
        except HTTPException as exc:
            if exc.status_code == 401:
                with self.mutex:
                    state.attempts += 1
                    if state.attempts >= 5:
                        state.retry = time.monotonic() + 30
            raise
        finally:
            with self.mutex:
                state.busy = False


def system_locked():
    if sys.platform == "win32":
        import ctypes

        # A locked workstation switches away from the interactive input desktop.
        user = ctypes.windll.user32
        user.OpenInputDesktop.restype = ctypes.c_void_p
        handle = user.OpenInputDesktop(0, False, 0x0001)
        if not handle:
            return True
        user.CloseDesktop(ctypes.c_void_p(handle))
        return False
    if not Path("/usr/bin/loginctl").is_file():
        return False
    result = subprocess.run(
        ["/usr/bin/loginctl", "show-session", "self", "-p", "LockedHint", "--value"],
        capture_output=True,
        timeout=2,
    )
    return result.returncode == 0 and result.stdout.strip() == b"yes"


@router.get("")
def status(request: Request, current: Current):
    return request.app.state.desktop_lock.status(current)


@router.post("")
def lock(request: Request, current: Current):
    return request.app.state.desktop_lock.status(current, "lock")


@router.post("/activity")
def activity(request: Request, current: Current):
    return request.app.state.desktop_lock.status(current, "activity")


@router.put("/options")
def options(request: Request, current: LoginSession, session: DB, body: Options):
    return request.app.state.desktop_lock.authorize(current, session, body)


@router.post("/unlock")
def unlock(request: Request, current: Current, session: DB, body: Unlock):
    return request.app.state.desktop_lock.authorize(current, session, body)
