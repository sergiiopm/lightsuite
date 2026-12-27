"""Judges PDF to Word: python -m pdfqa.word [--quick] [names ...]

Three parts, all in one table: documents of Word printed to PDF and brought back, whose answer is known; PDFs of the world, where every
word must arrive or be announced; and damaged files, which may be refused and must never break the program. See README.md.
"""
import argparse
import ctypes
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
import zipfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from xml.sax.saxutils import escape, unescape

import numpy as np
from PIL import Image, ImageDraw

from . import facts, wordcompare
from .capped import Extended
from .draw import draw
from .facts import pdftotext, plain
from .fuzz import built, spoil
from .paths import ENGINES, MADE, OUT, REPO, SPIKE, WORK, corpus
from .wordorder import faults
from .wordread import read, tidy

BASE, SHEETS = WORK / "word", OUT / "word"
CORPUS = REPO / "tests" / "docx-corpus" / "files"
OWN = BASE / "world"  # PDFs that `make_word` made, as people make them
PROGRAM = Path(os.environ.get("PDFWORD_PROGRAM") or SPIKE)
LONGEST = 100  # seconds
facts.PATIENCE = 40  # some bombs never end in pdftotext
BIG = 20_000_000
LABEL = {"words": "words", "order": "order", "spaces": "spaces", "cuts": "paragr", "bold": "bold", "italic": "italic", "underline": "underl", "raised": "raised", "size": "size", "color": "color", "font": "font",
         "align": "align", "headings": "headng", "lists": "lists", "tables": "tables", "merged": "merged", "cells": "cells", "pictures": "pictur", "links": "links", "header": "header", "page": "page"}


# ---------------------------------------------------------------- running the program

def launch(command, seconds):
    """Exit code, what it said, seconds, and the most memory that it and its children took."""
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = ctypes.c_void_p
    job, info = ctypes.c_void_p(k.CreateJobObjectW(None, None)), Extended()
    info.basic.flags = 0x2000
    k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
    env = {"PDFIUM_DLL": str(ENGINES / "pdfium" / "bin" / "pdfium.dll"), "SystemRoot": "C:\\Windows", "TEMP": str(WORK), "TMP": str(WORK)}
    began = time.time()
    process = subprocess.Popen([str(c) for c in command], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, creationflags=subprocess.CREATE_NO_WINDOW)
    k.AssignProcessToJobObject(job, ctypes.c_void_p(int(process._handle)))
    try:
        out, err = process.communicate(timeout=seconds)
        code = process.returncode
    except subprocess.TimeoutExpired:
        k.TerminateJobObject(job, 1)
        out, err = process.communicate()
        code = "TOO SLOW"
    k.QueryInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info), None)
    k.CloseHandle(job)
    return code, out.decode("utf-8", "replace"), err.decode("utf-8", "replace").strip(), time.time() - began, info.peak_job / 2**20


def bad_converter(source, target, password=""):
    """The text of pdftotext put into paragraphs: what the judge was proved with before there was a program."""
    text = subprocess.run(["pdftotext", "-enc", "UTF-8", "-q", *(["-upw", password] if password else []), str(source), "-"], capture_output=True, timeout=30).stdout.decode("utf-8", "replace")
    clean = lambda t: escape(re.sub(r"[^\t\x20-\ud7ff\ue000-\ufffd]", " ", t))
    body = "".join(f'<w:p><w:r><w:t xml:space="preserve">{clean(" ".join(p.split()))}</w:t></w:r></w:p>' for p in re.split(r"\n\s*\n|\f", text) if p.strip())
    main = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.'
                   f'relationships+xml"/><Override PartName="/word/document.xml" ContentType="{main}"/></Types>')
        z.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
                   'relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/document.xml", f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
                   '<w:pgMar w:top="1417" w:right="1701" w:bottom="1417" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>')


def convert(program, source, target, password="", seconds=LONGEST):
    target.unlink(missing_ok=True)
    began = time.time()
    if program == "bad":
        try:
            bad_converter(source, target, password)
        except subprocess.TimeoutExpired:
            return dict(code=1, lost=[], error="pdftotext does not end", seconds=time.time() - began, memory=0)
        return dict(code=0, lost=[], error="", seconds=time.time() - began, memory=0)
    code, out, err, spent, memory = launch([program, "word", source, target, *(["--password", password] if password else [])], seconds)
    return dict(code=code, lost=[line[5:] for line in out.splitlines() if line.startswith("lost\t")], error=err[:300], seconds=spent, memory=memory)


