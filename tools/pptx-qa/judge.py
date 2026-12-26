"""PowerPoint opens decks saved by the app, draws them, types in one and saves it.

    python hidden.py judge.py <folder>      every .pptx of the folder; writes <name>/pp-1.png... and <name>-ppt.pptx
"""

import sys
from pathlib import Path

from powerpoint import PowerPoint


def main():
    folder = Path(sys.argv[1]).resolve()
    with PowerPoint(window=True) as pp:
        for file in sorted(folder.glob("*.pptx")):
            if file.stem.endswith("-ppt"):
                continue
            out = folder / file.stem
            out.mkdir(exist_ok=True)
            try:
                p = pp.open(file, read_only=False)
            except Exception as error:  # some tests damage a deck on purpose
                print(file.name, "NOT OPENED", error, flush=True)
                continue
            caption = p.Windows(1).Caption
            print(file.name, p.Slides.Count, "slides,", "REPAIRED" if "epair" in caption or "epara" in caption else "no repair", flush=True)
            for s in p.Slides:
                p.Windows(1).View.GotoSlide(s.SlideIndex)
                boxes = [(x.PlaceholderFormat.Type, x.TextFrame.TextRange.Text[:24], x.TextFrame.TextRange.Font.Size) for x in s.Shapes if x.Type == 14 and x.HasTextFrame]
                print(" ", s.SlideIndex, s.CustomLayout.Name, boxes, flush=True)
                pp.limited(s.Export, str(out / f"pp-{s.SlideIndex}.png"), "PNG", 960, 540)
            typed = next((x for s in p.Slides for x in s.Shapes if x.HasTextFrame and x.TextFrame.HasText), None)
            if typed:
                typed.TextFrame.TextRange.InsertAfter(" (PowerPoint)")
            pp.limited(p.SaveAs, str(folder / f"{file.stem}-ppt.pptx"))
            pp.close(p)


main()
