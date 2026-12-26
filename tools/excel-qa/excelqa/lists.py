"""What Excel takes for the list around a cell, for its header, and what a sort and a filter leave.

    python -m excelqa.lists        writes `lists.xlsx` and `lists.json` for the tests of the engine

Each sheet is a case: some cells, and the selected one. Excel is asked on copies of the sheet, so the
workbook has what there was before.
"""

from __future__ import annotations

import json
import sys
import time

import pythoncom
import pywintypes

from .excelapp import APP_DIR, Excel

OUT = APP_DIR / "src-tauri" / "tests" / "common"


def rows(at: str, *lines) -> tuple:
    return ("rows", at, lines)


def look(at: str, **what) -> tuple:
    return ("look", at, what)


# Name: selected cell, then what is put in the sheet.
LISTS: dict[str, list] = {
    "gap": ["A4", rows("A1", ["Cliente", "Zona", "Total"], ["Pera", "N", 3], ["Uva", "S", 1], ["Kiwi", "E", 2], ["Coco", "O", 5]), rows("E1", ["x", 9], ["y", 8], ["z", 7])],
    "corner": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("C4", ["q", 5], ["p", 6])],
    "gap row": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("A5", ["q", 5], ["p", 6])],
    "one column": ["C3", rows("A1", ["n"], ["c"], ["a"]), rows("C1", ["z"], ["y"], ["x"], ["w"]), rows("E1", ["n"], ["c"])],
    "title above": ["A4", rows("A1", ["Clientes de 2025"], ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2])],
    "title apart": ["A5", rows("A1", ["Clientes de 2025"]), rows("A3", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2])],
    "total below": ["A3", rows("A1", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2], ["Total", "=SUM(B2:B4)"])],
    "total apart": ["A3", rows("A1", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]), rows("A6", ["Total", "=SUM(B2:B4)"])],
    "merged title": ["A4", rows("A1", ["Clientes"]), ("merge", "A1:C1"), rows("A2", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2])],
    "merged bridge": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("C2", ["ancha"]), ("merge", "C2:E2"), rows("F1", ["f"], ["g"], ["h"])],
    "merged far": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("C5", ["ancha"]), ("merge", "C5:D6")],
    "only format": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), look("C1:C5", fill=65535), look("A4:C4", fill=65535), rows("D1", ["q"], ["p"]), rows("A5", ["m"])],
    "empty text": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("C2", ['=""']), rows("D1", ["q"], ["p"], ["o"])],
    "apostrophe": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("C2", ["'"]), rows("D1", ["q"], ["p"], ["o"])],
    "space": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("C2", [" "]), rows("D1", ["q"], ["p"], ["o"])],
    "note": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), ("note", "C2"), rows("D1", ["q"], ["p"], ["o"])],
    "hidden row empty": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3]), rows("A5", ["q", 5], ["p", 6]), ("hide", "4:4")],
    "hidden row full": ["A2", rows("A1", ["n", 1], ["c", 2], ["a", 3], ["q", 5], ["b", 6]), ("hide", "3:3")],
    "hidden column": ["A2", rows("A1", ["n", None, 1], ["c", 7, 2], ["a", 8, 3]), ("hide", "B:B")],
    "empty cell beside": ["C2", rows("A1", ["n", 1], ["c", 2], ["a", 3])],
    "empty cell alone": ["F9", rows("A1", ["n", 1], ["c", 2], ["a", 3])],
    "one cell": ["C3", rows("C3", ["sola"]), rows("A1", ["otra"])],
    "gaps inside": ["A2", rows("A1", ["n", 1, "x"], ["c", None, None], ["a", 3, None], [None, None, "y"], ["b", 2, "z"])],
    "table": ["A3", rows("A1", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]), rows("C1", ["q", 1], ["p", 2], ["o", 3], ["m", 4]), ("table", "A1:B4")],
    "beside a table": ["C3", rows("A1", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]), rows("C1", ["q", 1], ["p", 2], ["o", 3], ["m", 4]), ("table", "A1:B4")],
    "under a table": ["A6", rows("A1", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]), rows("A5", ["q", 1], ["p", 2], ["o", 3]), ("table", "A1:B4")],
    "table with totals": ["A3", rows("A1", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]), ("table", "A1:B4"), ("totals", "A1")],
    "formulas beside": ["A3", rows("A1", ["Cliente", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]), rows("D1", ["=B2"], ["=SUM(B2:B4)"], ["=A3"])],
}


