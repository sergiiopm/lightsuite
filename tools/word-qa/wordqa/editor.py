"""`qa editor`: corpus files edited in the real editor, saved, and compared by Word.

The guarantee under test: after one small edit, only the edited part changed.
Every file is opened in Chromium by the code the app uses, edited, exported and
saved by the engine. `EDITS` says what each edit may change. See README.md.
"""

from __future__ import annotations

import gzip
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import unicodedata
import zipfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path

from . import engine, features, structure
from .corpus import corpus_files
from .paste import FIXTURES, losses
from .paths import TOOL_DIR, WORK_DIR
from .roundtrip import compare_snapshots, original_snapshot
from .worker import WordError, WordWorker

OUT = WORK_DIR / "editor"
IMAGE = TOOL_DIR / "fixtures" / "image.png"
APP = TOOL_DIR.parents[1] / "apps" / "doclight" / "src-tauri" / "target" / "debug"
PASTE_HOST = "05"  # the document pasted into


@dataclass(frozen=True)
class Edit:
    group: str
    # "bytes": the parts are the same bytes. "exact": without the characters typed, the
    # file equals the original. "local": only what the next three fields say may differ.
    rule: str = "local"
    blocks: tuple[int, int] | None = (1, 1)  # changed blocks of the body, before and after; None is not judged
    parts: str = ""  # other parts that may change, as a pattern
    kinds: str | None = None  # differences expected in the body, as a pattern; None is not judged
    typed: bool = False
    # What happens to the text of the body. "flow": every character is still there, in order and
    # with its formatting. "plain": the same characters. "more": as "flow", with
    # others in between. "grow": every paragraph is still there as it was. "shrink": nothing new.
    text: str | None = "flow"


