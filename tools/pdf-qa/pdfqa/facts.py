"""What a file has, read with libraries that share no code with the engine that wrote it.

The spike writes with lopdf (Rust). Here pikepdf (qpdf, C++) reads the structure, Xpdf's pdftotext
the text, pypdf (Python) opens it a second time, and signatures go to pyHanko.
"""
import hashlib
import re
import subprocess
import warnings
from decimal import Decimal

import pikepdf
from pikepdf import Array, Dictionary, Name, Stream, String

from .paths import OUT

DEPTH = 200
# The second one is a message of qpdf that quotes bytes of a damaged file.
UNREADABLE = (pikepdf.PdfError, UnicodeDecodeError)


def _text(value):
    if isinstance(value, Name):
        # Bytes one by one: a name has no encoding, and `Sí` may come in Latin-1.
        return re.sub(rb"#([0-9A-Fa-f]{2})", lambda m: bytes([int(m[1], 16)]), value.unparse(resolved=True)).decode("latin-1")
    if isinstance(value, Stream):  # a long value of a field can be kept apart
        value = String(bytes(value.read_bytes()))
    try:
        return str(value)
    except Exception:  # noqa: BLE001 a string of the file with a broken encoding
        return repr(bytes(value))


def _loose(value, depth=0):
    """The same without what changes when a file is written again: the length of a stream, and the numbers of objects."""
    if isinstance(value, Stream):
        return "stream " + hashlib.sha256(bytes(value.read_bytes())).hexdigest()[:16]
    if isinstance(value, Dictionary):
        return "dictionary " + " ".join(f"{k} {_loose(v, depth + 1)}" for k, v in sorted(value.items())) if depth < 5 else ""
    if isinstance(value, Array):
        return "[" + " ".join(_loose(v, depth + 1) for v in value) + "]" if depth < 5 else ""
    return _text(value)


def _plain(value, depth=0):
    """Numbers, texts and lists as Python has them, to compare them."""
    if isinstance(value, Array):
        return tuple(_plain(v, depth + 1) for v in value) if depth < 5 else ()
    if isinstance(value, Dictionary):
        return "dictionary"
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, (int, float, Decimal)):
        return round(float(value), 2)
    return _text(value)


