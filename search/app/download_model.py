"""Download the pinned upstream float32 ONNX model and its tokenizer."""

import os
import shutil
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen


MODEL_REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
MODEL_URL = f"https://huggingface.co/intfloat/multilingual-e5-small/resolve/{MODEL_REVISION}/onnx"
MODEL_FILES = ("tokenizer.json", "model.onnx")


def download(destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    for name in MODEL_FILES:
        target = destination / name
        if target.is_file():
            continue
        with NamedTemporaryFile(dir=destination, delete=False) as temporary:
            path = Path(temporary.name)
            try:
                with urlopen(
                    f"{MODEL_URL}/{name}?download=true", timeout=60
                ) as response:
                    shutil.copyfileobj(response, temporary)
                temporary.close()
                path.chmod(0o644)
                path.replace(target)
            finally:
                path.unlink(missing_ok=True)


if __name__ == "__main__":
    download(Path(os.environ.get("SEARCH_MODEL_DIR", ".model")))