def header(selected: str, *lines, **looks) -> list:
    out = [selected, rows("A1", *lines)]
    return out + ([look("A1:%s1" % chr(64 + max(len(line) for line in lines)), **looks)] if looks else [])


TEXTS = [["Pera", "Norte"], ["Uva", "Sur"], ["Kiwi", "Este"], ["Coco", "Oeste"]]
NUMBERS = [["Pera", 3], ["Uva", 1], ["Kiwi", 2], ["Coco", 5]]
DATES = [["Pera", "@2025-03-04"], ["Uva", "@2025-01-02"], ["Kiwi", "@2025-02-03"]]
HEADERS: dict[str, list] = {
    "texts": header("A3", ["Nombre", "Zona"], *TEXTS),
    "texts bold": header("A3", ["Nombre", "Zona"], *TEXTS, bold=True),
    "texts filled": header("A3", ["Nombre", "Zona"], *TEXTS, fill=65535),
    "texts italic": header("A3", ["Nombre", "Zona"], *TEXTS, italic=True),
    "texts bigger": header("A3", ["Nombre", "Zona"], *TEXTS, size=14),
    "texts colour": header("A3", ["Nombre", "Zona"], *TEXTS, color=255),
    "texts centred": header("A3", ["Nombre", "Zona"], *TEXTS, align=-4108),
    "texts line": header("A3", ["Nombre", "Zona"], *TEXTS, line=1),
    "texts capitals": header("A3", ["NOMBRE", "ZONA"], *TEXTS),
    "all bold": [*header("A3", ["Nombre", "Zona"], *TEXTS), look("A1:B5", bold=True)],
    "one bold": [*header("A3", ["Nombre", "Zona"], *TEXTS), look("A1", bold=True)],
    "numbers": header("A3", ["Nombre", "Total"], *NUMBERS),
    "numbers bold": header("A3", ["Nombre", "Total"], *NUMBERS, bold=True),
    "no header": header("A3", *NUMBERS),
    "no header bold": header("A3", *NUMBERS, bold=True),
    "dates": header("A3", ["Nombre", "Alta"], *DATES),
    "header with a gap": header("A3", ["Nombre", None], *NUMBERS),
    "header with a gap in texts": header("A3", ["Nombre", None], *TEXTS),
    "header starts empty": header("A3", [None, "Total"], *NUMBERS),
    "years": header("A3", ["Nombre", 2024, 2025], ["Pera", 3, 4], ["Uva", 1, 2], ["Kiwi", 2, 9]),
    "years bold": header("A3", ["Nombre", 2024, 2025], ["Pera", 3, 4], ["Uva", 1, 2], ["Kiwi", 2, 9], bold=True),
    "two rows": header("A2", ["Nombre", "Total"], ["Pera", 3]),
    "two rows of text": header("A2", ["Nombre", "Zona"], ["Pera", "Norte"]),
    "one row": header("A1", ["Pera", 3]),
    "column of text": header("A3", ["Nombre"], ["Pera"], ["Uva"], ["Kiwi"]),
    "column of numbers": header("A3", ["Total"], [3], [1], [2]),
    "column of only numbers": header("A3", [9], [3], [1], [2]),
    "mixed": header("A3", ["Nombre", "Dato"], ["Pera", 3], ["Uva", "x"], ["Kiwi", 2]),
    "mixed, text first": header("A3", ["Nombre", "Dato"], ["Pera", "x"], ["Uva", 1], ["Kiwi", 2]),
    "empty below": header("A3", ["Nombre", "Nota"], ["Pera", None], ["Uva", None], ["Kiwi", "x"]),
    "logical": header("A3", ["Nombre", "Pagado"], ["Pera", True], ["Uva", False], ["Kiwi", True]),
    "formulas": header("A3", ["Nombre", "Doble"], ["Pera", "=2*3"], ["Uva", "=2*1"], ["Kiwi", "=2*2"]),
    "formula of text": header("A3", ["Nombre", "Zona"], ["Pera", '="N"&"1"'], ["Uva", '="S"&"1"'], ["Kiwi", '="E"&"1"']),
    "currency": [*header("A3", ["Nombre", "Total"], *NUMBERS), look("B2:B5", format='#,##0.00 "€"')],
    "header of two rows": header("A4", ["Nombre", "Ventas"], [None, "2025"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]),
    "numbers as text": header("A3", ["Código", "Total"], ["'003", 3], ["'001", 1], ["'002", 2]),
    "text of the header longer": header("A3", ["Nombre completo del cliente", "Zona"], *TEXTS),
    "texts, half bold": [*header("A3", ["Nombre", "Zona", "País"], ["Pera", "Norte", "a"], ["Uva", "Sur", "b"], ["Kiwi", "Este", "c"]), look("A1:B1", bold=True)],
    "header bold and data italic": [*header("A3", ["Nombre", "Zona"], *TEXTS, bold=True), look("A2:B5", italic=True)],
    "first row of data bold too": [*header("A4", ["Nombre", "Zona"], *TEXTS), look("A1:B2", bold=True)],
    "last row bold": [*header("A3", ["Nombre", "Zona"], *TEXTS), look("A5:B5", bold=True)],
    "alternate fills": [*header("A3", ["Nombre", "Zona"], *TEXTS), look("A1:B1", fill=65535), look("A3:B3", fill=65535), look("A5:B5", fill=65535)],
    "header another format": [*header("A3", [2023, 2024], [3, 4], [1, 2], [2, 9]), look("A2:B4", format="0.00")],
    "header is a date": header("A3", ["@2025-01-01", "@2025-02-01"], [3, 4], [1, 2], [2, 9]),
    "text in the first column only": header("A3", ["Pera", 3], ["Uva", 1], ["Kiwi", "x"], ["Coco", 5]),
    "number first and text after": header("A3", ["Nombre", "Dato"], ["Pera", 3], ["Uva", "x"], ["Kiwi", "y"], ["Coco", "z"]),
    "text for many rows": header("A3", ["Nombre", "Dato"], ["Pera", "x"], ["Uva", "y"], ["Kiwi", "z"], ["Coco", 5]),
    "two titles": header("A5", ["Informe"], ["De enero"], ["Nombre", "Total"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]),
    "title and texts": header("A4", ["Informe"], ["Nombre", "Zona"], *TEXTS),
    "title and header bold": [*header("A4", ["Informe"], ["Nombre", "Zona"], *TEXTS), look("A2:B2", bold=True)],
    "title of two cells": header("A4", ["Informe", None, "2025"], ["Nombre", "Zona", "Total"], ["Pera", "N", 3], ["Uva", "S", 1], ["Kiwi", "E", 2]),
    "units under the header": header("A4", ["Nombre", "Peso"], ["texto", "kg"], ["Pera", 3], ["Uva", 1], ["Kiwi", 2]),
    "column by number": header("B3", ["Nombre", "Total"], *NUMBERS),
    "column by date": header("B3", ["Nombre", "Alta"], *DATES),
    "number over text": header("A4", ["Pera", 3], ["Uva", "x"], ["Kiwi", "y"], ["Coco", "z"], ["Higo", "w"]),
    "number over text over number": header("A4", ["Pera", 3], ["Uva", "x"], ["Kiwi", 4], ["Coco", 5], ["Higo", 6]),
    "text, text, number, blank": header("A4", ["Uva", None, "b"], ["Pera", "a", 3], ["Kiwi", "b", 1], ["Coco", "c", 2], ["Higo", "d", 7]),
    "title and bold header": [*header("A5", ["Ventas", None], ["Nombre", "Total"], *NUMBERS), look("A2:B2", bold=True)],
    "title of two and bold header": [*header("A5", ["Ventas", "Enero"], ["Nombre", "Total"], *NUMBERS), look("A2:B2", bold=True)],
    "bold title and plain header": [*header("A5", ["Ventas", "Enero"], ["Nombre", "Total"], *NUMBERS), look("A1:B1", bold=True)],
    "bold title and bold header": [*header("A5", ["Ventas", None], ["Nombre", "Total"], *NUMBERS), look("A1:B2", bold=True)],
    "bold title over texts": [*header("A5", ["Ventas", None], ["Nombre", "Zona"], *TEXTS), look("A1", bold=True)],
    "first of the data bold": [*header("A4", ["Nombre", "Zona"], *TEXTS), look("A2:B2", bold=True)],
    "second of the data bold": [*header("A4", ["Nombre", "Zona"], *TEXTS), look("A3:B3", bold=True)],
    "a filled cell in the data": [*header("A4", ["Nombre", "Zona"], *TEXTS), look("B2", fill=65535)],
    "a filled cell in the second": [*header("A4", ["Nombre", "Zona"], *TEXTS), look("B3", fill=65535)],
    "numbers, first bold": [*header("A4", ["Uva", 3], ["Pera", 1], ["Kiwi", 2], ["Coco", 5]), look("A1:B1", bold=True)],
    "numbers, second bold": [*header("A4", ["Uva", 3], ["Pera", 1], ["Kiwi", 2], ["Coco", 5]), look("A2:B2", bold=True)],
    "numbers, third bold": [*header("A4", ["Uva", 3], ["Pera", 1], ["Kiwi", 2], ["Coco", 5]), look("A3:B3", bold=True)],
    "formats of numbers": [*header("A4", ["Uva", 3], ["Pera", 1], ["Kiwi", 2], ["Coco", 5]), look("B2", format="0.00")],
    "blank with format": [*header("A4", ["Uva", None], ["Pera", "a"], ["Kiwi", "b"], ["Coco", "c"]), look("B1", bold=True)],
    "number over logical": header("A4", ["Uva", 3], ["Pera", True], ["Kiwi", False], ["Coco", True]),
    "logical over text": header("A4", ["Uva", True], ["Pera", "a"], ["Kiwi", "b"], ["Coco", "c"]),
    "text over blank over number": header("A4", ["Uva", "x"], ["Pera", None], ["Kiwi", 3], ["Coco", 1]),
    "blank, text, number": header("A4", ["Uva", None], ["Pera", "x"], ["Kiwi", 3], ["Coco", 1]),
    "number, blank, text": header("A4", ["Uva", 2], ["Pera", None], ["Kiwi", "x"], ["Coco", "y"]),
    "two dates and a number": header("A4", ["Uva", "@2025-01-01"], ["Pera", "@2025-01-02"], ["Kiwi", 3], ["Coco", 1]),
    "second hidden": [*header("A4", ["Uva", "Zona"], ["Pera", "a"], ["Kiwi", 3], ["Coco", 1]), ("hide", "2:2")],
    "first hidden": [*header("A4", ["Uva", "Zona"], ["Pera", 4], ["Kiwi", 3], ["Coco", 1]), ("hide", "1:1")],
    "widths and heights": [*header("A4", ["Uva", "a"], ["Pera", "b"], ["Kiwi", "c"], ["Coco", "d"]), ("height", "A1")],
    "wrapped": [*header("A4", ["Uva", "a"], ["Pera", "b"], ["Kiwi", "c"], ["Coco", "d"]), look("A1:B1", wrap=True)],
    "another font": [*header("A4", ["Uva", "a"], ["Pera", "b"], ["Kiwi", "c"], ["Coco", "d"]), look("A1:B1", font="Arial")],
    "percent": [*header("A4", ["Uva", 1], ["Pera", 2], ["Kiwi", 3], ["Coco", 4]), look("B1", format="0%")],
    "blank after the change": header("A4", ["Uva", "Dato", None], ["Pera", 1, "a"], ["Kiwi", 2, "b"], ["Coco", 3, "c"]),
    "blank below after the change": header("A4", ["Uva", "Dato", "Nota"], ["Pera", 1, None], ["Kiwi", 2, "b"], ["Coco", 3, "c"]),
    "blank below before the change": header("A4", ["Uva", "Nota", "Dato"], ["Pera", None, 1], ["Kiwi", "b", 2], ["Coco", "c", 3]),
    "second starts empty": header("B4", ["Uva", "a"], [None, "b"], ["Kiwi", 2], ["Coco", 3]),
    "second with a blank": header("A4", ["Uva", "a", "b"], ["Pera", None, "c"], ["Kiwi", "x", 2], ["Coco", "y", 3]),
    "bold after a blank": [*header("A4", ["Uva", None, "b"], ["Pera", "x", "c"], ["Kiwi", "y", "d"], ["Coco", "z", "e"]), look("C1", bold=True)],
    "two blanks first": header("C4", [None, None, "Dato"], ["Pera", "a", 1], ["Kiwi", "b", 2], ["Coco", "c", 3]),
    "capitals in one": header("A3", ["NOMBRE", "Zona"], *TEXTS),
    "capitals in the last": header("A3", ["Nombre", "ZONA"], *TEXTS),
    "small letters": header("A3", ["nombre", "zona"], *TEXTS),
    "capitals below": header("A3", ["Nombre", "Zona"], ["PERA", "NORTE"], ["UVA", "SUR"], ["KIWI", "ESTE"]),
    "capitals in all": header("A3", ["NOMBRE", "ZONA"], ["PERA", "NORTE"], ["UVA", "SUR"], ["KIWI", "ESTE"]),
    "capitals in the second": header("A4", ["Nombre", "Zona"], ["PERA", "NORTE"], ["Uva", "Sur"], ["Kiwi", "Este"]),
    "small letters below": header("A3", ["Nombre", "Zona"], ["pera", "norte"], ["uva", "sur"], ["kiwi", "este"]),
    "capitals and small letters": header("A3", ["NOMBRE", "ZONA"], ["pera", "norte"], ["uva", "sur"], ["kiwi", "este"]),
    "one capital letter": header("A3", ["N", "Z"], *TEXTS),
    "one capital letter over small": header("A3", ["N"], ["p"], ["u"], ["k"]),
    "capitals with digits": header("A3", ["COL 1", "COL 2"], *TEXTS),
    "text of digits": header("A3", ["'2024", "'2025"], *TEXTS),
    "capitals over digits": header("A3", ["COL"], ["'003"], ["'001"], ["'002"]),
    "capitals with accents": header("A3", ["ÁÑÓ"], ["Pera"], ["Uva"], ["Kiwi"]),
    "capital start": header("A3", ["NOMBRe"], ["Pera"], ["Uva"], ["Kiwi"]),
    "codes in capitals": header("A3", ["Pera", "ES"], ["Uva", "FR"], ["Kiwi", "Es"], ["Coco", "IT"]),
    "two blanks first, two after": header("C4", [None, None, "Dato", "Otro"], ["Pera", "a", 1, 4], ["Kiwi", "b", 2, 5], ["Coco", "c", 3, 6]),
    "two blanks first, texts bold": [*header("C4", [None, None, "Dato"], ["Pera", "a", "h"], ["Kiwi", "b", "g"], ["Coco", "c", "f"]), look("C1", bold=True)],
    "a blank first, two after": header("C4", [None, "Dato", "Otro"], ["Pera", 1, 4], ["Kiwi", 2, 5], ["Coco", 3, 6]),
    "a blank first, texts": header("C4", [None, "Dato", "Otro"], ["Pera", "a", 4], ["Kiwi", "b", 5], ["Coco", "c", 6]),
    "two blanks first and below": header("C4", [None, None, "Dato"], ["Pera", None, 1], ["Kiwi", "b", 2], ["Coco", "c", 3]),
    "three blanks first": header("D4", [None, None, None, "Dato"], ["Pera", "a", 7, 1], ["Kiwi", "b", 8, 2], ["Coco", "c", 9, 3]),
    "errors": header("A3", ["Nombre", "Total"], ["Pera", "=1/0"], ["Uva", 1], ["Kiwi", 2]),
}


