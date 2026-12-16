"""Install verified multilingual MiniLM files outside the source tree."""

import hashlib
import shutil
import sys
import urllib.request
from pathlib import Path
from tempfile import TemporaryDirectory

BASE = "https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2/resolve/e8f8c211226b894fcb81acc59f3b34ba3efd5f42/"
VOCAB_SHA256 = "2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8"
FILES = {
    "onnx/model_qint8_arm64.onnx": "783fea82d71a58179b830a4dbd2d58447e640609e98eedf9ffa12622d375a672",
    "tokenizer.json": VOCAB_SHA256,
}


def main():
    dest = Path(sys.argv[1] if len(sys.argv) > 1 else ".local/search")
    dest.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest) as tmp:
        for name, digest in FILES.items():
            path = Path(tmp) / Path(name).name
            with urllib.request.urlopen(BASE + name, timeout=120) as response, path.open("wb") as out:
                shutil.copyfileobj(response, out)
            with path.open("rb") as src:
                if hashlib.file_digest(src, "sha256").hexdigest() != digest:
                    raise ValueError(f"Checksum mismatch: {name}")
            path.replace(dest / path.name)
            print(f"Verified {name}")


if __name__ == "__main__":
    main()
