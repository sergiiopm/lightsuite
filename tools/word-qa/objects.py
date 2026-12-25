"""How many objects of documents, such as charts, SmartArt and shapes, look as in Word. The documents stay outside git.

    python objects.py theirs <folder>              a page for each object, and Word's picture of it
    python objects.py ours <folder> <tag>          ours, with the example `objects` of crates/docx
    python objects.py score <folder> <tag>...      objects that look right, and the worst ones
    python objects.py sheet <folder> <tag> <out.png> <document/object>...

`theirs` needs Word and the packages of requirements.txt; the rest needs numpy, Pillow and Playwright.

To compare the object and not where Word puts it, `theirs` makes a document with each object alone on a page of its size,
`<folder>/alone/<document>.docx`, and `ours` draws the objects of that one. A pixel is wrong when none within two
pixels, in the other picture, has its color. An object looks right when under one percent of it is wrong.
"""

import argparse
import copy
import io
import json
import re
import subprocess
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
CRATE = HERE.parents[1] / "crates/docx"
EXAMPLE = next((p for p in (CRATE.parent / "pptx/target/release/examples/objects.exe", CRATE / "target/release/examples/objects.exe") if p.exists()), None)
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
WP = "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}"
WP14 = "{http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
V = "{urn:schemas-microsoft-com:vml}"
# Around each object, in points. The example leaves the same.
MARGIN = 54
SCALE = 2
RIGHT = 1.0
NEAR = 5
COLOR = 40
MOST = 40


def points(text):
    """A length of VML, in points."""
    m = re.fullmatch(r"\s*(-?[\d.]+)\s*(pt|in|cm|mm|px|pc)?\s*", text or "")
    unit = {"pt": 1, "in": 72, "cm": 72 / 2.54, "mm": 72 / 25.4, "px": 0.75, "pc": 12, None: 0.75}
    return float(m[1]) * unit[m[2]] if m else None


def styled(shape):
    pairs = (p.split(":", 1) for p in (shape.get("style") or "").split(";") if ":" in p)
    return {k.strip().lower(): v.strip() for k, v in pairs}


def isolate(source, out):
    """Each object of `source` alone on its page. Returns its size in points."""
    from lxml import etree

    archive = zipfile.ZipFile(source)
    root = etree.fromstring(archive.read("word/document.xml"))
    body = root.find(W + "body")
    types = {t.get("id"): t for t in root.iter(V + "shapetype")}
    pages, sizes = [], []
    for node in root.iter(W + "drawing", W + "pict", W + "object", MC + "AlternateContent"):
        if any(a.tag in (W + "drawing", W + "pict", W + "object", MC + "AlternateContent") for a in node.iterancestors()):
            continue
        node = copy.deepcopy(node)
        node.tail = None
        size = None
        for frame in list(node.iter(WP + "inline", WP + "anchor")):
            if any(a.tag in (WP + "inline", WP + "anchor") for a in frame.iterancestors()):
                continue
            if any(d.get("uri", "").endswith("/picture") for d in frame.iter(A + "graphicData")) and frame.find(f".//{A}graphicData").get("uri").endswith("/picture"):
                break
            extent = frame.find(WP + "extent")
            size = [int(extent.get(n)) / 12700 for n in ("cx", "cy")]
            alone(frame)
        else:
            shape = next((s for s in node.iter() if isinstance(s.tag, str) and s.tag.startswith(V) and s.tag != V + "shapetype"), None)
            if size is None and shape is not None:
                if shape.get("{urn:schemas-microsoft-com:office:office}hr"):
                    continue
                size = place(shape)
            for s in list(node.iter(V + "shape")):
                kind = types.get((s.get("type") or "").lstrip("#"))
                if kind is not None and not any(t.get("id") == kind.get("id") for t in node.iter(V + "shapetype")):
                    s.addprevious(copy.deepcopy(kind))
        if not size or not all(2 <= v <= 1400 for v in size) or len(pages) >= MOST:
            continue
        pages.append(node)
        sizes.append(size)
    if not pages:
        return []
    for child in list(body):
        body.remove(child)
    for i, (node, size) in enumerate(zip(pages, sizes)):
        p = etree.SubElement(body, W + "p")
        props = etree.SubElement(p, W + "pPr")
        etree.SubElement(props, W + "spacing", {W + "before": "0", W + "after": "0", W + "line": "20", W + "lineRule": "atLeast"})
        etree.SubElement(props, W + "ind", {W + "left": "0", W + "right": "0", W + "firstLine": "0"})
        etree.SubElement(props, W + "jc", {W + "val": "left"})
        run = etree.SubElement(p, W + "r")
        etree.SubElement(etree.SubElement(run, W + "rPr"), W + "sz", {W + "val": "2"})
        run.append(node)
        section = etree.SubElement(body if i + 1 == len(pages) else props, W + "sectPr")
        etree.SubElement(section, W + "type", {W + "val": "nextPage"})
        w, h = (max(144, round((v + 2 * MARGIN) * 20 / 15) * 15 / 20) for v in size)
        etree.SubElement(section, W + "pgSz", {W + "w": str(round(w * 20)), W + "h": str(round(h * 20))})
        edge = str(MARGIN * 20)
        # Room for the paragraph, whatever the size.
        etree.SubElement(section, W + "pgMar", {W + "top": edge, W + "right": "0", W + "bottom": "0", W + "left": edge, W + "header": "0", W + "footer": "0", W + "gutter": "0"})
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as new:
        for item in archive.infolist():
            data = archive.read(item)
            if item.filename == "word/document.xml":
                data = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
            elif item.filename == "word/settings.xml":
                data = re.sub(rb"<w:(evenAndOddHeaders|mirrorMargins|gutterAtTop|attachedTemplate|trackRevisions|documentProtection|mailMerge)\b[^>]*/>", b"", data)
            new.writestr(item.filename, data)
    return sizes


