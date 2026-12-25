"""Checks on .docx packages that need no Word: structural diff and lint."""

from __future__ import annotations

import posixpath
import re
import zipfile
from collections import Counter
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from pathlib import Path

from lxml import etree

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
MC = "http://schemas.openxmlformats.org/markup-compatibility/2006"
PREFIXES = {
    W: "w", R: "r", MC: "mc",
    "http://schemas.microsoft.com/office/word/2010/wordml": "w14",
    "http://schemas.microsoft.com/office/word/2012/wordml": "w15",
    "http://schemas.microsoft.com/office/word/2023/wordml/word16du": "w16du",
    "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing": "wp14",
    "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
    "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "wp",
    "http://schemas.openxmlformats.org/drawingml/2006/picture": "pic",
    "http://schemas.openxmlformats.org/officeDocument/2006/math": "m",
    "urn:schemas-microsoft-com:vml": "v",
    "urn:schemas-microsoft-com:office:office": "o",
    "http://www.w3.org/XML/1998/namespace": "xml",
}
PARSER = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True)
# Written by Word as caches or editing traces; they carry no content.
NOISE = {f"{{{W}}}{n}" for n in ("proofErr", "lastRenderedPageBreak", "rsid", "rsids")}
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
SPACED = {"w:t", "w:delText", "w:instrText", "w:delInstrText"}
TRUE = {"1", "true", "on"}
TOGGLES = {f"{{{W}}}{n}" for n in (
    "b bCs i iCs caps smallCaps strike dstrike vanish outline shadow emboss imprint keepNext keepLines pageBreakBefore "
    "widowControl contextualSpacing cantSplit tblHeader titlePg trackRevisions evenAndOddHeaders rtl bidi noProof").split()}


def short(tag: str) -> str:
    match = re.match(r"\{(.*)\}(.*)", tag)
    if not match:
        return tag
    return f"{PREFIXES.get(match.group(1), match.group(1).rsplit('/', 1)[-1])}:{match.group(2)}"


def read(path: Path) -> dict[str, bytes]:
    with zipfile.ZipFile(path) as package:
        return {name: package.read(name) for name in package.namelist() if not name.endswith("/")}


def parse(data: bytes):
    return etree.fromstring(data, PARSER)


def body_paragraph_count(path: Path) -> int:
    """Body paragraphs in document order, text boxes excluded."""
    root = parse(read(path)["word/document.xml"])
    inside = f"{{{W}}}txbxContent"
    return sum(1 for p in root.iter(f"{{{W}}}p") if next(p.iterancestors(inside), None) is None)


# Normal form ------------------------------------------------------------------
@dataclass(eq=False)
class Node:
    tag: str
    attrs: tuple
    text: str
    children: list["Node"] = field(default_factory=list)
    key: int = 0

    def seal(self) -> "Node":
        self.key = hash((self.tag, self.attrs, self.text, tuple(c.key for c in self.children)))
        return self


def normalise(element, ignore: frozenset = frozenset()) -> Node:
    """Equivalent XML gives equal nodes: revision-save ids, caches, attribute
    order, prefixes, toggle spellings and the way text is cut into runs.

    `ignore` holds attribute names to drop. Dropping them here, not from the
    result, matters: a changed id would make every paragraph look changed and
    the diff would then pair the wrong ones.
    """
    attrs = []
    for name, value in element.attrib.items():
        if name.startswith(f"{{{W}}}rsid") or name == f"{{{MC}}}Ignorable" or name.endswith("}space"):
            continue
        if element.tag in TOGGLES and name == f"{{{W}}}val":
            if value in TRUE:
                continue
            value = "0"
        if ignore and (short(name) in ignore or f"{short(element.tag)}@{short(name)}" in ignore):
            continue
        attrs.append((name, value))
    children = []
    for child in element:
        if not isinstance(child.tag, str) or child.tag in NOISE or (ignore and short(child.tag) in ignore):
            continue
        node = normalise(child, ignore)
        if node.tag in (f"{{{W}}}rPr", f"{{{W}}}pPr", f"{{{W}}}trPr") and not node.children:
            continue
        if children and _join(children[-1], node):
            continue
        children.append(node)
    text = element.text or ""
    if short(element.tag) in SPACED and element.get(XML_SPACE) != "preserve":
        text = text.strip(" \t\r\n")  # what a reader keeps without xml:space
    if children or not text.strip() and short(element.tag) not in ("w:t", "w:delText", "w:instrText", "m:t", "a:t"):
        text = ""
    return Node(element.tag, tuple(sorted(attrs)), text, children).seal()


