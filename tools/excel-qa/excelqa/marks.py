"""Where Excel draws data bars and icons.

Writes `apps/sheetlight/tests/corpus/marks.json`, against which the Rust tests check what
Sheetlight works out for `35-bars-icons.xlsx`. The bars are measured in a PDF made by Excel, where
they are plain rectangles, and the icons are found by filtering by each of them."""

from __future__ import annotations

import json
import re
import zipfile
import zlib
from pathlib import Path

import pywintypes

from .corpus import path_of
from .excelapp import APP_DIR, WORK_DIR, Excel
from .recipes import BAR_VALUES, BARS, ICON_VALUES, ICONS

TARGET = APP_DIR / "tests/corpus/marks.json"
NUMBER = r"(-?[\d.]+)"
SHAPES = re.compile(rf"{NUMBER} {NUMBER} {NUMBER} rg|{NUMBER} {NUMBER} {NUMBER} {NUMBER} re|(/Pattern cs)")
CASES_A_PAGE = 8
# In the order of the numbers of `xlIconSet`.
SETS = [
    "3Arrows", "3ArrowsGray", "3Flags", "3TrafficLights1", "3TrafficLights2", "3Signs", "3Symbols", "3Symbols2", "4Arrows", "4ArrowsGray", "4RedToBlack",
    "4Rating", "4TrafficLights", "5Arrows", "5ArrowsGray", "5Rating", "5Quarters", "3Stars", "3Triangles", "5Boxes",
]


def pages(pdf: Path) -> list[str]:
    out = []
    for stream in re.findall(rb"stream\r?\n(.*?)\r?\nendstream", pdf.read_bytes(), re.S):
        try:
            text = zlib.decompress(stream)
        except zlib.error:
            continue
        if b" re" in text:
            out.append(text.decode("latin1"))
    return out


def rectangles(page: str) -> list[tuple[str, float, float, float, float]]:
    """Color (`red`, `green`, `blue`, or `fade` for a gradient) and place of what is painted in a page."""
    out, color = [], ""
    for found in SHAPES.finditer(page):
        if found[1]:
            parts = tuple(round(float(found[i])) for i in (1, 2, 3))
            color = {(1, 0, 0): "red", (0, 1, 0): "green", (0, 0, 1): "blue"}.get(parts, "")
        elif found[8]:
            color = "fade"
        elif color:
            out.append((color, *(float(found[i]) for i in (4, 5, 6, 7))))
    return out


def bars(book, grid=None) -> tuple[list[dict], tuple]:
    """The place of each bar, and the one of the cells in the page, which the first rule tells."""
    sheet = book.Worksheets("Barras")
    sheet.Cells.NumberFormat = ";;;"
    sheet.PageSetup.Zoom = 100
    sheet.ResetAllPageBreaks()
    for page in range(1, (len(BARS) - 1) // CASES_A_PAGE + 1):
        sheet.HPageBreaks.Add(sheet.Cells(2 + 6 * CASES_A_PAGE * page, 1))
    # Every page starts with the first row, which is empty: all of them have the same rows.
    sheet.PageSetup.PrintTitleRows = "$1:$1"
    pdf = WORK_DIR / "bars.pdf"
    sheet.ExportAsFixedFormat(0, str(pdf))
    drawn = [rectangles(page) for page in pages(pdf)]
    if not grid:
        # Its values are 0, 1, 2.5, 5 and 10, from 0 to 10.
        red = sorted((r for r in drawn[0] if r[0] == "red"), key=lambda r: -r[2])
        grid = (red[3][1], red[3][3], red[3][2], red[2][2] - red[3][2])
    left, width, bottom, row_height = grid
    out = []
    for i, (values, *_) in enumerate(BARS):
        page, place = divmod(i, CASES_A_PAGE)
        for k, value in enumerate(BAR_VALUES[values]):
            y = bottom - (place * 6 + k - 4) * row_height
            cell = {"cell": f"B{2 + 6 * i + k}"}
            # The page also has the corner that marks an error.
            for color, x, at, wide, _ in drawn[page] if value != "=NA()" else []:
                if color == "blue":
                    if at - 3 < y < at + row_height - 3:
                        cell["axis"] = round((x + wide / 2 - left) / width, 3)
                elif abs(at - y) < 2:
                    cell |= {"from": round((x - left) / width, 3), "to": round((x + wide - left) / width, 3), "negative": color == "green"}
            out.append(cell)
    return out, grid


def icons(book) -> list[dict]:
    """The icon of each cell, given by its set and its place in it."""
    sheet = book.Worksheets("Iconos")
    out, row = [], 1
    for values, which, _, options in ICONS:
        last = row + len(ICON_VALUES[values])
        shown = {}
        asked = [icon[1:] for icon in options["icons"] if icon] if "icons" in options else [(which, n) for n in range(1, book.IconSets(which).Count + 1)]
        for at, place in asked:
            try:
                sheet.Range(f"B{row}:B{last}").AutoFilter(1, book.IconSets(at).Item(place), 10)
            except pywintypes.com_error:
                continue
            for r in range(row + 1, last + 1):
                if not sheet.Rows(r).Hidden:
                    shown[r] = [SETS[at - 1], place - 1]
            sheet.AutoFilterMode = False
        out += [{"cell": f"B{r}", "icon": shown.get(r)} for r in range(row + 1, last + 1)]
        row = last + 2
    return out


def without_extensions(source: Path) -> Path:
    """The same workbook as a program of before 2010 leaves it."""
    target = WORK_DIR / "35-old.xlsx"
    with zipfile.ZipFile(source) as src, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as dst:
        for name in src.namelist():
            data = src.read(name)
            if name.startswith("xl/worksheets/sheet"):
                data = re.sub(rb"<extLst>.*?</extLst>", b"", data, flags=re.S)
            dst.writestr(name, data)
    return target


def run() -> int:
    source = path_of("35-bars-icons")
    with Excel() as excel:
        with excel.limit(300):
            book = excel.open(source, read_only=True)
            places, grid = bars(book)
            answer = {"bars": places, "icons": icons(book)}
            book.Close(False)
            old = excel.open(without_extensions(source), read_only=True)
            answer["old"], _ = bars(old, grid)
            old.Close(False)
    lines = [f'"{part}": [\n' + ",\n".join("  " + json.dumps(cell) for cell in cells) + "\n]" for part, cells in answer.items()]
    TARGET.write_text("{" + ",\n".join(lines) + "}\n", encoding="utf-8")
    print(", ".join(f"{len(cells)} {part}" for part, cells in answer.items()), f"written to {TARGET.name}")
    return 0
