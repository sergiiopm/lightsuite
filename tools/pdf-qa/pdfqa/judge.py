"""Runs every operation of the spike on every file and checks the result with other engines.

For each result the judge works out from the original what must be there, reads the saved file, and
compares: pages, text, bookmarks, links and where they lead, fields, attachments, layers, tags,
labels, signatures and pictures. A difference the spike did not announce is a SILENT LOSS.
"""
import argparse
import gc
import json
import math
import re
import subprocess
import sys
import time
import traceback
import warnings
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .capped import alone
from .paths import ENGINES, MADE, OUT, SPIKE, WORK, corpus

BIG = 20_000_000
# Files with no more pages than this are drawn whole. Of the others, some.
FEW = 12


def spike(*args, password=None, timeout=300):
    command = [str(SPIKE), *map(str, args)] + (["--password", password] if password is not None else [])
    env = {"PDFIUM_DLL": str(ENGINES / "pdfium" / "bin" / "pdfium.dll"), "SystemRoot": "C:\\Windows", "TEMP": str(WORK), "TMP": str(WORK)}
    done = subprocess.run(command, capture_output=True, timeout=timeout, env=env)
    out = done.stdout.decode("utf-8", "replace")
    return done.returncode, [l[5:] for l in out.splitlines() if l.startswith("lost\t")], done.stderr.decode("utf-8", "replace").strip(), out


# ---------------------------------------------------------------- what must be there

def pick(f, keep):
    """What a file must have once only the pages `keep` stay, in that order, and what must be announced."""
    new = {old: i for i, old in enumerate(keep)}
    said = set()

    def lead(where, kind):
        if where[0] == "page" and where[1] is not None:
            if where[1] not in new:
                said.add(kind)
                return ("nothing", None)
            return ("page", new[where[1]], *where[2:])
        return where

    def prune(marks):
        """Bookmarks as a tree: one that leads out goes, unless something under it stays."""
        out, i = [], 0
        while i < len(marks):
            depth, title, where, look = marks[i]
            end = i + 1
            while end < len(marks) and marks[end][0] > depth:
                end += 1
            inside, to = prune(marks[i + 1:end]), lead(where, "bookmarks" if end == i + 1 else "")
            if inside or to != ("nothing", None) or where == ("nothing", None):
                out += [(depth, title, to, (*look[:2], look[2] and bool(inside))), *inside]
            i = end
        return out

    fields = {}
    for name, (kind, value, boxes, looks, more) in f["fields"].items():
        where = f["field_at"][name]
        if kind == "/Sig" and value:
            said.add("signature")
            continue
        if not where or where & set(keep):
            fields[name] = (kind, value, 0, [], more)
    words = []
    for pages, *what in f["words"]:
        left = tuple(sorted(new[p] for p in pages if p in new))
        if left or not pages:
            words.append((left, *what))
    return dict(
        f, pages=len(keep), boxes=[f["boxes"][k] for k in keep], text=[f["text"][k] if k < len(f["text"]) else "" for k in keep],
        bookmarks=prune(f["bookmarks"]),
        notes=[sorted([(k, r, lead(w, "links") if k == "/Link" else w, m) for k, r, w, m in f["notes"][p]], key=repr) for p in keep],
        fields=fields, tags=f["tags"] and [f["tags"][k] for k in keep], labels=f["labels"] and [f["labels"][k] for k in keep],
        words=words, contents=[f["contents"][k] for k in keep],
        gone=set().union(*(f["contents"][k] for k in range(f["pages"]) if k not in new)) - set().union(*(f["contents"][k] for k in keep)),
    ), said - {""}


AGAIN = " (again)"  # what facts.py adds to a field whose name is taken