def put(ws, what: tuple) -> None:
    kind, at, *more = what
    cell = ws.Range(at)
    if kind == "rows":
        for i, line in enumerate(more[0]):
            for j, value in enumerate(line):
                target = cell.Cells(i + 1, j + 1)
                if value is None:
                    continue
                if isinstance(value, str) and value.startswith("@"):
                    target.NumberFormat = "yyyy\\-mm\\-dd"
                    target.Formula = f"=DATE({int(value[1:5])},{int(value[6:8])},{int(value[9:])})"
                    target.Value2 = target.Value2
                elif isinstance(value, str):
                    target.Formula2 = value
                else:
                    target.Value2 = value
    elif kind == "look":
        for name, value in more[0].items():
            if name == "fill":
                cell.Interior.Color = value
            elif name == "align":
                cell.HorizontalAlignment = value
            elif name == "line":
                cell.Borders(9).LineStyle = value
            elif name == "format":
                cell.NumberFormat = value
            elif name == "wrap":
                cell.WrapText = value
            else:
                setattr(cell.Font, {"font": "Name", "bold": "Bold", "italic": "Italic", "size": "Size", "color": "Color"}[name], value)
    elif kind == "merge":
        cell.Merge()
    elif kind == "note":
        cell.AddComment("nota")
    elif kind == "hide":
        (cell.EntireRow if at[0].isdigit() else cell.EntireColumn).Hidden = True
    elif kind == "height":
        cell.RowHeight = 40
    elif kind == "table":
        ws.ListObjects.Add(1, cell, None, 1).Name = f"Tabla_{ws.Index}"
    elif kind == "totals":
        cell.ListObject.ShowTotals = True


