"""The conditional formats that Sheetlight makes, changes, moves and deletes, as Excel reads them.

Sheetlight makes a rule of each kind in a new workbook, in one of macros and in those of the corpus
that have rules. Excel opens each result, which must not need a repair, and says its rules, in order,
and how each cell looks."""

from __future__ import annotations

import re
import shutil
from datetime import date

import pywintypes

from .corpus import path_of
from .edits import repair_logs
from .engine import run as sheetlight
from .excelapp import WORK_DIR, Excel
from .highlights import DAYS, MIXED, NUMBERS, letters, look

RED = {"fill": "#ffc7ce", "color": "#9c0006"}
LOOKS = [
    RED, {"fill": "#ffeb9c", "color": "#9c5700"}, {"fill": "#c6efce", "color": "#006100"}, {"fill": "#ffc7ce"}, {"color": "#9c0006"},
    {"border": {"style": "thin", "color": "#9c0006"}},
    {"bold": True, "italic": True}, {"underline": True, "strike": True}, {"fill": "#4472c4", "color": "#ffffff", "bold": True, "border": {"style": "dashed", "color": "#000000"}},
]
CELL, TEXT = "cell", "text"
AUTO = {"kind": "autoMin", "value": ""}, {"kind": "autoMax", "value": ""}


def limit(kind: str, value: str = "", above: bool = False) -> dict:
    return {"kind": kind, "value": value, "above": above}


def cell(operator: str, *values: str) -> dict:
    return {"type": CELL, "operator": operator, "values": list(values)}


def text(operator: str, value: str) -> dict:
    return {"type": TEXT, "operator": operator, "value": value}


def scale(*stops) -> dict:
    return {"type": "scale", "stops": [{"limit": limit(kind, value), "color": color} for kind, value, color in stops]}


def bar(low, high, gradient=True, border=True, hide=False) -> dict:
    return {"type": "bar", "min": low, "max": high, "color": "#638ec6", "gradient": gradient, "border": border, "hideValue": hide}


def icons(name: str, *limits, reverse=False, hide=False) -> dict:
    count = int(name[0])
    return {"type": "icons", "set": name, "limits": list(limits) or [limit("percent", str(round(i * 100 / count))) for i in range(1, count)], "reverse": reverse, "hideValue": hide}


