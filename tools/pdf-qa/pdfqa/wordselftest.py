"""Can the judge of PDF to Word fail? Each document of the corpus stands for its own perfect conversion: nothing may be said of it. Then
one thing is broken at a time, in the XML, and the judge must see it, in the measure where it belongs."""
import re
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

from lxml import etree

from .paths import OUT
from .word import CORPUS, arrived, pages_of
from .wordcompare import compare
from .wordorder import faults
from .wordread import NS, W, read

A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"


def q(node, path):
    return node.xpath(path, namespaces=NS)


def plain(tree):
    """Paragraphs of the body with some words and a single look, outside tables."""
    return [p for p in q(tree, "/w:document/w:body/w:p") if sum(len(t.text or "") for t in q(p, "w:r/w:t")) > 60]


def word_less(t):
    run = max(q(plain(t)[1], "w:r/w:t"), key=lambda e: len(e.text))
    run.text = " ".join(run.text.split()[:2] + run.text.split()[3:])


def word_changed(t):
    run = max(q(plain(t)[1], "w:r/w:t"), key=lambda e: len(e.text))
    run.text = " ".join([*run.text.split()[:2], "zanahoria", *run.text.split()[3:]])


def letter_split(t):
    run = max(q(plain(t)[0], "w:r/w:t"), key=lambda e: len(e.text))
    word = max(run.text.split(), key=len)
    run.text = run.text.replace(word, word[:3] + " " + word[3:], 1)


def paragraph_twice(t):
    p = plain(t)[0]
    p.addnext(deepcopy(p))


def paragraphs_swapped(t):
    a, b = plain(t)[0], plain(t)[-1]
    c = deepcopy(a)
    a.getparent().replace(a, deepcopy(b))
    b.getparent().replace(b, c)


def paragraphs_joined(t):
    a, b = plain(t)[:2]
    for r in q(b, "w:r"):
        a.append(r)
    b.getparent().remove(b)


def paragraph_cut(t):
    p = plain(t)[0]
    run = max(q(p, "w:r"), key=lambda r: len("".join(q(r, "w:t/text()"))))
    new, words = deepcopy(p), "".join(q(run, "w:t/text()")).split()
    place = p.index(run)
    for e in list(new)[:place]:
        if e.tag != W + "pPr":
            new.remove(e)
    twin = next(r for r in q(new, "w:r"))
    for e in list(p)[place + 1:]:
        p.remove(e)
    q(run, "w:t")[0].text, q(twin, "w:t")[0].text = " ".join(words[:4]) + " ", " ".join(words[4:])
    p.addnext(new)


def each(path, edit):
    def run(t):
        found = q(t, path)
        if not found:
            raise LookupError(path)
        edit(found)
    return run


def drop(count=1):
    def run(found):
        for e in found[:count]:
            e.getparent().remove(e)
    return run


def put(name, value, all_=False):
    def run(found):
        for e in found if all_ else found[:1]:
            e.set(W + name, value)
    return run


def look(xml, kind="rPr"):
    """A look added to a run of a plain paragraph."""
    def run(t):
        r = q(plain(t)[0], "w:r")[0]
        rpr = r.find(W + "rPr")
        if rpr is None:
            rpr = etree.Element(W + "rPr")
            r.insert(0, rpr)
        new = etree.fromstring(f'<x xmlns:w="{NS["w"]}">{xml}</x>')[0]
        for old in rpr.findall(new.tag):
            rpr.remove(old)
        rpr.append(new)
    return run


def cells_swapped(t):
    row = q(t, "//w:tbl/w:tr")[1]
    a, b = q(row, "w:tc")[:2]
    x, y = q(a, "w:p"), q(b, "w:p")
    for p in x:
        b.append(p)
    for p in y:
        a.append(p)


def column_less(t):
    for row in q(q(t, "//w:tbl")[0], "w:tr"):
        cells = q(row, "w:tc")
        for p in q(cells[-1], "w:p"):
            cells[-2].append(p)
        row.remove(cells[-1])


