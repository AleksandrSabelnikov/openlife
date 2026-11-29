import ipaddress
import json
import math
import wave
from hashlib import sha256
from pathlib import Path

import httpx

MODEL = "large-v3-turbo"
TAILNET = ipaddress.ip_network("100.64.0.0/10")


def asr_url(value: str) -> httpx.URL:
    try:
        url = httpx.URL(value)
    except httpx.InvalidURL:
        raise ValueError("invalid remote ASR URL") from None
    if (
        url.scheme not in {"http", "https"}
        or ipaddress.ip_address(url.host) not in TAILNET
        or not url.port
        or url.path != "/v1/transcriptions"
        or url.userinfo
        or url.query
        or url.fragment
    ):
        raise ValueError("remote ASR requires an explicit Tailnet IP, port and /v1/transcriptions")
    return url


def consent_scope(value: str) -> str:
    return sha256(f"remote-asr-1|{asr_url(value)}|{MODEL}".encode()).hexdigest()


def json_response(response):
    response.raise_for_status()
    body = bytearray()
    for chunk in response.iter_bytes():
        body.extend(chunk)
        if len(body) > 8 * 1024 * 1024:
            raise ValueError("remote ASR response too large")
    return json.loads(body)


class TailnetWhisper:
    name = f"tailnet-whisper:{MODEL}"

    def __init__(self, url: str):
        self.url = asr_url(url)

    def transcribe(self, path: Path):
        from .config import settings
        from .models_gateway import Segment

        with wave.open(str(path), "rb") as wav:
            duration = wav.getnframes() / wav.getframerate()
        with httpx.Client(
            timeout=httpx.Timeout(600, connect=5, pool=5), trust_env=False, follow_redirects=False
        ) as client:
            with client.stream("GET", self.url.copy_with(path="/v1/models")) as response:
                ids = {row["id"] for row in json_response(response)["data"]}
            if ids != {MODEL}:
                raise ValueError("unexpected remote ASR model")
            with (
                path.open("rb") as audio,
                client.stream(
                    "POST",
                    self.url,
                    files={"file": ("audio.wav", audio, "audio/wav")},
                    data={"vad_filter": "true", "beam_size": str(settings().remote_asr_beam_size)},
                ) as response,
            ):
                data = json_response(response)
        language = data["language"]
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
                or end > duration + 0.15
                or not 0 <= start < end
                or not isinstance(text, str)
                or "\x00" in text
                or len(text) > 10000
            ):
                raise ValueError("invalid remote ASR segment")
            if text.strip() and start < duration:
                segments.append(Segment(start, min(duration, end), text.strip()))
        return language, sorted(segments, key=lambda item: (item.start, item.end))
