"""`qa layout`: Doclight's page breaks against Word's."""

from __future__ import annotations

import json
from bisect import bisect_right
from pathlib import Path
from statistics import median

from .paths import REFERENCE_DIR
from .reference import load


def line_of(reference: dict, paragraph: int, offset: int) -> int | None:
    """Global index of a line of text in Word's layout, to measure distances."""
    total = 0
    for row in reference["paragraphs"]:
        lines = row.get("lines")
        if lines is None:
            return None
        if row["i"] == paragraph:
            return total + max(0, bisect_right(lines, offset) - 1)
        total += len(lines)
    return None


def compare(reference: dict, layout: dict) -> dict:
    theirs = {b["page"]: (b["paragraph"], b["offset"]) for b in reference["breaks"]}
    ours = {b["page"]: (b["paragraph"], b["offset"]) for b in layout["breaks"]}
    exact, paragraph_only, off_lines, first_wrong = 0, 0, [], None
    for page, position in theirs.items():
        mine = ours.get(page)
        if mine == position:
            exact += 1
            continue
        first_wrong = first_wrong or page
        if mine is None:
            continue
        paragraph_only += mine[0] == position[0]
        lines = [line_of(reference, *position), line_of(reference, *mine)]
        if None not in lines:
            off_lines.append(lines[1] - lines[0])
    result = {
        "pages": (reference["pages"], layout["pages"]), "breaks": len(theirs), "exact": exact,
        "same_paragraph": exact + paragraph_only, "first_wrong_page": first_wrong,
        "worst_lines": max(off_lines, key=abs) if off_lines else 0,
        "stale": layout.get("sha256") not in (None, reference["sha256"]),
    }
    rows = {r["i"]: r for r in layout.get("paragraphs", [])}
    both = [(r, rows[r["i"]]) for r in reference["paragraphs"] if r["i"] in rows]
    if both:
        result["same_page"] = sum(a["page"] == b["page"] for a, b in both) / len(both)
        shifts = [abs(a["y"] - b["y"]) for a, b in both if a["page"] == b["page"] and "y" in a and "y" in b]
        if shifts:
            result["median_shift"], result["worst_shift"] = median(shifts), max(shifts)
        broken = [(a, b) for a, b in both if "lines" in a and "lines" in b]
        if broken:
            result["same_lines"] = sum(a["lines"] == b["lines"] for a, b in broken) / len(broken)
    result["agrees"] = result["pages"][0] == result["pages"][1] and exact == len(theirs)
    return result


def run(folder: str, names: list[str]) -> int:
    files = sorted(Path(folder).glob("*.json")) if Path(folder).is_dir() else [Path(folder)]
    files = [f for f in files if not names or any(f.stem.startswith(n) for n in names)]
    if not files or not files[0].exists():
        print(f"no layout JSON in {folder}")
        return 2
    print(f"{'file':28} {'pages':>9} {'breaks':>9} {'worst':>7} {'paragraphs':>10} {'line breaks':>11} {'shift pt':>13}")
    agreed = total = exact = 0
    for path in files:
        reference = load(path.stem)
        if not reference:
            print(f"{path.stem:28} no reference in {REFERENCE_DIR}")
            continue
        total += 1
        r = compare(reference, json.loads(path.read_text(encoding="utf-8")))
        agreed += r["agrees"]
        exact += r["exact"]
        percent = lambda key: f"{r[key]:.0%}" if key in r else "-"
        shift = f"{r['median_shift']:.1f} / {r['worst_shift']:.1f}" if "median_shift" in r else "-"
        notes = "" if r["agrees"] else f"  first at page {r['first_wrong_page'] or min(r['pages']) + 1}"
        notes += "  STALE: made from another version of the file" if r["stale"] else ""
        print(f"{path.stem:28} {r['pages'][1]:>4}/{r['pages'][0]:<4} {r['exact']:>4}/{r['breaks']:<4} {r['worst_lines']:>+7} {percent('same_page'):>10} {percent('same_lines'):>11} {shift:>13}{notes}")
    breaks = sum(len(load(f.stem)["breaks"]) for f in files if load(f.stem))
    print(f"\n{agreed} of {total} documents paginate like Word, {exact} of {breaks} page breaks exact")
    return 0 if agreed == total else 1
