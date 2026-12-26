"""How many arguments Excel takes in each function, asked to Excel, for the app: a formula with others cannot be typed.

A function is written with 0 to 40 references, and with 250 to 256. What Excel takes is one run of numbers, sometimes with a
step of two (`IFS`) and one number more (`SORTBY`). It writes `excel-counts.json`: `[least, most, step, one more]`, without
what is not needed. The functions that are newer than this Excel are for it like those of an add-in, with any arguments:
they are said and left out, and `src/editor/limits.ts` has them.
"""

from __future__ import annotations

import json

import pywintypes

from .excelapp import APP_DIR, Excel

NAMES = APP_DIR / "src/editor/excel-names.json"
TABLE = APP_DIR / "src/editor/excel-counts.json"
FEW = range(41)
MANY = range(250, 257)
# The names that it gives come before their values.
WRITTEN = {"LET": lambda n: [f"x_{i // 2}" if i % 2 == 0 and i < n - 1 else "1" for i in range(n)]}


def takes(cell, name: str, count: int) -> bool:
    given = WRITTEN.get(name, lambda n: ["B1"] * n)(count) if count else []
    try:
        cell.Formula2 = f"={name}({','.join(given)})"
        return True
    except pywintypes.com_error:
        return False


def run_of(taken: list[int]) -> list[int] | None:
    if not taken or (taken[0] == 0 and taken[-1] > FEW[-1]):
        return None
    for more in (None, *taken[:3]):
        run = [n for n in taken if n != more]
        for step in (1, 2):
            if run and run == [n for n in [*FEW, *MANY] if run[0] <= n <= run[-1] and (n - run[0]) % step == 0]:
                found = [run[0], run[-1]]
                return found if step == 1 and more is None else [*found, step] if more is None else [*found, step, more]
    return None


def main() -> int:
    names = json.loads(NAMES.read_text(encoding="utf-8"))["functions"]
    table, left = {}, []
    with Excel() as excel:
        book = excel.app.Workbooks.Add()
        excel.app.Calculation = -4135  # Of this workbook, which is not saved.
        cell = book.Worksheets(1).Range("E40")
        for name in names:
            taken = [n for n in FEW if takes(cell, name, n)]
            if not taken or taken[-1] >= FEW[-1] - 1:
                taken += [n for n in MANY if takes(cell, name, n)]
            found = run_of(taken)
            if found:
                table[name] = found
            else:
                left.append(name)
        for what, one, fits in (
            ("text", lambda n: '="' + "a" * n + '"', 255), ("text with quotes", lambda n: '="' + '""' * n + '"', 255),
            ("formula", lambda n: "=" + "1+" * ((n - 2) // 2) + "1" * (1 + n % 2), 8192),
        ):
            for count in (fits, fits + 1):
                try:
                    cell.Formula2 = one(count)
                    print(f"{what} of {count}: taken")
                except pywintypes.com_error:
                    print(f"{what} of {count}: refused")
        book.Close(False)
    lines = ",\n".join(f' "{name}": {json.dumps(count, separators=(",", ":"))}' for name, count in table.items())
    TABLE.write_text("{\n" + lines + "\n}\n", encoding="utf-8", newline="\n")
    print(f"{len(table)} functions; left out: {' '.join(left) or 'none'}")
    return 0
