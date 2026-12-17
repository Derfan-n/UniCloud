"""Public synthetic study snapshots: pen paths only, no personal documents."""

import random
from io import BytesIO

from PIL import Image, ImageDraw


GLYPHS = {
    "Г": (((8, 63), (9, 8), (41, 7)),),
    "А": (((1, 62), (23, 8), (43, 62)), ((11, 42), (35, 40))),
    "Р": (((8, 64), (9, 8), (30, 8), (41, 15), (43, 24), (35, 34), (11, 36)),),
    "М": (((3, 63), (8, 7), (22, 43), (39, 8), (45, 62)),),
    "О": (((25, 7), (9, 10), (3, 27), (4, 49), (13, 61), (30, 64), (43, 52),
           (46, 34), (41, 15), (25, 7)),),
    "Н": (((7, 7), (5, 64)), ((41, 9), (40, 62)), ((7, 36), (40, 32))),
    "И": (((5, 8), (6, 62), (40, 9), (39, 62)),),
    "К": (((7, 6), (7, 62)), ((41, 7), (8, 36), (43, 62))),
    "С": (((42, 16), (34, 8), (15, 9), (5, 24), (5, 47), (15, 60), (31, 63), (43, 55)),),
    "Л": (((4, 62), (14, 53), (25, 8), (41, 9), (42, 62)),),
    "Ы": (((5, 7), (5, 63), (25, 62), (34, 55), (32, 45), (24, 39), (5, 38)), ((43, 8), (44, 64))),
    "x": (((5, 23), (38, 63)), ((39, 21), (6, 62))),
    "y": (((5, 21), (12, 38), (24, 53)), ((39, 19), (11, 74))),
    "²": (((7, 19), (11, 10), (22, 8), (28, 12), (28, 18), (20, 27), (9, 36), (32, 36)),),
    "+": (((23, 21), (24, 59)), ((6, 41), (42, 38))),
    "=": (((5, 34), (42, 32)), ((6, 47), (39, 45))),
    "π": (((5, 30), (43, 29)), ((13, 30), (11, 60)), ((33, 30), (32, 51), (39, 58))),
    "Σ": (((44, 10), (6, 10), (24, 34), (5, 61), (43, 60)),),
    "√": (((3, 42), (12, 46), (19, 62), (29, 13), (46, 13)),),
}

HANDWRITING_CAPTION = "ГАРМОНИКА СИГНАЛА"
HANDWRITING_EXPRESSION = "x² + y² = π²"
FORMULA_ONLY = "Σ x² = √ y"


def handwritten(*lines: str) -> bytes:
    rng = random.Random(72)
    # Simulate faint ruled paper and variable line width and baseline with a
    # stable seed. No fonts, real handwriting or student identity are needed.
    height = 130 + len(lines) * 112
    image = Image.new("RGB", (max(740, max(map(len, lines)) * 56 + 110), height), "#faf7ef")
    paper = ImageDraw.Draw(image)
    for y in range(24, height, 28):
        paper.line((0, y, image.width, y), fill="#eaf0ef", width=1)
    for row, text in enumerate(lines):
        x, y = 55, 55 + row * 112
        for char in text:
            skew = rng.uniform(-0.09, 0.13)
            baseline = rng.uniform(-4, 4)
            for path in GLYPHS.get(char, ()):
                paper.line(
                    [(round(x + px + py * skew), round(y + py + baseline)) for px, py in path],
                    fill="#192d58",
                    width=rng.randint(4, 6),
                    joint="curve",
                )
            x += (34 if char == " " else 53) + rng.randint(-1, 2)
    output = BytesIO()
    image.save(output, "PNG")
    return output.getvalue()
