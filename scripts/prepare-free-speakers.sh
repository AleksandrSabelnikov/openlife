#!/usr/bin/env bash
# Install only the two weights qualified with OpenLife Free V1, on operator request.
set -euo pipefail
dest=${1:?Usage: bash scripts/prepare-free-speakers.sh NEW_DIRECTORY}
[[ ! -e "$dest" && ! -L "$dest" ]] || { echo "Choose a new directory; existing models are not changed." >&2; exit 1; }
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$(dirname "$dest")"
tmp=$(mktemp -d "$(dirname "$dest")/speaker-assets.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
base=https://github.com/k2-fsa/sherpa-onnx/releases/download
pkg=sherpa-onnx-pyannote-segmentation-3-0
curl -fsSL --retry 2 -o "$tmp/pack" "$base/speaker-segmentation-models/$pkg.tar.bz2"
tar -xOf "$tmp/pack" "$pkg/model.onnx" >"$tmp/segmentation.onnx"
tar -xOf "$tmp/pack" "$pkg/LICENSE" >"$tmp/SEGMENTATION-LICENSE"
rm "$tmp/pack"
curl -fsSL --retry 2 -o "$tmp/embedding.onnx" "$base/speaker-recongition-models/wespeaker_en_voxceleb_resnet34.onnx"
checksum=(sha256sum -c -)
if [[ $(uname) == Darwin ]]; then checksum=(shasum -a 256 -c -); fi
(cd "$tmp" && "${checksum[@]}" <<'DIGESTS'
220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079  segmentation.onnx
6928c40c3b5c695352998c261cb6f2250c4e52a991e324c0f63c2e10fe7c31f8  embedding.onnx
DIGESTS
)
cp "$root/LICENSE" "$tmp/EMBEDDING-APACHE-2.0"
cp "$root/THIRD_PARTY_NOTICES.md" "$tmp/NOTICES.md"
chmod 755 "$tmp"
chmod 644 "$tmp"/*
if [[ $(uname) == Darwin ]]; then
    mv -n "$tmp" "$dest"
else
    mv -T -- "$tmp" "$dest"
fi
echo "Speaker models verified. Set OPENLIFE_SPEAKER_MODELS_DIR to $(realpath "$dest")."