SPLIT_RUNS = r"added w:(r|t|rPr)$|missing w:(r|t|tab|br|rPr)$|text w:t|"  # a run cut in several
CELLS = r"added w:(tc|r|p|pPr)$|missing w:(tc|r|p|pPr)$|text w:t|order|attribute w:(tcW|gridCol|tblW|gridSpan)@|added w:gridSpan|missing w:gridSpan"
NEW_PART = r"\[Content_Types\].xml|word/_rels/document.xml.rels"
NOTE = r"|word/(foot|end)notes.xml|word/(styles|settings).xml|word/_rels/(foot|end)notes.xml.rels|" + NEW_PART
COMMENT = r"word/comments\w*.xml|word/people.xml|word/styles.xml|" + NEW_PART
NOTES_TOO = r"|word/(foot|end)notes.xml"
NUMBERING = r"word/numbering.xml|word/styles.xml|" + NEW_PART
SECTION = "added w:(p|pPr|sectPr)$|missing w:rPr$|(missing|added) w:(headerReference|footerReference|pgNumType|type|titlePg|col|cols)|attribute w:(type|pgSz|pgMar|cols|pgNumType|sectPr)@"
TRACK = r"word/(settings|people).xml|word/fontTable.xml|" + NEW_PART
EDITS = {
    "none": Edit("basics", "bytes"),
    "undo": Edit("basics", "bytes"),
    "type": Edit("basics", "exact", typed=True),
    "cell": Edit("basics", "exact", typed=True),
    "bold": Edit("basics", kinds=SPLIT_RUNS + r"added w:(b|bCs)$"),
    "enter": Edit("basics", blocks=(1, 2), kinds=SPLIT_RUNS + r"added w:(p|pPr)$|missing w:(p|ins|del|bookmark\w+|comment\w+)$"),
    "control-enter": Edit("basics", "bytes"),  # Word ignores Enter in a plain-text control
    "unbold": Edit("basics", "exact"),
    "rejoin": Edit("basics", "exact"),
    "all": Edit("basics", "exact", None, typed=True),

    "header": Edit("stories", "exact", (0, 0), typed=True),
    "footer": Edit("stories", "exact", (0, 0), typed=True),
    "footnote": Edit("stories", "exact", (0, 0), typed=True),
    "endnote": Edit("stories", "exact", (0, 0), typed=True),
    "textbox": Edit("stories", "exact", typed=True),
    "stories": Edit("stories", "exact", (0, 0), typed=True),
    "header-enter": Edit("stories", blocks=(0, 0), parts=r"word/header\d+.xml"),
    "footnote-enter": Edit("stories", blocks=(0, 0), parts=r"word/footnotes.xml"),
    "header-new": Edit("stories", parts=r"word/header\d*.xml|" + NEW_PART, kinds="added w:headerReference"),
    "footnote-new": Edit("stories", parts=NOTE[1:], kinds="added w:(r|footnoteReference)$"),
    "endnote-new": Edit("stories", parts=NOTE[1:], kinds="added w:(r|endnoteReference)$"),

    "row-insert": Edit("tables", kinds="added w:tr$", text="grow"),
    "row-delete": Edit("tables", parts=NOTES_TOO[1:], kinds="missing w:tr$|added w:(vMerge|gridSpan)$|attribute w:(vMerge|tcW)@|text w:t", text="shrink"),
    "col-insert": Edit("tables", kinds=CELLS + "|(added|missing) w:(gridCol|vMerge)$", text="grow"),
    "col-delete": Edit("tables", parts=NOTES_TOO[1:], kinds=CELLS + "|missing w:gridCol", text="shrink"),
    "merge-across": Edit("tables", kinds=CELLS, text="grow"),
    "merge-down": Edit("tables", kinds="added w:(vMerge|p|tbl|shd)$|missing w:(p|r|tbl|pPr)$|attribute w:cnfStyle@", text="grow"),
    "split": Edit("tables", kinds=CELLS + "|added w:cnfStyle", text="grow"),
    "col-resize": Edit("tables", kinds=r"attribute w:(tcW|gridCol|tblW)@"),
    "col-drag": Edit("tables", kinds=r"attribute w:(tcW|gridCol|tblW)@"),

    "image-insert": Edit("objects", parts=r"word/media/.*|" + NEW_PART, kinds="added w:(r|drawing)$"),
    "image-resize": Edit("objects", kinds=r"attribute (wp:extent|a:ext)@c[xy]"),
    "object-copy": Edit("objects", blocks=(1, 2), parts=NOTE[1:] + r"|word/(charts|diagrams|embeddings)/.*", kinds="added ", text="more"),
    "list-level": Edit("objects", parts=r"word/numbering.xml", kinds=r"attribute w:ilvl@|missing w:ind$|added w:numPr"),
    "list-restart": Edit("objects", blocks=None, parts="word/numbering.xml", kinds=r"attribute w:numId@|added w:numPr"),
    "page-break": Edit("objects", blocks=(1, 3), kinds=SPLIT_RUNS + "added w:(br|p|pPr)$|missing w:(pPr|rPr)$"),
    "section-break": Edit("objects", blocks=None, kinds="added w:(p|pPr|sectPr)$|(missing|added) w:(headerReference|footerReference|pgNumType|type)|attribute w:type@|missing w:rPr$"),

    "comment-add": Edit("comments", parts=COMMENT, kinds=SPLIT_RUNS + "added w:comment(RangeStart|RangeEnd|Reference)$"),
    "comment-reply": Edit("comments", blocks=None, parts=COMMENT, kinds="added w:(commentRangeStart|commentRangeEnd|commentReference|r)$"),
    "comment-resolve": Edit("comments", blocks=(0, 0), parts=r"word/commentsExtended.xml|" + NEW_PART),
    "comment-delete": Edit("comments", blocks=None, parts=COMMENT, kinds=SPLIT_RUNS + "missing w:comment(RangeStart|RangeEnd|Reference)$"),

    "track-type": Edit("tracking", parts=TRACK, text=None),
    "track-delete": Edit("tracking", parts=TRACK, text=None),
    "track-bold": Edit("tracking", parts=TRACK, text=None),
    "track-enter": Edit("tracking", blocks=(1, 2), parts=TRACK, text=None),
    "track-align": Edit("tracking", parts=TRACK, text=None),
    "track-join": Edit("tracking", blocks=(2, 2), parts=TRACK, text=None),
    "track-row-insert": Edit("tracking", parts=TRACK, text=None),
    "track-row-delete": Edit("tracking", parts=TRACK, text=None),
    "accept-all": Edit("tracking", blocks=None, parts=TRACK, text=None),
    "reject-all": Edit("tracking", blocks=None, parts=TRACK, text=None),

    "toc": Edit("features", blocks=None, parts=r"word/(styles|settings).xml", kinds="added w:|missing w:p$", text="more"),
    "captions": Edit("features", blocks=None, parts=r"word/(styles|settings).xml", kinds="added w:|missing w:p$", text="more"),
    "references": Edit("features", blocks=None, parts=r"word/(styles|settings).xml", kinds=SPLIT_RUNS + "added w:|missing w:p$", text="more"),
    "language": Edit("features", blocks=None, parts=r"word/(styles|settings).xml", kinds=SPLIT_RUNS + "added w:|missing w:p$", text="more"),
    "setup-all": Edit("features", blocks=None, kinds=SECTION),
    "setup-onward": Edit("features", blocks=None, kinds=SECTION),
    "table-borders": Edit("features", kinds="(added|missing) w:(tcBorders|tblBorders|top|left|bottom|right|insideH|insideV|tcPr)$|attribute w:(top|left|bottom|right|insideH)@"),
    "paragraph-borders": Edit("features", kinds="added w:(pBdr|pPr)$"),
    "list-legal": Edit("features", blocks=(4, 4), parts=NUMBERING, kinds=r"added w:(numPr|pPr|pStyle)$|missing w:ind$|attribute w:(numId|ilvl)@"),
    "list-headings": Edit("features", blocks=(0, 0), parts=NUMBERING + "|word/styles.xml"),
    "style-new": Edit("features", parts="word/styles.xml", kinds=r"added w:(pStyle|pPr)$|missing w:(numPr|pBdr|tabs|jc|ind|spacing|rPr)$|attribute w:pStyle@", text="plain"),
    "style-edit": Edit("features", blocks=(0, 0), parts="word/styles.xml"),
    "style-delete": Edit("features", blocks=None, parts="word/(styles|numbering).xml", kinds=r"missing w:(pStyle|pPr|rStyle|rPr)$|attribute w:pStyle@", text="plain"),
    "crop": Edit("features", kinds=r"attribute (wp:extent|a:ext)@c[xy]|(added|missing) a:srcRect|attribute a:srcRect@|added a:(l|t|r|b)"),
    "merge": Edit("features", "merge", blocks=None, text=None),

    # In the real app: opened, edited and saved with mouse and keyboard.
    "app-none": Edit("app", "bytes"),
    "app-undo": Edit("app", "bytes"),
    "app-type": Edit("app", "exact", typed=True),
    "app-cell": Edit("app", "exact", typed=True),
    "app-header": Edit("app", "exact", (0, 0), typed=True, parts=r"word/(header|footer)\d+.xml"),
    "app-save-as": Edit("app", "exact", typed=True),
    "app-bold": Edit("app", kinds=SPLIT_RUNS + r"added w:(b|bCs)$"),
    "app-enter": Edit("app", blocks=(1, 2), kinds=SPLIT_RUNS + r"added w:(p|pPr)$|missing w:(p|ins|del|bookmark\w+|comment\w+)$"),
    "app-row-insert": Edit("app", kinds="added w:tr$", text="grow"),
    "app-setup": Edit("app", blocks=None, kinds=SECTION + "|attribute w:gridCol@"),
    "app-comment-delete": Edit("app", blocks=None, parts=COMMENT, kinds=SPLIT_RUNS + "missing w:comment(RangeStart|RangeEnd|Reference)$"),
    "app-note-delete": Edit("app", parts=r"word/(foot|end)notes.xml", kinds=SPLIT_RUNS + "missing w:(footnote|endnote)Reference$|missing w:(rPr|rStyle)$"),
    "app-text-delete": Edit("app", blocks=None, parts=COMMENT + r"|word/(foot|end)notes.xml", text=None),
    "app-page-break": Edit("app", blocks=(1, 3), kinds=SPLIT_RUNS + "added w:(br|p|pPr)$|missing w:(p|pPr|rPr|ins|del|bookmark\\w+|comment\\w+)$"),
    "app-merge": Edit("app", "merge", blocks=None, text=None),
    "app-toc": Edit("app", blocks=None, parts=r"word/(styles|settings).xml", kinds="added w:|missing w:p$", text="more"),

    # Alone, in a window station whose clipboard is not the user's.
    "app-copy": Edit("app-copy", blocks=(1, 3), parts=NOTES_TOO[1:], kinds="added ", text="more"),
    "app-copy-all": Edit("app-copy", blocks=None, parts=".*", text=None),
    "app-copy-twice": Edit("app-copy", blocks=None, parts=".*", text=None),
    "app-copy-into": Edit("app-copy", blocks=None, parts=".*", text=None),
    # What the second beta changed.
    "app-f9": Edit("app-more", blocks=None, parts=".*", text=None),
    "app-pdf": Edit("app-more", parts=".*", text=None),
    "app-pdf-untouched": Edit("app-more", "bytes"),
    "app-print": Edit("app-more", "bytes"),
    "app-split": Edit("app-more", kinds=CELLS + "|added w:cnfStyle", text="grow"),
    "app-join-accept": Edit("app-more", blocks=None, parts=".*", text=None),
    "app-join-reject": Edit("app-more", blocks=None, parts=".*", text=None),
    "app-click": Edit("app-more", "exact", None, typed=True),
    "app-row-type": Edit("app-more", kinds="added w:tr$", text="grow"),
    "app-col-type": Edit("app-more", kinds="added w:|(attribute|missing) w:(gridCol|tcW|gridSpan|tblW)", text="grow"),
    "app-card": Edit("app-more", "exact", typed=True),
    "app-paste": Edit("app-paste", blocks=None, parts=".*", text=None),

    "paste-merge": Edit("paste", blocks=None, parts=r"word/(numbering|styles|settings|(foot|end)notes).xml|word/media/.*|" + NEW_PART, text=None),
    "paste-picture": Edit("objects", parts=r"word/media/.*|" + NEW_PART, kinds="added w:(r|drawing)$"),
    "paste-source": Edit("paste", blocks=None, parts=r"word/(numbering|styles|settings|(foot|end)notes).xml|word/media/.*|" + NEW_PART, text=None),
}
WHOLE = {"app-copy-all", "app-copy-twice", "app-copy-into"}
COPY_HOST = "51"  # a chart, a picture, notes, comments, lists and sections of its own
NOTHING = {"paragraphs": [], "tables": [], "footnotes": [], "endnotes": [], "objects": {"inline": [], "floating": []}}
GROUPS = list(dict.fromkeys(e.group for e in EDITS.values()))
BODY = f"{{{structure.W}}}body"
DOCUMENT = "word/document.xml"
JOBS = int(os.environ.get("QA_JOBS", 0))  # fewer processes, when others need the PC
WORDS = min(JOBS or 3, 3)  # Word instances at the same time
# Changes are tracked only in the "tracking" group: run.mjs turns it off for the others.
SETTINGS = structure.PARAGRAPH_IDS | {"w:trackRevisions"}
STAMPS = {"docProps/core.xml", "docProps/app.xml"}  # saving dates the document


