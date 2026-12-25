# Features handoff (2026-12-25, 02:00)

Owns `apps/doclight/src/features/**` and `apps/doclight/tests/features/**`.

## Done
Equation logic, no interface yet, in `src/features/equation/`:
- `latex.ts`: `parseLatex(source, raw)` returns `{row, error}` and never throws; `toLatex(row)` returns `{latex, raw}`.
- `omml.ts`: `toOmml(row, display)`, `fromOmml(omml)`. Preview with `ommlToMathml` from the core.
- `symbols.ts` (names, also for the palette), `tree.ts` (the shape between both).
- Office Math without a LaTeX form is kept through `\ooxml{n}` and the `raw` list. Editing an equation drops
  run formatting such as color.
- `tests/features/equation.test.ts`: 16 tests pass. Not yet opened in Word.

- `index.ts`: `registerFeatures()`, `MarginNotes`, `setFeatureHost`, settings store. `host.ts`: what the shell implements.
- `review/`: margin notes for comments and changes, marks when narrow, commands. `find/`: panel and F3.
- `tests/features/harness` with `session.ts`: the real editor and layout in headless Chromium. `DOCLIGHT_SHOTS=<folder>` saves screenshots.

## For the shell
- Call `registerFeatures()` and `setFeatureHost(host)` at startup. Mount one `<MarginNotes editor={editor} />` per editor, anywhere.
- `inline` panels are `position: absolute`: render them in the positioned element that holds the scroller.
- Opening a panel that is already open must pass new `props`; the find panel uses it to take the focus again.
- Command shortcuts must win over the editor's keymap (Ctrl+F, F3, Ctrl+Shift+K).

## Half done
Nothing. Everything else in the brief is not started: no `index.ts`, no `registerFeatures()`, no panel, no harness.

## Next steps, in order
1. Read `handoff/shell.md`, `src/app/i18n.ts` and `src/ui/index.ts`.
2. `src/features/host.ts`: interface the shell implements (add media, media URL, open new document, save many files),
   with an in-memory default for the harness.
3. Logic with vitest: margin note placement, comment and change collection cached per top-level block, CSV and XLSX
   readers, mail merge, fields (dates, SEQ, REF, PAGEREF), templates.
4. `index.ts` with lazy panels, then the harness page in `tests/features/harness` (model: `tests/layout/harness`).
5. Panels: review, find, insert, format, page, merge, templates, settings, word count. Playwright and screenshots in light and dark.

## Design decisions
- Margin notes: portal into `.dl-stage`, placed at the anchor; the active note keeps its place and pushes the others.
  Only notes near the window are rendered. Neighbouring changes by one author are one note, and a deletion followed by an
  insertion is one replacement, resolved with a single `resolveChanges` call.
- XLSX: Sheetlight reads it in Rust, so nothing is reusable here. Read the zip with `DecompressionStream("deflate-raw")`
  and scan the XML; no dependency needed.
- One merged document: next-page section per record; clone stories with merge fields, notes, lists and bookmark names.
- Style, font and list previews and template thumbnails: a read-only `EditorView` in a shadow root with `createStatePlugins`
  and `documentCss`, so the open document's styles are not touched.
- Header and footer editing: nested view in `layout.beginStoryEdit()`, saved on close as one undo step.

## Points to check in the core and layout
- `insertCaption` with the cursor in a table puts the caption inside the cell. Features needs its own command.
- `wrapBookmark` is not exported; cross references must insert the bookmark nodes themselves.
- Layout has no callback for a click on a footnote's text, only on its reference (`onOpenNote`).
- `ommlToMathml` ignores `m:scr` and bold, so `\mathbb` and `\mathbf` write Unicode letters instead.
