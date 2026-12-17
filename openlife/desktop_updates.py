"""Opt-in desktop updates. No URLs, commands or paths are accepted from the webview."""

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

RELEASES = "https://github.com/NESHTAT/openlife/releases"
LATEST = "https://api.github.com/repos/NESHTAT/openlife/releases/latest"
TARGETS = {
    ("darwin", "arm64"): "OpenLife-macOS-arm64.dmg",
    ("win32", "amd64"): "OpenLife-Windows-x64.exe",
    ("linux", "x86_64"): "OpenLife-Linux-x64.AppImage",
}


def version(value):
    match = re.fullmatch(r"(\d{1,8})\.(\d{1,8})\.(\d{1,8})(-preview\.\d+)?", value)
    if not match:
        raise ValueError("version")
    return (*map(int, match.groups()[:3]), not match[4])


def candidate(release, current, name):
    tag = release["tag_name"]
    if release["draft"] or release["prerelease"] or not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        return None
    if version(tag[1:]) <= version(current):
        return None
    assets = {a["name"]: a["size"] for a in release["assets"] if a["state"] == "uploaded" and a["size"] > 0}
    if not {*TARGETS.values(), "SHA256SUMS"} <= assets.keys() or not name:
        return None
    if assets[name] > 2**31:
        raise ValueError("size")
    return tag, assets[name]


def verify(key, tag, sums, signature, name):
    key.verify(signature, b"OpenLife:" + tag.encode("ascii") + b"\n" + sums)
    matches = [line[:64] for line in sums.decode("ascii").splitlines() if line[64:] == "  " + name]
    if len(matches) != 1 or not re.fullmatch("[a-f0-9]{64}", matches[0]):
        raise ValueError("checksum")
    return matches[0]


def read(client, url, limit):
    result = bytearray()
    with client.stream("GET", url) as response:
        response.raise_for_status()
        for block in response.iter_bytes(65536):
            if len(result) + len(block) > limit:
                raise ValueError("size")
            result.extend(block)
    return bytes(result)


def replace_image(source, target, digest):
    # Copy to the target filesystem, verify again, then replace in a single rename.
    with TemporaryDirectory(dir=target.parent) as tmp:
        copy = Path(tmp) / target.name
        shutil.copyfile(source, copy)
        with copy.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                raise ValueError("checksum")
        copy.chmod(0o755)
        copy.replace(target)


