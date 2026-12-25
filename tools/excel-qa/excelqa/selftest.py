"""Proves that the checks notice a file that Excel has to repair or cannot open."""

from __future__ import annotations

import re
import zipfile
from pathlib import Path

from .corpus import path_of
from .edits import resave
from .excelapp import WORK_DIR, Excel


def damaged(name: str, part: str, pattern: str, new: str) -> Path:
    source, target = path_of(name), WORK_DIR / "selftest" / f"{len(pattern)}-{path_of(name).name}"
    target.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(source) as before, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as after:
        for item in before.namelist():
            data = before.read(item)
            if item == part:
                text, count = re.subn(pattern, new, data.decode("utf-8"), count=1)
                if not count:
                    raise RuntimeError(f"nothing to damage in {part}")
                data = text.encode("utf-8")
            after.writestr(item, data)
    return target


CASES = {
    "a cell with a style that does not exist": ("01-numbers-dates", "xl/worksheets/sheet1.xml", r"<c r=\"(A\d+)\"[^>]*", r'<c r="\1" s="9999"'),
    "a table whose header says something else": ("06-tables", "xl/tables/table1.xml", r"<tableColumn id=\"1\"([^>]*) name=\"[^\"]*\"", r'<tableColumn id="1"\1 name="Otro nombre"'),
    "XML that is not closed": ("01-numbers-dates", "xl/worksheets/sheet1.xml", r"</sheetData>", ""),
    "a formula that cannot be read": ("01-numbers-dates", "xl/worksheets/sheet1.xml", r"</sheetData>", '<row r="900"><c r="A900"><f>SUM((</f><v>1</v></c></row></sheetData>'),
}


def run() -> int:
    failed = 0
    with Excel() as excel:
        for title, case in CASES.items():
            problem = resave(excel, damaged(*case), WORK_DIR / "selftest" / "out.xlsx")
            failed += problem is None
            print(f"{'ok  ' if problem else 'FAIL'}  {title}: {problem or 'nobody noticed'}")
        problem = resave(excel, path_of("01-numbers-dates"), WORK_DIR / "selftest" / "out.xlsx")
        failed += problem is not None
        print(f"{'FAIL' if problem else 'ok  '}  a good file: {problem or 'opens'}")
    return failed
