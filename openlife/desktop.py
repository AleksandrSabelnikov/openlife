"""Single-user Community process: loopback HTTP, private PostgreSQL and local files."""

import argparse
import csv
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

import fasteners
import uvicorn
from alembic import command
from alembic.config import Config
from platformdirs import user_data_path


def resources():
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parents[1]


def windows_access(path, *, directory):
    """PostgreSQL drops Administrators privileges. Grant only the launching user's SID."""
    if os.name != "nt":
        return
    flags = subprocess.CREATE_NO_WINDOW
    system = Path(os.environ["SystemRoot"]) / "System32"
    identity = subprocess.check_output(
        [system / "whoami.exe", "/user", "/fo", "csv", "/nh"], creationflags=flags
    ).decode("ascii", errors="replace")
    sid = next(csv.reader(identity.splitlines()))[1]
    rights = "(OI)(CI)F" if directory else "F"
    subprocess.run(
        [system / "icacls.exe", path, "/grant:r", f"*{sid}:{rights}", "/Q"],
        check=True,
        creationflags=flags,
        stdout=subprocess.DEVNULL,
    )


def postgres_home():
    if getattr(sys, "frozen", False):
        return resources() / "pgserver/pginstall"
    import pgserver

    return Path(pgserver.__file__).parent / "pginstall"


def secret(state, name):
    path = state / name
    if not path.exists():
        if (state / "db").exists():
            raise RuntimeError("Restore the missing desktop keys from backup")
        with path.open("x", encoding="ascii") as file:
            file.write(secrets.token_hex(32))
        path.chmod(0o600)
    value = path.read_text(encoding="ascii")
    if len(value) != 64 or len(bytes.fromhex(value)) != 32:
        raise ValueError("Invalid local key")
    return value


@contextmanager
def database(state):
    tools = postgres_home() / "bin"
    data = state / "db"
    password = secret(state, "postgres.key")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("PG", "OPENLIFE_"))}
    if sys.platform.startswith("linux"):
        env.pop("LD_LIBRARY_PATH", None)

    def run(tool, *args, check=True):
        exe = tools / (tool + (".exe" if os.name == "nt" else ""))
        return subprocess.run(
            [str(exe), *args],
            env=env,
            check=check,
            stdout=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )

    ctl = ["-D", str(data), "-w", "-t", "60"]
    if not data.exists():
        with TemporaryDirectory(dir=state) as init:
            windows_access(Path(init), directory=True)
            windows_access(state / "postgres.key", directory=False)
            temp = Path(init) / "db"
            temp.mkdir(mode=0o700)
            windows_access(temp, directory=True)
            run(
                "initdb",
                "-D",
                str(temp),
                "-U",
                "openlife",
                "--auth=scram-sha-256",
                "--encoding=UTF8",
                "--locale=C",
                f"--pwfile={state / 'postgres.key'}",
            )
            temp.rename(data)
    elif (data / "postmaster.pid").exists():
        # The profile lock is held. A previous launcher may have been forcibly closed.
        if run("pg_ctl", "-D", str(data), "status", check=False).returncode == 0:
            run("pg_ctl", *ctl, "-m", "fast", "stop")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    with (data / "postgresql.auto.conf").open("w", encoding="ascii") as cfg:
        cfg.write(f"listen_addresses='127.0.0.1'\nport={port}\nunix_socket_directories=''\n")
        cfg.write("log_min_error_statement=panic\nlog_parameter_max_length_on_error=0\n")
    run("pg_ctl", *ctl, "-l", os.devnull, "start")
    try:
        yield f"postgresql+psycopg://openlife:{password}@127.0.0.1:{port}/postgres"
    finally:
        run("pg_ctl", *ctl, "-m", "fast", "stop")


def work(stop):
    from sqlalchemy.orm import Session

    from . import diarization, local_speech, voice
    from .db import engine
    from .scheduler import cleanup_calendar, delete_objects, dispatch, enforce_retention, free
    from .technical import log
    from .worker import run_audio

    cleanup_at = retention_at = 0
    while not stop.is_set():
        try:
            now = time.monotonic()
            local_speech.expire_whisper(now)
            for model in (diarization.detector, voice.extractor):
                model.expire(now)
            if now >= cleanup_at:
                cleanup_calendar()
                cleanup_at = time.monotonic() + 3600
            if now >= retention_at:
                with Session(engine()) as db, db.begin():
                    purged = enforce_retention(db)
                # Drain outstanding batches promptly, but avoid repeatedly
                # scanning the whole archive when nothing has expired.
                retention_at = time.monotonic() + (0 if purged else 60)
            for operation in (delete_objects, free.recover, dispatch):
                with Session(engine()) as db, db.begin():
                    jobs = operation(db)
                for job in jobs or ():
                    if stop.is_set():
                        return
                    run_audio(job)
        except Exception:  # noqa: BLE001 - durable DB queue retries on the next pass
            log("desktop_operation_failed")
        stop.wait(2)


