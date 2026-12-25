# Handoff: pagination layer

State on 2026-12-25, sixth session. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.
How it works, API, figures and known gaps are in `apps/doclight/src/layout/README.md`.

## State

All tests of the layer pass. All 51 corpus documents break every page where Word does, three of them in Aptos with the fonts of Office.
Findings 1, 2 and 4 of `REVIEW-BETA.md` are done, with their answers there. In the real app: `src-tauri/tests/app/fonts.mjs` and `marks.mjs`.
`tests/layout/tools/topdf.mjs` prints any `.docx` as Doclight does, to put beside the PDF of Word.

| Asked for | Result |
| --- | --- |
| Tabs in headers, footers and notes | Center, right, decimal and leader tabs, as in the body. |
| Drop caps and frames | Placed, with the text beside them. |
| Text at both sides of an object | Done, square and tight. |
| Columns of different width | Done. `22-columns-en` has the same lines as Word. |
| Numbers and places of notes | As in Word: restart by section or page, own marks, formats, endnotes after each section. |
| One paragraph of 1.6 million letters | Pages found in slices. Longest stop 0.6 s, before 2.7. Finding 19 of `REVIEW.md`. |
| Building the editor, 503 ms | 347 ms. The rest is not layout, see below. |
| Picture over the table of contents, page 1 of `60-300-pages-en` | Word prints the same: the picture is inside that entry. The later breaks differed because of kerning, table borders and the space over footnotes. Fixed. |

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
5. `break-spacers.ts`: `findCuts`, `applyBreaks`, `bands`, `fitColumn`, `overhang`. State in, wanted decorations out.
6. `object-placement.ts`: `placeOnce`, `wrapBoth`, `placeFrame`, `floatTop`, `closeLines`.
7. `sync.ts`: matching boxes with the document and the fast paths of typing. Last, because speed depends on it.
   Run `perf.js` before and after.

`engine.ts` keeps the order of the passes (`run`, `layoutFrom`, `finishPages`), the only `dispatch` and the public API: some
500 lines. No part may dispatch or call another part. They return what they want, and the engine decides.
Two places need care: `layoutPagesOnly` replaces `placeObjects` for a moment, better as a parameter, and
`renumber` and `placeObjects` call `layoutFrom` again.

## For the editor and the shell

- Tiptap draws the document once before it adds the plugins and again after. Passing the plugins when the editor is
  created, or mounting it on a detached element, would save most of the 347 ms.
- The links of the table of contents are blue and underlined here, black in Word.
- `PageDialog` could offer columns of different width. The engine reads and writes them.

## Added to the model

- `Settings.bordersSkipHeader` and `bordersSkipFooter`, read only. `PreservedFeature.kind` has `pageBorder`, for borders made of pictures.

## Not checked

- A real input method, a real printer or the print dialog.
- Tight wrapping of rotated objects.
