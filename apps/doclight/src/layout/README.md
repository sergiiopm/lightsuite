# Page layout

Pages for the Doclight editor: a ProseMirror plugin that decides where pages break, and the page
furniture around the text (sheets, headers, footers, notes, repeated table headers).

## Decision

The document stays in **one editor view**. Pages are sheets drawn behind it, and the space between two
pages is a decoration.

| Option | Why not |
| --- | --- |
| One editor per page | The caret, selection, undo and input methods stop at every page. |
| Page nodes in the document | Layout ends up in the file, in undo and in copied text. |
| CSS fragmentation or paged.js | Browsers do not fragment editable content on screen, and lay out everything on each key. |
| Text drawn on a canvas | The browser's text input, spelling and accessibility would have to be written again. |

The browser therefore breaks the lines and this code breaks the pages. Printing copies the screen into one
fixed box per page, so the PDF cannot have other breaks, and its text is vector text.

## How it works

1. `measure.ts` reads boxes from the DOM: paragraphs with their lines, tables with rows and cells. Always at
   100% zoom, and with "ideal" heights from the styles next to the real ones, so that breaks do not depend on
   the zoom or on the pixel ratio.
2. `paginate.ts` and `fill.ts` turn boxes into pages. They are pure. A page depends only on its `PageStart`,
   so layout stops as soon as a start repeats the previous one.
3. `decorations.ts` turns breaks into spacers. The spacer inside a paragraph is a float after the last
   character of the line above. At the start of the next line it would trap the up arrow.
4. `chrome.ts` and `stories.ts` draw the visible pages only.
5. `engine.ts` joins it all. Typing in a paragraph or cell that keeps its height ends before step 2.

Footnotes do not oscillate because a line is placed only together with the start of its notes, and notes
are never taken away from a page (`notes.ts`). A cut leaves two lines of the note on each side. Endnotes are
placed after all the text, or after each section as part of its pages (`endnotes.ts`).

`note-numbers.ts` numbers the notes. Numbers that start again in each page wait for the pages, and the text is
measured again where a mark changes. The marks are attributes of decorations and never enter the document.
Measured in Word 365:

- Only the numbering of the section counts. Word ignores format, start and restart in the settings.
- Without a restart, a note takes the start of its section plus every numbered note before it, also those of
  sections that count apart. With start 10 after nine notes, the next one is 19.
- A restart in each page begins at 1 whatever the start says, and sections in the same page go on counting.
- Notes with a mark of their own take no number.
- Endnotes at the end of the section are read from the settings, footnotes right under the text only from the
  section (`beneathText`, in `Section.raw`). `w:noEndnote` leaves the notes to the next section.

`spaces.ts` makes the browser break lines at the same words as Word. Word kerns, joins letters, and in
justified text narrows spaces by up to a quarter to fit one more word. It also gives table cells what the
browser adds to their borders to reach whole pixels.

CSS cannot put text on both sides of an object, nor let a paragraph go on in a column of another width, and a
float also pushes the text of other columns and pages, because the browser has them all one under the other. So
no float is used in the body. A page keeps a list of what its objects take (`around.ts`), every column goes around it,
`flow.ts` works out the lines from the widths of the words, and empty boxes lead the browser to the same ones.
Headers, footers and notes have no columns and still use floats (`story-objects.ts`). Measured in Word 365:

- An object takes room in every column it is over, whichever column its text is in.
- It goes in the column of the line that holds it. "Paragraph" is the top of the part of the paragraph in that column, with its own space above.
- Objects are placed one by one, in the order of the text, where the text is without them, and stay there when it moves.
- One with text around it that does not fit under its paragraph takes its line to the next column or page. One with text
  above and below, at an edge of its column, goes alone to the next column.
- Whether an object fits is measured from the top of its paragraph, also when its line goes under it.
- A line where no word fits goes under the object. A strip narrower than a quarter of an inch stays empty.
- Tight wrapping follows the outline of the object.

`page-marks.ts` reads page borders and line numbers from `Section.raw`, and `chrome.ts` draws them. Measured in Word 365:

- Tables, notes, frames and the mark that only ends a section have no numbers and are not counted. Empty paragraphs are.
- `w:start` is one less than the first number. The numbers of a section without numbers in between are forgotten, and in the middle of a page only
  `newSection` starts again.
- Without a distance, a number ends 18 pt before the text, or 9 pt in columns.
- A border measured from the page has its outer edge at that distance. One measured from the text has its inner edge there, and goes around the header
  and footer if the page has them and the settings do not say otherwise.
- A border measured from the page without the one at its end reaches the edge of the paper.

Fonts that Office keeps, or that are missing, are declared in `src/editor/core/styles/font-faces.ts`. When one arrives, the pages are laid out again.

Frames and drop caps (`frames.ts`) stay in the flow without height and are drawn in their place. Headers,
footers and notes are laid out with their tabs (`story-tabs.ts`), objects and frames (`story-objects.ts`).
Over footnotes, the space after a paragraph has to fit too.

In documents of 400 blocks or more, blocks far from the window and the caret are `visibility:hidden`:
otherwise Chromium reads all the painted text on every frame for the input method. They come back before the
caret reaches them.

In a paragraph of hundreds of pages, looking for the place where each page starts is the slow part (`lineStart` in
`measure.ts`). The search begins where the line should be, and after an edit, where it was. It goes in slices
(`findCuts`) that only read. The spacers go in all together at the end, because each change makes the browser lay
out the whole paragraph again.

## Use

