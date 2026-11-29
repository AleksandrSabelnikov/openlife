#!/usr/bin/env bash
set -euo pipefail
weights=.local/phase002/weights
mkdir -p "$weights/sherpa-onnx-pyannote-segmentation-3-0"
fetch() {
  local url=$1 path=$2 expected=$3
  if [[ -f "$path" ]] && sha256sum --status -c - <<< "$expected  $path"; then return; fi
  curl -fLsS --retry 2 --max-time 600 "$url" -o "$path.part"
  sha256sum --status -c - <<< "$expected  $path.part"
  mv -- "$path.part" "$path"
}
seg=sherpa-onnx-pyannote-segmentation-3-0/model.onnx
seg_hash=220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079
if [[ ! -f "$weights/$seg" ]] || ! sha256sum --status -c - <<< "$seg_hash  $weights/$seg"; then
  curl -fLsS --retry 2 --max-time 120 \
    https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2 \
    -o "$weights/seg-download.tar.bz2"
  tar -xOf "$weights/seg-download.tar.bz2" "$seg" > "$weights/$seg.part"
  sha256sum --status -c - <<< "$seg_hash  $weights/$seg.part"
  mv -- "$weights/$seg.part" "$weights/$seg"
fi
fetch \
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/nemo_en_titanet_small.onnx' \
  "$weights/nemo_en_titanet_small.onnx" \
  ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e
fetch \
  'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf?download=true' \
  "$weights/qwen2.5-1.5b-instruct-q4_k_m.gguf" \
  6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e
echo "Verified Phase 002 local weights"
