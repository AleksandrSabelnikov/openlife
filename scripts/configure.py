import os
import secrets
from pathlib import Path


def configure(destination: Path, template: Path):
    password = secrets.token_urlsafe(30)
    object_user, object_password = secrets.token_hex(12), secrets.token_urlsafe(36)
    values = {
        "POSTGRES_PASSWORD": password,
        "OPENLIFE_DATABASE_URL": f"postgresql+psycopg://openlife:{password}@db:5432/openlife",
        "OPENLIFE_REDIS_URL": "redis://redis:6379/0",
        "OPENLIFE_S3_ENDPOINT": "http://s3:9000",
        "OPENLIFE_S3_ACCESS_KEY": object_user,
        "OPENLIFE_S3_SECRET_KEY": object_password,
        "OPENLIFE_MODEL_VAULT_KEY": secrets.token_hex(32),
    }
    try:
        fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise SystemExit(".env already exists; existing configuration was not modified") from None
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        file.writelines(f"{key}={value}\n" for key, value in values.items())
        file.write("\n")
        file.write(template.read_text(encoding="utf-8"))
    print("Created .env (mode 0600)")


if __name__ == "__main__":
    configure(Path(".env"), Path(__file__).resolve().parents[1] / ".env.example")
