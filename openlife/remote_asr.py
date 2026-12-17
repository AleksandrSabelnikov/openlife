import io
import ipaddress
import json
import math
import sys
import wave
from array import array
from collections import Counter
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextvars import copy_context
from dataclasses import replace
from hashlib import sha256
from pathlib import Path

import httpx

MODEL = "large-v3-turbo"
GROQ_BASE = "https://api.groq.com/openai/v1"
GROQ_URL = GROQ_BASE + "/audio/transcriptions"
GROQ_MODEL = "whisper-large-v3-turbo"
TAILNET = ipaddress.ip_network("100.64.0.0/10")


def asr_url(value: str, private_ips=None) -> httpx.URL:
    if value == GROQ_URL:
        return httpx.URL(value)
    try:
        url = httpx.URL(value)
    except httpx.InvalidURL:
        raise ValueError("invalid remote ASR URL") from None
    ip = ipaddress.ip_address(url.host)
    if private_ips is None and ip not in TAILNET:
        from .config import settings

        private_ips = settings().private_provider_ips
    if (
        url.scheme not in {"http", "https"}
        or (ip not in TAILNET and ip not in (private_ips or ()))
        or not url.port
        or url.path != "/v1/transcriptions"
        or url.userinfo
        or url.query
        or url.fragment
    ):
        raise ValueError("remote ASR requires an allowed private IP, explicit port and /v1/transcriptions")
    return url


LOCAL_MODELS = {f"local:whisper-{size}": size for size in ("tiny", "base", "small", "medium")}


def asr_model(value: str) -> str:
    from .config import model_settings

    if value in LOCAL_MODELS:
        return f"Whisper {LOCAL_MODELS[value].title()}"
    return model_settings().speech_model if value == GROQ_URL else MODEL


def consent_scope(value: str) -> str:
    if value in LOCAL_MODELS:
        return sha256(f"local-asr-1|whisper-{LOCAL_MODELS[value]}".encode()).hexdigest()
    return sha256(f"remote-asr-1|{asr_url(value)}|{asr_model(value)}".encode()).hexdigest()


def speech_provider(source, *, read_timeout=600):
    if source in LOCAL_MODELS:
        from .local_speech import LocalWhisper

        return LocalWhisper()
    return TailnetWhisper(source, read_timeout=read_timeout)


def groq_request(route):
    from .config import model_settings as settings
    from .llm import endpoint

    cfg = settings()
    key = cfg.groq_asr_key or (cfg.llm_key if (cfg.llm_url or "").rstrip("/") == GROQ_BASE else None)
    if not key:
        raise ValueError("Groq ASR key unavailable")
    url, headers, extensions = endpoint(GROQ_BASE, route)
    headers["Authorization"] = f"Bearer {key.get_secret_value()}"
    return {"url": url, "headers": headers, "extensions": extensions}


def json_response(response):
    response.raise_for_status()
    body = bytearray()
    for chunk in response.iter_bytes():
        body.extend(chunk)
        if len(body) > 8 * 1024 * 1024:
            raise ValueError("remote ASR response too large")
    return json.loads(body)


