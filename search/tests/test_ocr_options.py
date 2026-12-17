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
    [(page_number, result)] = pdf_pages(path, ocr)
    assert page_number == 1
    assert "Digital footer" in result and "Text found in scan" in result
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
