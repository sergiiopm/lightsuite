"""One recipe per corpus file.

A recipe receives a Builder. One that needs several authors, or parts written
by hand, is a generator: each `yield Phase(...)` saves the file, applies the
edit and reopens it in Word before going on.
"""

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from win32com.client import dynamic

from . import injected
from .builder import (
    BLUE, CAPTION, EMPHASIS, GREEN, GREY, H1, H2, H3, H4, INTENSE_QUOTE, LIST_BULLET, LIST_NUMBER, NORMAL,
    QUOTE, RED, STRONG, SUBTITLE, TITLE, Builder, rgb,
)


@dataclass
class Phase:
    edit: Callable | None = None
    next_author: str | None = None


@dataclass
class Recipe:
    name: str
    language: str
    title: str
    features: list[str]
    build: Callable
    author: str = "Lucía Ferrer"
    timeout: int = 120


RECIPES: dict[str, Recipe] = {}


def recipe(name, language, title, features, **options):
    def register(build):
        RECIPES[name] = Recipe(name, language, title, features.split(), build, **options)
        return build
    return register


# Text -------------------------------------------------------------------------
@recipe("01-runs-es", "es", "Formato de caracteres", "bold italic underline strike doubleStrike caps smallCaps hidden vertAlign color highlight shading letterSpacing")
def _(b: Builder):
    b.p("Formato de caracteres", H1)
    b.p([("Texto normal, ", {}), ("negrita", {"Bold": True}), (", ", {}), ("cursiva", {"Italic": True}), (" y ", {}), ("ambas", {"Bold": True, "Italic": True}), (".", {})])
    b.p([("Subrayado simple", {"Underline": 1}), (", doble", {"Underline": 3}), (", ondulado en rojo", {"Underline": 11, "UnderlineColor": RED}), (", punteado", {"Underline": 4}), (" y solo palabras", {"Underline": 2})])
    b.p([("Tachado", {"StrikeThrough": True}), (", ", {}), ("tachado doble", {"DoubleStrikeThrough": True}), (", ", {}), ("versalitas", {"SmallCaps": True}), (", ", {}), ("mayúsculas", {"AllCaps": True}), (" y ", {}), ("texto oculto", {"Hidden": True}), (" al final.", {})])
    b.p([("H", {}), ("2", {"Subscript": True}), ("O, m", {}), ("2", {"Superscript": True}), (", 1.", {}), ("er", {"Superscript": True}), (" puesto y nota", {}), ("a", {"Superscript": True, "Italic": True})])
    b.p([("Rojo", {"Color": RED}), (", azul", {"Color": BLUE}), (", verde", {"Color": GREEN}), (" y ", {}), ("resaltado amarillo", {"Highlight": 7}), (" o ", {}), ("resaltado turquesa", {"Highlight": 3})])
    block = b.p("Una palabra con sombreado de fondo dentro de la frase.")
    b.find("sombreado", block).Font.Shading.BackgroundPatternColor = rgb("FFE4B5")
    b.p([("Espaciado expandido", {"Spacing": 2}), (", ", {}), ("comprimido", {"Spacing": -0.75}), (", ", {}), ("elevado", {"Position": 4}), (" y ", {}), ("escalado al 150 %", {"Scaling": 150})])
    b.lorem()


@recipe("02-fonts-en", "en", "Fonts and sizes", "font size kerning themeFont")
def _(b):
    b.p("Fonts and sizes", H1)
    for name in ("Calibri", "Cambria", "Arial", "Times New Roman", "Georgia", "Courier New", "Verdana", "Segoe UI"):
        b.p(f"{name}: {b.prose.sentence()}", Name=name)
    for size in (6, 8, 10.5, 12, 16, 24, 36, 48):
        b.p(f"This line is set in {size} points", Size=size)
    b.p([("Mixed ", {"Size": 9}), ("sizes ", {"Size": 28}), ("on one line ", {"Size": 14, "Name": "Georgia"}), ("raise its height.", {"Size": 9})])
    b.lorem(5, Name="Georgia", Size=10.5, Kerning=8)


@recipe("03-styles-builtin-es", "es", "Estilos integrados", "styles headings title quote charStyle outlineLevel")
def _(b):
    b.p("Informe de estilos", TITLE)
    b.p("Todos los estilos integrados habituales", SUBTITLE)
    for level, style in enumerate((H1, H2, H3, H4), 1):
        b.p(f"Título de nivel {level}", style)
        b.lorem(3)
    b.p("La claridad es una forma de cortesía.", QUOTE)
    b.p("Lo urgente no debe ocultar lo importante.", INTENSE_QUOTE)
    block = b.p("Un estilo de carácter fuerte y otro de énfasis en la misma frase.")
    b.find("fuerte", block).Style = b.doc.Styles(STRONG)
    b.find("énfasis", block).Style = b.doc.Styles(EMPHASIS)
    b.p("Epígrafe de muestra", CAPTION)


@recipe("04-styles-custom-en", "en", "Custom styles", "styles customStyle basedOn next charStyle toggleOff themeColor")
def _(b):
    styles = b.doc.Styles
    clause = styles.Add("QA Clause", 1)
    clause.BaseStyle = styles(-1)
    clause.Font.Name, clause.Font.Size, clause.Font.Bold = "Cambria", 12, True
    clause.ParagraphFormat.LeftIndent, clause.ParagraphFormat.SpaceBefore = 18, 10
    clause.ParagraphFormat.Shading.BackgroundPatternColor = rgb("EAF1F8")
    body = styles.Add("QA Clause Body", 1)
    body.BaseStyle = "QA Clause"
    body.Font.Bold = False
    body.ParagraphFormat.Alignment = 3
    clause.NextParagraphStyle = "QA Clause Body"
    clause.QuickStyle = body.QuickStyle = True
    term = styles.Add("QA Defined Term", 2)
    term.Font.Italic, term.Font.Color = True, BLUE
    heading = styles(H2)
    heading.Font.TextColor.ObjectThemeColor = 5
    heading.Font.TextColor.TintAndShade = -0.25
    b.p("Custom styles", H1)
    b.p("A modified built-in heading", H2)
    for i in range(3):
        b.p(f"Clause {i + 1}", "QA Clause")
        block = b.p("The Supplier delivers the goods. " + b.prose.paragraph(3), "QA Clause Body")
        b.find("Supplier", block).Style = "QA Defined Term"
    b.p([("Bold comes from the style, ", {}), ("but not here", {"Bold": False}), (", and returns.", {})], "QA Clause")


@recipe("05-paragraphs-es", "es", "Sangrías y espaciado", "align indent firstLine hanging spacing lineRule contextualSpacing")
def _(b):
    b.p("Sangrías y espaciado", H1)
    for align, label in ((0, "Izquierda"), (1, "Centrado"), (2, "Derecha"), (3, "Justificado")):
        b.p(f"{label}. {b.prose.paragraph(3)}", para={"Alignment": align})
    b.lorem(para={"LeftIndent": 36, "RightIndent": 54})
    b.lorem(para={"FirstLineIndent": 28.35})
    b.lorem(para={"LeftIndent": 42.55, "FirstLineIndent": -42.55})
    b.lorem(para={"LeftIndent": -20})
    b.lorem(para={"SpaceBefore": 24, "SpaceAfter": 0})
    b.lorem(para={"LineSpacingRule": 1})
    b.lorem(para={"LineSpacingRule": 2})
    b.lorem(para={"LineSpacingRule": 4, "LineSpacing": 13})
    b.lorem(para={"LineSpacingRule": 3, "LineSpacing": 22})
    b.lorem(para={"LineSpacingRule": 5, "LineSpacing": 15.6})
    for _i in range(3):
        block = b.lorem(1, para={"SpaceAfter": 18})
    b.doc.Styles(LIST_BULLET).NoSpaceBetweenParagraphsOfSameStyle = True
    for _i in range(3):
        b.lorem(1, style=LIST_BULLET)


@recipe("06-tabs-en", "en", "Tab stops", "tabs leader decimalTab barTab defaultTab")
def _(b):
    b.p("Tab stops and leaders", H1)
    def tabs(block, *stops):
        for position, align, leader in stops:
            block.ParagraphFormat.TabStops.Add(position, align, leader)
    for name, page in (("Introduction", 1), ("Method", 14), ("Conclusions", 128)):
        tabs(b.p(f"{name}\t{page}"), (440, 2, 1))
    for item, price in (("Paper", "12.50"), ("Ink cartridges", "1,240.00"), ("Delivery", "7.255")):
        tabs(b.p(f"\t{item}\t{price}"), (40, 0, 0), (300, 3, 2))
    tabs(b.p("Left\tCentre\tRight"), (225, 1, 0), (450, 2, 0))
    tabs(b.p("Signature\t"), (300, 0, 3))
    tabs(b.p("Before the bar\tafter the bar"), (150, 4, 0), (180, 0, 0))
    b.p("Default\tstops\tfollow\teach\tother")
    b.doc.DefaultTabStop = 42.5
    b.lorem()


