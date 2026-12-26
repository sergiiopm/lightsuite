"""What Ctrl+D, Ctrl+R and Alt+= leave in Excel, for `src-tauri/tests/keys.rs`.

Each case is a sheet, a selection and a button of the ribbon. With one cell, or
with nothing to add, Alt+= stays editing; `editing` says so. Only the edits of one cell are accepted.
"""

from __future__ import annotations

import json
import sys
import time
from contextlib import suppress

import pywintypes
import win32con
import win32gui

from .excelapp import APP_DIR, Excel
from .lists import contents, press, put, rows

OUT = APP_DIR / "src-tauri/tests/common"
DOWN, RIGHT, SUM = "FillDown", "FillRight", "AutoSum"
TWICE = [[1, 1], [2, 2], [3, 3]]

CASES: dict[str, list] = {
    "down formulas": [DOWN, "A1:A4", rows("A1", ["=B1*2+$C$1+B$2", 1, 9], [None, 2], [None, 3], [None, 4])],
    "down no series": [DOWN, "A1:D4", rows("A1", ["Item 1", 5, "@2025-01-31", "enero"], [None, 6])],
    "down over data": [DOWN, "A2:B4", rows("A1", ["h", "h"], ["a", 1], ["b", 2], ["c", 3])],
    "down blank": [DOWN, "A1:A3", rows("A2", ["b"], ["c"])],
    "down one row": [DOWN, "A2:B2", rows("A1", ["x", "=C1"], [None, None, 7])],
    "down one cell": [DOWN, "B3", rows("A1", [1, "=A1"], [2, "=A2+1"], [3])],
    "down first row": [DOWN, "A1:B1", rows("A1", ["x", 1], ["y", 2])],
    "down two areas": [DOWN, "A1:A3,C1:C3", rows("A1", [1, None, "=A1"], [5, None, 6])],
    "down filtered": [DOWN, "B2:B6", rows("A1", ["k", "v"], ["a", "=A2&1"], ["x", 2], ["b", 3], ["x", 4], ["c", 5]), ("filter", "A1")],
    "down filtered one": [DOWN, "B4", rows("A1", ["k", "v"], ["a", "=A2&1"], ["x", 2], ["b", 3], ["x", 4], ["c", 5]), ("filter", "A1")],
    "right filtered": [RIGHT, "B2:C6", rows("A1", ["k", "v", "w"], ["a", 1, 7], ["x", 2, 7], ["b", 3, 7], ["x", 4, 7], ["c", 5, 7]), ("filter", "A1")],
    "right formulas": [RIGHT, "A1:D1", rows("A1", ["=A2*2+$A$3"], [1, 2, 3, 4], [9])],
    "right no series": [RIGHT, "A1:C2", rows("A1", ["Item 1"], [5])],
    "right one column": [RIGHT, "B1:B2", rows("A1", ["=A3"], ["y"], [4, 5])],
    "right first column": [RIGHT, "A1:A2", rows("A1", ["x"], ["y"])],
    "sum below": [SUM, "A4:B4", rows("A1", *TWICE)],
    "sum after a gap": [SUM, "A5:B5", rows("A1", *TWICE)],
    "sum after two gaps": [SUM, "A6:B6", rows("A1", *TWICE)],
    "sum over a gap": [SUM, "A6:B6", rows("A1", *TWICE), rows("A5", [4, 4])],
    "sum with header": [SUM, "A4:B4", rows("A1", ["n", "m"], [1, 1], [2, 2])],
    "sum text between": [SUM, "A6:B6", rows("A1", *TWICE), rows("A3", ["x", "x"]), rows("A4", [5, 5], [6, 6])],
    "sum text above": [SUM, "A4:B4", rows("A1", [1, 1], [2, 2], ["x", "x"])],
    "sum subtotals": [SUM, "A7:B7", rows("A1", [1, 1], [2, 2], ["=SUM(A1:A2)", "=SUM(B1:B2)"], [3, 3], [4, 4], ["=SUM(A4:A5)", "=SUM(B4:B5)"])],
    "sum one subtotal": [SUM, "A5:B5", rows("A1", [1, 1], [2, 2], ["=SUM(A1:A2)", "=SUM(B1:B2)"], [3, 3])],
    "sum again": [SUM, "A4:B4", rows("A1", [1, 1], [2, 2], ["=SUM(A1:A2)", "=SUM(B1:B2)"])],
    "sum formulas": [SUM, "A4:B4", rows("A1", [1, 1], ["=A1*2", "=B1*2"], ["=A1+A2", "=B1+B2"])],
    "sum dates": [SUM, "A3:B3", rows("A1", ["@2025-01-01", "@2025-01-01"], ["@2025-01-02", "@2025-01-02"])],
    "sum selected with room": [SUM, "A1:A4", rows("A1", [1], [2], [3])],
    "sum selected full": [SUM, "A1:A3", rows("A1", [1], [2], [3])],
    "sum selected full, busy below": [SUM, "A1:A3", rows("A1", [1], [2], [3], ["x"])],
    "sum block with room": [SUM, "A1:C4", rows("A1", *TWICE)],
    "sum block with room below": [SUM, "A1:B4", rows("A1", *TWICE)],
    "sum block with room at the right": [SUM, "A1:C3", rows("A1", *TWICE)],
    "sum block full": [SUM, "A1:B3", rows("A1", *TWICE)],
    "sum block with header": [SUM, "A1:B4", rows("A1", ["n", "m"], [1, 4], [2, 5])],
    "sum block with names": [SUM, "A1:D4", rows("A1", [None, "x", "y"], ["a", 1, 4], ["b", 2, 5])],
    "sum at the right": [SUM, "C1:C2", rows("A1", [1, 2], [3, 4])],
    "sum at the right of names": [SUM, "D2:D3", rows("A1", [None, "x", "y"], ["a", 1, 4], ["b", 2, 5])],
    "sum at the right after a gap": [SUM, "D1:D2", rows("A1", [1, 2], [3, 4])],
    "sum row selected with room": [SUM, "A1:D1", rows("A1", [1, 2, 3])],
    "sum row selected full": [SUM, "A1:C1", rows("A1", [1, 2, 3])],
    "sum above and left": [SUM, "C3:D3", rows("A1", [1, 2, 3, 3], [4, 5, 6, 6], [7, 8])],
    "sum nothing": [SUM, "E9:F9", rows("A1", [1])],
    "sum filtered": [SUM, "B7:C7", rows("A1", ["k", "v", "v"], ["a", 1, 1], ["x", 2, 2], ["b", 3, 3], ["x", 4, 4], ["c", 5, 5]), ("filter", "A1")],
    "one above and left": [SUM, "C3", rows("A1", [1, 2, 3], [4, 5, 6], [7, 8])],
    "one left, above farther": [SUM, "C4", rows("A1", [1, 2, 3], [4, 5, 6], [None], [7, 8])],
    "one above farther, left farther": [SUM, "D4", rows("A1", [1, 2, 3, 4], [4, 5, 6, 7], [None], [7, 8])],
    "one left text, above farther": [SUM, "D4", rows("A1", [1, 2, 3, 4], [4, 5, 6, 7], [None], [7, 8, "x"])],
    "none under a header": [SUM, "A2", rows("A1", ["n"]), rows("B2", [1])],
    "one filtered": [SUM, "B7", rows("A1", ["k", "v", "v"], ["a", 1, 1], ["x", 2, 2], ["b", 3, 3], ["x", 4, 4], ["c", 5, 5]), ("filter", "A1")],
    "one filtered right": [SUM, "D6", rows("A1", ["k", "v", "v"], ["a", 1, 1], ["x", 2, 2], ["b", 3, 3], ["x", 4, 4], ["c", 5, 5]), ("filter", "A1")],
    "one with a number": [SUM, "A3", *[rows("A1", [1], [2], [3], [4])]],
    "sum column, above and left": [SUM, "C2:C3", rows("A1", [1, 2, 3], [4, 5], [7, 8])],
    "sum empty block": [SUM, "C3:D4", rows("A1", [1, 2, 3, 3], [4, 5, 6, 6], [7, 8], [9, 9])],
    "sum block with two rows": [SUM, "A1:B5", rows("A1", *TWICE)],
    "sum block with two columns": [SUM, "A1:D3", rows("A1", *TWICE)],
    "sum block from a blank": [SUM, "A1:B6", rows("A3", *TWICE)],
    "sum block with a hole": [SUM, "A1:B5", rows("A1", [1, 1], [2, None], [3, 3], [4, 4])],
    "sum block with a text": [SUM, "A1:B5", rows("A1", [1, 1], [2, "x"], [3, 3], [4, 4])],
    "sum block with a text column": [SUM, "A1:C4", rows("A1", [1, "x", 1], [2, "y", 2], [3, "z", 3])],
    "sum block with subtotals": [SUM, "A1:A7", rows("A1", [1], [2], ["=SUM(A1:A2)"], [3], [4], ["=SUM(A4:A5)"])],
    "sum block with one subtotal": [SUM, "A1:A5", rows("A1", [1], [2], ["=SUM(A1:A2)"], [3])],
    "sum block with dates": [SUM, "A1:B4", rows("A1", ["@2025-01-01", 1], ["@2025-01-02", 2], ["@2025-01-03", 3])],
    "sum block filtered": [SUM, "B2:C7", rows("A1", ["k", "v", "v"], ["a", 1, 1], ["x", 2, 2], ["b", 3, 3], ["x", 4, 4], ["c", 5, 5]), ("filter", "A1")],
    "sum block filtered full": [SUM, "B2:C6", rows("A1", ["k", "v", "v"], ["a", 1, 1], ["x", 2, 2], ["b", 3, 3], ["x", 4, 4], ["c", 5, 5]), ("filter", "A1")],
    "sum block busy at the right": [SUM, "A1:B1", rows("A1", [1, 2, "x"])],
    "sum block last text": [SUM, "A1:B4", rows("A1", *TWICE), rows("A4", ["Total"])],
    "sum block a side busy": [SUM, "A1:C4", rows("A1", *TWICE), rows("C2", ["x"])],
    "sum whole columns": [SUM, "A:B", rows("A1", *TWICE)],
    "sum two areas": [SUM, "A4:B4,D4", rows("A1", [1, 1, None, 1], [2, 2, None, 2], [3, 3, None, 3])],
    "sum booleans": [SUM, "A4:B4", rows("A1", [1, "=1/0"], [True, 2], [2, 3])],
    "sum error above": [SUM, "A4:B4", rows("A1", [1, 1], [2, 2], ["=1/0", "=NA()"])],
    "sum subtotal function": [SUM, "A5:B5", rows("A1", [1, 1], [2, 2], ["=SUBTOTAL(9,A1:A2)", "=SUM(B1:B2)+1"], [3, 3])],
    "sum over the selected": [SUM, "A4:B4", rows("A1", *TWICE), rows("A4", [9, 9])],
}


