"""Proves that the checks notice damage. `python selftest.py`

PowerPoint runs without alerts, so where it would offer a repair it must fail.
Each line says who notices: our lint, PowerPoint, the comparison of its view, or nobody.
"""

import zipfile

from powerpoint import PowerPoint
from qa import FIXTURES, WORK, lint, parts, pictures

BREAK = {
    "nothing": ("ppt/slides/slide1.xml", b"", b""),
    "malformed XML": ("ppt/slides/slide1.xml", b"</p:cSld>", b"</p:cSl>"),
    "unknown element": ("ppt/slides/slide1.xml", b"</p:cSld>", b"</p:cSld><p:bogus/>"),
    "elements out of order": ("ppt/slides/slide1.xml", b"<p:cSld>", b"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr><p:cSld>"),
    "bad number": ("ppt/slides/slide1.xml", b"<a:off x=\"", b"<a:off x=\"z"),
    "unknown relationship": ("ppt/slides/slide1.xml", b'r:id="rId3"', b'r:id="rId99"'),
    "slide id twice": ("ppt/presentation.xml", b'<p:sldId id="257"', b'<p:sldId id="256"'),
    "slide missing from its section": ("ppt/presentation.xml", b'<p14:sldId id="257"/>', b""),
    "section with a slide that is gone": ("ppt/presentation.xml", b'<p14:sldId id="257"/>', b'<p14:sldId id="257"/><p14:sldId id="900"/>'),
    "custom show with a slide that is gone": ("ppt/presentation.xml", b'<p:sld r:id="rId6"/>', b'<p:sld r:id="rId99"/>'),
    "part without type": ("[Content_Types].xml", b'PartName="/ppt/slides/slide2.xml"', b'PartName="/ppt/slides/slide99.xml"'),
    "missing notes": ("ppt/slides/_rels/slide2.xml.rels", b"notesSlide2.xml", b"notesSlide99.xml"),
    "shape id twice": ("ppt/slides/slide1.xml", b'<p:cNvPr id="3"', b'<p:cNvPr id="2"'),
}


def snapshots(ppt, path, folder):
    return pictures(ppt, path, folder / "pictures")


def main():
    source = parts(FIXTURES / "08-structure.pptx")
    folder = WORK / "selftest"
    folder.mkdir(parents=True, exist_ok=True)
    with PowerPoint() as ppt:
        good = snapshots(ppt, FIXTURES / "08-structure.pptx", folder)
        for i, (name, (part, old, new)) in enumerate(BREAK.items()):
            assert old in source[part], name
            broken = dict(source, **{part: source[part].replace(old, new, 1)})
            path = folder / f"{i}.pptx"
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
                for n, d in broken.items():
                    z.writestr(n, d)
            who = ["lint"] if lint(broken) else []
            try:
                if snapshots(ppt, path, folder) != good:
                    who.append("the snapshot")
            except Exception:
                who.append("PowerPoint")
            print(f"{name}: {' and '.join(who) or 'nobody'}")


if __name__ == "__main__":
    main()