@recipe("07-borders-shading-es", "es", "Bordes y sombreado", "borders shading betweenBorder")
def _(b):
    b.p("Bordes y sombreado", H1)
    def box(block, sides, style=1, width=8, color=GREY):
        for side in sides:
            border = block.ParagraphFormat.Borders(side)
            border.LineStyle, border.LineWidth, border.Color = style, width, color
    box(b.lorem(), (-1, -2, -3, -4))
    b.lorem()
    box(b.lorem(), (-2,), width=36, color=BLUE)
    box(b.lorem(), (-3,), style=7, width=6)
    start = b.end
    for _i in range(3):
        b.lorem(1)
    box(b.doc.Range(start, b.end), (-1, -2, -3, -4, -5), width=4)
    block = b.lorem()
    block.ParagraphFormat.Shading.BackgroundPatternColor = rgb("FFF2CC")
    block = b.p("Texto con borde de carácter en una palabra destacada.")
    b.find("destacada", block).Font.Borders(1).LineStyle = 1


@recipe("08-breaks-en", "en", "Pagination controls", "pageBreak pageBreakBefore keepNext keepLines widowControl lineBreak nbsp noBreakHyphen softHyphen")
def _(b):
    b.p("Pagination controls", H1)
    b.p("First line\vsecond line after a manual break\vthird line")
    b.p("A price of 1\u00a0200\u00a0EUR, a non\u001ebreaking hyphen and an extra\u001fordinarily long word.")
    for _i in range(8):
        b.lorem(6)
    b.p("This heading stays with the next paragraph", H2, para={"KeepWithNext": True})
    b.lorem(8, para={"KeepTogether": True})
    b.lorem(8, para={"WidowControl": False})
    b.tail().InsertBreak(7)
    b.p("After a manual page break", H2)
    b.lorem(4)
    b.p("Always starts a page", H2, para={"PageBreakBefore": True})
    b.lorem(4)


# Lists ------------------------------------------------------------------------
@recipe("09-lists-basic-es", "es", "Listas sencillas", "bullets numbering listStyle nestedList")
def _(b):
    b.p("Listas sencillas", H1)
    for item in ("Revisar el pedido", "Preparar el envío", "Avisar al cliente"):
        b.p(item, LIST_BULLET)
    b.p("Lista numerada")
    for item in ("Abrir la caja", "Montar la base", "Conectar la corriente"):
        b.p(item, LIST_NUMBER)
    b.p("Viñetas con niveles")
    start = b.end
    levels = (1, 2, 2, 3, 1, 2)
    for i, _level in enumerate(levels):
        b.p(f"Elemento {i + 1}")
    block = b.doc.Range(start, b.end)
    block.ListFormat.ApplyListTemplate(b.word.ListGalleries(1).ListTemplates(1), False, 0, 2)
    for i, level in enumerate(levels, 1):
        block.Paragraphs(i).Range.ListFormat.ListLevelNumber = level
    b.lorem()


def outline_template(b, name, link_headings=False):
    template = b.doc.ListTemplates.Add(True, name)
    formats = (("%1.", 0), ("%1.%2.", 0), ("(%3)", 4), ("%4)", 2))  # decimal, decimal, a, i
    for i, (text, number_style) in enumerate(formats, 1):
        level = template.ListLevels(i)
        level.NumberFormat, level.NumberStyle = text, number_style
        level.TrailingCharacter = 0
        level.NumberPosition, level.TextPosition, level.TabPosition = 18 * (i - 1), 18 * (i - 1) + 28, 18 * (i - 1) + 28
        level.StartAt, level.ResetOnHigher = 1, i - 1
        if link_headings and i <= 3:
            level.LinkedStyle = b.doc.Styles((H1, H2, H3)[i - 1]).NameLocal
    return template


def apply_levels(b, template, levels):
    start = b.end
    for _level in levels:
        b.lorem(1)
    block = b.doc.Range(start, b.end)
    block.ListFormat.ApplyListTemplate(template, False, 0, 2)
    for i, level in enumerate(levels, 1):
        block.Paragraphs(i).Range.ListFormat.ListLevelNumber = level
    return block


@recipe("10-lists-multilevel-en", "en", "Multilevel legal numbering", "multilevelList linkedHeadings lowerLetter lowerRoman")
def _(b):
    outline_template(b, "QAHeadings", link_headings=True)
    for chapter in ("Definitions", "Obligations", "Termination"):
        b.p(chapter, H1)
        for topic in ("General", "Specific"):
            b.p(topic, H2)
            b.lorem(2)
        b.p("Detail", H3)
    b.p("The same scheme in body text")
    apply_levels(b, outline_template(b, "QALegal"), (1, 2, 3, 4, 4, 3, 2, 1, 2))


@recipe("11-lists-restart-es", "es", "Listas reiniciadas", "restartNumbering startAt continueList upperRoman customBullet")
def _(b):
    b.p("Listas reiniciadas y continuadas", H1)
    template = b.doc.ListTemplates.Add(False, "QANumeros")
    level = template.ListLevels(1)
    level.NumberFormat, level.NumberStyle = "%1)", 0
    level.NumberPosition, level.TextPosition, level.TabPosition = 18, 40, 40
    def numbered(count, keep):
        start = b.end
        for _i in range(count):
            b.lorem(1)
        b.doc.Range(start, b.end).ListFormat.ApplyListTemplate(template, keep, 0, 2)
    numbered(3, False)
    b.p("Se reinicia en uno.")
    numbered(3, False)
    b.p("Continúa la anterior.")
    numbered(2, True)
    b.p("Empieza en el número siete, con romanos.")
    roman = b.doc.ListTemplates.Add(False, "QARomanos")
    roman.ListLevels(1).NumberFormat, roman.ListLevels(1).NumberStyle, roman.ListLevels(1).StartAt = "%1.", 1, 7
    start = b.end
    for _i in range(3):
        b.lorem(1)
    b.doc.Range(start, b.end).ListFormat.ApplyListTemplate(roman, False, 0, 2)
    bullet = b.doc.ListTemplates.Add(False, "QAVineta")
    bullet.ListLevels(1).NumberFormat, bullet.ListLevels(1).NumberStyle = "\u2192", 23
    bullet.ListLevels(1).Font.Name, bullet.ListLevels(1).Font.Color = "Segoe UI Symbol", BLUE
    start = b.end
    for _i in range(3):
        b.lorem(1)
    b.doc.Range(start, b.end).ListFormat.ApplyListTemplate(bullet, False, 0, 2)
    # "Restart at 1" in the interface reuses the abstract list with an override;
    # through COM Word copies the abstract list instead.
    def restart(parts):
        numbering = "word/numbering.xml"
        abstract = re.search(r'<w:num w:numId="1"[^>]*>(<w:abstractNumId [^>]*/>)', parts[numbering].decode()).group(1)
        override = f'<w:num w:numId="90">{abstract}<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>'
        injected.sub(parts, "</w:num>(?!.*</w:num>)", "</w:num>" + override, numbering)
        parts["word/document.xml"] = parts["word/document.xml"].replace(b'<w:numId w:val="2"/>', b'<w:numId w:val="90"/>')
    yield Phase(restart)


