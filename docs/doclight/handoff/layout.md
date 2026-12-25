# Handoff: pagination layer

State on 2026-12-25, seventh session. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.
How it works, API, figures and known gaps are in `apps/doclight/src/layout/README.md`.

## State

All tests of the layer pass. All 51 corpus documents break every page where Word does, three of them in Aptos with the fonts of Office.
Findings 1, 2 and 4 of `REVIEW-BETA.md` are done, with their answers there. In the real app: `src-tauri/tests/app/fonts.mjs` and `marks.mjs`.
Findings 19 and 20 of `tools/word-qa/FINDINGS.md` are done too, with `src-tauri/tests/app/output.mjs`.
`tests/layout/tools/topdf.mjs` prints any `.docx` as Doclight does, to put beside the PDF of Word.

| Asked for | Result |
| --- | --- |
| Tabs in headers, footers and notes | Center, right, decimal and leader tabs, as in the body. |
| Drop caps and frames | Placed, with the text beside them. |
| Text at both sides of an object | Done, square and tight. |
| Floating objects in columns | Done, and in one column by the same way: 39 of 41 documents have every line and object where Word has them. The other two have floating tables. |
| Columns of different width | Done. `22-columns-en` has the same lines as Word. |
| Numbers and places of notes | As in Word: restart by section or page, own marks, formats, endnotes after each section. |
| One paragraph of 1.6 million letters | Pages found in slices. Longest stop 0.6 s, before 2.7. Finding 19 of `REVIEW.md`. |
| Building the editor, 503 ms | 347 ms. The rest is not layout, see below. |
| Picture over the table of contents, page 1 of `60-300-pages-en` | Word prints the same: the picture is inside that entry. The later breaks differed because of kerning, table borders and the space over footnotes. Fixed. |

## Drawing what is still a grey box

The place is ready and nothing is drawn in it yet. `resolveDrawing`, an option of the editor, gets the XML, the label and the links of an
object and gives `{ html, width, height, css, lacks }`, at once or later. `RawView` shows that in the place of the box: in the line, floating, in
cells, text boxes, headers, notes, PDF and print, which waits for those on their way. Box and drawing take the same room, so nothing moves.
What is missing to turn it on:

- the function of `crates/docx` that gives the HTML, and its command in `src-tauri`,
- a cache for each document by XML and links, and `resolveDrawing` in `src/app/session.ts` and `src/app/story.ts`,
- `drawingOf`, the third parameter of `undrawnIn`, in both calls of `src/app/output.ts`,
- the rules and the fonts of `crates/drawing`. `css` goes in the shadow tree of each object, but `@font-face` only works in the page.

Rows 1 to 6 will use the drawing code of Slidelight (SVG from Rust: charts, preset shapes, gradients, arrowheads, old metafiles), once it is a crate
shared by the apps, and not the code of Sheetlight that the table names. An object keeps its size and its place, so nothing changes in `around.ts`. Today `app/undrawn.ts` names these objects before a PDF or a print, and each one that gets drawn has to leave that list.
Every one keeps its XML and is only looked at, never written, so none can damage a file. The order goes by how often they
are seen in business documents. That is a judgment, not a count of real files.

| Order | What | How | Size |
| --- | --- | --- | --- |
| 1 | Charts | `crates/docx` reads `word/charts/chartN.xml` into a read-only `chart` attribute with its values, taken from `c:numCache` and `c:strCache`, so the embedded workbook is not opened. `apps/sheetlight/src/charts` already has `render.ts`, `scale.ts` and `theme.ts`, which do not need the grid. Move those three to `packages/charts` with `ChartData` as their only input. `src-tauri/src/charts/parse.rs` and `dom.rs` of Sheetlight are the start of the reader, but they keep the references and not the cached values. | Large |
| 2 | Groups and canvases | `drawing.rs` already reads one `wps:wsp`. Read the children of `wpg:wgp` with the same function, with the offset and scale of `a:chOff` and `a:chExt`, nested groups included, and draw them with `views/shape.ts` in one box. | Medium |
| 3 | SmartArt | No layout of our own. Office leaves the result in `word/diagrams/drawingN.xml` (`dsp:drawing`), which is a list of shapes with text and places. The reader of groups does for it. If the part is missing, the box stays. | Small after 2 |
| 4 | Embedded objects | `v:imagedata` in the `w:object` points to the preview. Show it with the view of pictures. A PNG or JPEG works at once, as in file 38, but the usual preview is EMF or WMF, which no browser reads. Those need a converter: on Windows, GDI+ in `src-tauri` gives a PNG. It also solves the old pictures. | Small, and medium for EMF |
| 5 | WordArt and old text boxes | `watermark` in `floating.ts` already draws `v:textpath` stretched to its box. Take it out of the headers and add the outline, which is how file 35 has it. Old text boxes (`v:textbox`) become a `shape` that is only read. | Small |
| 6 | Gradients and arrowheads | They are not grey boxes and nothing says it: in 35 the ellipse has no fill and the line has no arrow. `a:gradFill` to an SVG gradient, `a:headEnd` and `a:tailEnd` to SVG markers. | Small |

