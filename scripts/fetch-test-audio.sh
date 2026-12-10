#!/usr/bin/env bash
set -euo pipefail
mkdir -p .local/fixtures
curl -fLsS --retry 2 --max-time 60 \
  https://raw.githubusercontent.com/openai/whisper/main/tests/jfk.flac \
  -o .local/fixtures/jfk.flac
sha256sum -c - <<< '63a4b1e4c1dc655ac70961ffbf518acd249df237e5a0152faae9a4a836949715  .local/fixtures/jfk.flac'
python3 - <<'PY'
import json
import subprocess
import wave
from pathlib import Path
from urllib.request import urlopen

url = ("https://datasets-server.huggingface.co/first-rows"
       "?dataset=hf-internal-testing%2Flibrispeech_asr_dummy&config=clean&split=validation")
with urlopen(url, timeout=45) as response:
    row = next(item["row"] for item in json.load(response)["rows"] if item["row"]["id"] == "1272-128104-0000")
with urlopen(row["audio"][0]["src"], timeout=45) as response:
    audio = response.read()
path = Path(".local/fixtures/librispeech.wav")
if audio.startswith(b"fLaC"):
    # Dataset Viewer now serves this same sample in a lossless FLAC container.
    pcm = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "flac", "-i", "pipe:0", "-f", "s16le", "pipe:1"],
        input=audio, capture_output=True, check=True, timeout=30,
    ).stdout
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
else:
    path.write_bytes(audio)
PY
sha256sum -c - <<< '799f78ed4beb4de7ceae3a809262d4ce242394342ccd1d58cef7d49dbc2def46  .local/fixtures/librispeech.wav'
