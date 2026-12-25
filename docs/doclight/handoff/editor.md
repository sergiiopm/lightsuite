# Editor core handoff (2026-12-25, second session)

Scope: `apps/doclight/src/editor/core/**` and `apps/doclight/tests/editor/**`. No dependency was added. Usage is in `src/editor/core/README.md`.

## State

Everything is committed. 162 of 162 tests pass (units and headless Chromium), and `npx tsc --noEmit` is clean for the whole app.

## The three failures

| Failure | Where | Cause |
| --- | --- | --- |
| Text in shapes | Product and test | A click opened the text and the browser gave the focus back to the document, so typing replaced the shape. Ctrl+Z inside a shape did nothing either. The test also undid more steps than there were, which removed the shape. |
| Pasted lists | Product | The first pasted paragraph lost its style and list. Pasting inside a paragraph that ends a section could also move the section break. |
| Undo after a column drag | Product | Dragging a border did not focus the editor, so Ctrl+Z never reached it. |

## New for the others

- Shell: `partsForSaving(state)` for the parts to write; option `onEditLink` for Ctrl+Shift+K (small caps no longer uses it).
- Shell: document colors now follow `color-scheme` with `light-dark()`. A white page in the dark theme needs `color-scheme: light` on the editor.
- Features: `wrapBookmark(tr, name, from, to)`; `insertCaption(label, text, position)` works inside tables, goes outside them and renumbers later captions.
- Features: `ommlToMathml` draws `m:scr`, bold and bold italic.
- `setLink` already applied the Hyperlink style. There is now a test for it.

## Latency

Main-thread processor time per key, paint included, headless Chromium, corpus file `60-300-pages-en` (3,036 blocks). The computer was at 16% load before the run and 33% after it.

| Action | Plain p50 / p95 | With pages p50 / p95 |
| --- | --- | --- |
| Typing, start | 9.3 / 16.6 ms | 6.3 / 12.9 ms |
| Typing, middle | 7.7 / 12.2 ms | 7.0 / 12.2 ms |
| Typing, end | 7.3 / 9.7 ms | 6.3 / 10.2 ms |
| Typing, tracked | 7.8 / 10.0 ms | 7.1 / 99.6 ms |
| Typing with search open | 9.8 / 12.1 ms | 8.2 / 128.1 ms |
| Enter and Backspace | 12.4 / 20.0 ms | 16.6 / 21.4 ms |

An earlier run of the same file, at 15% load and before the color change, gave 11.4 ms p95 for typing at the start. So plain typing is around the 16 ms target, not safely under it everywhere.

In the synthetic document, where one list numbers about 900 items, Enter in the list takes 28 / 51 ms: every later label changes.

## For the layout owner

1. **Slow keys after switching tracked changes.** `partsChanged` in `engine.ts` calls `invalidate()` whenever `parts.settings` is another object. Turning tracking on or off changes only `settings.trackChanges`, and the next three keys cost 187, 155 and 122 ms. Compare the settings that affect layout instead. This is probably also the 128 ms in the search row, because the benchmark turns tracking off just before.
2. **First key after opening, about 300 ms once.** The time is inside the browser's `Selection.collapse`, and only with pages on. With the `visibility:hidden` rule for far blocks overridden it was 36 ms. Later jumps cost nothing. `content-visibility:hidden` was worse, 470 ms, and did not speed up later keys.
3. **Table cell, 1.4 s p50.** Not reproduced: 7.9 / 51.1 ms in the same test today. That run was on uncommitted layout code at 87% load, so its cause is not known.
4. **Font line height.** `fontRatio` now measures at 2048 px, for the rounding suspected in `50-contract`. The effect on pagination has not been checked.

## Known gaps

- Not tracked: paragraph mark formatting, column and merge operations, edits across a shape border.
- Rejecting an imported format change needs `formatChange.before`.
- Not drawn: horizontal text scaling, frames other than drop caps, diagonal cell borders.
- Tabs inside shapes keep a default width. There is no command to delete a style.
- With tracking on, the renumbering done by `insertCaption` is tracked too.

## Not checked

- WebView2 inside the app, and a real IME. Composition is tested through the browser's debugging protocol.
- The dark page by eye. The test measures contrast above 4.5 for eight combinations.
- How the captions and equations look once opened in Word.

## Contract changes, all additive

`NumberingLevel.restartAfter` and `legal`; types `ChangeInfo`, `ParagraphChange`, `RowChange`; `sdtBlock.instr`; `formatChange.before`; paragraph `numbering` null means inherited and `{numId:"0"}` removes it. None were added in this session.
