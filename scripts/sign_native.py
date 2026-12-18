"""Sign an already staged release offline. Key is an Ed25519 PEM outside the checkout."""

import argparse
import getpass
import hashlib
import json
import re
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import load_pem_private_key
from desktop_release import FILES, ROOT


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--key", required=True, type=Path)
    parser.add_argument("--tag")
    parser.add_argument("--directory", type=Path)
    parser.add_argument("--public", action="store_true")
    args = parser.parse_args()
    if args.key.resolve().is_relative_to(ROOT):
        parser.error("Use a key outside the checkout")
    data = args.key.read_bytes()
    password = getpass.getpass("Пароль ключа: ").encode() if b"ENCRYPTED" in data else None
    key = load_pem_private_key(data, password=password)
    if not isinstance(key, Ed25519PrivateKey):
        parser.error("Expected an Ed25519 key")
    if args.public:
        print(key.public_key().public_bytes_raw().hex())
        return
    version = json.loads((ROOT / "desktop/src-tauri/tauri.conf.json").read_bytes())["version"]
    if not args.directory or not re.fullmatch(r"v\d+\.\d+\.\d+", args.tag or "") or args.tag != f"v{version}":
        parser.error("Specify --directory and a stable --tag matching tauri.conf.json")
    checks = []
    for name in FILES.values():
        with (args.directory / name).open("rb") as stream:
            checks.append(f"{hashlib.file_digest(stream, 'sha256').hexdigest()}  {name}\n")
    sums = "".join(checks).encode("ascii")
    if sums != (args.directory / "SHA256SUMS").read_bytes():
        parser.error("Installer checksums do not match")
    signature = key.sign(b"OpenLife:" + args.tag.encode("ascii") + b"\n" + sums)
    with (args.directory / "SHA256SUMS.sig").open("xb") as stream:
        stream.write(signature)
    print("Public key:", key.public_key().public_bytes_raw().hex())


if __name__ == "__main__":
    main()
