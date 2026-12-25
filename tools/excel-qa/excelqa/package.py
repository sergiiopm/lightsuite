"""Reads an .xlsx into a flat view that two files can be compared by.

Everything that is only an address inside the file is replaced by what it points to:
shared strings, styles, differential formats and relationship ids. Two files that mean the
same give the same view even when Excel numbered things differently.
"""

from __future__ import annotations

import posixpath
import re
import zipfile
from pathlib import Path

from lxml import etree

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
# Bookkeeping that changes on every save or that only speeds up loading.
IGNORED_ATTRIBUTES = re.compile(r"^(\{[^}]*revision[^}]*\}.*|\{[^}]*2009/9/ac\}dyDescent|spans|aca|vm)$")
IGNORED_PARTS = ("xl/calcChain.xml", "docProps/")
IGNORED_ELEMENTS = {"absPath", "revisionPtr", "calcPr", "fileVersion", "dimension"}


def local(tag) -> str:
    return etree.QName(tag).localname if isinstance(tag, str) else ""


class Book:
    def __init__(self, path: Path) -> None:
        with zipfile.ZipFile(path) as package:
            self.parts = {name: package.read(name) for name in package.namelist()}
        self.trees: dict[str, etree._Element] = {}
        self.view: dict[str, str] = {}
        self.visited: set[str] = set()
        self.workbook = next(self.targets("", "officeDocument"))
        rels = self.rels(self.workbook)
        self.strings = self._strings(rels)
        self.styles = self._styles(rels)
        self._read()

    def tree(self, part: str):
        if part not in self.trees:
            parser = etree.XMLParser(remove_blank_text=False, huge_tree=True, recover=part.endswith(".vml"))
            self.trees[part] = etree.fromstring(self.parts[part], parser)
        return self.trees[part]

    def rels(self, part: str) -> dict[str, tuple[str, str, bool]]:
        folder, name = posixpath.split(part)
        path = posixpath.join(folder, "_rels", f"{name}.rels")
        out = {}
        if path in self.parts:
            for rel in self.tree(path):
                external = rel.get("TargetMode") == "External"
                target = rel.get("Target")
                if not external:
                    target = posixpath.normpath(posixpath.join("/" + folder, target)).lstrip("/")
                out[rel.get("Id")] = (rel.get("Type").rsplit("/", 1)[-1], target, external)
        return out

    def targets(self, part: str, kind: str):
        return (target for k, target, _ in self.rels(part).values() if k == kind)

    def _strings(self, rels) -> list[str]:
        part = next((t for k, t, _ in rels.values() if k == "sharedStrings"), None)
        return [self.text_of(si) for si in self.tree(part)] if part else []

    def text_of(self, si) -> str:
        runs = si.findall(f"{MAIN}r")
        if runs or si.find(f"{MAIN}phoneticPr") is not None and si.find(f"{MAIN}rPh") is not None:
            return "rich:" + "".join(self.lines(child, {}) for child in si if local(child.tag) != "phoneticPr")
        return "".join(t.text or "" for t in si.findall(f"{MAIN}t"))

    def _styles(self, rels) -> dict[str, list[str]]:
        part = next((t for k, t, _ in rels.values() if k == "styles"), None)
        if not part:
            return {"xf": [], "dxf": []}
        root = self.tree(part)
        section = lambda name: list(root.find(f"{MAIN}{name}") if root.find(f"{MAIN}{name}") is not None else [])
        flat = lambda element: self.lines(element, {})
        formats = {f.get("numFmtId"): f.get("formatCode") for f in section("numFmts")}
        pools = {"fontId": [flat(e) for e in section("fonts")], "fillId": [flat(e) for e in section("fills")], "borderId": [flat(e) for e in section("borders")]}
        names = {s.get("xfId"): s.get("name") for s in section("cellStyles")}

        def describe(xf, named: bool) -> str:
            out = [formats.get(xf.get("numFmtId"), xf.get("numFmtId"))]
            out += [pool[int(xf.get(key, 0))] for key, pool in pools.items()]
            out += [f"quote={xf.get('quotePrefix')}"] + [flat(child) for child in xf if local(child.tag) != "extLst"]
            if named:
                out.append(f"style={names.get(xf.get('xfId', '0'))}")
            return " | ".join(str(part).replace("\n", " ") for part in out)

        self.view["styles/named"] = "\n".join(
            sorted(f"{names.get(str(i))}: {describe(xf, False)}" for i, xf in enumerate(section("cellStyleXfs")) if str(i) in names)
        )
        for name in ("tableStyles", "colors", "extLst"):
            for element in root.findall(f"{MAIN}{name}"):
                self.view[f"styles/{name}"] = self.lines(element, {})
        return {"xf": [describe(xf, True) for xf in section("cellXfs")], "dxf": [flat(e).replace("\n", " ") for e in section("dxfs")]}

    def lines(self, element, rels: dict, depth: int = 0) -> str:
        """One line per element, without ids that mean nothing outside this file."""
        name = local(element.tag)
        if not name or name in IGNORED_ELEMENTS:
            return ""
        attributes = []
        for key, value in sorted(element.attrib.items()):
            if IGNORED_ATTRIBUTES.match(key):
                continue
            short = local(key)
            if key.startswith(REL) and value in rels:
                kind, target, external = rels[value]
                value = target if external else f"->{kind}"
            elif short in ("dxfId", "headerRowDxfId", "dataDxfId", "totalsRowDxfId", "headerRowBorderDxfId", "tableBorderDxfId", "totalsRowBorderDxfId") and hasattr(self, "styles"):
                pool = self.styles["dxf"]
                value = pool[int(value)] if int(value) < len(pool) else f"missing {value}"
            elif short == "s" and name == "style" or short == "style" and name == "col":
                value = self.styles["xf"][int(value)]
            attributes.append(f"{short}={value}")
        text = (element.text or "").strip() if len(element) else (element.text or "")
        if name in ("f", "formula", "sqref", "formula1", "formula2") or not text.strip():
            text = text.strip()
        out = "  " * depth + " ".join([name, *attributes]) + (f": {text}" if text else "") + "\n"
        return out + "".join(self.lines(child, rels, depth + 1) for child in element if isinstance(child.tag, str))

    def _read(self) -> None:
        rels = self.rels(self.workbook)
        root = self.tree(self.workbook)
        self.visited.add(self.workbook)
        names = [s.get("name") for s in root.find(f"{MAIN}sheets")]
        for child in root:
            name = local(child.tag)
            if name == "definedNames":
                for item in child:
                    scope = f"{names[int(item.get('localSheetId'))]}!" if item.get("localSheetId") else ""
                    rest = {k: v for k, v in item.attrib.items() if k not in ("name", "localSheetId")}
                    self.view[f"names/{scope}{item.get('name')}"] = f"{item.text} {rest or ''}".strip()
            elif name == "sheets":
                self.view["workbook/sheets"] = "\n".join(f"{s.get('name')} {s.get('state', 'visible')}" for s in child)
            elif (text := self.lines(child, rels)) and name != "AlternateContent":  # the folder it was saved in
                self.view[f"workbook/{name}"] = self.view.get(f"workbook/{name}", "") + text
        for sheet in root.find(f"{MAIN}sheets"):
            kind, part, _ = rels[sheet.get(f"{REL}id")]
            self.sheet(sheet.get("name"), part) if kind == "worksheet" else self.part(f"{sheet.get('name')}/{kind}", part)
        counters: dict[str, int] = {}
        for kind, part, external in rels.values():
            if kind not in ("worksheet", "chartsheet", "styles", "sharedStrings", "calcChain") and not external:
                counters[kind] = counters.get(kind, 0) + 1
                self.part(f"workbook/{kind}{counters[kind]}", part)

    def part(self, key: str, part: str) -> None:
        """A part and, below it, those it points to, in the order it mentions them."""
        if part in self.visited or part.startswith(IGNORED_PARTS):
            return
        self.visited.add(part)
        if part not in self.parts:
            self.view[key] = "MISSING PART"
            return
        rels = self.rels(part)
        if part.endswith((".xml", ".vml")):
            text = self.lines(self.tree(part), rels)
            self.view[key] = re.sub(r"\{[0-9A-F]{8}-[0-9A-F-]{27}\}", "{guid}", text)
            order = self.parts[part].decode("utf-8", "replace")
            used = sorted(rels, key=lambda i: (order.find(f'"{i}"') % (1 << 40), i))
        else:
            self.view[key] = f"{len(self.parts[part])} bytes, {hash_of(self.parts[part])}" if "printerSettings" not in part else "printer"
            used = list(rels)
        self.follow(key, [rels[i] for i in used])

    def follow(self, key: str, rels) -> None:
        counters: dict[str, int] = {}
        for kind, target, external in rels:
            if not external:
                counters[kind] = counters.get(kind, 0) + 1
                self.part(f"{key}/{kind}{counters[kind]}", target)

    def sheet(self, name: str, part: str) -> None:
        self.visited.add(part)
        rels = self.rels(part)
        root = self.tree(part)
        for key, value in root.attrib.items():
            if "Ignorable" not in key and not IGNORED_ATTRIBUTES.match(key):
                self.view[f"{name}/{local(key)}"] = value
        conditional = []
        for child in root:
            tag = local(child.tag)
            if tag == "sheetData":
                self.cells(name, child)
            elif tag == "conditionalFormatting":
                conditional.append(self.lines(child, rels))
            elif tag == "cols":
                self.columns(name, child)
            elif text := self.lines(child, rels):
                self.view[f"{name}/{tag}"] = self.view.get(f"{name}/{tag}", "") + text
        if conditional:
            self.view[f"{name}/conditionalFormatting"] = "".join(sorted(conditional))
        order = self.parts[part].decode("utf-8", "replace")
        used = sorted(rels, key=lambda i: (order.find(f'"{i}"') % (1 << 40), i))
        self.follow(name, [rels[i] for i in used])

    def columns(self, name: str, cols) -> None:
        """One entry per column, so that a different split into ranges does not show."""
        for col in cols:
            first, last = int(col.get("min")), int(col.get("max"))
            rest = {k: v for k, v in sorted(col.attrib.items()) if k not in ("min", "max", "style", "bestFit")}
            if col.get("style"):
                rest["style"] = self.styles["xf"][int(col.get("style"))]
            for index in range(first, min(last, first + 40) + 1):
                self.view[f"{name}/col {index}"] = str(rest)

    def cells(self, name: str, data) -> None:
        default = self.styles["xf"][0] if self.styles["xf"] else ""
        shared: dict[str, tuple[str, str]] = {}
        for row in data:
            attributes = {k: v for k, v in sorted(row.attrib.items()) if not IGNORED_ATTRIBUTES.match(k) and k not in ("r", "s")}
            if row.get("s") and row.get("customFormat") == "1":
                attributes["style"] = self.styles["xf"][int(row.get("s"))]
            if attributes:
                self.view[f"{name}/row {row.get('r')}"] = str(attributes)
            for cell in row:
                ref, kind = cell.get("r"), cell.get("t", "n")
                value = cell.find(f"{MAIN}v")
                text = value.text or "" if value is not None else ""
                if kind == "s":
                    text, kind = self.strings[int(text)], "str"
                elif kind == "inlineStr":
                    text, kind = self.text_of(cell.find(f"{MAIN}is")), "str"
                elif kind == "n" and text:
                    text = f"{float(text):.13g}"
                formula = cell.find(f"{MAIN}f")
                if formula is not None:
                    extra = {k: v for k, v in formula.attrib.items() if k not in ("si", "ca", "aca", "t") or v == "array"}
                    body = formula.text or ""
                    if formula.get("t") == "shared":
                        extra.pop("ref", None)
                        if body:
                            shared[formula.get("si")] = (ref, body)
                        else:
                            origin, master = shared[formula.get("si")]
                            body = shift(master, origin, ref)
                    self.view[f"{name}/{ref} formula"] = f"={body} {extra or ''}".strip()
                if text or value is not None:
                    self.view[f"{name}/{ref} value"] = f"{kind}:{text}"
                if cell.get("cm"):
                    self.view[f"{name}/{ref} dynamic"] = "yes"
                style = self.styles["xf"][int(cell.get("s", 0))] if self.styles["xf"] else ""
                if style != default:
                    self.view[f"{name}/{ref} style"] = style