def leave(excel: Excel, key: int) -> bool:
    """Alt+= stays editing in one cell and when it finds nothing to add, and then Excel answers nothing. The key goes to its own window."""
    for turn in range(20):
        try:
            excel.app.Selection.Address  # noqa: B018
            return turn > 0
        except (pywintypes.com_error, AttributeError):
            windows = []
            win32gui.EnumChildWindows(excel.window, lambda h, _: windows.append(h), None)
            for window in windows:
                if win32gui.GetClassName(window) == ("EXCEL6", "EXCEL7", "EXCEL<")[turn % 3]:
                    win32gui.PostMessage(window, win32con.WM_KEYDOWN, key, 1)
                    win32gui.PostMessage(window, win32con.WM_KEYUP, key, 1)
            time.sleep(0.2)
    raise RuntimeError("Excel is still editing")


def main() -> None:
    found = {}
    with Excel() as excel, excel.limit(120):
        excel.app.ScreenUpdating = True
        excel.window = excel.app.Hwnd
        wb = excel.app.Workbooks.Add(-4167)
        for name, (button, selected, *parts) in CASES.items():
            ws = wb.Worksheets.Add(None, wb.Worksheets(wb.Worksheets.Count))
            ws.Name = name[:31]
            for part in parts:
                if part[0] == "filter":
                    ws.Range(part[1]).AutoFilter(1, "<>x")
                else:
                    put(ws, part)
        wb.Worksheets(1).Delete()
        for property_name in ("Author", "Last Author", "Company", "Manager"):
            wb.BuiltinDocumentProperties(property_name).Value = ""
        wb.RemovePersonalInformation = True
        path = OUT / "keys.xlsx"
        path.unlink(missing_ok=True)
        wb.SaveAs(str(path), 51)
        for name, (button, selected, *_) in CASES.items():
            ws = wb.Worksheets(name[:31])
            print(name, flush=True)
            ws.Activate()
            ws.Range(selected).Select()
            if button == SUM:
                press(excel, "AutoSum")
            else:
                for area in ws.Range(selected).Areas:
                    with suppress(pywintypes.com_error):  # In the first row or column there is nothing to copy.
                        getattr(area, button)()
            editing = leave(excel, win32con.VK_RETURN if name.startswith("one ") else win32con.VK_ESCAPE)
            found[name[:31]] = {"key": button, "cells": selected, "editing": editing, "left": contents(ws), "selected": excel.app.Selection.Address.replace("$", "")}
        wb.Close(False)
    (OUT / "keys.json").write_text(json.dumps(found, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    sys.exit(main())
