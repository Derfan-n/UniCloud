import base64
import logging
import subprocess
from io import BytesIO
from pathlib import Path

import httpx
import pymupdf
from docx import Document
from docx.table import Table
from docx.text.paragraph import Paragraph
from PIL import Image, ImageOps

from .config import Settings


logger = logging.getLogger(__name__)
YANDEX_URL = "https://ai.api.cloud.yandex.net/ocr/v1/recognizeText"
MAX_OCR_SIDE = 3600


class OCR:
    def __init__(self, settings: Settings):
        self.settings = settings

    def recognize(self, image: Image.Image) -> str:
        image = ImageOps.exif_transpose(image)
        image.thumbnail((MAX_OCR_SIDE, MAX_OCR_SIDE))
        image = image.convert("RGBA")
        background = Image.new("RGBA", image.size, "white")
        image = Image.alpha_composite(background, image).convert("L")
        buffer = BytesIO()
        image.save(buffer, format="PNG")
        try:
            result = subprocess.run(
                ["tesseract", "stdin", "stdout", "-l", "rus+eng"],
                input=buffer.getvalue(),
                capture_output=True,
                timeout=self.settings.ocr_timeout,
                check=True,
            )
            local_text = result.stdout.decode("utf-8", errors="replace").strip()
        except (OSError, subprocess.SubprocessError) as exc:
            logger.warning("Local OCR unavailable: %s", type(exc).__name__)
            local_text = ""
        if not self.settings.yandex_api_key:
            return local_text
        # When configured, ask the handwriting model for each image. Keep the
        # locally recognized text if the cloud service is unavailable.
        try:
            buffer = BytesIO()
            image.save(buffer, format="JPEG", quality=90)
            response = httpx.post(
                YANDEX_URL,
                headers={
                    "Authorization": f"Api-Key {self.settings.yandex_api_key}",
                    "x-folder-id": self.settings.yandex_folder_id,
                },
                json={
                    "mimeType": "JPEG",
                    "languageCodes": ["ru", "en"],
                    "model": "handwritten",
                    "content": base64.b64encode(buffer.getvalue()).decode("ascii"),
                },
                timeout=self.settings.ocr_timeout,
            )
            response.raise_for_status()
            text = response.json()["result"]["textAnnotation"]["fullText"].strip()
            if text:
                return text
        except (
            httpx.HTTPError,
            AttributeError,
            KeyError,
            TypeError,
            ValueError,
        ) as exc:
            logger.warning("Vision OCR unavailable: %s", type(exc).__name__)
        return local_text


def word_blocks(container):
    seen_cells = set()
    for block in container.iter_inner_content():
        if isinstance(block, Paragraph):
            yield block.text
        elif isinstance(block, Table):
            for row in block.rows:
                for cell in row.cells:
                    if cell._tc not in seen_cells:
                        seen_cells.add(cell._tc)
                        yield from word_blocks(cell)


def pdf_pages(path: Path, ocr: OCR):
    with pymupdf.open(path) as document:
        if document.needs_pass:
            raise ValueError("Password-protected PDF")
        for page in document:
            text = page.get_text(sort=True)
            if not any(char.isalpha() for char in text):
                scale = min(3, MAX_OCR_SIDE / max(1, page.rect.width, page.rect.height))
                pixmap = page.get_pixmap(
                    matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csGRAY
                )
                image = Image.frombytes(
                    "L", (pixmap.width, pixmap.height), pixmap.samples
                )
                text = ocr.recognize(image) or text
            yield page.number + 1, text


def extract(material: dict, storage_root: Path, ocr: OCR):
    file_type = material["file_type"]
    if file_type == "note":
        yield None, material["note_text"]
        return

    key = Path(material["storage_key"])
    root = storage_root.resolve()
    path = (root / key).resolve()
    if (
        key.is_absolute()
        or key.parts[:1] != (str(material["workspace_id"]),)
        or not path.is_relative_to(root / str(material["workspace_id"]))
    ):
        raise ValueError("Storage key is outside the material workspace")
    if file_type == "pdf":
        yield from pdf_pages(path, ocr)
    elif file_type == "docx":
        yield None, "\n".join(word_blocks(Document(path)))
    else:
        with Image.open(path) as image:
            yield None, ocr.recognize(image)
