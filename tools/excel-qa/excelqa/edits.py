"""The same edit made by Sheetlight and by Excel.

Excel edits the original and saves it: that is the *expected* file. Sheetlight edits the
original, Excel opens the result (it must not need a repair) and saves it again: that is the
*obtained* one. Both were written by Excel, so whatever is different between them comes from
Sheetlight.
"""

from __future__ import annotations

import os
import re
import shutil
import tempfile
import time
from collections import Counter
from pathlib import Path

import pywintypes

from . import engine
from .corpus import FORMATS, path_of
from .excelapp import WORK_DIR, Excel
from .package import Book, compare, split_ref
from .recipes import RECIPES

EXPECTED = WORK_DIR / "expected"
SAVED = WORK_DIR / "saved"
OBTAINED = WORK_DIR / "obtained"

Edit = tuple  # (steps for Sheetlight, function for Excel)


def first_number(path: Path) -> tuple[str, str] | None:
    """The first cell of the first worksheet with a number typed in."""
    book = Book(path)
    sheet = book.view["workbook/sheets"].splitlines()[0].rsplit(" ", 1)[0]
    cells = []
    for key, value in book.view.items():
        match = re.fullmatch(re.escape(sheet) + r"/([A-Z]+\d+) value", key)
        if match and value.startswith("n:") and f"{sheet}/{match[1]} formula" not in book.view:
            cells.append(match[1])
    return (sheet, min(cells, key=split_ref)) if cells else None


def zero(ref: str) -> tuple[int, int]:
    row, column = split_ref(ref)
    return row - 1, column - 1


def edit_cell(name: str) -> Edit | None:
    found = first_number(path_of(name))
    if not found:
        return None
    sheet, ref = found
    row, col = zero(ref)

    def excel(app, wb):
        wb.Worksheets(1).Range(ref).Value2 = 77.5

    return [[{"type": "setCells", "sheet": "#0", "cells": [{"row": row, "col": col, "input": "77.5"}]}]], excel


def edit_format(name: str) -> Edit | None:
    found = first_number(path_of(name))
    if not found:
        return None
    row, col = zero(found[1])
    area = {"r0": row, "c0": col, "r1": row, "c1": col}

    def excel(app, wb):
        cell = wb.Worksheets(1).Range(found[1])
        cell.Font.Bold = True
        cell.Interior.Color = 0x00FFFF
        cell.NumberFormat = "0.000"

    patch = {"bold": True, "fill": "#ffff00", "numFmt": "0.000"}
    return [[{"type": "setStyle", "sheet": "#0", "ranges": [area], "patch": patch}]], excel


def structure(kind: str, index: int, count: int):
    def edit(name: str) -> Edit:
        def excel(app, wb):
            ws = wb.Worksheets(1)
            block = ws.Rows(f"{index + 1}:{index + count}") if kind.endswith("Rows") else ws.Range(ws.Columns(index + 1), ws.Columns(index + count))
            block.Insert() if kind.startswith("insert") else block.Delete()

        return [[{"type": kind, "sheet": "#0", "index": index, "count": count}]], excel

    return edit


# Tables with totals: sheet position, first row of data and row of the totals, counted from 0, and
# a column with a total and the text to type in the new row.
TOTALS = {"06-tables": (0, 1, 21, 3, "1000"), "31-table-totals": (0, 3, 33, 3, "1000")}


def table_row(place: str):
    """A record added at one edge of a table with totals, and filled in."""

    def edit(name: str) -> Edit | None:
        if name not in TOTALS:
            return None
        sheet, first, totals, column, text = TOTALS[name]
        index = first if place == "first" else totals

        def excel(app, wb):
            ws = wb.Worksheets(sheet + 1)
            ws.Rows(index + 1).Insert()
            ws.Cells(index + 1, column + 1).Value2 = float(text)

        cells = [{"row": index, "col": column, "input": text}]
        insert = {"type": "insertRows", "sheet": f"#{sheet}", "index": index, "count": 1}
        return [[insert], [{"type": "setCells", "sheet": f"#{sheet}", "cells": cells}]], excel

    return edit