def contents(ws) -> dict[str, str]:
    out = {}
    for row, line in enumerate(ws.Range("A1:H14").Formula, 1):
        for col, text in enumerate(line):
            if text != "":
                out[f"{chr(65 + col)}{row}"] = str(text)
    return out


def press(excel: Excel, button: str) -> None:
    """As the user does: `Range.Sort` never takes a row for a header, and the button does."""
    excel.app.CommandBars.ExecuteMso(button)
    for _ in range(4):
        pythoncom.PumpWaitingMessages()
        time.sleep(0.05)


def ask(excel: Excel, wb, name: str, selected: str) -> dict:
    ws = wb.Worksheets(name)
    out = {"cell": selected, "region": ws.Range(selected).CurrentRegion.Address.replace("$", "")}
    for what, button in (("sorted", "SortAscendingExcel"), ("filter", "Filter")):
        ws.Copy(None, wb.Worksheets(wb.Worksheets.Count))
        copy = wb.Worksheets(wb.Worksheets.Count)
        copy.Activate()
        cell = copy.Range(selected)
        cell.Select()
        if what == "sorted":
            before = contents(copy)
            press(excel, button)
            after = contents(copy)
            out[what] = None if after == before else after
        elif cell.ListObject is None:
            press(excel, button)
            out[what] = copy.AutoFilter.Range.Address.replace("$", "") if copy.AutoFilter else None
        copy.Delete()
    return out


