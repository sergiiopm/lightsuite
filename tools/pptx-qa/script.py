"""Judges the script that `pptx-spike script` reads from decks made by others.

    python script.py stats <decks...>                       automatic verdicts
    python script.py sheet <folder> [--n 60] [--seed 1] <decks...>
        picture of random slides next to their script, without the verdict, which
        goes to verdicts.json for comparing after judging by eye
    python script.py back <folder> <decks...>
        types lines back, and lets PowerPoint measure what happens to the slide
"""

import argparse
import collections
import concurrent.futures as cf
import json
import random
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from qa import WIDTH, spike


def read(path):
    slides = []
    for row in spike("script", path).split("\n"):
        f = row.rstrip("\r").split("\t")
        if f[0] == "slide":
            slides.append(dict(verdict=f[2], why=f[3], title=None, lines=[], things=[], notes=""))
        elif f[0] == "title":
            slides[-1]["title"] = (f[1], f[2])
        elif f[0] == "line":
            slides[-1]["lines"].append((f[1], int(f[2]), "\t".join(f[3:])))
        elif f[0] == "thing":
            slides[-1]["things"].append(f[1])
        elif f[0] == "notes":
            slides[-1]["notes"] = f[1]
    return slides


def read_all(files):
    def one(f):
        try:
            return f, read(f)
        except Exception as e:
            print(f"{f.name}: {str(e)[:100]}")
            return f, []

    with cf.ThreadPoolExecutor(6) as pool:
        return {f: s for f, s in pool.map(one, files) if s}


def share(c):
    n = sum(c.values())
    return ", ".join(f"{k} {c[k]} ({100 * c[k] / n:.0f} %)" for k in ("Good", "Acceptable", "Poor")) if n else "none"


def stats(files):
    decks = read_all(files)
    total, groups, reasons, even = collections.Counter(), {}, collections.Counter(), collections.Counter()
    for f, slides in decks.items():
        c = collections.Counter(s["verdict"] for s in slides)
        total += c
        groups.setdefault(re.sub(r"-\d+$", "", f.stem), collections.Counter()).update(c)
        for k in c:
            even[k] += c[k] / len(slides)
        for s in slides:
            reasons.update((s["verdict"], re.sub(r"\d+", "N", w)) for w in s["why"].split("; ") if w)
        print(f"{f.stem:24} {len(slides):4} slides  {share(c)}")
    print()
    for g, c in groups.items():
        print(f"{g:24} {share(c)}")
    slides = [s for x in decks.values() for s in x]
    print(f"\nall slides of {len(decks)} decks, {len(slides)}: {share(total)}")
    print("each deck counting the same:", ", ".join(f"{k} {100 * v / len(decks):.0f} %" for k, v in even.items()))
    usable = sum(sum(s["verdict"] != "Poor" for s in x) >= 0.9 * len(x) for x in decks.values())
    mostly = sum(sum(s["verdict"] == "Good" for s in x) >= 0.5 * len(x) for x in decks.values())
    print(f"decks with 9 of 10 slides not poor: {usable}; with half of them good: {mostly}")
    print("with notes", sum(bool(s["notes"]) for s in slides))
    for (v, w), n in reasons.most_common():
        print(f"{n:5} {v:10} {w}")


def wrap(draw, text, font, width):
    line = ""
    for w in text.split():
        if draw.textlength(f"{line} {w}", font=font) > width and line:
            yield line
            line = w
        else:
            line = f"{line} {w}".strip()
    yield line


def card(picture, slide, label):
    im = Image.new("RGB", (1500, 560), "white")
    pic = Image.open(picture).convert("RGB")
    pic.thumbnail((800, 520))
    im.paste(pic, (0, 30))
    d = ImageDraw.Draw(im)
    fonts = {b: ImageFont.truetype(f"C:/Windows/Fonts/segoeui{'b' if b else ''}.ttf", 15) for b in (0, 1)}
    d.text((4, 4), label, font=fonts[1], fill="red")
    y = 6
    rows = [(0, 1, slide["title"][1] if slide["title"] else "[no title]")]
    rows += [(1 + n, 0, "- " + t) for _, n, t in slide["lines"]] + [(0, 0, f"[{t}]") for t in slide["things"]]
    for level, bold, text in rows:
        for piece in wrap(d, text, fonts[bold], 670 - 22 * level):
            if y > 535:
                d.text((1400, 540), "goes on", font=fonts[1], fill="red")
                break
            d.text((815 + 22 * level, y), piece, font=fonts[bold], fill="black")
            y += 19
    d.line((0, 559, 1500, 559), fill="gray")
    return im


