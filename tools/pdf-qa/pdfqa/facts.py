"""What a file has, read with libraries that share no code with the engine that wrote it.

The spike writes with lopdf (Rust). Here pikepdf (qpdf, C++) reads the structure, Xpdf's pdftotext
the text, pypdf (Python) opens it a second time, and signatures go to pyHanko.
"""
import hashlib
import re
import subprocess
import warnings

import pikepdf
from pikepdf import Array, Dictionary, Name, Stream, String

from .paths import OUT

DEPTH = 200


def _text(value):
    try:
        return str(value)
    except Exception:  # noqa: BLE001 a string of the file with a broken encoding
        return repr(bytes(value))


class Reader:
    def __init__(self, path, password=""):
        try:
            self.pdf = pikepdf.open(path, password=password or "")
        except pikepdf.PasswordError:
            # Before AES-256 passwords were not UTF-8.
            self.pdf = pikepdf.open(path, password=password.encode("latin-1"))
        self.root = self.pdf.Root
        self.pages = list(self.pdf.pages)
        self.index = {p.obj.objgen: i for i, p in enumerate(self.pages)}
        self.named = {}
        old = self.root.get("/Dests")
        if isinstance(old, Dictionary):
            self.named.update({k[1:]: v for k, v in old.items()})
        self.named.update({_text(k): v for k, v in self.tree(self.names("/Dests"), "/Names")})

    def names(self, kind):
        names = self.root.get("/Names")
        return names.get(kind) if isinstance(names, Dictionary) else None

    def tree(self, node, leaf, depth=0):
        if not isinstance(node, Dictionary) or depth > DEPTH:
            return
        flat = node.get(leaf)
        if isinstance(flat, Array):
            for i in range(0, len(flat) - 1, 2):
                yield flat[i], flat[i + 1]
        for kid in node.get("/Kids") or []:
            yield from self.tree(kid, leaf, depth + 1)

    def target(self, place, depth=0):
        """Where a destination leads: a page index, or None when it leads nowhere."""
        if depth > 4 or place is None:
            return None
        if isinstance(place, Array):
            first = place[0] if len(place) else None
            if isinstance(first, Dictionary):
                return self.index.get(first.objgen)
            return int(first) if isinstance(first, int) and first < len(self.pages) else None
        if isinstance(place, Dictionary):
            return self.target(place.get("/D"), depth + 1)
        if isinstance(place, (String, Name)):
            name = _text(place)
            return self.target(self.named.get(name[1:] if isinstance(place, Name) else name), depth + 1)
        return None

    def leads(self, entry):
        """A page, an address, another action, or nothing."""
        action = entry.get("/A")
        if "/Dest" in entry:
            return ("page", self.target(entry["/Dest"]))
        if isinstance(action, Dictionary):
            kind = _text(action.get("/S"))
            if kind == "/GoTo":
                return ("page", self.target(action.get("/D")))
            return (kind, _text(action.get("/URI", action.get("/N", action.get("/F", "")))))
        return ("nothing", None)

    def bookmarks(self):
        out, seen = [], set()

        def level(node, depth):
            while isinstance(node, Dictionary) and node.objgen not in seen and depth < DEPTH:
                seen.add(node.objgen)
                out.append((depth, _text(node.get("/Title", "")), self.leads(node)))
                level(node.get("/First"), depth + 1)
                node = node.get("/Next")

        outline = self.root.get("/Outlines")
        if isinstance(outline, Dictionary):
            level(outline.get("/First"), 0)
        return out

    def notes(self):
        """Links and comments of each page, as (kind, place on the page, where it leads or what it says)."""
        pages = []
        for page in self.pages:
            found = []
            for note in page.obj.get("/Annots") or []:
                if not isinstance(note, Dictionary):
                    continue
                kind = _text(note.get("/Subtype"))
                if kind in ("/Widget", "/Popup"):
                    continue
                rect = tuple(round(float(v), 1) for v in note.get("/Rect", []))
                found.append((kind, rect, self.leads(note) if kind == "/Link" else _text(note.get("/Contents", ""))))
            pages.append(sorted(found, key=repr))
        return pages

    def fields(self):
        out, seen = {}, set()

        def walk(node, name, kind, value, depth):
            if not isinstance(node, Dictionary) or depth > DEPTH or node.objgen in seen:
                return
            seen.add(node.objgen)
            part = _text(node["/T"]) if "/T" in node else ""
            name = ".".join(p for p in (name, part) if p)
            kind = _text(node.get("/FT", kind))
            if "/V" in node:
                v = node["/V"]
                value = "signature" if kind == "/Sig" else " ".join(map(_text, v)) if isinstance(v, Array) else _text(v)
            kids = [k for k in node.get("/Kids") or [] if isinstance(k, Dictionary)]
            if any("/T" in k for k in kids):
                for kid in kids:
                    walk(kid, name, kind, value, depth + 1)
                return
            boxes = kids or [node]
            looks = sorted(_text(b.get("/AS", "")) for b in boxes) if kind == "/Btn" else []
            out[name] = (kind, value, len(boxes), looks)

        form = self.root.get("/AcroForm")
        if isinstance(form, Dictionary):
            for field in form.get("/Fields") or []:
                walk(field, "", "", "", 0)
        return out

    def field_pages(self):
        """Name of each field and the pages where it has a box."""
        where = {}
        for i, page in enumerate(self.pages):
            for note in page.obj.get("/Annots") or []:
                if isinstance(note, Dictionary) and note.get("/Subtype") == Name("/Widget"):
                    names, node = [], note
                    for _ in range(DEPTH):
                        if "/T" in node:
                            names.insert(0, _text(node["/T"]))
                        if "/Parent" not in node:
                            break
                        node = node["/Parent"]
                    where.setdefault(".".join(names), set()).add(i)
        return where

    def attachments(self):
        out = {}
        for name, spec in self.tree(self.names("/EmbeddedFiles"), "/Names"):
            files = spec.get("/EF") if isinstance(spec, Dictionary) else None
            data = next((v for v in files.values() if isinstance(v, Stream)), None) if isinstance(files, Dictionary) else None
            try:
                out[_text(name)] = hashlib.sha256(data.read_bytes()).hexdigest()[:16] if data is not None else ""
            except pikepdf.PdfError:
                out[_text(name)] = "unreadable"
        return out

    def layers(self):
        layers = self.root.get("/OCProperties")
        if not isinstance(layers, Dictionary):
            return []
        first = layers.get("/D", {})
        base = _text(first.get("/BaseState", "/ON"))
        on, off = ({o.objgen for o in first.get(k) or [] if isinstance(o, Dictionary)} for k in ("/ON", "/OFF"))
        def shown(group):
            return group.objgen in on if base == "/OFF" else group.objgen not in off
        return [(_text(g.get("/Name", "")), shown(g)) for g in layers.get("/OCGs") or [] if isinstance(g, Dictionary)]

    def tags(self):
        """For each page, the tags that own its content, in reading order: (tag, marked content)."""
        pages, seen = [[] for _ in self.pages], set()
        root = self.root.get("/StructTreeRoot")
        if not isinstance(root, Dictionary):
            return None

        def put(page, item):
            if page is not None and page.objgen in self.index:
                pages[self.index[page.objgen]].append(item)

        def walk(kid, tag, page, depth):
            if depth > DEPTH:
                return
            if isinstance(kid, int):
                put(page, (tag, int(kid)))
            elif isinstance(kid, Array):
                for one in kid:
                    walk(one, tag, page, depth + 1)
            elif isinstance(kid, Dictionary):
                if kid.is_indirect:
                    if kid.objgen in seen:
                        return
                    seen.add(kid.objgen)
                page = kid.get("/Pg", page)
                kind = kid.get("/Type")
                if kind == Name("/MCR"):
                    put(page, (tag, int(kid.get("/MCID", -1))))
                elif kind == Name("/OBJR"):
                    put(page, (tag, "object"))
                else:
                    walk(kid.get("/K"), _text(kid.get("/S", tag)), page, depth + 1)

        walk(root.get("/K"), "", None, 0)
        return pages

    def parents(self):
        """Pages whose number in the parent tree leads to nothing: a tag tree that only half works."""
        root = self.root.get("/StructTreeRoot")
        if not isinstance(root, Dictionary):
            return 0
        known = {int(k): v for k, v in self.tree(root.get("/ParentTree"), "/Nums")}
        broken = 0
        for i, page in enumerate(self.pages):
            number = page.obj.get("/StructParents")
            if number is None:
                continue
            owners = known.get(int(number))
            good = isinstance(owners, Array) and all(
                o is None or not isinstance(o, Dictionary) or o.get("/Pg") is None or o["/Pg"].objgen in self.index for o in owners)
            broken += not good
        return broken

    def labels(self):
        try:
            return [p.label for p in self.pages] if "/PageLabels" in self.root else None
        except (pikepdf.PdfError, ValueError):
            return None

    def boxes(self):
        out = []
        for page in self.pages:
            node, turn = page.obj, None
            for _ in range(DEPTH):
                turn = node.get("/Rotate")
                if turn is not None or "/Parent" not in node:
                    break
                node = node["/Parent"]
            try:
                box = tuple(round(float(v), 1) for v in page.mediabox)
            except Exception:  # noqa: BLE001 pages of damaged files may lack one
                box = ()
            out.append((box, int(turn or 0) % 360))
        return out