def edit_totals(name: str) -> Edit | None:
    """The totals of a table typed over: a text, a number, another formula and nothing."""
    if name not in TOTALS:
        return None
    sheet, first, row, _, _ = TOTALS[name]
    typed = ["Suma", "x", "5", f"=SUM(D{first + 1}:D{row})*2", f"=SUM(E{first + 1}:E{row})", ""]

    def excel(app, wb):
        ws = wb.Worksheets(sheet + 1)
        for col, text in enumerate(typed):
            cell = ws.Cells(row + 1, col + 1)
            if text.startswith("="):
                cell.Formula = text
            elif text:
                cell.Value2 = float(text) if text.isdigit() else text
            else:
                cell.ClearContents()

    cells = [{"row": row, "col": col, "input": text} for col, text in enumerate(typed)]
    return [[{"type": "setCells", "sheet": f"#{sheet}", "cells": cells}]], excel


def block(kind: str, down: bool):
    """Some cells inserted or deleted, with the rest of their columns or rows moving."""

    def edit(name: str) -> Edit:
        def excel(app, wb):
            cells = wb.Worksheets(1).Range("B4:C5")
            if kind == "insertCells":
                cells.Insert(-4121 if down else -4161)
            else:
                cells.Delete(-4162 if down else -4159)

        shift = {("insertCells", True): "down", ("insertCells", False): "right", ("deleteCells", True): "up", ("deleteCells", False): "left"}[kind, down]
        return [[{"type": kind, "sheet": "#0", "range": {"r0": 3, "c0": 1, "r1": 4, "c1": 2}, "shift": shift}]], excel

    return edit


def cut(target: int, ref: str):
    """`B4:C6` of the first sheet cut and pasted at a cell of the sheet number `target`."""

    def edit(name: str) -> Edit | None:
        if Book(path_of(name)).view["workbook/sheets"].count("\n") < target:
            return None
        row, col = zero(ref)

        def excel(app, wb):
            wb.Worksheets(1).Range("B4:C6").Cut(wb.Worksheets(target + 1).Range(ref))

        paste = {"type": "paste", "sheet": f"#{target}", "target": {"r0": row, "c0": col, "r1": row, "c1": col}, "source": {"kind": "internal", "clipId": 0, "cut": True}, "mode": "all"}
        return [{"copy": {"sheet": "#0", "range": {"r0": 3, "c0": 1, "r1": 5, "c1": 2}}}, [paste]], excel

    return edit


def edit_rename(name: str) -> Edit:
    def excel(app, wb):
        wb.Worksheets(1).Name = "Nombre nuevo"

    return [[{"type": "renameSheet", "sheet": "#0", "name": "Nombre nuevo"}]], excel


def edit_duplicate(name: str) -> Edit:
    def excel(app, wb):
        wb.Worksheets(1).Copy(None, wb.Worksheets(1))

    return [[{"type": "duplicateSheet", "sheet": "#0"}]], excel


def edit_delete_sheet(name: str) -> Edit | None:
    if Book(path_of(name)).view["workbook/sheets"].count("\n") == 0:
        return None

    def excel(app, wb):
        wb.Worksheets(1).Delete()

    return [[{"type": "deleteSheet", "sheet": "#0"}]], excel


def edit_move_sheet(name: str) -> Edit | None:
    book = Book(path_of(name)).view["workbook/sheets"]
    if book.count("\n") == 0 or name == "19-sheets":  # its chart sheet has no place in Sheetlight
        return None

    def excel(app, wb):
        wb.Worksheets(1).Move(None, wb.Worksheets(wb.Worksheets.Count))

    return [[{"type": "moveSheet", "sheet": "#0", "index": 99}]], excel


# Sheet position, range with headers, and column to sort by.
SORTS = {
    "06-tables": (0, "A1:F21", 3),
    "10-comments": (0, "A1:D7", 1),
    "25-rich-text": (0, "C1:D4", 1),
    "26-report": (1, "A1:F121", 2),
}


