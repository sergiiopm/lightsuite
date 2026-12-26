"""The same PDF written in another way that is just as valid, or that every reader accepts: python -m pdfqa.odd <in> <out folder> [seed] [mode]...

A program that works with the meaning of a file gives the same result with all of them. One that has got used to how the
usual programs write gives another, and that is a fault that no usual file shows. Each mode changes one thing:

  direct     what can go inside another object goes inside: notes in the page, resources, actions, fields
  indirect   what can be an object of its own is one: arrays, numbers, names, texts
  tree       the tree of pages is deep, and size, turn and resources come from above
  syntax     names with #, texts in hexadecimal, comments, nulls, other ends of line, something before the header
  numbers    object numbers with gaps, out of order and with generations
  streams    checksum of zlib wrong, filters in arrays, parameters left without filter, the page in several pieces
  updates    saved again at the end, with the old versions still inside
"""
import random
import re
import sys
import zlib
from decimal import Decimal
from pathlib import Path

import pikepdf
from pikepdf import Array, Dictionary, Name, Object, Stream, String

MODES = ("direct", "indirect", "tree", "syntax", "numbers", "streams", "updates")
# Keys that lead to something that must have a number, because others point at it or because the format says so.
KEPT = {"/Parent", "/Kids", "/Pages", "/Root", "/Info", "/Prev", "/Next", "/First", "/Last", "/P", "/Pg", "/Obj", "/IRT", "/Popup", "/Dest", "/D", "/ParentTree", "/K", "/StructTreeRoot",
        "/OCGs", "/OCProperties", "/ON", "/OFF", "/Order", "/OC", "/V", "/Threads", "/B", "/N", "/ParentTreeNextKey", "/Limits", "/Length", "/ID", "/Encrypt", "/Lock", "/Reference", "/ByteRange", "/Contents"}


