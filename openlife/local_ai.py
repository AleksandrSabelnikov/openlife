"""Account-local Qwen via llama.cpp single-turn CLI. No listener or resident service."""

import asyncio
import hashlib
import json
import os
import platform
import shutil
import sys
import tarfile
import zipfile

import httpx

from . import local_models

MODEL = "Qwen3 4B Instruct"
VERSION = "b13435"
# qwen3:4b-instruct-2507-q4_K_M (Apache-2.0)
WEIGHTS = "85e4a5b7b8ef0e48af0e8658f5aaab9c2324c76c1641493f4d1e25fce54b18b9"
SIZE = 2497280480
REGISTRY = "https://registry.ollama.ai/v2/library/qwen3/blobs/sha256:"
BUILDS = {
    ("darwin", "arm64"): (
        "macos-arm64.tar.gz",
        17775148,
        "b8fc9481304339d3cc5f65765c15a586ac23685a889e7f1c0d72a2e3218240b4",
    ),
    ("linux", "x86_64"): (
        "ubuntu-x64.tar.gz",
        24713351,
        "019514439e3397a7c83686c3529132bfe75787e6fd9893214a1416b84763f045",
    ),
    ("win32", "amd64"): (
        "win-cpu-x64.zip",
        27614131,
        "370cb8d2d0c1735a5fb83eec6d4a6916f39566b9fbb864baee9f0d409b47189c",
    ),
}
BUILD = BUILDS.get((sys.platform, platform.machine().lower()))
EXE = "llama-completion.exe" if sys.platform == "win32" else "llama-completion"


def directory(cfg, user):
    return cfg.desktop_dir / "ai" / str(user)


def installed(root):
    try:
        return (root / VERSION / EXE).is_file() and (root / VERSION / "model.gguf").stat().st_size == SIZE
    except OSError:
        return False


def partial_size(root):
    total = 0
    for path in (root / "model.part", root / f"{VERSION}.part"):
        try:
            total += path.stat().st_size
        except FileNotFoundError:
            pass
    return total


def fetch(client, url, path, size, digest, job):
    """Retry consecutive failures, not isolated drops across a multi-GB transfer."""
    initial = job["received"]
    failures = 0
    while True:
        before = path.stat().st_size if path.exists() else 0
        job["received"] = initial
        try:
            return _transfer(client, url, path, size, digest, job)
        except httpx.TransportError:
            if job.get("cancel"):
                return
            advanced = path.exists() and path.stat().st_size > before
            failures = 0 if advanced else failures + 1
            if failures >= 3:
                raise


def _transfer(client, url, path, size, digest, job):
    """Resume interrupted downloads, then verify every byte before unpacking."""
    offset = path.stat().st_size if path.exists() else 0
    if offset > size:
        path.unlink()
        offset = 0
    job["received"] += offset
    while offset < size:
        if job.get("cancel"):
            return
        end = min(offset + 32 * 1024**2, size) - 1
        with client.stream("GET", url, headers={"Range": f"bytes={offset}-{end}"}) as response:
            response.raise_for_status()
            if response.status_code == 200:
                job["received"] -= offset
                offset = 0
                end = size - 1
            elif response.headers.get("Content-Range") != f"bytes {offset}-{end}/{size}":
                raise ValueError("invalid_range")
            with path.open("ab" if offset else "wb") as out:
                for block in response.iter_bytes(256 * 1024):
                    if job.get("cancel"):
                        return
                    if offset + len(block) > end + 1:
                        raise ValueError("invalid_range")
                    out.write(block)
                    offset += len(block)
                    job["received"] += len(block)
            if offset != end + 1:
                raise ValueError("incomplete")
    with path.open("rb") as src:
        if hashlib.file_digest(src, "sha256").hexdigest() != digest:
            path.unlink()
            raise ValueError("checksum")


def install(root, name, job):
    suffix, size, digest = BUILD
    root.mkdir(parents=True, exist_ok=True)
    weights = root / "model.part"
    archive = root / f"{VERSION}.part"
    if shutil.disk_usage(root).free < SIZE + size + 256 * 1024**2 - partial_size(root):
        raise ValueError("disk_full")
    url = f"https://github.com/ggml-org/llama.cpp/releases/download/{VERSION}/llama-{VERSION}-bin-{suffix}"
    with httpx.Client(
        timeout=60, trust_env=False, follow_redirects=True, headers={"Accept-Encoding": "identity"}
    ) as client:
        for source, path, length, checksum in (
            (url, archive, size, digest),
            (REGISTRY + WEIGHTS, weights, SIZE, WEIGHTS),
        ):
            if job.get("cancel"):
                return
            fetch(client, source, path, length, checksum, job)
    if job.get("cancel"):
        return
    job["state"] = "extracting"
    staging = root / "unpack"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir()
    try:
        if suffix.endswith(".zip"):
            with zipfile.ZipFile(archive) as bundle:
                bundle.extractall(staging)
        else:
            with tarfile.open(archive, "r:gz") as bundle:
                bundle.extractall(staging, filter="data")
        (binary,) = staging.rglob(EXE)
        if job.get("cancel"):
            return
        target = root / VERSION
        if target.exists():
            shutil.rmtree(target)
        weights.rename(binary.parent / "model.gguf")
        binary.parent.rename(target)
        archive.unlink(missing_ok=True)
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def start(root):
    if not BUILD:
        raise ValueError("unsupported")
    if not installed(root):
        local_models.enqueue(root, "qwen", install)


async def complete(root, system, prompt, budget):
    if not installed(root):
        raise ValueError("missing_model")
    folder = root / VERSION
    env = {
        k: v
        for k, v in os.environ.items()
        if k in {"HOME", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "USERPROFILE", "LANG"}
    }
    if sys.platform == "linux":
        env["LD_LIBRARY_PATH"] = str(folder)
    process = await asyncio.create_subprocess_exec(
        str(folder / EXE),
        "--offline",
        "--no-warmup",
        "--no-display-prompt",
        "--simple-io",
        "-m",
        "model.gguf",
        "-c",
        "8192",
        "-n",
        str(budget),
        "--temp",
        "0",
        "-cnv",
        "-st",
        "-sys",
        system,
        "-j",
        '{"type":"object"}',
        cwd=folder,
        env=env,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        creationflags=0x08000000 if sys.platform == "win32" else 0,
    )
    try:
        output, _ = await process.communicate((prompt + "\n").encode())
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    if process.returncode or len(output) > 256000:
        raise ValueError("generation_failed")
    text = output.decode().strip().removeprefix(">").strip().removesuffix("[end of text]").strip()
    if not isinstance(json.loads(text), dict):
        raise ValueError("invalid_response")
    return text