def _join(left: Node, right: Node) -> bool:
    """Merge neighbours that differ only in where the text was cut."""
    if left.tag != right.tag or left.attrs != right.attrs:
        return False
    if short(left.tag) in ("w:t", "w:delText", "w:instrText", "m:t"):
        left.text += right.text
        left.seal()
        return True
    if short(left.tag) not in ("w:r", "m:r"):
        return False
    rpr = (f"{{{W}}}rPr", "{http://schemas.openxmlformats.org/officeDocument/2006/math}rPr")
    left_props = [c.key for c in left.children if c.tag in rpr]
    right_props = [c.key for c in right.children if c.tag in rpr]
    if left_props != right_props:
        return False
    for child in right.children:
        if child.tag not in rpr and not _join(left.children[-1], child):
            left.children.append(child)
    left.seal()
    return True


# Diff ---------------------------------------------------------------------------
@dataclass
class Change:
    part: str
    kind: str  # missing, added, attribute, text, order
    where: str  # path of tags with positions
    what: str
    detail: str = ""

    @property
    def group(self) -> tuple:
        parent = re.sub(r"\[\d+\]", "", self.where).rsplit("/", 1)[-1]
        return self.part, self.kind, parent, self.what


def excerpt(node: Node) -> str:
    text = "".join(n.text for n in _walk(node))
    attrs = " ".join(f'{short(k)}="{v}"' for k, v in node.attrs[:4])
    return " ".join(x for x in (attrs, repr(text[:60]) if text else "") if x)


def _walk(node: Node):
    yield node
    for child in node.children:
        yield from _walk(child)


def diff_nodes(part: str, a: Node, b: Node, where: str, out: list[Change]) -> None:
    if a.key == b.key:
        return
    if a.attrs != b.attrs:
        left, right = dict(a.attrs), dict(b.attrs)
        for name in sorted(left.keys() | right.keys()):
            if left.get(name) != right.get(name):
                out.append(Change(part, "attribute", where, f"{short(a.tag)}@{short(name)}", f"{left.get(name)} -> {right.get(name)}"))
    if a.text != b.text:
        out.append(Change(part, "text", where, short(a.tag), f"{a.text[:80]!r} -> {b.text[:80]!r}"))
    left, right = a.children, b.children
    lo, hi = 0, 0
    while lo < min(len(left), len(right)) and left[lo].key == right[lo].key:
        lo += 1
    while hi < min(len(left), len(right)) - lo and left[-1 - hi].key == right[-1 - hi].key:
        hi += 1
    left, right = left[lo:len(left) - hi], right[lo:len(right) - hi]
    if sorted(c.key for c in left) == sorted(c.key for c in right):
        if left:
            out.append(Change(part, "order", where, " ".join(dict.fromkeys(short(c.tag) for c in left))[:120], "same children, other order"))
        return
    matcher = SequenceMatcher(None, [c.key for c in left], [c.key for c in right], autojunk=False)
    for op, i1, i2, j1, j2 in matcher.get_opcodes():
        if op != "equal":
            _diff_block(part, left[i1:i2], right[j1:j2], lo + i1, where, out)


def _diff_block(part, left, right, base, where, out) -> None:
    """Pair changed siblings by tag, in order; what is left was added or lost."""
    if len(left) != len(right) and left and right:
        # With something in between, the ones with the same words are the same.
        words = [[(c.tag, "".join(n.text for n in _walk(c)) or None) for c in side] for side in (left, right)]
        same = [m for m in SequenceMatcher(None, *words, autojunk=False).get_matching_blocks() if m.size and any(t for _, t in words[0][m.a:m.a + m.size])]
        if same:
            i = j = 0
            for match in (*same, None):
                a, b = (match.a, match.b) if match else (len(left), len(right))
                _diff_block(part, left[i:a], right[j:b], base + i, where, out)
                for step in range(match.size if match else 0):
                    diff_nodes(part, left[a + step], right[b + step], f"{where}/{short(left[a + step].tag)}[{base + a + step}]", out)
                i, j = (a + match.size, b + match.size) if match else (a, b)
            return
    matcher = SequenceMatcher(None, [c.tag for c in left], [c.tag for c in right], autojunk=False)
    for op, i1, i2, j1, j2 in matcher.get_opcodes():
        if op == "equal":
            for i, j in zip(range(i1, i2), range(j1, j2)):
                diff_nodes(part, left[i], right[j], f"{where}/{short(left[i].tag)}[{base + i}]", out)
            continue
        for node in left[i1:i2]:
            out.append(Change(part, "missing", where, short(node.tag), excerpt(node)))
        for node in right[j1:j2]:
            out.append(Change(part, "added", where, short(node.tag), excerpt(node)))