# The kind, the values of its column, and the type and the operator that Excel gives it. `{c}` is the column.
KINDS = [
    *[("mixed", cell(name, "3", "8") if "etween" in name else cell(name, "5"), 1, i + 1) for i, name in enumerate(
        ("between", "notBetween", "equal", "notEqual", "greaterThan", "lessThan", "greaterThanOrEqual", "lessThanOrEqual"))],
    ("mixed", cell("equal", "banana"), 1, 3), ("mixed", cell("greaterThan", "=$A$4"), 1, 5), ("mixed", cell("lessThan", "=$A2"), 1, 6),
    ("mixed", cell("greaterThan", "=SUM($A$2:$A$4)/2"), 1, 5), ("mixed", cell("equal", "=\"a \"\"quoted\"\" & <text>\""), 1, 3), ("mixed", cell("notEqual", "=TRUE"), 1, 4),
    ("mixed", cell("greaterThan", "=Otra!$A$1"), 1, 5), ("mixed", cell("lessThan", "=XLOOKUP(4,$A$2:$A$9,$A$2:$A$9)"), 1, 6),
    ("mixed", text("contains", "an"), 9, 0), ("mixed", text("notContains", "an"), 9, 1), ("mixed", text("beginsWith", "a"), 9, 2), ("mixed", text("endsWith", "5"), 9, 3),
    ("mixed", text("contains", "a \"b\" & <c>"), 9, 0), ("mixed", text("contains", "=$A$6"), 9, 0), ("mixed", text("beginsWith", "=LEFT(\"banana\",2)"), 9, 2), ("mixed", text("endsWith", "=$A$6"), 9, 3),
    *[("days", {"type": "date", "period": name}, 11, i) for name, i in (
        ("today", 0), ("yesterday", 1), ("last7Days", 2), ("thisWeek", 3), ("lastWeek", 4), ("lastMonth", 5), ("tomorrow", 6), ("nextWeek", 7), ("nextMonth", 8), ("thisMonth", 9))],
    ("mixed", {"type": "repeated", "unique": False}, 8, 1), ("mixed", {"type": "repeated", "unique": True}, 8, 0),
    ("mixed", {"type": "blank", "not": False}, 10, None), ("mixed", {"type": "blank", "not": True}, 13, None),
    ("mixed", {"type": "error", "not": False}, 16, None), ("mixed", {"type": "error", "not": True}, 17, None),
    *[("numbers", {"type": "top", "bottom": bottom, "percent": percent, "rank": rank}, 5, None) for bottom, percent, rank in ((False, False, 3), (True, False, 3), (False, True, 20), (True, True, 20))],
    ("numbers", {"type": "average", "below": False, "equal": False, "deviations": 0}, 12, None), ("numbers", {"type": "average", "below": True, "equal": False, "deviations": 0}, 12, None),
    ("mixed", {"type": "formula", "formula": "=AND(ISNUMBER({c}2),MOD({c}2,2)=1)"}, 2, None), ("mixed", {"type": "formula", "formula": "={c}2={c}1"}, 2, None),
    ("mixed", {"type": "formula", "formula": "=IFERROR({c}2>Otra!$A$1,FALSE)"}, 2, None), ("mixed", {"type": "formula", "formula": "=CONCAT($A2,\"\")=\"5\""}, 2, None),
    ("mixed", {"type": "formula", "formula": "=COUNTIF(Limite,\">5\")>0"}, 2, None),
    ("numbers", scale(("min", "", "#fcfcff"), ("max", "", "#63be7b")), 3, None), ("numbers", scale(("min", "", "#f8696b"), ("percentile", "50", "#ffeb84"), ("max", "", "#63be7b")), 3, None),
    ("numbers", scale(("num", "3", "#f8696b"), ("percent", "40", "#ffeb84"), ("formula", "=$A$20", "#63be7b")), 3, None),
    ("numbers", bar(*AUTO), 4, None), ("numbers", bar(*AUTO, gradient=False, border=False), 4, None), ("numbers", bar(limit("min"), limit("max"), hide=True), 4, None),
    ("numbers", bar(limit("num", "0"), limit("percent", "80")), 4, None), ("numbers", bar(limit("percentile", "10"), limit("formula", "=$A$20")), 4, None),
    *[("numbers", icons(name), 6, i) for name, i in (("3Arrows", 1), ("3Flags", 3), ("3TrafficLights1", 4), ("3Signs", 6), ("5Arrows", 14), ("5Rating", 16))],
    ("numbers", icons("3Arrows", limit("num", "4"), limit("formula", "=$A$9", True), reverse=True), 6, 1), ("numbers", icons("3Flags", limit("percentile", "20"), limit("num", "8"), hide=True), 6, 3),
]


def said(value, column: str):
    if isinstance(value, dict):
        return {key: said(inner, column) for key, inner in value.items()}
    return value.replace("{c}", column) if isinstance(value, str) else value


def cells(col: int, r0: int = 1, r1: int = 25) -> dict:
    return {"r0": r0, "c0": col, "r1": r1, "c1": col}


def rule(kind: dict, *ranges: dict, look: dict | None = None, stop: bool = False) -> dict:
    draws = kind["type"] in ("scale", "bar", "icons")
    return {"ranges": list(ranges), "kind": kind, "stop": stop and not draws, "look": {} if draws else look or RED}


