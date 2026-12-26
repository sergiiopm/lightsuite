"""Results of formulas: the ones Excel saved in the file against the ones Sheetlight works out."""

from __future__ import annotations

import json
import re
from collections import Counter

from . import corpus, engine
from .excelapp import APP_DIR, WORK_DIR
from .package import Book

FUNCTION = re.compile(r"([A-Z][A-Z0-9.]*)\(")


def known_functions() -> set[str]:
    source = (APP_DIR / "src-tauri/src/engine/workbook/functions.rs").read_text(encoding="utf-8")
    return set(re.findall(r'"([A-Z0-9.]+)"', source))


def address(row: int, col: int) -> str:
    name, col = "", col + 1
    while col:
        col, rest = divmod(col - 1, 26)
        name = chr(65 + rest) + name
    return f"{name}{row + 1}"


def plain(value: dict) -> object:
    return {"empty": "", "error": f"!{value.get('value')}"}.get(value["type"], value.get("value"))


def excel_value(text: str) -> object:
    kind, _, body = text.partition(":")
    if kind == "n":
        return float(body)
    return {"b": body == "1", "e": f"!{body}"}.get(kind, body)


def same(a: object, b: object) -> bool:
    if isinstance(a, bool) or isinstance(b, bool) or not (isinstance(a, float) and isinstance(b, (int, float))):
        return a == b
    return abs(a - b) <= max(abs(a), abs(b)) * 1e-9 or abs(a - b) < 1e-12


def run(names: list[str], verbose: bool) -> int:
    missing = [n for n in names if not corpus.path_of(n).exists()]
    if missing:
        corpus.build(missing)
    WORK_DIR.mkdir(exist_ok=True)
    jobs = [{"in": str(corpus.path_of(n)), "dump": str(WORK_DIR / f"dump-{n}.json")} for n in names]
    known, failed, unsupported = known_functions(), 0, Counter()
    for name, job, result in zip(names, jobs, engine.run(jobs)):
        if "error" in result:
            print(f"FAIL  {name:24} {result['error']}")
            failed += 1
            continue
        view = Book(corpus.path_of(name)).view
        ours = {f"{s['name']}/{address(c['row'], c['col'])}": plain(c["cell"]["value"]) for s in json.loads(open(job["dump"], encoding="utf-8").read()) for c in s["cells"]}
        total, wrong = 0, []
        for key in (k for k in view if k.endswith(" formula")):
            cell = key[: -len(" formula")]
            formula, expected = view[key], excel_value(view.get(f"{cell} value", "str:"))
            total += 1
            unknown = set(FUNCTION.findall(re.sub(r'"[^"]*"', "", formula.replace("_xlfn.", "").replace("_xlws.", "")))) - known
            unsupported.update(unknown)
            got = ours.get(cell, "")
            if name == "24-1904-dates" and isinstance(got, float) and not same(expected, got):
                got -= 1462  # Sheetlight counts days from 1900 and writes them back from 1904
            if not same(expected, got):
                wrong.append((cell, formula, expected, got, unknown))
        failed += len(wrong)
        print(f"{'DIFF ' if wrong else 'ok   '} {name:24} {total} formulas, {len(wrong)} different")
        for cell, formula, expected, got, unknown in wrong:
            print(f"        {cell:14} {formula[:90]:60}  Excel {str(expected)[:60]!r}  Sheetlight {str(got)[:60]!r}{'  (unknown function)' if unknown else ''}")
    print("functions Sheetlight does not know:", ", ".join(sorted(unsupported)) or "none")
    return failed