# Tables -----------------------------------------------------------------------
@recipe("12-tables-basic-en", "en", "Basic tables", "table grid cellAlign vAlign cellShading cellBorders rowHeight tableAlign cellMargins")
def _(b):
    b.p("Basic tables", H1)
    table = b.table([["Item", "Quantity", "Unit price", "Total"], ["Desk", "4", "310.00", "1,240.00"], ["Lamp", "10", "28.50", "285.00"], ["Chair", "8", "95.00", "760.00"]])
    table.Rows(1).Range.Font.Bold = True
    table.Rows(1).Shading.BackgroundPatternColor = rgb("D9E2F3")
    for column in (2, 3, 4):
        for row in range(1, 5):
            table.Cell(row, column).Range.ParagraphFormat.Alignment = 2
    b.p("Fixed widths, tall rows and vertical alignment")
    table = b.table([["Top", "Middle", "Bottom"], ["exact", "height", "row"]])
    table.AllowAutoFit = False
    for i, width in enumerate((80, 200, 120), 1):
        table.Columns(i).Width = width
    table.Rows(1).HeightRule, table.Rows(1).Height = 1, 60
    table.Rows(2).HeightRule, table.Rows(2).Height = 2, 24
    for i, align in enumerate((0, 1, 3), 1):
        table.Cell(1, i).VerticalAlignment = align
    table.Rows.Alignment = 1
    cell = table.Cell(1, 2)
    for side in (-1, -2, -3, -4):
        cell.Borders(side).LineStyle, cell.Borders(side).LineWidth, cell.Borders(side).Color = 1, 18, RED
    b.p("Percentage width with wide cell margins")
    table = b.table([["One", b.prose.paragraph(2)], ["Two", b.prose.paragraph(3)]])
    table.PreferredWidthType, table.PreferredWidth = 2, 75
    table.LeftPadding = table.RightPadding = 12
    table.TopPadding = table.BottomPadding = 6
    b.lorem()


@recipe("13-tables-merged-es", "es", "Celdas combinadas", "table gridSpan vMerge splitCell diagonalBorder textDirection")
def _(b):
    b.p("Celdas combinadas", H1)
    table = b.table([[f"F{r}C{c}" for c in range(1, 6)] for r in range(1, 6)])
    table.Cell(1, 1).Merge(table.Cell(1, 5))
    table.Cell(1, 1).Range.Text = "Cabecera sobre cinco columnas"
    table.Cell(2, 1).Merge(table.Cell(4, 1))
    table.Cell(2, 1).Range.Text = "Tres filas"
    table.Cell(3, 3).Merge(table.Cell(4, 4))
    table.Cell(3, 3).Range.Text = "Bloque de dos por dos"
    table.Cell(5, 5).Split(1, 2)
    b.p("Texto vertical y diagonal")
    table = b.table([["Vertical", "Normal"], ["", "Celda tachada"]])
    table.Cell(1, 1).Range.Orientation = 2
    table.Rows(1).HeightRule, table.Rows(1).Height = 1, 70
    table.Cell(2, 1).Borders(-7).LineStyle = 1
    b.lorem()


@recipe("14-tables-nested-en", "en", "Nested tables", "nestedTable table listInTable")
def _(b):
    b.p("Nested tables", H1)
    table = b.table([["Outer A1", "Outer B1"], ["", "Outer B2"]])
    inner = b.doc.Tables.Add(table.Cell(2, 1).Range, 2, 2)
    inner.Borders.Enable = True
    for r in (1, 2):
        for c in (1, 2):
            inner.Cell(r, c).Range.Text = f"Inner {r}.{c}"
    cell = table.Cell(1, 2).Range
    cell.Text = "First point\rSecond point\rThird point"
    table.Cell(1, 2).Range.ListFormat.ApplyBulletDefault(2)
    b.lorem()


@recipe("15-tables-styled-es", "es", "Tablas con estilo", "tableStyle banding tableLook customTableStyle")
def _(b):
    b.p("Tablas con estilo", H1)
    rows = [["Zona", "Enero", "Febrero", "Marzo", "Total"], ["Norte", "120", "134", "150", "404"], ["Sur", "98", "101", "99", "298"], ["Este", "76", "80", "91", "247"], ["Suma", "294", "315", "340", "949"]]
    for number in (-159, -167, -173, -163):  # light shading, medium shading, dark, medium list
        table = b.table(rows, number)
        table.ApplyStyleLastRow, table.ApplyStyleRowBands = True, True
        b.p("")
    custom = b.doc.Styles.Add("QA Tabla", 3)
    custom.Table.RowStripe = 1
    custom.Table.Borders(-1).LineStyle = custom.Table.Borders(-3).LineStyle = 1
    head = custom.Table.Condition(0)
    head.Shading.BackgroundPatternColor, head.Font.Bold, head.Font.Color = rgb("1F3864"), True, 0xFFFFFF
    custom.Table.Condition(3).Shading.BackgroundPatternColor = rgb("E8EEF7")
    custom.Table.Condition(4).Font.Bold = True
    table = b.table(rows, "QA Tabla")
    table.ApplyStyleFirstColumn = True
    b.p("La misma tabla sin columna destacada")
    table = b.table(rows, "QA Tabla")
    table.ApplyStyleFirstColumn = table.ApplyStyleHeadingRows = False
    b.p("Fin.")


@recipe("16-tables-long-en", "en", "Long table with a repeated header", "table repeatHeader cantSplit rowAcrossPages")
def _(b):
    b.p("Inventory", H1)
    rows = [["Code", "Description", "Stock"]]
    rows += [[f"NM-{i:03d}", b.prose.paragraph(1 + i % 3), str(i * 7 % 50)] for i in range(1, 91)]
    table = b.table(rows)
    for i, width in enumerate((60, 330, 60), 1):
        table.Columns(i).Width = width
    table.Rows(1).HeadingFormat = True
    table.Rows(1).Range.Font.Bold = True
    for row in range(2, 40):
        table.Rows(row).AllowBreakAcrossPages = False
    b.lorem()


# Images -----------------------------------------------------------------------
@recipe("17-images-inline-es", "es", "Imágenes en línea", "imageInline png jpeg gif crop altText imageBorder caption")
def _(b):
    b.p("Imágenes en línea", H1)
    def picture(name, width=None, alt=""):
        block = b.p("")
        shape = b.doc.InlineShapes.AddPicture(b.images[name], False, True, b.doc.Range(block.Start, block.Start))
        shape.LockAspectRatio = True
        if width:
            shape.Height, shape.Width = shape.Height * width / shape.Width, width
        shape.AlternativeText = alt
        return shape
    picture("landscape", 300, "Colinas verdes bajo un cielo azul")
    b.p("Figura 1. Paisaje dibujado por código", CAPTION)
    cropped = picture("photo", 260, "Atardecer recortado")
    cropped.PictureFormat.CropLeft, cropped.PictureFormat.CropTop = 30, 20
    cropped.PictureFormat.CropRight = 15
    bordered = picture("bars", 200)
    bordered.Line.Visible, bordered.Line.Weight, bordered.Line.ForeColor.RGB = True, 2, BLUE
    picture("anim", 80)
    block = b.p("Un logotipo  dentro de la línea de texto.")
    at = block.Start + len("Un logotipo ")
    logo = b.doc.InlineShapes.AddPicture(b.images["logo"], False, True, b.doc.Range(at, at))
    logo.Width = logo.Height = 20
    b.lorem()


@recipe("18-images-floating-en", "en", "Floating images", "imageFloating wrapSquare wrapTight wrapTopBottom behindText inFront rotation anchor")
def _(b):
    b.p("Floating images", H1)
    ratio = {"landscape": 0.625, "photo": 0.625, "bars": 0.625, "logo": 1}
    def floating(name, wrap, left, top, width, side=None):
        anchor = b.lorem(7)
        # Shapes.AddPicture ignores its anchor in a hidden Word; converting an
        # inline picture keeps it.
        inline = b.doc.InlineShapes.AddPicture(b.images[name], False, True, b.doc.Range(anchor.Start, anchor.Start))
        inline.Width, inline.Height = width, width * ratio[name]
        shape = inline.ConvertToShape()
        shape.WrapFormat.Type = wrap
        shape.RelativeHorizontalPosition = shape.RelativeVerticalPosition = 2  # column, paragraph
        shape.Left, shape.Top = left, top
        if side is not None:
            shape.WrapFormat.Side = side
        return shape
    square = floating("landscape", 0, 0, 0, 150)
    square.WrapFormat.DistanceRight = 12
    tight = floating("logo", 1, 300, 10, 90)
    tight.AlternativeText = "Round logo"
    floating("bars", 4, 100, 20, 200)
    behind = floating("photo", 3, 200, 0, 120)
    behind.ZOrder(5)
    rotated = floating("bars", 0, 0, 10, 130)
    rotated.AlternativeText = "ROTATED"
    aligned = floating("landscape", 0, 0, 0, 120)
    aligned.RelativeHorizontalPosition, aligned.Left = 0, -999996  # right margin
    aligned.RelativeVerticalPosition, aligned.Top = 0, -999997  # bottom margin
    b.lorem(8)
    # Rotating a picture is ignored too while Word is hidden.
    yield Phase(lambda parts: injected.sub(parts, r'(descr="ROTATED".*?<a:xfrm)(>)', r'\1 rot="1200000"\2'))


