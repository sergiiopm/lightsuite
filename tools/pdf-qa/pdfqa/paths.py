"""Where things live. Nothing downloaded or made here goes into the repo."""
import json
import os
import tempfile
from pathlib import Path

TOOL = Path(__file__).resolve().parent.parent
REPO = TOOL.parent.parent
WORK = Path(os.environ.get("PDFQA_WORK") or Path(tempfile.gettempdir()) / "lightsuite-pdf")
FILES = WORK / "files"
MADE = WORK / "made"
OUT = WORK / "out"
ENGINES = WORK / "engines"
NODE = ENGINES / "node"
SPIKE = REPO / "crates" / "pdf" / "target" / "release" / "pdf-spike.exe"
VERAPDF = ENGINES / "verapdf" / "app" / "bin" / "cli-1.30.4.jar"


def manifest():
    return json.loads((TOOL / "files.json").read_text(encoding="utf-8"))


def corpus():
    """Every test file that is on disk: the downloaded ones and the made ones."""
    entries = [dict(e, path=FILES / e["name"]) for e in manifest()]
    made = MADE / "made.json"
    if made.exists():
        entries += [dict(e, path=MADE / e["name"]) for e in json.loads(made.read_text(encoding="utf-8"))]
    return [e for e in entries if e["path"].exists()]


def headless():
    """The newest headless Chromium that Playwright left on this PC, or the one in PDFQA_CHROMIUM."""
    given = os.environ.get("PDFQA_CHROMIUM")
    found = sorted(Path(os.environ["LOCALAPPDATA"], "ms-playwright").glob("chromium_headless_shell-*/*/chrome-headless-shell.exe"))
    return given or str(found[-1])