# ---------------------------------------------------------------- files whose answer is known

def known(program, stem, kind, target):
    done = dict(convert(program, BASE / kind / f"{stem}.pdf", target), name=f"{stem} {kind}", stem=stem, part="known", source=str(BASE / kind / f"{stem}.pdf"), target=str(target), notes=[], score={})
    if done["code"] != 0 or not target.exists():
        # The document is one that anybody can convert, so refusing it loses everything.
        original = read(CORPUS / f"{stem}.docx")
        done["score"] = {"words": [0, len(original.words)]}
        done["notes"] = [("WORDS", f"no document came out: {done['code']} {done['error']}")]
        return done
    done["faults"] = faults(target)
    try:
        done["score"], done["notes"] = wordcompare.compare(read(CORPUS / f"{stem}.docx"), read(target), pages_of(stem))
    except Exception as error:  # a file so wrong that it cannot be read is a fault of the file
        done["faults"].append(f"the judge cannot read it: {type(error).__name__} {error}")
    return done


def pages_of(stem):
    return json.loads((CORPUS.parent / "reference" / f"{stem}.json").read_text(encoding="utf-8"))["pages"]


# ---------------------------------------------------------------- files of the world

def squash(text):
    return re.sub(r"[\s\-\u2010\u2011\u00ad\u00ac]", "", text)


def text_of(path, password):
    """The words of each page by pdftotext, kept: some files take a while."""
    stamp = path.stat()
    kept = BASE / "text" / f"{path.stem}-{stamp.st_size}-{int(stamp.st_mtime)}.json"
    if kept.exists():
        return json.loads(kept.read_text(encoding="utf-8"))
    facts.silent.clear()  # it gives up for good after one file that never ends, and here each process reads many
    pages = pdftotext(path, password)
    if facts.silent:
        pages = None
    if pages is not None and not any(pages) and password:
        try:
            pages = pdftotext(plain(path, password))
        except Exception:  # damaged: there is nothing to compare with
            pages = []
    kept.parent.mkdir(parents=True, exist_ok=True)
    kept.write_text(json.dumps(pages, ensure_ascii=False), encoding="utf-8")
    return pages


def arrived(pages, doc, lost):
    """Which words of the PDF are not in the result, and which ones the result made up. {page: words}, words, count."""
    pages = [tidy(p).split() for p in pages]
    source = Counter(w for p in pages for w in p)
    top = Counter(w for part in doc.header + doc.footer for w in part)
    lines, at = [], None
    for w in doc.words:
        lines.append(w.text if w.para == at else " " + w.text)
        at = w.para
    result = Counter(w.text for w in doc.words) + top
    result.update(w for p in doc.paras for w in p.marker.split())
    before, after = squash("".join(w for p in pages for w in p)), squash("".join(lines) + "".join(top.elements()))
    tops = squash("".join(w for part in doc.header + doc.footer for w in part))
    missing = {}
    short = {w: n - result[w] for w, n in source.items() if n > result[w]}
    for w, gap in short.items():
        core = squash(w)
        if not re.search(r"\w", core) or top[w] or w in doc.again:
            continue  # a header is written once and seen on every page, and so is the first row of a table
        if doc.numbered and core.isdigit() and int(core) <= len(pages) + 50:
            gap -= len(pages)
        if len(core) > 2 and gap > 0:
            gap = min(gap, before.count(core) - after.count(core))
        if gap > 0:
            missing[w] = gap
    where = {}
    for n, page in enumerate(pages, 1):
        gone = []
        for at, w in enumerate(page):
            if missing.get(w, 0) > 0:
                missing[w] -= 1
                # `pdftotext` cuts `más` in two where the letters are far apart. With its neighbours, it is there.
                around = squash("".join(page[max(0, at - 2):at + 3]))
                pairs = [squash("".join(page[max(0, at - 1):at + 1])), squash("".join(page[at:at + 2]))]
                if doc.numbered and re.fullmatch(r"\d+/\d+", w) or any(len(p) > 4 and p in tops for p in pairs):
                    continue  # `3/3`, and `Pá gina`, which are in the footer
                if len(around) < 8 or around not in after:
                    gone.append(w)
        if gone:
            where[n] = gone
    extra = []
    for w, n in result.items():
        core = squash(w)
        if n > source[w] and re.search(r"\w\w\w", core) and w not in top:
            gap = min(n - source[w], after.count(core) - before.count(core))
            extra += [w] * max(0, gap)
    return where, extra, sum(source.values())


