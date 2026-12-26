"""Makes the test decks with PowerPoint. `python decks.py [name...]`

Everything in them is fictional. Charts, the embedded workbook and the equation
are written first as a file, because creating them by automation starts Excel or
needs a window; PowerPoint then opens and saves it.
"""

import io
import math
import re
import struct
import subprocess
import sys
import urllib.request
import wave
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

from powerpoint import PowerPoint

HERE = Path(__file__).parent
WORK = HERE / ".work"
OUT = HERE.parents[1] / "crates/pptx/tests/fixtures"
ASSETS = WORK / "assets"


def rgb(v: str) -> int:
    return int(v[4:6] + v[2:4] + v[:2], 16)


def assets():
    ASSETS.mkdir(parents=True, exist_ok=True)
    im = Image.new("RGB", (640, 400), "#dde8f5")
    d = ImageDraw.Draw(im)
    for i in range(8):
        d.rectangle([i * 80, 0, i * 80 + 40, 400], fill=(40 + i * 25, 90, 200 - i * 20))
    d.ellipse([220, 100, 420, 300], fill="#f4511e")
    im.save(ASSETS / "picture.png")
    with wave.open(str(ASSETS / "tone.wav"), "wb") as w:
        w.setparams((1, 2, 8000, 0, "NONE", ""))
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(i / 3))) for i in range(4000)))
    if not (ASSETS / "clip.mp4").exists():
        subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1",
             "-pix_fmt", "yuv420p", "-map_metadata", "-1", str(ASSETS / "clip.mp4")], check=True)


def slide(p, layout=7, title=None):
    s = p.Slides.AddSlide(p.Slides.Count + 1, p.SlideMaster.CustomLayouts(layout))
    if title:
        s.Shapes.Title.TextFrame.TextRange.Text = title
    return s


def text(p):
    s = slide(p, 1, "Quarterly review")
    s.Shapes(2).TextFrame.TextRange.Text = "Prepared for the board"
    s = slide(p, 2, "Lists and levels")
    r = s.Shapes(2).TextFrame.TextRange
    r.Text = "First point\rA detail\rA deeper detail\rSecond point with some bold words and a link\rNumbered one\rNumbered two\rPlain"
    r.Paragraphs(2).IndentLevel = 2
    r.Paragraphs(3).IndentLevel = 3
    r.Paragraphs(4).Characters(24, 10).Font.Bold = True
    r.Paragraphs(4).Characters(42, 4).ActionSettings(1).Hyperlink.Address = "https://example.com/"
    for i in (5, 6):
        r.Paragraphs(i).ParagraphFormat.Bullet.Type = 2
    r.Paragraphs(7).ParagraphFormat.Bullet.Visible = False
    s = slide(p, 2, "Text that shrinks to fit its box")
    r = s.Shapes(2).TextFrame
    r.TextRange.Text = "\r".join(f"Point {i}: the quick brown fox jumps over the lazy dog while the committee takes notes" for i in range(1, 14))
    r2 = s.Shapes(2).TextFrame2
    r2.AutoSize = 2
    s = slide(p, 7)
    for i, (al, anchor) in enumerate([(1, 1), (2, 3), (3, 4), (4, 1)]):
        b = s.Shapes.AddTextbox(1, 30 + i * 230, 30, 210, 150)
        b.TextFrame.AutoSize = 0
        b.Height = 150
        b.Line.Visible = True
        b.TextFrame.TextRange.Text = "Aligned text that wraps over a few lines, to see where each one ends."
        b.TextFrame.TextRange.ParagraphFormat.Alignment = al
        b.TextFrame.VerticalAnchor = anchor
    b = s.Shapes.AddTextbox(1, 30, 220, 400, 200)
    r = b.TextFrame.TextRange
    r.Text = "Sizes, colors, H2O and x2\vafter a line break\rGeorgia in italics\rTight lines\rTight lines again"
    r.Characters(1, 5).Font.Size = 32
    r.Characters(8, 6).Font.Color.RGB = rgb("C00000")
    r.Characters(17, 1).Font.Subscript = True
    r.Characters(25, 1).Font.Superscript = True
    r.Paragraphs(2).Font.Name = "Georgia"
    r.Paragraphs(2).Font.Italic = True
    r.Paragraphs(3).ParagraphFormat.SpaceWithin = 0.8
    r.Paragraphs(4).ParagraphFormat.SpaceWithin = 0.8
    b = s.Shapes.AddTextbox(1, 500, 220, 400, 60)
    b.TextFrame.TextRange.Text = "日本語 العربية Ελληνικά 😀"
    b = s.Shapes.AddTextbox(1, 500, 300, 400, 120)
    b.TextFrame2.TextRange.Text = "Two columns of text in one box, with enough words to need both of them when it wraps."
    b.TextFrame2.Column.Number = 2
    v = s.Shapes.AddShape(1, 700, 390, 60, 120)
    v.TextFrame.Orientation = 2
    v.TextFrame.TextRange.Text = "Upwards"