def browser(mode: str, folder: Path, timeout: float, edits: tuple[str, ...] = ()) -> None:
    if mode == "app" and not (APP / "examples" / "hidden.exe").exists():
        raise engine.EngineError("the app is not built, see README.md")
    script = ["app.mjs"] if mode == "app" else ["run.mjs", mode]
    done = subprocess.run(["node", str(TOOL_DIR / "editor" / script[0]), *script[1:], str(folder), *edits],
                          capture_output=True, text=True, encoding="utf-8", timeout=timeout)
    if done.returncode:
        raise engine.EngineError("the editor could not be driven:\n" + (done.stderr or done.stdout)[-1500:])


def changed_blocks(a: structure.Node, b: structure.Node) -> tuple[int, int]:
    """How many blocks of the body differ, once equal ones at both ends are left out."""
    left, right = ([c.key for node in tree.children if node.tag == BODY for c in node.children] for tree in (a, b))
    lo = 0
    while lo < min(len(left), len(right)) and left[lo] == right[lo]:
        lo += 1
    hi = 0
    while hi < min(len(left), len(right)) - lo and left[-1 - hi] == right[-1 - hi]:
        hi += 1
    return len(left) - lo - hi, len(right) - lo - hi


def spread(edit: Edit, blocks: tuple[int, int]) -> list[str]:
    allowed = edit.blocks
    if not allowed or (blocks[0] <= allowed[0] and blocks[1] <= allowed[1]):
        return []
    return [f"OUTSIDE THE EDIT: {blocks[0]} blocks became {blocks[1]}, expected at most {allowed[0]} -> {allowed[1]}"]


def unexpected(edit: Edit, changes: list[structure.Change]) -> list[structure.Change]:
    """The differences that a "local" edit does not explain."""
    left = []
    for change in changes:
        if change.part == DOCUMENT:
            if edit.kinds is not None and not re.match(edit.kinds, f"{change.kind} {change.what}"):
                left.append(change)
        elif change.part == "word/fontTable.xml":
            continue  # Word lists here the fonts it met
        elif not (edit.parts and re.fullmatch(edit.parts, change.part)):
            left.append(change)
    if edit.group == "tracking":
        left = [c for c in left if not (c.what == "w:style" and "Revisi" in c.detail)]
    return left


def trees_of(*packages: dict[str, bytes]) -> list[structure.Node]:
    return [structure.normalise(structure.parse(p[DOCUMENT]), structure.PARAGRAPH_IDS) for p in packages]


COMPLEX = {f"{{{structure.W}}}{n}" for n in ("bCs", "iCs", "szCs")}  # judged by the kinds of difference


def characters(tree: structure.Node) -> list[tuple[str, frozenset]]:
    """The text of the body with the direct formatting of every character."""
    found = []

    def visit(node: structure.Node) -> None:
        name = structure.short(node.tag)
        if name == "w:r":
            look = frozenset(p.key for c in node.children if structure.short(c.tag) == "w:rPr" for p in c.children if p.tag not in COMPLEX)
            for child in node.children:
                kind = structure.short(child.tag)
                if kind in ("w:t", "w:delText"):
                    found.extend((letter, look) for letter in child.text)
                elif kind == "w:tab":
                    found.append(("\t", look))
                elif kind != "w:rPr":
                    visit(child)
        else:
            for child in node.children:
                visit(child)

    visit(tree)
    return found


def without_contents(tree: structure.Node) -> structure.Node:
    """The body without the entries of tables of contents."""
    def is_entry(node: structure.Node) -> bool:
        tabbed = any(structure.short(n.tag) == "w:tab" for n in structure._walk(node))  # a cross-reference has none
        return any(structure.short(n.tag) == "w:instrText" and re.match(r"\s*(TOC|PAGEREF _Toc)" if tabbed else r"\s*TOC", n.text) for n in structure._walk(node)) or (
            # The paragraph that only closes the field.
            any(structure.short(n.tag) == "w:fldChar" for n in structure._walk(node)) and not any(structure.short(n.tag) == "w:t" for n in structure._walk(node)))

    return replace(tree, children=[replace(n, children=[c for c in n.children if not is_entry(c)]) if n.tag == BODY else n for n in tree.children])


