import json
import math
import os
import subprocess
import sys
import wave
from pathlib import Path

FORMATS = "wav,mp3,flac,ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,aac"


class InvalidAudio(Exception):
    pass


class AudioTooLong(InvalidAudio):
    pass


def normalize(source: Path, output: Path, max_seconds: int) -> tuple[int, str]:
    """Normalize to mono 16 kHz PCM. Returns (duration_seconds, detected format name)."""
    # Protocol and demuxer allowlists exclude playlists and remote inputs.
    restriction = ["-protocol_whitelist", "file", "-format_whitelist", FORMATS]
    env = {"PATH": os.defpath, "LANG": "C"}
    if sys.platform == "darwin":
        # Homebrew on Apple Silicon and Intel; keep the worker's environment isolated.
        env["PATH"] += ":/opt/homebrew/bin:/usr/local/bin"
    try:
        probe = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                *restriction,
                "-show_entries",
                "stream=codec_type:format=duration,format_name",
                "-of",
                "json",
                str(source),
            ],
            capture_output=True,
            check=True,
            timeout=15,
            env=env,
        )
        metadata = json.loads(probe.stdout)
        audio = [item for item in metadata.get("streams", []) if item["codec_type"] == "audio"]
        if not audio:
            raise InvalidAudio
        duration = float(metadata.get("format", {}).get("duration", "nan"))
        if math.isfinite(duration) and duration > max_seconds + 0.05:
            raise AudioTooLong
        format_name = str(metadata.get("format", {}).get("format_name", "")).split(",")[0].lower()
        mov_flags = (
            ["-enable_drefs", "0", "-use_absolute_path", "0"]
            if "mov" in metadata.get("format", {}).get("format_name", "").split(",")
            else []
        )
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-xerror",
                "-threads",
                "1",
                *restriction,
                *mov_flags,
                "-i",
                str(source),
                "-map",
                "0:a:0",
                "-vn",
                "-sn",
                "-dn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-t",
                str(max_seconds + 1),
                "-c:a",
                "pcm_s16le",
                "-f",
                "wav",
                str(output),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=90,
            env=env,
        )
        with wave.open(str(output)) as wav:
            if wav.getnframes() > max_seconds * 16000:
                raise AudioTooLong
            if wav.getnframes() <= 0:
                raise InvalidAudio
            measured = int(wav.getnframes() // 16000)
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError, ValueError, wave.Error, EOFError):
        raise InvalidAudio from None
    return measured, format_name


def peaks(wav_path: Path, buckets: int = 512) -> list[float]:
    """Fixed-size waveform for the player: max absolute amplitude per bucket."""
    import sys
    from array import array

    with wave.open(str(wav_path)) as audio:
        frames = audio.getnframes()
        if frames <= 0:
            return [0.0] * buckets
        result = []
        for i in range(buckets):
            left = (i + 1) * frames // buckets - i * frames // buckets
            peak = 0
            while left:
                n = min(left, 32768)
                chunk = array("h", audio.readframes(n))
                if not chunk:
                    break
                if sys.byteorder != "little":
                    chunk.byteswap()
                peak = max(peak, -min(chunk), max(chunk))
                left -= len(chunk)
            result.append(round(peak / 32768, 4))
        return result
