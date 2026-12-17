"""File-backed recording objects and short-lived capabilities for one desktop process."""

import hashlib
import os
import re
import shutil
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile

from botocore.exceptions import ClientError
from botocore.response import StreamingBody


class LocalObjects:
    def __init__(self, directory: Path):
        self.root = directory / "objects"
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)

    def path(self, key):
        # Object keys can also be prefixes (original and its peaks.json).
        return self.root / hashlib.sha256(key.encode()).hexdigest()

    def head_bucket(self, *, Bucket):
        if not self.root.is_dir():
            raise FileNotFoundError

    def put_object(self, *, Bucket, Key, Body, ContentType):
        with NamedTemporaryFile(dir=self.root, delete=False) as tmp:
            try:
                shutil.copyfileobj(Body, tmp)
                tmp.flush()
                os.fsync(tmp.fileno())
                tmp.close()
                os.replace(tmp.name, self.path(Key))
            finally:
                tmp.close()
                Path(tmp.name).unlink(missing_ok=True)

    def download_file(self, bucket, key, target):
        shutil.copyfile(self.path(key), target)

    def delete_object(self, *, Bucket, Key):
        self.path(Key).unlink(missing_ok=True)

    def head_object(self, *, Bucket, Key):
        try:
            return {"ContentLength": self.path(Key).stat().st_size}
        except OSError:
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "HeadObject") from None

    def get_object(self, *, Bucket, Key, Range=None):
        size = self.head_object(Bucket=Bucket, Key=Key)["ContentLength"]
        start, end = 0, size - 1
        if Range:
            match = re.fullmatch(r"bytes=(\d+)-(\d+)", Range)
            if not match:
                raise ValueError("invalid range")
            start, end = map(int, match.groups())
            if not 0 <= start <= end < size:
                raise ValueError("invalid range")
        try:
            src = self.path(Key).open("rb")
        except OSError:
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject") from None
        src.seek(start)
        length = end - start + 1
        return {"ContentLength": length, "Body": StreamingBody(Window(src, length), length)}


class Window:
    def __init__(self, source, length):
        self.source, self.remaining = source, length

    def read(self, size=None):
        block = self.source.read(self.remaining if size is None or size < 0 else min(size, self.remaining))
        self.remaining -= len(block)
        return block

    def close(self):
        self.source.close()


class LocalCache:
    def __init__(self):
        self.values = {}
        self.lock = threading.Lock()

    def get(self, key):
        with self.lock:
            expiry, value = self.values.get(key, (0, None))
            return value if expiry > time.monotonic() else None

    def setex(self, key, ttl, value):
        with self.lock:
            now = time.monotonic()
            if len(self.values) >= 4096:
                self.values = {k: v for k, v in self.values.items() if v[0] > now}
                if len(self.values) >= 4096:
                    self.values.pop(next(iter(self.values)))
            self.values[key] = (now + ttl, value.encode())


local_cache = LocalCache()


@contextmanager
def media_cache():
    from redis import Redis

    from .config import settings

    if settings().desktop_dir:
        yield local_cache
    else:
        with Redis.from_url(settings().redis_url.get_secret_value(), socket_timeout=3) as cache:
            yield cache
