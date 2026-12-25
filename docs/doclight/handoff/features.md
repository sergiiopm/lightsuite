# Features handoff (2026-12-25)

Owns `apps/doclight/src/features/**` and `apps/doclight/tests/features/**`, except the equation logic in
`src/features/equation/` and its test, which the editor owns. Everything in the brief is built.

## What there is
| Folder | Panels (`registerFeatures`) | Commands |
| --- | --- | --- |
| `review/`, `find/` | margin notes, `find` | review and find commands, F3 |
| `insert/` | `link`, `reference`, `caption`, `bookmark`, `toc`, `date`, `symbol`, `crop`, `object`, `table` | `insert.*` not in the shell, `image.*`, `shape.format`, `table.properties` |
| `format/` | `font`, `paragraph`, `styles`, `lists` | `format.*` dialogs |
| `page/` | `page` | `page.setup`, `page.columns` |
| `math/` | `equation` | `insert.equation`, `equation.edit` (the selected equation) |
| `merge/` | `merge` | `file.merge` |
| `templates/` | `templates` | `file.templates` |
| `settings/`, `tools/` | `settings`, `wordCount` | `file.settings`, `tools.wordCount` |

- Panels load when first opened. `host.ts` is what the shell implements: images, new documents, many files.
- `shared/DocPreview.tsx` draws a piece of document with its own styles in a shadow root.
- Mail merge reads .csv, .tsv, .txt and .xlsx without dependencies (`DecompressionStream`). `mergeAll` gives each record its
  own section, stories, notes, lists and bookmark names. The preview by record is not an edit and leaves nothing in undo.
  Fields follow `\*`, `\#`, `\@`, `\b` and `\f`. Paragraphs that only have empty fields are dropped.
- Templates are code, not files: `buildTemplate(id, language, { paper, today })`.
- `tests/features/harness` with `session.ts` runs the real editor and layout in headless Chromium.
  `DOCLIGHT_SHOTS=<folder>` saves screenshots in light and dark.

## Checked in Word
The six templates in both languages on A4, written by `crates/docx`, open and give the same pages as Doclight. Heading pages match.
The template of the minutes changed its margins on Letter afterwards; Letter was laid out in Doclight only.

## Checked in the application
`tests/features/app.browser.test.ts` opens every panel of the shell with two documents open, from the bar, the menus, the palette, the
right click and its shortcut, and checks that the keys go back to the text. It also changes tab and closes every document with
the symbol, merge, object, find and crop panels open.

## Tests of real use in the Windows app
`src-tauri/tests/app/proposal.mjs`, `contract.mjs` and `merge.mjs`, with the helpers of `document.mjs`. Build with
`npx tauri build --debug --no-bundle` and `cargo build --example hidden`, then `node src-tauri/tests/app/contract.mjs --debug` from `apps/doclight`.
`DOCLIGHT_EXE` tries another build and `DOCLIGHT_SHOTS=<folder>` keeps a picture of each failure. No window is shown.
- They fail at 47f1b13 for findings 1 to 5 of `REVIEW.md`. At 8fb7cd2 every step passes.
- For 200 ms after the text gets the focus, ProseMirror undoes a jump to the start. A test that presses Ctrl+Home must wait.

## Findings of the review
- **13, name.** `settings/sign.ts` signs with the name what was written as "Doclight" since the app opened. `review/Note.tsx` asks for it.
- **22, corrections, and licenses.** In the settings. Only what the person changed is stored, so the defaults stay in the editor.
- **23, palette.** `palette/search.ts` and `palette/synonyms.ts`, used by `src/shell/Palette.tsx`. A new action works without synonyms.
- **24, contrast.** `--ink-3` in `src/ui/tokens.css`, with a test that measures every text of the window.

## Findings of the beta review
The answers are in `REVIEW-BETA.md`, 3, 5, 6, 7 and 8. The real app tests are `src-tauri/tests/app/cards.mjs` and `beta.mjs`.
- **Rule for what floats.** Nothing that opens by itself covers the text. Without margin, `MarginNotes` draws in `.fx-dock`, a row of `.canvas`, as the notices do.
  `keepFocus` of `src/ui/focus.ts` goes on any piece that must not take the keys from the text.
- **Name of the build.** `product` in `src/app/product.ts`, read from Tauri. In the browser, `?product=Doclight Beta` in the address tries it.
- **Sections.** `plugins/sections.ts` of the core has the rule of Word for a deleted section end. No command has to think of it.
- **Kept XML and its parts.** `links` on `rawInline`, `rawBlock`, `image` and `shape` says what each relationship of the kept XML leads to. Anything that
  moves content to another document goes through `mapParts` and `moveParts`, with the names that `copyParts` of the backend gives.