class Reader:
    def __init__(self, path, password=""):
        try:
            self.pdf = pikepdf.open(path, password=password or "")
        except pikepdf.PasswordError:
            # Before AES-256 passwords were not UTF-8.
            self.pdf = pikepdf.open(path, password=(password or "").encode("latin-1"))
        self.root = self.pdf.Root
        self.pages = list(self.pdf.pages)
        self.index = {p.obj.objgen: i for i, p in enumerate(self.pages)}
        # On which pages each note is. Some files give one note to several.
        self.shown = {}
        for i, page in enumerate(self.pages):
            for note in page.obj.get("/Annots") or []:
                if isinstance(note, Dictionary) and note.is_indirect:
                    self.shown.setdefault(note.objgen, set()).add(i)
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

    def view(self, place, depth=0):
        """What of the page a destination shows: how, where and how large."""
        if isinstance(place, Array):
            return _plain(place)[1:]
        if isinstance(place, Dictionary) and depth < 5:
            return self.view(place.get("/D"), depth + 1)
        if isinstance(place, (String, Name)) and depth < 5:
            name = _text(place)
            return self.view(self.named.get(name[1:] if isinstance(place, Name) else name), depth + 1)
        return ()

    def leads(self, entry):
        """A page and how it is shown, an address, another action, or nothing."""
        action = entry.get("/A")
        place = entry.get("/Dest")
        if place is None and isinstance(action, Dictionary):
            kind = _text(action.get("/S"))
            if kind != "/GoTo":
                return (kind, _text(action.get("/URI", action.get("/N", action.get("/F", "")))))
            place = action.get("/D")
        if place is None:
            return ("nothing", None)
        page = self.target(place)
        return ("page", page, self.view(place)) if page is not None else ("page", None)

    def bookmarks(self):
        """(depth, title, where it leads, (color, letter, unfolded))"""
        out, seen = [], set()

        def level(node, depth):
            while isinstance(node, Dictionary) and node.objgen not in seen and depth < DEPTH:
                seen.add(node.objgen)
                opened = isinstance(node.get("/First"), Dictionary) and int(node.get("/Count", 0)) > 0
                out.append((depth, _text(node.get("/Title", "")), self.leads(node), (_plain(node.get("/C")), int(node.get("/F", 0)), opened)))
                level(node.get("/First"), depth + 1)
                node = node.get("/Next")

        outline = self.root.get("/Outlines")
        if isinstance(outline, Dictionary):
            level(outline.get("/First"), 0)
        return out

    def notes(self):
        """Links and comments of each page: (kind, place on the page, where it leads or what it says, who, when and to what)."""
        pages = []
        for page in self.pages:
            found = []
            for note in page.obj.get("/Annots") or []:
                if not isinstance(note, Dictionary):
                    continue
                kind = _text(note.get("/Subtype"))
                if kind == "/Widget":
                    continue
                said = lambda key: _text(note[key].get("/Contents", "")) if isinstance(note.get(key), Dictionary) else None  # noqa: B023, E731
                more = tuple(_text(note[k])[:500] if k in note else None for k in ("/T", "/M", "/CreationDate", "/Subj", "/RC"))
                more += (_plain(note.get("/C")), int(note.get("/F", 0)), said("/IRT"), said("/Popup") is not None, said("/Parent"))
                rect = tuple(round(float(v), 1) for v in note.get("/Rect", []))
                found.append((kind, rect, self.leads(note) if kind == "/Link" else _text(note.get("/Contents", "")), more))
            pages.append(sorted(found, key=repr))
        return pages

    def fields(self):
        """Each field by its name. The pages of its boxes stay in `field_at`, because two fields can share a name."""
        out, seen, self.field_at = {}, set(), {}

        KEPT = ("/Ff", "/MaxLen", "/TU", "/TM", "/DV", "/Q", "/DA", "/Opt")

        def walk(node, name, kind, value, depth, above):
            if not isinstance(node, Dictionary) or depth > DEPTH or node.objgen in seen:
                return
            seen.add(node.objgen)
            part = _text(node["/T"]) if "/T" in node else ""
            name = ".".join(p for p in (name, part) if p)
            kind = _text(node.get("/FT", kind))
            if "/V" in node:
                v = node["/V"]
                value = "signature" if kind == "/Sig" else " ".join(map(_text, v)) if isinstance(v, Array) else _text(v)
            scripted = above.get("/AA", frozenset())
            above = {k: _plain(node[k]) if k in node else above.get(k) for k in KEPT}
            # What has a script above it has it too: a field can lose the kids that made it one with several names.
            done = lambda n: frozenset(n["/AA"].keys()) if isinstance(n.get("/AA"), Dictionary) else frozenset()  # noqa: E731
            above["/AA"] = scripted | done(node)
            kids = [k for k in node.get("/Kids") or [] if isinstance(k, Dictionary)]
            if any("/T" in k for k in kids):
                for kid in kids:
                    walk(kid, name, kind, value, depth + 1, above)
                return
            boxes = kids or [node]
            looks = sorted(_text(b.get("/AS", "")) for b in boxes) if kind == "/Btn" else []
            scripts = tuple(sorted(above["/AA"].union(*map(done, boxes))))
            # Zero is what a flag or an alignment is when nobody says it, and only text is written with a font.
            idle = [k for k in ("/Ff", "/Q") if above[k] in (0, 0.0, "0", "0.0")] + ([] if kind in ("/Tx", "/Ch") else ["/DA"])
            more = tuple("None" if k in idle else str(above[k])[:2000] for k in KEPT) + (scripts,)
            while name in out:  # two with one name, which readers take for one
                name += " (again)"
            out[name] = (kind, value, len(boxes), looks, more)
            self.field_at[name] = set().union(*(self.shown.get(b.objgen, set()) for b in boxes if b.is_indirect))

        form = self.root.get("/AcroForm")
        if isinstance(form, Dictionary):
            for field in form.get("/Fields") or []:
                walk(field, "", "", "", 0, {k: _plain(form[k]) for k in ("/DA", "/Q") if k in form})
        return out

    def seen_pages(self):
        """Name of each field and the pages where it has a box that is seen."""
        where = {}
        for i, page in enumerate(self.pages):
            for note in page.obj.get("/Annots") or []:
                if isinstance(note, Dictionary) and note.get("/Subtype") == Name("/Widget") and ("/T" in note or "/Parent" in note) and not int(note.get("/F", 0)) & 0x22:
                    names, node = [], note
                    for _ in range(DEPTH):
                        if "/T" in node:
                            names.insert(0, _text(node["/T"]))
                        if "/Parent" not in node:
                            break
                        node = node["/Parent"]
                    where.setdefault(".".join(names), set()).add(i)
        return where

    def orphans(self):
        """Boxes that no field of the form owns. Some files are made like that."""
        form = self.root.get("/AcroForm")
        owned, left = set(), list(form.get("/Fields") or []) if isinstance(form, Dictionary) else []
        while left:
            node = left.pop()
            if isinstance(node, Dictionary) and node.objgen not in owned:
                owned.add(node.objgen)
                left += list(node.get("/Kids") or [])
        notes = [n for page in self.pages for n in page.obj.get("/Annots") or []]
        return sum(isinstance(n, Dictionary) and n.get("/Subtype") == Name("/Widget") and n.objgen not in owned for n in notes)

    def attachments(self):
        out = {}
        for name, spec in self.tree(self.names("/EmbeddedFiles"), "/Names"):
            files = spec.get("/EF") if isinstance(spec, Dictionary) else None
            data = next((v for v in files.values() if isinstance(v, Stream)), None) if isinstance(files, Dictionary) else None
            name = _text(name)
            while name in out:
                name += " (again)"
            try:
                whole = data.read_bytes() if data is not None else b""
                # Without its length nobody knows whether the last end of line is of the content or of the file.
                tail = whole[len(whole.rstrip(b"\r\n")):] if data is None or "/Length" in data else None
                content = (hashlib.sha256(whole.rstrip(b"\r\n")).hexdigest()[:16], tail)
            except UNREADABLE:
                content = "unreadable"
            named = tuple(_text(spec[k]) if k in spec else None for k in ("/F", "/UF", "/Desc")) if isinstance(spec, Dictionary) else ()
            out[name] = (content, *named)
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
        """For each page, the tags that own its content, in reading order: (tag, marked content, language). Besides, what
        tags say in words: (pages of the tag, tag, kind of text, text)."""
        pages, seen, self.words = [[] for _ in self.pages], set(), []
        root = self.root.get("/StructTreeRoot")
        if not isinstance(root, Dictionary) or "/K" not in root:  # an empty tree says nothing
            return None

        def put(page, item):
            if page is not None and page.objgen in self.index:
                pages[self.index[page.objgen]].append(item)

        def walk(kid, tag, page, depth, lang):
            """Pages where it has content."""
            here = {self.index[page.objgen]} if page is not None and page.objgen in self.index else set()
            if depth > DEPTH:
                return set()
            if isinstance(kid, int):
                put(page, (tag, int(kid), lang))
                return here
            elif isinstance(kid, Array):
                return set().union(*[walk(one, tag, page, depth + 1, lang) for one in kid])
            elif isinstance(kid, Dictionary):
                if kid.is_indirect:
                    if kid.objgen in seen:
                        return set()
                    seen.add(kid.objgen)
                page = kid.get("/Pg", page)
                here = {self.index[page.objgen]} if page is not None and page.objgen in self.index else set()
                kind = kid.get("/Type")
                if kind == Name("/MCR"):
                    put(page, (tag, int(kid.get("/MCID", -1)), lang))
                    return here
                if kind == Name("/OBJR"):
                    put(page, (tag, "object", lang))
                    return here
                tag, lang = _text(kid.get("/S", tag)), _text(kid["/Lang"]) if "/Lang" in kid else lang
                within = walk(kid.get("/K"), tag, page, depth + 1, lang) or here
                self.words += [(tuple(sorted(within)), tag, k, _text(kid[k])) for k in ("/Alt", "/ActualText", "/E") if k in kid]
                return within
            return set()

        walk(root.get("/K"), "", None, 0, self.lang())
        return pages

    def lang(self):
        return _text(self.root["/Lang"]) if "/Lang" in self.root else ""

    def properties(self):
        """Title, author and the rest, in their two places. The second one as its texts, in any order."""
        # An entry that leads to nothing says the same as none.
        info = {k: _loose(v) for k, v in self.pdf.docinfo.items() if v is not None} if "/Info" in self.pdf.trailer else {}
        xmp = self.root.get("/Metadata")
        data = xmp.read_bytes().decode("utf-8", "replace") if isinstance(xmp, Stream) else ""
        said = {t.strip() for t in re.findall(r">([^<>]+)<", data) + re.findall(r"=[\"']([^\"']+)[\"']", data)} - {""}
        return info, said

    def catalog(self):
        """How the file asks to be opened and shown."""
        kept = ("/ViewerPreferences", "/PageMode", "/PageLayout", "/MarkInfo", "/OutputIntents", "/AF", "/Collection", "/URI", "/AA")
        return sorted(k for k in kept if k in self.root)

    def contents(self):
        """The content of each page, to know it if it appears where it should not."""
        def digest(page):
            parts = page.obj.get("/Contents")
            parts = list(parts) if isinstance(parts, Array) else [parts]
            try:
                return {hashlib.sha256(p.read_bytes()).hexdigest() for p in parts if isinstance(p, Stream)}
            except UNREADABLE:
                return set()
        return [digest(p) for p in self.pages]

    def parents(self):
        """Pages whose number in the parent tree leads to nothing: a tag tree that only half works."""
        root = self.root.get("/StructTreeRoot")
        if not isinstance(root, Dictionary) or "/K" not in root:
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
            numbered = any(True for _ in self.tree(self.root.get("/PageLabels"), "/Nums"))
            return [p.label for p in self.pages] if numbered else None  # an empty tree says nothing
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
                crop = tuple(round(float(v), 1) for v in page.cropbox)
            except Exception:  # noqa: BLE001 pages of damaged files may lack one, and then every reader takes a letter
                box = crop = (0.0, 0.0, 612.0, 792.0)
            out.append((box, int(turn or 0) % 360, crop, float(page.obj.get("/UserUnit", 1))))
        return out


