# Third-party materials

OpenLife's Apache-2.0 license does not relicense third-party software, media, fonts, datasets or model weights.

| Material | Origin and terms |
|---|---|
| Interface fonts | Inter and JetBrains Mono: SIL Open Font License 1.1, see `web/public/fonts/Inter-LICENSE` and `JetBrainsMono-LICENSE`. Manrope: `web/public/fonts/Manrope-LICENSE`. Mobile font subsets use the respective upstream font licenses. |
| Telephone video and poster | MART PRODUCTION, Pexels. Attribution, source URL, license URL and edits: `web/public/video/rotary-call-source.txt`. Not Apache-licensed footage. |
| Runtime and clients | Python distribution inventory is pinned in `uv.lock`; Web and Mobile npm packages and per-package license identifiers in their respective `package-lock.json`. Preserve upstream license texts when redistributing bundles and images. FFmpeg licensing depends on the distribution build, not the OpenLife license. |
| Synthetic QA | Original text in `tests/evaluation/corpus.json`, generated via eSpeak NG + FFmpeg. Additional public test clips have separate upstream sources in `scripts/fetch-test-audio.sh`; they are not shipped in the application. |
| Speaker runtime / optional models | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) and [WeSpeaker code](https://github.com/wenet-e2e/wespeaker/blob/master/LICENSE) are Apache-2.0. The ONNX **weights** have separate provenance and are supplied by the operator. They are not bundled. Do not infer redistribution rights for a weight or its training recordings from a runtime's license. |

WhisperX ([BSD-2-Clause code](https://github.com/m-bain/whisperX/blob/main/LICENSE)) adds alignment and integrates other speaker models; it is not a dependency here. The tested implementation uses segment-level timing and Sherpa; adopting WhisperX or a [pyannote pipeline](https://huggingface.co/pyannote/speaker-diarization-community-1) would require a paired accuracy/latency test and an independent license check of each downloaded artifact.

This is the reviewed asset inventory, not yet an attestation for every transitive binary in a public release image.

**Verified embedding provenance.** The non-LM [WeSpeaker VoxCeleb ResNet34 model card](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34/tree/ff1ac5bca8ef11e90662b879aa923979e0bd277b) declares `apache-2.0`. The upstream `voxceleb_resnet34.onnx` has SHA-256 `9fea6516d7ad6bf0a76c7689f5a49b65d330fad6dde96c91bb4435ffbfe056a1`. Comparison of the upstream file to the tested Sherpa artifact found the same serialized GraphProto (SHA-256 `ae4056790ba6eb3fa2207d828e63bacb071424b9a0c918d3ec8d093ceff84855`), same producer/version and opset. The Sherpa artifact adds eight top-level metadata entries (framework, language, URL, comment, sample rate, dimension and feature/sample normalization). Attribution: WeSpeaker contributors; packaging metadata by sherpa-onnx contributors. These are not the separate CC-BY-4.0 **LM** weights. The preparation script keeps the licenses and these notices next to the files.

Release staging: `.venv/bin/python scripts/free-v1-notices.py /new/staging/notices` collects deduplicated copyright/license texts from actual installed Python distributions and the two locked Node trees. Review entries without texts, native OS packages and separately downloaded weights before shipping. The tested segmentation archive carries an MIT license, copyright 2022 CNRS; SHA-256 of tested ONNX `220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079`. The tested WeSpeaker **non-LM** ONNX digest is `6928c40c3b5c695352998c261cb6f2250c4e52a991e324c0f63c2e10fe7c31f8`; do not apply a similarly named LM model's terms to it without tracing this conversion.