def alone(frame):
    """Fixed on the page, at the margin."""
    from lxml import etree

    for gone in [WP + "simplePos", WP + "positionH", WP + "positionV", WP14 + "sizeRelH", WP14 + "sizeRelV"] + [WP + n for n in ("wrapNone", "wrapSquare", "wrapTight", "wrapThrough", "wrapTopAndBottom")]:
        for e in frame.findall(gone):
            frame.remove(e)
    frame.tag = WP + "anchor"
    for name in list(frame.attrib):
        if not name.startswith("{"):
            del frame.attrib[name]
    for name, value in {"distT": "0", "distB": "0", "distL": "0", "distR": "0", "simplePos": "0", "relativeHeight": "1", "behindDoc": "0", "locked": "0", "layoutInCell": "1", "allowOverlap": "1"}.items():
        frame.set(name, value)
    first = [etree.Element(WP + "simplePos", x="0", y="0")]
    for name in ("positionH", "positionV"):
        e = etree.Element(WP + name, relativeFrom="page")
        etree.SubElement(e, WP + "posOffset").text = str(MARGIN * 12700)
        first.append(e)
    for i, e in enumerate(first):
        frame.insert(i, e)
    after = frame.find(WP + "effectExtent")
    (after if after is not None else frame.find(WP + "extent")).addnext(etree.Element(WP + "wrapNone"))


def place(shape):
    style = styled(shape)
    if shape.tag == V + "line":
        ends = [[points(v) for v in (shape.get(n) or "0,0").split(",")] for n in ("from", "to")]
        if any(v is None for e in ends for v in e):
            return None
        left, top = (min(ends[0][i], ends[1][i]) for i in (0, 1))
        size = [abs(ends[0][i] - ends[1][i]) for i in (0, 1)]
        for name, e in zip(("from", "to"), ends):
            shape.set(name, f"{e[0] - left}pt,{e[1] - top}pt")
        style |= {"margin-left": f"{MARGIN}pt", "margin-top": f"{MARGIN}pt"}
        size = [max(v, 2) for v in size]
    else:
        size = [points(style.get(n)) for n in ("width", "height")]
        if None in size:
            return None
        if style.get("position") != "absolute" and shape.getparent().tag == W + "object":
            return size
        style |= {"margin-left": f"{MARGIN}pt", "margin-top": f"{MARGIN}pt"}
        for name in ("left", "top"):
            style.pop(name, None)
    for name in list(style):
        if name.startswith("mso-position") or name.startswith("mso-width") or name.startswith("mso-height") or name.startswith("mso-left") or name.startswith("mso-top"):
            del style[name]
    style |= {"position": "absolute", "mso-position-horizontal-relative": "page", "mso-position-vertical-relative": "page"}
    shape.set("style", ";".join(f"{k}:{v}" for k, v in style.items()))
    return size


