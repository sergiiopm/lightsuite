"""Writes crates/pdf/THIRD-PARTY-NOTICES.txt: the licenses of everything the engine puts in an installer.

    python -m pdfqa.notices            after changing a dependency or the build of PDFium
    python -m pdfqa.notices --check    fails if the file is not up to date

The app adds these to its own, as `apps/doclight/src-tauri/notices.mjs` does with those of Doclight.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

from .paths import ENGINES, REPO

CRATE = REPO / "crates" / "pdf"
FILE = CRATE / "THIRD-PARTY-NOTICES.txt"
NAMES = re.compile(r"^(licen[cs]e|copying|copyright|notice|unlicense)", re.I)
JPEG = "This software is based in part on the work of the Independent JPEG Group."
MIT = """Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE."""


# Without its license file, which is that of another one of the same authors.
SAME_AS = {"alloc-stdlib": "alloc-no-stdlib"}


def read(file):
    data = file.read_bytes()
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:  # the one of FreeType or lcms, for its ©
        return data.decode("latin-1")


def crates():
    """Crates that the program links: not those that only build it, test it or write its code."""
    command = ["cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc"]
    data = json.loads(subprocess.run(command, cwd=CRATE, capture_output=True, check=True).stdout)
    packages, nodes = {p["id"]: p for p in data["packages"]}, {n["id"]: n for n in data["resolve"]["nodes"]}
    found, left = set(), [data["resolve"]["root"]]
    while left:
        here = left.pop()
        if here in found or any("proc-macro" in t["kind"] for t in packages[here]["targets"]):
            continue
        found.add(here)
        left += [d["pkg"] for d in nodes[here]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
    return [packages[i] for i in sorted(found) if packages[i]["source"]]


def texts(crate, all):
    folder, license = Path(crate["manifest_path"]).parent, crate["license"] or "see below"
    files = sorted(f for f in folder.iterdir() if f.is_file() and NAMES.match(f.name))
    ours = [f for f in files if "mit" in f.name.lower()]
    if "MIT" in license and " AND " not in license and ours:  # with a choice, ours is MIT
        files = ours
    if files:
        return [read(f) for f in files]
    twin = next((c for c in all if c["name"] == SAME_AS.get(crate["name"]) and c["license"] == license), None)
    if twin:
        return texts(twin, all)
    if "MIT" not in license:
        raise SystemExit(f"{crate['name']} ({license}) has no license file")
    who = ", ".join(re.sub(r" ?<.*>", "", a) for a in crate["authors"]) or f"the authors of {crate['name']}"
    return [f"Copyright (c) {who}\n\n{MIT}"]


def pdfium():
    folder = ENGINES / "pdfium"
    yield "The build of PDFium, https://github.com/bblanchon/pdfium-binaries", read(folder / "LICENSE")
    for file in sorted((folder / "licenses").iterdir()):
        if file.suffix == ".html":  # 2.6 MB with the whole tree of Rust
            yield "PDFium: Rust standard library", f"Copyright (c) The Rust Project Contributors\n\n{MIT}"
        else:
            yield "PDFium" if file.stem == "pdfium" else f"PDFium: {file.stem} ({file.name})", read(file)


def main():
    entries = [("Rust standard library", f"Copyright (c) The Rust Project Contributors\n\n{MIT}"), *pdfium()]
    all = crates()
    for crate in all:
        label = f"{crate['name']} {crate['version']} ({crate['license']}) {crate['repository'] or crate['homepage'] or ''}".strip()
        entries += [(label, text) for text in texts(crate, all)]
    sections = {}  # the same text once, whatever its line breaks
    for label, text in entries:
        text = "\n".join(line.rstrip() for line in text.lstrip("\ufeff").splitlines()).strip("\n")
        sections.setdefault(" ".join(text.split()).lower(), (text, set()))[1].add(label)
    line = "-" * 80
    body = sorted((sorted(labels), text) for text, labels in sections.values())
    result = f"The engine for PDF includes the software below, under the licenses of its authors.\n{JPEG}\n\n"
    result += "\n\n".join("\n".join([line, *labels, line, "", text, ""]) for labels, text in body)
    print(f"{len({label for label, _ in entries})} components, {len(sections)} texts, {len(result) // 1024} kB")
    if "--check" in sys.argv:
        if not FILE.exists() or FILE.read_text(encoding="utf-8") != result:
            print(f"{FILE.name} is not up to date: python -m pdfqa.notices")
            return True
    else:
        FILE.write_text(result, encoding="utf-8", newline="\n")
    return False


if __name__ == "__main__":
    sys.exit(main())