def pdftotext(path, password="", raw=False):
    command = ["pdftotext", "-enc", "UTF-8", "-q", *(["-raw"] if raw else [])]
    if password:
        command += ["-upw", password, "-opw", password]
    done = subprocess.run([*command, str(path), "-"], capture_output=True)
    pages = done.stdout.decode("utf-8", "replace").split("\f")
    return [re.sub(r"\s+", " ", p).strip() for p in pages[:-1]]


def reference(path, target, password="", bare=False, xfa=False):
    """A copy by qpdf of the original, repaired and without password. `bare` also takes off what a file
    written again cannot keep: the boxes of signatures and the XFA form."""
    pdf = Reader(path, password).pdf
    if bare and isinstance(pdf.Root.get("/AcroForm"), Dictionary):
        if "/XFA" in pdf.Root.AcroForm and not xfa:
            del pdf.Root.AcroForm["/XFA"]
        for page in pdf.pages:
            notes = page.obj.get("/Annots")
            if isinstance(notes, Array):
                page.obj["/Annots"] = Array([n for n in notes if not (isinstance(n, Dictionary) and n.get("/FT", n.get("/Parent", {}).get("/FT") if "/Parent" in n else None) == Name("/Sig"))])
    pdf.save(target, encryption=False)
    return target


def plain(path, password):
    """A copy by qpdf without its password, for the readers that do not know how it is encrypted."""
    copy = path.with_suffix(".plain.pdf") if OUT in path.parents else OUT / f"{path.stem}.plain.pdf"
    with pikepdf.open(path, password=password) as pdf:
        pdf.save(copy, encryption=False)
    return copy


