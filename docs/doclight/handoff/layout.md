# Handoff: pagination layer

State on 2026-12-25, 01:56. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.

## Done and committed

- **Approach**: one ProseMirror view; pages are sheets drawn behind it and page gaps are decorations. A break
  inside a paragraph is an inline decoration on the last character of the line above, with
  `::after{float:left;width:100%;height:gap}`. (A float at the start of the next line traps the up arrow.)
- Sections (size, margins, orientation, gutter, types), manual breaks, widow/orphan, keepNext, keepLines, space at
  the top of a page, tables (between rows, inside rows, cantSplit, repeated headers), headers/footers with
  PAGE/NUMPAGES, footnotes, floating objects, columns with balancing, web view, zoom, print DOM.
- Public API: `src/layout/index.ts` (`pagination(config)`, `getLayout(view)`, `printPages(view)`).
- Line breaks tuned to Word (`src/layout/spaces.ts`): narrower spaces, `-.011em`, and `-.06em` in justified
  text. Empty paragraphs that only end a section take no height, as in Word (`isSectionMark`).
- The harness (`tests/layout/harness/main.ts`) runs the real editor, `createDoclightEditorOptions`.

## Measured

- Word corpus: 44 of 45 documents (all but the 300-page one) have the same page count and every paragraph matched
  by the comparison on the same page. `60-300-pages`: 310 pages against Word's 309, 1050 of 4547 matched
  paragraphs on another page; it follows Word up to page 55.
- Paragraphs with the same number of lines as in Word: 873 of 888.
- 326 pages, 2990 blocks, machine at about 54% load: DOM 317 ms, first page 521 ms, all pages 1500 ms.
  Typing, script and layout, p50/p95: page 5 4.5/7.8 ms, middle 7.1/12 ms, paragraph cut by a page 8.7/13.9 ms.
  With paint p95: 14.3, 19.8 and 21.5 ms. One run; the first page is just over the 500 ms target.
- Difference between calculated and real positions over 326 pages: 0.34 px at most at pixel ratios 1, 1.25 and 1.5.
- Print: 29 pages on screen and 29 in the PDF, same first text per page, text extractable. Checked before the
  Word tuning, not repeated since.

## Known failures

- **Incremental layout differs from a full one with two columns** (`tools/fuzz.js`, seed 3, step 42: a paragraph
  split near the end of a column). The incremental result moves the whole paragraph to the next column, the full
  one leaves three lines. Seeds 1, 2 and 4 pass. It was there before the last commit.
- `50-contract`: the last row of the signature table fits on page 3 and Word moves it to page 4. Text runs
  1.7 pt short by then. Likely cause, not verified: `fontRatio` in `src/editor/core/styles/fonts.ts` measures at
  200 px, where Chromium rounds, and gives 1.17 for Cambria instead of 1.1724.
- `60-300-pages`: the first difference is the end of page 55, where Word moves two more lines. Cause not found.
- A paragraph with an inline image is about 2.5 pt taller than in Word.

## Half done or not started

- **No automated tests**: there is no `*.test.ts` in `tests/layout`. `tests/layout/word.ts` (pairs paragraphs with
  Word's) is ready and unused by any test.
- **`src/layout/README.md` is missing**. The task requires the decision record and the benchmark there.
- `tests/layout/tools/` is uncommitted: working scripts copied from a temporary folder. `run.mjs <file.js>` works
  as is. In `fuzz.js` replace `SEED` with a number. `w2.mjs`, `dbg.mjs`, `lines.mjs` and `first.mjs` read the
  corpus converted to JSON from a `json/` folder next to them, which was not copied: create it with
  `docx2json in.docx out.json` (`crates/docx/src/bin/docx2json.rs`).
- Never checked: IME composition, Ctrl+End while far blocks are hidden (`dl-far`), web view, `setZoom`,
  `beginStoryEdit`, blank pages of evenPage/oddPage, mixed page sizes, body pushed down by a tall header.

## Gaps to report at the end

- Not laid out: endnotes, drop caps and frames. Columns of unequal width: the contract has no widths.
- Text wraps only on the wider side of a square object. Rows are not cut inside columns.
- PAGE fields in the body text are not updated; use `pageAt`.
- The last line of justified paragraphs has slightly tight spaces, a side effect of `spaces.ts`.
- Far blocks are hidden from the accessibility tree in long documents.
- `fast-decorations.ts` patches `DecorationSet.prototype.forChild`.
- Tiptap injects `white-space: break-spaces`, which beat the editor's `pre-wrap`; overridden in `layout.css`.
- Contract changes: none.

## Next steps

1. Fix the column mismatch (`fuzz.js`, seed 3), then run more seeds.
2. Check the items never checked, fixing what fails.
3. Write the tests as separate suites that run at the same time: unit (paginate, fill, notes, geometry,
   decorations), breaks, tables, stories, notes, floats, columns, web and zoom, caret/copy/undo, pixel ratios,
   late images and fonts, print to PDF, fuzz, Word corpus, benchmark.
4. Repeat the print check and the benchmark, the latter on a quiet machine.
5. Write `src/layout/README.md`, run `npx tsc --noEmit` and the tests, commit, send the final report.
