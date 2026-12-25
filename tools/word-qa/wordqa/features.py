"""What the dialogs of the app wrote, against what Word finds in the file.

`expect` comes from editor/features.ts, `seen` from the `examine` operation.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path

RED = 0x2020C0  # C02020, as Word numbers it
STARTS = {"continuous": 0, "nextColumn": 1, "nextPage": 2, "evenPage": 3, "oddPage": 4}


def clean(text: str) -> str:
    return re.sub(r"[\s\xa0]+", " ", re.sub("[\x00-\x08\x0e-\x1f]", "", text)).strip()


def without_page(entry: str) -> str:
    """The page depends on where each program breaks the pages, which the layout tests cover."""
    return re.sub(r"\s*[\dIVXLCivxlc]+$", "", clean(entry))


def check(name: str, before: dict, after: dict, seen: dict, target: dict) -> list[str]:
    # Only the real app lays out pages like Word, so only there the numbers of pages count.
    paged, name = name.startswith("app-"), name.removeprefix("app-")
    expect, found = target.get("expect", {}), []

    def same(what: str, wanted, got) -> None:
        close = abs(wanted - got) <= 0.06 if isinstance(wanted, float) and isinstance(got, (int, float)) else wanted == got
        if not close:
            found.append(f"{what}: {str(wanted)[:90]!r} in the editor, {str(got)[:90]!r} in Word")

    if name == "language":
        # Word writes a date in the language of the text around it.
        dates = [f for f in seen["fields"] if f["code"] == 'DATE \\@ "dddd, d MMMM yyyy"']
        for field in dates:
            same("date", clean(field["before"]), clean(field["after"]))
        if not dates:
            found.append("the date is not there")
        same(f"merged amount in {expect['language']}", "12.345,50" if expect["language"].startswith("es") else "12,345.50", expect["amount"])
    if name in ("toc", "captions", "references", "f9"):
        for field in seen["fields"]:
            old, new = clean(field["before"]), clean(field["after"])
            if re.search("Error!|¡Error", new):
                found.append(f"Word cannot update {{{field['code']}}}: {new[:80]!r}, the editor wrote {old[:80]!r}")
            elif field["code"].startswith(("PAGEREF", "TOC", "HYPERLINK")):
                continue
            elif field["code"].startswith(("SEQ", "REF")):
                same(f"{{{field['code']}}}", old, new)
    if name in ("toc", "f9"):
        if name == "toc":
            same("tables of contents", expect["tables"], len(seen["contents"]))
        for table in seen["contents"]:
            ours, words = ([clean(x) if paged else without_page(x) for x in table[k].split("\r") if clean(x)] for k in ("before", "after"))
            words = [x for x in words if x != "/" and not re.fullmatch(r"/ \d+", x)]  # a page ends inside the table
            if paged and len(words) == 2 * len(ours):
                # With changes tracked, Word leaves the old ones struck and cuts the new ones into pieces.
                words = [without_page(x) for x in words[len(ours):]]
                ours = [without_page(x) for x in ours]
            same("entries", len(words), len(ours))
            for wanted, got in list(zip(ours, words))[:4]:
                same("entry", wanted, got)
    elif name == "captions":
        text = "\r".join(after["paragraphs"])
        found += [f"the caption {x!r} is missing" for x in expect["captions"] if not re.search(rf"(Figure|Table) \d+. {re.escape(x)}", text)]
    elif name == "references" and expect["bookmark"] not in after["bookmarks"]:
        found.append("the bookmark is missing")
    elif name.startswith("setup-"):
        sections = seen["sections"]
        chosen = sections if expect["sections"] == "all" else sections[expect["sections"]:][:1]
        for at, section in enumerate(chosen):
            for key in ("width", "height"):
                same(f"section {at + 1}, {key}", expect["page"][key] / 20, section[key])
            same(f"section {at + 1}, orientation", expect["page"]["orientation"] == "landscape", section["landscape"])
            for side in ("top", "right", "bottom", "left"):
                same(f"section {at + 1}, {side} margin", expect["margins"][side] / 20, section[side])
            columns = expect["columns"]
            same(f"section {at + 1}, columns", [columns["count"], columns["space"] / 20, columns["separator"]], section["columns"])
            if "titlePage" in expect:
                same("different first page", expect["titlePage"], section["title_page"])
                same("page numbers", [True, 5, 1], section["numbers"])
        if expect["sections"] != "all":
            same("sections before it", before["sections"][:1][0]["page"], after["sections"][0]["page"])
    elif name == "table-borders":
        edges = seen["table"]
        for side in ("top", "left", "bottom", "right"):
            same(f"{side} border", [7, 12, RED], edges[side])
        same("line between rows", 0, edges["between"][0])
    elif name == "paragraph-borders":
        same("borders of the paragraph", [[7, 12, RED]] * 2, paragraph(seen, expect["text"], "borders", [[7, 12, RED]] * 2))
    elif name in ("style-new", "style-edit"):
        for key, value in expect["style"].items():
            if key != "name":
                same(f"{key} of the style", value, (seen["style"] or {}).get(key))
        if "text" in expect:
            same("style of the paragraph", expect["style"]["name"], paragraph(seen, expect["text"], "style", expect["style"]["name"]))
    elif name == "style-delete":
        if seen["style"]:
            found.append(f"the style {expect['gone']!r} is still in the file")
        same("the rest of the styles", True, len(before["paragraphs"]) == len(after["paragraphs"]))
    elif name == "crop":
        sides = expect["crop"]["crop"]
        shares = [round(sides[k] / 1000, 1) for k in "ltrb"]
        crops = [c["shares"] for c in seen["crops"]]
        if not any(all(abs(x - y) < 0.3 for x, y in zip(shares, c)) for c in crops):
            found.append(f"no picture is cropped {shares} %, they are {crops}")
    return found


def paragraph(seen: dict, text: str, key: str, expected):
    """Of the paragraph with that text; of several that start the same, the one as expected."""
    wanted = clean(text)[:12]
    values = [p[key] for p in seen["paragraphs"] if clean(p["text"])[:12] == wanted]
    return expected if expected in values else (values or [None])[0]


def question(name: str, target: dict) -> dict:
    """What `examine` needs to know."""
    expect = target.get("expect", {})
    style = expect.get("style", {}).get("name") or expect.get("gone")
    return {"style": style, "update": name.removeprefix("app-") in ("toc", "captions", "references", "language", "f9"), "detail": name in ("paragraph-borders", "style-new"), "text": expect.get("text")}


# Mail merge -----------------------------------------------------------------------
VALUES = [["Lucía Ferrer", "1,234.50", "one"], ["Owen Tate", "20.00"], ["Marc & Soler <SL>", "three"]]


def flat(text: list[str]) -> list[str]:
    """Paragraphs with text. A page or section break ends one too."""
    return [c for p in text for c in (clean(x) for x in re.split("[\x0c\x0e]", p)) if c]


def check_merge(template: dict, ones: list[dict], together: dict) -> list[str]:
    """Each letter against the template, and the single document against the letters one after another."""
    found = []
    for index, one in enumerate(ones):
        where = f"record {index + 1}"
        text = "\r".join(one["paragraphs"])
        found += [f"{where}: {value!r} is not in the letter" for value in VALUES[index] if value not in text]
        found += [f"{where}: MERGEFIELD is still there" for f in one["fields"] if re.match(r"MERGEFIELD (\"Full name|Amount|Extra)", f)][:1]
        shown = [t for s in template["sections"] for t in s["stories"].values()]
        merged = [t for s in one["sections"] for t in s["stories"].values()]
        for a, b in zip(shown, merged):
            if clean(a).replace("«Full name»", VALUES[index][0]) != clean(b):
                found.append(f"{where}: header {clean(a)[:70]!r} became {clean(b)[:70]!r}")
        for key in ("numbers", "tables", "objects", "endnotes"):
            if one[key] != template[key]:
                found.append(f"{where}: {key} are not those of the template: {str(template[key])[:90]} -> {str(one[key])[:90]}")
        if one["comments"]:
            found.append(f"{where}: keeps {len(one['comments'])} comments")
        if [n.replace("«Full name»", VALUES[index][0]) for n in template["footnotes"]] != one["footnotes"]:
            found.append(f"{where}: footnotes differ")

    def join(key: str) -> list:
        return [item for one in ones for item in one[key]]

    if flat(join("paragraphs")) != flat(together["paragraphs"]):
        a, b = flat(join("paragraphs")), flat(together["paragraphs"])
        first = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
        found.append(f"together: {len(a)} paragraphs became {len(b)}, first difference {str(a[first:first + 1])[:80]} -> {str(b[first:first + 1])[:80]}")
    for key in ("numbers", "tables", "footnotes", "endnotes", "comments"):
        a, b = join(key), together[key]
        if a != b:
            first = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
            found.append(f"together: {key}, {len(a)} -> {len(b)}, first difference at {first + 1}: {str(a[first:first + 3])[:80]} -> {str(b[first:first + 3])[:80]}")
    for kind in ("inline", "floating"):
        a, b = sum(len(o["objects"][kind]) for o in ones), len(together["objects"][kind])
        if a != b:
            found.append(f"together: {a} {kind} objects became {b}")
    a, b = join("sections"), together["sections"]
    if len(a) != len(b):
        found.append(f"together: {len(a)} sections became {len(b)}")
    for index, (x, y) in enumerate(zip(a, b)):
        for key in ("page", "columns", "stories"):
            if x[key] != y[key] and not (key == "stories" and stories(x) == stories(y)):
                found.append(f"together: section {index + 1}, {key}: {str(x[key])[:90]} -> {str(y[key])[:90]}")
    names = [b for b in together["bookmarks"]]
    if len(names) != len(ones) * len(ones[0]["bookmarks"]):
        found.append(f"together: {len(ones) * len(ones[0]['bookmarks'])} bookmarks became {len(names)}")
    return found


def stories(section: dict) -> dict[str, str]:
    """Headers and footers with something in them. The total of pages is not the same."""
    return {k: re.sub(r"\d+", "", clean(v)) for k, v in section["stories"].items() if clean(v)}


def same_pages(letters: list[Path], together: Path) -> list[str]:
    """The same words are printed: numbers of pages, notes and lists too.

    Not the same images, since Word drops the space before the first paragraph after a
    break, which may bring a line from the next page. Runs in another process.
    """
    import pypdfium2

    def pages(path: Path) -> list[str]:
        document = pypdfium2.PdfDocument(path)
        try:
            return [clean(document[n].get_textpage().get_text_bounded()) for n in range(len(document))]
        finally:
            document.close()

    def words(texts: list[str]) -> Counter:
        text = re.sub(r"\b(de|of) \d+\b", "", " ".join(texts))  # "page 1 of 3" counts all the letters
        return Counter(re.findall(r"\d+|[^\W\d]+", text))

    a, b = [p for letter in letters for p in pages(letter)], pages(together)
    found = [f"together: {len(a)} pages became {len(b)}"] if len(a) != len(b) else []
    lost, new = words(a) - words(b), words(b) - words(a)
    if lost or new:
        found.append(f"together: printed text differs, lost {dict(lost.most_common(6))}, new {dict(new.most_common(6))}")
    return found


def ask(word, name: str, result: dict, before: dict, after: dict) -> list[str]:
    target = result["report"]["target"]
    seen = word.call("examine", timeout=1200, path=result["saved"], **question(name, target))
    (Path(result["saved"]).parent / "seen.json").write_text(json.dumps(seen, ensure_ascii=False, indent=1), encoding="utf-8")
    return check(name, before, after, seen, target)
