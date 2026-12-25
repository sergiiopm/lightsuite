"""Documents with floating objects, most in columns, and where a hidden Word puts every line and object of them.

    tools/word-qa/.venv/Scripts/python.exe apps/doclight/tests/layout/columns/make.py [name prefix...]

Writes files/<name>.docx and reference/<name>.json, which `columns.test.ts` compares with Doclight. The places come
from the PDF that Word makes. Lines are [page, baseline, left, first word] and objects [number, page, left, top, right, bottom], in points.
"""

from __future__ import annotations

import ctypes
import json
import random
import struct
import sys
import tempfile
import zipfile
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[4] / "tools" / "word-qa"))

WIDTH, HEIGHT, MARGIN = 612, 500, 54
EMU = 12700
COLORS = ["C83232", "3278C8", "32A050", "B45AC8", "DC8C1E", "28A0A0"]

# ---------------------------------------------------------------- text

SYLLABLES = "ba ce di fo gu la me ni po ru sa te vi zo ka le mi no pu ra se ti lo du ma re si tu ve da".split()


class Words:
    """Invented words, none twice in a document: the first word of a line says which line it is."""

    def __init__(self) -> None:
        self.random, self.seen = random.Random(7), set()

    def text(self, count: int) -> str:
        words = []
        while len(words) < count:
            word = "".join(self.random.choice(SYLLABLES) for _ in range(self.random.choice([1, 2, 2, 3, 3, 4])))
            if len(word) < 4 and self.random.random() < 0.7 or word in self.seen:
                continue
            self.seen.add(word)
            words.append(word)
        return " ".join(words)


# ---------------------------------------------------------------- pieces of a document

class Obj:
    """`h` and `v` are (relative to, points or alignment)."""

    def __init__(self, width, height, h=("column", 0), v=("paragraph", 0), wrap="square", side="bothSides", kind="picture", outline=None, gap=9):
        self.__dict__.update(width=width, height=height, h=h, v=v, wrap=wrap, side=side, kind=kind, outline=outline, gap=gap)

    def xml(self, number: int) -> str:
        axis = lambda name, at: f'<wp:position{name} relativeFrom="{at[0]}">' + (
            f"<wp:align>{at[1]}</wp:align>" if isinstance(at[1], str) else f"<wp:posOffset>{round(at[1] * EMU)}</wp:posOffset>") + f"</wp:position{name}>"
        cx, cy, gap = round(self.width * EMU), round(self.height * EMU), round(self.gap * EMU)
        points = self.outline or [(0, 0), (0, 21600), (21600, 21600), (21600, 0), (0, 0)]
        polygon = "".join(f'<wp:{"lineTo" if at else "start"} x="{x}" y="{y}"/>' for at, (x, y) in enumerate(points))
        wrap = {
            "square": f'<wp:wrapSquare wrapText="{self.side}"/>', "topAndBottom": "<wp:wrapTopAndBottom/>", "none": "<wp:wrapNone/>",
            "tight": f'<wp:wrapTight wrapText="{self.side}"><wp:wrapPolygon edited="0">{polygon}</wp:wrapPolygon></wp:wrapTight>',
        }[self.wrap]
        color = COLORS[number]
        shape = f'<a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        if self.kind == "picture":
            graphic = (
                '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr>'
                f'<pic:cNvPr id="{number + 1}" name="Picture {number + 1}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId{number + 10}"/>'
                f"<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr>{shape}</pic:spPr></pic:pic></a:graphicData>")
        else:
            graphic = (
                '<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/>'
                f'<wps:spPr>{shape}<a:solidFill><a:srgbClr val="{color}"/></a:solidFill><a:ln><a:noFill/></a:ln></wps:spPr>'
                '<wps:txbx><w:txbxContent><w:p/></w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData>')
        drawing = (
            f'<w:drawing><wp:anchor distT="0" distB="0" distL="{gap}" distR="{gap}" simplePos="0" relativeHeight="{number + 1}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
            f'<wp:simplePos x="0" y="0"/>{axis("H", self.h)}{axis("V", self.v)}<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
            f'{wrap}<wp:docPr id="{number + 1}" name="Object {number + 1}"/><wp:cNvGraphicFramePr/><a:graphic>{graphic}</a:graphic></wp:anchor></w:drawing>')
        if self.kind != "picture":
            drawing = f'<mc:AlternateContent><mc:Choice Requires="wps">{drawing}</mc:Choice></mc:AlternateContent>'
        return f"<w:r>{drawing}</w:r>"


