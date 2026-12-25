"""`qa corpus`: build the .docx files and the manifest."""

from __future__ import annotations

import getpass
import hashlib
import json
import re
import shutil
import sys
import time
import zipfile

from .paths import BASE_TEMPLATE, CORPUS_DIR, FILES_DIR, MANIFEST, WORK_DIR
from .worker import WordError, WordWorker

COMMIT_LIMIT = 5 * 1024 * 1024


def recipes() -> dict:
    sys.path.insert(0, str(CORPUS_DIR))
    from generator.recipes import RECIPES
    return RECIPES


def sha256(path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def corpus_files(names: list[str] | None = None) -> list:
    """Corpus files whose name starts with any of `names` (all when empty)."""
    files = sorted(FILES_DIR.glob("*.docx"))
    files += sorted((WORK_DIR / "large").glob("*.docx"))
    if names:
        files = [f for f in files if any(f.stem.startswith(n) for n in names)]
    return files


def _drop_panose(parts: dict[str, bytes]) -> None:
    """The theme keeps the panose of the fonts it had before ours."""
    name = "word/theme/theme1.xml"
    parts[name] = re.sub(rb'(<a:latin typeface="(?:Calibri|Cambria)") panose="[^"]*"', rb"\1", parts[name])


def run(names: list[str], rebuild_base: bool = False) -> int:
    from .wordapp import sweep
    sweep()
    chosen = [r for n, r in recipes().items() if not names or any(n.startswith(x) for x in names)]
    FILES_DIR.mkdir(parents=True, exist_ok=True)
    staging = WORK_DIR / "build"
    staging.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {"files": []}
    entries = {e["name"]: e for e in manifest["files"]}
    failed = []
    with WordWorker() as word:
        needles = [getpass.getuser(), *word.call("whoami")]
        from generator.scrub import private_strings, scrub
        if rebuild_base or not BASE_TEMPLATE.exists():
            word.call("make_base", path=str(BASE_TEMPLATE))
            from generator.scrub import edit_package
            edit_package(BASE_TEMPLATE, _drop_panose)
            scrub(BASE_TEMPLATE, "Lucía Ferrer", 0, "Lightsuite QA base")
        for recipe in chosen:
            started = time.monotonic()
            draft = staging / f"{recipe.name}.docx"
            try:
                word.call("build", timeout=recipe.timeout, name=recipe.name, path=str(draft), assets=str(WORK_DIR / "assets"))
                leaks = private_strings(draft, needles)
                if leaks:
                    raise WordError("personal data in the file: " + "; ".join(sorted({x.split(':')[0] for x in leaks})))
            except WordError as error:
                failed.append(recipe.name)
                print(f"FAIL {recipe.name}: {error}", flush=True)
                continue
            large = draft.stat().st_size > COMMIT_LIMIT
            target = (WORK_DIR / "large" if large else FILES_DIR) / draft.name
            target.parent.mkdir(parents=True, exist_ok=True)
            changed = not target.exists() or sha256(target) != sha256(draft)
            shutil.move(draft, target)
            with zipfile.ZipFile(target) as package:
                pages = re.search(rb"<Pages>(\d+)", package.read("docProps/app.xml"))
            entries[recipe.name] = {
                "name": recipe.name, "file": f"files/{draft.name}", "language": recipe.language,
                "title": recipe.title, "features": recipe.features, "pages": int(pages.group(1)) if pages else None,
                "bytes": target.stat().st_size, "sha256": sha256(target), "committed": not large,
            }
            print(f"ok   {recipe.name}  {entries[recipe.name]['pages']} pages, {target.stat().st_size // 1024} KB, {time.monotonic() - started:.1f} s{'' if changed else ', unchanged'}", flush=True)
        manifest = {"generator": "tests/docx-corpus/generator", "word": word.version, "files": [entries[k] for k in sorted(entries)]}
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(chosen) - len(failed)} built, {len(failed)} failed")
    return 1 if failed else 0