def edit_sort(name: str) -> Edit | None:
    target = SORTS.get(name)
    if not target:
        return None
    sheet, ref, column = target
    (r0, c0), (r1, c1) = (zero(part) for part in ref.split(":"))

    def excel(app, wb):
        area = wb.Worksheets(sheet + 1).Range(ref)
        table = area.ListObject
        order = table.Sort if table else area.Worksheet.Sort
        order.SortFields.Clear()
        order.SortFields.Add(area.Columns(column + 1), 0, 2)
        if not table:
            order.SetRange(area)
        order.Header = 1
        order.Apply()

    keys = [{"col": c0 + column, "ascending": False}]
    return [[{"type": "sort", "sheet": f"#{sheet}", "range": {"r0": r0, "c0": c0, "r1": r1, "c1": c1}, "keys": keys, "hasHeader": True}]], excel


# Sheet position, first cell of a table with buttons, column to filter by and the value that stays.
FILTERS = {"06-tables": (0, "A1", 1, "Norte"), "13-slicers": (1, "A1", 1, "Norte")}


def table_filter(on: bool):
    """A table filtered by one of its columns, or left without its buttons."""

    def edit(name: str) -> Edit | None:
        if name not in FILTERS:
            return None
        sheet, ref, column, value = FILTERS[name]
        row, col = zero(ref)

        def excel(app, wb):
            table = wb.Worksheets(sheet + 1).Range(ref).ListObject
            if on:
                table.Range.AutoFilter(column + 1, [value], 7)
            else:
                table.ShowAutoFilter = False

        if on:
            step = {"type": "filterTable", "sheet": f"#{sheet}", "row": row, "col": col + column, "criteria": {"values": [value]}}
        else:
            step = {"type": "setTableFilter", "sheet": f"#{sheet}", "row": row, "col": col, "on": False}
        return [[step]], excel

    return edit


def copied(source: str, target: str, names: tuple[str, ...]):
    """Some cells of the first sheet copied to another place of it."""

    def edit(name: str) -> Edit | None:
        if name not in names:
            return None
        (r0, c0), (r1, c1) = (zero(part) for part in source.split(":"))
        row, col = zero(target)

        def excel(app, wb):
            ws = wb.Worksheets(1)
            ws.Range(source).Copy(ws.Range(target))

        paste = {"type": "paste", "sheet": "#0", "target": {"r0": row, "c0": col, "r1": row, "c1": col}, "source": {"kind": "internal", "clipId": 0, "cut": False}, "mode": "all"}
        return [{"copy": {"sheet": "#0", "range": {"r0": r0, "c0": c0, "r1": r1, "c1": c1}}}, [paste]], excel

    return edit


# Sheet position and cells with conditional formats and validations, and where they are copied to.
RULES = {
    "04-conditional-formats": (1, "A1:L5", 1, "N3"),
    "05-validation": (1, "A2:E20", 1, "H3"),
    "34-validations": (0, "B2:B60", 0, "BD2"),
    "35-bars-icons": (0, "A2:G6", 0, "J10"),
}
# The same to another sheet.
RULES_AWAY = {"04-conditional-formats": (1, "A1:L15", 0, "C3"), "05-validation": (1, "A2:E20", 0, "H3"), "35-bars-icons": (0, "A2:G6", 1, "J10")}
# Sheet position, cells and how far they are dragged.
RULES_FILLED = {"04-conditional-formats": (1, "A14:L15", "A14:L18"), "05-validation": (1, "A19:E20", "A19:E24"), "35-bars-icons": (0, "A5:G6", "A5:G9")}


def area_of(ref: str) -> dict:
    (r0, c0), (r1, c1) = (zero(part) for part in ref.split(":"))
    return {"r0": r0, "c0": c0, "r1": r1, "c1": c1}