class Table:
    """A floating table, or one in the text when `x` is None."""

    def __init__(self, columns=2, rows=4, cell=50, x=0, y=0, h="text", v="text", align=None, gap=9):
        self.__dict__.update(columns=columns, rows=rows, cell=cell, x=x, y=y, h=h, v=v, align=align, gap=gap)

    def xml(self, number: int, words: Words) -> str:
        place = ""
        if self.x is not None:
            across = f'w:tblpXSpec="{self.align}"' if self.align else f'w:tblpX="{round(self.x * 20) or 1}"'
            place = f'<w:tblpPr w:leftFromText="{self.gap * 20}" w:rightFromText="{self.gap * 20}" w:vertAnchor="{self.v}" w:horzAnchor="{self.h}" {across} w:tblpY="{round(self.y * 20) or 1}"/>'
        width = self.cell * 20
        cell = lambda: f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="{COLORS[number]}"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:t>T{words.text(1)[:4]}</w:t></w:r></w:p></w:tc>'
        rows = "".join(f'<w:tr>{"".join(cell() for _ in range(self.columns))}</w:tr>' for _ in range(self.rows))
        return (
            f'<w:tbl><w:tblPr>{place}<w:tblW w:w="{width * self.columns}" w:type="dxa"/><w:tblLayout w:type="fixed"/>'
            '<w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>'
            f'<w:tblGrid>{f"""<w:gridCol w:w="{width}"/>""" * self.columns}</w:tblGrid>{rows}</w:tbl>')


class P:
    """A paragraph of `count` words. `at` places things before the word of that number: objects, "column", "tab" or a font size."""

    def __init__(self, count, at=None, align=None, before=0, after=6, line=None, sizes=None):
        self.__dict__.update(count=count, at=at or {}, align=align, before=before, after=after, line=line, sizes=sizes or {})


class Section:
    """`columns`: a number, or the widths with the spaces between, points. `kind`: how it starts."""

    def __init__(self, columns=2, kind="nextPage", space=24):
        self.columns, self.kind, self.space = columns, kind, space

    def places(self) -> list[tuple[float, float]]:
        whole = WIDTH - 2 * MARGIN
        if isinstance(self.columns, int):
            width = (whole - self.space * (self.columns - 1)) / self.columns
            return [(at * (width + self.space), width) for at in range(self.columns)]
        found, x = [], 0
        for at in range(0, len(self.columns), 2):
            found.append((x, self.columns[at]))
            x += self.columns[at] + (self.columns[at + 1] if at + 1 < len(self.columns) else 0)
        return found

    def xml(self) -> str:
        if isinstance(self.columns, int):
            cols = f'<w:cols w:num="{self.columns}" w:space="{self.space * 20}"/>'
        else:
            widths, spaces = self.columns[::2], [*self.columns[1::2], 0]
            cols = f'<w:cols w:num="{len(widths)}" w:equalWidth="0">' + "".join(
                f'<w:col w:w="{w * 20}" w:space="{s * 20}"/>' for w, s in zip(widths, spaces)) + "</w:cols>"
        return (
            f'<w:sectPr><w:type w:val="{self.kind}"/><w:pgSz w:w="{WIDTH * 20}" w:h="{HEIGHT * 20}"/><w:pgMar w:top="{MARGIN * 20}" w:right="{MARGIN * 20}" '
            f'w:bottom="{MARGIN * 20}" w:left="{MARGIN * 20}" w:header="400" w:footer="400" w:gutter="0"/>{cols}</w:sectPr>')


