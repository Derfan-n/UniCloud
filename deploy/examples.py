"""Write the UniCloud study pack as a ZIP from the test container."""

import io
import math
import sys
import zipfile
import pymupdf as fitz
from docx import Document
from docx.shared import Pt, RGBColor
from PIL import Image, ImageDraw, ImageFont

font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
brand = "UniCloud"
coral = "D9421D"
accent = fitz.sRGB_to_pdf(int(coral, 16))
ink = fitz.sRGB_to_pdf(0x252525)
pdf = fitz.open()
pdf.set_metadata({"author": brand, "title": "Сигналы и системы · Лекция 05"})
for n, (heading, lines, detail) in enumerate(
    [
        (
            "Из чего состоит звук?",
            [
                "Микрофон превращает колебания воздуха в сигнал.",
                "На графике по горизонтали отложено время, по вертикали — амплитуда.",
            ],
            "Сложим две синусоиды с частотами 2 и 6 Гц. За одну секунду медленная волна проходит два полных цикла, а быстрая — шесть.",
        ),
        (
            "Преобразование Фурье",
            [
                "Преобразование Фурье показывает, какие частоты входят в сигнал.",
                "На спектре ниже у каждой составляющей есть свой пик.",
            ],
            "Частоты пиков равны 2 и 6 Гц. Амплитуда второго колебания вдвое меньше. По положению пиков мы узнаём частоты, по высоте — амплитуды.",
        ),
    ],
    1,
):
    page = pdf.new_page(width=740, height=500)
    page.draw_rect(page.rect, fill=fitz.sRGB_to_pdf(0xFAF9F6), color=None)
    page.insert_font(fontname="study", fontfile=font)

    def label(x, y, s, size=15, c=ink):
        page.insert_text((x, y), s, fontname="study", fontsize=size, color=c)

    label(44, 40, brand, 17, accent)
    label(138, 40, "СИГНАЛЫ И СИСТЕМЫ", 12)
    label(534, 40, f"ЛЕКЦИЯ 05     /     {n:02d} из 02", 12)
    page.draw_line((44, 54), (696, 54), color=(0.90, 0.89, 0.87))
    label(44, 99, heading, 36)
    label(44, 145, lines[0])
    label(44, 167, lines[1])
    y = 287 if n == 1 else 350
    for i in range(9):
        x = 60 + i * 77
        page.draw_line((x, 211), (x, 350), color=(0.88, 0.86, 0.81))
        label(x - 7, 370, str(i) if n == 2 else str(i / 8), 11)
    page.draw_line((60, y), (676, y), color=ink)
    if n == 1:
        page.draw_polyline(
            [
                (
                    60 + i,
                    y
                    - 44 * math.sin(4 * math.pi * i / 616)
                    - 22 * math.sin(12 * math.pi * i / 616),
                )
                for i in range(617)
            ],
            color=accent,
            width=3,
        )
    else:
        for i, h in [(2, 128), (6, 64)]:
            x = 60 + i * 77
            page.draw_line((x, y), (x, y - h), color=accent, width=4)
            page.draw_circle((x, y - h), 6, fill=accent, color=accent)
            label(x + 12, y - h + 5, str(i) + " Гц", 14)
    page.insert_textbox(
        (44, 405, 688, 490),
        detail,
        fontname="study",
        fontsize=15,
        lineheight=1.45,
        color=ink,
    )
pdf.subset_fonts()
doc = Document()
doc.core_properties.author = brand
doc.core_properties.title = "Алгоритмы сортировки"
doc.core_properties.comments = ""
header = doc.sections[0].header.paragraphs[0]
wordmark = header.add_run(brand)
wordmark.bold = True
wordmark.font.size = Pt(14)
wordmark.font.color.rgb = RGBColor.from_string(coral)
header.add_run("    /    АЛГОРИТМЫ")
doc.styles["Title"].font.color.rgb = RGBColor.from_string("252525")
doc.add_heading("Алгоритмы сортировки", 0)
doc.add_paragraph(
    "Посчитайте, сколько сравнений и перестановок потребуется для сортировки массива [4, 1, 3, 2]. Объясните, когда полезно раннее завершение."
)
table = doc.add_table(rows=3, cols=3)
table.style = "Table Grid"
for index, values in enumerate(
    [
        ["Алгоритм", "Лучший случай", "Худший случай"],
        ["Сортировка вставками", "O(n)", "O(n²)"],
        ["Сортировка слиянием", "O(n log n)", "O(n log n)"],
    ],
):
    for cell, value in zip(table.rows[index].cells, values):
        cell.text = value
        if index == 0:
            cell.paragraphs[0].runs[0].bold = True
stream = io.BytesIO()
doc.save(stream)
with zipfile.ZipFile(sys.stdout.buffer, "w") as archive:
    archive.writestr("signals.pdf", pdf.tobytes(garbage=4, deflate=True))
    archive.writestr("algorithms.docx", stream.getvalue())
    for name, title, formula, desc, col in [
        (
            "optics.jpg",
            "Закон преломления света",
            "n₁ sin α = n₂ sin β",
            "Углы отсчитывают от нормали к границе сред.",
            "#b9ebd9",
        ),
        (
            "derivative.png",
            "Производная произведения",
            "(uv)′ = u′v + uv′",
            "Пример для x³ · x²     3x² · x² + x³ · 2x = 5x⁴",
            "#ddd6fc",
        ),
    ]:
        img = Image.new("RGB", (1220, 620), col)
        pen = ImageDraw.Draw(img)
        for y, s, size in [
            (56, f"{brand}     /     КАРТОЧКА ДЛЯ ПОВТОРЕНИЯ", 28),
            (158, title, 62),
            (310, formula, 82),
            (504, desc, 37),
        ]:
            pen.text((64, y), s, fill="#1b202b", font=ImageFont.truetype(font, size))
        stream = io.BytesIO()
        img.save(stream, format="JPEG" if name.endswith("jpg") else "PNG", quality=95)
        archive.writestr(name, stream.getvalue())
