"""Everything that runs inside the Word worker. One function per request."""

from __future__ import annotations

import sys
from pathlib import Path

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
    normal.Font.Name, normal.Font.Size = "+Body", 11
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
    # One more pass so Word merges the runs that only differed in scrubbed data.
    builder.doc = word.open(target, read_only=False)
    phase -= 1
    store()
    return {"phases": phase}


OPERATIONS = {f.__name__: f for f in (whoami, make_base, build)}
