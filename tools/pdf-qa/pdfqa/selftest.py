"""Can the judge fail? Breaks good results on purpose, one thing at a time. Each one must come out WRONG.

The second half are those that an independent review tried, most of which an earlier judge let pass."""
import re
import sys
from concurrent.futures import ProcessPoolExecutor

import pikepdf
from pikepdf import Array, Dictionary, Name, String

from .judge import judge
from .paths import corpus


def change(edit):
    def spoil(target, lost):
        with pikepdf.open(target, allow_overwriting_input=True) as pdf:
            edit(pdf)
            pdf.save(target, fix_metadata_version=False)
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


# What the review tried.

def comments(pdf):
    found = [n for p in pdf.pages for n in p.obj.get("/Annots", []) if n.get("/Subtype") in ("/Text", "/Highlight", "/FreeText")]
    assert found
    return found


def drop(*keys):
    """Takes entries off every comment."""
    def edit(pdf):
        gone = 0
        for note in comments(pdf):
            for key in keys:
                if key in note:
                    del note[key]
                    gone += 1
        assert gone, f"no comment has {keys}"
    return edit


def attachment_cut(pdf):
    file = leaf(pdf.Root.Names.EmbeddedFiles, "/Names")[1].EF.F
    file.write(file.read_bytes()[:8])


def attachment_name(pdf):
    spec = leaf(pdf.Root.Names.EmbeddedFiles, "/Names")[1]
    spec.F = spec.UF = String("other.exe")


def bookmark_place(pdf):
    mark = pdf.Root.Outlines.First
    mark.Dest = Array([mark.Dest[0], Name.XYZ, 0, 0, 8])


def bookmark_next(pdf):
    pdf.Root.Outlines.First.Dest = Array([pdf.pages[1].obj, Name.Fit])


def bookmark_color(pdf):
    mark = pdf.Root.Outlines.First
    mark.C, mark.F = Array([1, 0, 0]), 3


def bookmarks_closed(pdf):
    marks = [o for o in pdf.objects if isinstance(o, Dictionary) and "/Title" in o and int(o.get("/Count", 0)) > 0]
    assert marks
    for mark in marks:
        mark.Count = -int(mark.Count)


def title(pdf):
    for key in list(pdf.docinfo.keys()):
        del pdf.docinfo[key]


def metadata(pdf):
    del pdf.Root["/Metadata"]


def language(pdf):
    del pdf.Root["/Lang"]


def alternative(pdf):
    found = [o for o in pdf.objects if isinstance(o, Dictionary) and "/S" in o and "/Alt" in o]
    assert found
    for tag in found:
        del tag["/Alt"]


def text_fields(pdf):
    def walk(node, kind):
        kind = node.get("/FT", kind)
        kids = [k for k in node.get("/Kids", []) if "/T" in k]
        return [f for k in kids for f in walk(k, kind)] if kids else [node] if kind == Name.Tx else []
    return [f for top in pdf.Root.AcroForm.Fields for f in walk(top, None)]


def one_field(key, value):
    def edit(pdf):
        text_fields(pdf)[0][key] = value
    return edit


def same_name(pdf):
    first = pdf.Root.AcroForm.Fields[0]
    pdf.Root.AcroForm.Fields.append(pdf.make_indirect(Dictionary(FT=first.FT, T=first.T, V=String("ghost"))))


def drawn_value(target, lost):
    """Another value drawn than the one saved, with the bytes of the original in place."""
    data = target.read_bytes()
    last = list(re.finditer(rb"\(([^()\n]{1,20})\) Tj", data))[-1]
    target.write_bytes(data[:last.start(1)] + b"9" * len(last[1]) + data[last.end(1):])
    return lost


def colors(pdf):
    """Red for blue in the first picture."""
    import io

    import numpy as np
    from PIL import Image
    picture = next(iter(pdf.pages[0].images.values()))
    turned = np.asarray(pikepdf.PdfImage(picture).as_pil_image().convert("RGB"))[:, :, ::-1]
    buffer = io.BytesIO()
    Image.fromarray(turned.copy()).save(buffer, "JPEG", quality=80)
    picture.write(buffer.getvalue(), filter=Name.DCTDecode)
    picture.ColorSpace, picture.BitsPerComponent = Name.DeviceRGB, 8


def square(page):
    return lambda pdf: pdf.pages[page].contents_add(pdf.make_stream(b"q 0 g 100 100 300 300 re f Q"))


def cropped(pdf):
    pdf.pages[2].obj.CropBox = Array([0, 0, 200, 200])


def unreadable(pdf):
    """The page looks the same, and its letters no longer copy."""
    found = [o for o in pdf.objects if isinstance(o, Dictionary) and "/ToUnicode" in o]
    assert found
    for font in found:
        del font["/ToUnicode"]


def hidden_page(target, lost):
    """The content of the last page of the original, which the result had to leave out."""
    source = next(e["path"] for e in corpus() if e["name"] == "made-alpha.pdf")
    with pikepdf.open(source) as whole, pikepdf.open(target, allow_overwriting_input=True) as pdf:
        pdf.Root.Hidden = pdf.make_stream(whole.pages[-1].obj.Contents.read_bytes())
        pdf.save(target)
    return lost