def chunk_ranges(wav, seconds, *, start=0, stop=None):
    """Partition PCM by exact frames, choosing a low-energy 100 ms window near each cut."""
    rate, total = wav.getframerate(), wav.getnframes() if stop is None else stop
    while start < total:
        end = total
        if total - start > (seconds + 5) * rate:
            target = start + seconds * rate
            left = target - 3 * rate
            wav.setpos(left)
            pcm = array("h", wav.readframes(6 * rate))
            if sys.byteorder != "little":
                pcm.byteswap()
            step = rate // 10
            offset = min(
                range(0, len(pcm) - step + 1, step),
                key=lambda i: (sum(abs(x) for x in pcm[i : i + step]), abs(left + i + step // 2 - target)),
            )
            end = left + offset + step // 2
        yield start, end
        start = end


def wav_part(path, start, end):
    buffer = io.BytesIO()
    with wave.open(str(path)) as src, wave.open(buffer, "wb") as dst:
        dst.setparams(src.getparams())
        src.setpos(start)
        dst.writeframes(src.readframes(end - start))
    buffer.seek(0)
    return buffer


class TailnetWhisper:
    language_hint: str | None = None
    name = f"tailnet-whisper:{MODEL}"

    def __init__(self, url: str, *, read_timeout: float = 600):
        self.url = asr_url(url)
        self.groq = url == GROQ_URL
        if self.groq:
            self.name = f"groq:{asr_model(url)}"
        self.read_timeout = read_timeout

    def transcribe(self, path: Path):
        from .config import settings

        cfg = settings()
        with (
            wave.open(str(path)) as wav,
            httpx.Client(
                timeout=httpx.Timeout(self.read_timeout, connect=5, pool=5),
                **({"transport": httpx.HTTPTransport(retries=2, trust_env=False)} if self.groq else {}),
                trust_env=False,
                follow_redirects=False,
            ) as client,
        ):
            rate, total = wav.getframerate(), wav.getnframes()
            if not self.groq:
                with client.stream("GET", self.url.copy_with(path="/v1/models")) as response:
                    ids = {row["id"] for row in json_response(response)["data"]}
                if ids != {MODEL}:
                    raise ValueError("unexpected remote ASR model")
            seconds = max(10, cfg.remote_asr_chunk_seconds) if cfg.remote_asr_chunk_seconds else 0
            if self.groq:
                seconds = seconds or 600
            if (
                not seconds
                or total <= (seconds + 5) * rate
                or (wav.getnchannels(), wav.getsampwidth(), rate) != (1, 2, 16000)
            ):
                with path.open("rb") as audio:
                    return self._request(client, audio, total / rate, cfg.remote_asr_beam_size)

            def part(start, end):
                with wav_part(path, start, end) as audio:
                    return self._request(client, audio, (end - start) / rate, cfg.remote_asr_beam_size)

            languages = Counter()
            segments = []
            ranges = iter(chunk_ranges(wav, seconds))
            pending = {}
            with ThreadPoolExecutor(max_workers=cfg.remote_asr_parallel_chunks) as pool:
                while True:
                    while len(pending) < cfg.remote_asr_parallel_chunks:
                        bounds = next(ranges, None)
                        if bounds is None:
                            break
                        if self.checkpoint:
                            self.checkpoint()
                        pending[pool.submit(copy_context().run, part, *bounds)] = bounds[0] / rate
                    if not pending:
                        break
                    done, _ = wait(pending, return_when=FIRST_COMPLETED)
                    for future in done:
                        offset = pending.pop(future)
                        language, local = future.result()
                        languages[language] += sum(s.end - s.start for s in local)
                        segments.extend(replace(s, start=s.start + offset, end=s.end + offset) for s in local)
            return max(languages, key=lambda k: (languages[k], k)), sorted(
                segments, key=lambda s: (s.start, s.end)
            )

    checkpoint = None

    def _request(self, client, audio, duration, beam_size):
        from .models_gateway import Segment

        fields = {"vad_filter": "true", "beam_size": str(beam_size)}
        target = {"url": self.url}
        if self.groq:
            target = groq_request("audio/transcriptions")
            fields = {"model": asr_model(GROQ_URL), "response_format": "verbose_json", "temperature": "0"}
        if self.language_hint:
            fields["language"] = self.language_hint
        with client.stream(
            "POST", **target, files={"file": ("audio.wav", audio, "audio/wav")}, data=fields
        ) as response:
            data = json_response(response)
        language = data["language"]
        if self.groq and isinstance(language, str):
            language = {"russian": "ru", "english": "en"}.get(language.lower(), language)
        if (
            not isinstance(language, str)
            or not language.isascii()
            or not language.isalpha()
            or len(language) > 24
        ):
            raise ValueError("invalid remote ASR language")
        if not isinstance(data["segments"], list):
            raise ValueError("invalid remote ASR segments")
        segments = []
        for row in data["segments"]:
            start, end, text = float(row["start"]), float(row["end"]), row["text"]
            if (
                not math.isfinite(start)
                or not math.isfinite(end)
                or not isinstance(text, str)
                or "\x00" in text
                or len(text) > 10000
            ):
                raise ValueError("invalid remote ASR segment")
            # Whisper hallucinates on low-signal audio (silence, tones,
            # ambience): short phrases whose end time far exceeds the real
            # duration. Such segments are dropped or clamped, never fatal —
            # a no-speech recording must still finish, not fail the pipeline.
            start, end = max(0.0, start), min(duration, end)
            if end <= start:
                continue
            if text.strip():
                segments.append(Segment(start, end, text.strip()))
        return language, sorted(segments, key=lambda item: (item.start, item.end))