def hash_of(data: bytes) -> str:
    import hashlib

    return hashlib.sha1(data).hexdigest()[:10]


def split_ref(ref: str) -> tuple[int, int]:
    letters, digits = re.fullmatch(r"([A-Z]+)(\d+)", ref).groups()
    column = 0
    for letter in letters:
        column = column * 26 + ord(letter) - 64
    return int(digits), column


def letters_of(column: int) -> str:
    out = ""
    while column:
        column, rest = divmod(column - 1, 26)
        out = chr(65 + rest) + out
    return out


def shift(formula: str, origin: str, ref: str) -> str:
    """A shared formula as seen from another cell of its group."""
    (r0, c0), (r1, c1) = split_ref(origin), split_ref(ref)

    def move(match: re.Match) -> str:
        if match.group("skip"):
            return match.group(0)
        column, row = match.group("col"), match.group("row")
        if not match.group("dc"):
            column = letters_of(split_ref(column + "1")[1] + c1 - c0)
        if not match.group("dr"):
            row = str(int(row) + r1 - r0)
        return f"{match.group('dc')}{column}{match.group('dr')}{row}"

    pattern = r"(?P<skip>\"[^\"]*\"|'[^']*'!?|\[[^\]]*\]|[A-Za-z_\\][\w.]*(?=\()|[A-Za-z_][\w.]*_[\w.]*)|(?<![\w.$])(?P<dc>\$?)(?P<col>[A-Z]{1,3})(?P<dr>\$?)(?P<row>\d+)(?![\w(])"
    return re.sub(pattern, move, formula)


def compare(before: Book, after: Book) -> list[tuple[str, str, str]]:
    """(key, before, after) of everything that differs. Texts are cut to the lines that differ."""
    out = []
    for key in sorted(before.view.keys() | after.view.keys()):
        a, b = before.view.get(key, ""), after.view.get(key, "")
        if a != b:
            left, right = a.splitlines(), b.splitlines()
            out.append((key, "\n".join(x for x in left if x not in right), "\n".join(x for x in right if x not in left)))
    return out
