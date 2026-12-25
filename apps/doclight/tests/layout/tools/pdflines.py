"""Baselines and pictures of a page of a PDF: python pdflines.py <pdf> <page> [lines]. Needs pypdfium2 (tools/word-qa)."""
import ctypes
import sys

import pypdfium2 as pdfium
import pypdfium2.raw as c

path, number, limit = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 60
page = pdfium.PdfDocument(path)[number - 1]
height = page.get_height()
rows = []
for item in page.get_objects(filter=[c.FPDF_PAGEOBJ_IMAGE]):
    left, bottom, right, top = item.get_pos()
    rows.append((height - bottom, f"image {left:.2f}-{right:.2f}, top {height - top:.2f}"))
text = page.get_textpage()
x, y = ctypes.c_double(), ctypes.c_double()
last = None
for index in range(text.count_chars()):
    c.FPDFText_GetCharOrigin(text, index, x, y)
    char = text.get_text_range(index, 1)
    if last is None or abs(y.value - last) > 0.5:
        rows.append([height - y.value, f"x {x.value:.2f} size {c.FPDFText_GetFontSize(text, index):.1f} "])
        last = y.value
    if len(rows[-1][1]) < 60 and isinstance(rows[-1], list):
        rows[-1][1] += char.strip("\r\n")
for bottom, label in sorted(rows, key=lambda row: row[0])[:limit]:
    print(f"{bottom:8.2f}  {label}")
