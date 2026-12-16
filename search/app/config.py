import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    documents_database_url: str
    storage_root: Path
    model_dir: Path
    model_threads: int = 2
    min_similarity: float = 0.84
    ocr_timeout: float = 20
    yandex_api_key: str = ""
    yandex_folder_id: str = ""

    @classmethod
    def from_env(cls):
        config = cls(
            documents_database_url=os.environ["DOCUMENTS_DATABASE_URL"],
            storage_root=Path(os.environ.get("STORAGE_ROOT", "/storage")),
            model_dir=Path(os.environ.get("SEARCH_MODEL_DIR", ".model")),
            model_threads=int(os.environ.get("SEARCH_MODEL_THREADS", "2")),
            min_similarity=float(os.environ.get("SEARCH_MIN_SIMILARITY", "0.84")),
            ocr_timeout=float(os.environ.get("OCR_TIMEOUT_SECONDS", "20")),
            yandex_api_key=os.environ.get("YANDEX_API_KEY", ""),
            yandex_folder_id=os.environ.get("YANDEX_FOLDER_ID", ""),
        )
        if bool(config.yandex_api_key) != bool(config.yandex_folder_id):
            raise ValueError(
                "Set both YANDEX_API_KEY and YANDEX_FOLDER_ID to enable Vision OCR"
            )
        if config.model_threads < 1 or config.ocr_timeout <= 0:
            raise ValueError("Model thread count and OCR timeout must be positive")
        if not 0 <= config.min_similarity <= 1:
            raise ValueError("SEARCH_MIN_SIMILARITY must be in [0, 1]")
        return config