# Headers, sections --------------------------------------------------------------
def page_of(b, footer_range, label, joiner):
    footer_range.Text = label
    b.story_field(footer_range, "PAGE")
    footer_range.InsertAfter(joiner)
    b.story_field(footer_range, "NUMPAGES")


@recipe("19-header-footer-es", "es", "Cabecera y pie", "header footer pageField numPagesField headerImage")
def _(b):
    section = b.doc.Sections(1)
    header = section.Headers(1).Range
    header.Text = "Cooperativa Valdoria\t\tMemoria anual"
    start = section.Headers(1).Range
    start.Collapse(1)
    section.Headers(1).Range.InlineShapes.AddPicture(b.images["logo-small"], False, True, start)
    page_of(b, section.Footers(1).Range, "Página ", " de ")
    section.Footers(1).Range.ParagraphFormat.Alignment = 1
    b.p("Memoria anual", H1)
    for _i in range(14):
        b.lorem(6)


@recipe("20-header-first-even-en", "en", "Different first and even headers", "header footer titlePage evenAndOddHeaders pageBorders lineNumbers")
def _(b):
    section = b.doc.Sections(1)
    section.PageSetup.DifferentFirstPageHeaderFooter = True
    section.PageSetup.OddAndEvenPagesHeaderFooter = True
    for index, label in ((1, "Odd"), (2, "First"), (3, "Even")):
        section.Headers(index).Range.Text = f"{label} page header"
        page_of(b, section.Footers(index).Range, f"{label} footer, page ", " of ")
    section.Headers(3).Range.ParagraphFormat.Alignment = 2
    section.Borders.Enable = True
    section.PageSetup.LineNumbering.Active = True
    section.PageSetup.LineNumbering.CountBy = 5
    b.p("First and even pages", H1)
    for _i in range(26):
        b.lorem(5)


@recipe("21-sections-es", "es", "Secciones y orientación", "section landscape margins pageSize sectionHeaders pageNumberFormat pageNumberStart oddPage gutter")
def _(b):
    b.p("Preliminares", H1)
    b.lorem(5)
    b.section_break(2)
    b.p("Tabla apaisada", H1)
    b.table([[f"Dato {r}.{c}" for c in range(1, 9)] for r in range(1, 6)])
    b.lorem()
    b.section_break(2)
    b.p("Formato A5 con encuadernación", H1)
    for _i in range(5):
        b.lorem(5)
    b.section_break(5)
    b.p("Empieza en página impar", H1)
    b.lorem()
    sections = b.doc.Sections
    sections(2).PageSetup.Orientation = 1
    sections(3).PageSetup.PageWidth, sections(3).PageSetup.PageHeight = 419.55, 595.3
    sections(3).PageSetup.LeftMargin = sections(3).PageSetup.RightMargin = 42.5
    sections(3).PageSetup.Gutter = 14.2
    for i in range(2, 5):
        sections(i).Headers(1).LinkToPrevious = False
        sections(i).Footers(1).LinkToPrevious = i == 3
    for i in range(1, 5):
        sections(i).Headers(1).Range.Text = f"Cabecera de la sección {i}"
    for i, style in ((1, 2), (2, 0), (4, 0)):
        footer = sections(i).Footers(1)
        footer.Range.Text = "Pág. "
        b.story_field(footer.Range, "PAGE")
        footer.PageNumbers.NumberStyle = style
        footer.PageNumbers.RestartNumberingAtSection = i != 4
        if i != 4:
            footer.PageNumbers.StartingNumber = 1


@recipe("22-columns-en", "en", "Columns", "columns columnBreak columnSeparator unequalColumns continuousSection")
def _(b):
    b.p("Newsletter", TITLE)
    b.lorem(3)
    b.section_break(3)
    for _i in range(5):
        b.lorem(5)
    b.section_break(3)
    b.p("Three narrow columns", H2)
    b.lorem(4)
    b.tail().InsertBreak(8)
    b.lorem(6)
    b.section_break(3)
    b.p("Unequal columns", H2)
    for _i in range(3):
        b.lorem(5)
    b.section_break(3)
    b.lorem(3)
    sections = b.doc.Sections
    sections(2).PageSetup.TextColumns.SetCount(2)
    sections(2).PageSetup.TextColumns.LineBetween = True
    sections(3).PageSetup.TextColumns.SetCount(3)
    unequal = sections(4).PageSetup.TextColumns
    unequal.SetCount(2)
    unequal.EvenlySpaced = False
    unequal(1).Width, unequal(1).SpaceAfter = 130, 24
    unequal(2).Width = 295


# Notes and references ------------------------------------------------------------
@recipe("23-footnotes-es", "es", "Notas al pie", "footnotes customMark footnoteFormatting footnoteInTable")
def _(b):
    b.p("Notas al pie", H1)
    for i in range(6):
        block = b.lorem(5)
        at = block.Start + block.Text.index(".") + 1
        b.doc.Footnotes.Add(b.doc.Range(at, at), Text=f"Nota {i + 1}. {b.prose.sentence()}")
    block = b.p("Una nota con marca propia.")
    b.doc.Footnotes.Add(b.doc.Range(block.End - 2, block.End - 2), "*", "Aclaración con asterisco.")
    note = b.doc.Footnotes(2).Range
    note.InsertAfter(" Fuente consultada en el archivo.")
    b.find("archivo", note).Font.Italic = True
    table = b.table([["Partida", "Importe"], ["Transporte", "1.200"]])
    cell = table.Cell(2, 1).Range
    b.doc.Footnotes.Add(b.doc.Range(cell.End - 1, cell.End - 1), Text="Incluye el seguro.")
    b.lorem()


@recipe("24-endnotes-en", "en", "Endnotes", "endnotes endnoteNumberFormat footnotes")
def _(b):
    b.p("Endnotes", H1)
    b.doc.Endnotes.NumberStyle = 2
    for i in range(5):
        block = b.lorem(4)
        b.doc.Endnotes.Add(b.doc.Range(block.End - 1, block.End - 1), Text=f"Source {i + 1}: {b.prose.sentence()}")
    block = b.lorem(2)
    b.doc.Footnotes.Add(b.doc.Range(block.End - 1, block.End - 1), Text="A footnote living next to endnotes.")


@recipe("25-toc-es", "es", "Tabla de contenido", "toc headings hyperlinkedToc tableOfFigures caption seqField")
def _(b):
    b.p("Índice", TITLE)
    toc_at = b.p("")
    b.p("Índice de figuras", SUBTITLE)
    figures_at = b.p("")
    b.tail().InsertBreak(7)
    for chapter in ("Antecedentes", "Desarrollo", "Resultados"):
        b.p(chapter, H1)
        b.lorem(6)
        for topic in ("Alcance", "Medios"):
            b.p(f"{topic} de {chapter.lower()}", H2)
            b.lorem(6)
            b.p("Observaciones", H3)
            b.lorem(5)
        block = b.p("Figura ", CAPTION)
        b.field(b.doc.Range(block.End - 1, block.End - 1), "SEQ Figura \\* ARABIC")
        last = b.doc.Paragraphs(b.doc.Paragraphs.Count - 1).Range
        b.doc.Range(last.End - 1, last.End - 1).InsertAfter(f". {chapter} en imágenes")
    b.field(b.doc.Range(figures_at.Start, figures_at.Start), 'TOC \\h \\z \\c "Figura"')
    b.doc.TablesOfContents.Add(b.doc.Range(toc_at.Start, toc_at.Start), True, 1, 3, UseHyperlinks=True)
    b.doc.Repaginate()
    b.doc.TablesOfContents(1).Update()
    b.doc.Fields.Update()


@recipe("26-fields-en", "en", "Fields", "dateField ifField mergeField formulaField docPropertyField nestedField lockedField symbolField")
def _(b):
    b.p("Fields", H1)
    b.field_paragraph("Locked date: ", 'DATE \\@ "d MMMM yyyy"')
    b.field_paragraph("Page: ", "PAGE")
    b.field_paragraph("Pages: ", "NUMPAGES")
    b.field_paragraph("Sum: ", "= 12 * (3 + 4)")
    b.field_paragraph("Condition: ", 'IF 5 > 3 "greater" "smaller"')
    b.field_paragraph("Dear ", "MERGEFIELD FirstName \\* MERGEFORMAT")
    b.field_paragraph("Property: ", "DOCPROPERTY Title")
    b.field_paragraph("Quote: ", 'QUOTE "literal text"')
    b.field_paragraph("Symbol: ", "SYMBOL 169")
    outer = b.field_paragraph("Nested: ", 'IF 1 = 1 "page " "none"')
    code = outer.Code
    at = b.find('page ', code)
    b.doc.Fields.Add(b.doc.Range(at.End, at.End), -1, "PAGE", False)
    outer.Update()
    b.lorem()
    # A date result would differ on every run, so it is fixed and locked.
    b.doc.Fields(1).Result.Text = "15 January 2026"
    b.doc.Fields(1).Locked = True