def texts(tree: structure.Node) -> Counter:
    """Paragraphs with something in them, compared whole."""
    return Counter(n.key for n in structure._walk(tree) if structure.short(n.tag) == "w:p" and any(c.text for c in structure._walk(n)))


MARKERS = {f"w:{n}" for n in (
    "bookmarkStart bookmarkEnd commentRangeStart commentRangeEnd commentReference footnoteReference endnoteReference fldChar fldSimple "
    "instrText hyperlink drawing pict object sdt sectPr br sym pPrChange rPrChange tblGridChange tcPrChange").split()} | {"m:oMath"}


def orphans(path: Path) -> set[str]:
    """Comments and notes that no text refers to. Nobody sees them, but whoever gets the file can read them."""
    parts = structure.read(path)
    text = b"".join(v for k, v in parts.items() if re.fullmatch(r"word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml", k)).decode()
    found = set()
    for kind in ("comment", "footnote", "endnote"):
        listed = re.findall(rf"<w:{kind} [^>]*>", parts.get(f"word/{kind}s.xml", b"").decode())
        used = {re.search(r'w:id="(-?\d+)"', tag)[1] for tag in re.findall(rf"<w:{kind}Reference [^>]*>", text)}
        for tag in listed:
            number = re.search(r'w:id="(-?\d+)"', tag)[1]
            if "w:type=" not in tag and number not in used:
                found.add(f"LEFT IN THE FILE: {kind} {number}, which was deleted")
    return found


def arrived(source: dict, before: dict, after: dict, times: int = 1) -> list[str]:
    """What Word sees of a document pasted whole into another, whose own content stays."""
    from .features import flat
    got, there, copied = (Counter(flat(x["paragraphs"])) for x in (after, before, source))
    found = [f"not pasted: {text[:80]!r}" for text in dict.fromkeys(flat(source["paragraphs"])) if got[text] < (copied[text] * times if times > 1 else 1)]
    found += [f"LOST where it was pasted: {text[:80]!r}" for text in there if not got[text]]
    for key in ("tables", "footnotes", "endnotes"):
        if len(after[key]) != len(before[key]) + times * len(source[key]):
            found.append(f"{key}: {times * len(source[key])} in what was copied, {len(after[key]) - len(before[key])} arrived")
    pictures = [sum(len(x["objects"][k]) for k in ("inline", "floating")) for x in (source, before, after)]
    if pictures[2] != times * pictures[0] + pictures[1]:
        found.append(f"objects: {times * pictures[0]} in what was copied, {pictures[2] - pictures[1]} arrived")
    return found


def sections_apart(source: dict, after: dict) -> list[str]:
    """The last section takes the page of the document it goes to, as in Word."""
    a, b = source["sections"][:-1], after["sections"][:-1]
    if len(a) != len(b):
        return [f"{len(a) + 1} sections, {len(b) + 1} arrived"]
    return [f"section {n}, {key}: {str(x[key])[:80]} -> {str(y[key])[:80]}" for n, (x, y) in enumerate(zip(a, b), 1) for key in ("page", "columns", "stories") if x[key] != y[key]]


def same_print(ours: Path, words: Path) -> list[str]:
    """The same words on every page, numbers of pages, lists, notes and lines included. Runs in another process."""
    import pypdfium2

    def letters(text: str) -> Counter:
        """One by one, because each program cuts words and accents in its own way inside a PDF."""
        return Counter(c for c in unicodedata.normalize("NFKD", text) if c.isalnum())

    def pages(path: Path) -> list[Counter]:
        document = pypdfium2.PdfDocument(path)
        try:
            return [letters(document[n].get_textpage().get_text_bounded()) for n in range(len(document))]
        finally:
            document.close()

    a, b = pages(ours), pages(words)
    found = [f"PDF: {len(a)} pages, Word {len(b)}"] if len(a) != len(b) else []
    for number, (x, y) in enumerate(zip(a, b), 1):
        more, less = x - y, y - x
        if more or less:
            found.append(f"PDF page {number}: only here {dict(more.most_common(5))}, only in Word {dict(less.most_common(5))}")
    return found


def emptied(source: Path, target: Path) -> None:
    """The same package with one empty paragraph and its last section."""
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as package:
        for name, data in structure.read(source).items():
            if name == DOCUMENT:
                data = re.sub(rb"(<w:body>).*(<w:sectPr\b.*</w:body>)", rb"\1<w:p/>\2", data, flags=re.S)
            package.writestr(name, data)


def pending_mark(node: structure.Node) -> bool:
    """A paragraph whose mark is inserted or deleted with changes tracked."""
    inside = lambda n, *tags: [c for c in n.children if structure.short(c.tag) in tags]
    return structure.short(node.tag) == "w:pPr" and any(inside(r, "w:ins", "w:del") for r in inside(node, "w:rPr"))


def markers_lost(name: str, before: structure.Node, after: structure.Node) -> list[str]:
    """Things that are not text: fields, notes, drawings, marks of comments and changes."""
    if EDITS[name].text not in ("flow", "plain", "more", "grow"):
        return []
    if EDITS[name].text == "more":
        before, after = without_contents(before), without_contents(after)
    a, b = (Counter(structure.short(n.tag) for n in structure._walk(t)) for t in (before, after))
    # A break leaves the pending change of a paragraph mark on the old mark, as Word does.
    a["w:p change"], b["w:p change"] = (sum(pending_mark(n) for n in structure._walk(t)) for t in (before, after))
    return [f"LOST {tag}: {a[tag]} became {b[tag]}" for tag in sorted(MARKERS | {"w:p change"})
            if b[tag] < a[tag] and not (name.endswith("comment-delete") and "comment" in tag)
            and not (name == "app-note-delete" and tag.endswith("noteReference"))]


def text_lost(name: str, before: structure.Node, after: structure.Node, report: dict) -> list[str]:
    rule = EDITS[name].text
    if rule in ("flow", "plain"):
        a, b = characters(before), characters(after)
        if [x for x, _ in a] != [x for x, _ in b]:
            return [f"TEXT CHANGED: {len(a)} characters became {len(b)}"]
        if rule == "plain":  # Word also drops the direct formatting of a paragraph that gets a style
            return []
        changed = sum(x != y for x, y in zip(a, b))
        expected = len(report["target"]["text"]) if name.endswith("bold") else 0
        return [f"FORMAT CHANGED in {changed} characters, expected {expected}"] if changed not in (expected, expected + name.startswith("app-")) else []  # a double click takes the space too
    if rule == "more":
        before, after = without_contents(before), without_contents(after)  # it is written again
        rest = iter(characters(after))
        missing = next((x for x in characters(before) if x not in rest), None)
        return [f"TEXT CHANGED: from a {missing[0]!r} on, it is not the text there was"] if missing else []
    if rule in ("grow", "shrink"):
        lost = texts(before) - texts(after) if rule == "grow" else texts(after) - texts(before)
        return [f"{lost.total()} paragraphs {'lost or changed' if rule == 'grow' else 'are new or changed'}"] if lost else []
    return []


