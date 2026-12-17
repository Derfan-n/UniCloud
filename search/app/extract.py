import base64
import logging
import re
import subprocess
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from time import monotonic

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

    def local_text(self, pixels: bytes, compact: bool) -> str:
        deadline = monotonic() + self.settings.ocr_timeout

        def run(mode: str) -> str:
            result = subprocess.run(
                ["tesseract", "stdin", "stdout", "-l", "rus+eng", "--psm", mode],
                input=pixels,
                capture_output=True,
                timeout=max(0.01, deadline - monotonic()),
                check=True,
            )
            return result.stdout.decode("utf-8", errors="replace").strip()

        try:
            text = run("3")
        except (OSError, subprocess.SubprocessError) as exc:
            logger.warning("Local OCR unavailable: %s", type(exc).__name__)
            return ""
        # Automatic segmentation can split the letters of a short caption across
        # several tiny lines. Retry compact snapshots as a single text block.
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        fragments = sum(len(line) <= 5 for line in lines)
        if compact and (not text or (len(lines) >= 3 and fragments > len(lines) / 2)):
            try:
                replacement = run("6")
            except (OSError, subprocess.SubprocessError):
                return text
            # Prefer a text with longer consistently Cyrillic/Latin words.
            # Do not interpret math symbols or attempt to infer formula syntax.
            def word_score(value: str) -> int:
                return sum(
                    len(word) for word in re.findall(
                        r"(?<!\w)(?:[а-яё]{4,}|[a-z]{4,})(?!\w)", value, re.I
                    )
                )

            if word_score(replacement) > word_score(text):
                return replacement
        return text

    def recognize(self, image: Image.Image) -> str:
        image = ImageOps.exif_transpose(image)
        image.thumbnail((MAX_OCR_SIDE, MAX_OCR_SIDE))
        image = image.convert("RGBA")
        background = Image.new("RGBA", image.size, "white")
        image = Image.alpha_composite(background, image).convert("L")
        buffer = BytesIO()
        image.save(buffer, format="PNG")
        local_text = self.local_text(buffer.getvalue(), compact=image.width >= image.height * 1.2)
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


@dataclass(frozen=True)
class FragmentSource:
    page: int | None
    content: str
    prose: str = ""


def pdf_prose(page) -> str:
    paragraphs = []
    for *_, text, _number, kind in page.get_text("blocks", sort=True):
        if kind != 0:
            continue
        block = " ".join(text.split())
        words = re.findall(r"[^\W\d_]+", block)
        # Keep explanatory blocks, downweight brief headlines, running headers and
        # chart ticks. The full page is still indexed and used in the embedding.
        if len(words) >= 5 and len(words) >= 0.75 * len(block.split()) and (
            block.endswith((".", "!", "…")) or len(words) >= 14
        ):
            paragraphs.append(block)
    return "\n".join(paragraphs)


def pdf_pages(path: Path, ocr: OCR):
    with pymupdf.open(path) as document:
        if document.needs_pass:
            raise ValueError("Password-protected PDF")
        for page in document:
            text = page.get_text(sort=True)
            letters = sum(char.isalpha() for char in text)
            # A scanned page can include a digital footer/title. A sparse
            # text layer should not prevent OCR of a large raster region.
            has_large_image = letters < 120 and any(
                (pymupdf.Rect(image["bbox"]) & page.rect).get_area()
                >= 0.4 * page.rect.get_area()
                for image in page.get_image_info()
            )
            prose = ""
            if letters == 0 or has_large_image:
                scale = min(3, MAX_OCR_SIDE / max(1, page.rect.width, page.rect.height))
                pixmap = page.get_pixmap(
                    matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csGRAY
                )
                image = Image.frombytes(
                    "L", (pixmap.width, pixmap.height), pixmap.samples
                )
                recognized = ocr.recognize(image)
                normalized_ocr = " ".join(recognized.casefold().split())
                normalized_text = " ".join(text.casefold().split())
                if normalized_ocr and normalized_ocr not in normalized_text:
                    text = recognized if normalized_text in normalized_ocr else text + "\n" + recognized
            else:
                prose = pdf_prose(page)
            yield FragmentSource(page.number + 1, text, prose)


def extract(material: dict, storage_root: Path, ocr: OCR):
    file_type = material["file_type"]
    if file_type == "note":
        yield FragmentSource(None, material["note_text"])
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
        yield FragmentSource(None, "\n".join(word_blocks(Document(path))))
    else:
        with Image.open(path) as image:
            yield FragmentSource(None, ocr.recognize(image))
