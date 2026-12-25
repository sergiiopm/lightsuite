"""How many slides of decks made by others look as in PowerPoint. The decks stay outside git.

    python fidelity.py theirs <folder> [--seconds 100]   PowerPoint's pictures of a sample, goes on where it stopped
    python fidelity.py ours <folder> <tag> [--only text]  ours, with the engine that PPTX_SPIKE says
    python fidelity.py score <folder> <tag> [<tag>...]    slides that look right, and the worst ones
    python fidelity.py sheet <folder> <tag> <out.png> <deck/slide>...   both, side by side

`<folder>` holds decks; pictures go to `<folder>/pictures`. The sample is ten slides of each deck with a fixed seed.

A pixel is wrong when none within two pixels, in the other picture, has its color; so a letter that is
a hair away counts as right. A slide looks right when under half a percent of it is wrong.
"""

import argparse
import concurrent.futures as cf
import json
import random
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from qa import SPIKE, WIDTH, spike

EACH = 10
RIGHT = 0.5
NEAR = 5
COLOR = 40
# Fonts begin to load when some text asks for them, and large pictures arrive after the page.
READY = """async () => {
  const frame = () => new Promise(requestAnimationFrame);
  await frame();
  await document.fonts.ready;
  await Promise.all([...document.querySelectorAll('image, img')].map((i) => i.decode().catch(() => 0)));
  await frame(); await frame();
}"""


def sample(folder):
    """Slides to look at, by deck. Written once, so that every measure is of the same ones."""
    file = folder / "sample.json"
    known = json.loads(file.read_text()) if file.exists() else {}
    for f in sorted(folder.glob("*.pp*")):
        if f.stem not in known and f.is_file() and not f.name.startswith("~"):
            try:
                n = sum(not l.startswith("\t") for l in spike("list", f).splitlines())
            except Exception as e:
                print(f.name, e)
                n = 0
            known[f.stem] = sorted(random.Random(f.stem).sample(range(1, n + 1), min(n, EACH)))
    file.write_text(json.dumps(known, indent=1))
    return known


def theirs(folder, seconds):
    from powerpoint import PowerPoint

    slides, end = sample(folder), time.time() + seconds
    with PowerPoint(window=True) as ppt:
        for f in sorted(folder.glob("*.pp*")):
            out = folder / "pictures" / f.stem / "theirs"
            wanted = [i for i in slides.get(f.stem, []) if not (out / f"{i}.png").exists()]
            if not wanted or (out / "refused").exists():
                continue
            if time.time() > end:
                print("more to do")
                return
            out.mkdir(parents=True, exist_ok=True)
            p = None
            try:
                p = ppt.open(f)
                size = p.PageSetup
                h = round(WIDTH * size.SlideHeight / size.SlideWidth)
                for i in wanted:
                    ppt.limited(p.Slides(i).Export, str(out / f"{i}.png"), "PNG", WIDTH, h)
                print(f.stem, len(wanted), flush=True)
            except Exception as e:
                (out / "refused").write_text(str(e))
                print(f.stem, "REFUSED", str(e)[:100], flush=True)
            finally:
                if p is not None:
                    ppt.close(p)
    print("all done")


def draw(folder, tag, names):
    """In a process of its own: Playwright is not to be shared."""
    from playwright.sync_api import sync_playwright

    slides = sample(folder)
    with sync_playwright() as play:
        browser = play.chromium.launch(channel="msedge", headless=True)
        for name in names:
            out = folder / "pictures" / name
            made = out / tag
            made.mkdir(parents=True, exist_ok=True)
            deck = next(folder.glob(f"{name}.pp*"))
            try:
                subprocess.run([str(SPIKE), "render", str(deck), str(made)], check=True, capture_output=True, timeout=100)
            except Exception as e:
                print(name, "NOT DRAWN", getattr(e, "stderr", b"")[-200:], flush=True)
                continue
            for i in slides[name]:
                goal = out / "theirs" / f"{i}.png"
                if not goal.exists():
                    continue
                w, h = Image.open(goal).size
                page = browser.new_page(viewport={"width": 1280, "height": 720})
                page.goto((made / f"{i}.html").as_uri())
                width, height = page.evaluate("[document.querySelector('section').offsetWidth, document.querySelector('section').offsetHeight]")
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate(READY)
                page.screenshot(path=str(made / f"{i}.png"))
                page.close()
                Image.open(made / f"{i}.png").convert("RGB").resize((w, h), Image.LANCZOS).save(made / f"{i}.png")
        browser.close()