def join(a, b):
    """The second file after the first. Names that clash get a number."""
    by, said = a["pages"], set()

    def free(name, taken):
        if name not in taken:
            return name
        return next(f"{name}-{n}" for n in range(2, 10**6) if f"{name}-{n}" not in taken)

    move = lambda w: ("page", w[1] + by, *w[2:]) if w[0] == "page" and w[1] is not None else w  # noqa: E731
    fields = dict(a["fields"])
    tops = {n.replace(AGAIN, "").split(".")[0] for n in fields}
    renamed = {}
    for name, value in b["fields"].items():
        top, _, rest = name.replace(AGAIN, "").partition(".")
        renamed.setdefault(top, free(top, tops | set(renamed.values())))
        if renamed[top] != top:
            said.add("fields")
        fields[renamed[top] + ("." + rest if rest else "") + AGAIN * name.count(AGAIN)] = value
    files = dict(a["attachments"])
    for name, sha in b["attachments"].items():
        files[free(name, files)] = sha
    labels = None
    # A file without a language of its own is read in that of the first one. A different one goes to its tags.
    if b["lang"] and b["lang"] != a["lang"] and b["tags"] is None:
        said.add("language")
    if "/Collection" in a["catalog"] + b["catalog"]:
        said.add("portfolio")
    if a["labels"] or b["labels"]:
        labels = (a["labels"] or [str(i + 1) for i in range(by)]) + (b["labels"] or [str(i + 1) for i in range(b["pages"])])
    tags = None
    if a["tags"] is not None or b["tags"] is not None:
        tags = (a["tags"] or [[]] * by) + [[(t, m, g or a["lang"]) for t, m, g in p] for p in b["tags"] or [[]] * b["pages"]]
        if (a["tags"] is None) != (b["tags"] is None):
            said.add("tagging")
    return dict(
        a, pages=by + b["pages"], boxes=a["boxes"] + b["boxes"], text=a["text"] + b["text"],
        bookmarks=a["bookmarks"] + [(d, t, move(w), m) for d, t, w, m in b["bookmarks"]],
        notes=a["notes"] + [sorted([(k, r, move(w) if k == "/Link" else w, m) for k, r, w, m in p], key=repr) for p in b["notes"]],
        fields=fields, attachments=files, layers=a["layers"] + b["layers"], tags=tags, labels=labels,
        words=a["words"] + [(tuple(p + by for p in pages), *what) for pages, *what in b["words"]], contents=a["contents"] + b["contents"],
        catalog=[k for k in a["catalog"] if k != "/Collection"],
    ), said


ANNOUNCED = {"links": "links that led", "bookmarks": "bookmarks that led", "signature": "signature", "fields": "form fields",
             "tagging": "tagging", "language": "its language", "portfolio": "portfolio"}


def compare(want, got, said, lost):
    """Every difference between what must be there and what is, plus the losses nobody mentioned."""
    wrong = []
    for key in ("pages", "boxes", "text", "bookmarks", "notes", "attachments", "layers", "tags", "labels", "encrypted", "lang"):
        a, b = want[key], got[key]
        if key == "attachments":  # the end of line of one without its length, which each reader takes for what it likes
            b = {n: ((v[0][0], None), *v[1:]) if n in a and v[0] and a[n][0] and a[n][0][1] is None else v for n, v in b.items()}
        if key == "tags" and not (a and any(a)) and not (b and any(b)):
            continue
        if key == "text" and want.get("damaged"):  # where a font is broken, the order of the letters is anybody's guess
            a, b = (["".join(sorted("".join(t.split()))) for t in x] for x in (a, b))
        if a != b:
            detail = ""
            if isinstance(a, list) and isinstance(b, list):
                at = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
                detail = f" at {at}: {str(a[at:at + 1])[:90]} is {str(b[at:at + 1])[:90]}"
            elif not isinstance(a, (list, dict)):
                detail = f": {a} is {b}"
            wrong.append(f"{key}{detail}")

    def names(f):
        """Those that share a name, together and in any order: which one is the second says nothing."""
        out = {}
        for n, v in f["fields"].items():
            out.setdefault(n.replace(AGAIN, ""), []).append((*v[:2], *v[4:]))
        return {n: sorted(v, key=repr) for n, v in out.items()}
    plain, expected = names(got), names(want)
    if plain != expected:
        odd = sorted(n for n in set(plain) | set(expected) if plain.get(n) != expected.get(n))
        wrong.append(f"{len(odd)} fields, {odd[0]}: {expected.get(odd[0])} is {plain.get(odd[0])}"[:400])
    said_words, kept_words = (Counter(map(repr, f["words"])) for f in (want, got))
    if said_words != kept_words:
        wrong.append(f"words for who does not see: {list((said_words - kept_words) or (kept_words - said_words))[:1]}"[:300])
    (info, xmp), (new_info, new_xmp) = want["properties"], got["properties"]
    if info != new_info and not (not new_info and "the damaged file said of itself" in "\n".join(lost)):
        wrong.append(f"title, author and the rest: {info} is {new_info}"[:200])
    # Without its claim to be PDF/A the metadata lacks a few letters and numbers, which had to be said.
    if any(len(t) > (4 if "the claim to be" in "\n".join(lost) else 0) for t in xmp - new_xmp):
        wrong.append(f"metadata: no {sorted(xmp - new_xmp)[:3]}"[:200])
    missing = [k for k in want["catalog"] if k not in got["catalog"] and not (k == "/PageMode" and not got["bookmarks"])]
    if missing or set(got["catalog"]) - set(want["catalog"]) - {"/MarkInfo", "/OutputIntents", "/AF"}:
        wrong.append(f"how it opens and shows: {want['catalog']} is {got['catalog']}")
    if got["parents"] > want["parents"]:
        wrong.append(f"tags: {got['parents']} pages without their tags in the parent tree")
    text = "\n".join(lost)
    wrong += [f"SILENT LOSS of {s}" for s in said if ANNOUNCED[s] not in text]
    return wrong