def seed(path) -> None:
    import xlsxwriter

    today = (date.today() - date(1899, 12, 30)).days
    with xlsxwriter.Workbook(str(path)) as book:
        sheet, other = book.add_worksheet("Hoja1"), book.add_worksheet("Otra")
        other.write_number(0, 0, 4)
        book.define_name("Limite", "=Hoja1!$A$2:$A$26")
        for row in range(25):
            sheet.write_number(row + 1, 0, row + 1)
        for i, (which, *_) in enumerate(KINDS):
            for row, one in enumerate({"mixed": MIXED, "numbers": NUMBERS, "days": DAYS}[which], 1):
                if isinstance(one, str):
                    if one.startswith("=") or one == "'":
                        sheet.write_formula(row, i + 1, one if one != "'" else '=""')
                    elif one:
                        sheet.write_string(row, i + 1, one)
                else:
                    sheet.write_number(row, i + 1, one + today if which == "days" else one)


def area(ranges: list[dict]) -> set[str]:
    def one(r):
        first, last = f"{letters(r['c0'] + 1)}{r['r0'] + 1}", f"{letters(r['c1'] + 1)}{r['r1'] + 1}"
        return first if first == last else f"{first}:{last}"
    return {one(r) for r in ranges}


def address(applied) -> set[str]:
    """The areas of a rule in Excel, whole columns and rows written with all their cells."""
    out = set()
    for one in (applied.Areas(i) for i in range(1, applied.Areas.Count + 1)):
        first, last = f"{letters(one.Column)}{one.Row}", f"{letters(one.Column + one.Columns.Count - 1)}{one.Row + one.Rows.Count - 1}"
        out.add(first if first == last else f"{first}:{last}")
    return out


def same_look(ours: dict, theirs: dict, beside: list[dict]) -> bool:
    """Colors worked out from others (a scale, a tint of the theme) differ in the last units. Excel
    says that a cell has the border of the one beside it."""
    def near(a, b):
        return a == b or (a and b and all(abs(int(a[i:i + 2], 16) - int(b[i:i + 2], 16)) <= 2 for i in (1, 3, 5)))
    ours = {key: value for key, value in ours.items() if key != "above"}
    if not ours.get("border") and theirs.get("border") and any(one.get("border") or one.get("above") for one in beside):
        theirs = {key: value for key, value in theirs.items() if key != "border"}
    return ours.keys() == theirs.keys() and all(near(ours[key], theirs[key]) if key in ("fill", "color") else ours[key] == theirs[key] for key in ours)


def around(name: str) -> list[str]:
    letter, row = re.fullmatch(r"([A-Z]+)(\d+)", name).groups()
    col = sum((ord(c) - 64) * 26 ** i for i, c in enumerate(reversed(letter)))
    return [f"{letters(c)}{r}" for c, r in ((col - 1, int(row)), (col + 1, int(row)), (col, int(row) - 1), (col, int(row) + 1)) if c > 0]


TYPES = {"cell": {1}, "text": {9, 2}, "date": {11}, "repeated": {8}, "blank": {10, 13}, "error": {16, 17}, "top": {5}, "average": {12}, "formula": {2}, "scale": {3}, "bar": {4}, "icons": {6}}


