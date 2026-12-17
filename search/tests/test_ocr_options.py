import pymupdf
import pytest
from PIL import Image

from search.app.config import Settings
from search.app.extract import pdf_pages


def test_digital_footer_does_not_hide_raster_page(tmp_path):
    path = tmp_path / "scanned.pdf"
    photo = tmp_path / "scan.png"
    Image.new("RGB", (200, 200), "white").save(photo)

    class OCR:
        calls = 0

        def recognize(self, image):
            self.calls += 1
            return "Text found in scan"

    ocr = OCR()
    with pymupdf.open() as pdf:
        page = pdf.new_page(width=400, height=400)
        page.insert_image(pymupdf.Rect(0, 0, 400, 350), filename=photo)
        page.insert_text((20, 380), "Digital footer")
        pdf.save(path)
    [result] = pdf_pages(path, ocr)
    assert result.page == 1
    assert "Digital footer" in result.content and "Text found in scan" in result.content
    assert result.prose == ""
    assert ocr.calls == 1


def test_external_ocr_is_opt_in(monkeypatch):
    monkeypatch.setenv("DOCUMENTS_DATABASE_URL", "postgresql://test/documents")
    monkeypatch.setenv("YANDEX_API_KEY", "not-a-real-key")
    monkeypatch.setenv("YANDEX_FOLDER_ID", "test-folder")
    monkeypatch.delenv("VISION_OCR_ENABLED", raising=False)
    assert Settings.from_env().yandex_api_key == ""
    monkeypatch.setenv("VISION_OCR_ENABLED", "true")
    assert Settings.from_env().yandex_api_key == "not-a-real-key"
    monkeypatch.delenv("YANDEX_FOLDER_ID")
    with pytest.raises(ValueError, match="requires both"):
        Settings.from_env()


def test_compact_handwriting_and_formula_are_processed_without_external_ocr(monkeypatch, tmp_path):
    from io import BytesIO

    from ocr_samples import HANDWRITING_CAPTION, HANDWRITING_EXPRESSION, handwritten
    from search.app.extract import OCR

    def send_image(*args, **kwargs):
        pytest.fail("No study image may leave this process without explicit Vision opt-in")

    monkeypatch.setattr("search.app.extract.httpx.post", send_image)
    ocr = OCR(Settings("", tmp_path, tmp_path))
    with Image.open(BytesIO(handwritten(HANDWRITING_CAPTION, HANDWRITING_EXPRESSION))) as image:
        result = ocr.recognize(image)
    assert HANDWRITING_CAPTION.casefold() in " ".join(result.casefold().split())
    # The fixture contains superscript/Greek symbols; success means searchable
    # words, not exact transcription of a two-dimensional math expression.


def test_ocr_retry_timeout_keeps_first_reading(monkeypatch, tmp_path):
    from subprocess import TimeoutExpired
    from types import SimpleNamespace

    from search.app.extract import OCR

    calls = []

    def tesseract(args, **kwargs):
        calls.append(args[-1])
        if args[-1] == "6":
            raise TimeoutExpired(args, kwargs["timeout"])
        return SimpleNamespace(stdout=b"frag\nme\nnt")

    monkeypatch.setattr("search.app.extract.subprocess.run", tesseract)
    assert OCR(Settings("", tmp_path, tmp_path)).local_text(b"fixture", compact=True) == "frag\nme\nnt"
    assert calls == ["3", "6"]
