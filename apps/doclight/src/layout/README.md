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
are never taken away from a page (`notes.ts`). Endnotes are placed after all the text (`endnotes.ts`).

`spaces.ts` narrows spaces slightly, which makes the browser break lines at the same words as Word.

In documents of 400 blocks or more, blocks far from the window and the caret are `visibility:hidden`:
otherwise Chromium reads all the painted text on every frame for the input method. They come back before the
caret reaches them.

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

`printPages(view)` prints. The second argument replaces `window.print()`.

## Agreement with Word

`tests/docx-corpus` holds 46 documents with Word's own layout. Measured on 2026-12-25 with
`tools/word-qa/qa.ps1 layout`:

- 46 of 46 have Word's page count, and 44 have every break at the same character.
- 45 have every paragraph on the same page. In the 300-page one it is 92% (309 pages in both).
- `52-long-report-es` differs in one break of 19, by one line. `60-300-pages-en` has 187 of 308 exact. The
  cause is a word that fits on one more or one less line. The difference disappears again within a few pages.

Checked directly in Word: chains of "keep with next" longer than a page, rows that must not be cut and are
taller than a page, space above a paragraph with a page break before.

## Speed

Headless Chromium, 327 pages and 2,990 blocks, 2026-12-25. Computer at 1% to 24% load for typing and
10% to 36% for opening.

| | |
| --- | --- |
| First page, first opening after start | 811 ms, of which 503 are building the editor |
| First page, later openings | 420 to 474 ms |
| All pages, in the background | 2.0 to 2.3 s |
| Key at page 5, script and layout, p50 / p95 | 6.3 / 7.4 ms |
| Key in the middle | 6.0 / 7.2 ms |
| Key in a paragraph cut by a page | 7.0 / 11.8 ms |
| The same three with paint, p95 | 14.7 / 14.5 / 18.1 ms |
| Key in a table cell (300-page corpus file) | about 7 ms, 14 when a row grows |

At 80% load p95 rises to 8.8, 8.7 and 13.3 ms (18.8, 19.6 and 23.6 with paint).

Repeat with `node tests/layout/tools/run.mjs tests/layout/tools/perf.js`, `open.js` or `cells.js`.

## Tests

`npx vitest run tests/layout --maxWorkers=3`. Every file has its own browser and Vite server, so they run at
the same time. `word.test.ts` needs `docx2json` and is skipped without it. The text of PDFs is checked when
`pdftotext` is found (`PDFTOTEXT` points to another one).

`node tests/layout/tools/export-layout.mjs <folder>` writes the layout JSON that `qa.ps1 layout` reads.

## Gaps

- Drop caps and frames are laid out as normal paragraphs.
- Columns of unequal width become equal: the document contract has no widths.
- Text goes only on the wider side of a square object. Word uses both.
- Rows are not cut inside columns.
- PAGE and NUMPAGES in the body keep the value of the file. `pageAt` gives the right one.
- Endnotes always go at the end of the document, never at the end of a section.
- The last line of a justified paragraph has slightly tight spaces.
- Blocks far from the window are not in the accessibility tree in long documents.
- `fast-decorations.ts` replaces `DecorationSet.prototype.forChild` of prosemirror-view, a private method.
  A test compares it with the original. If it ever disappears, everything works, but slower.
