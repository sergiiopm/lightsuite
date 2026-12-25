"""`qa editor`: corpus files edited in the real editor, saved, and compared by Word.

The guarantee under test: after one small edit, only the edited block changed.
Every file is opened in Chromium by the code the app uses, and saved after:

    none   no edit                    the parts must be the same bytes
    undo   type, then undo            the parts must be the same bytes
    type   a character in a word      without it, the file must equal the original
    cell   the same in a table        idem
    bold   Ctrl+B on a word           only that block may differ
    enter  a paragraph cut in two     only that block may differ
    unbold Ctrl+B twice               the file must equal the original
    rejoin Enter, then Backspace      idem
    all    a character per paragraph  without them, no more loss than the engine alone
"""

from __future__ import annotations

import json
import queue
import shutil
import subprocess
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

from . import engine, structure
from .corpus import corpus_files
from .paths import TOOL_DIR, WORK_DIR
from .roundtrip import compare_snapshots, original_snapshot
from .worker import WordError, WordWorker

OUT = WORK_DIR / "editor"
EDITS = ("none", "undo", "type", "cell", "bold", "enter", "unbold", "rejoin", "all")
SAME_BYTES = ("none", "undo")
TYPED = ("type", "cell", "all")  # the character typed is taken out of the saved file
REMOVABLE = TYPED + ("unbold", "rejoin")  # nothing of the edit is left
BLOCKS = {"type": (1, 1), "cell": (1, 1), "unbold": (1, 1), "rejoin": (1, 1), "bold": (1, 1), "enter": (1, 2)}  # changed blocks: before, after
BODY = f"{{{structure.W}}}body"
WORDS = 3  # Word instances at the same time
STAMPS = {"docProps/core.xml", "docProps/app.xml"}  # saving dates the document


def browser(mode: str, folder: Path, timeout: float) -> None:
    done = subprocess.run(["node", str(TOOL_DIR / "editor" / "run.mjs"), mode, str(folder)],
                          capture_output=True, text=True, encoding="utf-8", timeout=timeout)
    if done.returncode:
        raise engine.EngineError("the editor could not be driven:\n" + (done.stderr or done.stdout)[-1500:])


def changed_blocks(a: structure.Node, b: structure.Node) -> tuple[int, int]:
    """How many blocks of the body differ, once equal ones at both ends are left out."""
    left, right = ([c.key for node in tree.children if node.tag == BODY for c in node.children] for tree in (a, b))
    lo = 0
    while lo < min(len(left), len(right)) and left[lo] == right[lo]:
        lo += 1
    hi = 0
    while hi < min(len(left), len(right)) - lo and left[-1 - hi] == right[-1 - hi]:
        hi += 1
    return len(left) - lo - hi, len(right) - lo - hi


def spread(edit: str, blocks: tuple[int, int]) -> list[str]:
    allowed = BLOCKS.get(edit)
    if not allowed or (blocks[0] <= allowed[0] and blocks[1] <= allowed[1]):
        return []
    return [f"OUTSIDE THE EDIT: {blocks[0]} blocks became {blocks[1]}, expected at most {allowed[0]} -> {allowed[1]}"]