class Odd:
    def __init__(self, pdf, mode, seed):
        self.pdf, self.mode, self.r = pdf, mode, random.Random(f"{seed}{mode}")
        self.objects, self.extra, self.inlined, self.uses = {}, [], set(), {}
        for o in pdf.objects:
            # Numbers and booleans with a number of their own come already as their value where they are used.
            if isinstance(o, Object) and o.objgen != (0, 0) and not (isinstance(o, Stream) and o.stream_dict.get("/Type") in ("/XRef", "/ObjStm")):
                self.objects[o.objgen] = o
        for o in self.objects.values():
            self.count(o.stream_dict if isinstance(o, Stream) else o, True)
        self.count(pdf.trailer, True)
        ids = list(self.objects)
        if mode == "numbers":
            self.r.shuffle(ids)
            at, self.number = 0, {}
            for i in ids:
                at += self.r.choice((1, 1, 2, 7, 40))
                self.number[i] = (at, self.r.choice((0, 0, 0, 1, 3)))
        else:
            self.number = {i: (n + 1, 0) for n, i in enumerate(ids)}
        self.top = max(n for n, _ in self.number.values())
        self.signed = any(isinstance(o, Dictionary) and "/ByteRange" in o for o in self.objects.values())

    def count(self, o, top=False):
        if not top and isinstance(o, Object) and o.objgen != (0, 0):
            self.uses[o.objgen] = self.uses.get(o.objgen, 0) + 1
            return
        if isinstance(o, (Dictionary, Stream)):
            for v in (o.stream_dict if isinstance(o, Stream) else o).values():
                self.count(v)
        elif isinstance(o, Array):
            for v in o:
                self.count(v)

    # ------------------------------------------------------------ how each thing is written

    def name(self, n):
        n = str(n)[1:]
        out = "/"
        for c in n.encode("utf-8", "surrogateescape"):
            odd = self.mode == "syntax" and self.r.random() < 0.15
            out += chr(c) if 33 <= c <= 126 and chr(c) not in "()<>[]{}/%#" and not odd else f"#{c:02X}"
        return out

    def text(self, s):
        b = bytes(s)
        if self.mode == "syntax" and self.r.random() < 0.5:
            return "<" + "".join(f"{c:02x}" + (" " if self.r.random() < 0.05 else "") for c in b) + ">"
        return "(" + "".join(f"\\{c:03o}" if c < 32 or c > 126 or chr(c) in "()\\" else chr(c) for c in b) + ")"

    def gap(self):
        if self.mode != "syntax" or self.r.random() > 0.12:
            return " "
        return self.r.choice(("\r", "\t", "\r\n", "  ", " % a note ) > ]\n", "\n\n"))

    def apart(self, body):
        self.top += 1
        self.extra.append((self.top, body))
        return f"{self.top} 0 R"

    def value(self, v, key="", inside="", depth=0):
        """A value inside another one: by its number, or written there."""
        if isinstance(v, Object) and v.objgen != (0, 0):
            if v.objgen not in self.objects:
                return "null"
            simple = not isinstance(v, Stream) and self.uses.get(v.objgen) == 1 and key not in KEPT and depth < 40
            if self.mode == "direct" and simple and not (isinstance(v, Dictionary) and v.get("/Type") in ("/Page", "/Pages", "/Catalog", "/StructElem", "/OCG", "/Font", "/Sig")):
                self.inlined.add(v.objgen)
                return self.body(v, key, depth + 1)
            n, g = self.number[v.objgen]
            return f"{n} {g} R"
        out = self.body(v, key, depth)
        if self.mode == "indirect" and key not in ("/Type", "/Subtype", "/Length", "/ID", "/Filter", "/DecodeParms", "/S", "/ByteRange", "/W", "/Index", "/Size") and inside != "trailer" and self.r.random() < 0.35 and depth < 40:
            return self.apart(out)
        return out

    def body(self, v, key="", depth=0):
        if v is None:
            return "null"
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, int):
            return str(v)
        if isinstance(v, (float, Decimal)):
            return format(Decimal(v), "f")
        if isinstance(v, Name):
            return self.name(v)
        if isinstance(v, String):
            return self.text(v)
        if isinstance(v, Array):
            return "[" + "".join(self.gap() + self.value(x, key, depth=depth + 1) for x in v) + self.gap() + "]"
        if isinstance(v, Dictionary):
            return self.dictionary(v.items(), depth)
        raise TypeError(type(v))

    def dictionary(self, items, depth=0, inside=""):
        items = list(items)
        if self.mode == "syntax":
            self.r.shuffle(items)
            if self.r.random() < 0.3 and not inside:
                items.append(("/Nothing", None))
        return "<<" + "".join(self.gap() + self.name(k) + self.gap() + self.value(x, str(k), inside, depth + 1) for k, x in items) + self.gap() + ">>"

    def stream(self, o):
        d, data = dict(o.stream_dict.items()), o.read_raw_bytes()
        d.pop("/Length", None)
        if self.mode == "streams" and d.get("/Type") != "/Metadata":
            filters = d.get("/Filter")
            if filters == Name.FlateDecode:
                broken = bytearray(data)
                z = zlib.decompressobj()
                try:
                    z.decompress(bytes(data))
                    if z.eof and not z.unused_data and self.r.random() < 0.6:
                        broken[-1] ^= 0x55
                        data = bytes(broken)
                except zlib.error:
                    pass
                if self.r.random() < 0.5:
                    d["/Filter"] = Array([Name.FlateDecode])
                    d["/DecodeParms"] = Array([d["/DecodeParms"] if "/DecodeParms" in d else None])
            elif filters is None and self.r.random() < 0.7:
                d["/DecodeParms"] = Dictionary(Predictor=15, Columns=4)
                if self.r.random() < 0.5:
                    d["/Filter"] = Array([])
        head = self.dictionary(d.items())
        length = self.apart(str(len(data))) if self.mode == "indirect" else str(len(data))
        return head[:-2].encode("latin-1") + f"/Length {length} >>\nstream\r\n".encode() + data + b"\r\nendstream"

    # ------------------------------------------------------------ the file

    def write(self):
        head, out, at = b"some program wrote this line\n" if self.mode == "syntax" else b"", bytearray(), {}
        out += b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"
        bodies = {}
        for i, o in self.objects.items():
            bodies[i] = self.stream(o) if isinstance(o, Stream) else self.body(o).encode("latin-1")
        root, info = (self.pdf.trailer.get(k) for k in ("/Root", "/Info"))
        trailer = [("/Root", root)] + ([("/Info", info)] if info is not None and info.objgen != (0, 0) else []) + ([("/ID", self.pdf.trailer["/ID"])] if "/ID" in self.pdf.trailer else [])
        last = self.dictionary(trailer, inside="trailer")
        live = [(self.number[i], b) for i, b in bodies.items() if i not in self.inlined] + [((n, 0), b.encode("latin-1")) for n, b in self.extra]
        later = []
        if self.mode == "updates":
            later = [x for x in live if self.r.random() < 0.5]

        def put(entries):
            for (n, g), b in entries:
                at[n] = (len(out), g)
                out.extend(f"{n} {g} obj\n".encode() + b + b"\nendobj\n")

        def table(numbers, prev=None):
            start = len(out)
            out.extend(b"xref\n")
            known = sorted(set(numbers) | ({0} if prev is None else set()))
            while known:
                run = [known.pop(0)]
                while known and known[0] == run[-1] + 1:
                    run.append(known.pop(0))
                out.extend(f"{run[0]} {len(run)}\n".encode())
                for n in run:
                    out.extend(b"0000000000 65535 f\r\n" if n == 0 else b"%010d %05d n\r\n" % at[n])
            out.extend(b"trailer\n" + last[:-2].encode("latin-1") + f"/Size {self.top + 1}{f' /Prev {prev}' if prev is not None else ''} >>\nstartxref\n{start}\n%%EOF\n".encode())
            return start

        if later:
            wrong = {n: b"<< /Old true /Kids [] /Annots [] /Count 0 >>" if not b.rstrip().endswith(b"endstream") else b"<< /Length 3 >>\nstream\nold\nendstream" for (n, _), b in later}
            chosen = {n for (n, _), _ in later}
            put([((n, g), wrong[n] if n in chosen else b) for (n, g), b in live])
            before = table([n for (n, _), _ in live])
            half = len(later) // 2
            put(later[:half])
            before = table([n for (n, _), _ in later[:half]], before)
            put(later[half:])
            table([n for (n, _), _ in later[half:]], before)
        else:
            put(live)
            table([n for (n, _), _ in live])
        return head + bytes(out)