def compare(excel, path, sheets: list[dict], expected=None) -> list[str]:
    """What is not the same in Excel and in Sheetlight."""
    logs = repair_logs()
    try:
        book = excel.open(path)
    except pywintypes.com_error as error:
        return [f"Excel does not open it: {error}"]
    out = []
    try:
        if re.search(r"\[(repaired|reparado)\]", str(book.Windows(1).Caption), re.I) or repair_logs() - logs:
            return ["Excel repaired it"]
        for told in sheets:
            sheet = book.Worksheets(told["name"])
            found = sheet.Cells.FormatConditions
            theirs = sorted((found.Item(i) for i in range(1, found.Count + 1)), key=lambda one: one.Priority)
            if len(theirs) != len(told["rules"]):
                out.append(f"{told['name']}: {len(theirs)} rules in Excel and {len(told['rules'])} in Sheetlight")
                continue
            for i, (one, ours) in enumerate(zip(theirs, told["rules"])):
                # The ones that the panel only lists and deletes have more in the file than it says.
                kind = ours["kind"] if ours["editable"] else {"type": "other"}
                where = f"{told['name']} rule {i + 1} ({ours['kind']['type']})"
                if one.Type not in TYPES.get(kind["type"], {one.Type}):
                    out.append(f"{where}: type {one.Type}")
                if address(one.AppliesTo) != area(ours["ranges"]):
                    out.append(f"{where}: applies to {address(one.AppliesTo)} and {area(ours['ranges'])}")
                if one.Type not in (3, 4, 6) and bool(one.StopIfTrue) != ours["stop"]:
                    out.append(f"{where}: stop {one.StopIfTrue}")
                if kind["type"] == "top" and (one.Rank, bool(one.Percent), one.TopBottom == 0) != (kind["rank"], kind["percent"], kind["bottom"]):
                    out.append(f"{where}: {one.Rank} {one.Percent} {one.TopBottom}")
                if kind["type"] == "average" and one.AboveBelow != int(kind["below"]) + 2 * kind["equal"] and not kind["deviations"]:
                    out.append(f"{where}: {one.AboveBelow}")
                if kind["type"] == "icons":
                    limits = [one.IconCriteria(n) for n in range(2, one.IconCriteria.Count + 1)]
                    names = {"num": 0, "percent": 3, "formula": 4, "percentile": 5}
                    if [c.Type for c in limits] != [names[l["kind"]] for l in kind["limits"]] or [c.Operator == 5 for c in limits] != [l["above"] for l in kind["limits"]]:
                        out.append(f"{where}: {[(c.Type, c.Operator) for c in limits]}")
                    if (bool(one.ReverseOrder), bool(one.ShowIconOnly)) != (kind["reverse"], kind["hideValue"]):
                        out.append(f"{where}: order {one.ReverseOrder}, only the icon {one.ShowIconOnly}")
                if kind["type"] == "bar":
                    color = int(one.BarColor.Color)
                    seen = (f"#{color & 255:02x}{color >> 8 & 255:02x}{color >> 16 & 255:02x}", one.BarFillType == 1, one.BarBorder.Type == 1, not one.ShowValue)
                    if seen != (kind["color"], kind["gradient"], kind["border"], kind["hideValue"]):
                        out.append(f"{where}: {seen}")
                    names = {"min": 1, "max": 2, "autoMin": 6, "autoMax": 7, "num": 0, "percent": 3, "formula": 4, "percentile": 5}
                    if (one.MinPoint.Type, one.MaxPoint.Type) != (names[kind["min"]["kind"]], names[kind["max"]["kind"]]):
                        out.append(f"{where}: limits {one.MinPoint.Type} {one.MaxPoint.Type}")
                if expected and told["name"] == "Hoja1":
                    _, _, type_, operator = expected[i]
                    seen = one.Operator if type_ == 1 else one.TextOperator if type_ == 9 else one.DateOperator if type_ == 11 else one.DupeUnique if type_ == 8 else one.IconSet.ID if type_ == 6 else None
                    if (one.Type, seen) != (type_, operator if operator is not None else None):
                        out.append(f"{where}: type and operator {(one.Type, seen)}, and not {(type_, operator)}")
            for name, shown in told["looks"].items():
                seen = look(sheet.Range(name))
                if not same_look(shown, seen, [told["looks"].get(other, {}) for other in around(name)]):
                    out.append(f"{told['name']}!{name}: {shown}, and in Excel {seen}")
    finally:
        book.Close(False)
    return out