def table_as_text(t):
    table = q(t, "/w:document/w:body/w:tbl")[0]
    for p in q(table, ".//w:p"):
        table.addprevious(p)
    table.getparent().remove(table)


def table_in_two(t):
    table = q(t, "/w:document/w:body/w:tbl")[0]
    new = deepcopy(table)
    rows, twins = q(table, "w:tr"), q(new, "w:tr")
    half = len(rows) // 2
    for r in rows[half:]:
        table.remove(r)
    for r in twins[:half]:
        new.remove(r)
    table.addnext(new)
    table.addnext(etree.Element(W + "p"))


def halved(found):
    for name in ("cx", "cy"):
        found[0].set(name, str(int(found[0].get(name)) // 2))


def header_in_text(t):
    p = plain(t)[0]
    new = etree.fromstring(f'<w:p xmlns:w="{NS["w"]}"><w:r><w:t>Contrato VA-2026/014 Borrador</w:t></w:r></w:p>')
    p.addprevious(new)


def order_of_properties(t):
    ppr = next(e for e in q(t, "//w:pPr") if len(e) > 1 and e[-1].tag != e[0].tag)
    ppr.insert(0, ppr[-1])


def properties_last(t):
    p = next(p for p in q(t, "//w:p[w:pPr and w:r]"))
    p.append(p[0])


def cell_without_paragraph(t):
    cell = q(t, "//w:tc")[0]
    for p in q(cell, "w:p"):
        cell.remove(p)


# What breaks, where it must be seen, the file, and how.
BREAKS = [
    ("a word less", "words", "50", word_less), ("a word for another", "words", "51", word_changed), ("a word in two", "spaces", "50", letter_split),
    ("a paragraph twice", "words", "43", paragraph_twice), ("two paragraphs swapped", "order", "50", paragraphs_swapped),
    ("two paragraphs joined", "cuts", "50", paragraphs_joined), ("a paragraph cut", "cuts", "50", paragraph_cut),
    ("a bold lost", "bold", "01", each("//w:r/w:rPr/w:b", drop())), ("a bold made up", "bold", "50", look("<w:b/>")),
    ("an italic lost", "italic", "01", each("//w:r/w:rPr/w:i", drop())), ("an underline lost", "underline", "01", each("//w:r/w:rPr/w:u", drop())),
    ("another size", "size", "50", look('<w:sz w:val="31"/>')), ("one point larger", "size", "50", look('<w:sz w:val="24"/>')),
    ("another color", "color", "50", look('<w:color w:val="C00000"/>')), ("another font", "font", "50", look('<w:rFonts w:ascii="Impact" w:hAnsi="Impact"/>')),
    ("a superscript lost", "raised", "01", each("//w:r/w:rPr/w:vertAlign", drop())),
    ("a heading as text", "headings", "51", each("//w:pPr/w:pStyle", drop(4))), ("a heading of another level", "headings", "52", lambda t: headings(t)),
    ("a list as text", "lists", "09", each("//w:pPr/w:numPr", drop())), ("another level", "lists", "09", each("//w:pPr/w:numPr/w:ilvl[@w:val='0']", put("val", "1"))),
    ("another number", "lists", "11", each("(//w:pPr/w:numPr/w:numId)[last()]", put("val", "1"))),
    ("centered text to the left", "align", "05", each("//w:pPr/w:jc[@w:val='center' or @w:val='right']", put("val", "left"))),
    ("two cells swapped", "cells", "12", cells_swapped), ("a column less", "tables", "12", column_less), ("a table as text", "tables", "12", table_as_text),
    ("a table in two", "tables", "16", table_in_two), ("a merged cell less", "merged", "13", each("//w:tcPr/w:vMerge", drop(9))),
    ("a picture less", "pictures", "17", each("//w:drawing", drop())), ("a picture half the size", "pictures", "17", each("//wp:extent", halved)),
    ("a chart less", "pictures", "37", each("//w:drawing", drop())),
    ("a link less", "links", "28", each("//w:hyperlink", lambda f: [f[0].addprevious(r) for r in list(f[0])])),
    ("the header in the text", "header", "50", header_in_text), ("no header", "header", "50", each("//w:headerReference", drop(9))),
    ("a page of another size", "page", "50", each("//w:pgSz", put("w", "12240"))), ("another margin", "page", "50", each("//w:pgMar", put("left", "700"))),
    ("columns lost", "page", "22", each("//w:cols", put("num", "1", True))),
    ("properties out of order", "FILE", "50", order_of_properties), ("properties after the text", "FILE", "05", properties_last), ("a cell without a paragraph", "FILE", "12", cell_without_paragraph),
    ("a link to nothing", "FILE", "28", each("//w:hyperlink[@r:id]", lambda f: f[0].set("{%s}id" % NS["r"], "rId999"))),
]


def headings(t):
    style = q(t, "//w:p/w:pPr/w:pStyle[contains(@w:val, 'tulo1') or contains(@w:val, 'tulo2')]")
    style[-1].set(W + "val", "Ttulo3")


def broken(source, target, edit):
    with zipfile.ZipFile(source) as a, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as b:
        for name in a.namelist():
            data = a.read(name)
            if name == "word/document.xml":
                tree = etree.fromstring(data)
                edit(tree)
                data = etree.tostring(tree, xml_declaration=True, encoding="UTF-8", standalone=True)
            b.writestr(name, data)


def one(case):
    try:
        return broken_one(*case)
    except (LookupError, StopIteration, ValueError) as error:
        return case[0], False, f"it could not be broken: {error!r}"


def broken_one(name, measure, stem, edit):
    source = next(CORPUS.glob(f"{stem}-*.docx"))
    target = OUT / "word" / "selftest" / f"{re.sub(r'[^a-z]+', '-', name)}.docx"
    target.parent.mkdir(parents=True, exist_ok=True)
    broken(source, target, edit)
    if measure == "FILE":
        found = faults(target)
        return name, bool(found), found[:1]
    score, notes = compare(read(source), read(target), pages_of(source.stem))
    right, total = score[measure]
    others = [m for m, (a, b) in score.items() if a != b and m != measure]
    return name, right < total, f"{measure} {right} of {total}; {next((n for m, n in notes if m == measure), 'NO NOTE')}" + (f"  (also {', '.join(others)})" if others else "")


def lost_in_the_world():
    """The other half of the judge: words of a PDF against a document, without an original."""
    doc = read(next(CORPUS.glob("50-*.docx")))
    top = [w for part in doc.header + doc.footer for w in part]
    page = " ".join(w.text for w in doc.words)
    clean = arrived([page + " " + " ".join(top)] * 1, doc, [])
    less = arrived([page, "Zanahoria hervida"], doc, [])
    cut = arrived([page.replace("contrato", "con- trato")], doc, [])
    more = arrived([" ".join(page.split()[:-30])], doc, [])
    return [("a good result of the world", not clean[0] and not clean[1], clean[:2]), ("two words lost in page 2", less[0] == {2: ["Zanahoria", "hervida"]}, less[0]),
            ("a word cut by a hyphen is there", not cut[0], cut[0]), ("words made up", bool(more[1]), more[1][:4])]


def main():
    missed = []
    for path in sorted(CORPUS.glob("*.docx")):
        if path.stem.startswith("60-"):
            continue
        doc = read(path)
        score, notes = compare(doc, read(path), 2)
        wrong = [m for m, (a, b) in score.items() if a != b] + notes + faults(path)
        if wrong:
            missed.append(path.stem)
            print(f"FALSE ALARM  {path.stem}: {wrong[:4]}")
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(one, BREAKS))
    for name, seen, said in results + lost_in_the_world():
        print(f"{'seen' if seen else 'MISSED'}  {name}: {said}"[:230])
        missed += [] if seen else [name]
    print(f"\n{len(BREAKS) + 4 - len([m for m in missed if '-' not in m])} of {len(BREAKS) + 4} seen, {len([m for m in missed if '-' in m])} false alarms")
    return bool(missed)


if __name__ == "__main__":
    sys.exit(main())
