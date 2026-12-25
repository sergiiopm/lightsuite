"""Decks from what Office installs, for tests that cannot go to the repository.

`python extra.py` writes to `.work/extra`: each installed template, one deck per
installed theme with every layout filled, and a deck saved as strict Open XML.
"""

import os
from pathlib import Path

from powerpoint import PowerPoint
from qa import FIXTURES, WORK

ROOT = Path(os.environ["ProgramFiles"]) / "Microsoft Office/root"


def main():
    out = WORK / "extra"
    out.mkdir(parents=True, exist_ok=True)
    with PowerPoint() as ppt:

        def save(p, name, kind=24):
            p.SaveAs(str(out / name), kind, 0)
            ppt.close(p)
            print("made", name, flush=True)

        for f in sorted((ROOT / "Templates").rglob("*.potx")):
            save(ppt.open(f), f"template-{f.stem}.pptx")
        themes = sorted((ROOT / "Document Themes 16").glob("*.thmx"))
        for f in [t for t in themes if "-new" not in t.stem][:12]:
            p = ppt.new()
            p.ApplyTheme(str(f))
            for layout in p.SlideMaster.CustomLayouts:
                s = p.Slides.AddSlide(p.Slides.Count + 1, layout)
                for x in s.Shapes:
                    if x.HasTextFrame:
                        x.TextFrame.TextRange.Text = "Sample text for this placeholder"
            save(p, f"theme-{f.stem.replace(' ', '-')}.pptx")
        for name in ("04-tables", "01-text", "08-structure"):
            save(ppt.open(FIXTURES / f"{name}.pptx"), f"strict-{name}.pptx", 38)


if __name__ == "__main__":
    main()
