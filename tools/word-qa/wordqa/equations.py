"""`qa equations`: does Word accept the equations the editor writes, and does it keep them as they are?"""

from __future__ import annotations

import copy
import json
import re
import shutil
import time
from pathlib import Path

from . import engine, structure
from .editor import browser
from .paths import WORK_DIR
from .worker import WordError, WordWorker

OUT = WORK_DIR / "equations"
W, M = f"{{{structure.W}}}", "{http://schemas.openxmlformats.org/officeDocument/2006/math}"


def pick(model: dict, index: int) -> dict:
    """The document with only one of the equations: its name and itself."""
    one = {"body": copy.copy(model["body"]), "parts": model["parts"]}
    one["body"]["content"] = model["body"]["content"][2 * index:2 * index + 2]
    return one


def write(folder: Path, model: dict, home: Path) -> Path:
    home.mkdir(parents=True, exist_ok=True)
    (home / "model.json").write_text(json.dumps({"body": model["body"], "parts": model["parts"]}, ensure_ascii=False), encoding="utf-8")
    engine.call(folder, "json2docx", "blank", home / "model.json", home / "equations.docx")
    return home / "equations.docx"


def in_document(root) -> dict[str, list]:
    """The equations found after each name."""
    found, name = {}, None
    for paragraph in root.iter(f"{W}p"):
        maths = [m for m in paragraph.iter(f"{M}oMath")]
        if name is not None:
            found[name] = maths
            name = None
        else:
            name = "".join(t.text or "" for t in paragraph.iter(f"{W}t"))
    return found


def flat_document(path: Path):
    root = structure.etree.fromstring(path.read_bytes().split(b"?>", 1)[-1], structure.PARSER)
    part = next(p for p in root.iter(f"{structure.PKG}part") if p.get(f"{structure.PKG}name") == "/word/document.xml")
    return part.find(f"{structure.PKG}xmlData")[0]


# Word leaves these out because they are what it assumes when they are missing.
DEFAULTS = {("dPr", "begChr"): "(", ("dPr", "endChr"): ")", ("naryPr", "chr"): "\u222b", ("accPr", "chr"): "\u0302",
            ("groupChrPr", "chr"): "\u23df", ("barPr", "pos"): "bot"}
# Word stores the plain character and draws the mathematical one.
PLAIN = str.maketrans({"\u2212": "-", "\u2032": "'", "\u2217": "*"})


def content(element) -> str:
    return "".join(t.text or "" for t in element.iter(f"{M}t"))


def canonical(element):
    """A copy without the differences in spelling that mean nothing to Word."""
    element = copy.deepcopy(element)
    for (parent, child), value in DEFAULTS.items():
        for node in list(element.iter(f"{M}{child}")):
            if node.getparent().tag == f"{M}{parent}" and node.get(f"{M}val") == value:
                node.getparent().remove(node)
    for text in element.iter(f"{M}t"):
        text.text = (text.text or "").translate(PLAIN)
    return element


def compare(ours: list, words: list) -> list[str]:
    """What Word changed in one equation."""
    if len(ours) != len(words):
        return [f"{len(ours)} equations -> {len(words)}"]
    changes = []
    for a, b in zip(map(canonical, ours), map(canonical, words)):
        if content(a) != content(b):
            changes.append(f"text {content(a)!r} -> {content(b)!r}")
        found: list[structure.Change] = []
        structure.diff_nodes("", structure.normalise(a, structure.VOLATILE), structure.normalise(b, structure.VOLATILE), "", found)
        changes += [re.sub(r"^: ", "", line) for line in structure.summarise(found, 30)]
    return changes


def run(verbose: bool = False) -> int:
    from .wordapp import sweep
    sweep()
    started = time.monotonic()
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    folder = engine.build()
    browser("equations", OUT, 90)
    bad = 0
    with WordWorker() as word:
        for kind in ("inline", "display"):
            model = json.loads((OUT / f"{kind}.json").read_text(encoding="utf-8"))
            names = [x["name"] for x in model["list"]]
            home = OUT / kind
            results = {x["name"]: [f"LaTeX not understood: {x['error']}"] if x["error"] else [] for x in model["list"]}

            def ask(which: dict, where: Path) -> tuple[Path, Path]:
                saved = write(folder, which, where)
                word.call("snapshot", timeout=120, path=str(saved), pdf=str(where / "equations.pdf"), xml=str(where / "equations.xml"))
                return saved, where / "equations.xml"

            pairs = []
            try:
                pairs.append(ask(model, home))
            except WordError:
                print(f"{kind}: Word refuses the document, trying one equation at a time")
                for index, name in enumerate(names):
                    try:
                        pairs.append(ask(pick(model, index), home / f"{index:02}"))
                    except WordError as error:
                        results[name].append(f"WORD CANNOT OPEN IT: {str(error).splitlines()[0]}")
            originals, rewritten = {}, {}
            for saved, xml in pairs:
                ours = in_document(structure.parse(structure.read(saved)["word/document.xml"]))
                words = in_document(flat_document(xml))
                for name, maths in ours.items():
                    if name in results:
                        originals[name], rewritten[name] = maths, words.get(name, [])
                        results[name] += compare(maths, words.get(name, []))
            both = [n for n in originals if len(originals[n]) == len(rewritten[n]) == 1]
            text = lambda m: structure.etree.tostring(m, encoding="unicode", with_tail=False)
            (home / "pairs.json").write_text(json.dumps([{"ours": text(originals[n][0]), "words": text(rewritten[n][0])} for n in both]), encoding="utf-8")
            browser("reread", home, 90)
            for name, latex in zip(both, json.loads((home / "reread.json").read_text(encoding="utf-8"))):
                if latex["ours"] != latex["words"]:
                    results[name].append(f"EDITOR reads Word's version as {latex['words']} instead of {latex['ours']}")
            (home / "report.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
            changed = {name: lines for name, lines in results.items() if lines}
            bad += len(changed)
            print(f"{kind}: {len(results) - len(changed)} of {len(results)} equations kept by Word and read back the same")
            for name, lines in changed.items():
                for line in lines[:100 if verbose else 4]:
                    print(f"    {name}: {line[:220]}")
    print(f"PDF as Word draws them in {OUT}, {time.monotonic() - started:.0f} s")
    return 1 if bad else 0
