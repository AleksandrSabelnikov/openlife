# Third-party materials

OpenLife's Apache-2.0 license does not relicense third-party software, media, fonts, datasets or model weights.

| Material | Origin and terms |
|---|---|
| Calendar import | [ical.js 2.2.1, original source](https://registry.npmjs.org/ical.js/-/ical.js-2.2.1.tgz), Philipp Kewisch and contributors, [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). The web client bundles the parser without source modifications. |
| Optional local search | [paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2/tree/e8f8c211226b894fcb81acc59f3b34ba3efd5f42), Apache-2.0 per upstream model card. The tokenizer and quantized ONNX weights are downloaded separately by the operator. [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT), [Tokenizers](https://github.com/huggingface/tokenizers) (Apache-2.0). |
| GitHub mark | [Octicons](https://github.com/primer/octicons), MIT, copyright 2026 GitHub Inc. License included in `web/src/features/entry/github.svg`. |
| Interface fonts | Inter, JetBrains Mono, Manrope, [Geist](https://github.com/vercel/geist-font) and [Oswald](https://github.com/googlefonts/OswaldFont) via Fontsource: SIL Open Font License 1.1. The license texts are in `web/public/fonts/`. |
| Telephone video and poster | MART PRODUCTION, Pexels. Attribution, source URL, license URL and edits: `web/public/video/rotary-call-source.txt`. Not Apache-licensed footage. |
| Runtime and web client | Python distributions are pinned in `uv.lock`; npm packages and their license identifiers are in `web/package-lock.json`. Preserve upstream license texts when redistributing bundles and images. FFmpeg licensing depends on the distribution build, not the OpenLife license. |
| Synthetic QA | Original text in `tests/evaluation/corpus.json`, generated via eSpeak NG + FFmpeg. Additional public test clips have separate upstream sources in `scripts/fetch-test-audio.sh`; they are not shipped in the application. |
| Speaker runtime / optional models | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) and [WeSpeaker code](https://github.com/wenet-e2e/wespeaker/blob/master/LICENSE) are Apache-2.0. The ONNX **weights** have separate provenance and are supplied by the operator. They are not bundled. Do not infer redistribution rights for a weight or its training recordings from a runtime's license. |

Desktop additionally offers an explicit download of the same two speaker models from sherpa-onnx. The [pyannote segmentation 3.0 archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2) is SHA-256 `24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488`. The extracted model is accompanied by its MIT license (CNRS, 2022). The WeSpeaker model is described below. Neither speaker weight ships in the installer.

This is the reviewed asset inventory, not yet an attestation for every transitive binary in a public release image.

**Verified embedding provenance.** The non-LM [WeSpeaker VoxCeleb ResNet34 model card](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34/tree/ff1ac5bca8ef11e90662b879aa923979e0bd277b) declares `apache-2.0`. The upstream `voxceleb_resnet34.onnx` has SHA-256 `9fea6516d7ad6bf0a76c7689f5a49b65d330fad6dde96c91bb4435ffbfe056a1`. Comparison of the upstream file to the tested Sherpa artifact found the same serialized GraphProto (SHA-256 `ae4056790ba6eb3fa2207d828e63bacb071424b9a0c918d3ec8d093ceff84855`), same producer/version and opset. The Sherpa artifact adds eight top-level metadata entries (framework, language, URL, comment, sample rate, dimension and feature/sample normalization). Attribution: WeSpeaker contributors; packaging metadata by sherpa-onnx contributors. These are not the separate CC-BY-4.0 **LM** weights. The preparation script keeps the licenses and these notices next to the files.

Release staging: `.venv/bin/python scripts/free-v1-notices.py /new/staging/notices` collects deduplicated copyright/license texts from installed Python and web dependencies. Review entries without texts, native OS packages and separately downloaded weights before shipping. The tested segmentation archive carries an MIT license, copyright 2022 CNRS; SHA-256 of tested ONNX `220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079`. The tested WeSpeaker **non-LM** ONNX digest is `6928c40c3b5c695352998c261cb6f2250c4e52a991e324c0f63c2e10fe7c31f8`; do not apply a similarly named LM model's terms to it without tracing this conversion.
## Offline preview

The offline preview bundles [Whisper Tiny](https://github.com/openai/whisper) in the [sherpa-onnx int8 conversion](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-tiny.tar.bz2), SHA-256 `c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1`. The runtime uses sherpa-onnx (Apache-2.0), PostgreSQL with pgvector via pgserver, and PyAV with FFmpeg libraries. See the accompanying notices directory for installed package licenses.

Whisper Base, Small and Medium are optional multilingual int8 conversions from the same [sherpa-onnx release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models). They are downloaded on request. The archive sizes and SHA-256 digests are pinned in `openlife/local_models.py`.

Whisper — MIT License

Copyright (c) 2022 OpenAI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
