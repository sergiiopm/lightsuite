"""Processor time of the spike, not wall time. `python speed.py file.pptx...`

Runs alternate between files, and the median is shown. Measure on an idle PC.
"""

import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

import win32process

from qa import SPIKE


def cpu(*args) -> float:
    p = subprocess.Popen([str(SPIKE), *map(str, args)], stdout=subprocess.DEVNULL)
    p.wait()
    t = win32process.GetProcessTimes(int(p._handle))
    return (t["KernelTime"] + t["UserTime"]) / 10_000


def main():
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)
        jobs = {
            "list": lambda f: ("list", f),
            "open and save": lambda f: ("edit", f, out / "a.pptx"),
            "duplicate a slide": lambda f: ("edit", f, out / "b.pptx", "dup:1"),
            "draw every slide": lambda f: ("render", f, out / "html"),
        }
        times = {(f, j): [] for f in sys.argv[1:] for j in jobs}
        for _ in range(9):
            for f, j in times:
                times[f, j].append(cpu(*jobs[j](f)))
    for (f, j), t in times.items():
        print(f"{Path(f).name}: {j}: {statistics.median(t):.0f} ms of processor")


if __name__ == "__main__":
    main()
