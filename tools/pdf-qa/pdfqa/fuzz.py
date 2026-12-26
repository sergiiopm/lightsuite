"""Damages small files of the corpus at random, builds others with trees that no program would write, and runs the spike on
them. It may refuse; it may not fall.

    python -m pdfqa.fuzz [how many] [seed]

One of each three files is a built one: chains thousands of levels deep, loops, and nodes that several others share, in every
tree that a PDF has. An exit code that is not 0, 1, 3, 4 or 5 is a fall: 101 is a panic of Rust, the rest are from Windows.
A refusal because the process apart broke, took too long or ran out of memory counts apart, as contained: the program that asked is
alive, but if it is the writer, something there needs a limit of its own.
"""
import collections
import random
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

from .make import Raw
from .paths import ENGINES, OUT, SPIKE, WORK, corpus

# What each node of a tree says, with `{next}` for its kids, and how the catalog or the page reach the first one.
TREES = {
    "fields": ("<< /T (a) /FT /Tx /Subtype /Widget /Kids [{next}] /Parent {first} >>", "/AcroForm << /Fields [{first}] >>", ""),
    "places to sign": ("<< /T (a) /FT /Sig /Kids [{next}] >>", "/AcroForm << /Fields [{first}] >>", ""),
    "values": ("[(a) {next}]", "/AcroForm << /Fields [<< /T (a) /FT /Ch /V {first} /DV {first} /Opt {first} /I {first} >> 3 0 R] >>", "/T (b) /FT /Tx /V {first} /AA {first}"),
    "bookmarks inside": ("<< /Title (a) /First {one} /Last {one} /Parent {first} >>", "/Outlines << /First {first} /Last {first} >>", ""),
    "bookmarks after": ("<< /Title (a) /Next {one} /Dest [0 /Fit] >>", "/Outlines << /First {first} /Last {first} >>", ""),
    "tags": ("<< /S /P /Alt (a) /P {first} /K [{next}] /Pg 3 0 R >>", "/MarkInfo << /Marked true >> /StructTreeRoot << /K {first} /ParentTree {first} >>", ""),
    "tag root": ("<< /S /P /K [{next}] /ParentTree {first} >>", "/StructTreeRoot {first}", ""),
    "names": ("<< /Kids [{next}] /Names [(a) [0 /Fit]] >>", "/Names << /Dests {first} /EmbeddedFiles {first} >>", ""),
    "numbers": ("<< /Kids [{next}] /Nums [0 << /S /D >>] >>", "/PageLabels {first}", ""),
    "actions": ("<< /S /GoTo /D [0 /Fit] /Next [{next}] >>", "/OpenAction {first}", "/AA << /O {first} >>"),
    "places": ("[{one} /Fit]", "/OpenAction {first}", ""),
    "layers": ("[{next}]", "/OCProperties << /OCGs {first} /D << /Order {first} /ON {first} >> >>", ""),
    "notes": ("<< /Type /Annot /Subtype /Text /Rect [0 0 9 9] /Popup {one} /IRT {one} /Parent {one} >>", "", "/Annots [{first} {first}]"),
    "threads": ("<< /N {one} /V {one} /P 3 0 R >>", "/Threads [{first}]", "/B [{first}]"),
    "pages": ("<< /Type /Pages /Count 1 /Kids [{next} 3 0 R] /Parent {first} >>", "/Pages {first}", ""),
    "fonts": ("<< /Type /Font /Subtype /Type0 /DescendantFonts [{next}] /ToUnicode {one} >>", "", "/Resources << /Font << /F1 {first} >> >>"),
    "references": ("{one}", "/Names {first} /AcroForm {first} /Lang {first} /Metadata {first}", "/Resources {first} /Contents {first} /Rotate {first}"),
}


def built(rng):
    """A file with one page and one of those trees, in a shape of the worst kind."""
    kind, shape = rng.choice(list(TREES)), rng.choice(("deep", "loop", "shared", "itself", "wide"))
    node, catalog, page = TREES[kind]
    count = {"deep": rng.choice((90, 260, 1100, 6000)), "loop": rng.choice((2, 30, 700)), "shared": rng.choice((40, 400)), "itself": 1, "wide": 3000}[shape]
    r = Raw()
    root, pages, leaf = r.add(), r.add(), r.add()
    first = 4
    for i in range(count):
        after = i + 1 if i + 1 < count else {"loop": rng.randrange(count), "itself": 0}.get(shape)
        kids = range(1, count) if shape == "wide" and i == 0 else [] if after is None or shape == "wide" else [after] * (2 if shape == "shared" else 1)
        refs = [f"{first + k} 0 R" for k in kids]
        r.add(node.replace("{next}", " ".join(refs)).replace("{one}", refs[0] if refs else "null").replace("{first}", f"{first} 0 R"))
    fill = lambda t: t.replace("{first}", f"{first} 0 R")  # noqa: E731
    r.set(leaf, f"<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 99 99] {fill(page)} >>")
    r.set(pages, f"<< /Type /Pages /Count 1 /Kids [{leaf} 0 R] >>")
    r.set(root, f"<< /Type /Catalog {'' if '/Pages' in catalog else f'/Pages {pages} 0 R'} {fill(catalog)} >>")
    return r.save(root), f"{kind}, {shape}, {count}"


