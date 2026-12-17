"""Stage verified preview binaries locally or check a public release for Pages."""

import argparse
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
FILES = json.loads((ROOT / "web/src/features/entry/installers.json").read_text(encoding="utf-8"))


def stage(source, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        raise FileExistsError(dest)
    with TemporaryDirectory(dir=dest.parent) as tmp:
        folder = Path(tmp) / "release"
        folder.mkdir()
        checks = []
        for name in FILES.values():
            preview = name.replace("OpenLife-", "OpenLife-preview-").replace("-x64.", "-x86_64.")
            target = folder / name
            shutil.copyfile(source / preview, target)
            if not target.stat().st_size:
                raise ValueError(f"Empty installer: {preview}")
            if target.suffix == ".AppImage":
                target.chmod(0o755)
            with target.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            if (source / f"{preview}.sha256").read_text().strip() != f"{digest}  {preview}":
                raise ValueError(f"Checksum mismatch: {preview}")
            checks.append(f"{digest}  {name}\n")
        (folder / "SHA256SUMS").write_bytes("".join(checks).encode("ascii"))
        folder.rename(dest)


def pages_tag(release):
    tag = release["tag_name"]
    if release["draft"] or release["prerelease"] or not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        return ""
    names = {a["name"] for a in release["assets"] if a["state"] == "uploaded" and a["size"] > 0}
    return tag if {*FILES.values(), "SHA256SUMS"} <= names else ""


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    mode = args.add_mutually_exclusive_group(required=True)
    mode.add_argument("--stage", type=Path)
    mode.add_argument("--pages", action="store_true")
    args.add_argument("--source", type=Path, default=ROOT / "dist/native")
    options = args.parse_args()
    if options.pages:
        print("VITE_DESKTOP_TAG=" + pages_tag(json.load(sys.stdin)))
    else:
        stage(options.source, options.stage)
