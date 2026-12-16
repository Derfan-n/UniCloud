from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


TOKEN_LIMIT = 400
BATCH_SIZE = 8


class E5:
    def __init__(self, path: Path, threads: int):
        self.tokenizer = Tokenizer.from_file(str(path / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=TOKEN_LIMIT, stride=64)
        self.tokenizer.enable_padding(pad_id=self.tokenizer.token_to_id("<pad>"))
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        self.model = ort.InferenceSession(
            path / "model.onnx",
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.input_names = {item.name for item in self.model.get_inputs()}

    def chunks(self, text: str):
        text = " ".join(text.replace("\0", " ").split())
        if not text:
            return
        encoding = self.tokenizer.encode(text, add_special_tokens=False)
        # Reserve space for the E5 passage prefix and the model's special tokens.
        for window in (encoding, *encoding.overflowing):
            length = min(TOKEN_LIMIT - 16, sum(window.attention_mask))
            offsets = window.offsets[:length]
            if offsets:
                yield text[offsets[0][0] : offsets[-1][1]]

    def passages(self, texts: list[str]):
        for start in range(0, len(texts), BATCH_SIZE):
            yield from self.encode("passage", texts[start : start + BATCH_SIZE])

    def query(self, text: str):
        return self.encode("query", [text])[0]

    def encode(self, prefix: str, texts: list[str]):
        batch = self.tokenizer.encode_batch([f"{prefix}: {text}" for text in texts])
        tensors = {
            "input_ids": np.array([item.ids for item in batch], dtype=np.int64),
            "attention_mask": np.array(
                [item.attention_mask for item in batch], dtype=np.int64
            ),
            "token_type_ids": np.array(
                [item.type_ids for item in batch], dtype=np.int64
            ),
        }
        inputs = {name: tensors[name] for name in self.input_names}
        hidden = self.model.run(["last_hidden_state"], inputs)[0]
        mask = tensors["attention_mask"][..., None]
        mean = (hidden * mask).sum(axis=1) / mask.sum(axis=1)
        norms = np.linalg.norm(mean, axis=1, keepdims=True)
        return (mean / np.maximum(norms, 1e-12)).astype(np.float32)