@recipe("27-crossrefs-es", "es", "Marcadores y referencias", "bookmarks refField pageRefField crossReference overlappingBookmarks")
def _(b):
    b.p("Marcadores y referencias", H1)
    first = b.p("Condiciones de entrega", H2)
    body = b.lorem(4)
    b.doc.Bookmarks.Add("entrega", b.doc.Range(first.Start, first.End - 1))
    b.doc.Bookmarks.Add("detalle_entrega", b.doc.Range(first.Start, body.End - 1))
    b.doc.Bookmarks.Add("punto", b.doc.Range(body.Start + 5, body.Start + 5))
    b.tail().InsertBreak(7)
    b.p("Referencias", H2)
    b.field_paragraph("Véase ", "REF entrega \\h")
    b.field_paragraph("En la página ", "PAGEREF entrega \\h")
    block = b.p("Referencia a título: ")
    b.doc.Range(block.End - 1, block.End - 1).InsertCrossReference(1, -1, 1, True)
    block = b.p("Referencia inexistente: ")
    field = b.field(b.doc.Range(block.End - 1, block.End - 1), "REF entrega \\p \\h")
    field.Update()
    b.lorem()


@recipe("28-hyperlinks-en", "en", "Hyperlinks", "hyperlink externalLink anchorLink tooltip mailto imageLink")
def _(b):
    target = b.p("Hyperlinks", H1)
    b.doc.Bookmarks.Add("top", b.doc.Range(target.Start, target.Start))
    def link(text, word, address="", anchor="", tip=""):
        b.doc.Hyperlinks.Add(b.find(word, b.p(text)), address, anchor, tip)
    link("Visit the project site for details.", "project site", "https://www.example.com/path?a=1&b=2#part")
    link("With a tooltip on this one.", "tooltip", "https://example.org/", tip="Opens an example page")
    link("Write to the office any day.", "office", "mailto:hello@example.com?subject=Doclight")
    link("Back to the top of the page.", "top", anchor="top")
    block = b.p("Formatted link text")
    b.doc.Hyperlinks.Add(b.find("link text", block), "https://example.net/formatted")
    b.find("text", block).Font.Bold = True
    block = b.p("")
    picture = b.doc.InlineShapes.AddPicture(b.images["logo"], False, True, b.doc.Range(block.Start, block.Start))
    picture.Width = picture.Height = 48
    b.doc.Hyperlinks.Add(picture, "https://example.com/logo")


# Review -----------------------------------------------------------------------
def comment(b, block, word, text):
    return b.doc.Comments.Add(b.find(word, block) if word else block, text)


@recipe("29-comments-es", "es", "Comentarios", "comments overlappingComments multiParagraphComment commentInTable twoAuthors")
def _(b):
    b.p("Comentarios", H1)
    first = b.p("El plazo de entrega se fija en treinta días naturales desde la firma.")
    second = b.p("El precio incluye el transporte y la puesta en marcha.")
    comment(b, first, "treinta días", "¿Naturales o hábiles?")
    comment(b, first, "plazo de entrega se fija en treinta", "Comentario que solapa con el anterior.")
    b.doc.Comments.Add(b.doc.Range(first.Start + 10, second.End - 5), "Afecta a dos párrafos.")
    table = b.table([["Concepto", "Valor"], ["Fianza", "10 %"]])
    b.doc.Comments.Add(b.doc.Range(table.Cell(2, 2).Range.Start, table.Cell(2, 2).Range.End - 1), "Confirmar porcentaje.")
    b.lorem()
    yield Phase(next_author="Marc Soler")
    noted = b.doc.Comments.Add(b.find("puesta en marcha"), "Primer párrafo del comentario.")
    noted.Range.InsertAfter("\rSegundo párrafo, con más detalle.")


@recipe("30-comments-threads-en", "en", "Comment threads", "comments commentReplies resolvedComments twoAuthors", author="Nora Whitfield")
def _(b):
    b.p("Comment threads", H1)
    b.p("The delivery window opens in April and closes in June.")
    b.p("Payment is due within thirty days of the invoice date.")
    b.p("Either party may end the agreement in writing.")
    b.doc.Comments.Add(b.find("April"), "Could this start in March?")
    b.doc.Comments.Add(b.find("thirty days"), "Finance prefers sixty.")
    b.doc.Comments.Add(b.find("in writing"), "Does e-mail count?")
    yield Phase(next_author="Owen Tate")
    replies = (("April", "March is too early for the plant."), ("thirty days", "Agreed with finance: thirty."))
    for word, text in replies:
        for item in b.doc.Comments:
            if item.Ancestor is None and item.Scope.Text == word:
                item.Replies.Add(item.Scope, text)
                break
    yield Phase(next_author="Nora Whitfield")
    for item in b.doc.Comments:
        if item.Ancestor is None and item.Scope.Text == "April":
            item.Replies.Add(item.Scope, "Fine, leave it as it is.")
            break
    for item in b.doc.Comments:
        if item.Ancestor is None and item.Scope.Text == "thirty days":
            item.Done = True


@recipe("31-tracked-text-es", "es", "Inserciones y eliminaciones", "trackedInsert trackedDelete trackedParagraphMark twoAuthors trackChangesOn")
def _(b):
    b.p("Control de cambios", H1)
    b.p("La cooperativa entregará el informe el lunes en la sede central.")
    b.p("Este párrafo desaparecerá por completo.")
    b.p("Este párrafo se une")
    b.p("con el siguiente al borrar la marca.")
    b.lorem()
    yield Phase()
    b.doc.TrackRevisions = True
    b.find("lunes").Text = "martes"
    b.find("informe").InsertAfter(" definitivo")
    b.find("Este párrafo desaparecerá por completo.").Paragraphs(1).Range.Delete()
    joined = b.find("Este párrafo se une")
    b.doc.Range(joined.End, joined.End + 1).Delete()
    yield Phase(next_author="Marc Soler")
    b.find("sede central").InsertAfter(" o por correo electrónico")
    b.find("definitivo").Delete()  # deletes another author's insertion
    b.find("con el siguiente").InsertBefore("Un párrafo nuevo.\r")


@recipe("32-tracked-moves-en", "en", "Tracked moves", "trackedMoveFrom trackedMoveTo", author="Owen Tate")
def _(b):
    b.p("Tracked moves", H1)
    b.p("[[FROM]]")
    b.lorem(3)
    b.p("[[TO]]")
    b.lorem(3)
    yield Phase(lambda parts: injected.tracked_move(
        parts, "[[FROM]]", "[[TO]]", "This whole paragraph moved further down.", "Owen Tate", "2026-01-15T09:00:00Z"))


@recipe("33-tracked-format-es", "es", "Cambios de formato", "trackedRunFormat trackedParagraphFormat trackedTableRow trackedStyle")
def _(b):
    b.p("Cambios de formato", H1)
    for text in ("Una frase que pasará a negrita.", "Un párrafo que se centrará.", "Un título futuro"):
        b.p(text)
    b.table([["Concepto", "Importe"], ["Alquiler", "900"], ["Luz", "120"], ["Agua", "40"]])
    b.lorem()
    yield Phase()
    b.doc.TrackRevisions = True
    b.find("pasará a negrita").Font.Bold = True
    b.find("frase").Font.Color = RED
    b.find("Un párrafo que se centrará.").ParagraphFormat.Alignment = 1
    b.find("Un título futuro").Paragraphs(1).Style = b.doc.Styles(H2)
    table = b.doc.Tables(1)
    table.Rows(3).Delete()
    table.Rows.Add()
    table.Cell(table.Rows.Count, 1).Range.Text = "Limpieza"


