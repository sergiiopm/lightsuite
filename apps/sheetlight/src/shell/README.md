# src/shell

The window of Sheetlight around the grid, made with the pieces of Doclight
(`@/ui`, and `Toolbar`, `FileName` and the palette search from `@doclight`).
Rules, plan and state are in `docs/sheetlight/DESIGN.md` of the repository.

| File | Role |
| --- | --- |
| `context.tsx` | The controller for the components, and a button or menu item from a command id |
| `TitleBar.tsx`, `window.ts` | Menu of the app, workbooks, window buttons (snap layouts are native) |
| `ContextBar.tsx`, `Colors.tsx`, `fonts.ts` | Tools of the cells, of a table or of a chart |
| `WorkbookView.tsx` | Formula bar, banner, grid, editor and charts of a workbook |
| `SheetTabs.tsx`, `BottomBar.tsx`, `reorder.ts` | Sheets, figures of the selection, zoom |
| `Palette.tsx` | Ctrl+K: every command, sheets, workbooks and cells |
| `../formats/` | The panel of conditional formats, beside the sheet |
| `GridMenu.tsx`, `FilterMenu.tsx`, `dialogs/` | Right button, filter of a column, dialogs and the find panel |
| `areas.ts` | F6 between areas, Alt+Down on a filter |
| `icons.ts` | Icons of a spreadsheet, added to those of the suite. `@/ui/icons` points here |
| `shell.css` | What a spreadsheet adds to the styles of Doclight |
