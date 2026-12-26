# Editor core handoff (2026-12-25, eighth session)

Scope: `apps/doclight/src/editor/core/**`, `apps/doclight/src/features/equation/**` and their tests. No dependency was added. Usage is in `src/editor/core/README.md`.

## State

Everything is committed. All 803 tests under `tests/editor` and `tests/layout` and the 280 under `tests/app` and `tests/features` pass, and the types are clean.

## Corrections for beta 4 (faults A to F of "Review of beta.3" in REVIEW-BETA.md, with their answers there)

- **Tables with changes tracked.** `MOVES_ONLY` marks merging, splitting, and adding or taking out columns as not tracked, as in Word. Rows are tracked. The locks of controls still apply.
- **Comments in the clipboard.** `commentsOf` takes those whose whole text is copied. `adoptPayload` gives them a new id, and keeps the old one only when they were cut and come back. A note, a header or a shape
  leaves them out and calls `onCommentsNotPasted`. The text of pasted notes now goes through `adopt` too, so its styles and lists are those of the new document.
- **Clicks.** What is over the text is in `.dl-layer.dl-over`, not in `.dl-pages`. A test of clicks has to check that what is typed arrives: one that accepted "nothing changed" hid this fault.
- **Something selected that is not text.** As in Word with a picture: typing goes before an object in the line and after a floating one, Enter before both, and
  Backspace and Delete take it out. A block gets a paragraph before it. `tests/editor/word/press_in_word.py` presses the keys in a hidden Word. On purpose, not all is as there:
  Word ignores the letters with a chart selected, and a letter replaces an embedded file in the line. Here nothing typed is lost and no object goes by typing.
  In Word the arrows move a floating object, and here they leave it. Pasting takes the place of the object. That was not measured, because it needs the clipboard.

## Clicks on what is not text (finding 25 of `tools/word-qa/FINDINGS.md`)

- **Cause.** The views of tabs, pictures and equations ignored every mutation, and for ProseMirror that includes the caret of the browser. After
  a click there it kept the old cursor, which in a file just opened is the start.
- **Relatives.** Column borders and the grey area also kept the old cursor. The margin beside a row, the blank end of a page, the line over the
  notes and the page border went to another row or page. `plugins/clicks.ts` settles all of them on the nearest line of the same page.
- **A click on a column border** without moving it no longer edits the table.
- **Tests.** `tests/layout/clicks.test.ts`, 50 places by 5 actions with real mouse and keys, and `src-tauri/tests/app/clicks.mjs` in the real app.

## Typing as in Word (findings 4, 5, 7 and 22 of REVIEW.md)

- **After a mark or an object.** What is typed after a note, comment, reference, link or equation takes the format of the text beside it.
  A new image, shape or equation leaves the cursor after it. With one selected by a click, see above.
  A feature that needs the new object selected has to select it.
- **Double click.** WebView2 also selects the space after the word. It is left out, so typing over a word keeps it.
- **Breaks.** A page break splits the paragraph and stays alone in a plain one. A column break starts the second half. Section breaks already
  split. Breaks read from a file stay where they were, and the 46 QA files are identical after opening and saving.
  With tracking on, a break goes after the selected text instead of replacing it, so that it can be rejected.
- **Compared with Word.** `tests/editor/word/play_in_word.py` types 42 scenarios in Word, one of them a whole document, and keeps the
  result in `scenarios.json`. `browser/typing.test.ts` types the same with the keyboard and compares the structure.

## Losses with tracked changes, fixed

- **A deletion that cuts a field, 26.** It was applied without tracking, and with or without it the field swallowed the text beside it. Each
  field now keeps what was not selected (`clearAcrossFields` in `commands/controls.ts`). Use `clearSelection(tr)`, never `tr.deleteSelection()`.
- **Bookmarks in a joined paragraph, 25 and 27.** `plugins/pairs.ts` puts back the end a deletion took when the other one is still there, also
  for fields across paragraphs. A bookmark that is deleted whole goes away, as in Word.
- **A field deleted or inserted whole** carries the mark itself, as the engine already wrote it. Before, Word brought back its text when accepting.
- **A word typed over another** is one deletion and one insertion. "950" over "900" kept the 9.
- **Writing a note** made the text after its mark take the style of the mark, because changing the parts dropped the stored marks.
- The random tests also run on a document with fields, bookmarks, notes and comments, and check that no pair is broken and no field is empty.
- `track-join` passes in 25, 26 and 27. What is left in 28 and 50 is not a loss. Word drops an empty bookmark, and rejecting
  inserted text takes its comment with it.

## Option for the features agent: automatic corrections