def poorer_sections(before: Path, after: Path) -> list[str]:
    """What every section had and a new one lacks: borders, line numbers, note numbering."""
    a, b = ([{structure.short(c.tag) for c in s} for s in structure.parse(structure.read(p)[DOCUMENT]).iter(f"{{{structure.W}}}sectPr")] for p in (before, after))
    ignored = {"w:headerReference", "w:footerReference", "w:type", "w:docGrid", "w:pgNumType"}
    return [f"NEW SECTIONS LOSE {tag}: {sum(tag not in s for s in b)} of {len(b)} are without it"
            for tag in sorted(set.intersection(*a) - ignored) if any(tag not in s for s in b)] if a else []


def is_exact(edit: Edit, name: str, report: dict) -> bool:
    # While changes are tracked the edit stays in the file as a revision.
    return edit.rule == "exact" and (name in ("all", "stories") or not report.get("tracking"))


def save(folder: Path, original: Path, home: Path, name: str, report: dict) -> dict:
    """json2docx and the checks that need no Word."""
    edit, out = EDITS[name], home / name
    out.mkdir(exist_ok=True)
    saved = out / original.name
    exact = is_exact(edit, name, report)
    result = {"saved": str(saved), "problems": [], "groups": [], "word": [], "exact": exact, "report": report}
    problems = result["problems"]
    problems += [f"editor error: {line[:200]}" for line in dict.fromkeys(report["errors"])]
    try:
        if edit.rule == "merge":
            (merged_by_app if name == "app-merge" else merged)(folder, original, home, result)
            return result
        if edit.group.startswith("app"):
            if name == "app-save-as":
                if structure.read(original) != structure.read(saved):
                    problems.append("saving as another file changed the first one")
                shutil.move(out / "copy.docx", saved)
            if name in WHOLE:
                shutil.move(out / "copy.docx", saved)
        else:
            write(folder, original, home / f"{name}.json", saved, home / "media.json")
        if edit.typed and exact:
            written, typed = engine.untouch(saved), report["target"].get("count", 1)
            if written < typed:
                problems.append(f"typed {typed} characters, {written} were saved")
        problems += [f"lint: {line}" for line in structure.lint(saved)]
        problems += sorted(orphans(saved) - orphans(original))
        a, b = structure.read(original), structure.read(saved)
        if edit.rule == "bytes":
            problems += [f"{part}: rewritten" for part in sorted(a.keys() | b.keys()) if a.get(part) != b.get(part) and part not in STAMPS]
        changes = [c for c in structure.diff(original, saved, SETTINGS) if c.part not in STAMPS]
        if not changes and edit.rule == "local" and name not in WHOLE | {"app-join-reject", "app-split"}:  # when perfect, nothing changes
            problems.append("the edit was not saved")
        if edit.rule == "bytes":
            changes = []  # said already
        elif not exact:
            changes = unexpected(edit, changes)
        result["groups"] = [list(c.group) for c in changes]
        problems += structure.summarise(changes, 40)
        trees = trees_of(a, b)
        problems += spread(edit, changed_blocks(*trees))
        if edit.rule == "local":
            problems += text_lost(name, *trees, report) + markers_lost(name, *trees)
        if name in ("section-break", "setup-onward"):
            problems += poorer_sections(original, saved)
        if name.startswith("track-"):
            tracked(folder, original, home, name, report, result)
        if edit.group == "paste":
            found = losses(json.loads((home / "edits.json").read_text(encoding="utf-8"))["source"], report["target"]["outline"])
            (out / "pasted.txt").write_text("\n".join(found), encoding="utf-8")
            problems += [f"pasted {line}" for line in found]
            problems += [f"a picture cannot be drawn: {p}" for p in report["target"]["pictures"] if not p["width"]]
    except (engine.EngineError, OSError, ValueError, KeyError, StopIteration) as error:
        result["saved"] = None
        problems.append(f"NOT SAVED: {error!r}")
    return result


def write(folder: Path, original: Path, model: Path, saved: Path, media: Path) -> None:
    if media.exists() and json.loads(media.read_text())["id"].encode() in model.read_bytes():
        engine.call(folder, "qa-save", original, model, saved, IMAGE)
    else:
        engine.call(folder, "json2docx", original, model, saved)


def merged_by_app(folder: Path, original: Path, home: Path, result: dict) -> None:
    """The letter, the files and the document the app saved, with the names `merged` gives."""
    out = home / "app-merge"
    letters = {path.stem: path for path in (out / "letters").glob("*.docx")}
    (out / original.name).rename(out / "template.docx")
    for index, first in enumerate(("Luc", "Owen", "Marc"), 1):
        shutil.copyfile(next(p for stem, p in letters.items() if stem.startswith(first)), out / f"record-{index}.docx")
    if len(letters) != 3:
        result["problems"].append(f"{len(letters)} letters, not 3")
    for path in (out / "template.docx", *(out / f"record-{n}.docx" for n in (1, 2, 3)), out / "together.docx"):
        result["problems"] += [f"{path.stem}, lint: {line}" for line in structure.lint(path)] + sorted(f"{path.stem}: {x}" for x in orphans(path) - orphans(original))
    result["saved"] = str(out / "together.docx")
    result["problems"] += poorer_sections(original, out / "together.docx")


def merged(folder: Path, original: Path, home: Path, result: dict) -> None:
    """The template, a file for each record, and the document with them all."""
    names = {"merge@template": "template", **{f"merge@{n}": f"record-{n}" for n in range(1, len(features.VALUES) + 1)}, "merge": "together"}
    for model, file in names.items():
        saved = home / "merge" / f"{file}.docx"
        engine.call(folder, "json2docx", original, home / f"{model}.json", saved)
        result["problems"] += [f"{file}, lint: {line}" for line in structure.lint(saved)]
    result["problems"] += poorer_sections(original, home / "merge" / "together.docx")