def sheet(folder, files, n, seed):
    from powerpoint import PowerPoint

    folder.mkdir(parents=True, exist_ok=True)
    decks = read_all(files)
    # A deck first and then a slide, so long decks do not fill the sample.
    rng = random.Random(seed)
    names = sorted(decks)
    rng.shuffle(names)
    picked = []
    while len(picked) < n:
        for f in names:
            rest = [i for i in range(len(decks[f])) if (f, i) not in picked]
            if rest and len(picked) < n:
                picked.append((f, rng.choice(rest)))
    picked.sort()
    with PowerPoint(120) as ppt:
        for f in sorted({f for f, _ in picked}):
            for repair in (False, True):
                try:
                    p = ppt.open(f, repair=repair)
                    break
                except Exception as e:
                    print(f.name, "refused", str(e)[:80])
            else:
                continue
            h = round(WIDTH * p.PageSetup.SlideHeight / p.PageSetup.SlideWidth)
            for g, i in picked:
                if g == f:
                    ppt.limited(p.Slides(i + 1).Export, str(folder / f"{f.stem}-{i + 1}.png"), "PNG", WIDTH, h)
            ppt.close(p)
    cards, answers = [], {}
    for f, i in picked:
        picture = folder / f"{f.stem}-{i + 1}.png"
        if picture.exists():
            cards.append(card(picture, decks[f][i], f"{len(cards) + 1}. {f.stem} slide {i + 1}"))
            answers[f"{len(cards)}"] = [f.stem, i + 1, decks[f][i]["verdict"], decks[f][i]["why"]]
    for k in range(0, len(cards), 3):
        page = Image.new("RGB", (1500, 560 * len(cards[k : k + 3])), "white")
        for j, c in enumerate(cards[k : k + 3]):
            page.paste(c, (0, 560 * j))
        page.save(folder / f"sheet-{k // 3 + 1:02}.png")
    (folder / "verdicts.json").write_text(json.dumps(answers, indent=1), encoding="utf8")
    print(len(cards), "slides in", folder)


def view(slide, i, touch):
    """What a slide holds by shape, after PowerPoint works out sizes again."""
    out = {}
    for x in slide.Shapes:
        try:
            inside = list(x.GroupItems) if x.Type == 6 else []
        except Exception:
            inside = []
        for y in inside or [x]:
            v = dict(at=(y.Left, y.Top, y.Left + y.Width, y.Top + y.Height), text=None)
            try:
                v["thing"] = y.Type in (3, 7, 13, 16, 19) or y.Type == 14 and not y.HasTextFrame
                v["drawn"] = bool(y.Fill.Visible or y.Line.Visible)
            except Exception:
                v.update(thing=True, drawn=False)
            key = str(y.Id)
            n = sum(k.split("#")[0] == key for k in out)
            key = f"{key}#{n + 1}"
            try:
                has = y.HasTextFrame and y.TextFrame.HasText
            except Exception:
                has = False
            if has:
                f = y.TextFrame2
                if key == touch and f.AutoSize in (1, 2):
                    kind, f.AutoSize = f.AutoSize, 0
                    f.AutoSize = kind
                r = f.TextRange
                v.update(at=(y.Left, y.Top, y.Left + y.Width, y.Top + y.Height), fit=f.AutoSize)
                v.update(text=(r.BoundLeft, r.BoundTop, r.BoundLeft + r.BoundWidth, r.BoundTop + r.BoundHeight), size=r.Font.Size)
                if key == touch:
                    v["looks"] = []
                    old = y.TextFrame.TextRange
                    for j in range(1, old.Paragraphs().Count + 1):
                        p = old.Paragraphs(j)
                        q = p.Characters(1, 1).Font
                        v["looks"].append((p.Text.strip("\r\n"), q.Name, q.Size, q.Bold, q.Italic, q.Color.RGB, p.IndentLevel))
            out[key] = v
    return out


def meets(a, b, slack=3):
    return a and b and min(a[2], b[2]) - max(a[0], b[0]) > slack and min(a[3], b[3]) - max(a[1], b[1]) > slack


SMALL = "longer than its box, which is not drawn"


def judge(kind, before, now, shape, paragraph, width, height):
    """What typing broke, as a set of names. The design holds when it is empty,
    or when the text only passes the end of a box that nobody sees."""
    bad = set()
    for k in before:
        if k not in now or k != shape and any(abs(a - b) > 0.5 for a, b in zip(before[k]["at"], now[k]["at"])):
            bad.add("another shape changed")
    a, b = before[shape], now[shape]
    if not a["text"] or not b["text"]:
        return {"not measured"}
    over = lambda v, i, sign: max(0, sign * (v["text"][i] - v["at"][i]))
    if over(b, 3, 1) > over(a, 3, 1) + 2 or over(b, 1, -1) > over(a, 1, -1) + 2:
        bad.add("leaves its drawn box" if b["drawn"] else SMALL)
    if b["text"][3] > height + 1 and b["text"][3] > a["text"][3] + 2 or b["text"][2] > width + 1 and b["text"][2] > a["text"][2] + 2:
        bad.add("leaves the slide")
    for k in before:
        for part, name in ("text", "text"), ("at", "picture or table"):
            if k != shape and k in now and (part == "text" or before[k]["thing"]):
                if before[k][part] and meets(b["text"], now[k][part]) and not meets(a["text"], before[k][part]):
                    bad.add(f"runs over another {name}")
    i = paragraph + (kind == "under")
    if i < len(b["looks"]) and paragraph < len(a["looks"]):
        old, new = a["looks"][paragraph], b["looks"][i]
        if old[1] != new[1] or old[3:] != new[3:]:
            bad.add("another font, color or level")
        if new[2] > old[2] * 1.1:
            bad.add("another font, color or level")
        if new[2] < old[2] * 0.9:
            bad.add("shrinks more than a tenth")
    else:
        bad.add("not measured")
    return bad