def place_to_sign(pdf):
    fields = pdf.Root.AcroForm.Fields
    pdf.Root.AcroForm.Fields = Array([f for f in fields if f.get("/FT") != Name.Sig])


def link_of_another(pdf):
    """The number of a link given again: the page keeps its link, which is now the one of the other file."""
    pdf.pages[0].obj.Annots[0] = pdf.pages[-1].obj.Annots[0]


def half(pdf):
    """What a reader gives that stops at a wrong checksum."""
    data = pdf.pages[1].obj.Contents.read_bytes()
    pdf.pages[1].obj.Contents = pdf.make_stream(data[:len(data) // 2])


def closed_to_all(target, lost):
    data = target.read_bytes()
    assert b"/V 5" in data
    target.write_bytes(data.replace(b"/V 5", b"/V 9"))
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
    ("the text of a note gone", "comments", "join", change(drop("/Contents"))),
    ("the author of the notes gone", "comments", "join", change(drop("/T"))), ("the date of the notes gone", "comments", "join", change(drop("/M"))),
    ("a reply that no longer is one", "made-wide", "join", change(drop("/IRT"))),
    ("an attachment cut", "made-alpha", "join", change(attachment_cut)), ("an attachment with another file name", "made-alpha", "join", change(attachment_name)),
    ("a bookmark to another place of its page", "made-alpha", "join", change(bookmark_place)), ("a bookmark to the next page", "made-alpha", "join", change(bookmark_next)),
    ("a bookmark in another color", "made-alpha", "join", change(bookmark_color)), ("bookmarks folded", "made-wide", "join", change(bookmarks_closed)),
    ("the title gone", "irs-w9", "reduce-medium", change(title)), ("the metadata gone", "irs-w9", "reduce-medium", change(metadata)),
    ("the language gone", "irs-w9", "reduce-medium", change(language)), ("the text of a picture for the blind gone", "made-wide", "join", change(alternative)),
    ("a field turned read only", "irs-w9", "reduce-medium", change(one_field("/Ff", 1))),
    ("a field of one letter", "irs-w9", "reduce-medium", change(one_field("/MaxLen", 1))),
    ("a field with other help", "irs-w9", "reduce-medium", change(one_field("/TU", String("other")))),
    ("two fields with one name", "made-alpha", "join", change(same_name)), ("a place to sign gone", "made-wide", "join", change(place_to_sign)),
    ("another value drawn than the one saved", "irs-w9", "fill", drawn_value),
    ("red for blue after reducing", "perf_images_jpeg_large", "reduce-medium", change(colors)),
    ("a black square on page 3 of 11", "boe-sumario", "join", change(square(2))), ("page 3 of 11 cropped", "boe-sumario", "join", change(cropped)),
    ("text that no longer copies", "boe-constitucion", "reduce-medium", change(unreadable)),
    ("the content of a removed page left in the file", "made-alpha", "split", hidden_page),
    ("a link that is now one of the other file", "made-inside", "join", change(link_of_another)),
    ("half of a page lost", "made-checksums", "reduce-medium", change(half)),
    ("a password after which nobody opens it", "made-alpha", "protect", closed_to_all),
]


def run(cases):
    """The same operation without a fault goes first, and has to come out fine. Otherwise the fault would prove nothing."""
    out = []
    whole = [("nothing wrong", name, op, change(lambda pdf: None) if op not in ("save", "fill", "highlight", "protect") and "aes" not in name else None)
             for name, op in sorted({c[1:3] for c in cases})]
    for what, name, op, spoil in whole + cases:
        entry = next(e for e in corpus() if e["name"] == name + ".pdf")
        rows = [r for r in judge(entry, {op}, spoil) if r[1] == op]
        out.append((what, op, rows[0][2] if rows else "NOT RUN", rows[0][4] if rows else ""))
    return out


def main():
    # The cases of one file go one after another, because they share the folder of results.
    sys.stdout.reconfigure(encoding="utf-8")
    # `change` makes functions that do not travel between processes, so what travels is the name of the file.
    names = sorted({c[1] for c in CASES})
    with ProcessPoolExecutor(6) as pool:
        done = [row for rows in pool.map(run_file, names) for row in rows]
    seen = alarms = 0
    for what, op, status, detail in done:
        if what == "nothing wrong":
            alarms += status != "fine"
            if status == "fine":
                continue
        else:
            seen += status == "WRONG"
        print(f"{'FALSE ALARM' if what == 'nothing wrong' else 'seen' if status == 'WRONG' else 'MISSED'}\t{what} ({op})\t{status}: {detail[:110] if status != 'JUDGE FELL' else detail[-200:]}")
    print(f"\n{seen} of {len(CASES)} faults seen, {alarms} false alarms")
    return seen != len(CASES) or bool(alarms)


def run_file(name):
    return run([c for c in CASES if c[1] == name])


if __name__ == "__main__":
    sys.exit(main())