ENV = {"PDFIUM_DLL": str(ENGINES / "pdfium" / "bin" / "pdfium.dll"), "SystemRoot": "C:\\Windows", "TEMP": str(WORK), "TMP": str(WORK)}


def field(path):
    """The first field of text, for the filling to have something to do. What `info` does with the file is another test."""
    try:
        said = subprocess.run([str(SPIKE), "info", str(path)], capture_output=True, timeout=20, env=ENV).stdout.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        return "a"
    return next((line.split("\t")[1] for line in said.splitlines() if line.startswith("field\t") and "\tText\t" in line), "a")


# Drawing goes apart, as in the app: PDFium itself does not end with some of these files.
OPS = {
    "text": lambda a, b: ("text", a, b), "draw": lambda a, b: ("isolate", a, "low", "512", "8000"), "join": lambda a, b: ("join", b, a, a),
    "split": lambda a, b: ("split", a, b.with_suffix(""), "1"), "turn": lambda a, b: ("turn", a, b, "1", "90"), "reduce": lambda a, b: ("reduce", a, b, "medium"),
    "protect": lambda a, b: ("protect", a, b, "x"), "info": lambda a, b: ("info", a),
    "order": lambda a, b: ("order", a, b, "1,1"), "fill": lambda a, b: ("fill", a, b, f"{field(a)}=x"), "highlight": lambda a, b: ("highlight", a, b, "page"),
}
NASTY = [b"0", b"-1", b"99999999999", b"4294967295", b"/Kids", b"/Parent", b"1 0 R", b"<<", b">>", b"[", b"(", b"null", b"stream", b"endobj"]


def spoil(data, rng):
    data = bytearray(data)
    for _ in range(rng.randint(1, 12)):
        at = rng.randrange(len(data))
        kind = rng.random()
        if kind < 0.35:
            data[at] = rng.randrange(256)
        elif kind < 0.55:
            data[at:at + rng.randint(1, 40)] = b""
        elif kind < 0.7:
            data[at:at] = data[at:at + rng.randint(1, 200)]
        else:
            # A number or a reference changes for something nasty: this reaches further than a loose byte.
            found = [m for m in re.finditer(rb"\d+ 0 R|\b\d+\b|/[A-Z][a-z]+", bytes(data[at:at + 400]))]
            if found:
                m = rng.choice(found)
                data[at + m.start():at + m.end()] = rng.choice(NASTY)
        if len(data) < 50:
            break
    return bytes(data)


def main():
    count, seed = (int(v) for v in (sys.argv[1:] + ["500", "1"][len(sys.argv) - 1:])[:2])
    small = [e["path"] for e in corpus() if e["path"].stat().st_size < 150_000 and e["category"] != "bomb"]
    folder = OUT / "fuzz"
    folder.mkdir(parents=True, exist_ok=True)

    def one(n):
        rng = random.Random(seed * 1_000_003 + n)
        source, op = rng.choice(small), rng.choice(list(OPS))
        a, b = folder / f"{seed}-{n}.pdf", folder / f"{seed}-{n}-out.pdf"
        made = "damaged"
        if n % 3 == 0:
            data, made = built(rng)
        else:
            data = spoil(source.read_bytes(), rng)
        a.write_bytes(data)
        try:
            done = subprocess.run([str(SPIKE), *map(str, OPS[op](a, b))], capture_output=True, timeout=20, env=ENV)
            code, said = done.returncode, (done.stderr + (done.stdout if op == "draw" else b"")).decode("utf-8", "replace").strip()
        except subprocess.TimeoutExpired:
            code, said = "TOO SLOW", ""
        b.unlink(missing_ok=True)
        fell = code not in (0, 1, 3, 4, 5)
        held = "broke the process" in said or "process fell" in said
        if not fell and not held:
            a.unlink()
        return op, "held" if held else code, f"{a.name} from {source.name if made == 'damaged' else made}: {said[:200]}" if fell or held else ""

    table, falls, fell = collections.Counter(), [], 0
    with ThreadPoolExecutor(6) as pool:
        for op, code, detail in pool.map(one, range(count)):
            table[op, "done" if code == 0 else "refused" if code in (1, 3, 4, 5) else "held" if code == "held" else "FELL"] += 1
            fell += detail != "" and code != "held"
            if detail:
                falls.append(f"{op}\t{code if isinstance(code, str) else hex(code & 0xFFFFFFFF)}\t{detail}")
    for op in OPS:
        print(f"{op:8} done {table[op, 'done']:5}  refused {table[op, 'refused']:5}  contained {table[op, 'held']:3}  fell {table[op, 'FELL']:3}")
    print("\n".join(falls[:30]) or "Nothing fell.")
    return bool(fell)


if __name__ == "__main__":
    sys.exit(main())