def tracked(folder: Path, original: Path, home: Path, name: str, report: dict, result: dict) -> None:
    """The same file after the editor accepts or rejects everything."""
    for outcome in ("accept", "reject"):
        saved = home / name / f"{outcome}.docx"
        engine.call(folder, "json2docx", original, home / f"{name}@{outcome}.json", saved)
        result[outcome] = str(saved)
        result["problems"] += [f"after {outcome}, lint: {line}" for line in structure.lint(saved)]
        left = len(re.findall(rb"<w:(?:ins|del|rPrChange|pPrChange|moveFrom|moveTo) ", structure.read(saved)[DOCUMENT]))
        if left:
            result["problems"].append(f"after {outcome}, {left} changes are still marked")
    if not report["before"]:
        changes = [c for c in structure.diff(original, home / name / "reject.docx", SETTINGS) if c.part not in STAMPS]
        result["groups"] += [list(c.group) for c in changes]
        result["problems"] += [f"REJECTING IS NOT THE ORIGINAL: {line}" for line in structure.summarise(changes, 40)]


def flat_body(path: Path, ignore: frozenset) -> structure.Node:
    root = structure.etree.fromstring(path.read_bytes().split(b"?>", 1)[-1], structure.PARSER)
    part = next(p for p in root.iter(f"{structure.PKG}part") if p.get(f"{structure.PKG}name") == "/word/document.xml")
    return structure.normalise(part.find(f"{structure.PKG}xmlData")[0], ignore)


# With the edit still there, Word numbers revisions and comments anew. The XML check covers their ids.
RENUMBERED = structure.VOLATILE | structure.ANNOTATION_IDS | structure.RELATIONS


def look_closer(name: str, exact: bool, before_pdf: Path, pdf: Path, before_xml: Path, xml: Path, pages: Path) -> list[str]:
    """Compares what Word made of both files. Runs in another process."""
    from .render import compare_pdfs
    edit, ignore = EDITS[name], (structure.VOLATILE if exact else RENUMBERED) | {"w:trackRevisions"}
    if "row-" in name:
        ignore |= {"w:cnfStyle"}  # Word tells the odd rows from the even ones again
    changes = structure.diff_flat(before_xml, xml, ignore, fields=True)
    if exact:
        found = [f"image: {line}" for line in compare_pdfs(before_pdf, pdf, pages)]
    else:
        found = []
        changes = [c for c in unexpected(edit, changes) if not (name == "section-break" and re.match("attribute wp:|missing w:r$", f"{c.kind} {c.what}"))]
    return found + structure.summarise(changes, 40) + spread(edit, changed_blocks(flat_body(before_xml, ignore), flat_body(xml, ignore)))


def same_in_word(label: str, ours: Path, words: Path) -> list[str]:
    changes = structure.diff_flat(words, ours, RENUMBERED | {"w:trackRevisions"}, fields=True)
    # Word adds its "Revision" style to a file that ever had changes.
    changes = [c for c in changes if c.part != "word/people.xml" and not (c.what == "w:style" and "Revisi" in c.detail)]
    return [f"{label}: {line}" for line in structure.summarise(changes, 40)]


def meaning(name: str, before: dict, after: dict, report: dict) -> list[str]:
    """What the edit was for, as the running Word sees it."""
    a, b, found = before["comments"], after["comments"], []
    if name == "app-comment-delete" and len(b) >= len(a):
        found.append(f"{len(a)} comments became {len(b)}")
    if name == "app-note-delete" and sum(len(after[k]) - len(before[k]) for k in ("footnotes", "endnotes")) != -1:
        found.append("not exactly one note less")
    if name == "app-setup" and any(s["page"][2] != 1 or s["page"][0] < s["page"][1] for s in after["sections"]):
        found.append(f"not every section is landscape: {[s['page'][:3] for s in after['sections']]}")
    if name.startswith("list-") and not report["before"]:  # Word counts tracked paragraphs in its own way
        shown = [n.replace("\xa0", " ").strip() for n in reversed(after["numbers"]) if re.search(r"[^\W_]", n) and not re.match("[\uf000-\uf0ff]|o$", n)]
        ours = [n for n in (n.replace("\xa0", " ").strip() for n in report["labels"]) if n != "o"]
        if shown != ours:
            first = next((i for i, (x, y) in enumerate(zip(shown, ours)) if x != y), min(len(shown), len(ours)))
            found.append(f"list numbers: Word shows {shown[first:first + 4]} where the editor shows {ours[first:first + 4]}, from item {first + 1}")
    elif name == "comment-add":
        new = [c for c in b if c["text"] == "A new comment"]
        if len(b) != len(a) + 1 or not new or not new[0]["scope"] or new[0]["author"] != "QA":
            found.append(f"the new comment is not as written: {new or b}")
    elif name == "comment-reply":
        new = [c for c in b if c["text"] == "A reply"]
        if len(b) != len(a) + 1 or not new or not new[0]["reply_to"]:
            found.append(f"the reply is not a reply: {new or b}")
    elif name == "comment-resolve" and sum(c["resolved"] for c in b) <= sum(c["resolved"] for c in a):
        found.append("no comment was resolved")
    elif name == "comment-delete" and len(b) != len(a) - report["target"]["removed"]:
        found.append(f"{len(a)} comments became {len(b)}, removing {report['target']['removed']}")
    elif name in ("footnote-new", "endnote-new"):
        store = name.removesuffix("-new") + "s"
        if len(after[store]) != len(before[store]) + 1 or not any("A new note" in n for n in after[store]):
            found.append(f"the new note is missing: {after[store]}")
    elif name == "header-new" and not any("New header" in t for s in after["sections"] for t in s["stories"].values()):
        found.append("the new header is not there")
    elif name == "section-break" and len(after["sections"]) != len(before["sections"]) + 1:
        found.append(f"{len(before['sections'])} sections became {len(after['sections'])}")
    elif name == "object-copy" and sum(len(after["objects"][k]) for k in ("inline", "floating")) <= sum(len(before["objects"][k]) for k in ("inline", "floating")):
        found.append("the copy is not there")
    elif name in ("image-insert", "paste-picture") and len(after["objects"]["inline"]) != len(before["objects"]["inline"]) + 1:
        found.append("the new image is not there")
    if name not in ("comment-delete",) and not name.startswith(("track", "accept", "reject")) and len(before["revisions"]) != len(after["revisions"]) and (
            not report.get("tracking") or len(after["revisions"]) < len(before["revisions"])):  # the app goes on tracking where the file does
        found.append(f"{len(before['revisions'])} revisions became {len(after['revisions'])}")
    return found


def baseline(folder: Path, original: Path, home: Path) -> set[tuple]:
    """What the engine alone loses when it rewrites every paragraph."""
    from .roundtrip import convert
    out = home / "engine"
    convert(folder, original, out, edited=True)
    saved = out / original.name
    return {c.group for c in structure.diff(original, saved, SETTINGS)} if saved.exists() else set()