# ---------------------------------------------------------------- the documents

DIAMOND = [(10800, 0), (0, 10800), (10800, 21600), (21600, 10800), (10800, 0)]
text = lambda *counts: [P(count) for count in counts]
CASES: dict[str, list] = {
    "01-equal-first": [Section(2), *text(40), P(90, {0: Obj(100, 80)}), *text(60, 70, 60, 80, 50, 60)],
    "02-equal-second": [Section(2), *text(80, 70, 60), P(120, {0: Obj(100, 80, h=("column", "right"))}), *text(60, 70, 60, 80)],
    "03-both-sides": [Section([330, 24, 150]), *text(30), P(150, {0: Obj(90, 80, h=("column", 120))}), *text(60, 90, 60, 80, 60)],
    "04-tight-second": [Section(2), *text(80, 70, 60), P(120, {0: Obj(110, 110, h=("column", 60), wrap="tight", outline=DIAMOND)}), *text(60, 70, 60, 80)],
    "05-top-bottom-first": [Section(2), *text(40), P(90, {0: Obj(120, 70, h=("column", 30), v=("paragraph", 26), wrap="topAndBottom")}), *text(60, 70, 60, 80, 50)],
    "06-top-bottom-second": [Section(2), *text(80, 70, 60), P(110, {0: Obj(120, 70, h=("column", "center"), v=("paragraph", 40), wrap="topAndBottom")}), *text(60, 70, 60, 80)],
    "07-margin-other-column": [Section(2), P(60, {0: Obj(110, 90, h=("margin", "right"), v=("margin", 100))}), *text(60, 70, 60, 80, 50, 70, 60, 80)],
    "08-page-between": [Section(2), P(60, {0: Obj(140, 90, h=("page", "center"), v=("page", 180))}), *text(60, 70, 60, 80, 50, 70, 60, 80)],
    "09-wider-than-column": [Section(2), *text(50), P(80, {0: Obj(320, 90, v=("paragraph", 14))}), *text(60, 70, 60, 80, 50, 70, 60)],
    "10-wide-top-bottom": [Section(3), *text(30), P(60, {0: Obj(320, 90, v=("paragraph", 14), wrap="topAndBottom")}), *text(60, 70, 60, 80, 50, 70, 60)],
    "11-anchor-after-column-cut": [Section(2), *text(80, 70), P(170, {150: Obj(100, 80)}), *text(60, 70, 60, 80)],
    "12-anchor-after-page-cut": [Section(2), *text(80, 80, 80, 80, 60), P(170, {150: Obj(100, 80, h=("column", "right"))}), *text(60, 70, 60, 80)],
    "13-paragraph-goes-on": [Section(2), *text(80, 70), P(170, {0: Obj(100, 80)}), *text(60, 70, 60, 80)],
    "14-three-columns": [Section(3), P(70, {0: Obj(60, 60)}), *text(50, 50), P(80, {0: Obj(60, 60, h=("column", "right"))}), *text(50, 40), P(90, {0: Obj(90, 60, v=("paragraph", 24), wrap="topAndBottom")}), *text(60, 60, 60)],
    "15-unequal-wide": [Section([320, 24, 160]), *text(40), P(120, {0: Obj(120, 90, h=("column", "right"))}), *text(90, 70, 100, 80, 60, 60)],
    "16-unequal-narrow": [Section([320, 24, 160]), *text(100, 100, 90), P(120, {0: Obj(70, 90)}), *text(60, 70, 60)],
    "17-column-breaks": [Section(3), P(60, {0: Obj(60, 60)}), P(30), P(60, {0: "column", 1: Obj(60, 80, h=("column", "right"))}), *text(30), P(70, {20: "column", 21: Obj(60, 70)}), *text(20)],
    "18-one-to-two": [Section(1), *text(50), P(50, {0: Obj(120, 110, h=("column", "right"))}), Section(2, "continuous"), *text(60, 70, 60, 80, 70, 70, 60)],
    "19-two-to-one": [Section(2), P(70, {0: Obj(100, 80)}), *text(60, 70, 40), Section(1, "continuous"), *text(70, 90, 100)],
    "20-two-to-three": [Section(2), *text(60), P(70, {0: Obj(90, 60, h=("column", "right"))}), *text(40), Section(3, "continuous"), *text(50), P(80, {0: Obj(60, 50)}), *text(60, 50, 60, 50, 60, 70)],
    "21-text-box-second": [Section(2), *text(80, 70, 60), P(110, {0: Obj(110, 70, v=("paragraph", 12), kind="box")}), *text(60, 70, 60, 80)],
    "22-text-box-margin": [Section(3), P(60, {0: Obj(330, 60, h=("margin", "right"), v=("margin", 120), wrap="topAndBottom", kind="box")}), *text(60, 70, 60, 80, 50, 70, 60)],
    "23-table-first": [Section(2), *text(50), Table(), *text(90, 70, 60, 80, 60, 60)],
    "24-table-margin": [Section(2), *text(50), Table(h="margin", v="margin", align="right", y=120), *text(90, 70, 60, 80, 60, 60)],
    "25-two-in-paragraph": [Section(2), *text(40), P(130, {0: Obj(60, 50), 40: Obj(60, 50, h=("column", "right"), v=("paragraph", 80))}), *text(60, 70, 60, 80)],
    "26-sizes-justified": [Section(2), P(60, align="both"), P(100, {0: Obj(90, 90, h=("column", "right"))}, align="both", sizes={20: 16, 24: 10, 50: 14, 60: 10}), P(60, align="both"), P(70, align="both", line=324), *text(60, 70, 60)],
    "27-tabs-beside": [Section(2), *text(40), P(50, {0: Obj(90, 90, h=("column", "right"))}), P(20, {4: "tab", 9: "tab"}), P(16, {3: "tab"}), *text(60, 70, 60, 80, 60)],
    "28-space-and-negative": [Section(2), *text(60), P(80, {0: Obj(80, 60, v=("paragraph", -30))}, before=24), *text(70), P(60, {0: Obj(80, 60, h=("column", 170), v=("paragraph", 10))}, before=18), *text(60, 70, 60)],
    "29-at-the-bottom": [Section(2), *text(80, 80, 45), P(60, {0: Obj(100, 130)}), *text(60, 70, 60, 80)],
    "30-table-in-text": [Section(2), *text(30), P(20, {0: Obj(90, 100, h=("column", "right"))}), Table(columns=2, rows=3, x=None), *text(60, 70, 60, 80, 60, 40)],
    "31-top-bottom-at-end": [Section(2), *text(80, 80, 35), P(70, {0: Obj(140, 90, v=("paragraph", 24), wrap="topAndBottom")}), *text(60, 70, 60, 80)],
    "32-one-side-and-line": [Section(2), *text(40), P(120, {0: Obj(70, 60, h=("column", 60), side="right"), 60: Obj(70, 40, v=("line", 0))}), *text(60, 70, 60, 80)],
    "33-one-goes-on": [Section(1), *text(180, 180, 85), P(60, {0: Obj(100, 130)}), *text(60, 70, 60, 80)],
    "34-one-top-bottom": [Section(1), *text(180, 180, 85), P(120, {0: Obj(100, 130, wrap="topAndBottom", v=("paragraph", 30))}), *text(60, 70, 60, 80)],
    "35-one-second-page": [Section(1), *text(180, 180, 85), P(120, {60: Obj(100, 130)}), *text(60, 70, 60, 80)],
    "36-one-above": [Section(1), *text(60), P(60, {0: Obj(80, 60, v=("paragraph", -30))}, before=24), *text(60)],
    "37-one-both-sides": [Section(1), *text(60), P(60, {0: Obj(180, 160, h=("margin", "center"), v=("margin", 40))}), *text(160, 160, 120)],
    "38-one-two-objects": [Section(1), *text(60), P(160, {0: Obj(80, 60), 60: Obj(100, 60, h=("margin", "right"))}), *text(160, 160, 120)],
    "39-one-tight": [Section(1), *text(60), P(160, {0: Obj(120, 120, h=("column", 150), wrap="tight", outline=DIAMOND)}, align="both"), *text(160, 160, 120)],
    "40-one-sizes": [Section(1), *text(60), P(160, {0: Obj(120, 120)}, align="both"), P(80, sizes={10: 16, 20: 10}), *text(160, 120)],
    "41-one-table-in-text": [Section(1), *text(60), P(20, {0: Obj(120, 120, h=("margin", "right"))}), Table(cell=60, x=None), *text(160, 120)],
}


