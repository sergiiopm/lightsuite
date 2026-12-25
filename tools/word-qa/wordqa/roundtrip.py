"""`qa roundtrip`: original against docx -> json -> docx, seen by Word and by XML."""

from __future__ import annotations

import json
import os
import shutil
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

from . import engine, structure
from .corpus import corpus_files, sha256
from .paths import WORK_DIR
from .worker import WordError, WordWorker

OUT = WORK_DIR / "roundtrip"
SNAPSHOT_VERSION = 2  # raise it when `snapshot` changes, to drop cached originals


def compare_snapshots(a: dict, b: dict, where: str = "", out: list[str] | None = None) -> list[str]:
    """Differences between two snapshots as readable lines."""
    out = [] if out is None else out
    if type(a) is not type(b):
        out.append(f"{where}: {a!r:.80} -> {b!r:.80}")
    elif isinstance(a, dict):
        for key in a.keys() | b.keys():
            compare_snapshots(a.get(key), b.get(key), f"{where}.{key}".lstrip("."), out)
    elif isinstance(a, list):
        if len(a) != len(b):
            out.append(f"{where}: {len(a)} -> {len(b)} items")
        for i, (left, right) in enumerate(zip(a, b)):
            compare_snapshots(left, right, f"{where}[{i}]", out)
    elif isinstance(a, float) and isinstance(b, float):
        if abs(a - b) > 0.06:
            out.append(f"{where}: {a} -> {b}")
    elif a != b:
        out.append(f"{where}: {str(a)[:80]!r} -> {str(b)[:80]!r}")
    return out


def output(edited: bool) -> Path:
    return OUT / "edited" if edited else OUT / "plain"


def convert(folder: Path, original: Path, home: Path, edited: bool = False) -> dict:
    """The part without Word: run the CLIs, then diff and lint the result."""
    if home.exists():
        shutil.rmtree(home)
    home.mkdir(parents=True)
    saved = home / original.name
    result = {"saved": str(saved), "error": None, "xml": [], "lint": [], "changes": 0}
    try:
        engine.call(folder, "docx2json", original, home / "model.json")
        model = json.loads((home / "model.json").read_text(encoding="utf-8"))
        if edited:
            touched = engine.touch(model)
            (home / "model.json").write_text(json.dumps(model, ensure_ascii=False), encoding="utf-8")
        engine.call(folder, "json2docx", original, home / "model.json", saved)
        if not saved.exists():
            raise engine.EngineError("json2docx wrote no file")
        if edited:
            written = engine.untouch(saved)
            if written < touched:  # more is fine: text boxes are stored twice
                result["lint"].append(f"typed {touched} characters, {written} were saved")
        # An edited paragraph may lose its ids: Word gives it new ones.
        changes = structure.diff(original, saved, structure.PARAGRAPH_IDS if edited else frozenset())
        result["changes"] = len(changes)
        result["xml"] = structure.summarise(changes)
        result["lint"] += structure.lint(saved)
        (home / "xml-diff.txt").write_text(
            "\n".join(f"{c.part} {c.kind} {c.where or '/'} {c.what} {c.detail}" for c in changes), encoding="utf-8")
    except (engine.EngineError, OSError, ValueError) as error:
        result["error"] = f"{error}"
    except Exception as error:  # a damaged package can fail in many ways
        result["error"] = f"cannot read the saved file: {type(error).__name__}: {error}"
    return result


def original_snapshot(word: WordWorker, path: Path) -> tuple[dict, Path, Path]:
    """Word's view of an original, cached by content."""
    folder = WORK_DIR / "originals"
    folder.mkdir(parents=True, exist_ok=True)
    key = f"{path.stem}-{sha256(path)[:12]}-v{SNAPSHOT_VERSION}"
    data, pdf, xml = (folder / f"{key}.{kind}" for kind in ("json", "pdf", "xml"))
    if not (data.exists() and pdf.exists() and xml.exists()):
        view = word.call("snapshot", timeout=600, path=str(path), pdf=str(pdf), xml=str(xml))
        data.write_text(json.dumps(view, ensure_ascii=False), encoding="utf-8")
    return json.loads(data.read_text(encoding="utf-8")), pdf, xml


