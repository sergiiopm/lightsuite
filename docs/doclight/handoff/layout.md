# Handoff: pagination layer

State on 2026-12-25, seventh session. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.
How it works, API, figures and known gaps are in `apps/doclight/src/layout/README.md`.

## Text boxes that grow with their text, 2026-12-26 at noon

**Fault 1 of `REVIEW-BETA4.md` is fixed.** A shape with `a:spAutoFit` has `fit` in the model, and `plugins/shape-fit.ts` gives it the height of its text when its text or its width changes, in the same undo. Without an edit nothing is measured and nothing changes in the file.

- Against Word, with the file saved by the app: 114.63 pt (Word 114.6) after six lines more, 20.63 (20.65) after deleting all but one, 154.92 (154.9) in `t2.docx`. The eight lines are in the PDF.
- `drawings.mjs` checks it in the real app, and `tests/editor/browser/shape-fit.test.ts` the heights of Word one by one.
- A box of a fixed size goes back to its first line when the cursor leaves it.
- Do not grow: boxes with turned text, and old ones (they are not edited). A change of style, or in a box of a header that is not open, counts at the next edit of the box.
- The fonts of the drawings are waited for before a PDF, and named when they are missing, in most cases (see "Después" in `native.md`).
- Seen: `Ctrl+End` in a box takes the cursor out, to the end of the document.

## Where the drawings are, 2026-12-26 in the morning

**Nothing of this layer stops beta 4.** The PDF of 35-shapes-es, made ten times in a row, never crashed. The crash of the night came when the processes of the check were being ended, with the PC at 97 %, and no fault was found.

- Pictures in EMF, WMF and TIFF are drawn by Windows when the page asks for them (`src-tauri/src/media.rs` with `drawing::metafile`), so the page, the PDF and print have them. The file keeps its own. On dark paper metafiles have a white ground. One that Windows cannot read is still a gap, and is said after the PDF.
- Compared with Word: the loose shapes of file 35 and of 15 public files, and the watermark, in the PDF. On the screen they were looked at in both themes.
- The watermark of a hidden tab is hidden too (`shell.css`).
- Corpus: 48 of 51 files break every page as Word with the exporter; 43, 44 and 45 need the fonts of Office, that it does not have. `selected.mjs` passed 20 times in a row.
- Known limits: glows and patterns are simpler (the question before a PDF says so); the letters of a table inside a shape do not take the color of the shape; text goes over a turned picture instead of beside it (`position-and-rotation`); the rows of the labels of `tdf87569_vml` are a bit lower in Word; text of a shape turned 270 and flipped is some points to one side.
- Not done: old text boxes that can be edited (they are drawn, found and counted), and the narrow tab of the list of `TableOnPage3`.
- For `crates/drawing`: two arrows of `tdf105875_VmlShapeRotationWithFlip` the wrong way, and the black frame of `tdf87569_vml`.
- Public files: LibreOffice core, `chart2/qa/extras/data/docx/` (`TableOnPage3.docx`; `fdo74115_WallBitmapFill.docx`, page 1, is the pixelated one) and `sw/qa/extras/`.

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

## Drawings, and what is still a grey box

Charts, SmartArt, groups and canvases are drawn by `crates/drawing`, through `draw_objects` in `src-tauri/src/drawings.rs`.
`DRAWN` in `src/app/drawings.ts` is the only list of what is turned on. That file also keeps each drawing by its XML and links, asks for
those near the window first, four at a time, and adds the font rules to the page. `RawView` shows them in the place of the box: in the line,
floating, in cells, text boxes, headers, notes, PDF and print, which waits for those on their way. Box and drawing take the same room, so
nothing moves. They are only looked at, never written. `app/undrawn.ts` names before a PDF what is left, also a part of a drawing.

- `[data-field]` of a drawing gets the number of its page in headers and footers (`fillFields` in `stories.ts`): PAGE, NUMPAGES, SECTION and
  SECTIONPAGES. Other fields, and those of a drawing in the text, say what was last saved. When the result of another field depends on the
  page, as in `{ IF { PAGE } = 1 ... }`, the box stays.
- A character border around an object (`w:bdr`) is only drawn as tall as the letters. Word draws it around the object.

| Order | What is left | How | Size |
| --- | --- | --- | --- |
| 1 | Embedded objects | `v:imagedata` in the `w:object` points to the preview. A PNG or JPEG works at once, as in file 38. For EMF and WMF, `drawing::metafile`. It also solves the old pictures. | Small |
| 2 | WordArt and old text boxes | `watermark` in `floating.ts` already draws `v:textpath` stretched to its box. Take it out of the headers and add the outline, which is how file 35 has it. Old text boxes (`v:textbox`) become a `shape` that is only read. | Small |
| 3 | Gradients and arrowheads of single shapes | They are not grey boxes and nothing says it: in 35 the ellipse has no fill and the line has no arrow. `views/shape.ts` draws them, not the crate. | Small |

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

- A real input method. What reaches the printer is in [native.md](native.md), *Printing*.
- Tight wrapping of rotated objects.

## Next

- Floating tables. `23-table-first` and `24-table-margin` have what Word does. They have to leave the text as frames do, move whole to the next column
  and, in one column, go on in the next page beside the text.