def copied_rules(cases: dict):
    def edit(name: str) -> Edit | None:
        if name not in cases:
            return None
        sheet, source, to, target = cases[name]
        row, col = zero(target)

        def excel(app, wb):
            wb.Worksheets(sheet + 1).Range(source).Copy(wb.Worksheets(to + 1).Range(target))

        paste = {"type": "paste", "sheet": f"#{to}", "target": {"r0": row, "c0": col, "r1": row, "c1": col}, "source": {"kind": "internal", "clipId": 0, "cut": False}, "mode": "all"}
        return [{"copy": {"sheet": f"#{sheet}", "range": area_of(source)}}, [paste]], excel

    return edit


def filled_rules(name: str) -> Edit | None:
    if name not in RULES_FILLED:
        return None
    sheet, source, target = RULES_FILLED[name]

    def excel(app, wb):
        ws = wb.Worksheets(sheet + 1)
        ws.Range(source).AutoFill(ws.Range(target))

    return [[{"type": "fill", "sheet": f"#{sheet}", "source": area_of(source), "target": area_of(target)}]], excel


EDITS = {
    "cell": edit_cell,
    "format": edit_format,
    "insert-rows": structure("insertRows", 2, 2),
    "delete-row": structure("deleteRows", 2, 1),
    "insert-col": structure("insertCols", 1, 1),
    "delete-col": structure("deleteCols", 1, 1),
    "table-first": table_row("first"),
    "table-last": table_row("last"),
    "totals": edit_totals,
    "insert-cells-down": block("insertCells", True),
    "insert-cells-right": block("insertCells", False),
    "delete-cells-up": block("deleteCells", True),
    "delete-cells-left": block("deleteCells", False),
    "cut-far": cut(0, "H60"),
    "cut-near": cut(0, "B5"),
    "cut-sheet": cut(1, "H60"),
    "sort": edit_sort,
    "table-filter": table_filter(True),
    "table-no-filter": table_filter(False),
    "copy-in-table": copied("F2:F4", "H40", ("06-tables",)),
    "copy-row": copied("A3:XFD3", "A60", ("02-styles", "06-tables", "26-report")),
    "copy-rules": copied_rules(RULES),
    "copy-rules-sheet": copied_rules(RULES_AWAY),
    "fill-rules": filled_rules,
    "rename": edit_rename,
    "duplicate": edit_duplicate,
    "delete-sheet": edit_delete_sheet,
    "move-sheet": edit_move_sheet,
}


def repair_logs() -> set[str]:
    return {p.name for p in Path(tempfile.gettempdir()).glob("error*.xml")}


def resave(excel: Excel, source: Path, target: Path, change=None) -> str | None:
    """Opens, changes and saves a file with Excel. Returns what went wrong."""
    logs = repair_logs()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.unlink(missing_ok=True)
    try:
        with excel.limit(60):
            try:
                book = excel.open(source, read_only=False)
            except pywintypes.com_error as error:
                return f"does not open: {(error.excepinfo or ['', '', error.strerror])[2]}"
            caption = str(book.Windows(1).Caption)
            if re.search(r"\[(repaired|reparado)\]", caption, re.I) or repair_logs() - logs:
                return "Excel repaired it"
            if change:
                try:
                    change(excel.app, book)
                except pywintypes.com_error as error:
                    return f"refused: {(error.excepinfo or ['', '', error.strerror])[2]}"
            book.SaveAs(str(target), FORMATS[source.suffix[1:]], AddToMru=False)
            return None
    except pywintypes.com_error as error:
        return f"Excel failed: {error}"
    finally:
        if excel.alive:
            excel.close_all()


# What Excel writes in its own way every time: sizes in points that repeat the anchor, the heights
# it measures again and the macros, which it compiles.
OWN_WAY = re.compile(r"^\s*(off|ext) (x|cx)=|^\s*extLst$|^\s*graphicFrameLocks$")
# Numbers it gives again to pivot caches and to the hidden names of the newer charts.
NUMBERS = re.compile(r"\bcacheId=\d+|_xlchart\.v\d\.\d+")