# Objects ----------------------------------------------------------------------
@recipe("34-equations-en", "en", "Equations", "mathInline mathDisplay fraction radical integral matrix sum")
def _(b):
    b.p("Equations", H1)
    def display(linear):
        block = b.p(linear)
        zone = b.doc.Range(block.Start, block.End - 1)
        b.doc.OMaths.Add(zone)
        block.OMaths(1).BuildUp()
    display("x=(-b±√(b^2-4ac))/2a")
    display("∑_(k=0)^n▒〖(n¦k) x^k a^(n-k) 〗=(x+a)^n")
    display("∫_0^∞▒〖e^(-x^2 ) dx〗=√π/2")
    display("A=[■(a&b@c&d)]")
    block = b.p("The area is πr^2 for a circle of radius r.")
    zone = b.find("πr^2", block)
    b.doc.OMaths.Add(zone)
    block.OMaths(1).BuildUp()
    b.lorem()


@recipe("35-shapes-es", "es", "Formas y cuadros de texto", "shape textBox connector wordArt groupShape shapeFill")
def _(b):
    b.p("Formas y cuadros de texto", H1)
    anchor = b.lorem(4)
    at = b.doc.Range(anchor.Start, anchor.Start)
    shapes = b.doc.Shapes
    box = shapes.AddTextbox(1, 90, 260, 180, 70, at)
    box.TextFrame.TextRange.Text = "Cuadro de texto\rcon dos párrafos"
    box.TextFrame.TextRange.Paragraphs(1).Range.Font.Bold = True
    box.WrapFormat.Type = 0
    rounded = shapes.AddShape(5, 300, 260, 140, 60, at)
    rounded.Fill.ForeColor.RGB, rounded.Line.Weight = rgb("70AD47"), 2.25
    rounded.TextFrame.TextRange.Text = "Forma con texto"
    ellipse = shapes.AddShape(9, 90, 380, 80, 80, at)
    ellipse.Fill.TwoColorGradient(1, 1)
    star = shapes.AddShape(92, 200, 380, 80, 80, at)
    line = shapes.AddLine(300, 400, 430, 450, at)
    line.Line.EndArrowheadStyle = 2
    ellipse.Name, star.Name = "QA elipse", "QA estrella"
    shapes.AddTextEffect(0, "Texto decorativo", "Arial", 28, False, False, 90, 500, at)
    b.p("[[GRUPO]]")
    for _i in range(4):
        b.lorem(5)
    yield Phase(lambda parts: injected.group_shape(parts, "[[GRUPO]]"))


@recipe("36-smartart-en", "en", "SmartArt", "smartArt", timeout=180)
def _(b):
    b.p("Process", H1)
    layouts = b.word.SmartArtLayouts
    for wanted, labels in (("process1", ("Collect", "Review", "Publish")), ("hierarchy1", ("Board", "Office", "Plant"))):
        layout = next(layouts(i) for i in range(1, layouts.Count + 1) if layouts(i).Id.endswith("/" + wanted))
        block = b.p("")
        shape = b.doc.InlineShapes.AddSmartArt(layout, b.doc.Range(block.Start, block.Start))
        nodes = shape.SmartArt.AllNodes
        for i, label in enumerate(labels, 1):
            nodes(i).TextFrame2.TextRange.Text = label
        shape.Width, shape.Height = 380, 170
    b.lorem()


@recipe("37-charts-es", "es", "Gráficos", "chart embeddedWorkbook")
def _(b):
    b.p("Gráficos", H1)
    for marker in ("[[BARRAS]]", "[[TARTA]]"):
        b.p(marker)
    b.lorem()
    def edit(parts):
        injected.chart(parts, "[[BARRAS]]", 1, "bar", "Ventas por zona", ["Norte", "Sur", "Este"], [("2024", [120, 95, 80]), ("2025", [138, 90, 97])])
        injected.chart(parts, "[[TARTA]]", 2, "pie", "Reparto del gasto", ["Personal", "Energía", "Transporte", "Otros"], [("Gasto", [48, 22, 18, 12])])
    yield Phase(edit)


@recipe("38-ole-en", "en", "Embedded object", "ole embeddedDocument vml")
def _(b):
    b.p("Embedded object", H1)
    b.p("[[OLE]]")
    b.lorem()
    preview = Path(b.images["bars"]).read_bytes()
    yield Phase(lambda parts: injected.embedded_document(parts, "[[OLE]]", preview, "Text inside the embedded document."))


@recipe("39-content-controls-es", "es", "Controles de contenido", "contentControl dropdown checkbox datePicker richTextControl dataBinding placeholder")
def _(b):
    b.p("Formulario de alta", H1)
    def control(label, kind, title):
        block = b.p(label)
        item = b.doc.ContentControls.Add(kind, b.doc.Range(block.End - 1, block.End - 1))
        item.Title, item.Tag = title, title.lower().replace(" ", "_")
        return item
    control("Nombre: ", 1, "Nombre").Range.Text = "Lucía Ferrer"
    choice = control("Provincia: ", 4, "Provincia")
    for i, name in enumerate(("Valdoria", "Puertoclaro", "Montesol"), 1):
        choice.DropdownListEntries.Add(name, str(i))
    choice.DropdownListEntries(2).Select()
    control("Acepta las condiciones: ", 8, "Acepta").Checked = True
    date = control("Fecha: ", 6, "Fecha")
    date.DateDisplayFormat, date.DateDisplayLocale = "dd/MM/yyyy", 3082
    date.Range.Text = "15/01/2026"
    notes = control("Observaciones: ", 1, "Observaciones")
    # Early binding cannot pass this method's empty object arguments.
    dynamic.Dispatch(notes._oleobj_).SetPlaceholderText(None, None, "Escriba aquí sus observaciones")
    part = b.doc.CustomXMLParts.Add('<alta xmlns="urn:lightsuite:qa"><codigo>VA-0042</codigo></alta>')
    bound = control("Código vinculado: ", 1, "Codigo")
    bound.XMLMapping.SetMapping("/q:alta/q:codigo", 'xmlns:q="urn:lightsuite:qa"', part)
    start = b.end
    b.lorem(2)
    b.lorem(2)
    block = b.doc.ContentControls.Add(0, b.doc.Range(start, b.end))
    block.Title, block.LockContentControl = "Bloque enriquecido", True
    b.p("Texto posterior al bloque.")


@recipe("40-unicode-en", "en", "Characters and scripts", "unicode emoji rtl cjk combiningMarks symbolFont")
def _(b):
    b.p("Characters and scripts", H1)
    b.p("Accents: áéíóú ñ ç ü œ ß. Quotes: \u201ccurly\u201d and \u2018single\u2019, dash \u2014 and ellipsis\u2026")
    b.p("Emoji outside the basic plane: \U0001F680 \U0001F469\u200D\U0001F52C \U0001F1EA\U0001F1F8 end", Name="Segoe UI Emoji")
    b.p("Combining: e\u0301 a\u0308 n\u0303, zero width: a\u200bb")
    arabic = b.p("\u0645\u0631\u062d\u0628\u0627 \u0628\u0627\u0644\u0639\u0627\u0644\u0645 2026", Name="Arial")
    arabic.ParagraphFormat.ReadingOrder = 0
    arabic.LanguageID = 1025
    b.p("\u65e5\u672c\u8a9e\u306e\u6587\u7ae0\u3068\u4e2d\u6587\u5b57\u7b26")
    b.p("Greek αβγ, Cyrillic Привет, maths ≤ ≠ ∞, XML & <tags> \"quoted\"")
    block = b.p("Symbol font: ")
    b.doc.Range(block.End - 1, block.End - 1).InsertSymbol(-3844, "Wingdings", True)
    b.lorem()
    # Without right-to-left editing enabled Word does not mark the run itself.
    yield Phase(lambda parts: injected.sub(
        parts, r"(<w:rPr>(?:(?!</w:rPr>).)*?)(<w:lang [^>]*/>)?</w:rPr>(<w:t>\u0645)", r"\1<w:rtl/>\2</w:rPr>\3"))


@recipe("41-dropcap-frames-es", "es", "Letra capital y marcos", "dropCap frame watermark")
def _(b):
    b.p("Letra capital y marcos", H1)
    for position in (1, 2):
        block = b.lorem(7)
        block.Paragraphs(1).DropCap.Position = position
        block.Paragraphs(1).DropCap.LinesToDrop = 3
        b.lorem(5)
    header = b.doc.Sections(1).Headers(1)
    mark = header.Shapes.AddTextEffect(0, "BORRADOR", "Calibri", 80, False, False, 0, 0)
    mark.Name, mark.Rotation = "PowerPlusWaterMarkObject1", 315
    mark.Fill.ForeColor.RGB, mark.Fill.Transparency, mark.Line.Visible = rgb("C0C0C0"), 0.5, False
    mark.WrapFormat.Type = 3
    mark.RelativeHorizontalPosition = mark.RelativeVerticalPosition = 0
    mark.Left = mark.Top = -999995


