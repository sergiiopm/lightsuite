"""PowerPoint works on a deck written by us, as somebody would.

    python hidden.py compose.py        needs `pptx-spike sample .work/compose/ours.pptx`

Opens it, draws it, types in its placeholders, adds a slide from one of our
layouts, changes a layout, resets nothing, and saves it as `theirs.pptx`.
"""

from pathlib import Path

from powerpoint import PowerPoint

OUT = Path(__file__).parent / ".work" / "compose"


def main():
    with PowerPoint(window=True) as pp:
        p = pp.open(OUT / "ours.pptx", read_only=False)
        print("layouts", [l.Name for l in p.SlideMaster.CustomLayouts])
        for s in p.Slides:
            p.Windows(1).View.GotoSlide(s.SlideIndex)
            boxes = [(x.PlaceholderFormat.Type, len(x.TextFrame.TextRange.Text.split("\r")) if x.HasTextFrame else 0) for x in s.Shapes]
            print(s.SlideIndex, s.CustomLayout.Name, boxes, "notes", len(s.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text) if s.HasNotesPage else "-")
            pp.limited(s.Export, str(OUT / f"pp-{s.SlideIndex}.png"), "PNG", 960, 540)
        # Types in a title, in a column and in a list.
        p.Slides(2).Shapes(1).TextFrame.TextRange.Text = "A las tres, la plaza se llena"
        p.Slides(5).Shapes(2).TextFrame.TextRange.InsertAfter("\rTambién los sábados")
        # A slide of its own, from the layout of three columns.
        layouts = {l.Name: l for l in p.SlideMaster.CustomLayouts}
        s = p.Slides.AddSlide(8, layouts["3 columnas"])
        for i, t in enumerate(["Hecho en PowerPoint", "Uno", "Dos", "Tres"]):
            s.Shapes(i + 1).TextFrame.TextRange.Text = t
        # Another layout for a slide of ours.
        p.Slides(3).CustomLayout = layouts["Título y texto"]
        # Moves one box by hand.
        p.Slides(6).Shapes(3).Top += 30
        print("tag", p.Tags("SLIDELIGHT"))
        pp.limited(p.SaveAs, str(OUT / "theirs.pptx"))
        pp.close(p)


main()