def relationships(data: bytes) -> dict[str, tuple]:
    return {r.get("Id"): (r.get("Type", "").rsplit("/", 1)[-1], r.get("Target"), r.get("TargetMode")) for r in parse(data)}


def content_types(data: bytes) -> dict[str, str]:
    return {(e.get("PartName") or "." + (e.get("Extension") or "").lower()): e.get("ContentType") for e in parse(data) if isinstance(e.tag, str)}


def diff(original: Path, saved: Path, ignore: frozenset = frozenset()) -> list[Change]:
    a, b = read(original), read(saved)
    out: list[Change] = []
    for name in sorted(a.keys() - b.keys()):
        out.append(Change(name, "missing", "", "part"))
    for name in sorted(b.keys() - a.keys()):
        out.append(Change(name, "added", "", "part"))
    for name in sorted(a.keys() & b.keys()):
        if a[name] == b[name]:
            continue
        if name.endswith(".rels") or name == "[Content_Types].xml":
            table = relationships if name.endswith(".rels") else content_types
            left, right = table(a[name]), table(b[name])
            for key in sorted(left.keys() | right.keys()):
                if left.get(key) != right.get(key):
                    kind = "missing" if key not in right else "added" if key not in left else "attribute"
                    out.append(Change(name, kind, "", key, f"{left.get(key)} -> {right.get(key)}"))
        elif name.endswith(".xml"):
            try:
                diff_nodes(name, normalise(parse(a[name]), ignore), normalise(parse(b[name]), ignore), "", out)
            except etree.XMLSyntaxError as error:
                out.append(Change(name, "broken", "", "XML", str(error)))
        else:
            out.append(Change(name, "attribute", "", "binary content", f"{len(a[name])} -> {len(b[name])} bytes"))
    return out


PKG = "{http://schemas.microsoft.com/office/2006/xmlPackage}"
PARAGRAPH_IDS = frozenset({"w14:paraId", "w14:textId"})
# Given at random by Word every time it writes a document.
VOLATILE = PARAGRAPH_IDS | {"wp14:anchorId", "wp14:editId", "w14:anchorId", "w16du:dateUtc", "o:OLEObject@ObjectID", "w14:docId"}
# Numbered again, in document order, each time Word writes: one more revision moves all the others.
ANNOTATION_IDS = frozenset(f"w:{n}@w:id" for n in (
    "ins del moveFrom moveTo moveFromRangeStart moveFromRangeEnd moveToRangeStart moveToRangeEnd comment commentRangeStart "
    "commentRangeEnd commentReference bookmarkStart bookmarkEnd rPrChange pPrChange sectPrChange tblPrChange tblGridChange "
    "trPrChange tcPrChange tblPrExChange numberingChange cellIns cellDel cellMerge footnoteReference endnoteReference").split())
# And the relations: one more part moves them. That each leads to the same part is checked in the file itself.
RELATIONS = frozenset({"r:id", "r:embed", "r:link", "r:pict"})


def spell_out_fields(root) -> None:
    """`w:fldSimple` as the complex field it is short for. Word turns one into the other at will."""
    for field_ in list(root.iter(f"{{{W}}}fldSimple")):
        def mark(kind: str):
            run = etree.Element(f"{{{W}}}r")
            etree.SubElement(run, f"{{{W}}}fldChar").set(f"{{{W}}}fldCharType", kind)
            return run

        code = etree.Element(f"{{{W}}}r")
        text = etree.SubElement(code, f"{{{W}}}instrText")
        text.text = field_.get(f"{{{W}}}instr")
        text.set(XML_SPACE, "preserve")
        parent, at = field_.getparent(), field_.getparent().index(field_)
        parent[at:at + 1] = [mark("begin"), code, mark("separate"), *field_, mark("end")]
    # A short field has nowhere to keep how its marks look, and nobody sees them.
    for mark_ in list(root.iter(f"{{{W}}}fldChar")):
        look = mark_.getparent().find(f"{{{W}}}rPr")
        if look is not None:
            mark_.getparent().remove(look)


