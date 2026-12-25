"""Everything that runs inside the Word worker. One function per request."""

from __future__ import annotations

import sys
from bisect import bisect_right
from pathlib import Path

import pywintypes

from .paths import BASE_TEMPLATE, CORPUS_DIR
from .wordapp import Word

DOCX = 12  # wdFormatXMLDocument
DOTX = 14  # wdFormatXMLTemplate


def save(doc, path: Path, file_format: int = DOCX) -> None:
    doc.SaveAs2(str(path), FileFormat=file_format, AddToRecentFiles=False)


def whoami(word: Word) -> list[str]:
    """Names Word may stamp into files, for the privacy check. Read only."""
    name = str(word.app.UserName or "")
    return [name] if name else []


def make_base(word: Word, path: str) -> None:
    """A neutral template, so the corpus does not depend on this PC's Normal."""
    doc = word.app.Documents.Add()
    fonts = doc.DocumentTheme.ThemeFontScheme
    fonts.MinorFont(1).Name = "Calibri"
    fonts.MajorFont(1).Name = "Cambria"
    setup = doc.PageSetup
    setup.PageWidth, setup.PageHeight = 595.3, 841.9
    setup.TopMargin = setup.BottomMargin = 70.85
    setup.LeftMargin = setup.RightMargin = 70.85
    normal = doc.Styles(-1)
    normal.Font.Size = 11  # the font comes from the theme through the defaults
    fmt = normal.ParagraphFormat
    fmt.SpaceBefore, fmt.SpaceAfter = 0, 8
    fmt.LineSpacingRule, fmt.LineSpacing = 5, 12.95  # multiple, 1.08 lines
    save(doc, Path(path), DOTX)
    doc.Close(0)


def build(word: Word, name: str, path: str, assets: str) -> dict:
    """Run one recipe and leave a scrubbed .docx at `path`."""
    sys.path.insert(0, str(CORPUS_DIR))
    from generator import assets as drawing
    from generator.builder import LANG, Builder
    from generator.recipes import RECIPES
    from generator.scrub import edit_package, scrub

    recipe = RECIPES[name]
    images = drawing.make(Path(assets))
    target = Path(path)
    doc = word.app.Documents.Add(Template=str(BASE_TEMPLATE))
    doc.Styles(-1).LanguageID = LANG[recipe.language]
    doc.Content.LanguageID = LANG[recipe.language]
    doc.UpdateStylesOnOpen = False
    builder = Builder(word.app, doc, recipe.language, name, images)
    author, phase = recipe.author, 0

    def store(edit=None):
        nonlocal phase
        builder.doc.Saved = False  # Word copies the old file when it thinks nothing changed
        save(builder.doc, target)
        builder.doc.Close(0)
        if edit:
            edit_package(target, edit)
        scrub(target, author, phase, recipe.title)
        phase += 1

    steps = recipe.build(builder)
    if steps is not None:
        for step in steps:
            if phase == 0:
                builder.finish()
            store(step.edit)
            builder.doc = word.open(target, read_only=False)
            author = step.next_author or author
    if phase == 0:
        builder.finish()
    store()
    # One more pass so Word rewrites the injected parts and merges runs
    # that only differed in scrubbed data.
    builder.doc = word.open(target, read_only=False)
    phase -= 1
    store()
    return {"phases": phase}


class Markup:
    """Open a document read-only and show it the way the corpus is measured:
    every tracked change visible inline, nothing hidden shown. The view goes
    back to what it was before closing, because Word may remember it."""

    SETTINGS = ("ShowAll", "ShowHiddenText", "ShowFieldCodes", "MarkupMode")

    def __init__(self, word: Word, path: str) -> None:
        self.word, self.path = word, path

    def __enter__(self):
        self.doc = self.word.open(self.path)
        self.view = self.doc.Windows(1).View
        self.before = {name: getattr(self.view, name) for name in self.SETTINGS}
        self.filter = (self.view.RevisionsFilter.Markup, self.view.RevisionsFilter.View)
        wanted = {"ShowAll": False, "ShowHiddenText": False, "ShowFieldCodes": False, "MarkupMode": 1}
        self._apply(wanted, (2, 0))
        self.doc.Repaginate()
        return self.doc

    def _apply(self, settings: dict, revisions: tuple) -> None:
        for name, value in settings.items():
            if getattr(self.view, name) != value:
                setattr(self.view, name, value)
        current = self.view.RevisionsFilter
        if (current.Markup, current.View) != revisions:
            current.Markup, current.View = revisions

    def __exit__(self, *_exc) -> None:
        try:
            self._apply(self.before, self.filter)
        finally:
            self.doc.Close(0)


