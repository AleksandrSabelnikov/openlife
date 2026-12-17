"""Local OpenLife Community launcher for the GitHub release archives."""

import argparse
import os
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

from configure import configure


def data_dir():
    if sys.platform == "darwin":
        root = Path.home() / "Library/Application Support"
    elif os.name == "nt":
        root = Path(os.environ["LOCALAPPDATA"])
    else:
        root = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share"))
    return root / "OpenLife"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["start", "stop", "check"], default="start", nargs="?")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    root = Path(sys.executable).resolve().parent / "runtime"
    for name in ("compose.yaml", ".env.example", "openlife/api.py", "web/Dockerfile"):
        if not (root / name).is_file():
            sys.exit("Распакуйте архив OpenLife целиком")
    if args.action == "check":
        print("OpenLife OK")
        return
    docker = shutil.which("docker")
    if not docker:
        sys.exit("Установите Docker Desktop или Docker Engine с Compose v2 и повторите запуск")
    state = data_dir()
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    config = state / ".env"
    env = {k: v for k, v in os.environ.items() if not k.startswith(("COMPOSE_", "OPENLIFE_"))}
    for key in ("POSTGRES_PASSWORD", "DOCKER_HOST", "DOCKER_CONTEXT"):
        env.pop(key, None)
    env.update(
        OPENLIFE_ENV_FILE=config.as_posix(),
        OPENLIFE_BACKEND_IMAGE="openlife-desktop-backend:local",
        OPENLIFE_WEB_PORT="18081",
        COMPOSE_DISABLE_ENV_FILE="1",
    )
    if sys.platform.startswith("linux"):
        if "LD_LIBRARY_PATH_ORIG" in env:
            env["LD_LIBRARY_PATH"] = env["LD_LIBRARY_PATH_ORIG"]
        else:
            env.pop("LD_LIBRARY_PATH", None)
    if os.name == "nt":
        import ctypes

        ctypes.windll.kernel32.SetDllDirectoryW(None)

    def run(*cmd, capture=False):
        return subprocess.run(
            [docker, *cmd],
            check=True,
            cwd=root,
            env=env,
            text=True,
            stdout=subprocess.PIPE if capture else None,
        ).stdout

    endpoint = run("context", "inspect", "--format", "{{.Endpoints.docker.Host}}", capture=True)
    if not endpoint.strip().startswith(("unix://", "npipe://")):
        sys.exit("Выберите локальный контекст Docker")
    compose = ["compose", "-p", "openlife-desktop", "--env-file", str(config), "-f", "compose.yaml"]
    if not config.exists():
        volumes = run(
            "volume",
            "ls",
            "-q",
            "--filter",
            "label=com.docker.compose.project=openlife-desktop",
            capture=True,
        )
        if volumes.strip() or args.action == "stop":
            sys.exit(f"Восстановите файл настроек из резервной копии: {config}")
        configure(config, root / ".env.example")
    if args.action == "stop":
        run(*compose, "stop")
        return
    print("Запускаю OpenLife. При первой сборке потребуется интернет", flush=True)
    run(*compose, "up", "--build", "--wait", "-d")
    url = "http://localhost:18081/app"
    print(f"OpenLife: {url}", flush=True)
    if not args.no_browser:
        webbrowser.open(url)


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.CalledProcessError) as exc:
        print(f"Проверьте запуск Docker и доступность порта 18081: {exc}", file=sys.stderr)
        sys.exit(1)
