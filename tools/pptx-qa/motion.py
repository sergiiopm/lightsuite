"""PowerPoint against transitions and animated paragraphs: `python hidden.py motion.py <folder> [deck saved by the app]...`

Makes a deck whose bullets come one by one, changes its lines with the engine and asks PowerPoint which
paragraph each animation is about. Then says the transition of every slide of the decks given.
"""

import subprocess
import sys
from pathlib import Path

from powerpoint import PowerPoint

SPIKE = Path(__file__).resolve().parents[2] / "crates/pptx/target/release/pptx-spike.exe"
KINDS = {0: "none", 3844: "random", 3849: "fade", 1793: "fade", 3852: "push down", 3853: "push left", 3854: "push right", 3855: "push up"}
LINES = ["One", "Two", "Three", "Four"]
CASES = {
    "changed": ["One", "Two is other", "Three", "Four"],
    "added": ["One", "New", "Two", "Three", "Four"],
    "removed": ["One", "Three", "Four"],
    "swapped": ["Zero", "One", "Three", "Four", "Five"],
}

out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
failed = 0


def animated(slide):
    """Text of the paragraph of each effect, in order."""
    found = []
    for effect in slide.TimeLine.MainSequence:
        text = effect.Shape.TextFrame.TextRange
        found.append(text.Paragraphs(effect.Paragraph).Text.strip() if effect.Paragraph else "(all)")
    return found


with PowerPoint(window=True) as p:
    source = out / "lines.pptx"
    deck = p.new()
    slide = deck.Slides.Add(1, 2)
    slide.Shapes(1).TextFrame.TextRange.Text = "Lines"
    slide.Shapes(2).TextFrame.TextRange.Text = "\r".join(LINES)
    slide.TimeLine.MainSequence.AddEffect(slide.Shapes(2), 10, 2, 1)
    shape, made = slide.Shapes(2).Id, animated(slide)
    deck.SaveAs(str(source))
    p.close(deck)
    print("made", made)
    for name, lines in CASES.items():
        file = out / f"lines-{name}.pptx"
        subprocess.run([SPIKE, "edit", source, file, f"text:1:{shape}:" + "\\n".join(lines)], check=True, stdout=subprocess.DEVNULL)
        deck = p.open(str(file), read_only=False)
        got = animated(deck.Slides(1))
        # Each one that is still there, once, and none for a line that never had it.
        kept = [t for t in got if t in LINES]
        ok = kept == [t for t in LINES if t in lines] and len(set(got)) == len(got)
        deck.Slides(1).Shapes(2).TextFrame.TextRange.Paragraphs(1).Text = "Written in PowerPoint\r"
        deck.Save()
        p.close(deck)
        failed += not ok
        print("ok  " if ok else "FAIL", name, lines, "->", got)
    for file in sys.argv[2:]:
        deck = p.open(str(Path(file).resolve()), read_only=False)
        for slide in deck.Slides:
            t = slide.SlideShowTransition
            print(Path(file).stem, slide.SlideIndex, KINDS.get(t.EntryEffect, t.EntryEffect), round(t.Duration, 2), "s, click", bool(t.AdvanceOnClick), "effects", slide.TimeLine.MainSequence.Count)
        deck.Slides(1).Shapes(1).Left += 5
        deck.Saved = True
        p.close(deck)
print("failed", failed)
sys.exit(failed)
