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
  dark blue headings are hard to read on the dark page. Backend, spelling suggestions of
  `ContextMenuRequested`, so the menu of the app can offer them.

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
- Measured in headless Chromium: from the key to the frame p95 under 25 ms in 309 pages, blank page ready in
  237 ms (median, without the start of the window), 1009 kB of code at start, 324 kB compressed.

## Not checked
Nothing here has run inside Tauri yet: window buttons, snap layouts, drag and drop, "Open with", printing, PDF,
the clipboard permission and `appearance: base-select` in WebView2.

## Gaps
- Backend: `reload(id)` to read again a file that changed outside, spelling suggestions of `ContextMenuRequested`
  (Ctrl and right click shows the menu of the system meanwhile).
- Page numbers in an open footnote show the stored value. In headers and footers they show the real page.
- `Shift+F3` is given to the editor unless the search is open (`src/shell/keys.ts`), although its command still
  shows the shortcut. Copying without colors is `edit.copyPlain` (`src/app/copy.ts`).