# ---------------------------------------------------------------- one file

_drawn = {}


def once(path, pages, password=""):
    """Pictures of a reference, which every operation is compared with. Only those of the last files are kept."""
    from .draw import draw
    known = _drawn.setdefault(str(path), {})
    missing = [p for p in pages if p not in known]
    known.update(zip(missing, draw(path, missing, password)))
    return [known[p] for p in pages]


def with_trailer(path, target):
    """A copy of a file that ends without saying where its catalog is, with that said at its end, or None.

    The copy that qpdf makes of such a file can lose its last object, and no other program reads it as it is."""
    data = path.read_bytes()
    root = re.findall(rb"(\d+)\s+(\d+)\s+obj\b(?:(?!endobj).){0,400}?/Type\s*/Catalog\b", data, re.S)
    if b"trailer" in data or b"/XRef" in data or not root:
        return None
    target.write_bytes(data + b"\ntrailer\n<< /Root %s %s R >>\n%%%%EOF\n" % root[-1])
    return target


def look_same(a, b, pairs, pw_a="", pw_b="", limit=0.05):
    from .draw import difference, draw
    if not pairs:
        return []
    first, second = once(a, [p[0] for p in pairs], pw_a), draw(b, [p[1] for p in pairs], pw_b)
    worst, page = max((difference(x, y)[0], p[1] + 1) for x, y, p in zip(first, second, pairs))
    return [f"picture: {worst:.2f} % of the pixels of page {page} differ"] if worst > limit else []


def look_alike(a, b, password, pages):
    """For pictures made smaller: each pixel may change a little, but no square of 8 by 8 may change much."""
    from .draw import draw, gap
    worst, page = max((gap(x, y), p + 1) for x, y, p in zip(once(a, pages), draw(b, pages, password), pages))
    return [f"picture: {worst:.2f} % of page {page} looks different"] if worst > 0.2 else []


def unlocked(path, password=""):
    import pikepdf
    try:
        return pikepdf.open(path, password=password or "")
    except pikepdf.PasswordError:
        # Before AES-256 passwords were not UTF-8.
        return pikepdf.open(path, password=(password or "").encode("latin-1"))


def syntax(path, password=""):
    with unlocked(path, password) as pdf:
        return pdf.check_pdf_syntax() if hasattr(pdf, "check_pdf_syntax") else pdf.check()


def boxes(page):
    return [n for n in page.obj.get("/Annots") or [] if n.get("/Subtype") == "/Widget"]


def asks(target, first, given, password):
    """Whether joining makes viewers draw again a form that did not ask for it, or leaves the other one without drawing."""
    need = lambda pdf: bool((pdf.Root.get("/AcroForm") or {}).get("/NeedAppearances", False))  # noqa: E731
    with unlocked(first, given) as a, unlocked(target, password) as b:
        wrong = ["the first form is drawn again by whoever opens it"] if need(b) and not need(a) else []
        return wrong + ([] if need(b) or all("/AP" in n for n in boxes(b.pages[-1])) else ["a field of the joined file has no drawing"])


