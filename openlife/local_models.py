"""Desktop audio models. Downloads are explicit and isolated by account."""

import hashlib
import os
import shutil
import tarfile
import threading
import zipfile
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
RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
SEGMENTATION = "sherpa-onnx-pyannote-segmentation-3-0"
SPEAKER_FILES = {
    "segmentation.tar.bz2": (
        f"speaker-segmentation-models/{SEGMENTATION}.tar.bz2",
        6958444,
        "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488",
    ),
    "embedding.onnx": (
        "speaker-recongition-models/wespeaker_en_voxceleb_resnet34.onnx",
        26534404,
        "6928c40c3b5c695352998c261cb6f2250c4e52a991e324c0f63c2e10fe7c31f8",
    ),
}
SPEAKER_SIZE = sum(row[1] for row in SPEAKER_FILES.values())
_lock = threading.Lock()
_jobs = {}


def directory(cfg, user):
    return cfg.desktop_dir / "whisper" / str(user)


def installed(root, name):
    return name in ARCHIVES and all((root / name / f"{name}-{part}").is_file() for part in PARTS)


def speakers_installed(root):
    return all((root / "speakers" / file).is_file() for file in ("segmentation.onnx", "embedding.onnx"))


def speaker_options(root):
    if not (root / "speakers-enabled").is_file() or not speakers_installed(root):
        return {}
    return {
        "diarization_segmentation": str(root / "speakers/segmentation.onnx"),
        "diarization_embedding": str(root / "speakers/embedding.onnx"),
    }


def enable_speakers(root, enabled):
    flag = root / "speakers-enabled"
    if enabled:
        if not speakers_installed(root):
            raise ValueError("not_installed")
        flag.touch()
    else:
        flag.unlink(missing_ok=True)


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


def fetch(path, asset, size, expected, job):
    digest = hashlib.sha256()
    with httpx.stream(
        "GET", f"{RELEASES}/{asset}", follow_redirects=True, timeout=60, trust_env=False
    ) as response:
        response.raise_for_status()
        with path.open("xb") as out:
            for block in response.iter_bytes(256 * 1024):
                if job.get("cancel"):
                    return
                if out.tell() + len(block) > size:
                    raise ValueError("checksum")
                digest.update(block)
                out.write(block)
                job["received"] = job.get("received", 0) + len(block)
    if path.stat().st_size != size or digest.hexdigest() != expected:
        raise ValueError("checksum")


def install_speakers(staging, job):
    weights = staging / "weights"
    weights.mkdir()
    for filename, asset in SPEAKER_FILES.items():
        fetch(staging / filename, *asset, job)
        if job.get("cancel"):
            return
    job["state"] = "extracting"
    (staging / "embedding.onnx").rename(weights / "embedding.onnx")
    with tarfile.open(staging / "segmentation.tar.bz2", "r:bz2") as bundle:
        for src, dest in (("model.onnx", "segmentation.onnx"), ("LICENSE", "SEGMENTATION-LICENSE")):
            item = bundle.getmember(f"{SEGMENTATION}/{src}")
            if not item.isfile():
                raise ValueError("invalid_asset")
            with bundle.extractfile(item) as stream, (weights / dest).open("xb") as out:
                shutil.copyfileobj(stream, out)


def install(root, name, job):
    size = SPEAKER_SIZE if name == "speakers" else ARCHIVES[name][0]
    root.mkdir(parents=True, exist_ok=True)
    # The desktop holds an exclusive profile lock; remove abandoned staging files.
    staging = root / ".install"
    if staging.exists():
        shutil.rmtree(staging)
    if shutil.disk_usage(root).free < size * 2 + 128 * 1024**2:
        raise ValueError("disk_full")
    staging.mkdir()
    try:
        if name == "speakers":
            install_speakers(staging, job)
        else:
            archive = staging / "model.tar.bz2"
            fetch(archive, f"asr-models/sherpa-onnx-whisper-{name}.tar.bz2", *ARCHIVES[name], job)
            if job.get("cancel"):
                return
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


def _download(root, name, job, installer=None):
    try:
        (installer or install)(root, name, job)
    except (OSError, EOFError, ValueError, tarfile.TarError, zipfile.BadZipFile, httpx.HTTPError) as exc:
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


def remove_inactive(root):
    with _lock:
        if _jobs.get(root, {}).get("state") in ("downloading", "extracting"):
            raise ValueError("busy")
        if root.exists():
            shutil.rmtree(root)
        _jobs.pop(root, None)


def start(root, name):
    if name not in ARCHIVES and name != "speakers":
        raise ValueError("unknown_model")
    ready = speakers_installed(root) if name == "speakers" else installed(root, name)
    if not ready:
        enqueue(root, name, install)


def enqueue(root, name, installer):
    with _lock:
        if any(job["state"] in ("downloading", "extracting") for job in _jobs.values()):
            raise ValueError("busy")
        job = {"name": name, "received": 0, "state": "downloading"}
        _jobs[root] = job
        threading.Thread(target=_download, args=(root, name, job, installer), daemon=True).start()


def download_status(root):
    with _lock:
        return _jobs.get(root, {}).copy() or None


def catalog(root):
    return {
        "job": download_status(root),
        "speakers": {
            "installed": speakers_installed(root),
            "enabled": bool(speaker_options(root)),
            "size": SPEAKER_SIZE,
        },
        "models": [
            {"name": "tiny", "installed": True, "size": 0},
            *(
                {"name": name, "size": size, "installed": installed(root, name)}
                for name, (size, _) in ARCHIVES.items()
            ),
        ],
    }
