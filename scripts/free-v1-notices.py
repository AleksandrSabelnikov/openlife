"""Collect installed third-party license texts for release review (stdlib only).

Run after installing the locked Python and Web/Mobile dependencies. Write to a
fresh staging directory. Missing texts are reported, not inferred from SPDX IDs.
"""

import argparse
import hashlib
import json
import re
import tomllib
from importlib.metadata import distributions
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    dest = parser.parse_args().output
    dest.mkdir(parents=True, exist_ok=False)
    texts = dest / "texts"
    texts.mkdir()
    inventory = []

    def collect(scope, name, version, declared, files, root):
        copies = []
        for path in files:
            if (
                not path.is_file()
                or not path.resolve().is_relative_to(root.resolve())
                or path.stat().st_size > 2_000_000
            ):
                continue
            data = path.read_bytes()
            digest = hashlib.sha256(data).hexdigest()
            (texts / digest).write_bytes(data)
            copies.append({"file": path.name, "sha256": digest})
        inventory.append(
            {"scope": scope, "name": name, "version": version, "declared": declared, "texts": copies}
        )

    for scope in ("web", "mobile"):
        base = Path(scope)
        for location, data in json.loads((base / "package-lock.json").read_text())["packages"].items():
            if not location or not location.startswith("node_modules/"):
                continue
            folder = base / location
            files = (
                [
                    p
                    for p in folder.iterdir()
                    if re.match(r"^(licen[cs]e|copying|notice)([._-]|$)", p.name, re.I)
                ]
                if folder.is_dir()
                else []
            )
            collect(
                scope,
                data.get("name", location.split("node_modules/")[-1]),
                data.get("version"),
                data.get("license"),
                files,
                base / "node_modules",
            )

    def norm(name):
        return re.sub(r"[-_.]+", "-", name).lower()

    packages = {norm(p["name"]): p for p in tomllib.loads(Path("uv.lock").read_text())["package"]}
    for dist in distributions():
        name = dist.metadata["Name"]
        if not name or norm(name) not in packages:
            continue
        files = [
            Path(dist.locate_file(p))
            for p in dist.files or []
            if re.match(r"^(licen[cs]e|notice|copying)([._-]|$)", p.name, re.I)
        ]
        collect(
            "python-installed",
            name,
            dist.version,
            dist.metadata.get("License-Expression"),
            files,
            Path(dist.locate_file("")),
        )
    (dest / "inventory.json").write_text(json.dumps(inventory, indent=2, ensure_ascii=False))
    print(
        f"{len(inventory)} package entries; {sum(not r['texts'] for r in inventory)} need manual text review (includes platform-specific packages not installed)."
    )


if __name__ == "__main__":
    main()
