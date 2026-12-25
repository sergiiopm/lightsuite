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
| `math/` | `equation` | `insert.equation`, `equation.edit` |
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
The six templates in both languages, written by `crates/docx`, open and give the same pages as Doclight. Heading pages match.

## Not checked, and gaps
- Merged documents, and what the dialogs write, have not been opened in Word. The flows ran in the harness, not in the packaged application.
- `IF`, `NEXT` and `ADDRESSBLOCK` merge fields are kept as they are. Old .xls files are refused with an explanation.
- Letter paper in the English templates has not been laid out.

## Requests
- **Layout.** Tabs in headers and footers are drawn with a fixed width, so `Text<tab right>1 of 2` does not reach the right margin. Word does it well.
- **Core.** Export from the index `selectedParagraphs`, `ParagraphPatch`, `mergeRun` and `mergeParagraph`; features imports them from
  `commands/util` and `styles/resolve`.
- **Core.** Callback for a double click on an equation, for instance `onEditEquation({ pos })`, to open the `equation` panel.
- **Docx.** A style deleted with `setPart(state, tr, ["styles", "styles", id], undefined)` must also disappear from the saved file.
- **Shell.** `AppCommand.icon` only accepts the icons of the shell.