def inked(path, password):
    """Whether something can be seen in the first pages."""
    return any(p is not None and (p.min(-1) < 200).mean() > 0.0003 for p in draw(path, range(3), password, 0.5))


def announced(lost):
    """The pages that the program said something about. None for all of them."""
    pages = set()
    for line in lost:
        listed = re.fullmatch(r"\w+\t([\d,]+)", line)
        if listed:
            pages.update(map(int, listed[1].split(",")))
            continue
        found = [int(a) for a in re.findall(r"\bpages? (\d+)", line)]
        for a, b in re.findall(r"\bpages? (\d+)\s*(?:-|to|–)\s*(\d+)", line):
            found += range(int(a), int(b) + 1)
        for rest in re.findall(r"\bpages ([\d, and]+)", line):
            found += map(int, re.findall(r"\d+", rest))
        if not found:
            return None
        pages.update(found)
    return pages


HEAVY = 60_000_000  # bytes of document.xml. Its tree would take some GB, so only its words are read, and Word says the rest


def weight(path):
    with zipfile.ZipFile(path) as z:
        return z.getinfo("word/document.xml").file_size


def crude(path):
    """Only the words of a very long document, without building its tree."""
    from .wordread import Document, Para, Word
    doc = Document()
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if re.fullmatch(r"word/(document|footnotes|header\d*|footer\d*)\.xml", name):
                data = z.read(name).decode("utf-8")
                top = [] if "er" in name[5:11] and "document" not in name else None
                for one in re.finditer(r"(?s)<w:p[ >].*?</w:p>", data):
                    text = "".join(m[1] if m[1] is not None else " " for m in re.finditer(r"<w:t(?: [^>]*)?>([^<]*)</w:t>|<w:(?:tab|br)[ />]", one[0]))
                    words = tidy(unescape(text)).split()
                    if top is not None:
                        top += words
                        continue
                    doc.words += [Word(w, None, len(doc.paras)) for w in words]
                    doc.paras.append(Para("body"))
                if top is not None:
                    doc.header.append(top)
                doc.numbered |= "PAGE" in data and top is not None
                doc.pictures += [(0, 0)] * data.count("<w:drawing")
    return doc


def world(program, name, path, password, category, target):
    path = Path(path)
    done = dict(convert(program, path, target, password), name=name, stem=name, part="world", category=category, source=str(path), password=password, target=str(target), notes=[], score={})
    if done["code"] != 0 or not target.exists():
        if done["code"] in (1, 3, 4, 5):
            done["refused"] = done["error"] or "no reason"
            if category not in ("damaged", "bomb", "hostile", "encrypted", "fuzzed"):
                done["notes"].append(("REFUSED", done["refused"]))
        else:
            done["notes"].append(("FELL", f"{done['code'] if isinstance(done['code'], str) else hex(done['code'] & 0xFFFFFFFF)} {done['error']}"))
        return done
    done["faults"] = faults(target) if weight(target) < HEAVY else []
    try:
        doc = read(target, looks=False) if weight(target) < HEAVY else crude(target)
    except Exception as error:
        done["faults"].append(f"the judge cannot read it: {type(error).__name__} {error}")
        return done
    # The bombs are here to see whether the program falls. The programs that would read them for the judge are the ones that do.
    pages = text_of(path, password) if category not in ("bomb", "hostile") else None
    if pages is None:
        done["notes"].append(("not compared", "pdftotext does not end with this file, or it is a bomb"))
        return done
    where, extra, total = arrived(pages, doc, done["lost"])
    said = announced(done["lost"])
    silent = {n: words for n, words in where.items() if said is not None and n not in said}
    count = lambda table: sum(map(len, table.values()))
    done["score"] = {"words": [total - count(where), total]}
    done.update(silent=count(silent), told=count(where) - count(silent), made_up=len(extra), pages=len(pages), empty=not total, pictures=len(doc.pictures))
    for n, words in sorted(silent.items(), key=lambda t: -len(t[1]))[:5]:
        done["notes"].append(("SILENT", f"page {n}, {len(words)} words not there and not said: {wordcompare.short(words, 10)}"))
    if extra:
        done["notes"].append(("invented", f"{len(extra)} words that pdftotext does not see: {wordcompare.short(extra, 10)}"))
    if not total and not doc.words and not doc.pictures and not done["lost"] and inked(path, password):
        done["silent"] = 1
        done["notes"].append(("SILENT", "an empty document for a page with something on it, and nothing was said"))
    return done


