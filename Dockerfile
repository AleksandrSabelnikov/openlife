# Use the native Linux wheel on amd64 and arm64, including Apple Silicon Docker.
FROM python:3.12-slim-bookworm AS uv
RUN printf '%s\n' 'uv==0.11.5 --hash=sha256:8fb1b7cedbe6e6f60e08cdd7aa64dcbd29ae4712089fbaab15dc2a8e8f243c4f --hash=sha256:8d0e40e5216714c8f5a502b27282c5f0bbf7994ae4d09fb09a728a2fe8f74799 --hash=sha256:eeadc114cc6c076f93526e89f70323865568f2b46c3209d731e7e6496ad5bc31' > /tmp/uv.txt \
    && pip install --no-cache-dir --require-hashes --only-binary=:all: -r /tmp/uv.txt
FROM python:3.12-slim-bookworm AS backend
COPY --from=uv /usr/local/bin/uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 10001 openlife
WORKDIR /app
COPY pyproject.toml uv.lock ./
ARG WITH_DIARIZATION=false
ARG WITH_SEARCH=false
RUN set --; \
    if [ "$WITH_DIARIZATION" = true ]; then set -- "$@" --extra intelligence; fi; \
    if [ "$WITH_SEARCH" = true ]; then set -- "$@" --extra search; fi; \
    uv sync --locked --no-dev "$@"
COPY openlife ./openlife
COPY alembic.ini ./
COPY migrations ./migrations
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    HF_HUB_DISABLE_XET=1 HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_PROGRESS_BARS=1
RUN chmod -R a+rX openlife migrations alembic.ini pyproject.toml && mkdir -p /models && chown openlife:openlife /models
USER openlife
