# Editor core handoff (2026-12-25, 01:58)

Scope: `apps/doclight/src/editor/core/**` and `apps/doclight/tests/editor/**`. Nothing else in the app was touched, and no dependency was added.

## Done and committed

- Schema, style engine, numbering, commands, queries, tracked changes, find and replace, clipboard, Markdown and text conversion, node views. Public API in `src/editor/core/index.ts`.
- Unit suites: 133 of 133 pass, with a clean `tests/editor` typecheck. They include random edits for numbering and tracked changes.
- All 46 corpus documents, read with `docx2json`, open without errors, and no attribute or mark is dropped by the schema.
- Decorations are kept per top-level block (`plugins/block-decorations.ts`), because ProseMirror's own sets are quadratic in long documents. Plain typing and single-character deletion dispatch directly instead of through the browser's editing command (`directTextPlugin`, `deleteCharacter`).
- Preserved XML with a visible effect is drawn by `schema/raw.ts`: symbols, chart and object placeholders, raised text, character borders, vertical cells, drop caps.

## Half done

- `tests/editor/browser/behavior.test.ts` is **not committed**. It runs in headless Chromium. It typechecks. The first run passed 17 of 20 and the second 16 of 20, both including IME composition with and without tracking.
- `src/editor/core/README.md` is not written.

## Known failures

1. **Undo after dragging a column border.** The width stays at 240 px instead of going back to 200. Either undo only reverts the grid that `columnWidthPlugin` (`plugins/typing.ts`) appends, or the key press never reaches the editor after the drag. Not diagnosed.
2. **Editing text in a shape.** The test times out at 5 s, twice in a row, the second time with valid arguments. Not diagnosed: it may be the click on `.dl-textbox` or the nested editor itself.
3. **Copy and paste.** The pasted list item shows no label: one `data-num` where two are expected. The test copies the only list item, so check first whether the test's selection and paste position are right, then `clipboard/plugin.ts`. Not diagnosed.
4. **Undo after typing is unstable.** `writes, splits, joins and undoes` passed in one run and failed in the next, with the same code. The test presses undo four times, and history groups edits by time (500 ms), so the test may depend on speed. Not diagnosed.
5. **Latency target not confirmed.** The goal is p95 under 16 ms. See below.

## Latency, 300 pages, 3,401 blocks

Main-thread processor time per key including paint, measured with `node tests/editor/browser/latency.ts plain 300` while other work kept the computer at 87% load:

| Action | p50 | p95 |
| --- | --- | --- |
| Typing, middle | 19.7 ms | 28.0 ms |
| Typing in a list | 15.9 ms | 22.6 ms |
| Typing in a table cell | 22.0 ms | 33.8 ms |
| Enter in a list | 38.2 ms | 57.8 ms |
| Typing, tracked | 21.5 ms | 28.2 ms |
| Typing with search open | 29.0 ms | 42.6 ms |

Opening took about 0.4 s before the load rose and 0.6 s under it. In a trace of plain typing, our scripts take about 2 ms per key. The rest is Chromium: layout, paint, and `UpdateTextInputState`, which appears to re-read the text of the whole editable element on each selection change (3 to 8 ms).

- `content-visibility:auto` on every block was tried and removed: its per-block observers cost what it saved.
- `content-visibility:hidden` on far blocks, applied by the layout engine instead of `visibility:hidden`, might cut layout and text reading. Not tried.
- With pagination on, one run gave 1.4 s p50 and 40 s p95 when typing in a table cell. It was under heavy load, while the layout files had uncommitted edits. Not repeated or diagnosed.

## Known gaps

- Not tracked: `markRun` changes, column and merge operations, edits across a shape border.
- Rejecting an imported format change needs `formatChange.before`.
- Not drawn: horizontal text scaling, `framePr` frames other than drop caps, diagonal cell borders. In `13-tables-merged-es` the cell attributes carry no diagonal, so check the reader too.
- Placement of anchored objects is approximate and left to layout. Remote images are not fetched on paste. There is no command to delete a style.
- Tiptap emits no `update` for transactions that only change parts. Use `transaction` or `onPartsChange`.

## Contract changes, all additive

`NumberingLevel.restartAfter` and `legal`; types `ChangeInfo`, `ParagraphChange`, `RowChange`; `sdtBlock.instr`; `formatChange.before`; paragraph `numbering` null means inherited and `{numId:"0"}` removes it.

## Next steps

1. Run `npx vitest run tests/editor/browser` in `apps/doclight`, fix failures 1 to 4 and commit the test file.
2. Repeat `latency.ts` in `plain` and `pages` modes with the computer idle, also with the JSON of `60-300-pages-en.docx`. If p95 stays over 16 ms, try the far-block idea with the layout owner.
3. Write the README, run `npx tsc --noEmit` for the whole app (not run yet), and send the final report.
