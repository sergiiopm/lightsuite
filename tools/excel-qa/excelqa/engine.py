"""Runs Sheetlight's engine without a window, through `examples/qa.rs`."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from .excelapp import APP_DIR, WORK_DIR


def binary(release: bool = False) -> Path:
    """Builds the driver when needed. `SHEETLIGHT_QA` points to another build."""
    if given := os.environ.get("SHEETLIGHT_QA"):
        return Path(given)
    tauri = APP_DIR / "src-tauri"
    command = ["cargo", "build", "-q", "-j", "6", "--example", "qa", *(["--release"] if release else [])]
    (APP_DIR / "dist").mkdir(exist_ok=True)
    subprocess.run(command, cwd=tauri, check=True)
    target = Path(os.environ.get("CARGO_TARGET_DIR") or tauri / "target")
    return target / ("release" if release else "debug") / "examples" / "qa.exe"


def run(jobs: list[dict], program: Path | None = None, timeout: int = 300) -> list[dict]:
    WORK_DIR.mkdir(exist_ok=True)
    source = WORK_DIR / f"jobs-{os.getpid()}.json"
    results = WORK_DIR / f"results-{os.getpid()}.json"
    source.write_text(json.dumps(jobs), encoding="utf-8")
    done = subprocess.run([str(program or binary()), str(source), str(results)], capture_output=True, timeout=timeout)
    if done.returncode:
        raise RuntimeError(done.stderr.decode("utf-8", "replace")[-2000:])
    out = json.loads(results.read_text(encoding="utf-8"))
    source.unlink()
    results.unlink()
    return out
