"""Build the offline preview independently of the Docker release channel."""

import argparse
import hashlib
import json
import os
import plistlib
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

import pgserver

ROOT = Path(__file__).resolve().parents[1]
SHELL = ROOT / "desktop/src-tauri"
VERSION = json.loads((SHELL / "tauri.conf.json").read_bytes())["version"]
WHISPER = "sherpa-onnx-whisper-tiny"
MODEL_SHA = "c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1"
RUNTIME_SHA = "617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46"


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def fetch(path, url, expected):
    if not path.exists():
        run("curl", "-q", "-fsSL", "--retry", "3", "--output", str(path), url)
    if digest(path) != expected:
        raise ValueError(f"{path.name}: checksum mismatch")


def model_files(archive, dest):
    fetch(
        archive,
        f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{WHISPER}.tar.bz2",
        MODEL_SHA,
    )
    dest.mkdir()
    names = {"tiny-encoder.int8.onnx", "tiny-decoder.int8.onnx", "tiny-tokens.txt"}
    with tarfile.open(archive, "r:bz2") as bundle:
        for item in bundle:
            name = Path(item.name).name
            if name in names and item.name == f"{WHISPER}/{name}" and item.isfile():
                with bundle.extractfile(item) as src, (dest / name).open("xb") as out:
                    shutil.copyfileobj(src, out)
                names.remove(name)
    if names:
        raise ValueError("Missing Whisper weights")


def package(work, folder, out, speech):
    def smoke(binary):
        run(sys.executable, "scripts/smoke_native.py", "--binary", binary, *speech, timeout=240)

    ext = ".exe" if os.name == "nt" else ""
    launcher = SHELL / "target/release" / f"openlife-desktop{ext}"
    if sys.platform == "darwin":
        image = work / "image"
        app = image / "OpenLife.app" / "Contents"
        app.mkdir(parents=True)
        (app / "MacOS").mkdir()
        (app / "Resources").mkdir()
        shutil.copy(SHELL / "icons/icon.icns", app / "Resources")
        shutil.copy(launcher, app / "MacOS/OpenLife")
        run(
            "swiftc",
            "-O",
            "-target",
            "arm64-apple-macos13.0",
            "desktop/OpenLifeLock.swift",
            "-o",
            app / "MacOS/OpenLifeLock",
        )
        run(
            "swiftc",
            "-O",
            "-parse-as-library",
            "-target",
            "arm64-apple-macos13.0",
            "desktop/OpenLifeAudio.swift",
            "-o",
            app / "MacOS/OpenLifeAudio",
        )
        shutil.move(folder, app / "MacOS/server")
        (app / "Info.plist").write_bytes(
            plistlib.dumps(
                {
                    "CFBundleName": "OpenLife",
                    "CFBundleIdentifier": "ru.neshtat.openlife",
                    "CFBundleExecutable": "OpenLife",
                    "CFBundlePackageType": "APPL",
                    "CFBundleShortVersionString": VERSION.split("-")[0],
                    "CFBundleVersion": "1",
                    "CFBundleIconFile": "icon.icns",
                    "NSMicrophoneUsageDescription": "OpenLife использует микрофон для записи разговоров",
                    "NSAudioCaptureUsageDescription": "Для записи звука приложений вместе с микрофоном",
                    "NSScreenCaptureUsageDescription": "Для записи системного звука без сохранения изображения",
                }
            )
        )
        (image / "Applications").symlink_to("/Applications")
        smoke(app / "MacOS/server/OpenLife")
        run(app / "MacOS/OpenLife", "--smoke-window", timeout=180)
        result = out / "OpenLife-preview-macOS-arm64.dmg"
        run(
            "hdiutil", "create", "-ov", "-srcfolder", image, "-volname", "OpenLife", "-format", "UDZO", result
        )
    else:
        stage = work / "desktop"
        stage.mkdir()
        shutil.move(folder, stage / "server")
        folder = stage
        shutil.copy(launcher, folder / f"OpenLife{ext}")
    if os.name == "nt":
        result = out / "OpenLife-preview-Windows-x86_64.exe"
        # PostgreSQL drops administrator privileges. Exercise the program files under
        # the user's Programs directory rather than the build agent's private temp tree.
        programs = Path(os.environ["LOCALAPPDATA"]) / "Programs"
        programs.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=programs) as installed:
            stage = Path(installed) / "OpenLife"
            shutil.copytree(folder, stage)
            run(
                "icacls",
                stage,
                "/grant",
                f"{os.environ['USERNAME']}:(OI)(CI)RX",
                "/T",
                "/Q",
                stdout=subprocess.DEVNULL,
            )
            smoke(stage / "server/OpenLife.exe")
            run(stage / "OpenLife.exe", "--smoke-window", timeout=180)
        run(
            "iscc",
            f"/DSourceDir={folder}",
            f"/DAppVersion={VERSION}",
            f"/O{out}",
            f"/F{result.stem}",
            "scripts/native.iss",
        )
    elif sys.platform.startswith("linux"):
        smoke(folder / "server/OpenLife")
        runtime = work / "runtime"
        fetch(
            runtime,
            "https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64",
            RUNTIME_SHA,
        )
        (folder / "AppRun").symlink_to("OpenLife")
        shutil.copy("web/public/favicon.svg", folder / "openlife.svg")
        (folder / "openlife.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=OpenLife\nExec=OpenLife\nIcon=openlife\nCategories=Office;\n"
        )
        result = out / "OpenLife-preview-Linux-x86_64.AppImage"
        squash = work / "desktop.squashfs"
        run("mksquashfs", folder, squash, "-noappend", "-comp", "gzip", "-all-root")
        with result.open("wb") as target:
            for path in (runtime, squash):
                with path.open("rb") as src:
                    shutil.copyfileobj(src, target)
        result.chmod(0o755)
        if os.environ.get("CI"):
            run(
                "xvfb-run",
                "-a",
                "dbus-run-session",
                "--",
                result,
                "--appimage-extract-and-run",
                "--smoke-window",
                env={**os.environ, "WEBKIT_DISABLE_DMABUF_RENDERER": "1"},
                timeout=180,
            )
    result.with_suffix(result.suffix + ".sha256").write_bytes(f"{digest(result)}  {result.name}\n".encode())
    print(result.name)


