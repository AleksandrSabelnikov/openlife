import math
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Protocol

import httpx

from .config import settings
from .llm import authorization, endpoint


@dataclass(frozen=True)
class Segment:
    start: float
    end: float
    text: str
    speaker: str | None = None


class ASRProvider(Protocol):
    name: str

    def transcribe(self, path: Path) -> tuple[str, list[Segment]]: ...


class VADProvider(Protocol):
    def speech_intervals(self, path: Path) -> list[tuple[float, float]]: ...


class DiarizationProvider(Protocol):
    def speakers(self, path: Path) -> list[tuple[float, float, str]]: ...


class EmbeddingProvider(Protocol):
    name: str

    def embed(self, texts: list[str]) -> list[list[float]]: ...


class LLMProvider(Protocol):
    def complete(self, system: str, untrusted_text: str) -> str: ...


class RerankingProvider(Protocol):
    def rerank(self, query: str, documents: list[str]) -> list[int]: ...


class Compatible:
    """Operator-configured endpoint; never discovered from user input or transcript."""

    def __init__(self):
        cfg = settings()
        if not cfg.compatible_url:
            raise ValueError("missing compatible URL")
        self.cfg = cfg
        self.url = cfg.compatible_url.rstrip("/")
        self.name = f"compatible:{cfg.embedding_model}"

    def _post(self, route: str, body: dict, base: str | None = None) -> dict:
        url, headers, extensions = endpoint(base or self.url, route)
        headers.update(authorization())
        with httpx.Client(timeout=45, trust_env=False, follow_redirects=False) as client:
            response = client.post(url, json=body, headers=headers, extensions=extensions)
        response.raise_for_status()
        return response.json()

    def embed(self, texts: list[str]) -> list[list[float]]:
        data = self._post("embeddings", {"model": self.cfg.embedding_model, "input": texts})["data"]
        ordered = sorted(data, key=lambda row: row["index"])
        if [row["index"] for row in ordered] != list(range(len(texts))):
            raise ValueError("invalid embedding indices")
        return [row["embedding"] for row in ordered]

    def complete(self, system: str, untrusted_text: str) -> str:
        return self._post(
            "chat/completions",
            {
                "model": self.cfg.llm_model,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": untrusted_text},
                ],
            },
            base=self.cfg.llm_url,
        )["choices"][0]["message"]["content"]

    def rerank(self, query: str, documents: list[str]) -> list[int]:
        return [
            row["index"]
            for row in self._post(
                "rerank",
                {
                    "model": self.cfg.reranking_model,
                    "query": query,
                    "documents": documents,
                },
                base=self.cfg.rerank_url,
            )["results"]
        ]


def vectors(provider: EmbeddingProvider, texts: list[str]) -> list[list[float]]:
    dim = settings().embedding_dim
    result = provider.embed(texts)
    if len(result) != len(texts) or any(
        len(v) != dim or not all(math.isfinite(x) for x in v) or not any(v) for v in result
    ):
        raise ValueError(f"expected finite, nonzero {dim}-dimensional embeddings")
    return result


@lru_cache
def embedding_provider() -> EmbeddingProvider:
    return Compatible()


@lru_cache
def reranking_provider() -> RerankingProvider | None:
    cfg = settings()
    if not cfg.reranking_model:
        return None
    return Compatible()


def asr_provider() -> ASRProvider:
    """No fallback when the remote endpoint or its consent is unavailable."""
    raise RuntimeError("remote transcription unavailable")
