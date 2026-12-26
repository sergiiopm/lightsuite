"""Judges the spike against PowerPoint. See README.md.

    python qa.py save [--no-ppt] [--shard i/n] [files...]   untouched and edited files
    python qa.py look [files...]                            slides drawn by us, next to PowerPoint's
"""

import argparse
import concurrent.futures as cf
import contextlib
import hashlib
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import numpy as np
from lxml import etree
from PIL import Image, ImageChops

HERE = Path(__file__).parent.resolve()
CRATE = HERE.parents[1] / "crates/pptx"
FIXTURES = CRATE / "tests/fixtures"
WORK = HERE / ".work"
SPIKE = Path(os.environ.get("PPTX_SPIKE", CRATE / "target/release/pptx-spike.exe"))
WIDTH = 960
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def spike(*args) -> str:
    r = subprocess.run([str(SPIKE), *map(str, args)], capture_output=True, timeout=60)
    if r.returncode:
        raise RuntimeError(r.stderr.decode(errors="replace").strip()[-200:])
    return r.stdout.decode()


def parts(path) -> dict[str, bytes]:
    with zipfile.ZipFile(path) as z:
        return {n: z.read(n) for n in z.namelist() if not n.endswith("/")}


def changed(a: dict, b: dict):
    return ({n for n in a if n in b and a[n] != b[n]}, set(b) - set(a), set(a) - set(b))


def lint(p: dict[str, bytes]) -> set[str]:
    """What is wrong in a package. Compare with the original: some start broken."""
    bad = set()
    lower = {n.lower() for n in p}
    types = etree.fromstring(p["[Content_Types].xml"])
    defaults = {e.get("Extension").lower() for e in types if e.tag.endswith("Default")}
    overrides = [e.get("PartName").lstrip("/").lower() for e in types if e.tag.endswith("Override")]
    bad |= {f"type for missing {o}" for o in overrides if o not in lower}
    bad |= {f"type twice {o}" for o in overrides if overrides.count(o) > 1}
    for n, data in p.items():
        if n != "[Content_Types].xml" and n.lower() not in overrides and n.rsplit(".", 1)[-1].lower() not in defaults:
            bad.add(f"no type {n}")
        if not n.endswith((".xml", ".rels", ".vml")):
            continue
        try:
            root = etree.fromstring(data, etree.XMLParser(resolve_entities=False, huge_tree=True))
        except etree.XMLSyntaxError:
            bad.add(f"not XML {n}")
            continue
        if n.endswith(".rels"):
            base = posixpath.dirname(posixpath.dirname(n))
            ids = [r.get("Id") for r in root]
            bad |= {f"rel twice {n} {i}" for i in ids if ids.count(i) > 1}
            for r in root:
                if r.get("TargetMode") != "External":
                    t = r.get("Target").split("#")[0]
                    full = t.lstrip("/") if t.startswith("/") else posixpath.normpath(posixpath.join(base, t))
                    if t and full.lower() not in lower:
                        bad.add(f"dangling {n} {r.get('Id')}")
        else:
            rels = p.get(posixpath.join(posixpath.dirname(n), "_rels", posixpath.basename(n) + ".rels"))
            known = {r.get("Id") for r in etree.fromstring(rels)} if rels else set()
            for e in root.iter(etree.Element):
                for k, v in e.attrib.items():
                    if k.startswith(REL) and v and v not in known:
                        bad.add(f"unknown {v} in {n}")
    main = next((n for n in p if n.endswith("presentation.xml") and "/" in n), None)
    if main:
        ids = re.findall(rb"<p:sldId [^>]*?\bid=\"(\d+)\"", p[main])
        sec = re.findall(rb"<p14:sldId [^>]*?\bid=\"(\d+)\"", p[main])
        if len(set(ids)) != len(ids):
            bad.add("slide id twice")
        if sec and sec != ids:
            bad.add("sections and slides disagree")
    return bad


