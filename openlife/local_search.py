"""CPU-only sentence embeddings. Inference never downloads models or sends text."""

from pathlib import Path
from threading import Lock


class LocalSearch:
    name = "local:multilingual-minilm:e8f8c211:qint8"

    def __init__(self, directory: str):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        ort.disable_telemetry_events()
        root = Path(directory)
        self.encoder = Tokenizer.from_file(str(root / "tokenizer.json"))
        self.encoder.enable_truncation(max_length=128)
        self.encoder.enable_padding(pad_id=1, pad_token="<pad>")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.model = ort.InferenceSession(
            str(root / "model_qint8_arm64.onnx"), options, providers=["CPUExecutionProvider"]
        )
        self.inputs = {item.name for item in self.model.get_inputs()}
        self.lock = Lock()

    def embed(self, texts: list[str]) -> list[list[float]]:
        import numpy as np

        result = []
        with self.lock:
            for start in range(0, len(texts), 8):
                rows = self.encoder.encode_batch(texts[start : start + 8])
                ids = np.asarray([r.ids for r in rows], dtype=np.int64)
                mask = np.asarray([r.attention_mask for r in rows], dtype=np.int64)
                inputs = {"input_ids": ids, "attention_mask": mask}
                if "token_type_ids" in self.inputs:
                    inputs["token_type_ids"] = np.zeros_like(ids)
                hidden = self.model.run(None, inputs)[0]
                pooled = (hidden * mask[..., None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
                result.extend(
                    (pooled / np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)).tolist()
                )
        return result