def ours(folder, tag, only):
    names = [n for n, s in sample(folder).items() if s and (not only or any(o in n for o in only.split(",")))]
    jobs = [subprocess.Popen([sys.executable, __file__, "draw", str(folder), tag, *names[i::6]]) for i in range(6) if names[i::6]]
    return max(j.wait() for j in jobs)


def wrong(a, b):
    """Where the pictures differ, as true or false for each pixel."""
    x, y = (Image.open(f).convert("RGB") for f in (a, b))
    if x.size != y.size:
        y = y.resize(x.size)

    def beyond(p, q):
        low, high = (np.asarray(q.filter(k(NEAR)), dtype=np.int16) for k in (ImageFilter.MinFilter, ImageFilter.MaxFilter))
        p = np.asarray(p, dtype=np.int16)
        return ((p < low - COLOR) | (p > high + COLOR)).any(axis=2)

    return beyond(x, y) | beyond(y, x)


def share(pair):
    name, a, b = pair
    return name, round(float(wrong(a, b).mean() * 100), 3) if b.exists() else 100.0


def scores(folder, tag):
    pairs = [(f"{n}/{i}", folder / "pictures" / n / "theirs" / f"{i}.png", folder / "pictures" / n / tag / f"{i}.png") for n, s in sample(folder).items() for i in s]
    pairs = [p for p in pairs if p[1].exists()]
    with cf.ProcessPoolExecutor(8) as pool:
        return dict(pool.map(share, pairs, chunksize=8))


def score(folder, tags, worst):
    found = {t: scores(folder, t) for t in tags}
    for t, s in found.items():
        (folder / f"score-{t}.json").write_text(json.dumps(s, indent=1))
        v = sorted(s.values())
        print(f"{t}: {sum(x < RIGHT for x in v)} of {len(v)} look right; under 0.1 %: {sum(x < 0.1 for x in v)}, under 2 %: {sum(x < 2 for x in v)}, median {v[len(v) // 2]} %")
    if len(tags) > 1:
        a, b = found[tags[0]], found[tags[-1]]
        worse = sorted((k for k in a if b[k] > a[k] + 0.2), key=lambda k: a[k] - b[k])
        print("worse:", ", ".join(f"{k} {a[k]}>{b[k]}" for k in worse[:30]))
    last = found[tags[-1]]
    print("worst:", ", ".join(f"{k} {last[k]}" for k in sorted(last, key=last.get, reverse=True)[:worst]))


def sheet(folder, tag, out, which):
    """Theirs, ours and what differs, one slide per row."""
    rows = []
    for k in which:
        n, i = k.rsplit("/", 1)
        a, b = folder / "pictures" / n / "theirs" / f"{i}.png", folder / "pictures" / n / tag / f"{i}.png"
        x, y = Image.open(a).convert("RGB"), Image.open(b).convert("RGB")
        bad = wrong(a, b)
        z = np.asarray(x.convert("L").convert("RGB")) // 3 + 170
        z[bad] = (220, 0, 0)
        rows.append((f"{k}  {bad.mean() * 100:.2f} %", [x, y, Image.fromarray(z.astype(np.uint8))]))
    w = 620
    height = lambda im: round(im.height * w / im.width)
    page = Image.new("RGB", (w * 3 + 20, sum(height(r[1][0]) + 22 for r in rows)), "white")
    pen, top = ImageDraw.Draw(page), 0
    for title, images in rows:
        pen.text((4, top + 5), title + "      PowerPoint | ours | wrong", fill="black")
        for c, im in enumerate(images):
            page.paste(im.resize((w, height(im)), Image.LANCZOS), (c * (w + 10), top + 20))
        top += height(images[0]) + 22
    page.save(out)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("what", choices=["theirs", "ours", "draw", "score", "sheet"])
    p.add_argument("folder", type=Path)
    p.add_argument("rest", nargs="*")
    p.add_argument("--seconds", type=int, default=100)
    p.add_argument("--only")
    p.add_argument("--worst", type=int, default=40)
    a = p.parse_args()
    if a.what == "theirs":
        theirs(a.folder, a.seconds)
    elif a.what == "ours":
        sys.exit(ours(a.folder, a.rest[0], a.only))
    elif a.what == "draw":
        draw(a.folder, a.rest[0], a.rest[1:])
    elif a.what == "score":
        score(a.folder, a.rest, a.worst)
    else:
        sheet(a.folder, a.rest[0], a.rest[1], a.rest[2:])