def listing(path):
    slides = []
    for line in spike("list", path).splitlines():
        if not line.startswith("\t"):
            slides.append([])
        else:
            f = line.strip("\t").split("\t")
            depth = (len(f[0]) - len(f[0].lstrip())) // 2
            slides[-1].append(dict(id=f[0].strip(), kind=f[1], ph=f[3], at=f[4], text=json.loads(re.sub(r"\\u\{(\w+)\}", lambda m: "\\u%04x" % int(m[1], 16) if int(m[1], 16) < 65536 else "?", f[5]).replace("\\'", "'").replace("\\0", "\\u0000")), depth=depth))
    return slides


def plan(slides):
    """Edits worth making in a file: `name -> (edits, slide order afterwards)`.

    The order holds the original slide of each place, negative when edited.
    """
    n = len(slides)
    same = list(range(1, n + 1))
    out = {}

    def edited(s):
        return [-x if x == s else x for x in same]

    def first(test):
        return next(((s, x) for s, xs in enumerate(slides, 1) for x in xs if test(x)), None)

    if hit := first(lambda x: x["text"].strip() and "\ufffc" not in x["text"] and "?" not in x["text"]):
        s, x = hit
        safe = lambda t: t.replace("\n", "\\n").replace("\x0b", "\\v")
        out["type"] = ([f"text:{s}:{x['id']}:{safe(x['text'])} more"], edited(s))
        out["lines"] = ([f"text:{s}:{x['id']}:New <first> & only\\n{safe(x['text'])}\\nlast\\vline"], edited(s))
    if hit := first(lambda x: x["at"] != "-" and "layout" not in x["at"] and "master" not in x["at"]):
        out["move"] = ([f"move:{hit[0]}:{hit[1]['id']}:360000:180000"], edited(hit[0]))
    if hit := first(lambda x: "layout" in x["at"] or "master" in x["at"]):
        out["move-inherited"] = ([f"move:{hit[0]}:{hit[1]['id']}:360000:180000"], edited(hit[0]))
    if hit := first(lambda x: x["kind"] == "ole"):
        out["move-object"] = ([f"move:{hit[0]}:{hit[1]['id']}:360000:180000"], edited(hit[0]))
    if hit := first(lambda x: x["depth"] and x["at"] != "-"):
        out["move-in-group"] = ([f"move:{hit[0]}:{hit[1]['id']}:360000:180000"], edited(hit[0]))
    out["dup"] = ([f"dup:{i}" for i in range(min(n, 8), 0, -1)], [x for i in same for x in ([i, i] if i <= 8 else [i])])
    if n > 1:
        cut = min(n, 5)
        out["del"] = ([f"del:{cut}"], [i for i in same if i != cut])
        out["order"] = ([f"order:1:{n}", f"order:{n - 1}:1"], reorder(same))
        out["all"] = (["dup:1", "del:1", f"order:{n}:1"], [n] + same[:-1])
    return out


def reorder(order):
    order = order[1:] + order[:1]
    order.insert(0, order.pop(len(order) - 2))
    return order


def allowed(name, slide_part):
    """Which existing parts an edit may change."""
    package = {"[Content_Types].xml", "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels"}
    if name in ("type", "lines") or name.startswith("move"):
        return {slide_part}
    if name == "order":
        return {"ppt/presentation.xml"}
    return package


def suffix(path, p):
    """The extension the content asks for. PowerPoint refuses any other."""
    kinds = {"presentation": ".pptx", "slideshow": ".ppsx", "template": ".potx"}
    if m := re.search(rb"(presentation|slideshow|template)(\.macroEnabled)?\.main\+xml", p["[Content_Types].xml"]):
        ext = kinds[m[1].decode()]
        return ext[:-1] + "m" if m[2] else ext
    return path.suffix


def linking(p, slide):
    """Parts with a relationship to a slide, and those relationships."""
    out = set()
    for n in p:
        if n.endswith(".rels") and posixpath.basename(slide).encode() in p[n]:
            folder, file = posixpath.split(n)
            out |= {n, posixpath.join(posixpath.dirname(folder), file[: -len(".rels")])}
    return out


