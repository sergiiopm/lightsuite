# Sheetlight design

Goal: Sheetlight has the approved design of the suite and reuses the interface
pieces of Doclight. This changes how it looks and is used, never what it
calculates or saves. This file is also the handoff of that work.

## Rules (decided, not open)

- Interface in neutral grey, light and dark, set in Schibsted Grotesk.
- Color only in the mark (`#00965a`). Never in buttons, selection or states. Cell
  colors, charts and the colors that link the references of a formula are data and
  keep theirs.
- Icons of the suite; a missing one is drawn in the same language (20 px grid,
  hairline for what is there, solid ink for what the tool does, no round caps).
- Title bar with tabs, one contextual bar instead of a ribbon, Ctrl+K palette, one
  slim bar at the bottom.
- Nothing scales. Nothing done from the keyboard is animated. Menus fade 120 ms in
  and 80 ms out; dialogs 140 ms. No glossy or blurred shadows, no yellow, no boxes
  around everything.
- Spanish and English with the i18n of Doclight, following the language of Windows.
- No edits in `apps/doclight`. Never run or alter an installed Sheetlight.
- Work in the branch `feat/sheetlight-fidelity`, explicit paths in each commit, no
  stash, reset, push, merge into main, version bump or release.

## What is reused, and how

Aliases in `apps/sheetlight/vite.config.ts` and `tsconfig.json`, most specific first:

| Import | Goes to |
|---|---|
| `@/ui/icons` | `apps/sheetlight/src/shell/icons.ts`: the icons of Doclight plus those of a spreadsheet |
| `@/ui/*` | `apps/doclight/src/ui/*` |
| `@/app/*` | `apps/doclight/src/app/*`; only `i18n`, `store`, `shortcuts`, `text` and `locales/common` |
| `@doclight/*` | `apps/doclight/src/*`; `shell/{Toolbar,PickerButton,FileName}`, `shell/shell.css`, `features/palette/search`, tokens and font |
| `@/*` | `apps/sheetlight/src/*` |

The icon alias is what lets the `Icon` and `Button` of Doclight draw icons that
Doclight does not have.

### To move to `packages/ui` later

- `ui/` whole, with `tokens.css`, `ui.css` and the font.
- `app/{i18n,store,shortcuts,text}` and `locales/common`.
- From `shell/`: `Toolbar`, `PickerButton`, `FileName`, and the part of
  `shell.css` about title, bar, status, palette and notices.
- `features/palette/search`.
- Written twice today, because Doclight ties them to its session: the title bar with
  its tab reordering, the palette dialog, the notices, `areas` (F6) and `snap.rs`.
  Each needs only a list, an active key and callbacks.
- `Mark`, taking the paths and the color of the app.

### What each app keeps

Its commands, its groups for the bar, its icons, its texts and its canvas. Sheetlight
also keeps the formula bar, the sheet tabs, the grid theme and the function help.

## Plan

### Room

| Strip | Before | Now |
|---|---|---|
| Windows title | 32 | 0 |
| Ribbon | 68 | 0 |
| Title with tabs | 32 | 40 |
| Contextual bar | 0 | 48 |
| Formula bar | 36 | 32 |
| Sheet tabs | 32 | 0 |
| Bottom bar (sheets, figures, zoom) | 24 | 30 |
| **Total** | **224** | **150** |

### Contextual bar

Undo and redo stay at the left and the search (Ctrl+K) at the right.

- **Cells**: number format, percent, thousands, more and fewer decimals · font and
  size · bold, italic, underline, more text formats · fill, text color, borders ·
  alignment, wrap, merge · sort and filter · insert · sheet (freeze, grid lines, sizes).
- **Table** (the active cell is in a range with a filter): sort both ways, custom
  sort, clear filters and remove the filter take the place of the sorting menu, at the
  end, so that no other tool moves. In a narrow window the cells tools leave first.
- **Column filter**: a popover under its button with sorting, search and the list of
  values. The bar does not change.
- **Chart**: a "Chart" label, edit, type, copy as a picture, delete.
- **Picture**: the engine keeps the pictures of a file but does not give them to the
  interface, so they cannot be seen or selected yet. When it does, the bar gets a
  "Picture" label with size, copy and delete.

### Where the rest lives

