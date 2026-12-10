import os


def _ensure_unit_env():
    """Unit tests must not depend on a local .env.

    The app is importable without a deployment (no module-level settings()
    calls), but request validation still resolves the DB dependency: without
    environment values, settings() raises and every endpoint answer would be
    a 500 instead of the validated 422. Dummy values make the unit suite
    environment-independent; integration/real_ai runs set the real values
    through scripts/test-env.sh, and setdefault keeps them.
    """
    os.environ.setdefault(
        "OPENLIFE_DATABASE_URL", "postgresql+psycopg://openlife:unit@127.0.0.1:5432/openlife"
    )
    os.environ.setdefault("OPENLIFE_REDIS_URL", "redis://127.0.0.1:6379/0")
    os.environ.setdefault("OPENLIFE_S3_ENDPOINT", "http://127.0.0.1:9000")
    os.environ.setdefault("OPENLIFE_S3_ACCESS_KEY", "unit")
    os.environ.setdefault("OPENLIFE_S3_SECRET_KEY", "unit")
    os.environ.setdefault("OPENLIFE_COMPATIBLE_URL", "http://127.0.0.1:9/v1")


_ensure_unit_env()