# ---------------------------------------------------------------- damaged files

def attack(program, n, folder):
    rng = random.Random(77_000_003 + n)
    small = [e["path"] for e in corpus() if e["path"].stat().st_size < 150_000 and e["category"] != "bomb"]
    source = rng.choice(small)
    data, made = built(rng) if n % 3 == 0 else (spoil(source.read_bytes(), rng), source.name)
    a, b = folder / f"{n}.pdf", folder / f"{n}.docx"
    a.write_bytes(data)
    done = dict(convert(program, a, b, seconds=40), name=f"{n}.pdf from {made}", part="attack", notes=[])
    if done["code"] not in (0, 1, 3, 4, 5):
        done["notes"].append(("FELL", f"{done['code']} {done['error']}"))
    elif done["code"] == 0:
        wrong = faults(b) if b.exists() else ["it said that it was done and there is no file"]
        done["notes"] += [("FILE", w) for w in wrong[:3]]
    if not done["notes"]:
        a.unlink()
    b.unlink(missing_ok=True)
    return done


# ---------------------------------------------------------------- pictures

def sheet(source, password, printed, target, title):
    """The first pages of the PDF above, and below those of the .docx as Word prints it."""
    rows = []
    for path, word in ((source, password), (printed, "")):
        pictures = [p for p in draw(Path(path), range(4), word, 0.75) if p is not None] if path else []
        height = max([p.shape[0] for p in pictures] or [40])
        line = [np.pad(p, ((4, 4 + height - p.shape[0]), (4, 4), (0, 0)), constant_values=150) for p in pictures]
        rows.append(np.hstack(line) if line else np.full((48, 300, 3), 150, np.uint8))
    width = max(r.shape[1] for r in rows)
    whole = np.vstack([np.pad(r, ((22 if n == 0 else 6, 0), (0, width - r.shape[1]), (0, 0)), constant_values=150) for n, r in enumerate(rows)])
    image = Image.fromarray(whole[..., ::-1].copy())
    ImageDraw.Draw(image).text((6, 5), title, fill="black")
    if image.width > 2000:
        image = image.resize((2000, image.height * 2000 // image.width))
    image.save(target)


def in_word(results, words):
    """Opens every result in Word and prints it. What did not change since the last time is not asked again."""
    from .wordoffice import many
    kept = BASE / "printed"
    kept.mkdir(parents=True, exist_ok=True)
    tasks, waiting = [], {}
    for r in results:
        if r.get("target") and Path(r["target"]).exists():
            digest = hashlib.sha256()
            try:
                with zipfile.ZipFile(r["target"]) as z:
                    for n in sorted(z.namelist()):
                        digest.update(n.encode() + z.read(n))
            except zipfile.BadZipFile:
                digest.update(Path(r["target"]).read_bytes())
            key = kept / digest.hexdigest()[:24]
            r["printed"] = str(key.with_suffix(".pdf"))
            answer = key.with_suffix(".json")
            if answer.exists():
                r["word"] = json.loads(answer.read_text(encoding="utf-8"))
            else:
                waiting.setdefault(str(answer), []).append(r)
    for answer, group in sorted(waiting.items(), key=lambda t: -Path(t[1][0]["target"]).stat().st_size):
        tasks.append((group[0]["target"], group[0]["printed"], False, group[0].get("pages", 0) > 150))
        group[0]["answer"] = answer
    firsts = [next(r for g in waiting.values() for r in g if r.get("answer") and r["target"] == t[0]) for t in tasks]
    for r, said in zip(firsts, many(tasks, words=words, timeout=100)):
        for one in waiting[r["answer"]]:
            one["word"] = said or {"error": "Word did not say"}
        if said and "error" not in said:
            Path(r["answer"]).write_text(json.dumps(said), encoding="utf-8")


# ---------------------------------------------------------------- the table

def percent(pair):
    if not pair or not pair[1]:
        return ""
    value = 100 * pair[0] / pair[1]
    return "100" if value == 100 else f"{min(value, 99.9):.1f}"


def total(results):
    out = {}
    for r in results:
        for m, (a, b) in r.get("score", {}).items():
            pair = out.setdefault(m, [0, 0])
            pair[0], pair[1] = pair[0] + a, pair[1] + b
    return out


def evenly(results):
    """Each document counts the same, so that the one of 300 pages does not hide the others."""
    values = {}
    for r in results:
        for m, (a, b) in r.get("score", {}).items():
            if b:
                values.setdefault(m, []).append(a / b)
    return {m: 100 * sum(v) / len(v) for m, v in values.items()}


def table(results, before):
    lines = []
    mine, theirs, hits = ([r for r in results if r["part"] == p] for p in ("known", "world", "attack"))
    bad_files = [r for r in results if r.get("faults")]
    refused = [r for r in results if "error" in (r.get("word") or {})]
    opened = [r for r in results if r.get("word")]
    fell = [r for r in results if any(k == "FELL" for k, _ in r["notes"])]
    lines.append(f"Word opens without repairing   {len(opened) - len(refused)} of {len(opened)}" if opened else "Word opens without repairing   not asked (--quick)")
    lines.append(f"files right as files           {len([r for r in results if 'faults' in r]) - len(bad_files)} of {len([r for r in results if 'faults' in r])}")
    lines.append(f"fell or hung                   {len(fell)} of {len(results)}")
    if theirs:
        lines.append(f"words lost without saying it   {sum(r.get('silent', 0) for r in theirs)} in {sum(1 for r in theirs if r.get('silent'))} of {len(theirs)} files of the world")
        lines.append(f"words lost and said            {sum(r.get('told', 0) for r in theirs)}")
        lines.append(f"words made up                  {sum(r.get('made_up', 0) for r in theirs)}")
    slowest = sorted((r for r in opened if "seconds" in r["word"]), key=lambda r: -r["word"]["seconds"])[:4]
    if slowest:
        lines.append("longest in Word                " + ", ".join(f"{r['word']['seconds']:.0f} s {r['name']}" for r in slowest))
    if hits:
        lines.append(f"damaged files                  {len(hits)}: {sum(r['code'] == 0 for r in hits)} converted, {sum(r['code'] in (1, 3, 4, 5) for r in hits)} refused, {sum(bool(r['notes']) for r in hits)} wrong")
    slow = max(results, key=lambda r: r["seconds"], default=None)
    if slow:
        big = max(results, key=lambda r: r["memory"])
        lines.append(f"slowest and largest            {slow['seconds']:.1f} s {slow['name']}, {big['memory']:.0f} MB {big['name']}")
    figures = {}
    if mine:
        sums, even = total(mine), evenly(mine)
        figures = {m: 100 * a / b for m, (a, b) in sums.items() if b}
        lines += ["", f"{'KNOWN ANSWER':14}" + "".join(f"{LABEL[m]:>7}" for m in wordcompare.MEASURES),
                  f"{'over all':14}" + "".join(f"{percent(sums.get(m)):>7}" for m in wordcompare.MEASURES),
                  f"{'mean of files':14}" + "".join(f"{even[m]:7.1f}" if m in even else " " * 7 for m in wordcompare.MEASURES)]
        old = (before or {}).get("figures", {})
        if old:
            lines.append(f"{'since the last':14}" + "".join(f"{figures[m] - old[m]:+7.1f}" if m in figures and m in old and abs(figures[m] - old[m]) >= 0.05 else " " * 7 for m in wordcompare.MEASURES))
        lines.append("")
        lines.append(f"{'':38}" + "".join(f"{LABEL[m]:>7}" for m in wordcompare.MEASURES) + "  pages   sec    MB  file")
        for r in sorted(mine, key=lambda r: r["name"]):
            asked = r.get("word") or {}
            pages = f"{pages_of(r['stem'])}>{asked['pages']}" if "pages" in asked else "REFUSE" if "error" in asked else ""
            lines.append(f"{r['name'][:37]:38}" + "".join(f"{percent(r['score'].get(m)):>7}" for m in wordcompare.MEASURES) + f"{pages:>7}{r['seconds']:6.1f}{r['memory']:6.0f}  {'WRONG' if r.get('faults') else 'fine'}")
    if theirs:
        lines += ["", f"{'FILES OF THE WORLD':42}  words  silent   said made up pictures   pages    sec    MB  file"]
        for r in sorted(theirs, key=lambda r: (-r.get("silent", 0), r["name"])):
            asked = r.get("word") or {}
            pages = f"{r['pages']}>{asked['pages']}" if "pages" in asked and "pages" in r else "REFUSE" if "error" in asked else ""
            state = "refused: " + r["refused"][:60] if r.get("refused") else "FELL" if any(k == "FELL" for k, _ in r["notes"]) else "WRONG" if r.get("faults") else "fine"
            lines.append(f"{r['name'][:41]:42}{percent(r['score'].get('words')):>7}{r.get('silent', ''):>8}{r.get('told', ''):>7}{r.get('made_up', ''):>8}{r.get('pictures', ''):>9}{pages:>10}{r['seconds']:7.1f}{r['memory']:6.0f}  {state}")
    return lines, figures


def details(results):
    lines = []
    for r in results:
        notes = [f"FILE: {f}" for f in r.get("faults", [])]
        if "error" in (r.get("word") or {}):
            notes.append(f"WORD: {r['word']['error']}")
        notes += [f"{k}: {n}" for k, n in r["notes"]] + [f"said: {said}" for said in r.get("lost", [])[:8]]
        if len(r.get("lost", [])) > 8:
            notes.append(f"said: and {len(r['lost']) - 8} more")
        if notes:
            lines += ["", f"## {r['name']}", *notes]
    return lines


def main():
    options = argparse.ArgumentParser(prog="python -m pdfqa.word", description=__doc__.split("\n")[0])
    options.add_argument("names", nargs="*", help="only the files whose name starts like this")
    options.add_argument("--program", default=str(PROGRAM), help="the pdf-spike that is judged, or `bad`; also PDFWORD_PROGRAM")
    options.add_argument("--quick", action="store_true", help="without Word, pictures, damaged files, the very long ones and the second printing")
    options.add_argument("--part", choices=("known", "world", "long", "attack"), action="append", help="only this part; each one fits in a turn of its own")
    options.add_argument("--notes", action="store_true", help="print the details too; they are always in report.txt")
    options.add_argument("--jobs", type=int, default=6)
    options.add_argument("--attacks", type=int, default=150)
    o = options.parse_args()
    if o.program != "bad" and not Path(o.program).exists():
        sys.exit(f"there is no program in {o.program}")
    began = time.time()
    chosen = lambda name: not o.names or any(name.startswith(n) for n in o.names)
    results_in = BASE / "out"
    for folder in ("tagged", "plain", "world", "attack"):
        (results_in / folder).mkdir(parents=True, exist_ok=True)
    (SHEETS / "sheets").mkdir(parents=True, exist_ok=True)
    suffix = ("-quick" if o.quick else "") + ("-" + "-".join(o.part) if o.part else "") + ("-some" if o.names else "")
    last, report = SHEETS / f"last{suffix}.json", SHEETS / f"report{suffix}.txt"
    before = json.loads(last.read_text(encoding="utf-8")) if last.exists() else None

    def write(results, when=""):
        """The report, first without Word: if that part does not end, what is known already is there."""
        lines, figures = table(results, before if not o.names else None)
        head = [f"{o.program}  {time.strftime('%H:%M')}  {time.time() - began:.0f} s {when}", *lines]
        notes = details(sorted(results, key=lambda r: (not r.get("faults"), -r.get("silent", 0), r["name"])))
        report.write_text("\n".join(head + notes) + "\n", encoding="utf-8")
        return head, notes, figures
    program = "bad" if o.program == "bad" else str(Path(o.program).resolve())
    if program != "bad":  # a copy, so that a new version can be left while this one runs
        copy = BASE / f"program-{os.getpid()}.exe"
        shutil.copy(program, copy)
        program = str(copy)
    stems = sorted(p.stem for p in CORPUS.glob("*.docx") if chosen(p.stem))
    prints(stems)
    jobs = []
    for n, stem in enumerate(stems):
        if o.quick and stem.startswith("60-") and not o.names:
            continue
        # Half of them with the tags of accessibility and half without. The whole run also does it the other way round.
        kinds = ["tagged", "plain"] if n % 2 else ["plain", "tagged"]
        jobs += [(known, program, stem, kind, results_in / kind / f"{stem}.docx") for kind in kinds[:1 if o.quick else 2]]
    parts = o.part or ["known", "world", "long", "attack"]
    long_known = lambda j: j[2].startswith("60-")
    jobs = [j for j in jobs if ("long" if long_known(j) else "known") in parts]
    if "world" in parts or "long" in parts:
        entries = [(e["name"], e["path"], e.get("password") or "", e["category"]) for e in corpus()] + [(p.name, p, "", "made for this") for p in sorted(OWN.glob("*.pdf"))]
        for name, path, password, category in entries:
            part = "long" if path.stat().st_size > 2_000_000 and category != "scan-color" else "world"
            if chosen(name) and part in parts and not (o.quick and path.stat().st_size > 1_500_000 and not o.names):
                jobs.append((world, program, name, path, password, category, results_in / "world" / f"{name}.docx"))
    if "attack" in parts and not o.quick and not o.names:
        jobs += [(attack, program, n, results_in / "attack") for n in range(o.attacks)]
    # The shortest first when they go one by one, and the longest first when several go side by side.
    size = lambda j: Path(j[3]).stat().st_size if j[0] is world else 1_500_000 if j[0] is known and j[2].startswith("60-") else 0
    jobs.sort(key=size, reverse=parts != ["long"])
    results = []
    # A turn has 8 GB. The large ones go one after another: side by side they run out, and a program without memory seems to fall.
    large = lambda j: j[0] is known and j[2].startswith("60-") or j[0] is world and (Path(j[3]).stat().st_size > 2_000_000 or j[5] == "bomb")
    with ProcessPoolExecutor(o.jobs) as pool, ProcessPoolExecutor(1) as alone:
        waiting = {(alone if large(job) else pool).submit(*job): job for job in jobs}
        for one in as_completed(waiting):
            try:
                results.append(one.result())
                if parts == ["long"]:  # it can take longer than its turn: what is known is written as it comes
                    write(results, "not finished")
            except Exception as error:
                job = waiting[one]
                print(f"the judge failed with {job[2]}: {type(error).__name__} {error}", file=sys.stderr)
                results.append(dict(name=str(job[2]), stem=str(job[2]), part=job[0].__name__, code=0, lost=[], notes=[("JUDGE", repr(error))], score={}, seconds=0, memory=0))
        converted = printed = time.time()
        if not o.quick:
            write(results, "before Word")
            in_word(results, 1 if parts == ["long"] else 4)
            printed = time.time()
            for r in results:
                if r.get("word") and "error" not in r["word"]:
                    name = re.sub(r"\W+", "-", r["name"])
                    pool.submit(sheet, r["source"], r.get("password", ""), r["printed"], SHEETS / "sheets" / f"{name}.png", f"{r['name']}: the PDF above, Word below")
    if program != "bad":
        Path(program).unlink(missing_ok=True)
    head, notes, figures = write(results, f"({converted - began:.0f} converting and comparing, {printed - converted:.0f} in Word)")
    if not o.names:
        last.write_text(json.dumps(dict(figures=figures, results=[{k: v for k, v in r.items() if k != "notes"} for r in results]), default=str), encoding="utf-8")
    print("\n".join(head + (notes if o.notes or o.names else [])))
    print(f"\nEvery fault, file by file, in {report}" + ("" if o.quick else f", and pictures in {SHEETS / 'sheets'}"))
    wrong = any(r.get("faults") or r.get("silent") or "error" in (r.get("word") or {}) or any(k in ("FELL", "FILE", "JUDGE") for k, _ in r["notes"]) for r in results)
    return int(wrong)


def prints(stems):
    """The PDFs that Word makes of the corpus, once: with the tags of accessibility and without them."""
    tasks = []
    for stem in stems:
        for kind in ("tagged", "plain"):
            target, copy = BASE / kind / f"{stem}.pdf", BASE / "docx" / f"{stem}.docx"
            if not target.exists() or not copy.exists() or copy.read_bytes() != (CORPUS / f"{stem}.docx").read_bytes():
                tasks.append((stem, copy, target, kind == "tagged"))
    if tasks:
        from .wordoffice import many
        for stem, copy, target, _ in tasks:
            copy.parent.mkdir(parents=True, exist_ok=True)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(CORPUS / f"{stem}.docx", copy)
        for (stem, *_), said in zip(tasks, many([(*t[1:], False) for t in tasks], timeout=300)):
            if not said or "error" in said:
                sys.exit(f"Word could not print {stem}: {said}")


if __name__ == "__main__":
    sys.exit(main())