# ---------------------------------------------------------------- writing

NAMESPACES = " ".join(f'xmlns:{name}="{uri}"' for name, uri in {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main", "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing", "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "pic": "http://schemas.openxmlformats.org/drawingml/2006/picture", "wps": "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
}.items())
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def picture(color: str) -> bytes:
    chunk = lambda name, data: struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    rows = (b"\0" + bytes.fromhex(color) * 8) * 8
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 8, 8, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def write(case: list, path: Path) -> None:
    words, body, number, section = Words(), [], 0, None
    for at, item in enumerate(case):
        if isinstance(item, Section):
            section = item
            continue
        ends = at + 1 < len(case) and isinstance(case[at + 1], Section)
        if isinstance(item, Table):
            body.append(item.xml(number, words))
            number += 1
            continue
        properties = (f'<w:spacing w:before="{item.before * 20}" w:after="{item.after * 20}"' + (f' w:line="{item.line}" w:lineRule="auto"' if item.line else "") + "/>")
        properties += f'<w:jc w:val="{item.align}"/>' if item.align else ""
        properties += section.xml() if ends else ""
        runs, size = [], ""
        list_ = words.text(item.count).split()
        start = 0
        for stop in [*sorted({*item.at, *item.sizes}), item.count]:
            if stop > start:
                runs.append(f'<w:r>{size}<w:t xml:space="preserve">{" ".join(list_[start:stop])}{" " if stop < item.count else ""}</w:t></w:r>')
            start = stop
            if stop in item.sizes:
                size = f'<w:rPr><w:sz w:val="{item.sizes[stop] * 2}"/></w:rPr>'
            thing = item.at.get(stop)
            if isinstance(thing, Obj):
                runs.append(thing.xml(number))
                number += 1
            elif thing == "tab":
                runs.append("<w:r><w:tab/></w:r>")
            elif thing == "column":
                runs.append('<w:r><w:br w:type="column"/></w:r>')
        body.append(f'<w:p><w:pPr>{properties}</w:pPr>{"".join(runs)}</w:p>')
    font = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/>'
    files = {
        "[Content_Types].xml": HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>',
        "_rels/.rels": HEAD + f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{RELS}/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/document.xml": HEAD + f'<w:document {NAMESPACES}><w:body>{"".join(body)}{section.xml()}</w:body></w:document>',
        "word/styles.xml": HEAD + f'<w:styles {NAMESPACES}><w:docDefaults><w:rPrDefault><w:rPr>{font}<w:lang w:val="la-Latn"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>'
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>',
        "word/settings.xml": HEAD + f'<w:settings {NAMESPACES}><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>',
        "word/_rels/document.xml.rels": HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + f'<Relationship Id="rId1" Type="{RELS}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="{RELS}/settings" Target="settings.xml"/>'
        + "".join(f'<Relationship Id="rId{at + 10}" Type="{RELS}/image" Target="media/image{at + 1}.png"/>' for at in range(number)) + "</Relationships>",
        **{f"word/media/image{at + 1}.png": picture(COLORS[at]) for at in range(number)},
    }
    path.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as package:
        for name, data in files.items():
            package.writestr(zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)


