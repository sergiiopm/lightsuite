"""Reads a .docx as somebody sees it: the words of each paragraph with the look of each letter, whatever the way it was written.

Styles, defaults, table styles, themes and numbering are worked out here, without the crate that writes the files that are judged. A
paragraph that is large by its style and one that is large by itself are the same thing.
"""
import posixpath
import re
import unicodedata
import zipfile
from collections import Counter
from dataclasses import dataclass, field

from lxml import etree

NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main", "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing", "v": "urn:schemas-microsoft-com:vml",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships", "m": "http://schemas.openxmlformats.org/officeDocument/2006/math",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
}
W, R, M, MC = (f"{{{NS[k]}}}" for k in ("w", "r", "m", "mc"))
OFF = ("0", "false", "off", "none")
ALIKE = {"helvetica": "arial", "arialmt": "arial", "timesnewromanpsmt": "timesnewroman", "times": "timesnewroman", "courier": "couriernew", "symbolmt": "symbol"}
BULLETS = re.compile(r"^[•◦▪●○■□◆◇➢➤✓✔·‣⁃∙\-–—*o§Øüv\uE000-\uF8FF]$")


@dataclass
class Look:
    bold: bool = False
    italic: bool = False
    underline: bool = False
    strike: bool = False
    size: float = 10
    color: str = "000000"
    font: str = ""
    raised: str = ""


@dataclass
class Word:
    text: str
    looks: list
    para: int
    link: str = ""


@dataclass
class Para:
    where: str  # body, box, note
    cell: tuple = ()  # (table, row, column), of the innermost table
    marker: str = ""
    level: int = -1  # of its list
    heading: int = 0
    align: str = "left"
    toc: bool = False
    words: list = field(default_factory=list)  # places in Document.words
    lines: set = field(default_factory=set)  # places of the words that follow a line break written by hand

    @property
    def listed(self):
        return self.level >= 0


@dataclass
class Table:
    rows: int
    cols: int
    merged: set  # (row, column, rows, columns) of the cells that take more than one
    cells: dict  # (row, column) -> text
    lines: bool
    nested: bool = False


@dataclass
class Document:
    words: list = field(default_factory=list)
    paras: list = field(default_factory=list)
    tables: list = field(default_factory=list)
    pictures: list = field(default_factory=list)  # (width, height) in points
    drawings: int = 0  # charts, diagrams and shapes
    header: list = field(default_factory=list)
    footer: list = field(default_factory=list)
    numbered: bool = False  # the number of the page is a field
    sections: list = field(default_factory=list)
    aside: Counter = field(default_factory=Counter)  # words that live in charts, diagrams and equations
    equations: int = 0
    again: set = field(default_factory=set)  # words of the rows that Word repeats on each page


def tidy(text):
    text = unicodedata.normalize("NFKC", text).replace("\u00ad", "").replace("\u2010", "-").replace("\u2011", "-")
    return re.sub(r"[.…_·\-]{4,}|\u200b|\ufeff|[\u200e\u200f\u202a-\u202e\u2066-\u2069]", "", text)


def on(node):
    return node is not None and node.get(W + "val", "1") not in OFF


def number(text, default=0.0):
    try:
        return float(text)
    except (TypeError, ValueError):
        return default