def repeated(target, password, broken, orphans):
    """A page used twice: both have the same fields with the same values, each one its own, and look the same."""
    from .facts import facts
    said = [] if broken else [p for p in syntax(target, password) if not (orphans and "not reachable from /AcroForm" in str(p))]
    wrong = [f"qpdf: {p}" for p in said[:1]]
    with unlocked(target, password) as pdf:
        one, two = (boxes(p) for p in pdf.pages)
        if len(one) != len(two):
            wrong.append(f"{len(one)} fields on the page and {len(two)} on its copy")
        if {n.objgen for n in one} & {n.objgen for n in two}:
            wrong.append("the page and its copy share a field")
    got = facts(target, password)
    # A box that the form of the file does not list is not a field for anybody.
    names = [{k for k, on in got["seen_pages"].items() if p in on and k in got["fields"]} for p in (0, 1)]
    if names[0] & names[1]:
        wrong.append(f"what is written in {sorted(names[0] & names[1])[0]} goes to both")
    if sorted(str(got["fields"][k]) for k in names[0]) != sorted(str(got["fields"][k]) for k in names[1]):
        wrong.append("the fields of the copy are not the same")
    if got["text"][0] != got["text"][1]:
        wrong.append("the text of the copy is another")
    return wrong + look_same(target, target, [(0, 1)], password, password)


def rejected():
    """What another engine says of a file it cannot open."""
    from pikepdf import PasswordError, PdfError
    return PasswordError, PdfError