def application(url, dist, shutdown, updates):
    from fastapi import HTTPException
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles
    from starlette.middleware.trustedhost import TrustedHostMiddleware
    from starlette.responses import Response

    from . import desktop_backup, desktop_lock, desktop_protection, local_ai, local_models
    from .api import app
    from .auth import Owner
    from .config import model_settings
    from .model_keys import ModelOwner

    app.state.desktop_lock = desktop_lock.DesktopLock(model_settings().desktop_dir)
    app.include_router(desktop_lock.router)
    app.include_router(desktop_backup.router)
    app.include_router(desktop_protection.router)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1"])

    @app.middleware("http")
    async def local_only(request, call_next):
        if request.headers.get("origin", url) != url or request.url.path in ("/metrics", "/openapi.json"):
            return Response(status_code=403)
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; "
            "connect-src 'self' ipc://localhost http://ipc.localhost; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.post("/api/v2/desktop/stop")
    def close_desktop(user: Owner):
        shutdown()
        return {"stopping": True}

    @app.get("/api/v2/desktop/updates")
    def update_status(user: Owner):
        return updates.snapshot()

    @app.post("/api/v2/desktop/updates/{action}")
    def update_action(action: str, user: Owner):
        if action in ("enable", "disable"):
            updates.automatic(action == "enable")
            if action == "enable":
                updates.start(automatic=True)
        elif action in ("check", "download"):
            updates.start(download=action == "download")
        elif action == "cancel":
            updates.cancel()
        elif action == "release":
            updates.open_release()
        else:
            raise HTTPException(404, "unknown_action")
        return updates.snapshot()

    @app.get("/api/v2/desktop/ai")
    def ai_status(user: Owner):
        root = local_ai.directory(model_settings(), user)
        return {
            "installed": local_ai.installed(root),
            "partial": local_ai.partial_size(root),
            "size": local_ai.SIZE + (local_ai.BUILD[1] if local_ai.BUILD else 0),
            "job": local_models.download_status(root),
        }

    @app.post("/api/v2/desktop/ai", status_code=202)
    def ai_download(user: Owner):
        try:
            local_ai.start(local_ai.directory(model_settings(), user))
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from None
        return {"accepted": True}

    @app.delete("/api/v2/desktop/ai/download")
    def ai_cancel(user: Owner):
        local_models.cancel(local_ai.directory(model_settings(), user))
        return {"cancelled": True}

    @app.delete("/api/v2/desktop/ai")
    def remove_ai(user: ModelOwner):
        cfg = model_settings()
        if cfg.builtin_ai_dir:
            raise HTTPException(409, "model_active")
        try:
            local_models.remove_inactive(local_ai.directory(cfg, user))
        except (ValueError, OSError):
            raise HTTPException(409, "busy") from None
        return {"removed": True}

    @app.get("/api/v2/desktop/whisper")
    def whisper_models(user: ModelOwner):
        cfg = model_settings()
        return {
            **local_models.catalog(local_models.directory(cfg, user)),
            "active": None if cfg.remote_asr_url else cfg.whisper_variant,
            "override": (local_models.directory(cfg, user) / "selected").is_file(),
        }

    @app.post("/api/v2/desktop/whisper/{name}", status_code=202)
    def download_whisper(name: str, user: Owner):
        try:
            local_models.start(local_models.directory(model_settings(), user), name)
        except ValueError as exc:
            raise HTTPException(409 if str(exc) == "busy" else 404, str(exc)) from None
        return {"accepted": True}

    @app.delete("/api/v2/desktop/whisper/download")
    def cancel_download(user: Owner):
        local_models.cancel(local_models.directory(model_settings(), user))
        return {"cancelled": True}

    @app.put("/api/v2/desktop/speakers")
    def toggle_speakers(enabled: bool, user: Owner):
        try:
            local_models.enable_speakers(local_models.directory(model_settings(), user), enabled)
        except ValueError:
            raise HTTPException(409, "not_installed") from None
        return {"enabled": enabled}

    @app.put("/api/v2/desktop/whisper/{name}")
    def choose_whisper(name: str, user: Owner):
        try:
            local_models.select(local_models.directory(model_settings(), user), name)
        except ValueError:
            raise HTTPException(409, "not_installed") from None
        return {"selected": name}

    @app.get("/")
    @app.get("/app")
    @app.get("/app/{path:path}")
    @app.get("/login")
    @app.get("/register")
    @app.get("/terms")
    @app.get("/privacy-policy")
    @app.get("/forgot-password")
    def index():
        return FileResponse(dist / "index.html")

    app.mount("/", StaticFiles(directory=dist))
    return app