def look_closer(before_pdf: Path, pdf: Path, pages: Path, before_xml: Path, xml: Path) -> dict:
    """What is left once Word has finished with a file. Runs in another process."""
    from .render import compare_pdfs
    return {
        "image": compare_pdfs(before_pdf, pdf, pages),
        "word": [f"as Word reads it, {line}" for line in structure.summarise(structure.diff_flat(before_xml, xml, fields=True), 40)],
    }


def run(names: list[str], with_word: bool = True, verbose: bool = False, edited: bool = False) -> int:
    from .wordapp import sweep
    sweep()
    started = time.monotonic()
    files = corpus_files(names)
    try:
        folder = engine.build()
    except engine.EngineError as error:
        print(f"cannot run: {error}")
        return 2
    reports, out = {}, output(edited)
    with ThreadPoolExecutor(int(os.environ.get("QA_JOBS", 6))) as threads, ProcessPoolExecutor(int(os.environ.get("QA_JOBS", 4))) as processes:
        jobs = {f: threads.submit(convert, folder, f, out / f.stem, edited) for f in files}
        images = {}
        with WordWorker() as word:
            for path, job in jobs.items():
                report = reports[path.stem] = job.result() | {"word": [], "image": []}
                if report["error"] or not with_word:
                    continue
                try:
                    before, before_pdf, before_xml = original_snapshot(word, path)
                except WordError as error:
                    report["word"] = [f"harness: the ORIGINAL could not be measured: {str(error).splitlines()[0]}"]
                    continue
                pdf, xml = out / path.stem / "saved.pdf", out / path.stem / "saved.xml"
                try:
                    after = word.call("snapshot", timeout=600, path=report["saved"], pdf=str(pdf), xml=str(xml))
                except WordError as error:
                    report["word"] = [f"WORD CANNOT OPEN IT: {str(error).splitlines()[0]}"]
                    continue
                report["word"] = compare_snapshots(before, after)
                images[path.stem] = processes.submit(look_closer, before_pdf, pdf, out / path.stem / "pages", before_xml, xml)
        for stem, job in images.items():
            found = job.result()
            reports[stem]["image"] = found["image"]
            reports[stem]["word"] += found["word"]
    return summarise(reports, out, with_word, verbose, time.monotonic() - started)


def summarise(reports: dict, out: Path, with_word: bool, verbose: bool, seconds: float) -> int:
    out.mkdir(parents=True, exist_ok=True)
    (out / "report.json").write_text(json.dumps(reports, ensure_ascii=False, indent=1), encoding="utf-8")
    good = 0
    print(f"{'file':28} {'convert':8} {'lint':5} {'xml':6} {'word':6} image")
    for stem, r in reports.items():
        if r["error"]:
            print(f"{stem:28} FAIL     {r['error'].splitlines()[0][:110]}")
            continue
        refused = any(line.startswith("WORD CANNOT") for line in r["word"])
        clean = not (r["changes"] or r["lint"] or r["word"] or r["image"])
        good += clean
        shown = lambda items: str(len(items)) if items else "ok"
        word = shown(r["word"]) if with_word else "-"
        if refused:
            word = "REFUSE"
        print(f"{stem:28} {'ok':8} {shown(r['lint']):5} {str(r['changes'] or 'ok'):6} {word:6} {(shown(r['image']) if with_word and not refused else '-')}")
        limit = 100 if verbose else 3
        for kind in ("lint", "xml", "word", "image"):
            for line in r[kind][:limit]:
                print(f"    {kind}: {line[:200]}")
            if len(r[kind]) > limit:
                print(f"    {kind}: ... {len(r[kind]) - limit} more in {out / 'report.json'}")
    print(f"\n{good} of {len(reports)} files identical in every check, {seconds:.0f} s")
    return 0 if good == len(reports) else 1