```ts
import { getLayout, pagination, printPages } from "@/layout";

const plugin = pagination({ scroller, onChange, onEditStory, onNoteClick });
const layout = getLayout(view);
```

Options of `pagination`: `mode` (`pages` or `web`), `zoom`, `pageGap`, `webWidth`, `scroller`, `renderStory`, and

| Callback | When |
| --- | --- |
| `onChange(info)` | Page count, current page, zoom, mode or `complete` changed. |
| `onEditStory(request)` | Double click on a header or footer. Tells the story, its variant and if it is inherited. |
| `onNoteClick({ kind, id, page, event })` | Click on the text of a footnote or endnote. |

`getLayout(view)`:

| Member | |
| --- | --- |
| `info`, `pageInfo(page)`, `pageAt(pos)` | What is on which page. |
| `setZoom(zoom)`, `setMode(mode)`, `scrollToPage(page)` | |
| `beginStoryEdit(page, kind)`, `endStoryEdit()` | Element over the header or footer where the caller mounts an editor. |
| `beginNoteEdit(kind, id)`, `endNoteEdit()` | The same over a note. It grows with its content and follows the note when changes are saved. Null when the note is not in the text. |
| `whenComplete()`, `flush()` | Wait for all pages, or finish them now. |
| `invalidate()`, `invalidateAt(pos)` | Measure again after something the editor cannot see. |

`printPages(view)` prints. The second argument replaces `window.print()`. It brings the pictures that the screen has not needed yet and
resolves with how many are missing: a broken one, or those of which there is no news in 15 seconds. It never waits for ever.
With `resolution`, as in the PDF, the pictures of the copy that have many more pixels than they need are made smaller first, a few at a time.

## Agreement with Word

`tests/docx-corpus` holds 51 documents with Word's own layout. Measured on 2026-12-25 with
`tools/word-qa/qa.ps1 layout`:

- All 51 have Word's page count and every page break at the same character, the 300-page one included.
  `word.test.ts` fails if one break differs. The three in Aptos need the fonts of Office, and it says so when they are not there.
- The lines of `22-columns-en`, with columns of different width, end at the same words as in Word.
- Ten documents made to test notes (all numberings, both places of endnotes, 41 pages) match Word in every mark
  and in the place of every line, except endnotes in columns, below.

Checked directly in Word: chains of "keep with next" longer than a page, rows that must not be cut and are
taller than a page, space above a paragraph with a page break before.

`tests/layout/columns` holds 41 documents with floating objects, 32 of them in columns. 39 have every line and every
object where Word has them, within 1.5 pt. The other two have floating tables. In all, 2,928 of 3,012 lines and 51 of 52
objects, and 1,304 and 32 with floats. `node tests/layout/tools/columns.mjs -v` says what differs, and
`columns/make.py` measures them again in Word.

## Speed

Headless Chromium, 327 pages and 2,990 blocks, 2026-12-25. Opening with the computer at about 10% load, the
rest at 77%.

| | |
| --- | --- |
| First page, first opening after start | 525 ms, of which 347 are building the editor |
| First page, later openings | 338 to 359 ms |
| All pages, in the background | 2.1 s |
| Key at page 5, script and layout, p50 / p95 | 3.9 / 6.4 ms |
| Key in the middle | 4.4 / 7.0 ms |
| Key in a paragraph cut by a page | 5.8 / 10.2 ms |
| The same three with paint, p95 | 12.3 / 13.6 / 17.4 ms |
| Key in a table cell (300-page document) | 5 ms, p95 11 |

What is left of building the editor is Tiptap, which draws the document twice, and the style sheet plugin,
which measures fonts.

Repeat with `node tests/layout/tools/run.mjs tests/layout/tools/perf.js`, `open.js` or `cells.js`. `cpu.mjs` gives the
processor time, to compare two versions by turns on a busy computer.

## Tests

`npx vitest run tests/layout --maxWorkers=3`. Every file has its own browser and Vite server, so they run at
the same time. `word.test.ts` needs `docx2json` and is skipped without it. The text of PDFs is checked when
`pdftotext` is found (`PDFTOTEXT` points to another one).

`node tests/layout/tools/export-layout.mjs <folder>` writes the layout JSON that `qa.ps1 layout` reads.

## Gaps

- To fit one more word in a justified line, Word narrows its spaces only if that is less than about half of what the shorter line would stretch.
  The second half of the rule is missing: in `44-aptos-display-es` 375 of 392 lines end where Word's do. All its page breaks agree.
- Word puts the extra of a "multiple" line spacing under the line, and CSS half above and half below, so the text looks a few points lower.
- `w:suppressLineNumbers` works in a paragraph, not in a style.
- Page borders made of pictures are not drawn. Waves and lines of three or more are drawn as single or double.
- Tables with text around them (`w:tblpPr`) are drawn in the text, whole and without anything beside them.
- A paragraph whose lines cannot be worked out, such as one with an equation on its own line, goes under an object and not beside it.
- In columns of different width, tables keep their width.
- Rows are not cut inside columns.
- The browser lays out a paragraph in one piece: with 1.6 million letters, 0.2 to 0.4 s for each key.
- PAGE and NUMPAGES in the body keep the value of the file. `pageAt` gives the right one.
- Endnotes at the end of a section with columns take the whole width. Word puts those of each column under it.
- The last line of a justified paragraph has slightly tight spaces.
- Blocks far from the window are not in the accessibility tree in long documents.
- `fast-decorations.ts` replaces `DecorationSet.prototype.forChild` of prosemirror-view, a private method.
  A test compares it with the original. If it ever disappears, everything works, but slower.
