# Shell handoff

Owns `apps/doclight/src/{App.tsx,main.tsx,index.css,app,ui,shell}`, `tests/app`, `package.json`.

## For the other agents
- **The shell edits headers, footers and notes** (`src/app/story.ts`). Features does not need to.
  While one is open, `CommandContext.editor` is its nested editor.
- `src/app/session.ts` has the open documents, `src/app/files.ts` opens and saves, `src/app/messages.ts`
  has `ask()` (modal question) and `notify()` (strip over the page). Features can use the last one.
- The bar, the menus and the palette use these commands when they are registered, and hide what is missing.

| Owner | Ids |
|---|---|
| Shell | `file.*`, `edit.*`, `format.*`, `paragraph.*`, `list.*`, `table.*`, `image.wrap.*`, `story.*`, `view.*`, `tab.*` |
| Shell | `insert.table`, `insert.shape`, `insert.image`, `insert.pageBreak`, `insert.columnBreak`, `insert.section`, `insert.footnote`, `insert.endnote`, `insert.header`, `insert.footer`, `insert.pageNumber` |
| Features | `find*`, `comment.*`, `review.*` |
| Features, expected | `insert.link`, `insert.equation`, `insert.toc`, `insert.caption`, `insert.bookmark`, `insert.crossReference`, `insert.symbol`, `insert.date` |
| Features, expected | `format.font`, `format.paragraph`, `format.borders`, `format.styles`, `format.styleNew`, `format.lists` |
| Features, expected | `image.crop`, `image.alt`, `image.layout`, `shape.format`, `table.properties`, `page.setup`, `page.columns`, `file.merge`, `file.templates`, `file.settings`, `tools.wordCount`, `equation.edit` |

- Requests: editor core, `colorCss` for text and shading could write `light-dark(#hex, adapted)`, because
  dark blue headings are hard to read on the dark page.

## State
The first version is complete: window, tabs, contextual bar, outline, palette, menus, files, headers,
footers and notes. The old interface, its converters and their dependencies are gone. `tailwindcss` and
`@tailwindcss/vite` stay as development dependencies because `tests/features/session.ts` imports them.
Without that import they can go.

- The page keeps the room for the notes from the start (`src/app/page-room.ts`), so it does not move when
  the first comment appears. Below that width it is centered and the notes open from a mark.
- Tests: `tests/app` (Playwright and fixtures, no Tauri). Pictures `node tests/app/shots.ts <folder> [name]`,
  the worst
  realistic data `node tests/app/stress.ts <folder>`, typing `node tests/app/typing.ts`, size and start `node tests/app/start.ts` after a build.
- Blank page ready in 237 ms (median, without the start of the window), 1009 kB of code at start, 324 kB compressed.
- Panels follow the cursor (`src/shell/Panels.tsx`), so with a header or a note open they write there. Those of
  `OVER_THE_DOCUMENT` in `src/shell/context.ts` always have the body.
- `src/app/locked.ts` tells once for each visit to a locked control why nothing changes. `onEditEquation` runs `equation.edit`,
  also in headers and notes.
- The language follows `navigator.language` until one is chosen in the settings.

## System messages and spelling
- `node src-tauri/tests/app/messages.mjs [screenshots folder]`, after `npx tauri build --debug --no-bundle`, walks in the real
  app through files that are protected, old, damaged, read-only, open in Word, changed or removed outside, and the recovery. It
  checks the text, the window title and that the keys go back to the document. It takes about 20 s.
- `src/app/spelling.ts` puts the suggestions of Windows in the menu. The question starts when the right button is pressed, and the
  menu never waits for it. What arrives late makes the menu grow upwards, or scroll, so nothing moves under the pointer.
- `src-tauri/src/spelling.rs` keeps one checker for each language on its own thread. A check went from about 220 ms to less than
  1 ms for a well written word, and from 9 to 43 ms with suggestions.
- The command line passes every file, also a `.doc` or an `.xlsx`, and `openPaths` says why it does not open and what to do.
- Adding to the dictionary was only tried in the browser backend, not to change the dictionary of a real user. The underline may
  stay until the text is edited.
- Templates take the paper from `region()` through `FeatureHost.country()`.

## Typing latency
`node tests/app/trace.ts <build> [<other build>]` splits a Chromium trace of each key, with outline, notes, word count
and bar visible. 309 pages, 180 keys per place in 4 alternating runs, processor time in ms, computer between 15% and 100% load.

| | Until paint, p50 / p95 before | After | Rest of the key, mean before | After |
|---|---|---|---|---|
| Body | 23.7 / 32.9 | 21.0 / 27.2 | 15.1 | 3.0 |
| List | 22.5 / 37.5 | 21.4 / 27.7 | 14.7 | 3.7 |
| Cell | 23.6 / 39.0 | 20.5 / 33.0 | 20.0 | 7.0 |

- The target of 16 ms is not reached. `enabled` of `table.distribute` cost 3.3 ms per key in cells after the paint, and was
  removed after this measurement.
- What remains before the paint in the body is layout 5.5, `Editor::SyncSelection` 5.5, paint 4.9, scripts 4.9 and browser 0.9.
  The first two happen inside `Selection.collapse`, called by prosemirror-view from `dispatchTransaction`. It forces the layout
  of the page, and it costs the same at the start and at the end of the document.
- `--bare` hides the interface. In the two places measured with a steady load, the start and the end of the document, the split
  changes by less than 1 ms, so the rest belongs to the editor and the layout. The other places were too noisy to compare.
- Any React commit with the focus in the text walks its whole DOM to save the selection, about 3.5 ms here. Nothing may render per key.

## Keys that arrive early
- What a command opens takes the focus within its key whenever it can. An empty document is always ready for `Ctrl+N`
  (`prepareSpare` in `src/app/files.ts`), the code of the panels loads one by one when the window is idle
  (`src/features/shared/lazy.tsx`), and a new comment is drawn in a layout effect.
- When something has to load first, `holdKeys()` (`src/app/hold.ts`) keeps the keys and repeats them where the focus ends.
  Without it they change the document, and they replace what was selected in it. Always call what it returns.
- `DOCLIGHT_SLOW=6 npx vitest run` slows the processor of the pages, and the `slow` option of `openApp` delays files.
  Tests wait for an element with `waitFor`, because `expect.poll` gives up after one second.

## What leaves the app
- `contentOf` (`src/app/content.ts`) gives what is written, without deleted comments and notes. Never write `getParts` to a file.
- `packageFrom` (`src/app/files.ts`) prepares the package for merged letters and copies, with the images of the open document. One package serves
  all the letters, because a save never builds on the previous one.
- `askAbout` (`src/app/messages.ts`) is a question with boxes. Recovery uses it.
- In a browser, recovery copies last while the tab does, so loading the page again works as a crash (`tests/app/leaving.test.ts`).
- `alias` in a command gives it other keys that are not shown. `src/shell/areas.ts` has the areas of F6.

## Not checked
Opening, editing, saving and a second instance work in the Windows app. Not tried there: window buttons, snap layouts, drag
and drop, printing, PDF, the language on a Windows in Spanish, the clipboard permission and `appearance: base-select` in WebView2.

## Gaps
- Page numbers in an open footnote show the stored value. In headers and footers they show the real page.
- `Shift+F3` is given to the editor unless the search is open (`src/shell/keys.ts`), although its command still
  shows the shortcut. Copying without colors is `edit.copyPlain` (`src/app/copy.ts`).
