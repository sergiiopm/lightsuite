# Handoff: pagination layer

State on 2026-12-25, seventh session. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.
How it works, API, figures and known gaps are in `apps/doclight/src/layout/README.md`.

## Where the drawings stopped, 2026-12-26 at 00:46

**Do not build beta 4 yet.** The page crashed (`Target crashed`) once while 35-shapes-es was made a PDF, in the debug build of b773e67 with the PC at 97 %. It is not known whether the load or a fault did it. Repeat it alone first, ten times.

- Done and committed: old text boxes, WordArt, watermarks, previews of embedded files, loose shapes as `crates/drawing` paints them, objects in a cell placed by the cell (measured in Word), a watermark painted once, the question before a PDF about what is drawn simpler (4e1a32a).
- Tested only in part: the layout and app tests of what changed pass. The whole vitest, the corpus of 51, `cargo test` and the tests of the real app have NOT run since 7f70c32. The new test of the watermark in `src-tauri/tests/app/drawings.mjs` has never run.
- Not compared with Word: the loose shapes (35 and 15 public files), the watermark after its correction, print, dark theme.
- Not begun: old text boxes that can be edited (they are drawn, found and counted), the narrow tab of the list of `TableOnPage3`, `selected` 20 times.
- For `crates/drawing`: `tdf105875_VmlShapeRotationWithFlip` has two arrows the wrong way (turn of 70 with a flip in one axis); in `tdf87569_vml` pictures get a black frame, as their `v:shapetype` is in an earlier object.
- Public files: LibreOffice core, `chart2/qa/extras/data/docx/` (`TableOnPage3.docx`; `fdo74115_WallBitmapFill.docx`, page 1, is the pixelated one) and `sw/qa/extras/`.
- To clean: the worktree `doclight-drawing-check`, whose `apps/doclight/node_modules` is a junction to take away first with `cmd /c rmdir`, and `apps/doclight/node_modules/.layout-work`.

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

- A real input method, a real printer or the print dialog.
- Tight wrapping of rotated objects.

## Next

- Floating tables. `23-table-first` and `24-table-margin` have what Word does. They have to leave the text as frames do, move whole to the next column
  and, in one column, go on in the next page beside the text.