def judge(entry, wanted=None, spoil=None, tell=None):
    """Rows (file, operation, status, seconds, detail) for one file.

    `spoil` breaks each result before it is checked, to prove that the judge sees it (selftest.py). `tell` gets each row as
    soon as it is known, in case the rest never comes."""
    from .draw import draw
    from . import facts as reading
    from .facts import drawn, facts, left_behind, opens_in_pypdf, pdftotext, plain, reference, signatures
    class Rows(list):
        def append(self, row):
            super().append(row)
            if tell:
                tell(row)

    warnings.simplefilter("ignore")
    _drawn.clear()
    reading.silent.clear()
    path, name, stem = entry["path"], entry["name"], entry["name"][:-4]
    given = entry.get("password")
    folder = OUT / "judge" / stem
    folder.mkdir(parents=True, exist_ok=True)
    gc.collect()  # closes what an earlier check left open
    for old in folder.rglob("*.pdf"):  # a result of another day must not pass for one of today
        old.unlink()
    rows, data = Rows(), path.read_bytes()
    try:
        before = facts(path, given)
    except (TypeError, KeyError, AttributeError, IndexError, NameError) as error:
        # A fault of the judge must not pass for one of the file: it would stop looking at it and say nothing.
        rows.append((name, "open", "WRONG", 0, f"the judge itself fails: {type(error).__name__} {error}, {traceback.extract_tb(error.__traceback__)[-1]}"[:300]))
        return rows
    except Exception as error:  # noqa: BLE001 damaged on purpose
        code, _, why, _ = spike("delete", path, folder / "x.pdf", "1", password=given)
        rows.append((name, "open", "both refuse" if code in (1, 3, 4) else "no judge opens it", 0, f"{type(error).__name__}; spike: {why}"[:160]))
        return rows
    if reading.silent:
        rows.append((name, "text", "not compared", 0, "pdftotext does not end"))
    n = before["pages"]
    sound, bare = reference(path, folder / "sound.pdf", given), reference(path, folder / "bare.pdf", given, bare=True)
    every = list(range(n))
    middle = every if n <= FEW else sorted({0, n // 4, n // 2, n * 3 // 4, n - 1})
    read = lambda file: (t := pdftotext(file, count=n, apart=before["shared"])) + [""] * (n - len(t))  # noqa: E731
    copied = read(sound)
    if not given and (copied != before["text"] or look_same(sound, path, [(p, p) for p in middle])):
        # The copy of qpdf does not look like the original, which is then the one to compare with.
        if draw(path, [0])[0] is not None:
            sound = path
            if "/XFA" not in before["form"] and not any(v[0] == "/Sig" and v[1] for v in before["fields"].values()):
                bare = path
        elif (mended := with_trailer(path, folder / "mended.pdf")) and draw(mended, [0])[0] is not None:
            sound = bare = mended
    bare_text, sound_text = read(bare), read(sound)
    with_xfa = read(reference(path, folder / "unsigned.pdf", given, bare=True, xfa=True))
    try:
        broken = len(syntax(path, given or ""))
    except Exception:  # noqa: BLE001
        broken = 1
    try:
        second_reader = opens_in_pypdf(path, given) == n
    except Exception:  # noqa: BLE001 pypdf cannot read the original either
        second_reader = False
    before["damaged"] = broken > 0
    # PDFium does not open what encrypts its content and not its strings, not even the original.
    closed = bool(given) and draw(path, [0], given)[0] is None
    seen = lambda target, password: (plain(target, password), "") if closed and password == given else (target, password)  # noqa: E731
    beta = next(e for e in corpus() if e["name"] == "made-beta.pdf")["path"]

    def run(op, args, check, out=None, password=given):
        if wanted and op not in wanted:
            return
        start = time.time()
        try:
            code, lost, error, _ = spike(*args, password=password)
            if entry.get("limited") and op != "save" and code != 5:
                status, detail = "WRONG", f"exit {code}: did what the owner of the file does not allow"
            elif code == 0:
                target = out or folder / f"{op}.pdf"
                if spoil:
                    lost = spoil(target, lost)
                wrong = check(target, lost)
                status = "fine" if not wrong else "WRONG"
                detail = "; ".join(wrong) if wrong else ("said: " + " | ".join(lost) if lost else "")
            else:
                status, detail = "refused" if code in (3, 4, 5) or error.startswith("ERROR damaged") else "FELL", error
        except rejected() as error:
            status, detail = "WRONG", f"another engine does not open it: {type(error).__name__} {error}".replace(str(folder), "")
        except Exception:  # noqa: BLE001 a judge that falls is a result too
            status, detail = "JUDGE FELL", traceback.format_exc(limit=-2).replace("\n", " ")
        rows.append((name, op, status, round(time.time() - start, 1), detail[:400]))

    def whole(target, want, said, lost, password=None, pairs=(), limit=0.05, base=bare):
        if password is None:  # what had a password must keep it
            password = (given or "") if want["encrypted"] else ""
        got = facts(target, password)
        if base == bare and "XFA" not in " ".join(lost) and got["text"] != want["text"]:
            # The XFA form stayed, and pdftotext reads the values from it.
            want = dict(want, text=[with_xfa[bare_text.index(t)] if t in bare_text else t for t in want["text"]])
        wrong = compare(want, got, said, lost)
        if second_reader and opens_in_pypdf(target, password) != want["pages"]:
            wrong.append("pypdf counts other pages")
        if not broken and (problems := [p for p in syntax(target, password) if not (before["orphans"] and "not reachable from /AcroForm" in str(p))]):
            wrong.append(f"qpdf: {problems[0]}")
        if want.get("gone") and (behind := left_behind(target, want["gone"], password)):
            wrong.append(f"still in the file: {behind}")
        target, password = seen(target, password)
        return wrong + look_same(base, target, list(pairs), "", password, limit)

    def intact(target, lost):
        """The original bytes stay at the start, unless the file was damaged and that was said."""
        same = target.read_bytes().startswith(data) or any(l.startswith("the damaged file") for l in lost)
        return [] if same else ["the original bytes changed"]

    def appended(target, want, lost, password, pairs=(), said=()):
        if any(l.startswith("the damaged file") for l in lost) and want["text"] == before["text"]:
            want = dict(want, text=sound_text)
        return intact(target, lost) + whole(target, want, set(said), lost, password, pairs, base=sound)

    out = lambda op: folder / f"{op}.pdf"  # noqa: E731
    run("save", ("save", path, out("save")), lambda t, _: [] if t.read_bytes() == data else ["bytes differ"])

    half = every[:math.ceil(n / 2)]
    # A file written again is compared with the bare copy; one with something appended, with the original.
    appended_text, before = before, dict(before, text=bare_text)
    want, said = pick(before, half)
    run("split", ("split", path, folder / "split", f"1-{half[-1] + 1}"),
        lambda t, lost: whole(t, want, said, lost, pairs=[(p, p) for p in sorted({*middle, half[-1]}) if p <= half[-1]]), folder / "split" / "1.pdf")
    if n > 1:
        rest, gone = pick(before, every[1:])
        run("delete", ("delete", path, out("delete"), "1"), lambda t, lost: whole(t, rest, gone, lost, pairs=[(p, p - 1) for p in middle if p]))
        turned, away = pick(before, every[::-1])
        run("order", ("order", path, out("order"), ",".join(str(p + 1) for p in every[::-1])),
            lambda t, lost: whole(t, turned, away, lost, pairs=[(p, n - 1 - p) for p in middle])) if n < 60 else None
        # One page of a big file, which has to stand without the rest.
        last, others = pick(before, every[-1:])
        run("single", ("split", path, folder / "single", str(n)), lambda t, lost: whole(t, last, others, lost, pairs=[(n - 1, 0)]), folder / "single" / "1.pdf")
    run("repeat", ("order", path, out("repeat"), "1,1"), lambda t, lost: repeated(t, (given or "") if before["encrypted"] else "", broken, before["orphans"]))
    other = facts(beta)
    alone, a1 = pick(before, every)
    both, a2 = join(alone, other)
    run("join", ("join", out("join"), path, beta), lambda t, lost: whole(t, both, a1 | a2, lost, pairs=[(p, p) for p in middle]))
    # The first file has to look as it did, also for who draws again what a form asks for.
    if (MADE / "made-asks.pdf").exists():
        run("join-asks", ("join", out("join-asks"), path, MADE / "made-asks.pdf"), lambda t, lost: asks(t, path, given or "", (given or "") if before["encrypted"] else ""))
    after, a3 = join(other, alone)
    run("join-after", ("join", out("join-after"), beta, path), lambda t, lost: whole(t, after, a1 | a3, lost, pairs=[(p, p + other["pages"]) for p in middle]))

    before = appended_text
    boxes = [(b, (r + 90) % 360, *more) if i == 0 else (b, r, *more) for i, (b, r, *more) in enumerate(before["boxes"])]
    run("turn", ("turn", path, out("turn"), "1", "90"), lambda t, lost: appended(t, dict(before, boxes=boxes, text=facts(t, given)["text"]), lost, given or "", [(p, p) for p in middle if p]))

    words = next((w for page in before["text"] for w in re.findall(r"[A-Za-z]{5,}", page)), None)
    if words and n < 400:
        def marked(target, lost):
            got = facts(target, given)
            added = sum(len(p) for p in got["notes"]) - sum(len(p) for p in before["notes"])
            nowhere = lambda: not spike("find", path, words, password=given)[3].strip()  # noqa: E731 PDFium reads other letters
            wrong = [] if added > 0 or target.read_bytes() == data or nowhere() else ["nothing was marked"]
            clean = dict(got, notes=[sorted([x for x in p if not (x[0] == "/Highlight" and x[2] == "judge")], key=repr) for p in got["notes"]])
            mended = any(l.startswith("the damaged file") for l in lost)
            wrong += compare(dict(before, text=sound_text) if mended else before, clean, set(), lost)
            return wrong + intact(target, lost)
        run("highlight", ("highlight", path, out("highlight"), words, "judge"), marked)
    run("sign", ("sign", path, out("sign"), "1", "200", "200"), lambda t, lost: appended(
        t, dict(before, notes=[sorted(p + [x for x in facts(t, given)["notes"][0] if x[0] == "/Ink" and x not in p], key=repr) if i == 0 else p
                               for i, p in enumerate(before["notes"])]), lost, given or "", [(p, p) for p in middle if p]))

    code, _, _, listing = spike("info", path, password=given)
    free = [l.split("\t")[1:] for l in listing.splitlines() if l.startswith("field\t")] if code == 0 else []
    texts = [f for f in free if f[1] == "Text" and not f[2]][:3]
    checks = [f for f in free if f[1] in ("Check", "Radio") and not f[2] and f[4]][:2]
    lists = [f for f in free if f[1] == "Choice" and not f[2] and f[4]][:2]
    if texts or checks or lists:
        # Of a list, the last thing it offers, better if its text is not its code.
        offers = {f[0]: [o.partition("=") for o in f[4].split("|") if o] for f in lists}
        chosen = {name: next((o for o in reversed(all) if o[2]), all[-1]) for name, all in offers.items()}
        values = {f[0]: "Zoë 7" for f in texts} | {f[0]: f[4].split("|")[0] for f in checks} | {name: o[0] for name, o in chosen.items()}
        scripted = [f[0] for f in texts + lists if set(before["fields"].get(f[0], [()])[-1]) & {"/F", "/K", "/V"}]

        def filled(target, lost):
            asked = lambda name: values.get(name.replace(AGAIN, ""))  # noqa: E731 all that have the name take it
            fields = {k: (v[0], v[1] if asked(k) is None else "/" + asked(k) if v[0] == "/Btn" else asked(k), *v[2:]) for k, v in before["fields"].items()}
            got = facts(target, given)
            wrong = compare(dict(before, fields=fields, text=got["text"]), got, set(), lost)
            if scripted and "scripts that give form" not in " ".join(lost):
                wrong.append("SILENT LOSS of the scripts of a field")
            # The value must be seen, not only saved: a page with the field has to look different.
            page = next((min(before["seen_pages"][f[0]]) for f in texts + checks if before["seen_pages"].get(f[0])), None)
            if page is not None and not look_same(sound, target, [(page, page)], "", given or "", 0.0):
                wrong.append("the value is saved and not drawn")
            # And it must be that value. Spaces depend on how the lines were broken.
            for name in [f[0] for f in texts + lists] if "letters the font" not in " ".join(lost) else []:
                shown = (chosen[name][2] or chosen[name][0]) if name in chosen else values[name]
                bare = lambda t: "".join(t.split())  # noqa: E731
                for box in drawn(target, name, given or ""):
                    hidden = set(box) == {"*"}
                    if (bare(shown) not in bare(box) if name in chosen else bare(shown) != bare(box)) and not hidden:
                        wrong.append(f"{name}: {box[:40]!r} is drawn and {shown!r} was asked")
            return wrong + intact(target, lost)
        if any("letters at most" in spike("fill", path, folder / "x.pdf", f"{k}={v}", password=given)[2] for k, v in values.items()):
            values = {k: "7" if v == "Zoë 7" else v for k, v in values.items()}
        run("fill", ("fill", path, out("fill"), *(f"{k}={v}" for k, v in values.items())), filled)

    before = dict(before, text=sound_text)
    for level in ("light", "medium", "strong"):
        def reduced(target, lost):
            # What PDFium mended may be somewhat larger: the damaged file did not have all it needed.
            mended = sound.stat().st_size + 1024 if any(l.startswith("the damaged file") for l in lost) else 0
            if target.stat().st_size > max(len(data), mended):
                return ["larger than the original"]
            if target.read_bytes() == data:
                return []
            was_signed = any(v[0] == "/Sig" and v[1] for v in before["fields"].values())
            return whole(target, before, {"signature"} if was_signed else set(), lost) + look_alike(sound, *seen(target, given or ""), middle)
        run(f"reduce-{level}", ("reduce", path, out(f"reduce-{level}"), level), reduced)

    def locked(target, lost):
        import pikepdf
        try:
            pikepdf.open(target)
            return ["opens without the password"]
        except pikepdf.PasswordError:
            got = facts(target, "páss word")
            # Of a damaged file pdftotext can read less in the original than in the copy of qpdf, which says what there was.
            text = copied if got["text"] == copied else sound_text
            return compare(dict(before, encrypted=True, text=text), got, set(), lost) + look_same(sound, target, [(0, 0)], "", "páss word")
    run("protect", ("protect", path, out("protect"), "páss word"), locked)
    if out("protect").exists() and (not wanted or "unprotect" in wanted):
        run("unprotect", ("unprotect", out("protect"), out("unprotect")), lambda t, lost: whole(
            # The password had already taken off the claim to be PDF/A.
            t, dict(before, encrypted=False), set(), [*lost, "the claim to be"], pairs=[(0, 0)], base=sound), password="páss word")

    if entry["category"] in ("signed", "signed-ours"):
        trust = MADE / "signer.pem" if entry["category"] == "signed-ours" else None
        for op in ("save", "turn", "highlight", "sign", "fill", "join"):
            if out(op).exists() and (not wanted or op in wanted):
                found = signatures(out(op), trust)
                text = "; ".join(f"{s[0]}: bytes intact {s[1]}, valid {s[2]}, allowed change {s[3]} {s[4]}" for s in found) or "no signatures left"
                rows.append((name, f"signature after {op}", "info", 0, text))
    return rows


# What one file may take of the PC. The whole of it ends when it goes over, with everything it started.
MEGABYTES, SECONDS = 3000, 900


def apart(entry, wanted, megabytes, seconds):
    """The judge in a process of its own. A file that goes over the limits says so, and the others go on."""
    rows, why = alone(judge, (entry, wanted), megabytes, seconds)
    return rows + ([(entry["name"], "limits", "not finished", seconds, f"{len(rows)} checks done; {why}")] if why else [])


def written_oddly(files, folder):
    """Each file in the seven ways of odd.py, which all say the same. Those that pikepdf cannot read are left out."""
    import shutil

    from .odd import make
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    out = []
    for entry in files:
        try:
            made = make(entry["path"], folder, password=entry.get("password") or "")
        except Exception as error:  # noqa: BLE001 the file is damaged, or what odd.py cannot write
            print(f"{entry['name']}: not written in other ways, {type(error).__name__} {str(error)[:80]}")
            continue
        out += [dict(name=p.name, path=p, category="odd") for p in made]
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("names", nargs="*", help="beginnings of file names; all without them")
    parser.add_argument("--ops", help="only these operations, with commas")
    parser.add_argument("--folder", type=Path, help="every PDF of another folder, instead of the usual files")
    parser.add_argument("--big", action="store_true", help="also the files over 20 MB")
    parser.add_argument("--odd", action="store_true", help="those files written in seven other ways that say the same (odd.py), instead of the files")
    parser.add_argument("--seconds", type=int, default=SECONDS, help="time for each file")
    parser.add_argument("--megabytes", type=int, default=MEGABYTES, help="memory for each process")
    parser.add_argument("--jobs", type=int, default=5)
    args = parser.parse_args()
    known = corpus()
    if args.folder:
        known = [dict(name=p.name, path=p.resolve(), category="other") for p in sorted(args.folder.glob("*.pdf"))]
    files = [e for e in known if e["category"] != "bomb" and (not args.names or e["name"].startswith(tuple(args.names)))]
    files = [e for e in files if args.big or args.names or e["path"].stat().st_size < BIG]
    if args.odd:
        files = written_oddly([e for e in files if e["category"] not in ("hostile", "damaged") and not e.get("limited")], WORK / "odd" / (args.names[0] if args.names else "all"))
    files.sort(key=lambda e: -e["path"].stat().st_size)
    ops = set(args.ops.split(",")) if args.ops else None
    rows = []
    with ThreadPoolExecutor(args.jobs) as pool:  # each one waits for a process
        for result in pool.map(lambda e: apart(e, ops, args.megabytes, args.seconds), files):
            rows += result
    rows.sort()
    sys.stdout.reconfigure(encoding="utf-8")
    (OUT / "judge.json").write_text(json.dumps(rows, indent=0, ensure_ascii=False), encoding="utf-8")
    bad = [r for r in rows if r[2].isupper()]
    for r in bad:
        print("\t".join(map(str, r)))
    table = {}
    for r in rows:
        if r[2] != "info":
            table.setdefault(r[1], {}).setdefault(r[2], []).append(r)
    print(f"\n| {'Operation':16} | fine | said a loss | refused | wrong |\n|---|---|---|---|---|")
    for op, by in sorted(table.items()):
        fine, said = by.get("fine", []), [r for r in by.get("fine", []) if r[4]]
        wrong = sum(len(v) for k, v in by.items() if k.isupper())
        print(f"| {op:16} | {len(fine)} | {len(said)} | {len(by.get('refused', [])) + len(by.get('both refuse', []))} | {wrong} |")
    if blind := [r[0] for r in rows if r[2] == "no judge opens it"]:
        print(f"\nNothing is known of {', '.join(blind)}: no judge opens it.")
    for r in rows:
        if r[2] in ("not compared", "not finished"):
            print(f"\n{r[2]}: {r[0]}, {r[4]}")
    print(f"\n{len(files)} files, {sum(r[2] != 'info' for r in rows)} checks, {len(bad)} wrong. Detail in judge.json")
    return bool(bad)


if __name__ == "__main__":
    raise SystemExit(main())
