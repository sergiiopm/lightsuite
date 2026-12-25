"""Thin layer over the Word object model used by the document recipes."""

from . import text as prose

LANG = {"es": 3082, "en": 2057}
RED, BLUE, GREEN, GREY = 0x2020C0, 0xA05A18, 0x3C8C28, 0x808080  # Word colours are BGR

# WdBuiltinStyle
NORMAL, H1, H2, H3, H4 = -1, -2, -3, -4, -5
LIST_BULLET, LIST_NUMBER, TITLE, SUBTITLE = -49, -50, -63, -75
CAPTION, QUOTE, STRONG, EMPHASIS, INTENSE_QUOTE = -35, -181, -88, -89, -182
TABLE_GRID = -155


def rgb(value: str) -> int:
    return int(value[4:6] + value[2:4] + value[0:2], 16)


class Builder:
    """Appends content to the end of a document.

    Invariant: the document always ends in one empty paragraph, removed by
    `finish`, so every append starts from a clean state.
    """

    def __init__(self, word, doc, language: str, name: str, images: dict[str, str]) -> None:
        self.word, self.doc, self.images = word, doc, images
        self.language = language
        self.prose = prose.Prose(language, name)

    # Text ---------------------------------------------------------------
    @property
    def end(self) -> int:
        return self.doc.Content.End - 1

    def tail(self):
        return self.doc.Range(self.end, self.end)

    def p(self, content="", style=NORMAL, para=None, **font):
        """One paragraph. `content` is text or a list of (text, font dict)."""
        runs = [(content, {})] if isinstance(content, str) else content
        start = self.end
        self.doc.Content.InsertAfter("".join(t for t, _ in runs) + "\r")
        block = self.doc.Range(start, self.end)
        block.Style = self.doc.Styles(style)
        block.ParagraphFormat.Reset()
        block.Font.Reset()
        if font:
            self.font(block, **font)
        at = start
        for text, props in runs:
            size = len(text.encode("utf-16-le")) // 2
            if props:
                self.font(self.doc.Range(at, at + size), **props)
            at += size
        for key, value in (para or {}).items():
            setattr(block.ParagraphFormat, key, value)
        rest = self.tail()
        rest.Style = self.doc.Styles(NORMAL)
        rest.ParagraphFormat.Reset()
        rest.Font.Reset()
        return block

    @staticmethod
    def font(target, **props):
        for key, value in props.items():
            if key == "Highlight":
                target.HighlightColorIndex = value
            elif key == "Style":
                target.Style = value
            else:
                setattr(target.Font, key, value)

    def lorem(self, sentences=4, **kwargs):
        return self.p(self.prose.paragraph(sentences), **kwargs)

    def find(self, needle: str, scope=None):
        scope = scope or self.doc.Content
        found = scope.Duplicate
        if not found.Find.Execute(FindText=needle.replace("^", "^^"), MatchCase=True, Forward=True, Wrap=0):
            raise LookupError(needle)
        return found

    # Tables ---------------------------------------------------------------
    def table(self, rows, style=TABLE_GRID):
        start = self.end
        self.doc.Content.InsertAfter("\r".join("|".join(r) for r in rows) + "\r")
        block = self.doc.Range(start, self.end - 1)
        table = block.ConvertToTable(Separator="|", NumRows=len(rows), NumColumns=len(rows[0]), AutoFit=False)
        table.Style = self.doc.Styles(style) if isinstance(style, int) else style
        return table

    # Fields ---------------------------------------------------------------
    def field(self, where, code: str):
        return self.doc.Fields.Add(where, -1, code, False)

    def field_paragraph(self, label: str, code: str):
        block = self.p(label)
        at = block.End - 1
        return self.field(self.doc.Range(at, at), code)

    def story_field(self, story_range, code: str):
        """Append a field to a header or footer."""
        spot = story_range.Duplicate
        spot.SetRange(story_range.End - 1, story_range.End - 1)
        story_range.Fields.Add(spot, -1, code, False)

    def section_break(self, kind=2):
        """2 next page, 3 continuous, 4 even page, 5 odd page."""
        self.tail().InsertBreak(kind)

    def finish(self) -> None:
        last = self.doc.Paragraphs.Last.Range
        if len(last.Text) == 1 and self.doc.Paragraphs.Count > 1:
            before = self.doc.Range(last.Start - 1, last.Start)
            if not before.Information(12) and before.Text == "\r":  # keep it after a table
                keep = self.doc.Paragraphs(self.doc.Paragraphs.Count - 1)
                style, fmt = keep.Style, keep.Format.Duplicate
                before.Delete()
                self.doc.Paragraphs.Last.Style = style
                self.doc.Paragraphs.Last.Format = fmt