def facts(path, password=""):
    r = Reader(path, password)
    text = pdftotext(path, password)
    if not text and r.pdf.is_encrypted:
        # pdftotext 4.00 knows neither AES-256 nor what encrypts its content and not its strings.
        text = pdftotext(plain(path, password))
    text += [""] * (len(r.pages) - len(text))  # it says nothing of a file without a single letter
    return dict(
        pages=len(r.pages), boxes=r.boxes(), text=text, bookmarks=r.bookmarks(), notes=r.notes(),
        fields=r.fields(), field_pages=r.field_pages(), attachments=r.attachments(), layers=r.layers(), tags=r.tags(),
        parents=r.parents(), labels=r.labels(), encrypted=r.pdf.is_encrypted,
    )


def opens_in_pypdf(path, password=""):
    from pypdf import PdfReader
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        reader = PdfReader(str(path))
        if reader.is_encrypted:
            reader = PdfReader(str(path), password=password or None)
        return len(reader.pages)


def signatures(path, trust=None, password=""):
    """(name, bytes covered intact, signature valid, allowed changes only) of each signature."""
    import logging

    from pyhanko.keys import load_cert_from_pemder
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko_certvalidator import ValidationContext
    logging.disable(logging.CRITICAL)
    roots = [load_cert_from_pemder(str(trust))] if trust else []
    out = []
    with warnings.catch_warnings(), open(path, "rb") as handle:
        warnings.simplefilter("ignore")
        reader = PdfFileReader(handle, strict=False)
        try:
            found = reader.embedded_signatures
        except Exception as error:  # noqa: BLE001 test files with an empty signature
            return [("?", None, None, None, f"not a real signature: {type(error).__name__}")]
        for signature in found:
            try:
                status = validate_pdf_signature(signature, ValidationContext(trust_roots=roots, allow_fetching=False))
                out.append((signature.field_name, status.intact, status.valid, bool(status.docmdp_ok),
                            status.modification_level.name if status.modification_level else ""))
            except Exception as error:  # noqa: BLE001 the reason is the result
                out.append((signature.field_name, None, None, None, f"{type(error).__name__}: {error}"[:120]))
    return out
