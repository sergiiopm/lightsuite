"""Puts the pages of the annex through a scanner that does not exist: paper, half a degree, uneven light, grain, JPEG.
Every page is made at 300 dpi and its weight at quality 85 is printed, for `KB` in src/docs.js. Only page 3 goes whole into the
mockups. The others are made smaller, or each file would weigh 9 MB.
python paper.py <folder with s*.png and v*.png> <folder for the pictures>"""
import io, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
src, out = Path(sys.argv[1]), Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
WHOLE, FINE = 3, {2, 8}
ANGLE = [.5, -.55, .4, -.3, .6, .35, -.5, .7, -.4, .45, -.6, .3]
def noise(rng, h, w, cell):
    small = rng.random((h // cell + 3, w // cell + 3)).astype("float32")
    return np.asarray(Image.fromarray(small).resize((w, h), Image.BICUBIC))
def scan(n):
    rng = np.random.default_rng(100 + n)
    im = Image.open(src / f"s{n}.png").convert("RGB").filter(ImageFilter.GaussianBlur(.8))
    w, h = im.size
    paper = np.array([249, 246, 238], "float32") + rng.uniform(-3, 3)
    a = np.asarray(im, "float32") / 255 * paper
    a += ((noise(rng, h, w, 3) - .5) * 5 + (noise(rng, h, w, 60) - .5) * 5)[..., None]          # fibre and stains
    im = Image.fromarray(a.clip(0, 255).astype("uint8")).rotate(ANGLE[n - 1], Image.BICUBIC, fillcolor=(196, 194, 188), translate=(int(rng.integers(-5, 6)), int(rng.integers(-5, 6))))
    a = np.asarray(im, "float32")
    x, y = np.meshgrid(np.linspace(0, 1, w, dtype="float32"), np.linspace(0, 1, h, dtype="float32"))
    light = 1.015 - .05 * x * (1 if n % 2 else -1) - .035 * y - .10 * np.exp(-x * 26) - .05 * np.exp(-(1 - y) * 34)   # the lid does not close at the spine
    a = a * light[..., None] + rng.normal(0, 2.6 if n in FINE else 1.9, (h, w, 1)).astype("float32")
    im = Image.fromarray(a.clip(0, 255).astype("uint8"))
    whole = io.BytesIO(); im.save(whole, "JPEG", quality=85, optimize=True, progressive=True, subsampling=2); print(n, whole.tell() // 1000, "KB")
    if n == WHOLE: return (out / f"a{n}.jpg").write_bytes(whole.getvalue())
    im = im.resize((1654, 2339) if n in FINE else (1240, 1754), Image.LANCZOS)
    im.save(out / f"a{n}.jpg", quality=(74 if n == 8 else 80) if n in FINE else 66, optimize=True, progressive=True, subsampling=2)
with ThreadPoolExecutor(4) as pool: list(pool.map(scan, range(1, 13)))
for name, v, size in (("plaza", 0, (1240, 875)), ("nave", 1, (1240, 545)), ("canalon", 2, (1240, 545))):
    im = Image.open(src / f"v{v}.png").convert("RGB"); w, h = im.size; k = size[1] / size[0]
    cw = min(w, int(h / k)); ch = int(cw * k); left = (w - cw) // 2; top = int((h - ch) * .55); im = im.crop((left, top, left + cw, top + ch)).resize(size, Image.LANCZOS)
    a = np.asarray(im, "float32") + np.random.default_rng(v).normal(0, 2.2, (size[1], size[0], 1)); Image.fromarray(a.clip(0, 255).astype("uint8")).save(out / f"{name}.jpg", quality=74, optimize=True, progressive=True)
