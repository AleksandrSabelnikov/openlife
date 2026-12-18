from contextvars import ContextVar
from functools import lru_cache
from ipaddress import IPv4Address, ip_network
from pathlib import Path
from typing import Literal

import httpx
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DESKTOP_OLLAMA = "http://127.0.0.1:11434/v1"
BUILTIN_AI = "local://qwen3-4b-instruct-2507"


def valid_provider_base(url: httpx.URL) -> bool:
    if not url.host or url.userinfo or url.query or url.fragment:
        return False
    if url.path.rstrip("/") == "/v1":
        return url.scheme in {"http", "https"}
    return str(url).rstrip("/") in {
        "https://api.groq.com/openai/v1",
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "https://openrouter.ai/api/v1",
    }


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="OPENLIFE_", env_file=".env", extra="ignore", hide_input_in_errors=True
    )

    database_url: SecretStr
    desktop_dir: Path | None = None
    whisper_dir: Path | None = None
    whisper_variant: Literal["tiny", "base", "small", "medium"] = "tiny"

    @property
    def speech_source(self):
        if self.whisper_dir and not self.remote_asr_url:
            return f"local:whisper-{self.whisper_variant}"
        return self.remote_asr_url

    deployment_mode: Literal["community", "cloud"] = "community"
    # Explicit operator-selected LAN hosts, never supplied by a request.
    private_provider_ips: list[IPv4Address] = Field(default_factory=list, max_length=16)
    free_transcription_seconds_monthly: int = Field(10800, ge=0)
    free_max_recording_seconds: int = Field(7200, ge=1, le=7200)
    free_protocol_generations_monthly: int = Field(10, ge=0)
    free_ai_requests_monthly: int = Field(20, ge=0)
    free_storage_bytes: int = Field(1073741824, ge=0)
    cloud_max_pending_jobs: int = Field(16, ge=1)
    cloud_audio_budget_seconds_monthly: int | None = Field(None, ge=0)
    cloud_parallel_jobs: int = Field(2, ge=1, le=32)
    cloud_otp_hourly: int = Field(60, ge=1)
    redis_url: SecretStr
    s3_endpoint: str
    s3_access_key: SecretStr
    s3_secret_key: SecretStr
    s3_bucket: str = "openlife"
    max_upload_bytes: int = Field(1024**3, ge=1024, le=1024**3)
    max_audio_seconds: int = Field(3900, ge=1, le=7200)
    default_retention_days: int = Field(30, ge=1, le=3650)
    session_hours: int = Field(24, ge=1, le=168)
    allow_registration: bool = True
    test_auth: bool = False  # Disposable test stacks only; never enable on a public server.
    remote_asr_url: str | None = None
    groq_asr_key: SecretStr | None = None
    model_vault_key: SecretStr | None = None
    ollama_url: str | None = None
    builtin_ai_dir: Path | None = None

    @property
    def local_ai(self) -> bool:
        return bool(
            self.desktop_dir and self.llm_without_key and self.llm_url in (DESKTOP_OLLAMA, BUILTIN_AI)
        )

    analysis_model: str | None = None
    speech_model: Literal["whisper-large-v3-turbo", "whisper-large-v3"] = "whisper-large-v3-turbo"
    llm_without_key: bool = False
    remote_asr_chunk_seconds: int = Field(90, ge=0, le=600)
    remote_asr_parallel_chunks: int = Field(2, ge=1, le=2)
    remote_asr_beam_size: int = Field(1, ge=1, le=5)
    embedding_provider: Literal["compatible", "local"] = "compatible"
    search_dir: str = "/models/search"
    embedding_model: str = ""
    # Expected output dimension of the active provider. Used only to validate
    # provider vectors (openlife.models_gateway.vectors); the column is
    # dimensionless (migration 0008) and filters rows by embedding_model.
    # Must match what the configured model actually returns.
    embedding_dim: int = Field(384, ge=32, le=4096)
    compatible_url: str | None = None
    compatible_key: SecretStr | None = None
    llm_key: SecretStr | None = None
    llm_model: str | None = None
    chat_models: list[str] = Field(default_factory=list, max_length=12)

    @property
    def available_chat_models(self) -> list[str]:
        if self.llm_mode == "off" or not self.llm_model:
            return []
        return list(dict.fromkeys([self.llm_model, *self.chat_models]))

    # Optional dedicated /v1 base for the LLM (defaults to compatible_url).
    llm_url: str | None = None
    reranking_model: str | None = None
    # Optional separate /v1 base for the reranker (defaults to compatible_url).
    rerank_url: str | None = None
    compatible_key_file: str | None = None
    llm_mode: Literal["off", "external"] = "off"
    llm_timeout_seconds: float = Field(45, gt=0, le=180)
    llm_max_output_tokens: int = Field(1024, ge=128, le=2048)
    llm_protocol_max_output_tokens: int = Field(4096, ge=1024, le=8192)
    llm_retries: int = Field(1, ge=0, le=2)
    diarization_segmentation: str | None = None
    diarization_embedding: str | None = None
    conversation_v2: bool = True
    # Without mail, public signup/recovery fail closed; existing users can still log in.
    smtp_host: str | None = None
    smtp_port: int = Field(587, ge=1, le=65535)
    # Implicit TLS (port 465) instead of STARTTLS.
    smtp_ssl: bool = False
    smtp_user: str | None = None
    smtp_password: SecretStr | None = None
    email_from: str | None = None
    public_url: str = "http://localhost:8080"
    public_contact: str | None = Field(
        default=None, max_length=254, pattern=r"^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$"
    )
    webhook_timeout_seconds: float = Field(6, gt=0, le=30)

    @model_validator(mode="after")
    def check_provider(self):
        if (self.desktop_dir or self.whisper_dir) and self.deployment_mode != "community":
            raise ValueError("Desktop storage and local transcription require Community")
        if self.deployment_mode == "cloud" and "max_audio_seconds" not in self.model_fields_set:
            self.max_audio_seconds = self.free_max_recording_seconds
        if self.test_auth and self.deployment_mode == "cloud":
            raise ValueError("Cloud requires email verification via SMTP")
        if any(
            not any(ip in ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
            for ip in self.private_provider_ips
        ):
            raise ValueError("only individual RFC1918 provider IPs may be configured")
        if self.test_auth and httpx.URL(self.public_url).host not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("OPENLIFE_TEST_AUTH is only for local disposable installations")
        if self.remote_asr_url:
            from .remote_asr import GROQ_URL, asr_url

            asr_url(self.remote_asr_url, self.private_provider_ips)
            if self.remote_asr_url == GROQ_URL and not self.groq_asr_key:
                if (self.llm_url or "").rstrip("/") != "https://api.groq.com/openai/v1" or not self.llm_key:
                    raise ValueError("Groq ASR requires a Groq key")
        if self.embedding_provider == "local":
            if self.embedding_model != "multilingual-minilm" or self.embedding_dim != 384:
                raise ValueError("local search requires multilingual-minilm, dimension 384")
        elif self.embedding_model and not self.compatible_url:
            raise ValueError("compatible embedding provider requires OPENLIFE_COMPATIBLE_URL")
        if self.llm_mode != "off" and not self.llm_model:
            raise ValueError("LLM requires a model")
        if any(not m.strip() or m != m.strip() or len(m) > 256 for m in self.chat_models):
            raise ValueError("Invalid chat model ID")
        if self.llm_mode == "external" and not (self.llm_url or self.compatible_url):
            raise ValueError("external LLM requires OPENLIFE_LLM_URL or OPENLIFE_COMPATIBLE_URL")
        if self.llm_url:
            url = httpx.URL(self.llm_url)
            if not valid_provider_base(url):
                raise ValueError("llm URL requires http(s) and /v1 or the Groq API base URL")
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
    import os

    if os.environ.get("OPENLIFE_DESKTOP_DIR"):
        return Settings(_env_file=None)
    return Settings()


# Never put an account credential in the process-wide settings cache.
model_context: ContextVar[Settings | None] = ContextVar("model_context", default=None)


def model_settings() -> Settings:
    return model_context.get() or settings()
