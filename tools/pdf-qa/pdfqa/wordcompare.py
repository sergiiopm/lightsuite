"""Compares two documents by what they mean: the one that was printed to PDF and the one that came back."""
import re
from bisect import bisect_left
from collections import Counter, defaultdict
from difflib import SequenceMatcher

from .wordread import family

# What is counted, in the order of the table. `right of total` in all of them.
MEASURES = ("words", "order", "spaces", "cuts", "bold", "italic", "underline", "raised", "size", "color", "font", "align", "headings", "lists", "tables", "merged", "cells", "pictures", "links", "header", "page")
LATIN = re.compile(r"[!-~\u00a1-\u024f]")


def rising(pairs):
    """The longest run of pairs that go up on both sides."""
    tails, places, back = [], [], []
    for n, (_, b) in enumerate(pairs):
        at = bisect_left(tails, b)
        tails[at:at + 1], places[at:at + 1] = [b], [n]
        back.append(places[at - 1] if at else -1)
    out, at = [], places[-1] if places else -1
    while at >= 0:
        out.append(pairs[at])
        at = back[at]
    return out[::-1]


def align(a, b):
    """Pairs of places with the same word, in order in both. First the words that appear once, then what is between them."""
    out, waiting = [], [(0, len(a), 0, len(b))]
    while waiting:
        i, j, k, m = waiting.pop()
        while i < j and k < m and a[i] == b[k]:
            out.append((i, k))
            i, k = i + 1, k + 1
        while i < j and k < m and a[j - 1] == b[m - 1]:
            j, m = j - 1, m - 1
            out.append((j, m))
        if i == j or k == m:
            continue
        found = []
        for size in (3, 1):  # three words in a row are a better anchor than one
            left, right = {}, {}
            for table, words, low, high in ((left, a, i, j), (right, b, k, m)):
                for n in range(low, high - size + 1):
                    key = tuple(words[n:n + size])
                    table[key] = -1 if key in table else n
            found = rising([(n, right[key]) for key, n in left.items() if n >= 0 and right.get(key, -1) >= 0])
            if found:
                break
        if found:
            edge = (i, k)
            for x, y in found:
                if x >= edge[0] and y >= edge[1]:
                    waiting.append((edge[0], x, edge[1], y))
                    out.append((x, y))
                    edge = (x + 1, y + 1)
            waiting.append((edge[0], j, edge[1], m))
        elif (j - i) * (m - k) < 4_000_000:
            for block in SequenceMatcher(None, a[i:j], b[k:m], False).get_matching_blocks():
                out += [(i + block.a + n, k + block.b + n) for n in range(block.size)]
    return sorted(out)


def glued(a, b, pairs):
    """Words with the same letters and other spaces: `hel lo` for `hello`. Between two pairs that agree."""
    out, last = [], (-1, -1)
    for x, y in [*pairs, (len(a), len(b))]:
        i, k = last[0] + 1, last[1] + 1
        while i < x and k < y:
            p, q, left, right = i + 1, k + 1, a[i], b[k]
            while left != right and (p < x or q < y):
                if len(left) < len(right) and p < x:
                    left, p = left + a[p], p + 1
                elif len(right) < len(left) and q < y:
                    right, q = right + b[q], q + 1
                else:
                    break
            if left == right:
                out.append((range(i, p), range(k, q)))
                i, k = p, q
            else:
                i, k = (i + 1, k) if x - i >= y - k else (i, k + 1)
        last = (x, y)
    return out


def short(words, count=8):
    return " ".join(words[:count]) + (f" … ({len(words)} words)" if len(words) > count else "")


def runs(places):
    out = []
    for n in sorted(places):
        if out and n == out[-1][-1] + 1:
            out[-1].append(n)
        else:
            out.append([n])
    return out


def near(a, b):
    return all(abs(int(a[n:n + 2], 16) - int(b[n:n + 2], 16)) <= 8 for n in (0, 2, 4)) if len(a) == len(b) == 6 else a == b