- **Formula bar**: name box, cancel, enter, function, text. It grows to 5 lines.
- **Function help**: the list of functions and the help of the arguments float under
  what is being written, cell or formula bar.
- **Bottom bar**: sheet tabs at the left; at the right the sum, average and count of
  the selection (click copies), the edit mode only while editing, and the zoom.
- **Warnings**: a strip under the formula bar for what the file will lose or how a CSV
  was read, in neutral ink; notices over the grid for the rest.
- **Empty state**: with no workbook open, new, open and the recent files.

### At 820 px

Tools leave by priority to "more tools"; undo, redo, bold and the search never do.
The search loses its shortcut. The figures keep only the sum. Sheet tabs scroll.

### Motion

Only what the pointer opens fades. Tabs being dragged follow the pointer, and the
others make room in 160 ms ease-in-out, or at once with reduced motion.

## Actions that must survive

Checked against the registry by `tests/shell/actions.test.ts`, and the ones without a
command by the interface tests.

- [x] File: new, open, save, save as, close, recent (open, remove missing, clear), CSV options, options, about, theme
- [x] Workbooks: next, previous, reorder, close with the middle button
- [x] Sheets: new, next, previous, rename (menu and double click), delete, duplicate, hide, unhide, color, reorder
- [x] Edit: undo, redo, cut, copy, paste, values, special, format painter (double click keeps it), clear contents/formats/all, find, replace, go to
- [x] Text: family, size typed and by steps, bold, italic, underline, double underline, strike, color, format dialog
- [x] Cell: fill, no fill, 12 borders, line style and color, align in 6 ways, wrap, indent, 4 merges
- [x] Number: every preset, percent, thousands, decimals
- [x] Structure: insert and delete rows, columns, cells; height, width, autofit, hide, unhide
- [x] Data: sort both ways and custom, filter, clear, column filter menu
- [x] View: freeze (3 ways), unfreeze, grid lines, zoom (buttons, typed, presets)
- [x] Charts: insert, edit, change type, copy as image, delete, move, resize
- [x] Formula bar: go to, cancel, enter, function, expand
- [x] Bottom bar: figures and copying them, CSV loading progress, edit mode
- [x] Dialogs: unsaved, edit errors, find all, sort, paste special, sheet deletion, fidelity warning, CSV strip
- [x] Files dropped on the window

## State

Built and checked. What the interface does not have yet, or needs somebody else:

- **Pictures** of a file are kept but not shown: the engine does not give them.
- **Tables of Excel** (`ListObject`): their filter buttons are not shown, because the
  engine only gives the filter of the sheet. The bar changes only for that one.
- **Dark theme**: the colors of a file are not touched, so a dark text without a
  fill (the blue of a link) reads badly. Decide it for the whole suite.
- **For Doclight** (nothing was changed there): closing a menu with the keyboard throws
  `InvalidStateError` in the console, because `tooltip.ts` shows the tooltip of the
  button that gets the focus back while the popover is still closing. Nothing breaks.
- Findings of `REVIEW.md` about the engine and the files are open. Of S5, what is the
  interface is done: shortcuts work while typing, and saving or closing settles the cell first.

### How it was checked

- `npm test` with `SHEETLIGHT_CHROMIUM` pointing to Edge: unit tests, the grid in a browser,
  and `tests/ui`, the interface with the mouse and the keyboard.
- `tests/shell/actions.test.ts`: the commands of before are all there, and the palette offers them.
- The real app (own identifier and data) driven through its devtools port: menus,
  dialogs, filters, charts, closing while typing. 1440, 1100 and 820 px, light and dark, 100 and 150 %.
- The compiled app with its own window frame: minimize and close work, and the native window
  of the snap layouts sits exactly over the maximize button. The menu of Windows itself was not
  opened with a real mouse, and Windows in Spanish was not tried.
- `cargo test` passes after the changes of the frame.
- Cost of scrolling and typing in the interface thread, before and after, alternating
  (ms of processor, 100 wheel steps and 100 keys): 341 and 363 before, 316 to 355 now;
  237 and 238 before, 209 to 229 now. The PC was busy: measure again with `npm run bench -- --app`.
- Motion reviewed with the criteria of the skill: only menus, dialogs and the tools of a chart fade,
  when the pointer opens them, and a dragged tab moves the others in 160 ms.