def save(folder: Path, original: Path, home: Path, edit: str, report: dict) -> dict:
    """json2docx and the checks that need no Word."""
    out = home / edit
    out.mkdir(exist_ok=True)
    saved = out / original.name
    result = {"saved": str(saved), "problems": [], "groups": [], "word": [], "exact": edit in REMOVABLE and (edit == "all" or not report.get("tracking"))}
    problems = result["problems"]
    problems += [f"editor error: {line[:200]}" for line in dict.fromkeys(report["errors"])]
    try:
        engine.call(folder, "json2docx", original, home / f"{edit}.json", saved)
        if edit in TYPED and result["exact"]:
            written, typed = engine.untouch(saved), report["target"].get("count", 1)
            if written < typed:
                problems.append(f"typed {typed} characters, {written} were saved")
        problems += [f"lint: {line}" for line in structure.lint(saved)]
        a, b = structure.read(original), structure.read(saved)
        if edit in SAME_BYTES:
            problems += [f"{name}: rewritten" for name in sorted(a.keys() | b.keys()) if a.get(name) != b.get(name) and name not in STAMPS]
        changes = [c for c in structure.diff(original, saved, structure.PARAGRAPH_IDS) if c.part not in STAMPS]
        if edit not in REMOVABLE + SAME_BYTES or not result["exact"] and edit not in SAME_BYTES:
            # The edit is still there. What it did to its own block is expected, the rest is not.
            changes = [c for c in changes if c.part != "word/document.xml"]
        result["groups"] = [list(c.group) for c in changes]
        problems += structure.summarise(changes, 40)
        name = "word/document.xml"
        trees = [structure.normalise(structure.parse(x[name]), structure.PARAGRAPH_IDS) for x in (a, b)]
        blocks = changed_blocks(*trees)
        problems += spread(edit, blocks)
        if edit in ("bold", "enter") and blocks == (0, 0):
            problems.append("the edit was not saved")
    except (engine.EngineError, OSError, ValueError, KeyError) as error:
        result["saved"] = None
        problems.append(f"NOT SAVED: {error}")
    return result


def flat_body(path: Path, ignore: frozenset) -> structure.Node:
    root = structure.etree.fromstring(path.read_bytes().split(b"?>", 1)[-1], structure.PARSER)
    part = next(p for p in root.iter(f"{structure.PKG}part") if p.get(f"{structure.PKG}name") == "/word/document.xml")
    return structure.normalise(part.find(f"{structure.PKG}xmlData")[0], ignore)


def look_closer(edit: str, exact: bool, before_pdf: Path, pdf: Path, before_xml: Path, xml: Path, pages: Path) -> list[str]:
    """Compares what Word made of both files. Runs in another process."""
    from .render import compare_pdfs
    # With the edit still there, Word numbers revisions and comments anew. The XML check covers their ids.
    ignore = structure.VOLATILE if exact else structure.VOLATILE | structure.ANNOTATION_IDS
    changes = structure.diff_flat(before_xml, xml, ignore)
    if exact:
        found = [f"image: {line}" for line in compare_pdfs(before_pdf, pdf, pages)]
    else:
        found = []
        changes = [c for c in changes if c.part != "word/document.xml"]
    return found + structure.summarise(changes, 40) + spread(edit, changed_blocks(flat_body(before_xml, ignore), flat_body(xml, ignore)))


def baseline(folder: Path, original: Path, home: Path) -> set[tuple]:
    """What the engine alone loses when it rewrites every paragraph."""
    from .roundtrip import convert
    out = home / "engine"
    convert(folder, original, out, edited=True)
    saved = out / original.name
    return {c.group for c in structure.diff(original, saved, structure.PARAGRAPH_IDS)} if saved.exists() else set()


