"""`qa reference`: Word's own layout of every corpus file, as JSON."""

from __future__ import annotations

import json
import time

from .corpus import corpus_files, sha256
from .paths import MANIFEST, REFERENCE_DIR, WORK_DIR
from .worker import WordError, WordWorker


def dump(data: dict) -> str:
    """JSON with one paragraph per line, so git diffs stay readable."""
    compact = lambda value: json.dumps(value, ensure_ascii=False)
    head = [f'  "{key}": {compact(data[key])}' for key in data if key not in ("breaks", "paragraphs")]
    for key in ("breaks", "paragraphs"):
        rows = ",\n".join("    " + compact(row) for row in data[key])
        head.append(f'  "{key}": [\n{rows}\n  ]' if rows else f'  "{key}": []')
    return "{\n" + ",\n".join(head) + "\n}\n"


def load(stem: str) -> dict | None:
    path = REFERENCE_DIR / f"{stem}.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def run(names: list[str], force: bool = False) -> int:
    from .structure import body_paragraph_count
    from .wordapp import sweep
    sweep()
    REFERENCE_DIR.mkdir(parents=True, exist_ok=True)
    failed = done = 0
    with WordWorker() as word:
        for path in corpus_files(names):
            digest, pdf = sha256(path), WORK_DIR / "reference-pdf" / f"{path.stem}.pdf"
            known = load(path.stem)
            if known and known["sha256"] == digest and pdf.exists() and not force:
                continue
            started = time.monotonic()
            try:
                result = word.call("measure", timeout=600, path=str(path), pdf=str(pdf))
            except WordError as error:
                failed += 1
                print(f"FAIL {path.stem}: {error}", flush=True)
                continue
            data = {"file": path.name, "sha256": digest, **result}
            expected = body_paragraph_count(path)
            note = ""
            if expected != len(data["paragraphs"]):
                failed += 1
                note = f"  PARAGRAPH INDEX MISMATCH: {expected} in the file"
            (REFERENCE_DIR / f"{path.stem}.json").write_text(dump(data), encoding="utf-8", newline="\n")
            done += 1
            print(f"ok   {path.stem}  {data['pages']} pages, {len(data['paragraphs'])} paragraphs, {time.monotonic() - started:.1f} s{note}", flush=True)
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    for entry in manifest["files"]:
        known = load(entry["name"])
        if known:
            entry["pages"] = known["pages"]  # app.xml is often out of date
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"{done} measured, {failed} failed, the rest up to date")
    return 1 if failed else 0
