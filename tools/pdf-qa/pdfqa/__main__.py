"""Runs everything and writes a table: python -m pdfqa [--quick]

Each part is a process of its own, one after another, and the whole report stays in out/report.txt.
"""
import subprocess
import sys
import time

from .paths import OUT, TOOL

STEPS = [
    ("Files downloaded", ["fetch"]), ("Files made here", ["make"]), ("The judge can fail", ["selftest"]),
    ("Operations", ["judge", "--jobs", "6"]), ("Operations on files over 20 MB", ["judge", "nasa-scan", "govinfo-fr", "intel-sdm", "pdf32000", "--jobs", "2"]),
    ("Damaged at random", ["fuzz", "3000"]), ("Conformance", ["conform"]), ("Pictures of three engines", ["fidelity"]), ("Reducing", ["reduce"]),
    ("Sizes", ["sizes"]), ("Licenses up to date", ["notices", "--check"]), ("Speed", ["bench", "3"]),
]
SLOW = ("Operations on files over 20 MB", "Speed", "Reducing")


def main():
    quick, failed = "--quick" in sys.argv, []
    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / "report.txt", "w", encoding="utf-8") as report:
        for title, step in STEPS:
            if quick and title in SLOW:
                continue
            start = time.time()
            done = subprocess.run([sys.executable, "-W", "ignore", "-X", "utf8", "-m", f"pdfqa.{step[0]}", *step[1:]], cwd=TOOL, capture_output=True, text=True, encoding="utf-8")
            line = f"{'fine' if done.returncode == 0 else 'FAILED'}\t{title}\t{time.time() - start:.0f} s"
            failed += [title] if done.returncode else []
            print(line, flush=True)
            report.write(f"## {line}\n\n{done.stdout}\n{done.stderr[-2000:] if done.returncode else ''}\n")
            report.flush()
    print(f"\n{'Everything fine' if not failed else 'Failed: ' + ', '.join(failed)}. The tables are in {OUT / 'report.txt'}")
    return bool(failed)


if __name__ == "__main__":
    sys.exit(main())
