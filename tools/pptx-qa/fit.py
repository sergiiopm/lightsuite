"""How PowerPoint shrinks a text that does not fit, over many boxes.

    python hidden.py fit.py make [count]    boxes with PowerPoint, to .work/fit/fit.pptx and fit.json

Each slide has one box with autofit on. PowerPoint writes the scale it chose in
the file; `fit.mjs` then asks our own fitting for the same boxes and compares.
"""

import json
import random
import sys
import zipfile
import re
from pathlib import Path

from powerpoint import PowerPoint

OUT = Path(__file__).parent / ".work" / "fit"
WORDS = (
    "mercado plaza puesto tarde cliente reforma presupuesto sombra mesa compra horario equipo entrega semana "
    "a de la con sin para que y o en un una por mas menos calendario responsable comunicacion iluminacion "
    "marquesina propuesta visita mañana número objetivo resultado inversion plazo"
).split()
FONTS = ["Calibri", "Arial", "Franklin Gothic Medium", "Georgia"]


def sentence(rng, n):
    s = " ".join(rng.choice(WORDS) for _ in range(n))
    return s[0].upper() + s[1:]


def make(count):
    rng = random.Random(7)
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "fit.pptx"
    cases = []
    import time; at = time.time()
    with PowerPoint(window=True) as pp:
        p = pp.new()
        p.PageSetup.SlideWidth, p.PageSetup.SlideHeight = 960, 540
        blank = p.SlideMaster.CustomLayouts(7)
        for i in range(count):
            s = p.Slides.AddSlide(i + 1, blank)
            p.Windows(1).View.GotoSlide(i + 1)
            w, h = rng.randrange(180, 820, 10), rng.randrange(60, 460, 10)
            size = rng.choice([14, 16, 18, 20, 24, 28, 32, 40, 48, 60])
            lines = rng.choice([1, 1, 2, 3, 4, 5, 6, 8, 10])
            texts = [sentence(rng, rng.randrange(1, 16)) for _ in range(lines)]
            c = {
                "font": rng.choice(FONTS), "size": size, "w": w, "h": h, "spacing": rng.choice([0.9, 1.0, 1.0, 1.1]),
                "before": rng.choice([0, 0, 6, 10]), "lines": texts,
            }
            box = s.Shapes.AddTextbox(1, 40, 20, w, h)
            tf = box.TextFrame2
            tf.WordWrap = True
            tf.AutoSize = 0
            box.Height = h
            t = tf.TextRange
            t.Text = "\r".join(texts)
            t.Font.Name = c["font"]
            t.Font.Size = size
            t.ParagraphFormat.SpaceWithin = c["spacing"]
            t.ParagraphFormat.SpaceBefore = c["before"]
            c["full"] = t.BoundHeight; c["wide"] = t.BoundWidth
            tf.AutoSize = 2
            c["shrunk"] = t.BoundHeight
            c["shownSize"] = t.Font.Size
            cases.append(c)
        pp.limited(p.SaveAs, str(path))
        pp.close(p); print("seconds", round(time.time() - at, 1))
    z = zipfile.ZipFile(path)
    for i, c in enumerate(cases):
        xml = z.read(f"ppt/slides/slide{i + 1}.xml").decode()
        m = re.search(r"<a:normAutofit([^>]*)/>", xml)
        get = lambda n, d: int(re.search(n + r'="(\d+)"', m[1])[1]) if m and n in m[1] else d
        c["scale"], c["less"] = get("fontScale", 100000), get("lnSpcReduction", 0)
        c["auto"] = bool(m)
    (OUT / "fit.json").write_text(json.dumps(cases, ensure_ascii=False, indent=1), encoding="utf-8")
    from collections import Counter

    for k, n in sorted(Counter((c["auto"], c["scale"], c["less"]) for c in cases).items(), reverse=True):
        print(n, k)


if __name__ == "__main__":
    make(int(sys.argv[2]) if len(sys.argv) > 2 else 24)
