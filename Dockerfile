# uv is fetched from the pinned GitHub release because ghcr.io intermittently
# denies anonymous token pulls (2026-11-29); same pinned version as the old image.
FROM python:3.12-slim-bookworm AS uv
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSL --retry 3 \
        https://github.com/astral-sh/uv/releases/download/0.11.5/uv-x86_64-unknown-linux-gnu.tar.gz -o /tmp/uv.tar.gz \
    && tar -xzf /tmp/uv.tar.gz -C /tmp uv-x86_64-unknown-linux-gnu/uv \
    && mv /tmp/uv-x86_64-unknown-linux-gnu/uv /uv && chmod +x /uv \
    && rm -f /tmp/uv.tar.gz && rm -rf /var/lib/apt/lists/*
FROM python:3.12-slim-bookworm AS backend
COPY --from=uv /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 10001 openlife
WORKDIR /app
COPY pyproject.toml uv.lock ./
ARG WITH_DIARIZATION=false
RUN if [ "$WITH_DIARIZATION" = true ]; then uv sync --locked --no-dev --extra intelligence; \
    else uv sync --locked --no-dev; fi
COPY openlife ./openlife
COPY alembic.ini ./
COPY migrations ./migrations
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    HF_HUB_DISABLE_XET=1 HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_PROGRESS_BARS=1
RUN chmod -R a+rX openlife migrations alembic.ini pyproject.toml && mkdir -p /models && chown openlife:openlife /models
USER openlife