def prepare(folder: Path, files: list[Path], group: str) -> dict[str, tuple[Path, Path]]:
    """Folder by document to edit, with what the browser needs: {name: (original, folder)}."""
    out = OUT / group
    if out.exists():
        shutil.rmtree(out)
    homes = {}
    if group == "app-paste":
        host = corpus_files([PASTE_HOST])[0]
        homes = {f.stem: (host, out / f.stem) for f in files if (FIXTURES / f"{f.stem}.html").exists()}
        for stem, (_, home) in homes.items():
            home.mkdir(parents=True)
            (home / "source.txt").write_text(str(host), encoding="utf-8")
            shutil.copyfile(FIXTURES / f"{stem}.html", home / "clip.html")
            (home / "clip.rtf").write_bytes(gzip.decompress((FIXTURES / f"{stem}.rtf.gz").read_bytes()))
        return homes
    if group.startswith("app"):
        for path in files:
            (out / path.stem).mkdir(parents=True)
            (out / path.stem / "source.txt").write_text(str(path), encoding="utf-8")
            if group == "app-copy":
                emptied(corpus_files(["01"])[0], out / path.stem / "empty.docx")
                shutil.copyfile(corpus_files([COPY_HOST])[0], out / path.stem / "host.docx")
        return {f.stem: (f, out / f.stem) for f in files}
    if group == "paste":
        host = corpus_files([PASTE_HOST])[0]
        wanted = [f for f in files if (FIXTURES / f"{f.stem}.html").exists()]
        homes = {f.stem: (host, out / f.stem) for f in wanted}
    else:
        homes = {f.stem: (f, out / f.stem) for f in files}
    sources = {f.stem: f for f in files}

    def fill(name: str) -> None:
        original, home = homes[name]
        home.mkdir(parents=True)
        engine.call(folder, "docx2json", original, home / "opened.json")
        if group in ("objects", "paste"):
            (home / "media.json").write_text(engine.call(folder, "qa-save", original, "-", IMAGE), encoding="utf-8")
        if group == "paste":
            engine.call(folder, "docx2json", sources[name], home / "source.json")
            shutil.copyfile(FIXTURES / f"{name}.html", home / "clip.html")
            rtf = FIXTURES / f"{name}.rtf.gz"
            if rtf.exists():
                (home / "clip.rtf").write_bytes(gzip.decompress(rtf.read_bytes()))

    with ThreadPoolExecutor(JOBS or 6) as threads:
        list(threads.map(fill, homes))
    return homes


def run(names: list[str], with_word: bool = True, wanted: list[str] | None = None, verbose: bool = False) -> int:
    from .wordapp import sweep
    sweep()
    chosen = [e for e in EDITS if any(w in (e, EDITS[e].group) for w in wanted or ["basics"])]
    unknown = set(wanted or []) - set(EDITS) - set(GROUPS)
    if unknown or not chosen:
        print(f"no such edit: {' '.join(sorted(unknown))}")
        return 2
    try:
        folder = engine.build(extra=True)
    except engine.EngineError as error:
        print(f"cannot run: {error}")
        return 2
    codes = [run_group(folder, corpus_files(names), group, [e for e in chosen if EDITS[e].group == group], with_word, verbose)
             for group in GROUPS if any(EDITS[e].group == group for e in chosen)]
    return max(codes)