def run(part: int = 1, parts: int = 1) -> int:
    folder = WORK_DIR / "made" / str(part)
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    first = folder / "seed.xlsx"
    seed(first)
    add = lambda one, sheet="Hoja1": {"type": "addFormatRule", "sheet": sheet, "rule": one}
    # The last one that is made goes first.
    every = [add(rule(said(kind, letters(i + 2)), cells(i + 1), look=LOOKS[i % len(LOOKS)], stop=i % 5 == 0)) for i, (_, kind, *_) in enumerate(KINDS)]
    step = lambda name, **more: {"type": name, "sheet": "Hoja1", **more}
    several = rule({"type": "formula", "formula": "=C5>4"}, cells(2, 4, 9), cells(3, 6, 12))
    whole = rule(cell("greaterThan", "5"), {"r0": 0, "c0": 4, "r1": 1048575, "c1": 5}, {"r0": 9, "c0": 0, "r1": 10, "c1": 16383}, look=LOOKS[8])
    jobs = [
        {"name": "every kind", "in": first, "steps": [every], "expected": list(reversed(KINDS))},
        {"name": "several areas, whole columns and rows", "in": first, "steps": [[add(several), add(whole)]]},
        {"name": "after other changes", "in": first, "steps": [
            every, [step("insertRows", index=3, count=2), step("deleteCols", index=4, count=1)], [step("deleteFormatRules", indices=[0, 7]), step("moveFormatRule", index=0, to=9)],
            [add(several)], [step("duplicateSheet")], [step("insertCols", index=0, count=1)], [step("deleteRows", index=10, count=3)]]},
        {"name": "undone", "in": first, "steps": [every, [add(several)], "undo", "undo", "redo"], "expected": list(reversed(KINDS))},
        {"name": "macros", "in": path_of("23-macros"), "steps": [[{**add(rule(kind, cells(i + 1))), "sheet": "#0"} for i, (_, kind, *_) in enumerate(KINDS) if "Limite" not in str(kind) and "Otra" not in str(kind) and "{c}" not in str(kind)]]},
    ]
    for name in ("04-conditional-formats", "26-report", "31-table-totals", "33-growing-table", "35-bars-icons", "36-rules"):
        sheet = "Condicional" if name.startswith("04") else "#0"
        steps = [[add(rule(cell("greaterThan", "2"), cells(0, 0, 30), look=LOOKS[6]), sheet)]]
        if name[:2] in ("04", "35", "36"):
            changed = rule(cell("between", "2", "8"), cells(0, 0, 30), look=LOOKS[0])
            steps += [[{"type": "deleteFormatRules", "sheet": sheet, "indices": [1]}], [{"type": "moveFormatRule", "sheet": sheet, "index": 0, "to": 1}],
                      [{"type": "changeFormatRule", "sheet": sheet, "index": 1, "rule": changed}]]
        jobs.append({"name": name, "in": path_of(name), "steps": steps})
    # It counts from 1904: 2025-04-01 is there 44286.
    dates = [cell("greaterThan", "2025-04-01"), cell("between", "2025-03-01", "2025-03-31"), icons("3Arrows", limit("num", "2025-03-20"), limit("num", "2025-04-01")), text("contains", "a" * 255), cell("notEqual", "b" * 255)]
    jobs.append({"name": "24-1904-dates", "in": path_of("24-1904-dates"), "steps": [[add(rule(kind, cells(0, 0, 30), look=LOOKS[i]), "#0")] for i, kind in enumerate(dates)]})
    jobs = jobs[part - 1::parts]
    for i, job in enumerate(jobs):
        job["out"], job["rules"] = str(folder / f"{i}{job['in'].suffix}"), str(folder / f"{i}.json")
    import json
    results = sheetlight([{"in": str(job["in"]), "steps": job["steps"], "out": job["out"], "rules": job["rules"]} for job in jobs])
    failures = 0
    with Excel() as excel:
        for job, result in zip(jobs, results):
            if "error" in result:
                wrong = [result["error"]]
            else:
                told = json.loads((folder / job["rules"]).read_text(encoding="utf-8"))
                wrong = compare(excel, folder / job["out"], told, job.get("expected"))
            failures += bool(wrong)
            print(f"{'FAIL' if wrong else 'ok  '} {job['name']}", *wrong[:40], sep="\n     ", flush=True)
    return 1 if failures else 0