PATIENCE = 60  # seconds
silent = set()  # Files with which pdftotext never ends. Of them, and of what comes from them, there is no text to compare.


def pdftotext(path, password="", raw=False, count=None, apart=False):
    """The text of each page. With `count` pages known, a form feed inside the text does not pass for the end of one.
    `apart` is for the files whose pages share notes. It reads one page at a time, because each run reads a note once, and
    a copy without the form, because with it the box of a field is only read on the first page that has it."""
    command = ["pdftotext", "-enc", "UTF-8", "-q", *(["-raw"] if raw else [])]
    if password:
        command += ["-upw", password, "-opw", password]
    if silent:
        return [""] * (count or 0)

    if apart and count:
        copy = OUT / f"{hashlib.md5(str(path).encode()).hexdigest()}.apart.pdf"
        with pikepdf.open(path, password=password or "") as pdf:
            if "/AcroForm" in pdf.Root:
                del pdf.Root["/AcroForm"]
            pdf.save(copy, encryption=False)
        path, command = copy, command[:-4] if password else command

    def read(*more):
        try:
            return subprocess.run([*command, *more, str(path), "-"], capture_output=True, timeout=PATIENCE).stdout.decode("utf-8", "replace")
        except subprocess.TimeoutExpired:
            silent.add(path)
            return ""
    pages = [] if apart and count else read().split("\f")[:-1]
    if count and (apart or len(pages) > count):
        pages = [read("-f", str(n), "-l", str(n)) for n in range(1, count + 1)]
    return [re.sub(r"\s+", " ", p).strip() for p in pages]