def serve(args, state, db_url, key, model, updates):
    from .config import DESKTOP_OLLAMA, settings

    url = f"http://127.0.0.1:{args.port}"
    os.environ.update(
        OPENLIFE_OLLAMA_URL=DESKTOP_OLLAMA,
        OPENLIFE_DATABASE_URL=db_url,
        OPENLIFE_PUBLIC_URL=url,
        OPENLIFE_MODEL_VAULT_KEY=key,
        OPENLIFE_DESKTOP_DIR=str(state),
        OPENLIFE_WHISPER_DIR=str(model),
        OPENLIFE_REDIS_URL="redis://127.0.0.1:1/0",
        OPENLIFE_S3_ENDPOINT="local",
        OPENLIFE_S3_ACCESS_KEY="",
        OPENLIFE_S3_SECRET_KEY="",
    )
    from .db import engine
    from .storage import ensure_bucket

    settings()
    for key_name in ("OPENLIFE_DATABASE_URL", "OPENLIFE_MODEL_VAULT_KEY"):
        del os.environ[key_name]
    conf = Config()
    conf.set_main_option("script_location", str(resources() / "migrations").replace("%", "%%"))
    command.upgrade(conf, "head")
    ensure_bucket()
    from sqlalchemy import select

    from .models import User

    with engine().connect() as conn:
        start = "/app" if conn.scalar(select(User.id).limit(1)) else "/register"

    def shutdown():
        server.should_exit = True

    app = application(url, resources() / "web/dist", shutdown, updates)
    from platformdirs import user_downloads_path

    app.state.backups = state / "backups" if args.data_dir else user_downloads_path() / "OpenLife"
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host="127.0.0.1",
            port=args.port,
            access_log=False,
            proxy_headers=False,
            loop="asyncio",
            http="h11",
            ws="none",
            log_level="warning",
        )
    )
    stop = threading.Event()
    threading.Thread(target=app.state.desktop_lock.watch, args=(stop,), daemon=True).start()
    worker = threading.Thread(target=work, args=(stop,), daemon=True, name="desktop-worker")

    def ready():
        while not server.started:
            if stop.wait(0.1):
                return
        print(f"OpenLife: {url}{start}", flush=True)
        if not args.headless:
            webbrowser.open(url + start)
        elif args.stop_file:
            while not stop.wait(0.25):
                if args.stop_file.is_file():
                    shutdown()
                    break

    worker.start()
    threading.Thread(target=updates.schedule, args=(stop,), daemon=True).start()
    threading.Thread(target=ready, daemon=True).start()
    try:
        server.run()
    finally:
        stop.set()
        worker.join(timeout=15)
        engine().dispose()


def main():
    sys.dont_write_bytecode = True
    parser = argparse.ArgumentParser()
    parser.add_argument("--headless", action="store_true")
    parser.add_argument("--stop-file", type=Path)
    parser.add_argument("--port", type=int, default=18083)
    parser.add_argument("--data-dir", type=Path)
    parser.add_argument("--model-dir", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    state = (args.data_dir or user_data_path("OpenLife", appauthor=False) / "native").resolve()
    model = (args.model_dir or resources() / "whisper").resolve()
    if not all(
        (model / f"tiny-{part}").is_file()
        for part in ("encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt")
    ):
        sys.exit("Не найдена модель Whisper Tiny")
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    if os.name == "nt":
        windows_access(state, directory=True)
    for k in list(os.environ):
        if k.startswith("OPENLIFE_"):
            del os.environ[k]
    os.chdir(state)
    lock = fasteners.InterProcessLock(str(state / "openlife.lock"))
    if not lock.acquire(blocking=False):
        if not args.headless:
            webbrowser.open(f"http://127.0.0.1:{args.port}/app")
        sys.exit("OpenLife уже запущен")
    try:
        from .audio_work import workspace
        from .desktop_updates import Updates

        updates = Updates(resources(), state)
        key = secret(state, "vault.key")
        with database(state) as db_url, workspace(state):
            serve(args, state, db_url, key, model, updates)
        updates.finish()
    finally:
        lock.release()


if __name__ == "__main__":
    main()