def documents(folder, only=""):
    return [f for f in sorted(folder.glob("*.docx")) if only in f.name and not f.name.startswith("~")]


def theirs(folder, only):
    import pypdfium2

    from wordqa.wordapp import WORK_DIR, Word

    todo = []
    known_file = folder / "alone/sizes.json"
    known = json.loads(known_file.read_text()) if known_file.exists() else {}
    for f in documents(folder, only):
        if f.stem in known:
            continue
        try:
            known[f.stem] = isolate(f, folder / "alone" / f.name)
        except Exception as e:
            print(f.name, "cannot be read:", type(e).__name__, str(e)[:80])
            continue
        if known[f.stem]:
            todo.append(f)
    if todo:
        word = Word()
        # Word only closes by itself the documents that are here.
        mine = WORK_DIR / "objects"
        mine.mkdir(parents=True, exist_ok=True)
        try:
            for f in todo:
                file, pdf = mine / f"{f.stem}.docx", mine / f"{f.stem}.pdf"
                file.write_bytes((folder / "alone" / f.name).read_bytes())
                try:
                    doc = word.open(file)
                    doc.ExportAsFixedFormat(str(pdf), 17, OptimizeFor=0)
                    doc.Close(0)
                    draw(pdf, folder / "pictures" / f.stem / "theirs", known[f.stem])
                except Exception as e:
                    print(f.name, "Word:", str(e)[:120])
                    known.pop(f.stem)
                    word.close_all()
                file.unlink(missing_ok=True)
                pdf.unlink(missing_ok=True)
        finally:
            word.quit()
    known_file.parent.mkdir(exist_ok=True)
    known_file.write_text(json.dumps(known))
    print(len(todo), "documents,", sum(len(known.get(f.stem, [])) for f in todo), "objects")


def draw(pdf, out, sizes):
    import pypdfium2

    document = pypdfium2.PdfDocument(pdf)
    if len(document) != len(sizes):
        print(pdf.stem, f"{len(document)} pages for {len(sizes)} objects")
    out.mkdir(parents=True, exist_ok=True)
    for i in range(min(len(document), len(sizes))):
        document[i].render(scale=SCALE * 96 / 72).to_pil().convert("RGB").save(out / f"{i + 1}.png")
    document.close()


