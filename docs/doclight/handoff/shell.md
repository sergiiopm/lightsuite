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
Primitives done and tested (`tests/app/ui.test.ts`). In progress: documents, files and the shell itself.