def back(folder, files, seed, limit=10):
    """In up to `limit` slides per deck, one line at random is typed three ways."""
    from powerpoint import PowerPoint

    folder.mkdir(parents=True, exist_ok=True)
    rows = []
    with PowerPoint(120) as ppt:
        for f, slides in read_all(files).items():
            rng = random.Random(f"{seed} {f.stem}")
            where = []
            for i, s in enumerate(slides):
                # Lines worth typing over: real words, and a place to go back to.
                lines = [(n, w, t) for n, (w, _, t) in enumerate(s["lines"], 1) if w != "-" and len(t.split()) > 1]
                if lines:
                    where.append((i, *rng.choice(lines)))
            where = sorted(rng.sample(where, min(limit, len(where))))
            if not where:
                continue
            made = {}
            for kind in ("same", "longer", "under"):
                edits = []
                for i, n, _, t in where:
                    w = t.split()
                    new = " ".join(w[::-1]) if kind == "same" else t if kind == "under" else " ".join(w + w[: max(1, round(len(w) * 0.3))])
                    edits.append(f"{'under' if kind == 'under' else 'say'}:{i + 1}:{n}:{new}")
                made[kind] = folder / f"{f.stem}-{kind}.pptx"
                refused = []
                while True:
                    try:
                        spike("edit", f, made[kind], *edits)
                        break
                    except RuntimeError as e:
                        k = next(k for k, x in enumerate(edits) if str(e).find(x.split(":", 3)[3][:20]) >= 0 or f"slide {x.split(':')[1]}" in str(e))
                        refused.append((edits.pop(k), str(e)))
                for x, e in refused:
                    i = int(x.split(":")[1]) - 1
                    rows.append((f.stem, i + 1, kind, slides[i]["verdict"], ["refused"]))
                    print(f.stem, "refused", x[:80], e[-120:])
            try:
                p = ppt.open(f)
            except Exception:
                print(f.name, "is refused as it comes")
                continue
            width, height = p.PageSetup.SlideWidth, p.PageSetup.SlideHeight
            taken = len(rows)
            try:
                first = {i: ppt.limited(view, p.Slides(i + 1), i, w.split(".")[0]) for i, _, w, _ in where}
                ppt.close(p)
                for kind, file in made.items():
                    p = ppt.open(file)
                    for i, _, w, _ in where:
                        if (f.stem, i + 1, kind, slides[i]["verdict"], ["refused"]) in rows:
                            continue
                        shape, paragraph = w.split(".")
                        now = ppt.limited(view, p.Slides(i + 1), i, shape)
                        try:
                            bad = judge(kind, first[i], now, shape, int(paragraph), width, height)
                        except KeyError:
                            bad = {"not measured"}
                        rows.append((f.stem, i + 1, kind, slides[i]["verdict"], sorted(bad)))
                    ppt.close(p)
            except Exception as e:  # protected decks do not let their boxes be measured
                del rows[taken:]
                print(f.stem, "left out:", str(e)[-90:])
                for q in list(ppt.mine):
                    ppt.close(q)
                continue
            print(f.stem, len(where), "slides", flush=True)
            (folder / "back.json").write_text(json.dumps(rows, indent=0), encoding="utf8")
    holds = lambda r: set(r[4]) <= {SMALL}
    for kind in ("same", "longer", "under"):
        mine = [r for r in rows if r[2] == kind and r[4] != ["not measured"]]
        print(f"{kind:7} holds in {sum(holds(r) for r in mine)} of {len(mine)};", collections.Counter(b for r in mine for b in r[4]).most_common())
        for v in ("Good", "Acceptable", "Poor"):
            some = [r for r in mine if r[3] == v]
            print(f"        {v}: {sum(holds(r) for r in some)} of {len(some)}")
    print("not measured", sum(r[4] == ["not measured"] for r in rows))


def main():
    a = argparse.ArgumentParser()
    a.add_argument("command", choices=["stats", "sheet", "back"])
    a.add_argument("paths", nargs="+", type=Path)
    a.add_argument("--n", type=int, default=60)
    a.add_argument("--seed", type=int, default=1)
    args = a.parse_intermixed_args()
    sys.stdout.reconfigure(encoding="utf8")
    if args.command == "stats":
        return stats(args.paths)
    folder, files = args.paths[0], [f.resolve() for f in args.paths[1:]]
    if args.command == "sheet":
        return sheet(folder.resolve(), files, args.n, args.seed)
    back(folder.resolve(), files, args.seed)


if __name__ == "__main__":
    main()
