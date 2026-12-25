"""Do PDFium, pdf.js and hayro draw the same? Three engines, so that the one that differs stands out.

Edges are softened differently by each one, so pictures are compared by squares of 8 pixels: a square
differs when its mean gray is more than 32 of 255 apart. Sheets of the worst pages go to out/fidelity.
"""
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from .draw import draw
from .paths import NODE, OUT, REPO, TOOL, corpus, headless

HAYRO = REPO / "crates" / "pdf" / "target" / "release" / "examples" / "hayro_draw.exe"
FOLDER = OUT / "fidelity"
SQUARE = 8


def squares(gray):
    h, w = (v // SQUARE * SQUARE for v in gray.shape)
    return gray[:h, :w].reshape(h // SQUARE, SQUARE, w // SQUARE, SQUARE).mean((1, 3))


def gap(a, b):
    """Percent of squares that differ. 100 when only one engine drew the page."""
    if a is None or b is None:
        return 0.0 if a is b else 100.0
    if abs(a.shape[0] - b.shape[0]) > 2 or abs(a.shape[1] - b.shape[1]) > 2:
        return 100.0
    x, y = squares(a), squares(b)
    h, w = min(x.shape[0], y.shape[0]), min(x.shape[1], y.shape[1])
    return float((np.abs(x[:h, :w] - y[:h, :w]) > 32).mean() * 100) if h and w else 0.0


def load(path):
    if not path.exists():
        return None
    with Image.open(path) as picture:
        return np.asarray(picture.convert("RGB"), np.float32).mean(-1)


def main():
    import pikepdf
    jobs = []
    for e in corpus():
        if e["category"] == "bomb" or e["path"].stat().st_size > 20_000_000 or (sys.argv[1:] and not e["name"].startswith(tuple(sys.argv[1:]))):
            continue
        try:
            with pikepdf.open(e["path"], password=e.get("password") or "") as pdf:
                n = len(pdf.pages)
        except Exception:  # noqa: BLE001 damaged on purpose, or an old password
            n = 1
        jobs.append(dict(name=e["name"], path=str(e["path"]), password=e.get("password"), pages=sorted({0, n // 2, n - 1}), out=str(FOLDER / "pdfjs" / e["name"])))
    FOLDER.mkdir(parents=True, exist_ok=True)

    def browser(part):
        list_ = FOLDER / f"jobs{part}.json"
        list_.write_text(json.dumps(jobs[part::4]), encoding="utf-8")
        done = subprocess.run(["node", str(TOOL / "js" / "browser.mjs"), str(NODE), headless(), "draw", "1", str(list_)], capture_output=True, text=True, encoding="utf-8")
        if done.returncode:
            print(done.stderr[-500:])
        return [json.loads(line) for line in done.stdout.splitlines() if line.startswith("{")]

    def rust(job):
        try:
            subprocess.run([str(HAYRO), job["path"], str(FOLDER / "hayro" / job["name"]), "1", ",".join(map(str, job["pages"])), job["password"] or ""], capture_output=True, timeout=60)
        except subprocess.TimeoutExpired:
            print("hayro does not finish:", job["name"])

    with ThreadPoolExecutor(4) as pool:
        said = sum(pool.map(browser, range(4)), [])
    for line in said:
        if "error" in line:
            print("pdf.js:", line["name"], line["error"])
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(rust, jobs))
    from pathlib import Path
    rows = []
    for job in jobs:
        ours = draw(Path(job["path"]), job["pages"], job["password"] or "")
        for number, a in zip(job["pages"], ours):
            b, c = load(FOLDER / "pdfjs" / job["name"] / f"{number}.png"), load(FOLDER / "hayro" / job["name"] / f"{number}.png")
            rows.append((job["name"], number, gap(a, b), gap(a, c), gap(b, c)))
            if max(rows[-1][2:]) > 1:
                shown = [np.full((100, 100), 128, np.float32) if x is None else x for x in (a, b, c)]
                sheet = np.full((max(x.shape[0] for x in shown), sum(x.shape[1] + 10 for x in shown)), 90, np.float32)
                left = 0
                for x in shown:
                    sheet[:x.shape[0], left:left + x.shape[1]] = x
                    left += x.shape[1] + 10
                Image.fromarray(sheet.astype(np.uint8)).save(FOLDER / f"{job['name']}-{number}.png")
    print(f"{'file':44} page  PDFium/pdf.js  PDFium/hayro  pdf.js/hayro")
    for name, number, *gaps in sorted(rows, key=lambda r: -max(r[2:])):
        if max(gaps) > 1:
            print(f"{name:44} {number + 1:4}  " + "  ".join(f"{g:12.1f}" for g in gaps))
    # The engine that differs from two that agree is the one that is alone.
    alone = dict(PDFium=0, pdfjs=0, hayro=0)
    for _, _, ab, ac, bc in rows:
        for who, near, far in (("hayro", ab, (ac, bc)), ("pdfjs", ac, (ab, bc)), ("PDFium", bc, (ab, ac))):
            alone[who] += near <= 1 and min(far) > 1
    print(f"\n{len(rows)} pages of {len(jobs)} files; the three agree on {sum(max(r[2:]) <= 1 for r in rows)}. Alone against the other two: {alone}")


if __name__ == "__main__":
    main()