def static(path: Path, out: Path):
    """Everything that can be checked without PowerPoint."""
    out.mkdir(parents=True, exist_ok=True)
    report, jobs = {}, []
    before = parts(path)
    base = lint(before)
    ext = suffix(path, before)
    shutil.copyfile(path, out / f"original{ext}")
    copy = out / f"same{ext}"
    spike("edit", path, copy)
    after = parts(copy)
    report["same"] = "ok" if list(before.items()) == list(after.items()) else "PARTS DIFFER"
    slides = listing(path)
    order = [l.split("\t")[1] for l in spike("list", path).splitlines() if not l.startswith("\t")]
    jobs.append(("same", copy, list(range(1, len(slides) + 1))))
    for name, (edits, expect) in plan(slides).items():
        target = out / f"{name}{ext}"
        try:
            spike("edit", path, target, *edits)
        except RuntimeError as e:
            report[name] = f"REFUSED {e}"
            continue
        now = parts(target)
        diff, new, gone = changed(before, now)
        where = next((order[-x - 1] for x in expect if x < 0), "")
        extra = {n for n in diff - allowed(name, where)}
        if name in ("del", "all"):
            # Whatever linked to the deleted slide loses the link.
            cut = int(edits[-1 if name == "del" else 1].split(":")[1])
            extra -= linking(before, order[cut - 1])
        if name.startswith("move"):
            extra = {n for n in extra if not n.endswith(".vml")}  # embedded objects
        problems = []
        if extra:
            problems.append(f"also changed {sorted(extra)}")
        if (new or gone) and name not in ("dup", "del", "all"):
            problems.append(f"added {sorted(new)} removed {sorted(gone)}")
        if worse := lint(now) - base:
            problems.append(f"lint {sorted(worse)[:4]}")
        report[name] = "; ".join(problems) or "ok"
        jobs.append((name, target, expect))
    return report, jobs


def snapshot(p, limit) -> tuple[list, list]:
    """What pictures do not show. A silent repair would drop some of it."""

    def ask(call):
        try:
            return call()
        except Exception:  # PowerPoint has no answer for some shapes of damaged files
            return None

    def slide(s):
        notes = [x.TextFrame.TextRange.Text for x in s.NotesPage.Shapes if x.HasTextFrame] if s.HasNotesPage else []
        notes = [t for t in notes if not t.isdigit()]  # the slide number, which follows the slide
        t = s.SlideShowTransition
        flat = [y for x in s.Shapes for y in (x, *(ask(lambda: list(x.GroupItems)) or []))]
        # Where the slide number is drawn: it changes when the slide moves along.
        number = re.compile(rf"\D{{0,8}}{s.SlideNumber}\D{{0,8}}")
        texts = [(x, ask(lambda: x.TextFrame.TextRange.Text) or "") for x in s.Shapes]
        return dict(
            shapes=[(x.Id, ask(lambda: x.Type), x.Name) for x in s.Shapes], notes=notes, comments=[c.Text for c in s.Comments],
            places=[(round(x.Left, 1), round(x.Top, 1)) for x in flat], number=[(x.Left, x.Top, x.Left + x.Width, x.Top + x.Height) for x, t in texts if number.fullmatch(t)], hidden=t.Hidden, transition=t.EntryEffect, animations=[ask(lambda: e.EffectType) for e in s.TimeLine.MainSequence],
        )

    sections = p.SectionProperties
    names = [sections.Name(i) for i in range(1, sections.Count + 1)]
    shows = [x.Name for x in p.SlideShowSettings.NamedSlideShows]
    return [slide(p.Slides(i)) for i in range(1, min(p.Slides.Count, limit) + 1)], [names, shows]


def pictures(ppt, path, folder, limit=12, repair=False):
    folder.mkdir(parents=True, exist_ok=True)
    p = ppt.open(path, repair=repair)
    try:
        n = p.Slides.Count
        h = round(WIDTH * p.PageSetup.SlideHeight / p.PageSetup.SlideWidth)
        for i in range(1, min(n, limit) + 1):
            ppt.limited(p.Slides(i).Export, str(folder / f"{i}.png"), "PNG", WIDTH, h)
        slides, rest = ppt.limited(snapshot, p, limit)
        return n, slides, rest, WIDTH / p.PageSetup.SlideWidth
    finally:
        ppt.close(p)