def compare(want, got, pages=2):
    """({measure: [right, total]}, [(measure, note)]) of a document and what came back of it."""
    score, notes = {m: [0, 0] for m in MEASURES}, []

    def count(measure, right, total=1, note=""):
        score[measure][0] += right
        score[measure][1] += total
        if note and right < total:
            notes.append((measure, note))
    a, b = [w.text for w in want.words], [w.text for w in got.words]

    # ---- words. The body first. Boxes and notes have no fixed place in the text, so each is looked for in what is left.
    flow = [n for n, w in enumerate(want.words) if want.paras[w.para].where == "body"]
    pairs = [(flow[i], k) for i, k in align([a[n] for n in flow], b)]
    joined = [([flow[i] for i in left], list(right)) for left, right in glued([a[n] for n in flow], b, align([a[n] for n in flow], b))]
    taken = {k for _, k in pairs} | {k for _, right in joined for k in right}
    for para in want.paras:
        if para.where != "body" and para.words:
            left = [k for k in range(len(b)) if k not in taken]
            inside = align([a[n] for n in para.words], [b[k] for k in left])
            pairs += [(para.words[i], left[k]) for i, k in inside]
            taken |= {left[k] for _, k in inside}
    match = dict(pairs)
    done = set(match) | {n for left, _ in joined for n in left}
    lost, spare = [n for n in range(len(a)) if n not in done], defaultdict(list)
    for k in range(len(b)):
        if k not in taken:
            spare[b[k]].append(k)
    moved, missing = [], []
    for n in lost:
        if spare[a[n]]:
            match[n] = spare[a[n]].pop(0)
            taken.add(match[n])
            moved.append(n)
        else:
            missing.append(n)
    # Words that went to the header of the result are not lost, but they are not where they were.
    top = Counter(w for part in got.header + got.footer for w in part)
    astray = [n for n in missing if top[a[n]]]
    missing = [n for n in missing if not top[a[n]]]
    count("words", len(a) - len(missing), len(a))
    for run in runs(missing)[:12]:
        notes.append(("words", f"missing: {short([a[n] for n in run])}"))
    if astray:
        notes.append(("order", f"in the header and not in the text: {short([a[n] for n in astray])}"))
    count("order", len(a) - len(missing) - len(moved) - len(astray), len(a) - len(missing))
    for run in runs(moved)[:6]:
        notes.append(("order", f"out of order: {short([a[n] for n in run])}"))
    count("spaces", len(a) - sum(len(left) for left, _ in joined), len(a))
    for left, right in joined[:6]:
        notes.append(("spaces", f"{' '.join(a[n] for n in left)} came as {' '.join(b[k] for k in right)}"))

    # ---- what is in the result and was not in the text
    wanted_top = Counter(w for part in want.header + want.footer for w in part)
    known, aside, extra = Counter(a), want.aside.copy(), [k for k in range(len(b)) if k not in taken]
    invented, repeated, heads = [], [], []
    for k in extra:
        if wanted_top[b[k]] or got.words[k].text.isdigit() and want.numbered:
            heads.append(k)
        elif len(b[k]) == 1 and not b[k].isalnum():
            continue  # a bullet written as a letter: the lists say it
        elif want.drawings and re.fullmatch(r"[\d.,%]+", b[k]):
            continue  # the scale of a chart is not in the document
        elif want.numbered and re.fullmatch(r"[ivxl]+", b[k]):
            heads.append(k)
        elif aside[b[k]] > 0:
            aside[b[k]] -= 1
        elif known[b[k]]:
            repeated.append(k)
        elif not want.equations:
            invented.append(k)
    score["words"][1] += len(invented) + len(repeated)
    for kind, places in (("invented", invented), ("repeated", repeated)):
        for run in runs(places)[:6]:
            notes.append(("words", f"{kind}: {short([b[k] for k in run])}"))

    # ---- header and footer. With one page nobody can tell them from the text.
    if wanted_top:
        mine = Counter(b[k] for k in heads) if pages < 2 else Counter()
        gone = [w for w in wanted_top if not w.isdigit() and not top[w] and not mine[w]]
        there = [w for w in wanted_top if not w.isdigit()]
        count("header", len(there) - len(gone), len(there), f"not in the header or footer: {short(gone)}")
        if pages > 1:
            loose = [k for k in heads if wanted_top[b[k]] and not b[k].isdigit()]
            count("header", int(not loose), 1, f"header or footer left in the text: {short([b[k] for k in loose])}")
            if want.numbered:
                count("header", int(got.numbered), 1, "the number of the page is not a field")
    elif top:
        count("header", 0, 1, f"a header that was not there: {short(list(top.elements()))}")

    # ---- paragraphs
    first = {p.words[0] for p in got.paras if p.words}
    last = {p.words[-1] for p in got.paras if p.words}
    whole = dict(match)
    for left, right in joined:
        whole[left[0]], whole[left[-1]] = right[0], right[-1]
    ends = {left[-1]: right[-1] for left, right in joined}
    fair, twins = [], {}
    for n, para in enumerate(want.paras):
        if not para.words:
            continue
        here = [whole[w] for w in para.words if w in whole]
        if not here:
            count("cuts", 0, 1)
            continue
        homes = Counter(got.words[k].para for k in here)
        twin = homes.most_common(1)[0][0]
        twins[n] = twin
        begins = whole.get(para.words[0]) in first
        finishes = ends.get(para.words[-1], whole.get(para.words[-1])) in last
        inner = [w for w in para.words[1:] if w in whole and whole[w] in first and w not in para.lines]
        note = "" if begins and finishes and not inner else ("cut in the middle: … " + short([a[w] for w in range(inner[0], para.words[-1] + 1)], 5) if inner else "joined to another: " + short([a[w] for w in para.words], 6))
        count("cuts", int(not note), 1, note)
        if not note:
            fair.append((n, twin))

    # ---- the look of each letter
    wrong, totals = defaultdict(Counter), Counter()
    together = [([n], [k]) for n, k in match.items()] + joined
    for left, right in together:
        one, two = [x for n in left for x in zip(a[n], want.words[n].looks)], [x for k in right for x in zip(b[k], got.words[k].looks)]
        if len(one) != len(two):
            continue
        contents = want.paras[want.words[left[0]].para].toc  # Word does not draw the look of a link in a table of contents
        for (letter, x), (_, y) in zip(one, two):
            if x is None or y is None or not LATIN.match(letter):
                continue
            totals["all"] += 1
            for name in ("bold", "italic", "underline"):
                if contents and name == "underline":
                    continue
                if getattr(x, name) or getattr(y, name):
                    totals[name] += 1
                if getattr(x, name) != getattr(y, name):
                    wrong[name][f"{'lost' if getattr(x, name) else 'made up'}", left[0]] += 1
            if not contents and not near(x.color, y.color):
                wrong["color"][f"{x.color} came as {y.color}", left[0]] += 1
            if x.raised or y.raised:
                totals["size"] -= 1
                totals["raised"] += 1
                if x.raised != y.raised:
                    wrong["raised"][f"{x.raised or 'normal'} came as {y.raised or 'normal'}", left[0]] += 1
            elif abs(x.size - y.size) > 0.5:
                wrong["size"][f"{x.size:g} came as {y.size:g}", left[0]] += 1
            if family(x.font) != family(y.font):
                wrong["font"][f"{x.font} came as {y.font}", left[0]] += 1
    for name in ("bold", "italic", "underline", "raised", "size", "color", "font"):
        # Of the letters that are bold in one of the two. Over all the letters, losing every bold would still look like 97 %.
        total = totals[name] if name in ("bold", "italic", "underline", "raised") else totals["all"] + totals["size"] * (name == "size")
        count(name, total - sum(wrong[name].values()), total)
    for name, table in wrong.items():
        kinds, places = Counter(), {}
        for (what, place), times in table.items():
            kinds[what] += times
            places.setdefault(what, place)
        for what, times in kinds.most_common(4):
            notes.append((name, f"{what}, {times} letters, as in: {short(a[places[what]:], 4) if len(a) < 5000 else a[places[what]]}"))

    # ---- what a paragraph is
    for n, twin in twins.items():
        x, y = want.paras[n], got.paras[twin]
        text = short([a[w] for w in x.words], 6)
        if x.heading or y.heading:
            if x.heading == -1:  # a title may come as a title or as a heading
                count("headings", int(bool(y.heading)), 1, f"title came as text: {text}")
            else:
                same = x.heading == y.heading or x.heading > 3 and y.heading >= 3
                count("headings", int(same), 1, f"{'heading ' + str(x.heading) if x.heading else 'text'} came as {'heading ' + str(y.heading) if y.heading > 0 else 'title' if y.heading else 'text'}: {text}")
        if x.listed or y.listed:
            if not x.listed and re.match(r"^\W?\w{1,4}[.)]$|^typed", x.marker or a[x.words[0]]):
                continue  # a number written by hand may become a list
            number = x.marker == y.marker or "•" in (x.marker, y.marker) and x.marker == y.marker
            note = "" if y.listed and x.listed and number and x.level == y.level else (
                f"list came as text{' ' + y.marker if y.marker else ''}: " if not y.listed else "text came as a list: " if not x.listed else f"{x.marker} level {x.level + 1} came as {y.marker} level {y.level + 1}: ")
            count("lists", int(not note), 1, note + text)
    for n, twin in fair:
        x, y = want.paras[n], got.paras[twin]
        size = sum(len(a[w]) + 1 for w in x.words)
        # In one line, justified and to the left are the same thing in a PDF.
        same = x.align == y.align or size < 90 and {x.align, y.align} <= {"left", "both"}
        count("align", int(same), 1, f"{x.align} came as {y.align}: {short([a[w] for w in x.words], 6)}")

    # ---- tables
    used = set()
    of = defaultdict(Counter)
    for n, twin in twins.items():
        if want.paras[n].cell:
            of[want.paras[n].cell[0]][got.paras[twin].cell[0] if got.paras[twin].cell else -1] += len(want.paras[n].words)
    for n, table in enumerate(want.tables):
        if not any(table.cells.values()):
            continue
        name = f"table {n + 1} ({table.rows}x{table.cols}{'' if table.lines else ', without lines'})"
        homes = of[n]
        twin = max(homes, key=homes.get) if homes else -1
        if twin == -1 or twin in used:
            count("tables", 0, 1, f"{name} came as text" if twin == -1 else f"{name} is inside another table")
            count("cells", 0, len(table.cells))
            count("merged", 0, len(table.merged))
            continue
        used.add(twin)
        pieces = sum(1 for t in homes if t >= 0)
        other = got.tables[twin]
        good = (table.rows, table.cols) == (other.rows, other.cols) and pieces == 1
        count("tables", int(good), 1, f"{name} came as {other.rows}x{other.cols}{f', in {pieces} pieces' if pieces > 1 else ''}")
        count("merged", len(table.merged & other.merged), len(table.merged | other.merged), f"{name}: merged cells {sorted(table.merged)[:4]} came as {sorted(other.merged)[:4]}")
        squash = lambda text: re.sub(r"\s", "", text)
        bad = [key for key, text in table.cells.items() if squash(text) != squash(other.cells.get(key, "\0"))]
        count("cells", len(table.cells) - len(bad), len(table.cells), f"{name}: {len(bad)} cells differ, row {bad[0][0] + 1} column {bad[0][1] + 1} is {other.cells.get(bad[0], 'not there')[:40]!r} and was {table.cells[bad[0]][:40]!r}" if bad else "")
    kept = {t for home in of.values() for t in home}
    for n, t in enumerate(got.tables):
        if n not in used and n not in kept and any(t.cells.values()):
            count("tables", 0, 1, f"a table of {t.rows}x{t.cols} that was not there: {short(' '.join(t.cells.values()).split(), 6)}")

    # ---- pictures
    free = list(got.pictures)
    for w, h in want.pictures:
        same = next((p for p in free if abs(p[0] - w) <= max(2, w * 0.04) and abs(p[1] - h) <= max(2, h * 0.04)), None)
        turned = same or next((p for p in free if abs(p[0] - h) <= max(2, h * 0.04) and abs(p[1] - w) <= max(2, w * 0.04)), None)
        if turned:
            free.remove(turned)
        count("pictures", int(bool(turned)), 1, f"a picture of {w:.0f}x{h:.0f} is not there at its size")
    if len(free) > want.drawings + want.equations and len(got.pictures) > len(want.pictures) + want.drawings + want.equations:
        count("pictures", 0, 1, f"{len(got.pictures)} pictures for {len(want.pictures)} and {want.drawings} drawings")
    if want.drawings:
        spares = len(got.pictures) + got.drawings - len(want.pictures)
        count("pictures", min(want.drawings, max(0, spares)), want.drawings, f"{want.drawings} charts, diagrams or shapes came as {max(0, spares)}")

    # ---- links
    groups = defaultdict(list)
    for n, w in enumerate(want.words):
        if w.link:
            groups[w.para, w.link].append(n)
    for (_, link), places in groups.items():
        there = [got.words[whole[n]].link for n in places if n in whole]
        plain = lambda t: t.rstrip("/").lower()
        good = any(t.startswith("#") if link.startswith("#") else plain(t) == plain(link) for t in there)
        count("links", int(good), 1, f"{link}: {short([a[n] for n in places], 5)} leads to {next(iter(there), '') or 'nothing'}")
    outside = Counter(w.link for w in got.words if w.link and not w.link.startswith("#")) - Counter(w.link for w in want.words for _ in range(99) if w.link)
    outside = {t for t in outside if t.rstrip("/").lower() not in {w.link.rstrip("/").lower() for w in want.words}}
    if outside and len(a) < 5000:
        count("links", 0, len(outside), f"links that were not there: {short(sorted(outside), 3)}")

    # ---- page
    if want.sections and got.sections:
        x, y = want.sections[0], got.sections[0]
        for name, room in (("width", 2), ("height", 2), ("left", 7), ("right", 12), ("top", 20), ("bottom", 40)):
            count("page", int(abs(x[name] - y[name]) <= room), 1, f"{name} {x[name]:.0f} came as {y[name]:.0f}")
        for name, key in (("sizes of page", lambda s: (round(s["width"] / 4), round(s["height"] / 4))), ("columns", lambda s: s["cols"])):
            one, two = {key(s) for s in want.sections}, {key(s) for s in got.sections}
            if len(one) > 1 or len(two) > 1 or name == "columns" and one != two:
                count("page", len(one & two), len(one | two), f"{name} {sorted(one)} came as {sorted(two)}")
    return score, notes