# ---------------------------------------------------------------- reading what Word made

def read_pdf(path: Path, sections: list[Section], objects: int) -> dict:
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    from PIL import Image, ImageChops

    lines, boxes = [], []
    starts = sorted({round(MARGIN + x, 1) for section in sections for x, _ in section.places()})
    document = pdfium.PdfDocument(str(path))
    for number, page in enumerate(document, 1):
        words = page.get_textpage()
        x, y = ctypes.c_double(), ctypes.c_double()
        last = word = None
        for index in range(words.count_chars()):
            char = words.get_text_range(index, 1)
            if not char.strip():
                word = None
                continue
            raw.FPDFText_GetCharOrigin(words, index, x, y)
            if word is None:
                word = [number, round(HEIGHT - y.value, 2), round(x.value, 2), ""]
                gap = last is None or abs(word[1] - last[0]) > 2 or word[2] - last[1] > 30 or word[2] < last[1] - 1
                if gap:
                    lines.append(word)
            word[3] += char
            box = words.get_charbox(index)
            last = (word[1], box[2])
        image = page.render(scale=4).to_pil().convert("RGB")
        for at in range(objects):
            color = tuple(bytes.fromhex(COLORS[at]))
            parts = ImageChops.difference(image, Image.new("RGB", image.size, color)).split()
            found = ImageChops.lighter(ImageChops.lighter(parts[0], parts[1]), parts[2]).point(lambda value: 255 if value < 4 else 0).getbbox()
            if found:
                boxes.append([at, number, *(round(value / 4, 2) for value in found)])
        words.close()
        page.close()
    pages = len(document)
    document.close()
    return {
        "pages": pages, "starts": starts, "objects": sorted(boxes),
        "lines": [[page, y, x, word] for page, y, x, word in lines if not word.startswith("T")],
        "cells": [[page, y, x, word] for page, y, x, word in lines if word.startswith("T")],
    }


