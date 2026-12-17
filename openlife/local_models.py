"""Desktop-only Whisper catalog. Downloads are explicit and isolated by account."""

import hashlib
import os
import shutil
import tarfile
import threading
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx

# Compressed sizes and SHA-256 of the multilingual sherpa-onnx archives.
ARCHIVES = {
    "base": (207557382, "911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de"),
    "small": (639387718, "486a46afbb7ba798507190ffe02fea2dd726049af212e774537efac6afb210a6"),
    "medium": (1931372882, "614b1172557049069d846c29d9399640bce83a4dd6c580decebd9ce2a4f32c33"),
}
PARTS = ("encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt")
_lock = threading.Lock()
_jobs = {}


def directory(cfg, user):
    return cfg.desktop_dir / "whisper" / str(user)


def installed(root, name):
    return name in ARCHIVES and all((root / name / f"{name}-{part}").is_file() for part in PARTS)


def preference(cfg, user):
    root = directory(cfg, user)
    try:
        name = (root / "selected").read_text(encoding="ascii")
    except FileNotFoundError:
        return {}
    # Never switch to a network provider because local files went missing.
    if installed(root, name):
        return {"whisper_dir": root / name, "whisper_variant": name, "remote_asr_url": None}
    return {"remote_asr_url": None}


def select(root, name):
    if name not in ("tiny", "default") and not installed(root, name):
        raise ValueError("not_installed")
    root.mkdir(parents=True, exist_ok=True)
    if name == "default":
        (root / "selected").unlink(missing_ok=True)
    else:
        with TemporaryDirectory(dir=root) as tmp:
            path = Path(tmp) / "selected"
            path.write_text(name, encoding="ascii")
            os.replace(path, root / "selected")


def unpack(archive, dest, name, job=None):
    dest.mkdir()
    wanted = {f"sherpa-onnx-whisper-{name}/{name}-{part}": f"{name}-{part}" for part in PARTS}
    with tarfile.open(archive, "r|bz2") as bundle:
        for item in bundle:
            if job and job.get("cancel"):
                return
            if item.name not in wanted or not item.isfile() or not item.size:
                continue
            with bundle.extractfile(item) as src, (dest / wanted.pop(item.name)).open("xb") as out:
                shutil.copyfileobj(src, out, length=1024 * 1024)
            if not wanted:
                return
    raise ValueError("missing_weights")


def install(root, name, job):
    size, expected = ARCHIVES[name]
    root.mkdir(parents=True, exist_ok=True)
    # The desktop holds an exclusive profile lock; remove abandoned staging files.
    staging = root / ".install"
    if staging.exists():
        shutil.rmtree(staging)
    if shutil.disk_usage(root).free < size * 2 + 128 * 1024**2:
        raise ValueError("disk_full")
    staging.mkdir()
    try:
        archive = staging / "model.tar.bz2"
        url = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-{name}.tar.bz2"
        digest = hashlib.sha256()
        with httpx.stream("GET", url, follow_redirects=True, timeout=60, trust_env=False) as response:
            response.raise_for_status()
            with archive.open("xb") as out:
                for block in response.iter_bytes(256 * 1024):
                    if job.get("cancel"):
                        return
                    if out.tell() + len(block) > size:
                        raise ValueError("checksum")
                    digest.update(block)
                    out.write(block)
                    job["received"] = out.tell()
        if job["received"] != size or digest.hexdigest() != expected:
            raise ValueError("checksum")
        job["state"] = "extracting"
        unpack(archive, staging / "weights", name, job)
        if job.get("cancel"):
            return
        target = root / name
        if target.exists():
            target.rename(staging / "incomplete")
        (staging / "weights").rename(target)
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def _download(root, name, job):
    try:
        install(root, name, job)
    except (OSError, EOFError, ValueError, tarfile.TarError, httpx.HTTPError) as exc:
        job["error"] = str(exc) if str(exc) in ("disk_full", "checksum") else "download_failed"
    finally:
        with _lock:
            if job.get("cancel"):
                _jobs.pop(root, None)
            else:
                job["state"] = "failed" if job.get("error") else "done"
        if job.get("purge"):
            shutil.rmtree(root, ignore_errors=True)


def cancel(root, *, purge=False):
    with _lock:
        job = _jobs.get(root)
        if job and job["state"] in ("downloading", "extracting"):
            job["cancel"] = True
            if purge:
                job["purge"] = True
            return
        _jobs.pop(root, None)
    if purge:
        shutil.rmtree(root, ignore_errors=True)


def start(root, name):
    if name not in ARCHIVES:
        raise ValueError("unknown_model")
    with _lock:
        if installed(root, name):
            return
        if any(job["state"] in ("downloading", "extracting") for job in _jobs.values()):
            raise ValueError("busy")
        job = {"name": name, "received": 0, "state": "downloading"}
        _jobs[root] = job
        threading.Thread(target=_download, args=(root, name, job), daemon=True).start()


def catalog(root):
    with _lock:
        job = _jobs.get(root, {}).copy()
    return {
        "job": job or None,
        "models": [
            {"name": "tiny", "installed": True, "size": 0},
            *(
                {"name": name, "size": size, "installed": installed(root, name)}
                for name, (size, _) in ARCHIVES.items()
            ),
        ],
    }
