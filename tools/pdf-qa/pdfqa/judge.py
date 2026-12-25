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
from concurrent.futures import ProcessPoolExecutor

from .paths import ENGINES, MADE, OUT, SPIKE, WORK, corpus

BIG = 20_000_000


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
            return ("page", new[where[1]])
        return where

    def prune(marks):
        """Bookmarks as a tree: one that leads out goes, unless something under it stays."""
        out, i = [], 0
        while i < len(marks):
            depth, title, where = marks[i]
            end = i + 1
            while end < len(marks) and marks[end][0] > depth:
                end += 1
            inside, to = prune(marks[i + 1:end]), lead(where, "bookmarks" if end == i + 1 else "")
            if inside or to != ("nothing", None) or where == ("nothing", None):
                out += [(depth, title, to), *inside]
            i = end
        return out

    fields = {}
    for name, (kind, value, boxes, looks) in f["fields"].items():
        where = f["field_pages"].get(name, set())
        if kind == "/Sig":
            if value:
                said.add("signature")
            continue
        if not where or where & set(keep):
            fields[name] = (kind, value)
    return dict(
        f, pages=len(keep), boxes=[f["boxes"][k] for k in keep], text=[f["text"][k] if k < len(f["text"]) else "" for k in keep],
        bookmarks=prune(f["bookmarks"]),
        notes=[sorted([(k, r, lead(w, "links") if k == "/Link" else w) for k, r, w in f["notes"][p]], key=repr) for p in keep],
        fields=fields, tags=f["tags"] and [f["tags"][k] for k in keep], labels=f["labels"] and [f["labels"][k] for k in keep],
    ), said - {""}


def join(a, b):
    """The second file after the first. Names that clash get a number."""
    by, said = a["pages"], set()

    def free(name, taken):
        if name not in taken:
            return name
        return next(f"{name}-{n}" for n in range(2, 10**6) if f"{name}-{n}" not in taken)

    move = lambda w: ("page", w[1] + by) if w[0] == "page" and w[1] is not None else w  # noqa: E731
    fields = dict(a["fields"])
    tops = {n.split(".")[0] for n in fields}
    renamed = {}
    for name, value in b["fields"].items():
        top, _, rest = name.partition(".")
        renamed.setdefault(top, free(top, tops | set(renamed.values())))
        if renamed[top] != top:
            said.add("fields")
        fields[renamed[top] + ("." + rest if rest else "")] = value
    files = dict(a["attachments"])
    for name, sha in b["attachments"].items():
        files[free(name, files)] = sha
    labels = None
    if a["labels"] or b["labels"]:
        labels = (a["labels"] or [str(i + 1) for i in range(by)]) + (b["labels"] or [str(i + 1) for i in range(b["pages"])])
    tags = None
    if a["tags"] is not None or b["tags"] is not None:
        tags = (a["tags"] or [[]] * by) + (b["tags"] or [[]] * b["pages"])
        if (a["tags"] is None) != (b["tags"] is None):
            said.add("tagging")
    return dict(
        a, pages=by + b["pages"], boxes=a["boxes"] + b["boxes"], text=a["text"] + b["text"],
        bookmarks=a["bookmarks"] + [(d, t, move(w)) for d, t, w in b["bookmarks"]],
        notes=a["notes"] + [sorted([(k, r, move(w) if k == "/Link" else w) for k, r, w in p], key=repr) for p in b["notes"]],
        fields=fields, attachments=files, layers=a["layers"] + b["layers"], tags=tags, labels=labels,
    ), said


ANNOUNCED = {"links": "links that led", "bookmarks": "bookmarks that led", "signature": "signature", "fields": "form fields",
             "tagging": "tagging"}


def compare(want, got, said, lost):
    """Every difference between what must be there and what is, plus the losses nobody mentioned."""
    wrong = []
    for key in ("pages", "boxes", "text", "bookmarks", "notes", "attachments", "layers", "tags", "labels", "encrypted"):
        a, b = want[key], got[key]
        if key == "tags" and not (a and any(a)) and not (b and any(b)):
            continue
        if a != b:
            detail = ""
            if isinstance(a, list) and isinstance(b, list):
                at = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
                detail = f" at {at}: {str(a[at:at + 1])[:90]} is {str(b[at:at + 1])[:90]}"
            elif not isinstance(a, (list, dict)):
                detail = f": {a} is {b}"
            wrong.append(f"{key}{detail}")
    plain = {n: v[:2] for n, v in got["fields"].items()}
    expected = {n: v[:2] for n, v in want["fields"].items()}
    if plain != expected:
        odd = sorted(set(plain.items()) ^ set(expected.items()))
        wrong.append(f"fields: {odd[:2]}"[:160])
    if got["parents"] > want["parents"]:
        wrong.append(f"tags: {got['parents']} pages without their tags in the parent tree")
    text = "\n".join(lost)
    wrong += [f"SILENT LOSS of {s}" for s in said if ANNOUNCED[s] not in text]
    return wrong


