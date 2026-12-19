"""Versioned, streaming Desktop archive. Authenticate the whole file before parsing it."""

import os
import shutil
from pathlib import Path

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from fastapi import HTTPException

MAGIC = b"OpenLife\x01"
HEADER = len(MAGIC) + 16 + 12
TAG = 16
BLOCK = 1024 * 1024
MAX_FILE = 63 * 1024**3


def space(directory: Path, size: int):
    if shutil.disk_usage(directory).free < size + 32 * BLOCK:
        raise HTTPException(507, "backup_space")


def cipher(header, password, tag=None):
    if len(header) != HEADER or header[: len(MAGIC)] != MAGIC:
        raise HTTPException(422, "backup_version")
    key = Argon2id(salt=header[-28:-12], length=32, iterations=3, lanes=2, memory_cost=65536)
    return Cipher(algorithms.AES(key.derive(password.encode())), modes.GCM(header[-12:], tag))


def encrypt(file, password, blocks):
    header = MAGIC + os.urandom(28)
    writer = cipher(header, password).encryptor()
    writer.authenticate_additional_data(header)
    file.write(header)
    for data in blocks:
        if file.tell() + len(data) + TAG > MAX_FILE:
            raise HTTPException(413, "backup_large")
        file.write(writer.update(data))
    file.write(writer.finalize())
    file.write(writer.tag)
    file.flush()
    os.fsync(file.fileno())
    verify(file, password)


def verify(file, password):
    file.seek(0)
    header = file.read(HEADER)
    size = file.seek(0, os.SEEK_END) - HEADER - TAG
    if size <= 0:
        raise ValueError
    file.seek(-TAG, os.SEEK_END)
    aes = cipher(header, password, file.read(TAG))

    def decrypt():
        file.seek(HEADER)
        reader = aes.decryptor()
        reader.authenticate_additional_data(header)
        remaining = size
        while remaining:
            data = file.read(min(remaining, BLOCK))
            if not data:
                raise ValueError
            remaining -= len(data)
            yield reader.update(data)
        reader.finalize()

    # Import reads only from our own private temporary file, never from a mutable source path.
    for _ in decrypt():
        pass
    return decrypt()


class Reader:
    def __init__(self, blocks):
        self.blocks = blocks
        self.data = memoryview(b"")

    def take(self, size):
        while size:
            if not self.data:
                self.data = memoryview(next(self.blocks, b""))
                if not self.data:
                    raise ValueError
            part = self.data[:size]
            self.data = self.data[len(part) :]
            size -= len(part)
            yield part

    def row(self):
        import json

        size = int.from_bytes(b"".join(self.take(4)), "big")
        if not 0 < size <= 64 * BLOCK:
            raise ValueError
        return json.loads(b"".join(self.take(size)))

    def finish(self):
        if self.data or next(self.blocks, None) is not None:
            raise ValueError