def around() -> None:
    """A list with something on every side, and what sorting and filtering it from a cell leaves."""
    with Excel() as excel, excel.limit(100):
        excel.app.ScreenUpdating = True
        wb = excel.app.Workbooks.Add(-4167)
        ws = wb.Worksheets(1)
        ws.Name = "Lista"
        for part in (
            rows("C3", ["Clientes de 2025"]),
            rows("A4", ["Zona"], ["Sur"], ["Norte"], ["Este"], ["Oeste"], ["Isla"]),
            rows("C5", ["Cliente", "Zona", "Total"], ["Uva", "Sur", 41], ["Pera", "Este", 19], ["Kiwi", "Norte", "=10+20"], ["Coco", "Sur", 25]),
            rows("G4", ["Tarifa", 9], ["b", 8], ["a", 7], ["d", 6], ["c", 5], ["f", 4], ["e", 3]),
            rows("C11", ["Total", None, "=SUM(E6:E9)"]),
            rows("G12", ["=E7", "=SUM(E6:E8)"]),
            look("C3", bold=True), look("C5:E5", bold=True), look("G6:H6", fill=65535), look("H4:H10", format='0.00 "€"'), look("A6", color=255),
            ("note", "G7"), ("note", "E7"),
        ):
            put(ws, part)
        ws.Rows(8).RowHeight = 31
        ws.Rows(2).RowHeight = 9
        ws.Range("H4:H10").FormatConditions.Add(1, 5, "=5").Interior.Color = 255
        ws.Range("A5:A9").Validation.Add(3, 1, 1, "Sur,Norte,Este,Oeste,Isla")
        wb.Worksheets.Add(None, ws).Name = "Otra"
        ws.Activate()
        wb.RemovePersonalInformation = True
        path = OUT / "around.xlsx"
        path.unlink(missing_ok=True)
        wb.SaveAs(str(path), 51)
        ws.Range("C8").Select()
        press(excel, "SortAscendingExcel")
        found = {"sorted": contents(ws)}
        ws.Range("D8").Select()
        press(excel, "Filter")
        found["filter"] = ws.AutoFilter.Range.Address.replace("$", "")
        ws.AutoFilter.Range.AutoFilter(2, "Sur")
        found["hidden"] = [row for row in range(1, 15) if ws.Rows(row).Hidden]
        wb.Close(False)
    (OUT / "around.json").write_text(json.dumps(found, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def main(only: list[str]) -> None:
    """With names of cases, asks those and writes nothing. `around` makes only `around.xlsx`."""
    if only == ["around"]:
        return around()
    cases = {name: case for name, case in (LISTS | HEADERS).items() if not only or name in only}
    found = {}
    with Excel() as excel, excel.limit(150 if only else 900):
        excel.app.ScreenUpdating = True
        wb = excel.app.Workbooks.Add(-4167)
        for name, (selected, *parts) in cases.items():
            ws = wb.Worksheets.Add(None, wb.Worksheets(wb.Worksheets.Count))
            ws.Name = name[:31]
            for part in parts:
                put(ws, part)
        wb.Worksheets(1).Delete()
        for name, (selected, *_) in cases.items():
            found[name[:31]] = ask(excel, wb, name[:31], selected)
        if only:
            print(json.dumps(found, ensure_ascii=False))
            wb.Close(False)
            return
        for property_name in ("Author", "Last Author", "Company", "Manager"):
            wb.BuiltinDocumentProperties(property_name).Value = ""
        wb.RemovePersonalInformation = True
        path = OUT / "lists.xlsx"
        path.unlink(missing_ok=True)
        wb.SaveAs(str(path), 51)
        wb.Close(False)
    (OUT / "lists.json").write_text(json.dumps(found, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