def build():
    parser = argparse.ArgumentParser()
    parser.add_argument("--weights", type=Path)
    parser.add_argument("--synthetic-speech", type=Path)
    args = parser.parse_args()
    public = os.getenv("OPENLIFE_UPDATE_PUBLIC_KEY", "").strip()
    if public and len(bytes.fromhex(public)) != 32:
        raise ValueError("Expected a hex Ed25519 public key")
    os.chdir(ROOT)
    run("cargo", "build", "--release", "--locked", "--manifest-path", SHELL / "Cargo.toml")
    out = ROOT / "dist/native"
    out.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        run(
            sys.executable,
            "-m",
            "PyInstaller",
            "--onedir",
            "--noupx",
            "--name",
            "OpenLife",
            "--distpath",
            work / "dist",
            "--workpath",
            work / "build",
            "--specpath",
            work,
            "--paths",
            ROOT,
            "--log-level",
            "WARN",
            "--collect-all",
            "sherpa_onnx",
            "--hidden-import",
            "openlife.free_models",
            "--hidden-import",
            "sqlalchemy.dialects.postgresql.psycopg",
            "--hidden-import",
            "psycopg_binary",
            "--hidden-import",
            "uvicorn.loops.asyncio",
            "--hidden-import",
            "uvicorn.protocols.http.h11_impl",
            "--hidden-import",
            "uvicorn.lifespan.on",
            "--exclude-module",
            "onnxruntime",
            "--exclude-module",
            "pytest",
            "--exclude-module",
            "pgserver",
            ROOT / "scripts/native_entry.py",
        )
        folder = work / "dist/OpenLife"
        runtime = folder / "_internal"
        (runtime / "desktop-update.json").write_text(json.dumps({"version": VERSION, "key": public}))
        pg = Path(pgserver.__file__).parent
        for source in (pg / "pginstall", pg / ".dylibs", pg.parent / "pgserver.libs"):
            if source.is_dir():
                shutil.copytree(source, runtime / source.relative_to(pg.parent), symlinks=True)
        shutil.copytree("web/dist", runtime / "web/dist")
        shutil.copytree(
            "migrations", runtime / "migrations", ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
        )
        model_files(args.weights or work / "tiny.tar.bz2", runtime / "whisper")
        run(sys.executable, "scripts/free-v1-notices.py", folder / "notices")
        for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "NATIVE.md"):
            shutil.copy(name, folder)
        speech = ["--synthetic-speech", args.synthetic_speech] if args.synthetic_speech else []
        package(work, folder, out, speech)


if __name__ == "__main__":
    build()
