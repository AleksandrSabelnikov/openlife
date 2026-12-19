"""Private process-scoped scratch space for Desktop codecs that need real paths."""

import multiprocessing
import shutil
import tempfile
import time
from contextlib import contextmanager


def cleanup(channel, folder):
    # EOF also arrives if the API crashes without running its finally blocks.
    with channel:
        try:
            channel.recv_bytes()
        except EOFError:
            pass
    for _ in range(20):
        try:
            shutil.rmtree(folder)
            return
        except FileNotFoundError:
            return
        except OSError:
            time.sleep(0.1)


@contextmanager
def workspace(directory):
    root = directory / "audio-work-v1"
    root.mkdir(mode=0o700, exist_ok=True)
    # Only the process holding the Desktop profile lock may collect stale work.
    for stale in root.glob("run-*"):
        if stale.is_dir() and not stale.is_symlink():
            shutil.rmtree(stale)
    folder = tempfile.mkdtemp(prefix="run-", dir=root)
    ctx = multiprocessing.get_context("spawn")
    reader, writer = ctx.Pipe(duplex=False)
    guard = ctx.Process(target=cleanup, args=(reader, folder), name="audio-cleanup")
    guard.start()
    reader.close()
    previous = tempfile.tempdir
    try:
        tempfile.tempdir = folder
        yield
    finally:
        tempfile.tempdir = previous
        writer.close()
        guard.join(timeout=5)
        if guard.is_alive():
            guard.terminate()
            guard.join()
        shutil.rmtree(folder, ignore_errors=True)