def difference(a: Path, b: Path, skip=(), scale=1.0) -> float:
    """Share of pixels that visibly differ, in percent, outside the boxes of `skip`."""
    x, y = Image.open(a).convert("RGB"), Image.open(b).convert("RGB")
    if x.size != y.size:
        y = y.resize(x.size)
    d = np.asarray(ImageChops.difference(x, y)).max(axis=2) > 24
    for left, top, right, bottom in skip:
        d[max(0, int(top * scale)) : max(0, round(bottom * scale) + 1), max(0, int(left * scale)) : max(0, round(right * scale) + 1)] = False
    return float(d.mean() * 100)


def with_powerpoint(ppt, path, jobs, out, report, limit):
    """Compares every saved file with the original, both opened the same way.

    `_judged` says how: "plain"; "repair" when PowerPoint only opens the original
    by repairing it; "no" when it does not open at all, and then the results are
    those of `static` and say nothing about PowerPoint."""
    original = next(out.glob("original.*"))
    for how in ("plain", "repair"):
        try:
            count, slides, rest, scale = pictures(ppt, original, out / "original", limit, how == "repair")
            break
        except Exception as e:
            why = str(e)[:100]
    else:
        report.update(_judged="no", _why=why)
        return
    report["_judged"] = how
    for name, file, expect in jobs:
        try:
            n, slides_now, rest_now, _ = pictures(ppt, file, out / name, limit, how == "repair")
        except Exception as e:
            report[name] = f"REFUSED BY POWERPOINT {str(e)[:120]}; {report[name]}"
            continue
        notes = []
        if n != len(expect):
            notes.append(f"{n} slides, not {len(expect)}")
        if rest != rest_now:
            notes.append(f"sections or shows: {rest} became {rest_now}")
        for i, was in enumerate(expect[:limit], 1):
            if abs(was) > min(count, limit) or i > len(slides_now):
                continue
            a, b = slides[abs(was) - 1], slides_now[i - 1]
            moved = a["places"] != b["places"]
            notes += [f"slide {i}: {k} {a[k]} became {b[k]}"[:300] for k in a if k != "number" and a[k] != b[k] and (was > 0 or k != "places")]
            pair = [out / "original" / f"{abs(was)}.png", out / name / f"{i}.png"]
            d = difference(*pair)
            if d and i != abs(was) and len(a["number"]) == len(b["number"]):
                d = difference(*pair, a["number"] + b["number"], scale)
            if was > 0 and d > 0.05:
                notes.append(f"slide {i} looks {d:.2f}% different")
            if was < 0 and d == 0 and not moved:  # an empty placeholder is not drawn
                notes.append(f"slide {i} shows no change")
        if notes:
            report[name] = "; ".join(filter(lambda x: x != "ok", [report[name], *notes]))


def files_of(args):
    return [Path(f).resolve() for f in args.files] or sorted(FIXTURES.glob("*.pptx"))


def key(path):
    return path.stem[:40] + "-" + hashlib.md5(str(path).encode()).hexdigest()[:4]


def save(args):
    if (WORK / "stop").exists():
        sys.exit("asked to stop")
    files = files_of(args)
    if args.shard:
        i, n = map(int, args.shard.split("/"))
        files = files[i - 1 :: n]
    root = WORK / "save"
    done = {}
    with cf.ThreadPoolExecutor(4) as pool:
        waits = {f: pool.submit(static, f, root / key(f)) for f in files}
        for f, w in waits.items():
            try:
                done[f] = w.result()
            except Exception as e:
                done[f] = ({"open": f"SPIKE: {str(e)[:150]}"}, [])
    if not args.no_ppt:
        from powerpoint import PowerPoint

        with PowerPoint() as ppt:
            for f, (report, jobs) in done.items():
                with_powerpoint(ppt, f, jobs, root / key(f), report, args.slides)
    tally = {}
    for f, (report, _) in done.items():
        how = report.get("_judged", "no")
        checks = {k: v for k, v in report.items() if not k.startswith("_")}
        bad = {k: v for k, v in checks.items() if v != "ok"}
        files, total, good = tally.get(how, (0, 0, 0))
        tally[how] = (files + 1, total + len(checks), good + len(checks) - len(bad))
        print(f"{f.name} [{how}]: " + ("ok, " + " ".join(checks) if not bad else json.dumps(bad, ensure_ascii=False)))
    says = dict(plain="PowerPoint agrees", repair="PowerPoint agrees after repairing the original as well", no="not judged by PowerPoint, fine without it")
    for how, (files, total, good) in sorted(tally.items()):
        print(f"{says[how]}: {good} of {total} checks in {files} files")
    name = "report" + (args.shard or "").replace("/", "-of-") + ".json"
    (root / name).write_text(json.dumps({str(f): r for f, (r, _) in done.items()}, indent=1, ensure_ascii=False), encoding="utf8")
    return 0 if all(good == total for _, total, good in tally.values()) else 1