def roman(n):
    out = ""
    for value, letters in ((1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")):
        while n >= value:
            out, n = out + letters, n - value
    return out


def counted(n, kind):
    if kind in ("lowerLetter", "upperLetter"):
        text = chr(97 + (n - 1) % 26) * ((n - 1) // 26 + 1) if n > 0 else ""
        return text.upper() if kind[0] == "u" else text
    if kind in ("lowerRoman", "upperRoman"):
        return roman(n).upper() if kind[0] == "u" else roman(n)
    return f"{n:02d}" if kind == "decimalZero" else "" if kind == "none" else str(n)


class Reader:
    def __init__(self, path, looks=True):
        self.looks = looks  # without them, a book of 5,000 pages takes a tenth of the memory
        with zipfile.ZipFile(path) as package:
            self.parts = {n: package.read(n) for n in package.namelist()}
        rels = self.relations("")
        self.main = next((t for k, t, _ in rels.values() if k == "officeDocument"), "word/document.xml")
        self.rels = self.relations(self.main)
        kinds = {k: t for k, t, _ in self.rels.values()}
        self.styles, self.byname, self.normal = {}, {}, None
        tree = self.tree(kinds.get("styles"))
        self.default = {"rPr": None, "pPr": None}
        if tree is not None:
            for key in self.default:
                self.default[key] = tree.find(f"w:docDefaults/w:{key}Default/w:{key}", NS)
            for style in tree.iterfind("w:style", NS):
                self.styles[style.get(W + "styleId")] = style
                if style.get(W + "default") in ("1", "true") and style.get(W + "type") == "paragraph":
                    self.normal = style.get(W + "styleId")
        self.fonts = {}
        theme = self.tree(kinds.get("theme"))
        if theme is not None:
            for kind in ("major", "minor"):
                face = theme.find(f".//a:{kind}Font/a:latin", NS)
                self.fonts[kind] = face.get("typeface") if face is not None else ""
        self.abstract, self.nums, self.counts, self.begun = {}, {}, {}, set()
        tree = self.tree(kinds.get("numbering"))
        if tree is not None:
            self.abstract = {a.get(W + "abstractNumId"): a for a in tree.iterfind("w:abstractNum", NS)}
            self.nums = {n.get(W + "numId"): n for n in tree.iterfind("w:num", NS)}
        settings = self.tree(kinds.get("settings"))
        self.even = settings is not None and on(settings.find("w:evenAndOddHeaders", NS))
        self.notes = {}
        for kind in ("footnotes", "endnotes"):
            tree = self.tree(kinds.get(kind))
            self.notes[kind] = {} if tree is None else {n.get(W + "id"): n for n in tree}
        self.doc, self.called, self.chains = Document(), {"footnotes": [], "endnotes": []}, {}

    def relations(self, part):
        folder, name = posixpath.split(part)
        tree = self.tree(posixpath.join(folder, "_rels", name + ".rels"))
        out = {}
        for r in tree if tree is not None else []:
            target, outside = r.get("Target"), r.get("TargetMode") == "External"
            if not outside and not target.startswith("#"):
                target = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(folder, target))
            out[r.get("Id")] = (r.get("Type").rsplit("/", 1)[-1], target, outside)
        return out

    def tree(self, name):
        data = self.parts.get(name) if name else None
        return etree.fromstring(data, etree.XMLParser(resolve_entities=False, huge_tree=True)) if data else None

    # ---------------------------------------------------------------- looks

    def chain(self, style):
        """The style and those it is based on, the furthest first."""
        if style not in self.chains:
            out, at = [], style
            while at in self.styles and self.styles[at] not in out:
                out.insert(0, self.styles[at])
                based = self.styles[at].find("w:basedOn", NS)
                at = based.get(W + "val") if based is not None else None
            self.chains[style] = out
        return self.chains[style]

    def apply(self, look, layers, xor=False):
        """The layers of one level, one over another. Between levels of styles bold over bold is not bold, as Word does it."""
        turned = {}
        for rpr in layers:
            if rpr is None:
                continue
            for e in rpr:
                if not isinstance(e.tag, str):
                    continue
                tag, val = e.tag.rsplit("}", 1)[-1], e.get(W + "val")
                if tag in ("b", "i", "caps", "smallCaps", "vanish", "strike", "dstrike"):
                    turned[tag] = on(e)
                elif tag == "u":
                    look["underline"] = val not in OFF and val is not None
                elif tag == "sz":
                    look["size"] = number(val, 20) / 2
                elif tag == "color":
                    look["color"] = "000000" if val in (None, "auto") else val.upper()
                elif tag == "vertAlign":
                    look["raised"] = "" if val == "baseline" else val
                elif tag == "rFonts":
                    themed = e.get(W + "asciiTheme")
                    if themed:
                        look["font"] = self.fonts.get(themed[:5], "")
                    elif e.get(W + "ascii"):
                        look["font"] = e.get(W + "ascii")
                elif tag == "rtl":
                    look["rtl"] = on(e)
        for tag, value in turned.items():
            look[tag] = look.get(tag, False) != value if xor and tag not in ("strike", "dstrike") else value

    def zones(self, tbl, row, col, rows, cols):
        """Which conditional formats of its table style a cell takes, the weakest first."""
        look = tbl.find("w:tblPr/w:tblLook", NS)
        mask = int(look.get(W + "val") or "0", 16) if look is not None else 0x4A0

        def flag(name, bit):
            given = look.get(W + name) if look is not None else None
            return given not in OFF if given is not None else bool(mask & bit)
        first, last, left, right = flag("firstRow", 0x20), flag("lastRow", 0x40), flag("firstColumn", 0x80), flag("lastColumn", 0x100)
        out = ["wholeTable"]
        if not flag("noVBand", 0x400):
            out.append(f"band{1 + (col - left) % 2}Vert")
        if not flag("noHBand", 0x200) and not (first and row == 0):
            out.append(f"band{1 + (row - first) % 2}Horz")
        out += ["firstCol"] * (left and col == 0) + ["lastCol"] * (right and col == cols - 1)
        return out + ["firstRow"] * (first and row == 0) + ["lastRow"] * (last and row == rows - 1)

    def look(self, rpr, pstyle, table):
        look = {"size": 10.0, "color": "000000", "font": "Times New Roman", "underline": False, "raised": ""}
        self.apply(look, [self.default["rPr"]])
        self.apply(look, table)
        self.apply(look, [s.find("w:rPr", NS) for s in self.chain(pstyle)], xor=False)
        chosen = rpr.find("w:rStyle", NS) if rpr is not None else None
        if chosen is not None:
            self.apply(look, [s.find("w:rPr", NS) for s in self.chain(chosen.get(W + "val"))], xor=True)
        self.apply(look, [rpr])
        return look

    # ---------------------------------------------------------------- lists

    def level(self, num, at):
        node = self.nums.get(num)
        if node is None:
            return None, None, None
        link = node.find("w:abstractNumId", NS)
        abstract = self.abstract.get(link.get(W + "val")) if link is not None else None
        if abstract is None:
            return None, None, None
        styled = abstract.find("w:numStyleLink", NS)
        if styled is not None and styled.get(W + "val") in self.styles:
            other = self.styles[styled.get(W + "val")].find("w:pPr/w:numPr/w:numId", NS)
            if other is not None and other.get(W + "val") != num:
                return self.level(other.get(W + "val"), at)
        over = node.find(f"w:lvlOverride[@w:ilvl='{at}']", NS)
        start = over.find("w:startOverride", NS) if over is not None else None
        lvl = over.find("w:lvl", NS) if over is not None else None
        lvl = lvl if lvl is not None else abstract.find(f"w:lvl[@w:ilvl='{at}']", NS)
        return lvl, start, abstract.get(W + "abstractNumId")

    def mark(self, ppr, style):
        """The number or bullet of a paragraph, and its level."""
        num = at = None
        layers = [s.find("w:pPr", NS) for s in self.chain(style)] + [ppr]
        for layer in layers:
            node = layer.find("w:numPr", NS) if layer is not None else None
            if node is not None:
                a, b = node.find("w:numId", NS), node.find("w:ilvl", NS)
                num = a.get(W + "val") if a is not None else num
                at = int(b.get(W + "val")) if b is not None else at
        if num in (None, "0"):
            return "", -1
        if at is None:
            at = 0
            for n in range(9):  # a style can be tied to a level of its list
                lvl = self.level(num, n)[0]
                tied = lvl.find("w:pStyle", NS) if lvl is not None else None
                if tied is not None and tied.get(W + "val") == style:
                    at = n
        lvl, _, owner = self.level(num, at)
        if lvl is None:
            return "", -1
        counts = self.counts.setdefault(owner, {})
        kinds = {}
        for n in range(at + 1):
            one, over, _ = self.level(num, n)
            begin = one.find("w:start", NS) if one is not None else None
            begin = int(number(over.get(W + "val") if over is not None else begin.get(W + "val") if begin is not None else 1, 1))
            if over is not None and (num, n) not in self.begun:
                self.begun.add((num, n))
                counts.pop(n, None)
            fmt = one.find("w:numFmt", NS) if one is not None else None
            kinds[n] = fmt.get(W + "val") if fmt is not None else "decimal"
            if n == at:
                counts[n] = counts.get(n, begin - 1) + 1
            else:
                counts.setdefault(n, begin)
        for n in [n for n in counts if n > at]:
            del counts[n]
        text = lvl.find("w:lvlText", NS)
        text = text.get(W + "val") or "" if text is not None else ""
        if kinds[at] == "bullet":
            return "•", at
        legal = on(lvl.find("w:isLgl", NS))
        return re.sub(r"%(\d)", lambda m: counted(counts.get(int(m[1]) - 1, 1), "decimal" if legal else kinds.get(int(m[1]) - 1, "decimal")), text), at

    # ---------------------------------------------------------------- text

    def inside(self, node):
        """The children, without what was deleted and with one of each pair of alternatives."""
        for e in node:
            if not isinstance(e.tag, str) or e.tag in (W + "del", W + "moveFrom", MC + "Fallback"):
                continue
            if e.tag in (MC + "AlternateContent", MC + "Choice", W + "ins", W + "moveTo", W + "sdt", W + "sdtContent", W + "smartTag", W + "customXml", W + "fldSimple", W + "dir", W + "bdo"):
                yield from self.inside(e)
            else:
                yield e

    def blocks(self, node, where, cell=(), zone=(), out=None):
        for e in self.inside(node):
            if e.tag == W + "p":
                self.paragraph(e, where, cell, zone, out)
            elif e.tag == W + "tbl":
                self.table(e, where, bool(cell), out)
            elif e.tag == W + "sectPr" and where == "body":
                self.section(e)

    def paragraph(self, p, where, cell, zone, out=None):
        ppr = p.find("w:pPr", NS)
        style = ppr.find("w:pStyle", NS) if ppr is not None else None
        style = style.get(W + "val") if style is not None else self.normal
        para = Para(where, cell)
        for layer in [self.default["pPr"], *(s.find("w:pPr", NS) for s in self.chain(style)), ppr]:
            if layer is not None:
                jc, outline = layer.find("w:jc", NS), layer.find("w:outlineLvl", NS)
                if jc is not None:
                    para.align = {"start": "left", "end": "right", "distribute": "both"}.get(jc.get(W + "val"), jc.get(W + "val"))
                if outline is not None:
                    level = int(outline.get(W + "val"))
                    para.heading = level + 1 if level < 9 else 0
        for s in self.chain(style):
            name = s.find("w:name", NS).get(W + "val").lower() if s.find("w:name", NS) is not None else ""
            found = re.fullmatch(r"heading (\d)", name)
            if found:
                para.heading = int(found[1])
            if name == "title":
                para.heading = -1
            para.toc = para.toc or name.startswith("toc") or name == "table of figures"
        marker, para.level = self.mark(ppr, style)
        para.marker = marker
        at = len(self.doc.paras)
        if out is None:
            self.doc.paras.append(para)
        frame = ppr.find("w:framePr", NS) if ppr is not None else None
        cap, self.cap = self.cap, ""  # the large first letter is a paragraph of its own, and belongs to the next one
        letters, fields, boxes = [(c, None, "") for c in cap], [], []  # (letter, look, link), or a line break as "\v"
        plain = self.look(None, style, zone)
        if marker and marker != "•":
            letters[:0] = [(c, None, "") for c in marker + " "]

        def add(text, look, link):
            if look.get("vanish"):
                return
            if look.get("caps") or look.get("smallCaps"):
                text = "".join(c.upper() if len(c.upper()) == 1 else c for c in text)
            shown = Look(look.get("b", False), look.get("i", False), look["underline"], look.get("strike", False) or look.get("dstrike", False), look["size"], look["color"], look["font"], look["raised"])
            if look.get("rtl"):
                shown = None
            letters.extend((c, shown, link) for c in text)

        def run(r, link):
            look = self.look(r.find("w:rPr", NS), style, zone)
            for e in self.inside(r):
                tag = e.tag
                if tag == W + "fldChar":
                    kind = e.get(W + "fldCharType")
                    if kind == "begin":
                        fields.append(["", False])
                    elif kind == "separate" and fields:
                        fields[-1][1] = True
                    elif kind == "end" and fields:
                        fields.pop()
                    continue
                if tag == W + "instrText":
                    if fields:
                        fields[-1][0] += e.text or ""
                        self.doc.numbered |= bool(re.match(r"\s*PAGE\b", fields[-1][0])) and out is not None
                    continue
                if any(not shown for _, shown in fields):
                    continue
                for code, _ in fields:
                    found = re.match(r'\s*HYPERLINK\s+(\\l\s+)?"([^"]*)"', code)
                    if found:
                        link = ("#" if found[1] else "") + found[2]
                if tag == W + "t":
                    add(e.text or "", look, link)
                elif tag in (W + "tab", W + "ptab"):
                    letters.append((" ", None, ""))
                elif tag in (W + "br", W + "cr"):
                    letters.append(("\v", None, ""))
                elif tag == W + "noBreakHyphen":
                    add("-", look, link)
                elif tag == W + "sym":
                    add(chr(int(e.get(W + "char"), 16)), look, link)
                elif tag in (W + "footnoteReference", W + "endnoteReference"):
                    kind = tag[len(W):-len("Reference")] + "s"
                    byhand = e.get(W + "customMarkFollows", "0") not in OFF
                    n = 1 + sum(not hand for _, hand in self.called[kind])
                    self.called[kind].append((e.get(W + "id"), byhand))
                    if byhand:
                        continue
                    add(str(n) if kind == "footnotes" else roman(n), look, link)
                elif tag in (W + "footnoteRef", W + "endnoteRef"):
                    add(self.note, look, link)
                elif tag in (W + "drawing", W + "pict", W + "object"):
                    self.drawing(e, boxes)

        def walk(node, link):
            for e in self.inside(node):
                if e.tag == W + "r":
                    run(e, link)
                elif e.tag == W + "hyperlink":
                    target = self.rels.get(e.get(R + "id"), ("", "", True))[1]
                    walk(e, target or "#" + (e.get(W + "anchor") or ""))
                elif e.tag in (M + "oMath", M + "oMathPara"):
                    self.doc.equations += len(list(e.iter(M + "oMath"))) if e.tag == M + "oMathPara" else 1
                    self.doc.aside.update(re.findall(r"\w+", tidy("".join(t.text or "" for t in e.iter(M + "t")))))
                    letters.append((" ", None, ""))
        for simple in p.iter(W + "fldSimple"):
            self.doc.numbered |= bool(re.match(r"\s*PAGE\b", simple.get(W + "instr") or "")) and out is not None
        walk(p, "")
        if frame is not None and frame.get(W + "dropCap", "none") != "none" and out is None:
            self.cap, letters = "".join(c for c, _, _ in letters if c > " "), []
        self.words(letters, para, at, out)
        for box in boxes:
            self.blocks(box, "box", (), (), out)
        section = ppr.find("w:sectPr", NS) if ppr is not None else None
        if section is not None and where == "body":
            self.section(section)
        return plain

    def words(self, letters, para, at, out):
        text, looks, link, broken = "", [], "", False

        def close():
            nonlocal text, looks, link, broken
            clean = tidy(text)
            if clean and not (BULLETS.match(clean) and not para.words):
                if len(clean) != len(looks):
                    looks = (looks + [looks[-1]] * len(clean))[:len(clean)]
                if out is not None:
                    out.append(clean)
                else:
                    para.words.append(len(self.doc.words))
                    if broken:
                        para.lines.add(len(self.doc.words))
                    self.doc.words.append(Word(clean, looks if self.looks else None, at, link))
                broken = False
            elif clean and out is None and not para.words and not para.listed:
                para.marker = "typed " + clean
            text, looks, link = "", [], ""
        for c, look, to in letters:
            if c == "\v":
                close()
                broken = True
            elif c.isspace():
                close()
            else:
                text, link = text + c, link or to
                looks.append(look)
        close()

    def drawing(self, node, boxes):
        size = node.find(".//wp:extent", NS)
        kind = node.find(".//a:graphicData", NS)
        kind = kind.get("uri").rsplit("/", 1)[-1] if kind is not None else ""
        if kind in ("chart", "diagram", "chartex"):
            self.doc.drawings += 1
            for e in node.iter():
                for value in (e.get(R + "id"), e.get(R + "dm")):
                    part = self.rels.get(value, ("", "", True))
                    tree = self.tree(part[1]) if not part[2] else None
                    if tree is not None:
                        for text in tree.iter("{http://schemas.openxmlformats.org/drawingml/2006/chart}v", "{%s}t" % NS["a"]):
                            self.doc.aside.update(tidy(text.text or "").split())
            return
        found = list(node.iter("{%s}txbxContent" % NS["w"]))
        boxes += [b for b in found if not any(a.tag == MC + "Fallback" for a in b.iterancestors())]
        if node.find(".//a:blip", NS) is not None:
            if size is not None:
                self.doc.pictures.append((number(size.get("cx")) / 12700, number(size.get("cy")) / 12700))
        elif node.find(".//v:imagedata", NS) is not None:
            shape = node.find(".//v:imagedata", NS).getparent().get("style") or ""
            sides = [number(m[1]) for m in (re.search(rf"(?:^|;)\s*{s}:([\d.]+)pt", shape) for s in ("width", "height")) if m]
            self.doc.pictures.append(tuple(sides) if len(sides) == 2 else (0, 0))
        else:
            self.doc.drawings += 1
            for path in node.iter("{%s}textpath" % NS["v"]):
                self.doc.aside.update(tidy(path.get("string") or "").split())

    def table(self, tbl, where, nested, out):
        rows = [e for e in self.inside(tbl) if e.tag == W + "tr"]
        rows = [r for r in rows if r.find("w:trPr/w:del", NS) is None]
        grid, edges = [], {0}
        for row in rows:
            before = row.find("w:trPr/w:gridBefore", NS)
            at, line = int(before.get(W + "val")) if before is not None else 0, []
            edges.add(at)
            for cell in (e for e in self.inside(row) if e.tag == W + "tc"):
                span = cell.find("w:tcPr/w:gridSpan", NS)
                span = int(span.get(W + "val")) if span is not None else 1
                line.append((at, span, cell))
                at += span
                edges.add(at)
            grid.append(line)
        real = {edge: n for n, edge in enumerate(sorted(edges))}
        cols = len(edges) - 1
        style = tbl.find("w:tblPr/w:tblStyle", NS)
        chain = self.chain(style.get(W + "val")) if style is not None else []
        borders = [b for b in [tbl.find("w:tblPr/w:tblBorders", NS), *(s.find("w:tblPr/w:tblBorders", NS) for s in reversed(chain))] if b is not None][:1]
        borders += [b for b in tbl.iterfind("w:tr/w:tc/w:tcPr/w:tcBorders", NS)]
        lines = any(e.get(W + "val") not in ("nil", "none", None) for b in borders for e in b)
        table, me = Table(len(rows), cols, set(), {}, lines, nested), len(self.doc.tables)
        if out is None:
            self.doc.tables.append(table)
        heads = [on(row.find("w:trPr/w:tblHeader", NS)) for row in rows]
        open_, spans = {}, {}
        for r, line in enumerate(grid):
            for at, span, cell in line:
                c, wide = real[at], real[at + span] - real[at]
                merge = cell.find("w:tcPr/w:vMerge", NS)
                if merge is not None and merge.get(W + "val", "continue") == "continue" and c in open_:
                    spans[open_[c]][0] += 1
                    continue
                spans[r, c] = [1, wide]
                open_.pop(c, None)
                if merge is not None:
                    open_[c] = (r, c)
                began = len(self.doc.paras)
                zones = self.zones(tbl, r, c, len(rows), cols)
                layers = [s.find("w:rPr", NS) for s in chain]
                for zone in zones:
                    layers += [z.find("w:rPr", NS) for s in chain for z in s.iterfind(f"w:tblStylePr[@w:type='{zone}']", NS)]
                self.blocks(cell, where, (me, r, c), layers, out)
                own = [p for p in self.doc.paras[began:] if p.cell == (me, r, c)]
                table.cells[r, c] = " ".join(self.doc.words[w].text for p in own for w in p.words)
        self.doc.again.update(w for (r, _), text in table.cells.items() if heads[r] for w in text.split())
        table.merged = {(r, c, high, wide) for (r, c), (high, wide) in spans.items() if high > 1 or wide > 1}

    def section(self, sect):
        size, margins, cols = sect.find("w:pgSz", NS), sect.find("w:pgMar", NS), sect.find("w:cols", NS)
        read = lambda node, name: number(node.get(W + name)) / 20 if node is not None else 0
        count = int(number(cols.get(W + "num"), 1)) if cols is not None else 1
        self.doc.sections.append(dict(width=read(size, "w"), height=read(size, "h"), cols=count, **{s: read(margins, s) for s in ("left", "right", "top", "bottom")}))
        first = on(sect.find("w:titlePg", NS))
        for kind, target in (("header", self.doc.header), ("footer", self.doc.footer)):
            for ref in sect.iterfind(f"w:{kind}Reference", NS):
                which = ref.get(W + "type", "default")
                if which == "first" and not first or which == "even" and not self.even:
                    continue
                part = self.rels.get(ref.get(R + "id"), ("", "", True))[1]
                tree = self.tree(part)
                if tree is not None:
                    mine, self.rels = self.rels, self.relations(part)
                    out = []
                    self.blocks(tree, kind, out=out)
                    self.rels = mine
                    target.append(out)

    def read(self):
        self.note = self.cap = ""
        self.blocks(self.tree(self.main).find("w:body", NS), "body")
        for kind in ("footnotes", "endnotes"):
            n = 0
            for key, byhand in list(self.called[kind]):
                n += not byhand
                self.note = "" if byhand else str(n) if kind == "footnotes" else roman(n)
                if key in self.notes[kind]:
                    mine, self.rels = self.rels, self.relations(f"word/{kind}.xml")
                    self.blocks(self.notes[kind][key], "note")
                    self.rels = mine
        return self.doc


def read(path, looks=True):
    return Reader(path, looks).read()


def family(name):
    plain = re.sub(r"[^a-z0-9]", "", re.sub(r"^[A-Z]{6}\+", "", name or "").lower())
    return ALIKE.get(plain, plain)
