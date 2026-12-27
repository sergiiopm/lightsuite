"""What Excel does with a conditional format of each kind.

Writes `36-rules.xlsx`, with one rule in each column, and `apps/sheetlight/tests/corpus/rules.json`,
with the look that Excel gives to each cell, against which the Rust tests check Sheetlight."""

from __future__ import annotations

import json
from datetime import date

import pythoncom
import pywintypes

from .excelapp import APP_DIR, Excel

TARGET = APP_DIR / "tests/corpus/rules.json"

MIXED = [1, 2, 3, 5, 5, 8, 10, -4, 0, "apple", "Banana", "a banana", "5", "'", "", "=\"\"", "=TRUE", "=FALSE", "=NA()", "x5x", "a?b", "BANANA", " ", 5.0000000001, 2]
NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 1, "text", "", 20, -3, 4.5, 100, 7, 7, 11, 12, 13, "=NA()", "=TRUE"]
# Days from today: the date is written in the file, and with it the test knows what day it was.
DAYS = [-70, -40, -31, -28, -15, -14, -13, -9, -8, -7, -6, -5, -1, 0, 0.5, 1, 2, 6, 7, 8, 13, 14, 15, 35, "text"]
# Without errors, for the deviations.
CLEAN = [n for n in NUMBERS if not str(n).startswith("=NA")] + [6]
SETS = {"clean": CLEAN, "mixed": MIXED, "numbers": NUMBERS, "days": DAYS}
OPERATORS = ["between", "notBetween", "equal", "notEqual", "greaterThan", "lessThan", "greaterThanOrEqual", "lessThanOrEqual"]


NONE = pythoncom.Missing


def local(cells, said: str) -> str:
    """The formula in the language of this Excel, which is the one that its conditional formats take."""
    scratch = cells.Worksheet.Range("XFC1048576")
    scratch.Formula = said
    out = scratch.FormulaLocal
    scratch.Clear()
    return out


def value(operator: str, first: str, second: str | None = None):
    def add(cells):
        args = [1, OPERATORS.index(operator) + 1, local(cells, first)] + ([local(cells, second)] if second else [])
        return cells.FormatConditions.Add(*args)
    return add


def plain(kind: int):
    return lambda cells: cells.FormatConditions.Add(kind)


def unique(repeated: bool):
    def add(cells):
        rule = cells.FormatConditions.AddUniqueValues()
        rule.DupeUnique = int(repeated)
        return rule
    return add


def top(rank: int, percent: bool, bottom: bool):
    def add(cells):
        rule = cells.FormatConditions.AddTop10()
        rule.TopBottom, rule.Rank, rule.Percent = 0 if bottom else 1, rank, percent
        return rule
    return add


def average(which: int, deviations: int = 0):
    def add(cells):
        rule = cells.FormatConditions.AddAboveAverage()
        rule.AboveBelow = which
        if deviations:
            rule.NumStdDev = deviations
        return rule
    return add


def scale(*stops):
    """Kind (1 lowest, 2 highest, 0 number, 3 percent, 5 percentile, 4 formula), value and color."""
    def add(cells):
        rule = cells.FormatConditions.AddColorScale(len(stops))
        for i, (kind, said, color) in enumerate(stops, 1):
            stop = rule.ColorScaleCriteria(i)
            stop.Type = kind
            if said is not None:
                stop.Value = local(cells, said) if kind == 4 else said
            stop.FormatColor.Color = color
        return None
    return add


# Excel does not let these be made from another program: they are written, and Excel saves them again.
WRITTEN = [
    *[("mixed", f"{criteria} {said}", {"type": "text", "criteria": criteria, "value": said}) for criteria, said in (
        ("containing", "ban"), ("not containing", "ban"), ("begins with", "ban"), ("ends with", "NA"), ("containing", "5"), ("not containing", "5"), ("begins with", "5"),
        ("ends with", "5"), ("containing", "a?b"), ("containing", "b*a"), ("begins with", "a?"), ("ends with", "?a"), ("containing", "RU"), ("containing", "~?"), ("containing", " "),
    )],
    *[("days", name, {"type": "time_period", "criteria": name}) for name in (
        "yesterday", "today", "tomorrow", "last 7 days", "last week", "this week", "next week", "last month", "this month", "next month",
    )],
]


def seed(tmp):
    import xlsxwriter

    path = tmp / "rules-seed.xlsx"
    with xlsxwriter.Workbook(str(path)) as book:
        sheet = book.add_worksheet("Textos")
        red = book.add_format({"bg_color": "#FF0000"})
        today = (date.today() - date(1899, 12, 30)).days
        for col, (which, name, rule) in enumerate(WRITTEN, 1):
            sheet.write_string(0, col, name)
            for row, one in enumerate(SETS[which], 1):
                if isinstance(one, str) and one.startswith("="):
                    sheet.write_formula(row, col, one)
                elif isinstance(one, str):
                    if one:
                        sheet.write_string(row, col, one.lstrip("'")) if one != "'" else sheet.write_formula(row, col, '=""')
                else:
                    sheet.write_number(row, col, one + today if which == "days" else one)
            sheet.conditional_format(1, col, 25, col, rule | {"format": red})
    return path