def run_group(folder: Path, files: list[Path], group: str, edits: list[str], with_word: bool, verbose: bool) -> int:
    started = time.monotonic()
    try:
        homes = prepare(folder, files, group)
        browser("app" if group.startswith("app") else "corpus", OUT / group, 60 + 60 * len(homes) + 1500 * ("60-300-pages-en" in homes), tuple(edits))
    except (engine.EngineError, subprocess.TimeoutExpired) as error:
        print(f"cannot run: {error}")
        return 2
    results: dict[str, dict[str, dict]] = {}
    with ThreadPoolExecutor(JOBS or 6) as threads, ProcessPoolExecutor(JOBS or 4) as processes:
        jobs, closer = {}, []
        for stem, (original, home) in homes.items():
            reports = json.loads((home / "edits.json").read_text(encoding="utf-8"))
            results[stem] = {}
            before = len(re.findall(rb"<w:(?:ins|del|rPrChange|pPrChange|moveFrom|moveTo) ", structure.read(original)[DOCUMENT]))
            for name in edits:
                report = reports[name] | {"before": before}
                if group.startswith("app") and "revisions" not in report:
                    report["tracking"] = b"<w:trackRevisions" in structure.read(original).get("word/settings.xml", b"")
                if (home / f"{name}.json").exists() or group.startswith("app") and report["target"] is not None:
                    jobs[stem, name] = processes.submit(save, folder, original, home, name, report)
                elif report["errors"]:
                    results[stem][name] = {"problems": [f"editor error: {e[:200]}" for e in report["errors"]], "groups": [], "word": []}
        waiting: queue.SimpleQueue[str] = queue.SimpleQueue()
        for stem in sorted(homes, key=lambda s: homes[s][0].stat().st_size, reverse=True):
            waiting.put(stem)
        originals: dict[Path, threading.Lock] = {original: threading.Lock() for original, _ in homes.values()}

        def visit(_) -> None:
            """One Word takes files until none is left."""
            with WordWorker() as word:
                while True:
                    try:
                        stem = waiting.get_nowait()
                    except queue.Empty:
                        return
                    for name in edits:
                        if (stem, name) in jobs:
                            ask_word(word, homes[stem][0], name, results[stem][name])

        def ask_word(word: WordWorker, original: Path, name: str, result: dict) -> None:
            if result["saved"] and name == "app-pdf-untouched":
                with originals[original]:
                    view, words, _ = original_snapshot(word, original)
                if not view["revisions"]:
                    closer.append((result, processes.submit(same_print, Path(result["saved"]).parent / "ours.pdf", words)))
            if not result["saved"] or EDITS[name].rule == "bytes" and not result["problems"]:
                return
            out = Path(result["saved"]).parent
            pdf, xml = out / "saved.pdf", out / "saved.xml"
            if name in ("merge", "app-merge"):
                ask_about_merge(word, result, out)
                return
            exact = result["exact"] or EDITS[name].rule == "bytes"
            try:
                with originals[original]:
                    before, before_pdf, before_xml = original_snapshot(word, original)
                after = word.call("snapshot", timeout=600, path=result["saved"], pdf=str(pdf) if exact or name == "app-pdf" else None, xml=str(xml))
                (out / "word.json").write_text(json.dumps(after, ensure_ascii=False, indent=1), encoding="utf-8")
                result["word"] = compare_snapshots(before, after) if exact else meaning(name, before, after, result["report"])
                if name in WHOLE:
                    host = original_snapshot(word, corpus_files([COPY_HOST])[0])[0] if name == "app-copy-into" else NOTHING
                    result["word"] = arrived(before, host, after, 2 if name == "app-copy-twice" else 1)
                    if name == "app-copy-all":
                        result["word"] += sections_apart(before, after)
                if name.startswith("app-join"):
                    accept, theirs, ours = name == "app-join-accept", out / "word-does.xml", out / "ours.xml"
                    word.call("resolve", timeout=600, path=str(out / "tracked.docx"), accept=accept, xml=str(theirs))
                    word.call("resolve", timeout=600, path=result["saved"], accept=None, xml=str(ours))
                    result["word"] = same_in_word("against Word doing the same", ours, theirs)
                if name == "app-pdf" and not after["revisions"]:  # Word prints here without the marks of the changes
                    closer.append((result, processes.submit(same_print, out / "ours.pdf", pdf)))
                if name == "app-paste":
                    source, _, _ = original_snapshot(word, corpus_files([out.parent.name[:2]])[0])
                    result["word"] = [x for x in result["word"] if "revisions" not in x] + arrived(source, before, after)
                if EDITS[name].group == "features" or name in ("app-toc", "app-f9"):
                    result["word"] += features.ask(word, name, result, before, after)
                if not name.startswith("app-join"):
                    closer.append((result, processes.submit(look_closer, name, exact, before_pdf, pdf, before_xml, xml, out / "pages")))
                if EDITS[name].group == "tracking":
                    ask_about_changes(word, original, name, result, out)
            except WordError as error:
                result["word"].append(f"WORD CANNOT OPEN IT: {str(error).splitlines()[0]}")

        def ask_about_merge(word: WordWorker, result: dict, out: Path) -> None:
            try:
                files = [out / "template.docx", *(out / f"record-{n}.docx" for n in range(1, len(features.VALUES) + 1)), out / "together.docx"]
                views = [word.call("snapshot", timeout=600, path=str(f), pdf=str(f.with_suffix(".pdf")), xml=None) for f in files]
                (out / "word.json").write_text(json.dumps(views, ensure_ascii=False, indent=1), encoding="utf-8")
                result["word"] = features.check_merge(views[0], views[1:-1], views[-1])
                closer.append((result, processes.submit(features.same_pages, [f.with_suffix(".pdf") for f in files[1:-1]], out / "together.pdf")))
            except WordError as error:
                result["word"].append(f"WORD CANNOT OPEN IT: {str(error).splitlines()[0]}")

        def ask_about_changes(word: WordWorker, original: Path, name: str, result: dict, out: Path) -> None:
            """Word accepts and rejects the same file, and the editor's outcome must be the same."""
            def decided(path: Path | str, accept: bool | None, where: Path) -> Path:
                if not where.exists():
                    word.call("resolve", timeout=600, path=str(path), accept=accept, xml=str(where))
                return where

            def compare(label: str, ours: Path, words: Path) -> None:
                closer.append((result, processes.submit(same_in_word, label, ours, words)))

            if name in ("accept-all", "reject-all"):
                accept = name == "accept-all"
                compare("against Word doing the same", decided(result["saved"], None, out / "ours.xml"), decided(original, accept, out / "word-does.xml"))
                return
            rejected = decided(result["saved"], False, out / "word-rejects.xml")
            compare("Word rejects, against the original", rejected, decided(original, False, out.parent / "original-rejected.xml"))
            compare("the editor accepts, against Word", decided(result["accept"], None, out / "accept.xml"), decided(result["saved"], True, out / "word-accepts.xml"))
            compare("the editor rejects, against Word", decided(result["reject"], None, out / "reject.xml"), rejected)

        for (stem, name), job in jobs.items():
            results[stem][name] = job.result()
        if with_word:
            with ThreadPoolExecutor(WORDS) as words:
                list(words.map(visit, range(WORDS)))
        for result, job in closer:
            result["word"] += job.result()
        known = {stem: processes.submit(baseline, folder, *homes[stem]) for stem, found in results.items() if any(r["groups"] for r in found.values())}
        for stem, by_edit in results.items():
            for result in by_edit.values():
                lost = known[stem].result() if result["groups"] else set()
                result["editor"] = sorted({" ".join(g) for g in map(tuple, result["groups"]) if g not in lost})
                result["engine"] = sorted({" ".join(g) for g in map(tuple, result["groups"]) if g in lost})
    return summarise(OUT / group, results, edits, with_word, verbose, time.monotonic() - started)


def summarise(out: Path, results: dict, edits: list[str], with_word: bool, verbose: bool, seconds: float) -> int:
    (out / "report.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    width = max(8, *(len(e) + 2 for e in edits))
    print(f"\n{'file':26}" + "".join(f"{e:>{width}}" for e in edits))
    good = {e: [0, 0] for e in edits}
    for stem, by_edit in results.items():
        cells = []
        for edit in edits:
            result = by_edit.get(edit)
            if result is None:
                cells.append("-")  # the document has nowhere to make this edit
                continue
            clean = not (result["problems"] or result["word"])
            good[edit][0] += clean
            good[edit][1] += 1
            refused = any("CANNOT" in x for x in result["word"]) or any("NOT SAVED" in x for x in result["problems"])
            leaked = any("OUTSIDE" in x for x in result["problems"] + result["word"])
            cells.append("ok" if clean else "REFUSE" if refused else "LEAK" if leaked else str(len(result["problems"]) or f"w{len(result['word'])}"))
        print(f"{stem:26}" + "".join(f"{c:>{width}}" for c in cells))
    shown = 100 if verbose else 3
    for stem, by_edit in results.items():
        for edit, result in by_edit.items():
            lines = [f"xml: {x}" for x in result["problems"]] + [f"word: {x}" for x in result["word"]]
            for line in lines[:shown]:
                print(f"{stem} {edit}: {line[:240]}")
            if len(lines) > shown:
                print(f"{stem} {edit}: ... {len(lines) - shown} more in {out / 'report.json'}")
    print("\n" + ", ".join(f"{e} {ok} of {total}" for e, (ok, total) in good.items()) + f"{'' if with_word else ' (without Word)'}, {seconds:.0f} s")
    return 0 if all(ok == total for ok, total in good.values()) else 1
