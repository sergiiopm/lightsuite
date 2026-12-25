"""Makes a file saved by Word anonymous and reproducible.

Word stamps the signed-in user, dates and random ids into every file. This
replaces them with fictional or sequential values and leaves everything else
exactly as Word wrote it.
"""

import datetime as dt
import re
import zipfile
from pathlib import Path

EPOCH = dt.datetime(2026, 1, 15, 9, 0, tzinfo=dt.timezone.utc)
FICTIONAL = {
    "Lucía Ferrer": "LF",
    "Marc Soler": "MS",
    "Nora Whitfield": "NW",
    "Owen Tate": "OT",
}

# Attributes holding random hexadecimal ids. The first group is the family: ids
# in one family are renumbered together so links between parts survive.
HEX_IDS = [
    ("rsid", re.compile(r'\b(w:rsid\w*)="([0-9A-F]{8})"')),
    ("rsid", re.compile(r'(<w:rsid(?:Root)? w:val)="([0-9A-F]{8})"')),
    ("para", re.compile(r'\b(w14:paraId|w15:paraId|w15:paraIdParent|w16cid:paraId)="([0-9A-F]{8})"')),
    ("text", re.compile(r'\b(w14:textId)="([0-9A-F]{8})"')),
    ("durable", re.compile(r'\b(w16cid:durableId|w16cex:durableId)="([0-9A-F]{8})"')),
    ("anchor", re.compile(r'\b(wp14:anchorId|wp14:editId|w14:anchorId)="([0-9A-F]{8})"')),
    ("nsid", re.compile(r'(<w:(?:nsid|tmpl) w:val)="([0-9A-F]{8})"')),
    ("nsid", re.compile(r'\b(w:tplc)="([0-9A-F]{8})"')),
    ("nsid", re.compile(r'\b(w16cid:durableId)="(\d{5,})"')),
    ("docid", re.compile(r'(<w14:docId w14:val)="([0-9A-F]{8})"')),
]
BASES = {"rsid": 0x00A00000, "para": 0x10000000, "text": 0x60000000, "durable": 0x20000000, "anchor": 0x30000000, "nsid": 0x40000000, "docid": 0x50000000}
GUID = re.compile(r"\{[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}\}")
BOOKMARK = re.compile(r"\b(_Toc|_Ref|_Hlk)(\d{6,})\b")
DATE = re.compile(r'\b(w:date|w16du:dateUtc|w16cex:dateUtc)="([^"]+)"')
SDT_ID = re.compile(r"(<w:sdtPr>(?:(?!</w:sdtPr>).)*?<w:id w:val=\")(-?\d+)(\")", re.S)


# Text inserted through COM gets an East Asian hint on accented Latin letters,
# which nobody typing the same text would have.
HINTED = re.compile(r'<w:rFonts([^>]*?) w:hint="eastAsia"([^>]*)/>(?=(?:(?!</w:rPr>).)*</w:rPr><w:t[^>]*>[^<\u2E80-\uFFEF]*<)', re.S)


class Numberer:
    def __init__(self) -> None:
        self.maps: dict[str, dict[str, int]] = {}

    def index(self, family: str, value: str) -> int:
        table = self.maps.setdefault(family, {})
        return table.setdefault(value, len(table) + 1)


def _read(path: Path) -> list[tuple[str, bytes]]:
    with zipfile.ZipFile(path) as package:
        return [(info.filename, package.read(info)) for info in package.infolist()]


def write_package(path: Path, parts: list[tuple[str, bytes]]) -> None:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as package:
        for name, data in parts:
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0
            package.writestr(info, data)


def edit_package(path: Path, edit) -> None:
    """Run `edit(parts: dict[str, bytes])` over a package on disk."""
    parts = dict(_read(path))
    edit(parts)
    write_package(path, list(parts.items()))