RED, YELLOW, GREEN, WHITE = 0x6B69F8, 0x84EBFF, 0x7BBE63, 0xFFFFFF

CASES = [
    *[("mixed", op, value(op, "=2", "=8") if "etween" in op else value(op, "=5")) for op in OPERATORS],
    ("mixed", "equal text", value("equal", '="banana"')),
    ("mixed", "not equal text", value("notEqual", '="banana"')),
    ("mixed", "greater text", value("greaterThan", '="b"')),
    ("mixed", "less text", value("lessThan", '="b"')),
    ("mixed", "less than 100", value("lessThan", "=100")),
    ("mixed", "equal zero", value("equal", "=0")),
    ("mixed", "equal empty text", value("equal", '=""')),
    ("mixed", "between turned", value("between", "=8", "=2")),
    ("mixed", "not between turned", value("notBetween", "=8", "=2")),
    ("mixed", "equal true", value("equal", "=TRUE")),
    ("mixed", "greater than an empty cell", value("greaterThan", "=$XFD$1")),
    ("mixed", "equal an empty cell", value("equal", "=$XFD$1")),
    ("mixed", "equal an error", value("equal", "=NA()")),
    ("mixed", "blank", plain(10)),
    ("mixed", "not blank", plain(13)),
    ("mixed", "error", plain(16)),
    ("mixed", "not error", plain(17)),
    ("mixed", "repeated", unique(True)),
    ("mixed", "unique", unique(False)),
    ("mixed", "above", average(0)),
    ("mixed", "top 3", top(3, False, False)),
    *[("numbers", f"{'bottom' if bottom else 'top'} {rank}{'%' if percent else ''}", top(rank, percent, bottom))
      for bottom in (False, True) for rank, percent in ((1, False), (3, False), (5, False), (100, False), (10, True), (15, True), (1, True), (50, True), (100, True))],
    ("numbers", "above", average(0)),
    ("numbers", "below", average(1)),
    ("numbers", "above or equal", average(2)),
    ("numbers", "below or equal", average(3)),
    ("numbers", "one deviation above", average(4, 1)),
    ("clean", "one deviation above", average(4, 1)),
    ("clean", "one deviation below", average(5, 1)),
    ("clean", "two deviations above", average(4, 2)),
    ("numbers", "repeated", unique(True)),
    ("numbers", "scale 2", scale((1, None, WHITE), (2, None, GREEN))),
    ("numbers", "scale 3", scale((1, None, RED), (5, 50, YELLOW), (2, None, GREEN))),
    ("numbers", "scale numbers", scale((0, 0, RED), (0, 5, YELLOW), (0, 10, GREEN))),
    ("numbers", "scale percent", scale((3, 10, RED), (3, 50, YELLOW), (3, 90, GREEN))),
    ("numbers", "scale percentiles", scale((5, 10, RED), (5, 33, YELLOW), (5, 90, GREEN))),
    ("numbers", "scale turned", scale((0, 10, RED), (0, 2, GREEN))),
    ("numbers", "scale equal", scale((0, 5, RED), (0, 5, GREEN))),
    ("numbers", "scale formula", scale((4, "=2+1", RED), (4, "=$A$11", GREEN))),
    ("days", "greater than today", value("greaterThan", "=TODAY()")),
]
# These say the cell that they look at from the first one of the range: `{c}` is its column, `{l}` the one before.
RELATIVE = [
    ("mixed", "formula", "={c}2>3"),
    ("mixed", "formula of text", "=LEN({c}2)=3"),
    ("mixed", "formula number", "={c}2"),
    ("mixed", "formula of the row", "=MOD(ROW(),2)=0"),
    ("mixed", "formula of the one above", "={c}2={c}1"),
    ("mixed", "formula of an error", "={c}2/0"),
    ("mixed", "formula with a text", '="yes"'),
]


def letters(col: int) -> str:
    out = ""
    while col:
        col, rest = divmod(col - 1, 26)
        out = chr(65 + rest) + out
    return out


