"""Opening and saving, without edits, must not change the file.

Two checks: saved without touching it, the file is the same byte for byte; and saved after an
edit that was taken back by hand (so that it is written again), it says the same.
"""

from __future__ import annotations

from pathlib import Path

from . import engine
from .corpus import path_of
from .excelapp import WORK_DIR
from .package import Book, compare

SPOT = {"r0": 299, "c0": 29, "r1": 299, "c1": 29}
TOUCH = [
    [{"type": "setCells", "sheet": "#0", "cells": [{"row": 299, "col": 29, "input": "5"}]}],
    [{"type": "clear", "sheet": "#0", "ranges": [SPOT], "what": "all"}],
]


def run(names: list[str], verbose: bool = False, program: Path | None = None) -> int:
    folder = WORK_DIR / "roundtrip"
    folder.mkdir(parents=True, exist_ok=True)
    files = [path_of(name) for name in names]
    jobs = []
    for file in files:
        jobs.append({"in": str(file), "out": str(folder / f"plain-{file.name}")})
        jobs.append({"in": str(file), "out": str(folder / file.name), "steps": TOUCH})
    results = engine.run(jobs, program)
    failed = 0
    for index, (name, file) in enumerate(zip(names, files)):
        plain, touched = results[2 * index : 2 * index + 2]
        problems = [r["error"] for r in (plain, touched) if "error" in r]
        if not problems:
            if Path(folder / f"plain-{file.name}").read_bytes() != file.read_bytes():
                problems.append("saved without edits, it is not the same file")
            different = compare(Book(file), Book(folder / file.name))
            if different:
                problems.append(f"{len(different)} differences: " + ", ".join(key for key, _, _ in different[: 99 if verbose else 5]))
            if touched["lost"]:
                problems.append(f"lost {touched['lost']}")
        failed += bool(problems)
        print(f"{'FAIL' if problems else 'ok  '}  {name:24} {'; '.join(problems)}", flush=True)
    print(f"{len(names) - failed} of {len(names)} the same")
    return failed
