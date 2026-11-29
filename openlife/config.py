from functools import lru_cache
from typing import Literal

import httpx
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="OPENLIFE_", env_file=".env", extra="ignore", hide_input_in_errors=True
    )

    database_url: SecretStr
    redis_url: SecretStr
    s3_endpoint: str
    s3_access_key: SecretStr
    s3_secret_key: SecretStr
    s3_bucket: str = "openlife"
    max_upload_bytes: int = Field(320 * 1024 * 1024, ge=1024, le=320 * 1024 * 1024)
    max_audio_seconds: int = Field(3900, ge=1, le=7200)
    default_retention_days: int = Field(30, ge=1, le=3650)
    session_hours: int = Field(24, ge=1, le=168)
    allow_registration: bool = True
    whisper_model: str = "tiny"
    remote_asr_url: str | None = None
    remote_asr_beam_size: int = Field(1, ge=1, le=5)
    model_cache: str = ".local/models"
    embedding_provider: Literal["local", "compatible"] = "local"
    embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    # Expected output dimension of the active provider. Used only to validate
    # provider vectors (openlife.models_gateway.vectors); the column is
    # dimensionless (migration 0008) and filters rows by embedding_model.
    # Must match what the configured model actually returns.
    embedding_dim: int = Field(384, ge=32, le=4096)
    compatible_url: str | None = None
    compatible_key: SecretStr | None = None
    llm_model: str | None = None
    # Optional dedicated /v1 base for the LLM (defaults to compatible_url).
    llm_url: str | None = None
    reranking_model: str | None = None
    # Optional separate /v1 base for the reranker (defaults to compatible_url).
    rerank_url: str | None = None
    compatible_key_file: str | None = None
    llm_mode: Literal["off", "local", "external"] = "off"
    local_llm_url: str = "http://127.0.0.1:18082/v1"
    llm_timeout_seconds: float = Field(45, gt=0, le=180)
    llm_retries: int = Field(1, ge=0, le=2)
    diarization_segmentation: str | None = None
    diarization_embedding: str | None = None
    conversation_v2: bool = True
    # Optional e-mail channel (cloud mode). Without it the self-hosted mechanisms
    # apply: first user is the operator, reset links are returned by the API.
    smtp_host: str | None = None
    smtp_port: int = Field(587, ge=1, le=65535)
    smtp_user: str | None = None
    smtp_password: SecretStr | None = None
    email_from: str | None = None
    public_url: str = "http://localhost:8080"
    webhook_timeout_seconds: float = Field(6, gt=0, le=30)

    @model_validator(mode="after")
    def check_provider(self):
        if self.remote_asr_url:
            from .remote_asr import asr_url

            asr_url(self.remote_asr_url)
        if self.embedding_provider == "compatible" and not self.compatible_url:
            raise ValueError("compatible embedding provider requires OPENLIFE_COMPATIBLE_URL")
        if self.llm_mode != "off" and not self.llm_model:
            raise ValueError("LLM requires a model")
        if self.llm_mode == "external" and not (self.llm_url or self.compatible_url):
            raise ValueError("external LLM requires OPENLIFE_LLM_URL or OPENLIFE_COMPATIBLE_URL")
        if self.llm_url:
            url = httpx.URL(self.llm_url)
            if url.scheme not in {"http", "https"} or url.path.rstrip("/") != "/v1":
                raise ValueError("llm URL requires http(s) and /v1")
        if self.reranking_model and not self.compatible_url:
            raise ValueError("reranking requires OPENLIFE_COMPATIBLE_URL")
        if self.rerank_url:
            url = httpx.URL(self.rerank_url)
            if url.scheme not in {"http", "https"} or url.path.rstrip("/") != "/v1":
                raise ValueError("rerank URL requires http(s) and /v1")
        if bool(self.diarization_segmentation) != bool(self.diarization_embedding):
            raise ValueError("both diarization model paths must be configured")
        if self.compatible_key and self.compatible_key_file:
            raise ValueError("configure either environment or file for the compatible key")
        return self


@lru_cache
def settings() -> Settings:
    return Settings()