def deepen(pdf, r):
    """The pages hang in twos from nodes that hang in twos, and what the pages of a node share goes up to it."""
    pages = [p.obj for p in pdf.pages]
    for p in pages:
        for k in ("/Resources", "/MediaBox", "/CropBox", "/Rotate"):
            node, own = p.get("/Parent"), p.get(k)
            while own is None and node is not None:
                own, node = node.get(k), node.get("/Parent")
            if own is not None:
                p[k] = own
    level = pages
    while len(level) > 1 or level is pages:
        above = []
        for i in range(0, len(level), 2):
            kids = level[i:i + 2]
            node = pdf.make_indirect(Dictionary(Type=Name.Pages, Kids=Array(kids), Count=sum(int(k.get("/Count", 1)) if k.get("/Type") == "/Pages" else 1 for k in kids)))
            for k in ("/Resources", "/MediaBox", "/CropBox", "/Rotate"):
                values = [x.get(k) for x in kids]
                if all(v is not None for v in values) and len({v.unparse() if isinstance(v, Object) else str(v) for v in values}) == 1 and all(x.get("/Type") != "/Pages" or k in x for x in kids):
                    node[k] = values[0]
                    for x in kids:
                        del x[k]
            for x in kids:
                x["/Parent"] = node
            above.append(node)
        level = above
    pdf.Root["/Pages"] = level[0]


def pieces(pdf, r):
    """The content of each page in several streams, cut where the format lets them be cut."""
    for p in pdf.pages:
        c = p.obj.get("/Contents")
        if not isinstance(c, Stream):
            continue
        try:
            data = c.read_bytes()
        except pikepdf.PdfError:
            continue
        cuts = [m.start() for m in re.finditer(rb"\n(?=q\b|BT\b)", data)] if b"BI" not in data else []
        if len(cuts) < 3 or r.random() < 0.3:
            continue
        a, b = sorted(r.sample(cuts, 2))
        p.obj["/Contents"] = Array([pdf.make_stream(data[:a]), pdf.make_stream(data[a:b]), pdf.make_stream(data[b:])])


def make(path, out, seed=1, modes=MODES, password=""):
    done = []
    for mode in modes:
        with pikepdf.open(path, password=password) as pdf:
            r = random.Random(f"{seed}{mode}{path.name}")
            if mode == "tree":
                deepen(pdf, r)
            if mode == "streams":
                pieces(pdf, r)
            target = out / f"{path.stem}~{mode}.pdf"
            target.write_bytes(Odd(pdf, mode, seed).write())
            done.append(target)
    return done


if __name__ == "__main__":
    source, folder = Path(sys.argv[1]), Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    more = sys.argv[3:]
    for f in make(source, folder, int(more[0]) if more and more[0].isdigit() else 1, [m for m in more if m in MODES] or MODES):
        print(f.name, f.stat().st_size)
