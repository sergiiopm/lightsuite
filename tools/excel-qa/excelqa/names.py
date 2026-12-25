"""The names of the functions, errors and parts of a table in Spanish, asked to an Excel with its interface in Spanish.

`Formula` is always in English, and `FormulaLocal` in the language of the interface. The marks between arguments are those of
the region of Windows, which is left as it is. It writes the table that the app reads, and the formulas of the test files in
both languages, for its tests.
"""

from __future__ import annotations

import json
import re

import pywintypes

from . import corpus
from .excelapp import APP_DIR, Excel
from .recipes import RECIPES

TABLE = APP_DIR / "src/editor/excel-names.json"
PAIRS = APP_DIR / "tests/editor/excel-formulas.json"
ENGINE = APP_DIR / "src-tauri/src/engine/workbook/functions.rs"
# The ones that Excel has and the engine does not.
OTHERS = """BAHTTEXT CALL CUBEKPIMEMBER CUBEMEMBER CUBEMEMBERPROPERTY CUBERANKEDMEMBER CUBESET CUBESETCOUNT CUBEVALUE DBCS
DETECTLANGUAGE EUROCONVERT FIELDVALUE FILTERXML GETPIVOTDATA GROUPBY IMAGE JIS PHONETIC PIVOTBY REGISTER.ID RTD STOCKHISTORY
TRANSLATE WEBSERVICE""".split()
FORMULAS = -4123
ERRORS = ["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#GETTING_DATA"]
# These cannot be written in a formula: they are what a cell shows.
SHOWN = {"#SPILL!": "=SEQUENCE(1,40000)", "#CALC!": "=FILTER(A60:A61,{FALSE;FALSE})", "#FIELD!": "=A60.Nada"}
SPECIAL = {
    "LET": "=LET(x,1,x)", "LAMBDA": "=LAMBDA(x,x)(1)", "MAP": "=MAP(B1:B3,LAMBDA(x,x))", "REDUCE": "=REDUCE(0,B1:B3,LAMBDA(a,x,x))",
    "SCAN": "=SCAN(0,B1:B3,LAMBDA(a,x,x))", "BYROW": "=BYROW(B1:B3,LAMBDA(x,1))", "BYCOL": "=BYCOL(B1:B3,LAMBDA(x,1))",
    "MAKEARRAY": "=MAKEARRAY(1,1,LAMBDA(a,x,x))", "ISOMITTED": "=LAMBDA(x,ISOMITTED(x))(1)",
}


def local_name(cell, name: str) -> str | None:
    tries = [SPECIAL[name]] if name in SPECIAL else [f"={name}({','.join(['B1'] * count)})" for count in range(12)]
    for formula in tries:
        try:
            cell.Formula2 = formula
        except pywintypes.com_error:
            continue
        written, shown = cell.Formula2, cell.Formula2Local
        ours = [found.upper() for found in re.findall(r"([^\W\d][\w.]*)\(", written)]
        theirs = re.findall(r"([^\W\d][\w.]*)\(", shown)
        if name in ours:
            return theirs[ours.index(name)]
    return None


def table(excel: Excel) -> dict:
    book = excel.app.Workbooks.Add()
    sheet = book.Worksheets(1)
    cell = sheet.Range("E40")
    # Errors that do not fit are shown as `####`.
    cell.ColumnWidth = 40
    names, missing = {}, []
    known = re.findall(r'"([A-Z][A-Z0-9.]*)"', ENGINE.read_text(encoding="utf-8").split("];")[0])
    for name in sorted({*known, *OTHERS}):
        found = local_name(cell, name)
        if found is None:
            missing.append(name)
        else:
            names[name] = found
    print(f"{len(names)} functions; Excel does not take: {', '.join(missing) or 'none'}")
    errors = {}
    for error in ERRORS:
        try:
            cell.Formula2 = f"={error}"
            errors[error] = cell.Formula2Local[1:]
        except pywintypes.com_error:
            print(f"not a constant for Excel: {error}")
    for error, formula in SHOWN.items():
        try:
            cell.Formula2 = formula
            errors[error] = cell.Text
        except pywintypes.com_error:
            print(f"not seen: {error}")
    booleans = {}
    for word in ("TRUE", "FALSE"):
        cell.Formula2 = f"={word}"
        booleans[word] = cell.Formula2Local[1:]
    sheet.Range("A60:B63").Value = (("Uno", "Dos"), (1, 2), (3, 4), (5, 6))
    listed = sheet.ListObjects.Add(1, sheet.Range("A60:B63"), None, 1)
    listed.Name, listed.ShowTotals = "Lista", True
    parts = {}
    for part in ("#All", "#Data", "#Headers", "#Totals"):
        cell.Formula2 = f"=ROWS(Lista[{part}])"
        parts[part] = re.search(r"\[(#[^\]]*)\]", cell.Formula2Local).group(1)
    inside = sheet.Range("C61")
    inside.Formula2 = "=ROWS(Lista[[#This Row],[Uno]:[Dos]])"
    print("this row:", inside.Formula2, inside.Formula2Local)
    cell.Formula2 = "=ROWS(Lista[[#Headers],[#Data],[Uno]])"
    print("parts:", cell.Formula2Local)
    book.Close(False)
    return {"functions": names, "errors": errors, "booleans": booleans, "parts": parts}


def both(area):
    if area.Count > 1 and area.HasArray is False:
        try:
            columns = zip(area.Formula2, area.Formula2Local)
            return [pair for written, shown in columns for pair in zip(written, shown)]
        except pywintypes.com_error:
            pass  # A whole range fails when it has some kinds of formula.
    # `Formula2Local` leaves the ones entered with Ctrl+Shift+Enter in English.
    return [(cell.Formula, cell.FormulaLocal) if cell.HasArray else (cell.Formula2, cell.Formula2Local) for cell in area]


def pairs(excel: Excel) -> dict[str, str]:
    found: dict[str, str] = {}
    for name in sorted(RECIPES):
        if name == "29-many-rows":
            continue
        path = corpus.path_of(name)
        if not path.exists():
            corpus.build([name])
        book = excel.open(path)
        for sheet in book.Worksheets:
            used = sheet.UsedRange
            if used.Count == 1 or used.HasFormula is False or sheet.ProtectContents:
                continue
            for area in used.SpecialCells(FORMULAS).Areas:
                for written, shown in both(area):
                    # With this, Excel says that it does not know a function that somebody else wrote.
                    if "_xlfn." not in written:
                        found.setdefault(written, shown)
        book.Close(False)
    return found


def run() -> int:
    with Excel() as excel:
        if excel.app.LanguageSettings.LanguageID(2) & 0x3FF != 10:
            print("This Excel does not have its interface in Spanish.")
            return 1
        names = table(excel)
        TABLE.write_text(json.dumps(names, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        formulas = pairs(excel)
    PAIRS.write_text(json.dumps(sorted(formulas.items()), ensure_ascii=False, indent=0) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(formulas)} formulas in both languages")
    return 0