def above(node, key):
    """A value of a field, its own or from the fields it hangs from."""
    for _ in range(DEPTH):
        if key in node:
            return node[key]
        node = node.get("/Parent")
        if not isinstance(node, Dictionary):
            return None
    return None


def drawn(path, name, password=""):
    """What the boxes of a field write, as it is drawn."""
    out, reader = [], Reader(path, password)  # held here: its pages die with it
    for page in reader.pages:
        for note in page.obj.get("/Annots") or []:
            if not (isinstance(note, Dictionary) and note.get("/Subtype") == Name("/Widget")):
                continue
            names, node = [], note
            for _ in range(DEPTH):
                names = [_text(node["/T"]), *names] if "/T" in node else names
                if not isinstance(node.get("/Parent"), Dictionary):
                    break
                node = node["/Parent"]
            look = note["/AP"].get("/N") if ".".join(names) == name and isinstance(note.get("/AP"), Dictionary) else None
            if isinstance(look, Stream):
                texts = [o for operands, operator in pikepdf.parse_content_stream(look) if str(operator) in ("Tj", "TJ", "'", '"') for o in operands]
                parts = [p for t in texts for p in (t if isinstance(t, Array) else [t]) if isinstance(p, String)]
                out.append("".join(bytes(p).decode("cp1252", "replace") for p in parts))
    return out