def replace_app(image, target):
    import ctypes

    with TemporaryDirectory(dir=target.parent) as tmp:
        mount = Path(tmp) / "volume"
        mount.mkdir()
        app = Path(tmp) / "OpenLife.app"
        tool = "/usr/bin/hdiutil"
        subprocess.run(
            [tool, "attach", "-readonly", "-nobrowse", "-mountpoint", mount, image],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        try:
            subprocess.run(["/usr/bin/ditto", mount / "OpenLife.app", app], check=True)
        finally:
            subprocess.run([tool, "detach", mount], check=True, stdout=subprocess.DEVNULL)
        for binary in ("OpenLife", "server/OpenLife"):
            if not os.access(app / "Contents/MacOS" / binary, os.X_OK):
                raise ValueError("bundle")
        # Darwin RENAME_SWAP: an error leaves the existing app in place.
        if ctypes.CDLL(None).renamex_np(os.fsencode(app), os.fsencode(target), 2):
            raise OSError("swap")


class Updates:
    def __init__(self, resources, state):
        self.root = state / "updates"
        self.root.mkdir(exist_ok=True)
        config = resources / "desktop-update.json"
        packaged = getattr(sys, "frozen", False)
        if packaged:
            info = json.loads(config.read_bytes())
        else:
            info = {
                "version": json.loads((resources / "desktop/src-tauri/tauri.conf.json").read_bytes())[
                    "version"
                ]
            }
        self.current = info["version"]
        self.name = TARGETS.get((sys.platform, platform.machine().lower()))
        self.key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(info["key"])) if info.get("key") else None
        self.target = None
        if packaged and self.name and self.key:
            launcher = Path(sys.executable).resolve().parents[1]
            if sys.platform == "darwin" and launcher.parent.parent.suffix == ".app":
                self.target = launcher.parent.parent
            elif sys.platform == "win32":
                self.target = launcher / "OpenLife.exe"
            elif (
                os.getenv("APPIMAGE")
                and os.getenv("APPDIR")
                and launcher == Path(os.environ["APPDIR"]).resolve()
            ):
                self.target = Path(os.environ["APPIMAGE"]).resolve()
        self.flag = self.root / "automatic"
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.pending = None
        self.status = {"state": "idle", "current": self.current, "can_install": bool(self.target)}
        failed = self.root / "failed"
        if failed.exists():
            if failed.read_bytes() == self.current.encode():
                self.status["state"] = "install_failed"
            else:
                failed.unlink()

    def snapshot(self):
        with self.lock:
            return {**self.status, "automatic": self.flag.exists()}

    def automatic(self, enabled):
        with self.lock:
            if enabled:
                self.flag.touch()
            else:
                self.flag.unlink(missing_ok=True)
                self.cancel()

    def cancel(self):
        with self.lock:
            self.stop.set()
            if self.pending:
                self.pending[0].unlink(missing_ok=True)
            self.pending = None
            if self.status["state"] == "ready":
                self.status["state"] = "available"

    def schedule(self, done):
        while not done.is_set():
            with self.lock:
                if self.flag.exists() and self.status["state"] != "install_failed":
                    self.start(automatic=True)
            done.wait(3600)

    def start(self, *, automatic=False, download=False):
        with self.lock:
            if self.status["state"] in ("checking", "downloading", "ready"):
                return
            last = self.root / "checked"
            if automatic and last.exists() and 0 <= time.time() - last.stat().st_mtime < 86400:
                return
            last.touch()
            self.stop.clear()
            self.status.update(state="checking", latest=None, received=0)
            threading.Thread(target=self.check, args=(download or automatic,), daemon=True).start()

    def check(self, download):
        try:
            with httpx.Client(timeout=30, follow_redirects=True, trust_env=False) as client:
                item = candidate(json.loads(read(client, LATEST, 1024**2)), self.current, self.name)
                if not item:
                    self.status.update(state="current")
                    return
                tag, size = item
                self.status.update(latest=tag, size=size)
                if not download or not self.target:
                    self.status.update(state="available")
                    return
                url = f"{RELEASES}/download/{tag}/"
                if self.stop.is_set():
                    return
                digest = verify(
                    self.key,
                    tag,
                    read(client, url + "SHA256SUMS", 4096),
                    read(client, url + "SHA256SUMS.sig", 64),
                    self.name,
                )
                if shutil.disk_usage(self.root).free < size + 128 * 1024**2:
                    self.status.update(state="space")
                    return
                self.status.update(state="downloading")
                path = self.root / self.name
                with TemporaryDirectory(dir=self.root) as tmp:
                    file = Path(tmp) / self.name
                    sha = hashlib.sha256()
                    with client.stream("GET", url + self.name) as response, file.open("xb") as out:
                        response.raise_for_status()
                        for block in response.iter_bytes(256 * 1024):
                            if self.stop.is_set():
                                return
                            if out.tell() + len(block) > size:
                                raise ValueError("size")
                            out.write(block)
                            sha.update(block)
                            self.status["received"] = out.tell()
                    if file.stat().st_size != size or sha.hexdigest() != digest:
                        raise ValueError("checksum")
                    with self.lock:
                        if not self.stop.is_set():
                            file.replace(path)
                            self.pending = path, digest
                            self.status.update(state="ready")
        except (InvalidSignature, ValueError, KeyError, TypeError):
            self.status.update(state="invalid")
        except (httpx.HTTPError, OSError):
            self.status.update(state="error")
        finally:
            with self.lock:
                if self.stop.is_set():
                    self.status.update(state="idle")

    def open_release(self):
        tag = self.status.get("latest")
        if tag and re.fullmatch(r"v\d+\.\d+\.\d+", tag):
            webbrowser.open(f"{RELEASES}/tag/{tag}")

    def finish(self):
        with self.lock:
            self.stop.set()
            if not self.pending:
                return
            path, digest = self.pending
            failed = self.root / "failed"
            try:
                failed.write_bytes(self.current.encode())
                with path.open("rb") as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                        return
                if sys.platform == "darwin":
                    replace_app(path, self.target)
                elif sys.platform == "win32":
                    subprocess.Popen(
                        [
                            path,
                            "/SILENT",
                            "/NORESTART",
                            "/NOCLOSEAPPLICATIONS",
                            f"/DIR={self.target.parent}",
                            f"/WAITPID={os.getppid()}",
                        ]
                    )
                    # Check the installed version on the next launch, after Inno exits.
                    return
                else:
                    replace_image(path, self.target, digest)
                failed.unlink()
                if sys.platform != "win32":
                    path.unlink()
            except (OSError, ValueError, subprocess.SubprocessError):
                return