def diff_flat(before: Path, after: Path, ignore: frozenset = VOLATILE, fields: bool = False) -> list[Change]:
    """Diff of two documents as Word re-serialised them (`Document.WordOpenXML`)."""
    def load(path: Path) -> dict[str, Node]:
        root = etree.fromstring(path.read_bytes().split(b"?>", 1)[-1], PARSER)
        found = {}
        for part in root.iter(f"{PKG}part"):
            name = part.get(f"{PKG}name").lstrip("/")
            data = part.find(f"{PKG}xmlData")
            if data is not None and len(data) and not name.endswith(".rels") and not name.startswith("docProps"):
                if fields:
                    spell_out_fields(data[0])
                found[name] = normalise(data[0], ignore)
        return found

    a, b = load(before), load(after)
    out = [Change(n, "missing", "", "part") for n in sorted(a.keys() - b.keys())]
    out += [Change(n, "added", "", "part") for n in sorted(b.keys() - a.keys())]
    for name in sorted(a.keys() & b.keys()):
        diff_nodes(name, a[name], b[name], "", out)
    return [c for c in out if c.what != "w:proofState"]  # whether Word had time to check the spelling


def summarise(changes: list[Change], limit: int = 12) -> list[str]:
    groups = Counter(c.group for c in changes)
    first = {}
    for change in changes:
        first.setdefault(change.group, change)
    lines = []
    for group, count in groups.most_common(limit):
        part, kind, parent, what = group
        example = first[group].detail
        lines.append(f"{part}: {kind} {what}{' in ' + parent if parent else ''} x{count}" + (f"  e.g. {example}" if example else ""))
    if len(groups) > limit:
        lines.append(f"... and {len(groups) - limit} more kinds of difference")
    return lines


# Lint ---------------------------------------------------------------------------
def lint(path: Path) -> list[str]:
    """Defects that make Word refuse or repair a file, found without Word."""
    problems = []
    with zipfile.ZipFile(path) as package:
        repeated = [n for n, c in Counter(package.namelist()).items() if c > 1]
    problems += [f"duplicate zip entry {n}" for n in repeated]
    parts = read(path)
    if "[Content_Types].xml" not in parts:
        return problems + ["[Content_Types].xml is missing"]
    trees = {}
    for name, data in parts.items():
        if name.endswith((".xml", ".rels")):
            try:
                trees[name] = parse(data)
            except etree.XMLSyntaxError as error:
                problems.append(f"{name}: malformed XML, {error}")
    types = content_types(parts["[Content_Types].xml"])
    for name in parts:
        extension = "." + name.rsplit(".", 1)[-1].lower()
        if name != "[Content_Types].xml" and "/" + name not in types and extension not in types:
            problems.append(f"{name}: no content type")
    for name in types:
        if name.startswith("/") and name[1:] not in parts:
            problems.append(f"content type for a missing part {name}")
    for name, tree in trees.items():
        if name.endswith(".rels"):
            folder = posixpath.dirname(posixpath.dirname(name))
            for rel_id, (_kind, target, mode) in relationships(parts[name]).items():
                resolved = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(folder, target))
                if mode != "External" and not target.startswith("#") and resolved.split("#")[0] not in parts:
                    problems.append(f"{name}: {rel_id} points to missing {resolved}")
            continue
        rels_name = f"{posixpath.dirname(name)}/_rels/{posixpath.basename(name)}.rels".lstrip("/")
        known = relationships(parts[rels_name]) if rels_name in parts else {}
        used = {v for e in tree.iter() if isinstance(e.tag, str) for k, v in e.attrib.items() if k.startswith(f"{{{R}}}") and v}
        problems += [f"{name}: relationship {rel_id} does not exist" for rel_id in sorted(used - known.keys())]
    document = trees.get("word/document.xml")
    if document is None:
        return problems + ["word/document.xml is missing or broken"]
    q = lambda n: f"{{{W}}}{n}"
    for cell in document.iter(q("tc")):
        blocks = [c.tag for c in cell if isinstance(c.tag, str)]
        if not blocks or blocks[-1] not in (q("p"), q("sdt"), q("customXml")):
            problems.append("a table cell does not end in a paragraph")
            break
    if next((e for d in document.iter(q("del")) for e in d.iter(q("instrText"))), None) is not None:
        problems.append("a deleted field has w:instrText, Word opens only w:delInstrText")
    for part, tag in (("footnotes", "footnoteReference"), ("endnotes", "endnoteReference"), ("comments", "commentReference")):
        tree = trees.get(f"word/{part}.xml")
        defined = {e.get(q("id")) for e in tree} if tree is not None else set()
        used = {e.get(q("id")) for e in document.iter(q(tag))}
        problems += [f"{tag} {i} has no {part[:-1]}" for i in sorted(used - defined, key=str)]
    styles = trees.get("word/styles.xml")
    if styles is not None:
        defined = {s.get(q("styleId")) for s in styles.iter(q("style"))}
        used = {e.get(q("val")) for n in ("pStyle", "rStyle", "tblStyle") for e in document.iter(q(n))}
        problems += [f"style {s} is used but not defined" for s in sorted(used - defined, key=str)]
    return problems