- **Keys that wait.** `holdKeys` around anything that changes the document under the person. A synthetic key does nothing by itself, so `hold.ts` does what the browser would.
- **Proposal for the icon, not done.** The same page and fold for the beta, drawn as an outline in ink instead of filled in blue. It is told apart in the
  taskbar by its shape, also in grey, without a badge or a new color. It is one more icon in `beta.conf.json`, with a light version if the taskbar is dark.

## Findings of Word QA
- **12, contents without a control.** The dialog and F9 use `findToc` of the core, which already recognises it. The first update puts it in a
  content control, and there is never a second one.
- **15, locked fields.** `refresh` in `insert/fields.ts` reads `w:fldLock` from the `raw` of the field, or from the `fieldStart` of the
  contents, so nothing is needed from the engine. A locked caption still counts for the ones after it.
- **16 and 18.** "más atrás" and "más adelante", and a number only loses its last dot.
- **4, notes of merged letters.** `mergeAll` writes `footnotes` and `endnotes` in each section, with `restart: "eachSect"`, and the endnotes at the end
  of the section in the settings. A letter with several sections gives each one a `start` after the notes of the one before.
  The numbers of the settings are ignored and the notes of every section count, as measured by the layout. Opened in Word with two letters
  of five sections with different numbering, each letter has the notes of the document of one letter.
  The only difference is an endnote that restarts in each page, which Word does not offer. Word writes 8 and 8 in the single document, and the
  merged one goes on counting, as the layout does.

- **Captions of merged letters.** From the second letter, the first `SEQ` of each label gets `\r 1`. Updating the fields of file 25 in Word gives
  1, 2, 3 in both letters. References and links already point to the bookmarks of their letter.
- **Columns of different width.** Page setup keeps `columns.widths` unless the number of columns or the space changes.

- **21, objects of another document.** `crates/docx/src/transfer.rs` takes a part with everything below it and puts it in another package, with
  free names, or uses again what is identical. A save writes only the parts that something leads to, so an undone paste leaves nothing.
  `copies.rs` gives each drawing its own chart or diagram, and each embedded object its own shape name, because Word finds the
  object by it and leaves only the picture of a second one. `docx_hold_copied` keeps the last copied document once it is closed.
  What cannot come is not on the page, and a notice says how many. Ctrl+A and Ctrl+E use `selectAll` of the core, as the browser left out a
  picture at either end. Real app test in `src-tauri/tests/app/objects.mjs`; with `DOCLIGHT_SAVED` it keeps the files. Word opened all of
  them without repair and with the objects of the source, once, twice, undone and done again, in a header and in a note.
- **22, a cell split again.** The paragraphs go along the columns of the first row, the first ones with one more, as measured in Word.
  `MOVES_ONLY` keeps it out of the tracked changes, and the locks still apply.
- **24, a tracked join.** The format of the next paragraph wins, as in Word, and a picture keeps the letters it had (`keepObjectFormat`).

## Not checked, and gaps
- An object copied before the app was opened, or before copying from another document that is closed too, does not come. The notice says it.
- Of the findings above, only the 4 has been opened in Word again. The others have tests.
- In a letter with several sections, Word prints the endnotes at the end of each section and not of the letter.
- `IF`, `NEXT` and `ADDRESSBLOCK` merge fields are kept as they are. Old .xls files are refused with an explanation.

## Requests
- **Shell, dialogs.** `ui/Dialog.tsx` gives the focus back with `before.focus()`, and with an image or equation selected the browser moves
  the cursor to the start of the document. `shared/lazy.tsx` repairs it for the panels of features; the dialogs of the shell need the same.
- **Shell.** In the status bar, the button of the word count takes the focus, so after closing the dialog the keys do not go back to the text.
  Add `onMouseDown={(event) => event.preventDefault()}`, as in `.mark`.
- **Core, color of the deletions.** `src/editor/core/styles/css.ts` lines 66 to 71 use the same `--dl-change` for both, and the shell sets it to `--ins`.
  Exact change, in the core: `.dl-del{color:var(--dl-deletion,#b42318)}` and `.dl-ins{color:var(--dl-insertion,#0b6b4f)}`, and the same split for
  `.dl-mark-del::after` and `.dl-mark-ins::after`. In `src/shell/shell.css` line 22, `--dl-insertion: var(--ins); --dl-deletion: var(--del);` instead of
  `--dl-change`, and in line 190, for paper and print, `--dl-insertion: #0b6b4f; --dl-deletion: #b3261e;`.
- **Docx.** A style deleted with `setPart(state, tr, ["styles", "styles", id], undefined)` must also disappear from the saved file.
