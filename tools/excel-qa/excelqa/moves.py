"""What Excel does with references when random cells are cut, inserted and deleted.

    python -m excelqa.moves 1 250 > moves.txt      a seed, and how many moves

The Rust test `references_follow_random_moves` compares its own answers with the file named in
`SHEETLIGHT_MOVES`. Excel is a hidden instance of this script, which it closes.
"""

from __future__ import annotations

import random
import sys

import win32com.client

ROWS, COLUMNS, REFERENCES = 7, 5, 40


def some_range() -> tuple[int, int, int, int]:
    top, bottom = sorted(random.choices(range(1, ROWS + 1), k=2))
    left, right = sorted(random.choices(range(1, COLUMNS + 1), k=2))
    return top, left, top if random.random() < 0.3 else bottom, left if random.random() < 0.4 else right


def name(cells: tuple[int, int, int, int]) -> str:
    top, left, bottom, right = cells
    return f"{chr(64 + left)}{top}:{chr(64 + right)}{bottom}"


def one_move(book) -> str:
    sheet, other = book.Worksheets(1), book.Worksheets(2)
    sheet.Name, other.Name = "S", "Otra"
    references = [name(some_range()) for _ in range(REFERENCES)]
    for row, reference in enumerate(references, 1):
        other.Cells(row, 20).Formula = f"=SUM(S!{reference})"
    kind, cells = random.choice(["cut", "cut", "away", "ins", "del"]), some_range()
    block = sheet.Range(name(cells))
    if kind in ("ins", "del"):
        to = random.choice("vh")
        block.Insert(-4121 if to == "v" else -4161) if kind == "ins" else block.Delete(-4162 if to == "v" else -4159)
    else:
        row, column = random.randint(1, 8), random.randint(1, 6)
        if random.random() < 0.5:
            row, column = (row, cells[1]) if random.random() < 0.5 else (cells[0], column)
        if kind == "cut" and (row, column) == cells[:2]:
            row += 1
        to = f"{chr(64 + column)}{row}"
        block.Cut((other if kind == "away" else sheet).Range(to))
    after = [other.Cells(row, 20).Formula[5:-1].replace("S!", "") for row in range(1, REFERENCES + 1)]
    return f"{kind} {name(cells)} {to} | " + " ".join(f"{a}>{b}" for a, b in zip(references, after))


def main(seed: int, moves: int) -> None:
    random.seed(seed)
    excel = win32com.client.DispatchEx("Excel.Application")
    try:
        excel.Visible, excel.DisplayAlerts = False, False
        for _ in range(moves):
            book = excel.Workbooks.Add()
            while book.Worksheets.Count < 2:
                book.Worksheets.Add()
            print(one_move(book), flush=True)
            book.Close(False)
    finally:
        excel.Quit()


if __name__ == "__main__":
    main(int(sys.argv[1]), int(sys.argv[2]))