@recipe("42-compat-mode-en", "en", "Compatibility mode 12", "compatibilityMode12")
def _(b):
    b.doc.SetCompatibilityMode(12)
    b.p("Compatibility mode", H1)
    for _i in range(10):
        b.lorem(6, para={"Alignment": 3})
    b.table([["Old", "mode"], ["Word", "2007"]])


# Fonts of Office that Windows does not have. They only exist in the cloud fonts of Word.
def cloud_font_report(b, body, headings, size, align=0):
    """What a Word of today makes by default: these fonts, 8 pt after and lines of 1.16, with a table of contents."""
    normal = b.doc.Styles(NORMAL)
    normal.Font.Name, normal.Font.Size = body, size
    normal.ParagraphFormat.SpaceAfter, normal.ParagraphFormat.Alignment = 8, align
    normal.ParagraphFormat.LineSpacingRule, normal.ParagraphFormat.LineSpacing = 5, 12 * 278 / 240
    for style, points in ((TITLE, 28), (H1, 20), (H2, 16), (H3, 14)):
        b.doc.Styles(style).Font.Name, b.doc.Styles(style).Font.Size = headings, points
    spanish = b.language == "es"
    b.p("Informe de actividad" if spanish else "Activity report", TITLE)
    toc_at = b.p("")
    b.tail().InsertBreak(7)
    names = (("Antecedentes", "Mercado", "Operaciones", "Personas", "Finanzas", "Conclusiones") if spanish
             else ("Background", "Market", "Operations", "People", "Finance", "Conclusions"))
    for number, name in enumerate(names):
        b.p(name, H1)
        b.lorem(7)
        for topic in (("Alcance", "Medios", "Resultados") if spanish else ("Scope", "Means", "Results")):
            b.p(f"{topic} · {name}", H2)
            b.lorem(9)
            words = b.prose.sentence().split(" ")
            b.p([(" ".join(words[:3]), {"Bold": True}), (" " + " ".join(words[3:7]), {"Italic": True}), (" " + " ".join(words[7:]) + " " + b.prose.paragraph(5), {})])
            if topic == "Medios" or topic == "Means":
                for _ in range(3):
                    b.p(b.prose.paragraph(2), LIST_BULLET)
        if number % 2:
            b.table([[b.prose.sentence() for _ in range(3)] for _ in range(4)])
            b.lorem(3)
    b.doc.TablesOfContents.Add(b.doc.Range(toc_at.Start, toc_at.Start), True, 1, 3, UseHyperlinks=True)
    b.doc.Repaginate()
    b.doc.TablesOfContents(1).Update()


@recipe("43-aptos-en", "en", "Report in Aptos", "cloudFont toc headings bullets table", timeout=180)
def _(b):
    cloud_font_report(b, "Aptos", "Aptos Display", 12)


@recipe("44-aptos-display-es", "es", "Informe en Aptos Display", "cloudFont toc headings bullets table", timeout=180)
def _(b):
    cloud_font_report(b, "Aptos Display", "Aptos Display", 11, 3)


@recipe("45-aptos-narrow-en", "en", "Report in Aptos Narrow", "cloudFont toc headings bullets table", timeout=180)
def _(b):
    cloud_font_report(b, "Aptos Narrow", "Aptos", 11)


@recipe("46-dropcaps-en", "en", "Drop caps of several sizes", "dropCap lineSpacing")
def _(b):
    normal = b.doc.Styles(NORMAL)
    normal.ParagraphFormat.SpaceAfter = 8
    normal.ParagraphFormat.LineSpacingRule, normal.ParagraphFormat.LineSpacing = 5, 12 * 278 / 240
    b.p("Drop caps", H1)
    for lines, spacing, font, before in ((3, None, None, 0), (2, None, "Georgia", 0), (4, 12 * 1.5, None, 6), (5, None, "Cambria", 12)):
        b.p("The line above the drop cap has letters that go down, such as g, p and y.")
        block = b.lorem(6, para={"SpaceBefore": before, **({"LineSpacing": spacing} if spacing else {})}, **({"Name": font} if font else {}))
        cap = block.Paragraphs(1).DropCap
        cap.Position, cap.LinesToDrop = 1, lines


@recipe("47-page-borders-line-numbers-en", "en", "Page borders and line numbers", "pageBorders lineNumbers section columns footnotes table header footer")
def _(b):
    b.p("Border from the page, numbers on every page", H1)
    b.lorem(3)
    b.p("")
    b.lorem(3, para={"NoLineNumber": True})
    noted = b.lorem(3, para={"SpaceBefore": 18, "SpaceAfter": 18})
    b.doc.Footnotes.Add(b.find(".", noted), Text="A note has no line numbers.")
    b.table([["A table has", "no numbers"], ["in Word", "either"]])
    b.lorem(3, Size=20)
    b.lorem(3, para={"LineSpacingRule": 2})
    for _i in range(7):
        b.lorem(5)
    b.section_break(2)
    b.p("Border around the text, every five lines", H1)
    for _i in range(12):
        b.lorem(5)
    b.section_break(2)
    b.p("Only on the first page, two columns", H1)
    for _i in range(16):
        b.lorem(5)
    b.section_break(2)
    b.p("All but the first page, no numbers", H1)
    for _i in range(11):
        b.lorem(5)
    b.section_break(2)
    b.p("Pictures as a border", H1)
    b.lorem(3)
    sections = b.doc.Sections
    sections(1).Headers(1).Range.Text = "Header of the document"
    sections(1).Footers(1).Range.Text = "Footer of the document"
    sections(3).PageSetup.TextColumns.SetCount(2)
    yield Phase(page_marks)


