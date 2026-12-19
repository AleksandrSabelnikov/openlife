"""Desktop audio: per-owner OS secrets, independent authenticated random-access blocks."""

import hashlib
import hmac
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import UUID, uuid4

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

MAGIC = b"OLAudio\x01"
BLOCK = 256 * 1024
TAG = 16
HEADER = len(MAGIC) + 16 + 8
SERVICE = "ru.neshtat.openlife.audio"


class Unavailable(OSError):
    pass


def backend():
    # Never use keyring's automatic fallback or a user-configured plaintext backend.
    if sys.platform == "darwin":
        from keyring.backends.macOS import Keyring
    elif sys.platform == "win32":
        from keyring.backends.Windows import WinVaultKeyring as Keyring
    else:
        from keyring.backends.SecretService import Keyring
    return Keyring()


def marker(directory: Path, user):
    return directory / "audio-keys" / str(UUID(str(user)))


def owner_key(directory, user, *, create=False):
    path = marker(directory, user)
    try:
        try:
            handle = path.read_text("ascii")
        except FileNotFoundError:
            if path.with_suffix(".required").exists():
                raise Unavailable
            if not create:
                return None
            path.parent.mkdir(mode=0o700, exist_ok=True)
            alias = uuid4().hex
            secret = os.urandom(32)
            store = backend()
            store.set_password(SERVICE, alias, secret.hex())
            if store.get_password(SERVICE, alias) != secret.hex():
                raise Unavailable
            handle = alias + ":" + hmac.digest(secret, str(user).encode(), "sha256").hex()
            with NamedTemporaryFile(dir=path.parent, delete=False, suffix=".part") as out:
                try:
                    out.write(handle.encode("ascii"))
                    out.flush()
                    os.fsync(out.fileno())
                    out.close()
                    os.replace(out.name, path)
                finally:
                    out.close()
                    Path(out.name).unlink(missing_ok=True)
            path.with_suffix(".required").touch(mode=0o600)
            return secret
        alias, check = handle.split(":")
        secret = bytes.fromhex(backend().get_password(SERVICE, alias) or "")
        if len(secret) != 32 or not hmac.compare_digest(
            check, hmac.digest(secret, str(user).encode(), "sha256").hex()
        ):
            raise Unavailable
        return secret
    except Exception:  # noqa: BLE001 - platform errors must not expose keychain details
        raise Unavailable("audio_key_unavailable") from None


def derive(secret, salt, context):
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=salt, info=context.encode()).derive(secret)


def forget(directory, user):
    path = marker(directory, user)
    if owner_key(directory, user) is not None:
        alias = path.read_text("ascii").split(":")[0]
        try:
            backend().delete_password(SERVICE, alias)
        except Exception:  # noqa: BLE001 - never include platform exception details
            raise Unavailable("audio_key_unavailable") from None
        path.unlink()
    path.with_suffix(".required").unlink(missing_ok=True)
    path.with_suffix(".pending").unlink(missing_ok=True)


def seal(out, key, secret, size, parts):
    """Each replacement has a fresh subkey. Index zero authenticates the length and format."""
    salt = os.urandom(16)
    header = MAGIC + salt + size.to_bytes(8, "big")
    cipher = AESGCM(derive(secret, salt, key))
    out.write(header)
    out.write(cipher.encrypt(bytes(12), b"", header))
    pending = bytearray()
    index = 1
    for data in parts:
        pending.extend(data)
        while len(pending) >= BLOCK:
            out.write(cipher.encrypt(index.to_bytes(12, "big"), pending[:BLOCK], header))
            del pending[:BLOCK]
            index += 1
    if pending:
        out.write(cipher.encrypt(index.to_bytes(12, "big"), pending, header))
    if (index - 1) * BLOCK + len(pending) != size:
        raise OSError("audio_size_changed")


class AudioReader:
    def __init__(self, src, key, secret):
        self.src = src
        self.header = src.read(HEADER)
        if not self.header.startswith(MAGIC) or not secret or len(self.header) != HEADER:
            raise Unavailable
        self.cipher = AESGCM(derive(secret, self.header[-24:-8], key))
        self.decrypt(0, src.read(TAG))
        self.size = int.from_bytes(self.header[-8:], "big")
        blocks = (self.size + BLOCK - 1) // BLOCK
        if os.fstat(src.fileno()).st_size != HEADER + TAG + self.size + blocks * TAG:
            raise OSError("audio_truncated")
        self.position = 0
        self.cached = -1

    def decrypt(self, index, data):
        try:
            return self.cipher.decrypt(index.to_bytes(12, "big"), data, self.header)
        except InvalidTag:
            raise OSError("audio_damaged") from None

    def seek(self, offset):
        if not 0 <= offset <= self.size:
            raise ValueError
        self.position = offset

    def read(self, size=-1):
        remaining = self.size - self.position
        if size is not None and size >= 0:
            remaining = min(size, remaining)
        result = bytearray()
        while remaining:
            index, offset = divmod(self.position, BLOCK)
            if self.cached != index:
                self.src.seek(HEADER + TAG + index * (BLOCK + TAG))
                self.data = self.decrypt(index + 1, self.src.read(BLOCK + TAG))
                self.cached = index
            n = min(remaining, len(self.data) - offset)
            if n <= 0:
                raise OSError("audio_truncated")
            result.extend(self.data[offset : offset + n])
            self.position += n
            remaining -= n
        return bytes(result)

    def close(self):
        self.src.close()


def digest(reader):
    result = hashlib.sha256()
    while part := reader.read(BLOCK):
        result.update(part)
    return result.hexdigest()