def shapes(p):
    n, s = 0, None
    for kind in list(range(1, 138)) + list(range(139, 184)):
        if n % 60 == 0:
            s = slide(p)
        i = n % 60
        try:
            x = s.Shapes.AddShape(kind, 20 + (i % 10) * 93, 15 + i // 10 * 87, 75, 65)
        except Exception:
            continue  # numbers PowerPoint has no shape for
        n += 1
    s = slide(p)
    b = s.Shapes.BuildFreeform(1, 100, 100)
    b.AddNodes(0, 0, 300, 120)
    b.AddNodes(1, 0, 350, 200, 250, 300, 150, 250)
    b.AddNodes(0, 0, 100, 100)
    b.ConvertToShape()


def drawing(p):
    s = slide(p)
    r = s.Shapes.AddShape(1, 30, 30, 160, 90)
    r.Fill.TwoColorGradient(1, 1)
    r = s.Shapes.AddShape(9, 220, 30, 160, 90)
    r.Fill.Patterned(20)
    r = s.Shapes.AddShape(5, 410, 30, 160, 90)
    r.Fill.PresetTextured(5)
    r = s.Shapes.AddShape(1, 600, 30, 160, 90)
    r.Fill.Transparency = 0.5
    r.Line.DashStyle = 4
    r.Line.Weight = 4
    r = s.Shapes.AddShape(1, 790, 30, 140, 90)
    r.Shadow.Visible = True
    r.Shadow.OffsetX, r.Shadow.OffsetY, r.Shadow.Blur = 6, 6, 8
    for i, rot in enumerate((0, 30, 90, 200)):
        r = s.Shapes.AddShape(33, 40 + i * 180, 160, 130, 70)
        r.TextFrame.TextRange.Text = f"Turn {rot}"
        r.Rotation = rot
        if i % 2:
            r.Flip(0)
        if i == 3:
            r.Flip(1)
    a = s.Shapes.AddShape(1, 60, 300, 100, 50)
    b = s.Shapes.AddShape(9, 300, 400, 100, 50)
    c = s.Shapes.AddConnector(2, 0, 0, 10, 10)
    c.ConnectorFormat.BeginConnect(a, 4)
    c.ConnectorFormat.EndConnect(b, 2)
    c.Line.EndArrowheadStyle = 2
    c.Line.Weight = 3
    s = slide(p)
    names = []
    for i in range(3):
        x = s.Shapes.AddShape(1 + i * 4, 100 + i * 120, 100 + i * 30, 90, 60)
        x.TextFrame.TextRange.Text = f"G{i + 1}"
        names.append(x.Name)
    x.Rotation = 90
    inner = s.Shapes.Range(names[1:]).Group()
    outer = s.Shapes.Range([names[0], inner.Name]).Group()
    outer.Width *= 1.5
    outer.Rotation = 20
    copy = outer.Duplicate()
    copy.Left, copy.Top = 480, 250
    copy.Flip(0)


def tables(p):
    s = slide(p, 6, "Tables")
    t = s.Shapes.AddTable(5, 4, 60, 120, 560, 200).Table
    for r in range(1, 6):
        for c in range(1, 5):
            t.Cell(r, c).Shape.TextFrame.TextRange.Text = ["Region", "Q1", "Q2", "Total"][c - 1] if r == 1 else f"{r * c * 7}"
    t.Cell(2, 1).Merge(t.Cell(3, 1))
    t.Cell(5, 2).Merge(t.Cell(5, 4))
    t.Cell(4, 2).Shape.Fill.ForeColor.RGB = rgb("FFD966")
    t.Columns(1).Width = 200
    t = s.Shapes.AddTable(3, 3, 660, 120, 250, 90).Table
    t.ApplyStyle("{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}")
    t.Cell(1, 1).Shape.TextFrame.TextRange.Text = "Dark"
    t.Cell(2, 2).Shape.TextFrame.TextRange.Text = "Cell"


def smartart(p):
    # Without a window PowerPoint does not list its diagram layouts, but it lends
    # the one of an open file. This sample is from Apache POI (Apache-2.0).
    sample = ASSETS / "smartart-simple.pptx"
    if not sample.exists():
        base = "https://raw.githubusercontent.com/apache/poi/338882ac8898df5c13a7d15f533204c5dd8607d6/test-data/slideshow/"
        urllib.request.urlretrieve(base + sample.name, sample)
    lender = p.Application.Presentations.Open(str(sample), True, False, False)
    try:
        layout = next(x for x in lender.Slides(1).Shapes if x.HasSmartArt).SmartArt.Layout
        s = slide(p, 6, "Diagrams")
        a = s.Shapes.AddSmartArt(layout, 240, 130, 420, 330)
        for k, w in enumerate(["Plan", "Build", "Check"], 1):
            a.GroupItems(k).TextFrame.TextRange.Text = w
    finally:
        lender.Close()


def media(p):
    s = slide(p, 6, "Pictures and media")
    pic = str(ASSETS / "picture.png")
    a = s.Shapes.AddPicture(pic, False, True, 40, 130, 240, 150)
    a = s.Shapes.AddPicture(pic, False, True, 320, 130, 240, 150)
    a.PictureFormat.CropLeft, a.PictureFormat.CropTop = 60, 20
    a = s.Shapes.AddPicture(pic, False, True, 620, 130, 240, 150)
    a.AutoShapeType = 9
    a.PictureFormat.Brightness = 0.7
    s.Shapes.AddMediaObject2(str(ASSETS / "clip.mp4"), False, True, 40, 330, 240, 135)
    s.Shapes.AddMediaObject2(str(ASSETS / "tone.wav"), False, True, 340, 370, 50, 50)


def motion(p):
    for i, effect in enumerate((1793, 3844, 3849, 3954, 3860, 3900)):
        s = slide(p, 2, f"Transition {i + 1}")
        try:
            s.SlideShowTransition.EntryEffect = effect
            s.SlideShowTransition.Duration = 1.5
        except Exception:
            print("no transition", effect)
        s.Shapes(2).TextFrame.TextRange.Text = "One\rTwo\rThree"
        x = s.Shapes.AddShape(92, 700 - i * 60, 300, 90, 90)
        x.Name = "!!star"
    p.Slides(1).SlideShowTransition.AdvanceOnTime = True
    seq = p.Slides(1).TimeLine.MainSequence
    seq.AddEffect(p.Slides(1).Shapes(2), 10, 2, 1)  # by paragraph
    seq.AddEffect(p.Slides(1).Shapes(3), 52, 0, 2)
    p.Slides(2).TimeLine.MainSequence.AddEffect(p.Slides(2).Shapes(3), 127, 0, 1)  # a motion path


def structure(p):
    for i in range(1, 7):
        s = slide(p, 2, f"Slide {i}")
        s.Shapes(2).TextFrame.TextRange.Text = f"Body of slide {i}"
        s.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = f"Notes of slide {i}"
        s.HeadersFooters.SlideNumber.Visible = True
        s.HeadersFooters.Footer.Visible = True
        s.HeadersFooters.Footer.Text = "Fictional company"
    p.SectionProperties.AddBeforeSlide(1, "Start")
    p.SectionProperties.AddBeforeSlide(3, "Middle")
    p.SectionProperties.AddBeforeSlide(6, "End")
    p.Slides(4).SlideShowTransition.Hidden = True
    link = p.Slides(1).Shapes.AddShape(1, 700, 400, 120, 50)
    link.TextFrame.TextRange.Text = "Go to 5"
    link.ActionSettings(1).Action = 7
    link.ActionSettings(1).Hyperlink.SubAddress = f"{p.Slides(5).SlideID},5,Slide 5"
    p.SlideShowSettings.NamedSlideShows.Add("Short", [p.Slides(i).SlideID for i in (1, 5, 6)])
    for i in (2, 5):
        c = p.Slides(i).Comments.Add2(12, 12, "Reviewer", "R", f"Check slide {i}", "None", "Reviewer")
        try:
            c.Replies.Add2(12, 12, "Author", "A", "Done", "None", "Author")
        except Exception as e:
            print("no reply", e)


def fonts(p):
    s = slide(p, 1, "Embedded fonts")
    for i in (1, 2):
        s.Shapes(i).TextFrame.TextRange.Font.Name = "Georgia"
    s.Shapes(2).TextFrame.TextRange.Text = "Georgia travels with the file"


def objects_file(path):
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData, XyChartData
    from pptx.enum.chart import XL_CHART_TYPE as T
    from pptx.enum.shapes import PROG_ID
    from pptx.util import Inches

    pres = Presentation()
    blank = pres.slide_layouts[6]
    data = CategoryChartData()
    data.categories = ["North", "South", "East"]
    data.add_series("2025", (4, 7, 3))
    data.add_series("2026", (5, 6, 8))
    s = pres.slides.add_slide(blank)
    s.shapes.add_chart(T.COLUMN_CLUSTERED, Inches(0.3), Inches(0.5), Inches(4.5), Inches(3), data)
    s.shapes.add_chart(T.PIE, Inches(5), Inches(0.5), Inches(4.5), Inches(3), data)
    s.shapes.add_chart(T.LINE_MARKERS, Inches(0.3), Inches(4), Inches(4.5), Inches(3), data)
    xy = XyChartData()
    points = xy.add_series("Points")
    for x, y in ((1, 2), (2, 3.5), (3, 1)):
        points.add_data_point(x, y)
    s.shapes.add_chart(T.XY_SCATTER, Inches(5), Inches(4), Inches(4.5), Inches(3), xy)
    s = pres.slides.add_slide(blank)
    import xlsxwriter

    book = io.BytesIO()
    w = xlsxwriter.Workbook(book)
    w.add_worksheet().write(0, 0, "Embedded")
    w.close()
    book.seek(0)
    s.shapes.add_ole_object(book, PROG_ID.XLSX, Inches(1), Inches(1), Inches(2), Inches(1.5))
    box = s.shapes.add_textbox(Inches(1), Inches(4), Inches(5), Inches(1))
    box.text_frame.text = "Equation: "
    pres.save(path)
    m = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'
    r = '<m:r><a:rPr lang="en-US"><a:latin typeface="Cambria Math"/></a:rPr><m:t>%s</m:t></m:r>'
    eq = (f'<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><m:oMath {m}><m:f><m:num>{r % "a"}</m:num>'
          f'<m:den>{r % "b+1"}</m:den></m:f></m:oMath></a14:m>')
    rewrite(path, lambda n, d: d.replace(b"Equation: </a:t></a:r>", b"Equation: </a:t></a:r>" + eq.encode()) if n.endswith("slide2.xml") else d)


def modern_comments_file(path):
    """Threaded comments, as [MS-PPTX] describes them, on a one-slide deck."""
    from pptx import Presentation

    pres = Presentation()
    pres.slides.add_slide(pres.slide_layouts[5]).shapes.title.text = "Modern comments"
    pres.save(path)
    ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"'
    who, body = "{11111111-2222-4333-8444-555555555555}", "<p188:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang=\"en-US\"/><a:t>%s</a:t></a:r></a:p></p188:txBody>"
    comment = (f'<p188:cmLst {ns}><p188:cm id="{{21111111-2222-4333-8444-555555555555}}" authorId="{who}" created="2026-01-01T00:00:00.000">'
               '<pc:sldMkLst xmlns:pc="http://schemas.microsoft.com/office/powerpoint/2013/main/command"><pc:docMk/><pc:sldMk cId="77" sldId="256"/></pc:sldMkLst>'
               f'<p188:replyLst><p188:reply id="{{31111111-2222-4333-8444-555555555555}}" authorId="{who}" created="2026-01-02T00:00:00.000">{body % "Done"}</p188:reply></p188:replyLst>'
               f'{body % "Check this"}</p188:cm></p188:cmLst>')
    authors = f'<p188:authorLst {ns}><p188:author id="{who}" name="Reviewer" initials="R" userId="Reviewer" providerId="None"/></p188:authorLst>'
    ms = "http://schemas.microsoft.com/office/2018/10/relationships/"
    ext = ('<p:extLst><p:ext uri="{BB962C8B-B14F-4D97-AF65-F5344CB8AC3E}"><p14:creationId xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"'
           ' val="77"/></p:ext></p:extLst></p:cSld>')

    def change(name, data):
        rel = lambda i, kind, target: data.replace(b"</Relationships>", f'<Relationship Id="{i}" Type="{ms}{kind}" Target="{target}"/></Relationships>'.encode())
        if name == "[Content_Types].xml":
            over = '<Override PartName="/ppt/%s" ContentType="application/vnd.ms-powerpoint.%s+xml"/>'
            return data.replace(b"</Types>", (over % ("authors.xml", "authors") + over % ("comments/modernComment_100_4D.xml", "comments") + "</Types>").encode())
        if name == "ppt/slides/slide1.xml":
            return data.replace(b"</p:cSld>", ext.encode())
        if name == "ppt/slides/_rels/slide1.xml.rels":
            return rel("rId90", "comments", "../comments/modernComment_100_4D.xml")
        if name == "ppt/_rels/presentation.xml.rels":
            return rel("rId90", "authors", "authors.xml")
        return data

    rewrite(path, change)
    with zipfile.ZipFile(path, "a", zipfile.ZIP_DEFLATED) as z:
        z.writestr("ppt/authors.xml", authors)
        z.writestr("ppt/comments/modernComment_100_4D.xml", comment)


def rewrite(path, change):
    with zipfile.ZipFile(path) as z:
        parts = [(i, z.read(i)) for i in z.infolist()]
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for info, data in parts:
            out = change(info.filename, data)
            new = zipfile.ZipInfo(info.filename, (1980, 1, 1, 0, 0, 0))
            new.compress_type = zipfile.ZIP_DEFLATED
            if out is not None:
                z.writestr(new, out)


def anonymize(path):
    """Names and dates out of the properties. Fails if one is left anywhere."""
    import getpass
    import os
    import winreg

    names = {getpass.getuser(), os.environ.get("COMPUTERNAME", "")}
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Office\Common\UserInfo") as k:
            names |= {str(winreg.QueryValueEx(k, v)[0]) for v in ("UserName", "Company")}
    except OSError:
        pass

    def change(name, data):
        if name == "docProps/core.xml":
            for tag in (b"dc:creator", b"cp:lastModifiedBy"):
                data = re.sub(b"<" + tag + b">.*?</" + tag + b">", b"<" + tag + b">Lightsuite</" + tag + b">", data)
            data = re.sub(rb">\d{4}-\d\d-\d\dT[\d:]+Z<", b">2026-01-01T00:00:00Z<", data)
        if name == "docProps/app.xml":
            data = re.sub(rb"<Company>.*?</Company>", b"<Company></Company>", data)
        return data

    rewrite(path, change)
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            for who in filter(lambda w: len(w) > 3, names):
                if who.lower().encode() in z.read(n).lower():
                    raise SystemExit(f"{path.name}: {n} still holds a personal name")


DECKS = {
    "01-text": text, "02-shapes": shapes, "03-drawing": drawing, "04-tables": tables, "05-smartart": smartart,
    "06-media": media, "07-motion": motion, "08-structure": structure, "09-objects": objects_file, "10-fonts": fonts,
    "11-modern-comments": modern_comments_file,
}


def main(names):
    assets()
    OUT.mkdir(parents=True, exist_ok=True)
    with PowerPoint() as ppt:
        for name, build in DECKS.items():
            if names and name not in names:
                continue
            # The embedded font is not ours to publish.
            path = (WORK / "extra" if build is fonts else OUT) / f"{name}.pptx"
            path.parent.mkdir(exist_ok=True)
            try:
                if build in (objects_file, modern_comments_file):
                    raw = ASSETS / f"{name}.pptx"
                    build(raw)
                    p = ppt.open(raw, read_only=False)
                else:
                    p = ppt.new()
                    build(p)
                p.SaveAs(str(path), 24, -1 if build is fonts else 0)
                ppt.close(p)
                anonymize(path)
                print("made", name, path.stat().st_size, flush=True)
            except Exception as e:
                print("FAILED", name, repr(e), flush=True)
                for p in list(ppt.mine):
                    ppt.close(p)


if __name__ == "__main__":
    main(sys.argv[1:])