Pass `autoCorrect` in the options of `createDoclightEditorOptions`. A function is read on each use, so a setting applies at once:

```ts
import { AUTO_CORRECT, type AutoCorrect } from "@/editor/core";
autoCorrect: () => settings.autoCorrect, // Partial<AutoCorrect>, or false to switch everything off
```

| Key | Default | Does |
| --- | --- | --- |
| `quotes` | on | Straight quotes become those of the language of the text |
| `dashes` | on | `a--b` and `a - b` get a long and a short dash |
| `ellipsis` | on | `...` becomes one character |
| `symbols` | on | `(c)`, `(r)`, `(tm)` |
| `capitals` | off | Capital at the start of a sentence |

Without the option the defaults in `AUTO_CORRECT` apply. Each correction is one Ctrl+Z of its own. Text in Code styles is left alone.

For QA: `page-break` in `wordqa/editor.py` expects at most two blocks, and now there are three, as in Word. It needs `blocks=(1, 3)`.
Until then it reports 01, 31 and 39, and 33 counts 8 revisions for 7 because a tracked change of format now applies to both halves.

## Requests for the engine

None pending. Controls around rows and cells, levels added to a list and `w:tblGridChange` were done in 9eb1b5b.

- `table.rawTblGridChange` and `field.locked` are now in the schema. Without them the editor dropped both on opening.
- The change of the grid is accepted and rejected with the other changes of its table. Rejecting puts the old widths back when there is
  one per column. Every other edit keeps it, also those that change the columns, as it says how the table was before.
- `schema.test.ts` compares the schema with `document.ts`, ARCHITECTURE.md §3, the names `read.rs` sets and a document the engine read.
  An attribute that is missing fails there. Attributes set in other files of the engine are only covered by the other three.
- Captions and `updateFields` skip a field with `locked`.

## QA findings, state

Tested in Word: 3, 6, 7, 8, 9, 10, 12 and 13 are fixed, and so are the ends of moves. 17 was fixed by the list levels of 9eb1b5b. Word shows "a." in 09 and "a)" in 11, and `list-level` only reports the levels added on purpose.

- **Tracked changes.** Rejecting everything gives back the original and accepting leaves nothing pending, in thousands of random
  sequences with rows, merged cells, styles and section breaks (150 in the test). `track/properties.ts` settles `tblPrChange`, `trPrChange`
  and `tcPrChange`, listed as one change with the new `target: "table"`. Enter at the end of a heading also records the change of style
  of the old mark, as rejecting needs it.
- **Finding 9, section break in 31, is not a loss.** The deletion stays on the old mark, now of the empty paragraph after the break. Word writes
  the same XML for the same edit, and so does Enter. A test keeps it.
- **With tracking on,** a section break goes after the selected text instead of replacing it, and Enter over text and part of a table only deletes.
- **Contents without a control.** `findToc` returns them as if they were in one, plus `end`. Rebuilding puts them in a control. A title
  is added only when asked for.
- **Paste from Word.** `convert/word-html.ts`: equations, notes with their text, multilevel labels and first numbers, symbols, hidden text,
  and tracked changes as if accepted, like Word does. Pictures the HTML only names come from `text/rtf`. Checked with the real RTF of files
  17, 28 and 51, and in Chromium with a made clipboard, not in WebView2.

For QA: the paste of 17, 28 and 51 needs the RTF in the fixtures and an image in `addMedia`. A copy that reaches the end of a document has no mark for its last paragraph in the HTML, so 03, 10 and 11 lost its style or number. `withLastParagraph`
takes them from the RTF, and **the fixtures of 03, 10 and 11 need their RTF** to show it. With the RTF of all 16, 12 arrive whole in both modes.
The other four are 28 (link mark on an image), 31, 40 (the source outline leaves the symbol out) and 51 (chart as a picture, and bold of the table style as direct).
In 31 the deleted text is meant to go. In 25 and 51 `toc` replaces the old table, so its paragraphs differ.
`row-insert` in 33 reports 7 revisions as 8. The XML has the same changes, but Word counts the formatting of the table in two parts because the
new row, which has none, is between them. Merging and splitting again (12, 51) gives both cells the alignment of the first.

## Losses found by Word QA, fixed

- **Equations.** Letters of other alphabets are written as Word does, a plain letter with `m:scr` and `m:sty`, and read back to the same LaTeX. This covers `\mathbb`, `\mathcal`, `\mathfrak`, `\ell`, `\Re`, `\Im` and `\mathbf`, and now also bold italic (`\boldsymbol`), sans-serif, monospace, bold script and bold fraktur. `qa.ps1 equations` keeps 57 of 60. The other three were already listed as harmless, `''` for primes, `*` for `\ast` and the empty equation.
- **Content controls in a line.** `plugins/controls.ts` keeps the two markers in one paragraph after any edit, and `commands/controls.ts` has the rules for keys and paste. Enter does nothing in a plain-text, date or list control, adds a line break in rich or multi-line ones, and at the edges splits outside. Backspace and Delete pass the edges. Pasted paragraphs become one line.
- **Controls around paragraphs.** Backspace, Delete, typing or pasting across the border no longer dissolves them.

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

