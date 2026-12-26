# Drawing of Office objects

**Where this stands (26 Dec 2026).** Finished for beta 4 of Doclight: data tables, units of the axes, series of hidden cells, legends
placed by hand, turned and mirrored old shapes, and types of old shapes that are with another object. Nothing is half done.
Out of this delivery, for later: radar, bubble, stock and pie of pie (empty boxes that say it), shadow of letters, outlined letters, bent
WordArt, trend lines, error bars, patterns, tiles, the language for Slidelight, and a small bitmap used as a fill, which shows as
blocks in the PDF because Chromium embeds it as it is.

One crate, `crates/drawing`, draws shapes with their text, groups, SmartArt and charts for every application.
How it is used is in [its README](../crates/drawing/README.md). Branch `feat/drawing-crate`.

## State

| Step | |
| --- | --- |
| 1. The move out of `crates/pptx` | done |
| 2. What only Word has | done, but for the WordArt of DrawingML (`a:prstTxWarp`) and outlined letters |
| 3. One function in `crates/docx` that gives the drawing of an object | done, see below |
| 4. Compared with Word | `tools/word-qa/objects.py`; unseen documents not measured yet |

## Step 3

`session.objects().draw(xml, links, prefix)` in `crates/docx/src/objects.rs` gives `Object { html, width, height, lacks }`,
or `None`, and then the grey box stays. It only reads. `objects()` reads the theme and the settings, so one is kept for
all the objects of a page. The first drawing of the process also looks at the fonts of the PC, 30 ms; each chart
takes about 1 ms.

Charts have the same layout in Word and in PowerPoint. Word's differ in the area: white with a grey border, round when
the file does not say otherwise (`Host::framed`).

Measured with `objects.py`, as Word draws it when under 1 % of its pixels are wrong: 75 of 76 charts of our own, and 60 of
72 charts and SmartArt of public decks taken to Word (corrected with them, so not unseen).

## Text of Word in shapes

Of 132 shapes, groups and canvases of our own 125 are as Word draws them, and all 25 of the set for the height of lines.
What is left are files that Word never saves (a shape that no longer has the size of its text), paragraph borders, and
Cambria, which the browser draws 2 % wider. What was found in Word and is easy to forget:

- Text that does not fit begins at the top wherever it is anchored, and is cut at the bottom margin. We do not cut it
  when a font is missing, because then the lines are ours, nor when the shape grows with its text.
- Text without a color is white over a fill whose luma is under 75 of 255. Transparency and highlighters do not count,
  and a gradient counts as the middle of its two ends.
- With `flipV` the whole room of the text turns. The margins are those of the shape also when the text is vertical.
- From compatibility mode 15 the edge of a table is in line with the text; before, the text of its cells is.
- A field comes as `<span data-field="PAGE \* roman">ii</span>`, with its instruction and the value that was last saved.
  Whoever shows the drawing puts the live one, for each page. Only those of `LIVE` in `word/text.rs` have it.

Both Word and PowerPoint mix a gradient of two colors at 0 and 100 % in linear light along a normal curve; any other
mixes as numbers. `satMod` goes over 100 %, and only the color that comes out is limited.

## Old objects (VML)

`w:pict` and `w:object`: shapes, groups, text boxes, pictures, previews of embedded objects, watermarks and WordArt. Of 203
shapes and WordArt made with Word 164 are as it draws them, and 29 of 38 written by hand. What is left: extrusion is drawn flat,
the shades of the action buttons and of the curved arrows, patterns, pictures as tiles, double lines, radial gradients,
and `polyline`, `arc` and `curve`, which are not drawn. What was found in Word:

- The ink of the whole text fills the room between the two lines of a WordArt, from the top of its tallest letter to the
  bottom of its lowest one. Over one line alone the letters keep their form, and the line goes through the middle of
  the em counted from the descent.
- In a path with `limo` the numbers past that point are moved by what the shape is longer than its proportions; what
  comes from `width` and `height` in the formulas already has the real size.
- The angles of `ae` and `al` go counterclockwise.
- The text of a turned shape does not turn, and its margins begin at the inner edge of the line.
- A `shapetype` can be with another object of the document, the first that used it.
- `rotation` with a `flip` in one axis goes the other way round, and with both it does not.

## What is drawn simpler than Office does

`Lacks.simpler` says it, one word for each kind, from `crates/drawing/src/simpler.rs`: `3d`,
`trendline`, `errorBars`, `chartLines` (up and down bars, high and low lines, drop lines, lines between piles), `pattern`,
`tile`, `effect` (glow, reflection, blur), `textEffect`, `wordArt` (bent text of DrawingML), `doubleLine` and `shape`
(three old kinds of VML). Whatever is left out has to be there. `Lacks.objects` is only for the empty boxes.

Charts in 3D are drawn flat, with the axis they have in 3D: it ends at the highest value, without the room that flat ones leave.
Files of Office 2007 do not say `roundedCorners`: they have none, and their lines are grey.

Of 40 charts with a data table or with titles and units of their own 33 are as Word draws them, and 7 of 12 with units. The others
are very small charts, where Word crops or wraps a title and here it is whole. What was found:

- A series with a reference and no saved values is of hidden cells: it is neither drawn nor in the legend.
- A legend at the bottom placed by hand takes from the plot the height it has by hand when its entries need several rows, and the
  usual one when they fit in one.

## Step 1

Slidelight draws the same: the 2134 slides of 85 decks (74 public ones and our fixtures) are byte by byte equal before
and after, and so are their 2033 pictures. Time to draw a slide: 1.12 ms before, 1.13 after.

`slide.css` lost the rules of the text of shapes, which are now `crates/drawing/assets/objects.css`; `pptx::STYLE` has
both, so the page needs no change.