- Charts have to be vector in the PDF. `render.ts` draws on a canvas, and a canvas is printed as a picture. It only uses the methods
  of `ChartContext2D`, so a small context that writes SVG gives the same drawing without touching it.
- Sheetlight draws columns, bars, lines, areas, pies, rings and scatter. For any other kind the reader returns nothing, and the box and the question stay.
- The colors come from the theme of the document, not from the palette of Sheetlight, and the size from `wp:extent`.
- Test each kind against the PDF of Word with `tests/layout/tools/topdf.mjs`. Files 35, 36, 37, 38 and 51 have all of them.

## For the model, the engine and mail merge

Measured in Word 365 with files made for it:

- Word ignores `format`, `start` and `restart` of `settings.footnotes` and `settings.endnotes`. Only
  `settings.endnotes.position` works. The comments of `Section.footnotes` and `Settings.footnotes` in
  `document.ts` say that a section without its own takes them. It does not.
- `beneathText` is ignored in the settings and works in the section. The model keeps it only in `Section.raw`, and
  the layout reads it there. A `position` in `Section.footnotes` would be cleaner.

## Splitting `engine.ts`

Not done, on purpose. It has about 1,870 lines, and its parts share one state: `boxes`, `pages`, `tops` and the decoration set.
Move one part at a time, in this order, each in a commit that changes no behavior, with the whole layout suite after it.

1. `state.ts`: a `LayoutState` with boxes, pages, tops, sections and geometries, and the searches that only read it
   (`boxAt`, `pagesOf`, `sectionOf`, `lastPageBefore`, `pageAtY`). Everything else receives it.
2. `stage.ts`: the stage, zoom, scroller, visible range, current page and the blocks hidden far from the window.
   It never changes boxes or pages, so it is the safest.
3. `story-editing.ts`: opening headers, footers and notes, and their editors over the page.
4. `note-marks.ts`: `countNotes`, `markNotes`, `renumber`, `noteInfo`.
5. `break-spacers.ts`: `findCuts`, `applyBreaks`, `bands`, `fitColumn`. State in, wanted decorations out.
6. `object-placement.ts`: `objectsOf`, `placeObjects`, `placeInCells`, `placeFrame`, `frameArea`.
7. `sync.ts`: matching boxes with the document and the fast paths of typing. Last, because speed depends on it.
   Run `perf.js` before and after.

`engine.ts` keeps the order of the passes (`run`, `layoutFrom`, `finishPages`), the only `dispatch` and the public API: some
500 lines. No part may dispatch or call another part. They return what they want, and the engine decides.
One place needs care: `renumber` calls `layoutFrom` again.

## For the editor and the shell

- Tiptap draws the document once before it adds the plugins and again after. Passing the plugins when the editor is
  created, or mounting it on a detached element, would save most of the 347 ms.
- The links of the table of contents are blue and underlined here, black in Word.
- `PageDialog` could offer columns of different width. The engine reads and writes them.

## Added to the model

- `Settings.bordersSkipHeader` and `bordersSkipFooter`, read only. `PreservedFeature.kind` has `pageBorder`, for borders made of pictures.
- `textColor` and `textAnchor` of `shape`, read only: what its text takes from the style and from the box.

## Not checked

- A real input method, a real printer or the print dialog.
- Tight wrapping of rotated objects.

## Next

- Floating tables. `23-table-first` and `24-table-margin` have what Word does. They have to leave the text as frames do, move whole to the next column
  and, in one column, go on in the next page beside the text.