def dump(data: dict) -> str:
    rows = lambda key: ",\n".join("    " + json.dumps(row) for row in data[key])
    return ('{\n  "pages": %d,\n  "starts": %s,\n' % (data["pages"], json.dumps(data["starts"]))
            + ",\n".join(f'  "{key}": [\n{rows(key)}\n  ]' if data[key] else f'  "{key}": []' for key in ("objects", "cells", "lines")) + "\n}\n")


def measure(wanted: dict[str, list], files: Path, reference: Path) -> None:
    from wordqa.worker import WordWorker

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder, WordWorker() as word:
        for name, case in wanted.items():
            pdf = Path(folder) / f"{name}.pdf"
            word.call("export", path=str(files / f"{name}.docx"), pdf=str(pdf))
            objects = sum(isinstance(item, Table) for item in case) + sum(isinstance(thing, Obj) for item in case if isinstance(item, P) for thing in item.at.values())
            data = read_pdf(pdf, [item for item in case if isinstance(item, Section)], objects)
            reference.mkdir(exist_ok=True)
            (reference / f"{name}.json").write_text(dump(data), encoding="utf-8", newline="\n")
            print(f"{name}: {data['pages']} pages, {len(data['lines'])} lines, objects {data['objects']}", flush=True)


def main() -> None:
    names = sys.argv[1:]
    wanted = {name: case for name, case in CASES.items() if not names or any(name.startswith(prefix) for prefix in names)}
    for name, case in wanted.items():
        write(case, HERE / "files" / f"{name}.docx")
    measure(wanted, HERE / "files", HERE / "reference")


if __name__ == "__main__":
    main()