def u16(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def body_paragraphs(doc) -> list[tuple[int, int, str]]:
    """(start, end, text) of each body paragraph, without table row marks."""
    found = []
    for paragraph in doc.Paragraphs:
        block = paragraph.Range
        start, end, text = block.Start, block.End, block.Text or ""
        if text == "\r\x07" and doc.Range(start, start).Information(31):  # wdAtEndOfRowMarker
            continue
        found.append((start, end, text))
    return found


def offset_in(doc, start: int, position: int, plain: bool) -> int:
    """Visible UTF-16 units between a paragraph start and a position in it."""
    if plain or position <= start:
        return max(0, position - start)
    return u16(doc.Range(start, position).Text or "")


def measure(word: Word, path: str, pdf: str | None = None, detail_pages: int = 60) -> dict:
    """Where Word puts everything. Format documented in README.md.

    Every question about a long document costs Word tens of milliseconds, so
    past `detail_pages` only page breaks and the page of each paragraph are kept.
    """
    with Markup(word, path) as doc:
        pages = doc.ComputeStatistics(2)
        paragraphs = body_paragraphs(doc)
        starts = [p[0] for p in paragraphs]
        plain = [u16(text) == end - start for start, end, text in paragraphs]

        def locate(position: int) -> tuple[int, int]:
            index = max(0, bisect_right(starts, position) - 1)
            return index, offset_in(doc, starts[index], position, plain[index])

        breaks, page_starts = [], [0]
        for page in range(2, pages + 1):
            position = doc.GoTo(1, 1, page).Start
            index, offset = locate(position)
            page_starts.append(position)
            breaks.append({"page": page, "paragraph": index, "offset": offset})

        lines: dict[int, list[int]] = {}
        detailed = pages <= detail_pages
        if detailed:
            views = doc.Windows(1).Panes(1).Pages
            for number in range(1, views.Count + 1):  # enumerating gives dead objects
                for rectangle in views(number).Rectangles:
                    try:
                        if rectangle.RectangleType != 0 or rectangle.Range.StoryType != 1:
                            continue
                    except pywintypes.com_error:
                        continue  # the page area itself, which has no type
                    for line in rectangle.Lines:
                        index, offset = locate(line.Range.Start)
                        lines.setdefault(index, []).append(offset)

        rows, probe = [], doc.Range(0, 0)
        for index, (start, _end, text) in enumerate(paragraphs):
            if detailed:
                probe.SetRange(start, start)
                row = {"i": index, "page": probe.Information(3), "y": round(probe.Information(6), 2)}
            else:
                row = {"i": index, "page": bisect_right(page_starts, start)}
            if index in lines:
                row["lines"] = sorted(set(lines[index]))
            row["text"] = "".join(c if c >= " " else " " for c in text[:40]).strip()
            rows.append(row)
        if pdf:
            export_pdf(doc, pdf)
        return {"word": word.version, "pages": pages, "breaks": breaks, "paragraphs": rows}


def export_pdf(doc, path: str) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    doc.ExportAsFixedFormat(path, 17, False, 0, UseISO19005_1=False)


def story_text(story) -> str:
    return (story.Range.Text or "").rstrip("\r")


def snapshot(word: Word, path: str, pdf: str | None = None, xml: str | None = None) -> dict:
    """What Word sees in a document, for comparing two versions of it.

    `xml` gets the document as Word itself writes it back after reading it: all
    its styles and formatting in one call, where asking paragraph by paragraph
    takes minutes. The rest is what only the running Word knows.
    """
    with Markup(word, path) as doc:
        comments = [{
            "author": c.Author, "text": c.Range.Text, "scope": c.Scope.Text, "resolved": bool(c.Done),
            "reply_to": c.Ancestor.Index if c.Ancestor is not None else None,
        } for c in doc.Comments]
        sections = []
        for section in doc.Sections:
            setup = section.PageSetup
            stories = {}
            for kind, collection in (("header", section.Headers), ("footer", section.Footers)):
                for index, label in ((1, "default"), (2, "first"), (3, "even")):
                    if collection(index).Exists:
                        stories[f"{kind}.{label}"] = story_text(collection(index))
            sections.append({
                "page": [setup.PageWidth, setup.PageHeight, setup.Orientation, setup.TopMargin, setup.BottomMargin, setup.LeftMargin, setup.RightMargin],
                "columns": setup.TextColumns.Count, "start": setup.SectionStart, "stories": stories,
            })
        result = {
            "pages": doc.ComputeStatistics(2),
            "paragraphs": doc.Content.Text.split("\r"),
            "numbers": [p.Range.ListFormat.ListString for p in doc.ListParagraphs],
            "tables": [{"cells": t.Range.Cells.Count, "style": str(t.Style), "nested": t.Tables.Count} for t in doc.Tables],
            "comments": comments,
            "revisions": [{"type": r.Type, "author": r.Author, "date": str(r.Date), "text": (r.Range.Text or "")[:200]} for r in doc.Revisions],
            "sections": sections,
            "footnotes": [n.Range.Text for n in doc.Footnotes],
            "endnotes": [n.Range.Text for n in doc.Endnotes],
            "fields": [f.Code.Text.strip() for f in doc.Fields],
            "bookmarks": [b.Name for b in doc.Bookmarks],
            "links": [f"{h.Address or ''}#{h.SubAddress or ''}" for h in doc.Hyperlinks],
            "controls": [f"{c.Type}:{c.Title}:{c.Range.Text}" for c in doc.ContentControls],
            "objects": {"inline": [s.Type for s in doc.InlineShapes], "floating": [s.Type for s in doc.Shapes], "equations": doc.OMaths.Count},
        }
        if xml:
            Path(xml).write_text(doc.WordOpenXML, encoding="utf-8")
        if pdf:
            export_pdf(doc, pdf)
        return result


def resolve(word: Word, path: str, accept: bool | None, xml: str) -> int:
    """Accept or reject every change, in memory, and write what is left as `xml`.

    None leaves them. Compare only files written here: `snapshot` looks at the
    headers, and Word creates the missing ones when asked for them.
    """
    with Markup(word, path) as doc:
        count = doc.Revisions.Count
        if accept:
            doc.AcceptAllRevisions()
        elif accept is False:
            doc.RejectAllRevisions()
        Path(xml).write_text(doc.WordOpenXML, encoding="utf-8")
        return count


def edge(border) -> list:
    return [border.LineStyle, border.LineWidth, border.Color] if border.LineStyle else [0, 0, 0]


def examine(word: Word, path: str, style: str | int | None = None, update: bool = False, detail: bool = False, text: str | None = None) -> dict:
    """What the dialogs of the app set, asked to the running Word. See features.py."""
    with Markup(word, path) as doc:
        result: dict = {"fields": [], "contents": [], "style": None, "paragraphs": [], "table": None}
        if update:
            for field in doc.Fields:
                result["fields"].append({"code": field.Code.Text.strip(), "before": field.Result.Text or ""})
            tables = list(doc.TablesOfContents)
            contents = [{"before": t.Range.Text} for t in tables]
            for field, entry in zip(list(doc.Fields), result["fields"]):
                if entry["code"].split(" ")[0] in ("SEQ", "REF", "PAGEREF", "DATE"):
                    field.Update()
                entry["after"] = field.Result.Text or ""
            for table, entry in zip(tables, contents):
                table.Update()
                entry["after"] = table.Range.Text
            result["contents"] = contents
        setups = []
        for section in doc.Sections:
            setup, numbers = section.PageSetup, section.Footers(1).PageNumbers
            columns = setup.TextColumns
            setups.append({
                "width": setup.PageWidth, "height": setup.PageHeight, "landscape": setup.Orientation == 1,
                "top": setup.TopMargin, "right": setup.RightMargin, "bottom": setup.BottomMargin, "left": setup.LeftMargin,
                "columns": [columns.Count, columns.Spacing if columns.Count > 1 else 0, bool(columns.LineBetween)],
                "title_page": bool(setup.DifferentFirstPageHeaderFooter),
                "numbers": [bool(numbers.RestartNumberingAtSection), numbers.StartingNumber, numbers.NumberStyle],
            })
        result["sections"] = setups
        if style is not None:
            try:
                found = doc.Styles(style)
                result["style"] = {
                    "name": found.NameLocal, "bold": bool(found.Font.Bold), "italic": bool(found.Font.Italic), "size": found.Font.Size, "color": found.Font.Color,
                } | ({"align": found.ParagraphFormat.Alignment, "before": found.ParagraphFormat.SpaceBefore} if found.Type == 1 else {})
            except pywintypes.com_error:
                pass  # there is no such style
        if detail:
            paragraphs = doc.Paragraphs
            if text and paragraphs.Count > 800:  # one by one would take many minutes
                paragraphs, seen = [], doc.Content
                while len(paragraphs) < 2000 and seen.Find.Execute(text[:60]):
                    paragraphs.append(seen.Paragraphs(1))
                    seen.SetRange(seen.Paragraphs(1).Range.End, doc.Content.End)
            for paragraph in paragraphs:
                result["paragraphs"].append({
                    "text": (paragraph.Range.Text or "")[:60], "style": str(paragraph.Style),
                    "borders": [edge(paragraph.Borders(-1)), edge(paragraph.Borders(-3))],
                })
        table = next((t for t in doc.Tables if t.Range.Cells.Count > 3), None)
        if table:
            cells = table.Range.Cells
            first, last = cells(1), cells(cells.Count)
            result["table"] = {
                "top": edge(first.Borders(-1)), "left": edge(first.Borders(-2)), "bottom": edge(last.Borders(-3)), "right": edge(last.Borders(-4)),
                "between": edge(first.Borders(-3)),
            }
        crops = []
        for shape in [*doc.InlineShapes, *doc.Shapes]:
            if shape.Type not in (3, 13):  # inline and floating pictures
                continue
            picture = shape.PictureFormat
            crop = picture.Crop
            across, down = crop.ShapeWidth / crop.PictureWidth, crop.ShapeHeight / crop.PictureHeight
            left = 0.5 - across / 2 - crop.PictureOffsetX / crop.PictureWidth
            top = 0.5 - down / 2 - crop.PictureOffsetY / crop.PictureHeight
            crops.append({"size": [shape.Width, shape.Height], "shares": [round(100 * x, 1) for x in (left, top, 1 - left - across, 1 - top - down)]})
        result["crops"] = crops
        return result


HTML_FORMAT = "HTML Format"


def clipboard(word: Word, path: str, folder: str) -> list[str]:
    """Writes in `folder` the HTML and the RTF Word would put on the clipboard for the whole document.

    The document hands it over directly as a data object, so the user's
    clipboard is neither read nor written.
    """
    import pythoncom
    import win32clipboard
    doc = word.open(path)
    try:
        source = doc._oleobj_.QueryInterface(pythoncom.IID_IDataObject)

        def take(name: str) -> bytes:
            kind = win32clipboard.RegisterClipboardFormat(name)
            return source.GetData((kind, None, pythoncom.DVASPECT_CONTENT, -1, pythoncom.TYMED_HGLOBAL)).data.rstrip(b"\0")

        html, rtf = take(HTML_FORMAT), take("Rich Text Format")
        formats = [win32clipboard.GetClipboardFormatName(f[0]) if f[0] >= 0xC000 else str(f[0]) for f in source.EnumFormatEtc(pythoncom.DATADIR_GET)]
    finally:
        doc.Close(0)
    (Path(folder) / "clip.html").write_bytes(html[html.index(b"<html"):])
    (Path(folder) / "clip.rtf").write_bytes(rtf)
    return formats


def export(word: Word, path: str, pdf: str) -> None:
    """Only the PDF, as fast as Word can."""
    doc = word.open(path)
    try:
        export_pdf(doc, pdf)
    finally:
        doc.Close(0)


OPERATIONS = {f.__name__: f for f in (whoami, make_base, build, measure, snapshot, examine, resolve, clipboard, export)}