def page_marks(parts):
    """Page borders and line numbers of each section. Setting them through automation hangs Word."""
    def borders(attributes, val, size, space, color, sides=("top", "left", "bottom", "right")):
        return f"<w:pgBorders {attributes}>" + "".join(f'<w:{side} w:val="{val}" w:sz="{size}" w:space="{space}" w:color="{color}"/>' for side in sides) + "</w:pgBorders>"

    marks = [
        borders('w:offsetFrom="page"', "single", 6, 24, "auto") + '<w:lnNumType w:countBy="1"/>',
        borders('w:offsetFrom="text"', "double", 12, 6, "2E74B5") + '<w:lnNumType w:countBy="5" w:distance="720" w:restart="continuous"/>',
        borders('w:display="firstPage" w:offsetFrom="page"', "dashed", 12, 15, "C00000") + '<w:lnNumType w:countBy="2" w:start="9" w:restart="newSection"/>',
        borders('w:display="notFirstPage" w:offsetFrom="page"', "single", 36, 20, "548235", ("top", "bottom")),
        borders('w:offsetFrom="page"', "apples", 20, 24, "auto"),
    ]
    xml = parts["word/document.xml"]
    text = xml.decode("utf-8") if isinstance(xml, bytes) else xml
    pieces = re.split(r"(<w:pgMar [^>]*/>)", text)
    assert len(pieces) == 2 * len(marks) + 1
    text = "".join(piece + (marks[i // 2] if i % 2 else "") for i, piece in enumerate(pieces))
    parts["word/document.xml"] = text.encode("utf-8") if isinstance(xml, bytes) else text


# Realistic ----------------------------------------------------------------------
@recipe("50-contract-es", "es", "Contrato de prestación de servicios", "realistic multilevelList trackedInsert trackedDelete trackedRunFormat comments commentReplies header footer crossReference signatureTable twoAuthors", timeout=240)
def _(b):
    section = b.doc.Sections(1)
    section.Headers(1).Range.Text = "Contrato VA-2026/014\t\tBorrador"
    page_of(b, section.Footers(1).Range, "Página ", " de ")
    normal = b.doc.Styles(-1)
    normal.Font.Name, normal.Font.Size = "Cambria", 11
    normal.ParagraphFormat.Alignment = 3
    b.p("CONTRATO DE PRESTACIÓN DE SERVICIOS", TITLE, para={"Alignment": 1})
    b.p("En Puertoclaro, a 15 de enero de 2026", para={"Alignment": 2})
    b.p("REUNIDOS", H2)
    b.p([("De una parte, ", {}), ("Cooperativa Valdoria", {"Bold": True}), (", con domicilio en la calle Imaginaria, 12, representada por doña Lucía Ferrer (en adelante, el Cliente).", {})])
    b.p([("De otra parte, ", {}), ("Talleres Montesol", {"Bold": True}), (", con domicilio en la plaza del Ejemplo, 3, representada por don Marc Soler (en adelante, el Proveedor).", {})])
    b.p("CLÁUSULAS", H2)
    template = outline_template(b, "QAContrato")
    clauses = ("Objeto", "Duración", "Precio y forma de pago", "Obligaciones del Proveedor", "Obligaciones del Cliente", "Confidencialidad", "Protección de datos", "Propiedad intelectual", "Penalizaciones", "Resolución", "Jurisdicción")
    start = b.end
    levels = []
    for clause in clauses:
        b.p(clause, Bold=True)
        levels.append(1)
        for _i in range(3):
            b.lorem(3)
            levels.append(2)
        if clause in ("Precio y forma de pago", "Resolución"):
            for text in ("Un treinta por ciento a la firma.", "El resto a la entrega, en un plazo de 30 días."):
                b.p(text)
                levels.append(3)
    block = b.doc.Range(start, b.end)
    block.ListFormat.ApplyListTemplate(template, False, 0, 2)
    for i, level in enumerate(levels, 1):
        if level > 1:
            block.Paragraphs(i).Range.ListFormat.ListLevelNumber = level
    b.p("Y en prueba de conformidad, ambas partes firman por duplicado.", para={"KeepWithNext": True})
    table = b.table([["El Cliente", "El Proveedor"], ["", ""], ["Lucía Ferrer", "Marc Soler"]])
    table.Borders.Enable = False
    table.Rows(2).HeightRule, table.Rows(2).Height = 1, 60
    yield Phase()
    b.doc.TrackRevisions = True
    b.find("30 días").Text = "45 días"
    b.find("treinta por ciento").Text = "cuarenta por ciento"
    b.find("por duplicado").InsertAfter(" y en todas sus páginas")
    b.doc.Comments.Add(b.find("cuarenta por ciento"), "Necesitamos un anticipo mayor para comprar el material.")
    yield Phase(next_author="Marc Soler")
    for item in b.doc.Comments:
        item.Replies.Add(item.Scope, "De acuerdo, pero con aval.")
        break
    b.find("ambas partes").Font.Bold = True
    heading = b.find("Penalizaciones").Paragraphs(1)
    heading.Next(1).Range.Delete()
    b.doc.Comments.Add(b.find("Confidencialidad"), "Falta indicar la duración de esta obligación.")


@recipe("51-proposal-en", "en", "Client proposal", "realistic cover imageFloating toc tableStyle chart titlePage header footer hyperlink bullets", author="Nora Whitfield", timeout=240)
def _(b):
    section = b.doc.Sections(1)
    section.PageSetup.DifferentFirstPageHeaderFooter = True
    section.Headers(1).Range.Text = "Northmere Studio\t\tProposal for Eastwick Harbour"
    page_of(b, section.Footers(1).Range, "Page ", " of ")
    anchor = b.p("Website and signage renewal", TITLE, para={"SpaceBefore": 220})
    cover = b.doc.Shapes.AddPicture(b.images["landscape"], False, True, 0, 0, 595, 330, b.doc.Range(anchor.Start, anchor.Start))
    cover.RelativeHorizontalPosition = cover.RelativeVerticalPosition = 1
    cover.Left = cover.Top = 0
    cover.WrapFormat.Type = 3
    cover.ZOrder(5)
    b.p("Prepared for Eastwick Harbour, January 2026", SUBTITLE)
    b.p("Contact: Nora Whitfield")
    b.tail().InsertBreak(7)
    b.p("Contents", SUBTITLE)
    toc_at = b.p("")
    b.tail().InsertBreak(7)
    for chapter in ("Summary", "Understanding", "Approach", "Schedule", "Budget", "Team", "Next steps"):
        b.p(chapter, H1)
        b.lorem(5)
        if chapter in ("Approach", "Team"):
            for topic in ("Discovery", "Design", "Delivery"):
                b.p(topic, H2)
                b.lorem(5)
                for _i in range(3):
                    b.lorem(1, style=LIST_BULLET)
        if chapter == "Schedule":
            b.p("[[CHART]]")
        if chapter == "Budget":
            table = b.table([["Stage", "Days", "Amount"], ["Discovery", "6", "3,600"], ["Design", "14", "8,400"], ["Delivery", "20", "12,000"], ["Total", "40", "24,000"]], -167)
            table.ApplyStyleLastRow = True
            for row in range(1, 6):
                for column in (2, 3):
                    table.Cell(row, column).Range.ParagraphFormat.Alignment = 2
            b.p("Prices exclude taxes.", CAPTION)
        if chapter == "Next steps":
            block = b.p("Reply by post or visit our site to accept.")
            b.doc.Hyperlinks.Add(b.find("our site", block), "https://www.example.com/accept")
    b.doc.TablesOfContents.Add(b.doc.Range(toc_at.Start, toc_at.Start), True, 1, 2, UseHyperlinks=True)
    yield Phase(lambda parts: injected.chart(parts, "[[CHART]]", 1, "bar", "Days per stage", ["Discovery", "Design", "Delivery"], [("Days", [6, 14, 20])]))
    b.doc.Repaginate()
    b.doc.TablesOfContents(1).Update()


def long_report(b, chapters, sections_each, paragraphs_each, rich):
    page_of(b, b.doc.Sections(1).Footers(1).Range, "", " / ")
    b.doc.Sections(1).Headers(1).Range.Text = "Informe territorial de Valdoria" if b.language == "es" else "Northmere regional report"
    b.p("Informe territorial de Valdoria" if b.language == "es" else "Northmere regional report", TITLE)
    toc_at = b.p("")
    b.tail().InsertBreak(7)
    # Text goes in as one block and headings are styled afterwards: far fewer
    # calls to Word than paragraph by paragraph.
    lines, headings = [], []
    for c in range(1, chapters + 1):
        headings.append((len(lines), H1))
        lines.append(("Capítulo" if b.language == "es" else "Chapter") + f" {c}")
        for s in range(1, sections_each + 1):
            headings.append((len(lines), H2))
            lines.append(("Apartado" if b.language == "es" else "Section") + f" {c}.{s}")
            lines += [b.prose.paragraph(b.prose.random.randint(3, 7)) for _i in range(paragraphs_each)]
    base = b.end
    b.doc.Content.InsertAfter("\r".join(lines) + "\r")
    offset, starts = base, []
    for line in lines:
        starts.append(offset)
        offset += len(line) + 1
    for index, style in headings:
        b.doc.Range(starts[index], starts[index]).Paragraphs(1).Style = b.doc.Styles(style)
    if rich:
        body = [i for i in range(len(lines)) if i not in {h for h, _ in headings}]
        for n, index in enumerate(reversed(body[5::9])):
            paragraph = b.doc.Range(starts[index], starts[index] + len(lines[index]) + 1)
            kind = n % 3
            if kind == 0:
                at = paragraph.Start + lines[index].index(".") + 1
                b.doc.Footnotes.Add(b.doc.Range(at, at), Text=b.prose.sentence())
            elif kind == 1:
                paragraph.InsertParagraphAfter()
                spot = b.doc.Range(paragraph.End - 1, paragraph.End - 1)
                b.doc.InlineShapes.AddPicture(b.images["bars"], False, True, spot)
            else:
                paragraph.InsertParagraphAfter()
                spot = b.doc.Range(paragraph.End - 1, paragraph.End - 1)
                spot.Paragraphs(1).Style = b.doc.Styles(-1)  # not the next heading's
                table = b.doc.Tables.Add(spot, 5, 4)
                table.Range.Style = b.doc.Styles(-1)
                table.Style = b.doc.Styles(-155)
                for r in range(1, 6):
                    for c in range(1, 5):
                        table.Cell(r, c).Range.Text = f"{r * c * 13}"
    b.doc.TablesOfContents.Add(b.doc.Range(toc_at.Start, toc_at.Start), True, 1, 2, UseHyperlinks=True)
    b.doc.Repaginate()
    b.doc.TablesOfContents(1).Update()


@recipe("52-long-report-es", "es", "Informe territorial", "realistic toc headings footnotes imageInline table header footer pageField", timeout=300)
def _(b):
    long_report(b, chapters=6, sections_each=3, paragraphs_each=7, rich=True)


@recipe("60-300-pages-en", "en", "Three hundred pages", "large toc headings footnotes imageInline table performance", author="Owen Tate", timeout=600)
def _(b):
    long_report(b, chapters=30, sections_each=5, paragraphs_each=16, rich=True)