def ours(folder, tag, only):
    from playwright.sync_api import sync_playwright

    from PIL import Image

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        page = browser.new_page(device_scale_factor=SCALE)
        for f in documents(folder / "alone", only):
            made = folder / "pictures" / f.stem / tag
            made.mkdir(parents=True, exist_ok=True)
            for old in made.glob("*"):
                old.unlink()
            run = subprocess.run([EXAMPLE, f, made], capture_output=True, text=True, encoding="utf-8")
            if run.returncode:
                print(f.name, run.stderr[-300:])
                continue
            for html in made.glob("*.html"):
                theirs = folder / "pictures" / f.stem / "theirs" / f"{html.stem}.png"
                if not theirs.exists():
                    continue
                w, h = Image.open(theirs).size
                page.set_viewport_size({"width": -(-w // SCALE), "height": -(-h // SCALE)})
                page.goto(html.as_uri())
                page.evaluate("async () => { await document.fonts.ready; await Promise.all([...document.querySelectorAll('image, img')].map((i) => i.decode().catch(() => 0))); }")
                page.screenshot(path=made / f"{html.stem}.png")
        browser.close()


def wrong(a, b):
    """Percent of the object that is wrong, and where."""
    import numpy as np
    from PIL import ImageFilter

    w, h = min(a.width, b.width), min(a.height, b.height)
    # Thin lines fall on one row of pixels or on two, as each program likes.
    a, b = (i.crop((0, 0, w, h)).filter(ImageFilter.BoxBlur(1)) for i in (a, b))
    bad = np.zeros((h, w), bool)
    for one, other in ((a, b), (b, a)):
        low = np.asarray(other.filter(ImageFilter.MinFilter(NEAR)), int)
        high = np.asarray(other.filter(ImageFilter.MaxFilter(NEAR)), int)
        x = np.asarray(one, int)
        bad |= (np.maximum(low - x, x - high).max(2) > COLOR)
    edge = MARGIN * SCALE * 96 / 72
    area = max((w - 2 * edge) * (h - 2 * edge), 1)
    return 100 * bad.sum() / area, bad


def compare(folder, tag, only):
    pairs = {}
    for f in documents(folder / "alone", only):
        base = folder / "pictures" / f.stem
        for theirs in sorted((base / "theirs").glob("*.png"), key=lambda p: int(p.stem)):
            pairs[f"{f.stem}/{theirs.stem}"] = (theirs, base / tag / theirs.name)
    with ProcessPoolExecutor(4) as pool:
        return dict(zip(pairs, pool.map(measured, pairs.values(), chunksize=4)))


def measured(pair):
    from PIL import Image

    theirs, mine = pair
    return wrong(Image.open(theirs), Image.open(mine).convert("RGB"))[0] if mine.exists() else None


def score(folder, tags, only, worst):
    for tag in tags:
        found = compare(folder, tag, only)
        good = sum(v is not None and v < RIGHT for v in found.values())
        print(f"{tag}: {good} of {len(found)} look right, {sum(v is None for v in found.values())} not drawn")
        for name, v in sorted(found.items(), key=lambda i: -(i[1] if i[1] is not None else 1000))[:worst]:
            if v is None or v >= RIGHT:
                print(f"  {'none' if v is None else f'{v:6.2f}'}  {name}")


def sheet(folder, tag, out, names):
    from PIL import Image, ImageDraw

    rows = []
    for name in names:
        stem, number = name.rsplit("/", 1)
        base = folder / "pictures" / stem
        a = Image.open(base / "theirs" / f"{number}.png").convert("RGB")
        mine = base / tag / f"{number}.png"
        b = Image.open(mine).convert("RGB") if mine.exists() else Image.new("RGB", a.size, "#ddd")
        c = a.copy()
        if mine.exists():
            import numpy as np

            _, bad = wrong(a, b)
            x = np.asarray(b.crop((0, 0, bad.shape[1], bad.shape[0])), float) * 0.3 + 178
            x[bad] = (255, 0, 0)
            c = Image.fromarray(x.astype("uint8"))
        row = Image.new("RGB", (a.width * 3 + 20, a.height + 24), "white")
        for i, one in enumerate((a, b, c)):
            row.paste(one, (i * (a.width + 10), 24))
        ImageDraw.Draw(row).text((4, 6), f"{name}    Word | ours | wrong", fill="black")
        most = 1500
        rows.append(row if row.width <= most else row.resize((most, row.height * most // row.width)))
    whole = Image.new("RGB", (max(r.width for r in rows), sum(r.height for r in rows)), "white")
    y = 0
    for r in rows:
        whole.paste(r, (0, y))
        y += r.height
    whole.save(out)


if __name__ == "__main__":
    ask = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ask.add_argument("what", choices=["theirs", "ours", "score", "sheet"])
    ask.add_argument("folder", type=Path)
    ask.add_argument("rest", nargs="*")
    ask.add_argument("--only", default="")
    ask.add_argument("--worst", type=int, default=20)
    a = ask.parse_args()
    folder = a.folder.resolve()
    if a.what == "theirs":
        theirs(folder, a.only)
    elif a.what == "ours":
        ours(folder, a.rest[0], a.only)
    elif a.what == "score":
        score(folder, a.rest, a.only, a.worst)
    else:
        sheet(folder, a.rest[0], a.rest[1], a.rest[2:])