# ---------------------------------------------------------------- one file

def look_same(a, b, pairs, pw_a="", pw_b="", limit=0.05):
    from .draw import difference, draw
    first, second = draw(a, [p[0] for p in pairs], pw_a), draw(b, [p[1] for p in pairs], pw_b)
    worst = max((difference(x, y)[0] for x, y in zip(first, second)), default=0)
    return [f"picture: {worst:.2f} % of the pixels of a page differ"] if worst > limit else []


def look_alike(a, b, password, pages):
    """For pictures made smaller: each pixel may change a little, but no square of 8 by 8 may change much."""
    from .draw import draw, gap
    worst = max((gap(x, y) for x, y in zip(draw(a, pages), draw(b, pages, password))), default=0)
    return [f"picture: {worst:.2f} % of a page looks different"] if worst > 0.2 else []


def syntax(path, password=""):
    import pikepdf
    with pikepdf.open(path, password=password) as pdf:
        return pdf.check_pdf_syntax() if hasattr(pdf, "check_pdf_syntax") else pdf.check()


def judge(entry, wanted=None, spoil=None):
    """Rows (file, operation, status, seconds, detail) for one file.

    `spoil` breaks each result before it is checked, to prove that the judge sees it (selftest.py)."""
    from .draw import draw
    from .facts import facts, opens_in_pypdf, pdftotext, plain, reference, signatures
    warnings.simplefilter("ignore")
    path, name, stem = entry["path"], entry["name"], entry["name"][:-4]
    given = entry.get("password")
    folder = OUT / "judge" / stem
    folder.mkdir(parents=True, exist_ok=True)
    gc.collect()  # closes what an earlier check left open
    for old in folder.rglob("*.pdf"):  # a result of another day must not pass for one of today
        old.unlink()
    rows, data = [], path.read_bytes()
    try:
        before = facts(path, given)
    except Exception as error:  # noqa: BLE001 damaged on purpose
        code, _, why, _ = spike("delete", path, folder / "x.pdf", "1", password=given)
        return [(name, "open", "both refuse" if code in (1, 3, 4) else "no judge opens it", 0, f"{type(error).__name__}; spike: {why}"[:160])]
    n = before["pages"]
    sound, bare = reference(path, folder / "sound.pdf", given), reference(path, folder / "bare.pdf", given, bare=True)
    bare_text, sound_text = (t + [""] * (n - len(t)) for t in (pdftotext(bare), pdftotext(sound)))
    with_xfa = pdftotext(reference(path, folder / "unsigned.pdf", given, bare=True, xfa=True))
    try:
        broken = len(syntax(path, given or ""))
    except Exception:  # noqa: BLE001
        broken = 1
    try:
        second_reader = opens_in_pypdf(path, given) == n
    except Exception:  # noqa: BLE001 pypdf cannot read the original either
        second_reader = False
    # PDFium does not open what encrypts its content and not its strings, not even the original.
    closed = bool(given) and draw(path, [0], given)[0] is None
    seen = lambda target, password: (plain(target, password), "") if closed and password == given else (target, password)  # noqa: E731
    beta = next(e for e in corpus() if e["name"] == "made-beta.pdf")["path"]
    middle, every = sorted({0, n // 2, n - 1}), list(range(n))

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
        if not broken and (problems := syntax(target, password)):
            wrong.append(f"qpdf: {problems[0]}")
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
        lambda t, lost: whole(t, want, said, lost, pairs=[(p, p) for p in sorted({0, half[-1]})]), folder / "split" / "1.pdf")
    if n > 1:
        rest, gone = pick(before, every[1:])
        run("delete", ("delete", path, out("delete"), "1"), lambda t, lost: whole(t, rest, gone, lost, pairs=[(n - 1, n - 2)]))
        turned, away = pick(before, every[::-1])
        run("order", ("order", path, out("order"), ",".join(str(p + 1) for p in every[::-1])),
            lambda t, lost: whole(t, turned, away, lost, pairs=[(0, n - 1)])) if n < 60 else None
    other = facts(beta)
    alone, a1 = pick(before, every)
    both, a2 = join(alone, other)
    run("join", ("join", out("join"), path, beta), lambda t, lost: whole(t, both, a1 | a2, lost, pairs=[(p, p) for p in middle]))
    after, a3 = join(other, alone)
    run("join-after", ("join", out("join-after"), beta, path), lambda t, lost: whole(t, after, a1 | a3, lost, pairs=[(p, p + other["pages"]) for p in middle]))

    before = appended_text
    boxes = [(b, (r + 90) % 360) if i == 0 else (b, r) for i, (b, r) in enumerate(before["boxes"])]
    run("turn", ("turn", path, out("turn"), "1", "90"), lambda t, lost: appended(t, dict(before, boxes=boxes, text=facts(t, given)["text"]), lost, given or "", [(p, p) for p in middle if p]))

    words = next((w for page in before["text"] for w in re.findall(r"[A-Za-z]{5,}", page)), None)
    if words and n < 400:
        def marked(target, lost):
            got = facts(target, given)
            added = sum(len(p) for p in got["notes"]) - sum(len(p) for p in before["notes"])
            wrong = [] if added > 0 or not lost else ["nothing was marked"]
            clean = dict(got, notes=[sorted([x for x in p if not (x[0] == "/Highlight" and x[2] == "judge")], key=repr) for p in got["notes"]])
            wrong += compare(before, clean, set(), lost)
            return wrong + intact(target, lost)
        run("highlight", ("highlight", path, out("highlight"), words, "judge"), marked)
    run("sign", ("sign", path, out("sign"), "1", "200", "200"), lambda t, lost: appended(
        t, dict(before, notes=[sorted(p + [x for x in facts(t, given)["notes"][0] if x[0] == "/Ink" and x not in p], key=repr) if i == 0 else p
                               for i, p in enumerate(before["notes"])]), lost, given or "", [(p, p) for p in middle if p]))

    code, _, _, listing = spike("info", path, password=given)
    free = [l.split("\t")[1:] for l in listing.splitlines() if l.startswith("field\t")] if code == 0 else []
    texts = [f for f in free if f[1] == "Text" and not f[2]][:3]
    checks = [f for f in free if f[1] in ("Check", "Radio") and not f[2] and f[4]][:2]
    if texts or checks:
        values = {f[0]: "Zoë 7" for f in texts} | {f[0]: f[4].split("|")[0] for f in checks}

        def filled(target, lost):
            fields = {k: (v[0], ("/" + values[k] if v[0] == "/Btn" else values[k]) if k in values else v[1]) for k, v in before["fields"].items()}
            got = facts(target, given)
            wrong = compare(dict(before, fields=fields, text=got["text"]), got, set(), lost)
            # The value must be seen, not only saved: a page with the field has to look different.
            page = next((min(before["field_pages"][f[0]]) for f in texts + checks if before["field_pages"].get(f[0])), None)
            if page is not None and not look_same(sound, target, [(page, page)], "", given or "", 0.0):
                wrong.append("the value is saved and not drawn")
            return wrong + intact(target, lost)
        if any("letters at most" in spike("fill", path, folder / "x.pdf", f"{k}={v}", password=given)[2] for k, v in values.items()):
            values = {k: "7" if v == "Zoë 7" else v for k, v in values.items()}
        run("fill", ("fill", path, out("fill"), *(f"{k}={v}" for k, v in values.items())), filled)

    before = dict(before, text=sound_text)
    for level in ("light", "medium", "strong"):
        def reduced(target, lost):
            if target.stat().st_size > len(data):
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
            return compare(dict(before, encrypted=True), facts(target, "páss word"), set(), lost) + look_same(sound, target, [(0, 0)], "", "páss word")
    run("protect", ("protect", path, out("protect"), "páss word"), locked)
    if out("protect").exists() and (not wanted or "unprotect" in wanted):
        run("unprotect", ("unprotect", out("protect"), out("unprotect")), lambda t, lost: whole(t, dict(before, encrypted=False), set(), lost, pairs=[(0, 0)], base=sound), password="páss word")

    if entry["category"] in ("signed", "signed-ours"):
        trust = MADE / "signer.pem" if entry["category"] == "signed-ours" else None
        for op in ("save", "turn", "highlight", "sign", "fill", "join"):
            if out(op).exists() and (not wanted or op in wanted):
                found = signatures(out(op), trust)
                text = "; ".join(f"{s[0]}: bytes intact {s[1]}, valid {s[2]}, allowed change {s[3]} {s[4]}" for s in found) or "no signatures left"
                rows.append((name, f"signature after {op}", "info", 0, text))
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("names", nargs="*", help="beginnings of file names; all without them")
    parser.add_argument("--ops", help="only these operations, with commas")
    parser.add_argument("--big", action="store_true", help="also the files over 20 MB")
    parser.add_argument("--jobs", type=int, default=5)
    args = parser.parse_args()
    files = [e for e in corpus() if e["category"] != "bomb" and (not args.names or e["name"].startswith(tuple(args.names)))]
    files = [e for e in files if args.big or args.names or e["path"].stat().st_size < BIG]
    files.sort(key=lambda e: -e["path"].stat().st_size)
    ops = set(args.ops.split(",")) if args.ops else None
    rows = []
    with ProcessPoolExecutor(args.jobs) as pool:
        for result in pool.map(judge, files, [ops] * len(files)):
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
    print(f"\n{len(files)} files, {sum(r[2] != 'info' for r in rows)} checks, {len(bad)} wrong. Detail in judge.json")
    return bool(bad)


if __name__ == "__main__":
    raise SystemExit(main())
