"""Generate a decimal 264 MB WAV with actual repeated synthetic speech (no padding chunks)."""

import argparse
import subprocess
import wave
from pathlib import Path
from tempfile import TemporaryDirectory


def generate(source: Path, dest: Path):
    size = 264_000_000
    with TemporaryDirectory() as tmp:
        raw = Path(tmp) / "speech.raw"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(source), "-ar", "48000", "-ac", "2", "-f", "s16le", str(raw)],
            check=True,
        )
        cycle = raw.read_bytes()
    remaining = size - 44
    assert cycle and remaining % 4 == 0
    with wave.open(str(dest), "wb") as out:
        out.setparams((2, 2, 48000, 0, "NONE", "not compressed"))
        while remaining:
            block = cycle[:remaining]
            out.writeframesraw(block)
            remaining -= len(block)
    assert dest.stat().st_size == size
    print(f"{size} bytes, {(size - 44) / 192000:.3f} seconds, 48 kHz stereo signed PCM16")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dest", type=Path)
    parser.add_argument("--source", type=Path, default=Path(".local/phase002/corpus/ru_meeting.wav"))
    args = parser.parse_args()
    generate(args.source, args.dest)