def look(args):
    from playwright.sync_api import sync_playwright

    from powerpoint import PowerPoint

    files = files_of(args)
    root = WORK / "look"
    counts = {}
    if args.reuse:
        # The pictures of the last `save` or `look`, without starting PowerPoint.
        for f in files:
            theirs = root / key(f) / "theirs"
            saved = WORK / "save" / key(f) / "original"
            if not theirs.exists() and not saved.exists():
                print(f"{f.name}: no pictures yet")
                continue
            if not theirs.exists():
                shutil.copytree(saved, theirs)
            counts[f] = min(len(list(theirs.glob("*.png"))), 8)
    with contextlib.nullcontext() if args.reuse else PowerPoint() as ppt:
        for f in [] if args.reuse else files:
            try:
                counts[f] = min(pictures(ppt, f, root / key(f) / "theirs", 8)[0], 8)
            except Exception:
                print(f"{f.name}: PowerPoint refuses it")
    rows = []
    with sync_playwright() as play:
        browser = play.chromium.launch(channel="msedge", headless=True)
        for f, n in counts.items():
            folder = root / key(f)
            try:
                spike("render", f, folder / "html")
            except Exception as e:
                print(f"{f.name}: SPIKE {e}")
                continue
            for i in range(1, n + 1):
                theirs = folder / "theirs" / f"{i}.png"
                w, h = Image.open(theirs).size
                page = browser.new_page(viewport={"width": 1280, "height": 720})
                page.goto((folder / "html" / f"{i}.html").as_uri())
                width = page.evaluate("document.querySelector('section').offsetWidth")
                height = page.evaluate("document.querySelector('section').offsetHeight")
                page.set_viewport_size({"width": width, "height": height})
                ours = folder / f"ours-{i}.png"
                page.screenshot(path=str(ours))
                page.close()
                Image.open(ours).convert("RGB").resize((w, h), Image.LANCZOS).save(ours)
                rows.append((difference(theirs, ours), f.name, i, theirs, ours))
        browser.close()
    for d, name, i, *_ in rows:
        print(f"{d:6.2f}%  {name} slide {i}")
    if rows:
        print(f"median {np.median([r[0] for r in rows]):.2f}% over {len(rows)} slides")
    for k in range(0, len(rows), 6):
        sheet = Image.new("RGB", (1280, 370 * len(rows[k : k + 6])), "#888")
        for j, (_, _, _, a, b) in enumerate(rows[k : k + 6]):
            for x, file in ((0, a), (642, b)):
                im = Image.open(file).convert("RGB")
                im.thumbnail((638, 366))
                sheet.paste(im, (x, j * 370))
        sheet.save(root / f"sheet-{k // 6 + 1}.png")
    print("sheets, PowerPoint on the left:", root)
    return 0


def main():
    a = argparse.ArgumentParser()
    a.add_argument("command", choices=["save", "look"])
    a.add_argument("files", nargs="*")
    a.add_argument("--no-ppt", action="store_true")
    a.add_argument("--shard")
    a.add_argument("--reuse", action="store_true", help="look: use the last pictures of PowerPoint")
    a.add_argument("--slides", type=int, default=12, help="slides compared per file")
    args = a.parse_intermixed_args()
    sys.stdout.reconfigure(encoding="utf8")
    sys.exit(save(args) if args.command == "save" else look(args))


if __name__ == "__main__":
    main()