def build(app, wb):
    ws = wb.Worksheets.Add(wb.Worksheets(1))
    ws.Name = "Reglas"
    ws.Activate()
    today = int(app.Evaluate("TODAY()"))
    # A letter for each case, and the first column for the values that others look at.
    for row in range(2, 27):
        ws.Cells(row, 1).Value = row
    refused = []
    cases = [(s, n, add, None) for s, n, add in CASES] + [(s, n, None, f) for s, n, f in RELATIVE]
    # A limit that is the cell beside.
    cases += [("mixed", "greater than the one beside", None, "beside")]
    names = []
    for i, (which, name, add, said) in enumerate(cases):
        col = i + 2
        cells = ws.Range(ws.Cells(2, col), ws.Cells(26, col))
        ws.Cells(1, col).Value = name
        for row, one in enumerate(SETS[which], 2):
            cell = ws.Cells(row, col)
            if which == "days" and not isinstance(one, str):
                cell.Value2 = today + one
            elif one == "5" or one == " ":
                cell.Value = "'" + one
            elif isinstance(one, str) and one.startswith("="):
                cell.Formula = one
            elif one != "":
                cell.Value = one
        cells.Select()
        c = letters(col)
        try:
            if said == "beside":
                rule = cells.FormatConditions.Add(1, 5, "=$A2")
            elif said:
                rule = cells.FormatConditions.Add(2, 0, local(cells, said.format(c=c)))
            else:
                rule = add(cells)
        except (pywintypes.com_error, AttributeError) as error:
            refused.append((name, str(error)))
            continue
        if rule is not None:
            rule.Interior.Color = 0x0000FF
        names.append({"col": col - 1, "name": name, "values": which})
    ws.Range("A1").Select()
    more = wb.Worksheets.Add(NONE, wb.Worksheets(2))
    more.Name = "Juntas"
    more.Activate()
    # A column for each way of being together: two rules, the first one before the second.
    for col in range(1, 7):
        for row in range(1, 11):
            more.Cells(row, col).Value = row
    def both(col, stop=False):
        cells = more.Range(more.Cells(1, col), more.Cells(10, col))
        cells.Select()
        one, two = cells.FormatConditions.Add(1, 5, "=3"), cells.FormatConditions.Add(1, 5, "=6")
        one.StopIfTrue, two.StopIfTrue = stop, False
        return one, two
    one, two = both(1)
    one.Interior.Color, two.Interior.Color = 0x0000FF, 0x00FF00
    one, two = both(2)
    one.Interior.Color, two.Font.Color = 0x0000FF, 0x00FF00
    two.Font.Bold = True
    one, two = both(3, True)
    one.Interior.Color, two.Font.Color = 0x0000FF, 0x00FF00
    one, two = both(4)
    one.Font.Bold = False
    one.Font.Italic = True
    two.Font.Bold = True
    two.Font.Strikethrough = True
    two.Font.Underline = 2
    one, two = both(5)
    one.Borders.LineStyle = 1
    one.Borders.Color = 0x0000FF
    two.Interior.Color = 0x00FFFF
    # The formula of a rule of several areas is said from the first cell of them all.
    several = more.Range("H4:H8,G6:G10")
    several.Select()
    more.Range("H4").Activate()
    for row in range(1, 12):
        more.Cells(row, 7).Value, more.Cells(row, 8).Value = row, row * 10
    rule = several.FormatConditions.Add(2, 0, "=H4>60")
    rule.Interior.Color = 0x0000FF
    more.Range("A1").Select()
    ws.Activate()
    return names, today, refused


def look(cell) -> dict:
    shown, own = cell.DisplayFormat, {}
    if shown.Interior.ColorIndex != -4142:
        color = int(shown.Interior.Color)
        own["fill"] = f"#{color & 255:02x}{color >> 8 & 255:02x}{color >> 16 & 255:02x}"
    color = int(shown.Font.Color)
    if color:
        own["color"] = f"#{color & 255:02x}{color >> 8 & 255:02x}{color >> 16 & 255:02x}"
    for name, on in (("bold", shown.Font.Bold), ("italic", shown.Font.Italic), ("strike", shown.Font.Strikethrough), ("underline", shown.Font.Underline != -4142)):
        if on:
            own[name] = True
    if shown.Borders(9).LineStyle != -4142:
        own["border"] = True
    return own


def run() -> int:
    from .recipes import RECIPES  # noqa: F401  (the corpus knows this file too)
    from . import corpus

    failures = corpus.build(["36-rules"])
    with Excel() as excel:
        wb = excel.open(corpus.path_of("36-rules"))
        # What the file says of today would change with the day: it is measured on the day it is made.
        ws, more = wb.Worksheets("Reglas"), wb.Worksheets("Juntas")
        out = {"today": int(excel.app.Evaluate("TODAY()")), "cases": [], "together": {}}
        for sheet in (ws, wb.Worksheets("Textos")):
            for col in range(2, sheet.UsedRange.Columns.Count + 1):
                shown = [look(sheet.Cells(row, col)) for row in range(2, 27)]
                out["cases"].append({"sheet": sheet.Name, "col": col - 1, "name": sheet.Cells(1, col).Value, "fills": [s.get("fill") for s in shown]})
        for col in range(1, 9):
            for row in range(1, 12):
                if here := look(more.Cells(row, col)):
                    out["together"][f"{letters(col)}{row}"] = here
    lines = ",\n".join("  " + json.dumps(case, ensure_ascii=False) for case in out["cases"])
    TARGET.write_text(f'{{"today": {out["today"]}, "cases": [\n{lines}\n], "together": {json.dumps(out["together"])}}}\n', encoding="utf-8", newline="\n")
    print(f"{len(out['cases'])} rules")
    return failures
