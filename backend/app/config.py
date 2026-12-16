import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    users_database_url: str
    documents_database_url: str
    storage_root: Path
    search_url: str = "http://search:8001"
    public_base_url: str | None = None
    cookie_secure: bool = False
    max_upload_bytes: int = 50 * 1024 * 1024
    search_timeout: float = 5

    @classmethod
    def from_env(cls):
        return cls(
            users_database_url=os.environ["USERS_DATABASE_URL"],
            documents_database_url=os.environ["DOCUMENTS_DATABASE_URL"],
            storage_root=Path(os.environ.get("STORAGE_ROOT", "/storage")),
            search_url=os.environ.get("SEARCH_URL", "http://search:8001").rstrip("/"),
            public_base_url=os.environ.get("PUBLIC_BASE_URL") or None,
            cookie_secure=os.environ.get("COOKIE_SECURE", "false").lower() == "true",
            max_upload_bytes=int(os.environ.get("MAX_UPLOAD_BYTES", 50 * 1024 * 1024)),
            search_timeout=float(os.environ.get("SEARCH_TIMEOUT_SECONDS", "5")),
        )