# Excel gives a new identifier to each rule that is copied, and numbers all of them again: what counts
# is their order.
IDENTIFIER = re.compile(r"\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}")
PRIORITY = re.compile(r"(?<=\bpriority=)\d+")
CELLS = re.compile(r"(?<=\bsqref: ).+")


def rules(text: str) -> str:
    order = {number: str(rank) for rank, number in enumerate(sorted({int(n) for n in PRIORITY.findall(text)}), 1)}
    text = PRIORITY.sub(lambda m: order[int(m[0])], IDENTIFIER.sub("{}", text))
    return CELLS.sub(lambda m: " ".join(sorted(m[0].split())), text)


def differences(expected: Path, obtained: Path) -> list[tuple[str, str, str]]:
    out = []
    for key, a, b in compare(Book(expected), Book(obtained)):
        if "/vbaProject" in key or "_xlchart" in key:
            continue
        a, b = ("\n".join(NUMBERS.sub("#", line) for line in text.splitlines() if not OWN_WAY.match(line)) for text in (a, b))
        if key.endswith(("/conditionalFormatting", "/extLst")):
            a, b = rules(a), rules(b)
        if a != b:
            out.append((key, a, b))
    return out


def group(key: str) -> str:
    """The kind of a difference, without the place."""
    where = key.split("/", 1)[1]
    return re.sub(r"\d+", "", re.sub(r"^[A-Z]+\d+ ", "cell ", where))


def run(names: list[str], edits: list[str], verbose: bool, program: Path | None = None) -> int:
    plans, jobs = [], []
    for edit in edits:
        for name in names:
            made = EDITS[edit](name)
            if made:
                file = path_of(name)
                out = SAVED / edit / file.name
                out.parent.mkdir(parents=True, exist_ok=True)
                plans.append((edit, name, file, out, made[1]))
                jobs.append({"in": str(file), "out": str(out), "steps": made[0]})
    results = engine.run(jobs, program)
    failed, totals, started = 0, Counter(), time.time()
    excel = Excel()
    try:
        for (edit, name, file, out, change), result in zip(plans, results):
            if not excel.alive:
                excel = Excel()
            expected, refusal = EXPECTED / edit / file.name, EXPECTED / edit / f"{file.name}.txt"
            if not refusal.exists() and (not expected.exists() or expected.stat().st_mtime < file.stat().st_mtime):
                problem = resave(excel, file, expected, change)
                if problem:
                    refusal.write_text(problem, encoding="utf-8")
            why = refusal.read_text(encoding="utf-8") if refusal.exists() else None
            head = f"{edit:19}{name:24}"
            if "error" in result:
                totals["ok" if why else "failed"] += 1
                failed += not why
                print(f"{'ok   ' if why else 'FAIL '} {head} Sheetlight: {result['error']}" + (f" | Excel: {why}" if why else ""), flush=True)
                continue
            obtained = OBTAINED / edit / file.name
            if problem := resave(excel, out, obtained):
                failed += 1
                print(f"FAIL  {head} {problem}", flush=True)
                continue
            if why:
                totals["opens, Excel refused the edit"] += 1
                print(f"ok    {head} opens; in Excel, {why}", flush=True)
                continue
            different = differences(expected, obtained)
            totals["same" if not different else "different"] += 1
            kinds = Counter(group(key) for key, _, _ in different)
            print(f"{'ok   ' if not different else 'DIFF '} {head} {dict(kinds.most_common(8)) or ''}" + (f" lost {result['lost']}" if result.get("lost") else ""), flush=True)
            for key, a, b in different[: 400 if verbose else 0]:
                print(f"        {key}\n          Excel      {a[:300]!r}\n          Sheetlight {b[:300]!r}")
    finally:
        excel.quit()
    print(f"{dict(totals)}, {failed} failed, {time.time() - started:.0f} s")
    return failed


def clear_cache() -> None:
    for folder in (EXPECTED, SAVED, OBTAINED):
        shutil.rmtree(folder, ignore_errors=True)


ALL = sorted(n for n, i in RECIPES.items() if not i["generated"])
