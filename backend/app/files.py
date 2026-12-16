import hashlib
import re
import shutil
import tempfile
from contextlib import contextmanager, suppress
from pathlib import Path
from uuid import UUID
from zipfile import BadZipFile, ZipFile

from .errors import error


MIME_TYPES = {
    "pdf": "application/pdf",
    "jpg": "image/jpeg",
    "png": "image/png",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
CHUNK_SIZE = 1024 * 1024


def file_key(workspace_id: UUID, material_id: UUID, file_type: str) -> str:
    return f"{workspace_id}/{material_id}.{file_type}"


def note_hash(text: str) -> str:
    normalized = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    return hashlib.sha256(normalized.encode()).hexdigest()


def detect_type(path: Path) -> str:
    with path.open("rb") as file:
        header = file.read(8)
    if header.startswith(b"%PDF-"):
        return "pdf"
    if header.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if header.startswith(b"PK\x03\x04"):
        with suppress(BadZipFile):
            with ZipFile(path) as archive:
                if {"[Content_Types].xml", "word/document.xml"} <= set(
                    archive.namelist()
                ):
                    return "docx"
    raise error(415, "unsupported_file_type", "Допустимы PDF, JPG, PNG и DOCX")


def download_name(title: str, file_type: str) -> str:
    title = re.sub(r"[\x00-\x1f\x7f/\\]", "_", title)
    return f"{title}.{file_type}"


class FileWrites:
    def __init__(self, root: Path):
        self.root = root
        self.written: list[Path] = []

    @contextmanager
    def temporary(self, workspace_id: UUID):
        folder = self.root / str(workspace_id)
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as file:
            path = Path(file.name)
            try:
                yield file, path
            finally:
                path.unlink(missing_ok=True)

    def publish(self, path: Path, key: str) -> None:
        destination = self.root / key
        path.chmod(0o644)
        path.replace(destination)
        self.written.append(destination)

    def upload(self, workspace_id: UUID, material_id: UUID, source, max_bytes: int):
        sha256 = hashlib.sha256()
        size = 0
        with self.temporary(workspace_id) as (file, path):
            while chunk := source.read(CHUNK_SIZE):
                size += len(chunk)
                if size > max_bytes:
                    raise error(
                        413, "file_too_large", "Файл превышает допустимый размер"
                    )
                sha256.update(chunk)
                file.write(chunk)
            file.close()
            file_type = detect_type(path)
            key = file_key(workspace_id, material_id, file_type)
            self.publish(path, key)
        return file_type, key, sha256.hexdigest()

    def copy(
        self, workspace_id: UUID, material_id: UUID, source_key: str, file_type: str
    ):
        key = file_key(workspace_id, material_id, file_type)
        with self.temporary(workspace_id) as (file, path):
            with (self.root / source_key).open("rb") as source:
                shutil.copyfileobj(source, file, CHUNK_SIZE)
            file.close()
            self.publish(path, key)
        return key

    def rollback(self) -> None:
        for path in self.written:
            path.unlink(missing_ok=True)


@contextmanager
def file_writes(root: Path):
    writes = FileWrites(root)
    try:
        yield writes
    except Exception:
        writes.rollback()
        raise
