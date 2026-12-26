"""Edits tables in Word with changes tracked and keeps in tables.json what is left, pending, accepted and rejected.

    ../../../../../tools/word-qa/.venv/Scripts/python.exe tables_in_word.py

As in play_in_word.py, the test compares Doclight with the file and needs no Word. Cells are counted from 0.
"""

from __future__ import annotations

import json
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[4] / "tools" / "word-qa"))
from wordqa.wordapp import WORK_DIR, Word  # noqa: E402

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
TRACK = ["track"]
MERGED = ["merge", 0, 0, 0, 1]
CASES: dict[str, list[list]] = {
    "two cells of a row": [TRACK, MERGED],
    "two cells of a column": [TRACK, ["merge", 0, 0, 1, 0]],
    "two by two cells": [TRACK, ["merge", 0, 0, 1, 1]],
    "a whole row": [TRACK, ["merge", 0, 0, 0, 2]],
    "whole rows": [TRACK, ["merge", 0, 0, 1, 2]],
    "with an empty cell": [["erase", 0, 0], TRACK, MERGED],
    "with pending text": [TRACK, ["type", 0, 0, "new "], ["erase", 0, 1], MERGED],
    "cells of a new row": [TRACK, ["addRow", 0, 0], ["merge", 1, 0, 1, 1]],
    "with a cell of a new row": [TRACK, ["addRow", 0, 0], ["merge", 0, 0, 1, 0]],
    "cells of a deleted row": [TRACK, ["deleteRow", 1, 0], ["merge", 1, 0, 1, 1]],
    "split": [MERGED, TRACK, ["split", 0, 0]],
    "merge and split": [TRACK, MERGED, ["split", 0, 0]],
    "split with pending text": [MERGED, TRACK, ["type", 0, 0, "new "], ["split", 0, 0]],
    "new column": [TRACK, ["addColumn", 0, 0]],
    "deleted column": [TRACK, ["deleteColumn", 0, 1]],
    "deleted column with pending text": [TRACK, ["type", 0, 1, "new "], ["erase", 1, 1], ["deleteColumn", 0, 1]],
    "new row": [TRACK, ["addRow", 0, 0]],
    "new row deleted": [TRACK, ["addRow", 0, 0], ["deleteRow", 1, 0]],
    "deleted row": [TRACK, ["deleteRow", 1, 0]],
    "new row below a merged cell": [["merge", 0, 0, 1, 0], TRACK, ["addRow", 1, 1]],
    "deleted table": [TRACK, ["deleteTable"]],
}


def tag(element) -> str:
    return element.tag.split("}")[1]


def paragraph(element) -> str:
    text = ""

    def walk(parent, mark: str) -> None:
        nonlocal text
        for node in parent:
            if tag(node) in ("ins", "del"):
                walk(node, "+" if tag(node) == "ins" else "-")
            elif tag(node) == "r":
                run = "".join(item.text or "" for item in node if tag(item) in ("t", "delText"))
                text += f"[{mark}{run}]" if mark and run else run

    walk(element, "")
    return text


def grid(path: Path) -> list[str]:
    """A line for each row: `|` between cells, `/` between paragraphs, `x2` after a cell of two columns and `^` for one that goes on."""
    with zipfile.ZipFile(path) as package:
        body = ET.fromstring(package.read("word/document.xml")).find(f"{W}body")
    rows = []
    for row in body.iter(f"{W}tr"):
        cells = []
        for cell in row.findall(f"{W}tc"):
            span = cell.find(f"{W}tcPr/{W}gridSpan")
            merge = cell.find(f"{W}tcPr/{W}vMerge")
            goes_on = merge is not None and merge.get(f"{W}val") != "restart"
            cells.append(("^" if goes_on else "/".join(paragraph(item) for item in cell.findall(f"{W}p"))) + (f" x{span.get(f'{W}val')}" if span is not None else ""))
        marks = "".join(f" {tag(item)}" for item in row.findall(f"{W}trPr/*") if tag(item) in ("ins", "del"))
        rows.append(" | ".join(cells) + (f" ={marks}" if marks else ""))
    return rows


def play(word: Word, steps: list[list], folder: Path) -> dict[str, list[str]]:
    document = word.app.Documents.Add()
    cursor = word.app.Selection
    table = document.Tables.Add(document.Range(), 3, 3)
    for row in range(3):
        for column in range(3):
            table.Cell(row + 1, column + 1).Range.Text = "abc"[column] + str(row + 1)
    cell = lambda row, column: table.Cell(row + 1, column + 1)  # noqa: E731

    def erase(row: int, column: int) -> None:
        text = cell(row, column).Range
        text.MoveEnd(1, -1)
        text.Delete()

    def at(row: int, column: int, action) -> None:
        cell(row, column).Select()
        action()

    actions = {
        "track": lambda: setattr(document, "TrackRevisions", True), "erase": erase,
        "type": lambda row, column, text: cell(row, column).Range.InsertBefore(text),
        "merge": lambda top, left, bottom, right: cell(top, left).Merge(cell(bottom, right)),
        "split": lambda row, column: cell(row, column).Split(1, 2),
        "addRow": lambda row, column: at(row, column, cursor.InsertRowsBelow), "deleteRow": lambda row, column: at(row, column, cursor.Rows.Delete),
        "addColumn": lambda row, column: at(row, column, cursor.InsertColumnsRight), "deleteColumn": lambda row, column: at(row, column, cursor.Columns.Delete),
        "deleteTable": table.Delete,
    }
    try:
        for name, *values in steps:
            actions[name](*values)
        document.SaveAs2(str(folder / "pending.docx"), 12)
    finally:
        document.Close(0)
    out = {"pending": grid(folder / "pending.docx")}
    # From the file, as Word can still take a new column back in the same session but not once it is saved.
    for state, settle in (("accepted", "AcceptAllRevisions"), ("rejected", "RejectAllRevisions")):
        document = word.open(folder / "pending.docx")
        getattr(document, settle)()
        document.SaveAs2(str(folder / f"{state}.docx"), 12)
        document.Close(0)
        out[state] = grid(folder / f"{state}.docx")
    return out


def main() -> None:
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    word = Word()
    try:
        with tempfile.TemporaryDirectory(dir=WORK_DIR) as folder:
            found = {name: {"steps": steps, **play(word, steps, Path(folder))} for name, steps in CASES.items()}
    finally:
        word.quit()
    text = json.dumps(found, ensure_ascii=False, indent=1)
    (HERE / "tables.json").write_text(text + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
