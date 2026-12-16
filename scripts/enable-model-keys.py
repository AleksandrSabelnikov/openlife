"""Add a random model vault key to an existing installation without printing secrets."""

import os
import re
import secrets
from pathlib import Path

path = Path(".env")
if not path.is_file() or path.is_symlink():
    raise SystemExit("Run in the installation directory containing .env")
with path.open("r+") as file:
    if re.search(r"(?m)^\s*(?:export\s+)?OPENLIFE_MODEL_VAULT_KEY\s*=", file.read()):
        raise SystemExit("Vault key already configured; no changes made")
    os.fchmod(file.fileno(), 0o600)
    file.seek(0, os.SEEK_END)
    file.write(f"\nOPENLIFE_MODEL_VAULT_KEY={secrets.token_hex(32)}\n")
print("Vault key added. Back up .env securely and recreate API and worker containers.")