def run(names: list[str], with_word: bool = True, edits: list[str] | None = None, verbose: bool = False) -> int:
    from .wordapp import sweep
    sweep()
    started = time.monotonic()
    files, edits = corpus_files(names), [e for e in EDITS if not edits or e in edits]
    try:
        folder = engine.build()
        if OUT.exists():
            shutil.rmtree(OUT)
        with ThreadPoolExecutor(6) as threads:
            for path in files:
                (OUT / path.stem).mkdir(parents=True)
            list(threads.map(lambda f: engine.call(folder, "docx2json", f, OUT / f.stem / "opened.json"), files))
        browser("corpus", OUT, 60 + 20 * len(files))
    except (engine.EngineError, subprocess.TimeoutExpired) as error:
        print(f"cannot run: {error}")
        return 2
    results: dict[str, dict[str, dict]] = {}
    with ThreadPoolExecutor(6) as threads, ProcessPoolExecutor(3) as processes:
        engine_losses = {f.stem: threads.submit(baseline, folder, f, OUT / f.stem) for f in files}
        jobs, closer = {}, []
        for path in files:
            home = OUT / path.stem
            reports = json.loads((home / "edits.json").read_text(encoding="utf-8"))
            results[path.stem] = {}
            for edit in edits:
                report = reports[edit]
                if (home / f"{edit}.json").exists():
                    jobs[path, edit] = threads.submit(save, folder, path, home, edit, report)
                elif report["errors"]:
                    results[path.stem][edit] = {"problems": [f"editor error: {e[:200]}" for e in report["errors"]], "groups": [], "word": []}
        waiting: queue.SimpleQueue[Path] = queue.SimpleQueue()
        for path in sorted(files, key=lambda f: f.stat().st_size, reverse=True):
            waiting.put(path)

        def visit(_) -> None:
            """One Word takes files until none is left."""
            with WordWorker() as word:
                while not waiting.empty():
                    path = waiting.get()
                    for edit in edits:
                        if (path, edit) in jobs:
                            ask_word(word, path, edit, results[path.stem][edit])

        def ask_word(word: WordWorker, path: Path, edit: str, result: dict) -> None:
            if not result["saved"] or edit in SAME_BYTES and not result["problems"]:
                return
            out = Path(result["saved"]).parent
            pdf, xml = out / "saved.pdf", out / "saved.xml"
            exact = result["exact"] or edit in SAME_BYTES
            try:
                before, before_pdf, before_xml = original_snapshot(word, path)
                after = word.call("snapshot", timeout=600, path=result["saved"], pdf=str(pdf) if exact else None, xml=str(xml))
            except WordError as error:
                result["word"] = [f"WORD CANNOT OPEN IT: {str(error).splitlines()[0]}"]
                return
            if exact:
                result["word"] = compare_snapshots(before, after)
            closer.append((result, processes.submit(look_closer, edit, exact, before_pdf, pdf, before_xml, xml, out / "pages")))

        for (path, edit), job in jobs.items():
            results[path.stem][edit] = job.result()
        if with_word:
            with ThreadPoolExecutor(WORDS) as words:
                list(words.map(visit, range(WORDS)))
        for result, job in closer:
            result["word"] += job.result()
        for stem, by_edit in results.items():
            known = engine_losses[stem].result()
            for result in by_edit.values():
                result["editor"] = sorted({" ".join(g) for g in map(tuple, result["groups"]) if g not in known})
                result["engine"] = sorted({" ".join(g) for g in map(tuple, result["groups"]) if g in known})
    return summarise(results, edits, with_word, verbose, time.monotonic() - started)


def summarise(results: dict, edits: list[str], with_word: bool, verbose: bool, seconds: float) -> int:
    (OUT / "report.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{'file':28}" + "".join(f"{e:>8}" for e in edits))
    good = {e: [0, 0] for e in edits}
    for stem, by_edit in results.items():
        cells = []
        for edit in edits:
            result = by_edit.get(edit)
            if result is None:
                cells.append("-")  # the document has nowhere to make this edit
                continue
            clean = not (result["problems"] or result["word"])
            good[edit][0] += clean
            good[edit][1] += 1
            refused = any("CANNOT" in x for x in result["word"]) or any("NOT SAVED" in x for x in result["problems"])
            leaked = any("OUTSIDE" in x for x in result["problems"] + result["word"])
            cells.append("ok" if clean else "REFUSE" if refused else "LEAK" if leaked else str(len(result["problems"]) or f"w{len(result['word'])}"))
        print(f"{stem:28}" + "".join(f"{c:>8}" for c in cells))
        for edit in edits:
            result = by_edit.get(edit) or {}
            lines = [f"xml: {x}" for x in result.get("problems", [])] + [f"word: {x}" for x in result.get("word", [])]
            for line in lines[:100 if verbose else 3]:
                print(f"    {edit}: {line[:220]}")
            for line in result.get("editor", [])[:100 if verbose else 3]:
                print(f"    {edit}: not lost by the engine alone: {line}")
    print("\n" + ", ".join(f"{e} {ok} of {total}" for e, (ok, total) in good.items()) + f"{'' if with_word else ' (without Word)'}, {seconds:.0f} s")
    return 0 if all(ok == total for ok, total in good.values()) else 1