## Opening the equation panel

Pass `onEditEquation` in the options of `createDoclightEditorOptions`, next to `onOpenLink`. It is called on a double click on an equation and on Enter with one selected. The equation is already selected, so running the existing command `equation.edit`, or opening the `equation` panel, is enough:

```ts
onEditEquation: () => runCommand("equation.edit", context), // from app/commands.ts, with the usual CommandContext
```

`{ pos }` is the position in the editor that called, so an editor for a header or a note needs its own callback if the panel is to work on it. Without the option nothing changes. An equation in a locked control calls `onLocked` instead. Equations inside a text shape do not call it.

The index also exports `selectedParagraphs`, `ParagraphPatch`, `mergeRun` and `mergeParagraph`, so `features/format` can stop importing from inner files.

## Locked content controls

`commands/locks.ts` reads `w:lock` from the XML the model already has. `contentLocked` refuses typing, deleting, pasting and formatting inside, `sdtLocked` refuses deleting the control, and `sdtContentLocked` both. Replace all, field updates, caption numbers and accepting all changes skip the locked places. Text shapes and pictures inside cannot be opened or resized. A selection that includes locked text is refused whole. Rows and cells follow `lock` from the engine: typing, formatting,
inserting, deleting, merging and splitting are refused, or not offered, as the lock says. Sizes can change.

- Shell: option `onLocked`, to say in the status bar why nothing happened.
- The requests in `shell.md` and `features.md` for the core were already done: dark page colors, captions in tables, `wrapBookmark` and `m:scr`.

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

Run again after the content control work, with the computer busy, plain typing gave 16 to 24 ms p95, and 23 to 29 ms in another run at 36% load. That is not comparable with the table. The new code alone costs 0.13 ms at p50 and about 0.35 ms at p95 per key in the same document. Repeat the table on a quiet computer.

In the synthetic document, where one list numbers about 900 items, Enter in the list takes 28 / 51 ms: every later label changes.

## For the layout owner

1. **Slow keys after switching tracked changes.** `partsChanged` in `engine.ts` calls `invalidate()` whenever `parts.settings` is another object. Turning tracking on or off changes only `settings.trackChanges`, and the next three keys cost 187, 155 and 122 ms. Compare the settings that affect layout instead. This is probably also the 128 ms in the search row, because the benchmark turns tracking off just before.
2. **First key after opening, about 300 ms once.** The time is inside the browser's `Selection.collapse`, and only with pages on. With the `visibility:hidden` rule for far blocks overridden it was 36 ms. Later jumps cost nothing. `content-visibility:hidden` was worse, 470 ms, and did not speed up later keys.
3. **Table cell, 1.4 s p50.** Not reproduced: 7.9 / 51.1 ms in the same test today. That run was on uncommitted layout code at 87% load, so its cause is not known.
4. **Font line height.** `fontRatio` now measures at 2048 px, for the rounding suspected in `50-contract`. The effect on pagination has not been checked.

## Known gaps

- A page or column break inside a table cell stays in its paragraph. Word splits the table.
- Group controls (`w:group`) and document protection are not enforced. Choosing a date or a list item has no interface.
- Selecting a whole control and more, and deleting it, removes the control, as in Word.
- Not tracked: paragraph mark formatting, edits across a shape border, and, as in Word, columns and merged or split cells.
- Rejecting an imported format change needs `formatChange.before`.
- Not drawn: horizontal text scaling, frames other than drop caps, diagonal cell borders.
- Tabs inside shapes keep a default width. There is no command to delete a style.
- With tracking on, the renumbering done by `insertCaption` is tracked too.

## Not checked

- WebView2 inside the app, and a real IME. Composition is tested through the browser's debugging protocol.
- The dark page by eye. The test measures contrast above 4.5 for eight combinations.
- How the captions and equations look once opened in Word.

## Contract changes, all additive

`NumberingLevel.restartAfter` and `legal`; types `ChangeInfo`, `ParagraphChange`, `RowChange`; `sdtBlock.instr`; `formatChange.before`; paragraph `numbering` null means inherited and `{numId:"0"}` removes it. New: `controls` on rows and cells, `rawTblGridChange`, `field.locked`, and `target: "table"` in `TrackedChange`.
