"""Can the judge fail? Breaks good results on purpose, one thing at a time. Each one must come out WRONG."""
import sys

import pikepdf
from pikepdf import Array, Dictionary, Name

from .judge import judge
from .paths import corpus


def change(edit):
    def spoil(target, lost):
        with pikepdf.open(target, allow_overwriting_input=True) as pdf:
            edit(pdf)
            pdf.save(target)
        return lost
    return spoil


def first(pdf, kind):
    return next(n for p in pdf.pages for n in p.obj.get("/Annots", []) if n.Subtype == Name(kind))


def leaf(node, key):
    while key not in node:
        node = node.Kids[0]
    return node[key]


def bookmark(pdf):
    top = pdf.Root.Outlines
    top.First = top.First.Next


def bookmark_target(pdf):
    mark = pdf.Root.Outlines.First
    if "/A" in mark:
        del mark["/A"]
    mark.Dest = Array([pdf.pages[-1].obj, Name.Fit])


def link(pdf):
    note = next(n for p in pdf.pages for n in p.obj.get("/Annots", []) if n.Subtype == Name.Link and ("/Dest" in n or n.A.S == Name.GoTo))
    if "/A" in note:
        del note["/A"]
    note.Dest = Array([pdf.pages[-1].obj, Name.Fit])


def attachment(pdf):
    del pdf.Root.Names["/EmbeddedFiles"]


def attachment_content(pdf):
    spec = leaf(pdf.Root.Names.EmbeddedFiles, "/Names")[1]
    spec.EF.F.write(b"something else")


def pages(pdf):
    page = pdf.pages[0]
    del pdf.pages[0]
    pdf.pages.insert(1, page)


def field(pdf):
    def walk(node):
        if node.get("/FT") == Name.Tx:
            node.V = pikepdf.String("another value")
            return True
        return any(walk(k) for k in node.get("/Kids", []))
    assert any(walk(f) for f in pdf.Root.AcroForm.Fields)


def layer(pdf):
    d = pdf.Root.OCProperties.D
    d.OFF = Array(list(pdf.Root.OCProperties.OCGs))
    d.ON = Array([])


def parents(pdf):
    pdf.Root.StructTreeRoot.ParentTree = pdf.make_indirect(Dictionary(Nums=Array([])))


def tags(pdf):
    del pdf.Root["/StructTreeRoot"]


def label(pdf):
    del pdf.Root["/PageLabels"]


def words(pdf):
    pdf.pages[0].contents_add(pdf.make_stream(b"BT /None 1 Tf ET"), prepend=True)
    page = pdf.pages[1].obj
    page.Contents = pdf.make_stream(b"")


def paint(pdf):
    pdf.pages[0].contents_add(pdf.make_stream(b"q 0.6 g 100 100 60 60 re f Q"))


def turned(pdf):
    pdf.pages[0].obj.Rotate = 180


def byte(target, lost):
    data = bytearray(target.read_bytes())
    at = data.index(b"/Type")
    data[at + 1] ^= 1
    target.write_bytes(data)
    return lost


def quiet(target, lost):
    return []


def unlocked(target, lost):
    with pikepdf.open(target, password="open sesame", allow_overwriting_input=True) as pdf:
        pdf.save(target, encryption=False)
    return lost


CASES = [
    ("a bookmark missing", "made-alpha", "join", change(bookmark)), ("a bookmark that leads to another page", "made-alpha", "join", change(bookmark_target)),
    ("a link that leads to another page", "made-alpha", "join", change(link)), ("the attachments missing", "made-alpha", "join", change(attachment)),
    ("an attachment with other content", "made-alpha", "join", change(attachment_content)), ("two pages swapped", "made-alpha", "join", change(pages)),
    ("a field with another value", "made-alpha", "join", change(field)), ("a layer hidden", "made-alpha", "join", change(layer)),
    ("the tags without their parent tree", "vera-ua1-annotation", "join", change(parents)), ("the tags missing", "vera-ua1-annotation", "join", change(tags)),
    ("the page labels missing", "made-alpha", "join", change(label)), ("a page without its text", "made-alpha", "join", change(words)),
    ("a gray square on a page", "made-alpha", "join", change(paint)), ("a page turned", "made-alpha", "join", change(turned)),
    ("a gray square after reducing", "made-alpha", "reduce-medium", change(paint)),
    ("one bit of the original changed", "made-alpha", "highlight", byte), ("one bit changed when nothing was asked", "made-alpha", "save", byte),
    ("a signature lost in silence", "made-signed-approval", "join", quiet), ("links lost in silence", "made-alpha", "split", quiet),
    ("the password gone", "made-aes256", "join", unlocked),
]


def run(case):
    what, name, op, spoil = case
    entry = next(e for e in corpus() if e["name"] == name + ".pdf")
    rows = [r for r in judge(entry, {op}, spoil) if r[1] == op]
    return what, op, rows[0][2] if rows else "NOT RUN", rows[0][4] if rows else ""


def main():
    # One at a time for each file, because they share the folder of results.
    sys.stdout.reconfigure(encoding="utf-8")
    seen = 0
    for what, op, status, detail in map(run, CASES):
        seen += status == "WRONG"
        print(f"{'seen' if status == 'WRONG' else 'MISSED'}\t{what} ({op})\t{status}: {detail[:110]}")
    print(f"\n{seen} of {len(CASES)} faults seen")
    return seen != len(CASES)


if __name__ == "__main__":
    sys.exit(main())
