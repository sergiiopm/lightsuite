"""PowerPoint says where the shapes are in decks that the canvas changed, and it has to agree.

    PPTX_CASES=<folder> cargo test --release --test arrange      (crates/pptx) leaves the decks
    python hidden.py canvas.py <folder> [<text>...]              only names with one of those texts; pictures of them too
"""

import subprocess
import sys
from pathlib import Path

from powerpoint import PowerPoint

SPIKE = Path(__file__).parents[2] / "crates/pptx/target/release/pptx-spike.exe"


def ours(file):
    """Shapes of each slide as (id, box, turn), without groups, which PowerPoint lists apart."""
    slides = []
    for line in subprocess.run([SPIKE, "list", str(file)], capture_output=True, text=True, encoding="utf8", check=True).stdout.splitlines():
        if not line.startswith("\t"):
            slides.append({})
            continue
        fields = line.split("\t")[1:]
        place = next((f for f in fields if " r" in f and "x" in f and f[0] in "-0123456789"), None)
        if place is None or place == "-":
            continue
        at, size, turn = place.split()[:3]
        x, y = map(float, at.split(","))
        w, h = map(float, size.split("x"))
        slides[-1][fields[0].strip()] = (fields[1], x / 12700, y / 12700, w / 12700, h / 12700, float(turn[1:]))
    return slides


def main():
    folder = Path(sys.argv[1]).resolve()
    only = sys.argv[2:]
    bad = 0
    with PowerPoint(window=True) as pp:
        for file in sorted(folder.glob("*.pptx")):
            if only and not any(o in file.stem for o in only):
                continue
            try:
                p = pp.open(file)
            except Exception as e:
                bad += 1
                print("REFUSED", file.name, e, flush=True)
                continue
            seen = wrong = 0
            for slide, mine in zip(p.Slides, ours(file)):
                for s in slide.Shapes:
                    for i in [s, *(s.GroupItems if s.Type == 6 else [])]:
                        want = mine.get(str(i.Id))
                        if want is None or want[0] in ("contentPart", "chartex"):
                            continue
                        if i.Type == 1 and i.AutoShapeType == 25:
                            continue  # of an arc it gives the part that is seen
                        seen += 1
                        got = (i.Left, i.Top, i.Width, i.Height)
                        turn = abs((i.Rotation - want[5] + 180) % 360 - 180)
                        # The height of a table is the one its text needs.
                        table = want[0] == "table"
                        if any(abs(a - b) > 0.2 for a, b in zip(got[: 3 if table else 4], want[1:5])) or turn > 0.1:
                            wrong += 1
                            print("  ", slide.SlideIndex, i.Id, i.Name, [round(v, 1) for v in got], round(i.Rotation, 1), "but", [round(v, 1) for v in want[1:]], flush=True)
                if only:
                    pp.limited(slide.Export, str(folder / f"{file.stem}-{slide.SlideIndex}.png"), "PNG", 960, 540)
            bad += wrong
            print("ok  " if not wrong else "FAIL", file.name, seen, "shapes", flush=True)
            pp.close(p)
    sys.exit(bool(bad))


main()
