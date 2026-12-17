"""Build the native launcher and include only tracked Community runtime files."""

import hashlib
import platform
import subprocess
import sys
import sysconfig
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = (
    ".dockerignore .env.example Dockerfile compose.yaml pyproject.toml uv.lock alembic.ini "
    "openlife migrations web/.dockerignore web/Dockerfile web/nginx.conf web/index.html "
    "web/package.json web/package-lock.json web/tsconfig.json web/vite.config.ts web/src web/public"
).split()


def build():
    system = {"darwin": "macOS", "win32": "Windows", "linux": "Linux"}[sys.platform]
    arch = {"amd64": "x86_64", "x86_64": "x86_64", "arm64": "arm64"}[platform.machine().lower()]
    binary = "OpenLife.exe" if system == "Windows" else "OpenLife"
    out = ROOT / "dist"
    out.mkdir(exist_ok=True)
    target = out / f"OpenLife-{system}-{arch}.zip"
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        subprocess.run(
            [
                sys.executable,
                "-m",
                "PyInstaller",
                "--onefile",
                "--noupx",
                "--name",
                "OpenLife",
                "--log-level",
                "WARN",
                str(ROOT / "scripts/desktop.py"),
            ],
            cwd=work,
            check=True,
        )
        files = (
            subprocess.check_output(
                ["git", "ls-tree", "-rz", "--name-only", "HEAD", "--", *RUNTIME], cwd=ROOT
            )
            .decode()
            .split("\0")
        )
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(work / "dist" / binary, f"OpenLife/{binary}")
            for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "DESKTOP.md"):
                archive.write(ROOT / name, f"OpenLife/{name}")
            license_file = Path(sysconfig.get_path("stdlib")) / "LICENSE.txt"
            if not license_file.exists():
                license_file = Path(sys.base_prefix) / "LICENSE.txt"
            archive.write(license_file, "OpenLife/PYTHON-LICENSE.txt")
            for name in filter(None, files):
                path = Path(name)
                if (
                    path.is_absolute()
                    or ".." in path.parts
                    or path.name.startswith(".env")
                    and name != ".env.example"
                ):
                    raise ValueError(f"Unexpected path: {name}")
                content = subprocess.check_output(["git", "show", f"HEAD:{name}"], cwd=ROOT)
                if name == ".env.example":
                    content = content.replace(b"http://localhost:8080", b"http://localhost:18081")
                archive.writestr(f"OpenLife/runtime/{name}", content)
        with zipfile.ZipFile(target) as archive:
            extracted = work / "smoke test"
            archive.extractall(extracted)
            program = extracted / "OpenLife" / binary
            program.chmod(0o755)
            subprocess.run([str(program), "check"], cwd=work, check=True, timeout=60)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix(".zip.sha256").write_bytes(f"{digest}  {target.name}\n".encode())
    print(target.name)


if __name__ == "__main__":
    build()