def scrub(path: Path, author: str, phase: int, title: str) -> None:
    """Anonymise. Any author that is not fictional becomes `author`."""
    parts = dict(_read(path))
    order = sorted(parts, key=lambda n: (n != "word/document.xml", n))
    texts = {n: parts[n].decode("utf-8") for n in order if n.endswith((".xml", ".rels"))}
    ids = Numberer()
    stamp = EPOCH + dt.timedelta(days=phase)

    for name, text in texts.items():
        if name.startswith("word/"):
            for family, pattern in HEX_IDS:
                def renumber(m, family=family):
                    if family == "nsid" and m.group(1) == "w16cid:durableId":
                        return f'{m.group(1)}="{BASES[family] + ids.index("numdurable", m.group(2))}"'
                    if set(m.group(2)) == {"0"} or m.group(2) == "77777777":
                        return m.group(0)
                    return f'{m.group(1)}="{BASES[family] + ids.index(family, m.group(2)):08X}"'
                text = pattern.sub(renumber, text)
            text = HINTED.sub(lambda m: f"<w:rFonts{m.group(1)}{m.group(2)}/>" if m.group(1) or m.group(2) else "", text)
            text = text.replace("<w:rPr></w:rPr>", "")
            text = BOOKMARK.sub(lambda m: f"{m.group(1)}{200000000 + ids.index(m.group(1), m.group(2))}", text)
            text = SDT_ID.sub(lambda m: f"{m.group(1)}{600000000 + ids.index('sdt', m.group(2))}{m.group(3)}", text)
            text = re.sub(r'\b(w:author|w15:author)="([^"]*)"', lambda m: _author(m, author), text)
            text = re.sub(r'(w:author="([^"]*)"[^>]*?w:initials=")[^"]*"', lambda m: f'{m.group(1)}{FICTIONAL.get(m.group(2), "")}"', text)
            text = DATE.sub(lambda m: f'{m.group(1)}="{_date(m.group(2), stamp)}"', text)
        texts[name] = text

    settings = texts.get("word/settings.xml", "")
    settings = re.sub(r"<w:attachedTemplate [^>]*/>", "", settings)
    settings = re.sub(r"<w15:docId w15:val=\"[^\"]*\"/>", '<w15:docId w15:val="{00000000-0000-4000-8000-000000000001}"/>', settings)
    settings = re.sub(r"<w:rsids>.*?</w:rsids>", lambda m: _sorted_rsids(m.group(0)), settings, flags=re.S)
    texts["word/settings.xml"] = settings
    rels = "word/_rels/settings.xml.rels"
    if rels in texts and "attachedTemplate" in texts[rels]:
        texts[rels] = re.sub(r"<Relationship [^>]*attachedTemplate[^>]*/>", "", texts[rels])

    if "word/people.xml" in texts:
        head = re.match(r".*?<w15:people[^>]*>", texts["word/people.xml"], re.S).group(0)
        everything = "".join(texts.values())
        people = "".join(
            f'<w15:person w15:author="{name}"><w15:presenceInfo w15:providerId="None" w15:userId="{name}"/></w15:person>'
            for name in FICTIONAL if f'w:author="{name}"' in everything
        )
        texts["word/people.xml"] = head + people + "</w15:people>"

    iso = lambda when: when.strftime("%Y-%m-%dT%H:%M:%SZ")
    core = texts["docProps/core.xml"]
    core = _set(core, "dc:creator", "Lightsuite QA")
    core = _set(core, "cp:lastModifiedBy", "Lightsuite QA")
    core = _set(core, "dc:title", title)
    core = _set(core, "cp:revision", str(phase + 1))
    core = _set(core, "dcterms:created", iso(EPOCH))
    core = _set(core, "dcterms:modified", iso(stamp))
    core = re.sub(r"<cp:lastPrinted>.*?</cp:lastPrinted>", "", core)
    texts["docProps/core.xml"] = core
    app = texts["docProps/app.xml"]
    app = _set(app, "TotalTime", "0")
    app = _set(app, "Template", "Normal.dotm")
    app = _set(app, "Company", "")
    app = _set(app, "Manager", "")
    texts["docProps/app.xml"] = app

    write_package(path, [(name, texts[name].encode("utf-8") if name in texts else data) for name, data in parts.items()])


def _author(match, author: str) -> str:
    name = match.group(2)
    return match.group(0) if name in FICTIONAL else f'{match.group(1)}="{author}"'


def _date(value: str, stamp: dt.datetime) -> str:
    # Keep dates written by an earlier phase, which are already fictional.
    when = value.replace("Z", "")
    known = {(EPOCH + dt.timedelta(days=d)).strftime("%Y-%m-%dT%H:%M:%S") for d in range(9)}
    return value if when in known else stamp.strftime("%Y-%m-%dT%H:%M:%SZ")


def _sorted_rsids(block: str) -> str:
    items = re.findall(r"<w:rsid w:val=\"[^\"]*\"/>", block)
    root = re.search(r"<w:rsidRoot [^>]*/>", block)
    return "<w:rsids>" + (root.group(0) if root else "") + "".join(sorted(set(items))) + "</w:rsids>"


def _set(xml: str, tag: str, value: str) -> str:
    # The empty form is not touched: an absent or empty property stays that way.
    return re.sub(rf"(<{tag}(?: [^>]*)?>)[^<]*(</{tag}>)", lambda m: m.group(1) + value + m.group(2), xml)


def private_strings(path: Path, needles: list[str]) -> list[str]:
    """Personal strings still present in the package, for the privacy check."""
    found = []
    for name, data in _read(path):
        low = data.decode("utf-8", "ignore").lower()
        for needle in needles:
            if len(needle) >= 4 and needle.lower() in low:
                found.append(f"{name}: {needle}")
        if re.search(r"c:\\users|file:///c:|onedrive", low):
            found.append(f"{name}: local path")
    return found
