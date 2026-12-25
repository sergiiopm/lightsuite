"""Runs the `docx2json` and `json2docx` CLIs of crates/docx.

    docx2json <in.docx> <out.json>
    json2docx <original.docx> <in.json> <out.docx>

`json2docx` needs the original because saving patches it. Set DOCX_CLI_DIR to
use other builds, for example the stub in tests/.
"""

from __future__ import annotations

import os
import re
import subprocess
import zipfile
from pathlib import Path

from .paths import DOCX_CRATE, TOOL_DIR

SUFFIX = ".exe" if os.name == "nt" else ""


class EngineError(RuntimeError):
    pass


def build(extra: bool = False) -> Path:
    """Folder with both CLIs, built in release mode when needed; `extra` adds our own, qa-save."""
    override = os.environ.get("DOCX_CLI_DIR")
    if override:
        return Path(override)
    if not (DOCX_CRATE / "Cargo.toml").exists():
        raise EngineError("crates/docx does not exist yet")
    # Its own target folder: the engine's author may be compiling at the same time.
    target = Path(__file__).resolve().parents[1] / ".work" / "cargo"
    for crate in [DOCX_CRATE, TOOL_DIR / "engine"][:1 + extra]:
        done = subprocess.run(
            ["cargo", "build", "--release", "--bins", "--target-dir", str(target)],
            cwd=crate, capture_output=True, text=True, encoding="utf-8", timeout=600,
        )
        if done.returncode:
            raise EngineError(f"{crate.name} does not build:\n" + done.stderr[-1500:])
    return target / "release"


def command(folder: Path, name: str) -> list[str]:
    script = folder / f"{name}.py"
    if script.exists():
        import sys
        return [sys.executable, str(script)]
    return [str(folder / f"{name}{SUFFIX}")]


def call(folder: Path, name: str, *args) -> str:
    try:
        done = subprocess.run([*command(folder, name), *map(str, args)], capture_output=True, timeout=60)
    except subprocess.TimeoutExpired:
        raise EngineError(f"{name} did not finish in 60 s") from None
    if done.returncode:
        message = done.stderr.decode("utf-8", "replace").strip()
        raise EngineError(f"{name} failed ({done.returncode}): {message[-400:]}")
    return done.stdout.decode("utf-8", "replace")


MARK = "\ue000"  # private use character, in no document of the corpus


def touch(model: dict) -> int:
    """Type one character at the end of the text of every paragraph.

    The engine copies untouched blocks from the original, so an unedited round
    trip says little about its writer. This makes it rebuild everything.
    """
    touched = 0

    def last_text(node: dict) -> dict | None:
        for child in reversed(node.get("content") or []):
            if child.get("type") == "text":
                return child
            if child.get("type") == "field":
                found = last_text(child)
                if found:
                    return found
        return None

    def visit(value) -> None:
        nonlocal touched
        if isinstance(value, list):
            for item in value:
                visit(item)
        elif isinstance(value, dict):
            if value.get("type") == "paragraph":
                text = last_text(value)
                if text:
                    text["text"] += MARK
                    touched += 1
            for item in value.values():
                if isinstance(item, (dict, list)):
                    visit(item)

    visit(model["body"])
    visit(model["parts"])
    return touched


def untouch(path: Path) -> int:
    """Take the marks out of a saved file, so it should equal the original."""
    with zipfile.ZipFile(path) as package:
        parts = [(name, package.read(name)) for name in package.namelist()]
    raw, found = MARK.encode(), 0
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as package:
        for name, data in parts:
            if name.endswith(".xml"):
                found += data.count(raw)
                # With the mark at the end the engine had no trailing space to protect.
                data = re.sub(rb"<w:(t|delText)>([^<]*\s)" + raw, rb'<w:\1 xml:space="preserve">\2', data)
                if raw in data:  # a mark next to a picture had a run of its own
                    data = re.sub(rb"<w:r(?: [^>]*)?>(?:<w:rPr>(?:(?!</w:rPr>).)*</w:rPr>)?<w:t(?: [^>]*)?>" + raw + rb"</w:t></w:r>", b"", data, flags=re.S)
                data = data.replace(raw, b"")
            package.writestr(name, data)
    return found