def left_behind(path, contents, password=""):
    """Whether something of the pages with those contents is still in the file."""
    pdf = Reader(path, password).pdf
    pages = sum(isinstance(o, Dictionary) and not isinstance(o, Stream) and o.get("/Type") == Name("/Page") for o in pdf.objects)
    if pages > len(pdf.pages):
        return f"{pages - len(pdf.pages)} pages that do not show"
    for o in pdf.objects:
        if isinstance(o, Stream) and o.get("/Subtype") not in (Name("/Image"), Name("/XML")) and "/Length1" not in o:
            try:
                if hashlib.sha256(o.read_bytes()).hexdigest() in contents:
                    return "the content of a page that was taken out"
            except UNREADABLE:
                pass
    return ""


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
                page.obj["/Annots"] = Array([n for n in notes if not (isinstance(n, Dictionary) and above(n, "/FT") == Name("/Sig") and above(n, "/V") is not None)])
    pdf.save(target, encryption=False)
    return target


def plain(path, password):
    """A copy by qpdf without its password, for the readers that do not know how it is encrypted."""
    copy = path.with_suffix(".plain.pdf") if OUT in path.parents else OUT / f"{path.stem}.plain.pdf"
    with pikepdf.open(path, password=password or "") as pdf:
        pdf.save(copy, encryption=False)
    return copy


def facts(path, password=""):
    r = Reader(path, password)
    shared = any(len(on) > 1 for on in r.shown.values())
    text = pdftotext(path, password, count=len(r.pages), apart=shared)
    if not any(text) and r.pdf.is_encrypted:
        # pdftotext 4.00 knows neither AES-256 nor what encrypts its content and not its strings.
        text = pdftotext(plain(path, password), count=len(r.pages), apart=shared)
    text += [""] * (len(r.pages) - len(text))  # it says nothing of a file without a single letter
    tags, fields = r.tags(), r.fields()
    return dict(
        lang=r.lang(), properties=r.properties(), catalog=r.catalog(), contents=r.contents(), words=r.words if tags is not None else [],
        pages=len(r.pages), boxes=r.boxes(), text=text, bookmarks=r.bookmarks(), notes=r.notes(),
        form=[*r.root.AcroForm.keys()] if isinstance(r.root.get("/AcroForm"), Dictionary) else [], fields=fields, field_at=r.field_at, shared=shared, orphans=r.orphans(), seen_pages=r.seen_pages(), attachments=r.attachments(), layers=r.layers(), tags=tags,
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
