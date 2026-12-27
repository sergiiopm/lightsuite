# Sheetlight

A lightweight, fast local spreadsheet app for Windows.

**This is a beta. Work with copies of your files, and keep the originals.** Install it with [Lightsuite](../../README.md#download), which also keeps it up to date. Installing, updating and uninstalling have been tried on a newly installed Windows 11.

Open a workbook, browse it instantly, edit cells and formulas, and save it. No accounts, no cloud, no ribbon. Sister app of [Doclight](../doclight).
What is not edited stays in the file as it was, also what Sheetlight does not show.

The interface is in Spanish or in English, as Windows. Functions, dates and numbers too.

## What it does

- Opens and saves `.xlsx`, `.xlsm` and `.csv`, with a fast path for very large CSV files, and opens `.xls`
- Keyboard and formula bar as in Excel, with help for the functions
- Formats, borders, merged cells, and the tables, validation and pictures of a file
- Conditional formats: makes, changes, orders and deletes them, also those of the file. By value, text, date, repeated values, top and bottom, average or formula, and color scales, data bars and icons
- Sorting, filters, find and replace, fill, undo and redo
- Copies and pastes with Excel and other spreadsheets
- Charts of bars, columns, lines and pies
- Light and dark themes

How it compares with Excel, one by one, is in [`docs/qa/FINDINGS.md`](docs/qa/FINDINGS.md).

## Known limits

- The protection of a sheet is kept in the file but not applied: locked cells can be edited.
- Workbooks saved as "Strict Open XML" are not opened. Save them in Excel as a normal `.xlsx`.
- Ctrl+A selects the whole sheet. Excel selects first the list around the cell.
- Filling from one cell copies a time (`8:00`) and adds a day, not a month, to a date shown as `Jan-25`. From two cells it goes on well.
- Conditional formats with icons chosen one by one, sets of icons that are not in the panel, or averages with deviations can be ordered and deleted, not changed. A CSV keeps none.
- `LET`, `LAMBDA`, unions, intersections, tables and typed arrays are not accepted in the formula of a conditional format. Except for the first two, Excel does not take them either.
- In a workbook that counts dates from 1904, a date written as a number inside a formula, or in a data validation, is taken as counted from 1900. So is a conditional format copied to or from another workbook that counts in the other way.
- Tables, data validation, notes and pivot tables of a file are kept, but new ones cannot be made. Looking for them with Ctrl+K says so.
- Macros are kept and not run. Shapes, text boxes, slicers and sheets that are only a chart are kept, and neither shown nor printed.
- Turned or vertical text is drawn straight and gradient fills are not drawn, on the screen and on paper. The file keeps them.
- Printing leaves out pictures in headers and footers, and notes at the end. Theme colours in headers and footers are black.
- A print or a PDF has 1,000 pages at most.
- A sheet whose file does not say its paper is printed on Letter. Choose A4 in the print dialog.
- A column wider than the page is printed up to the edge of the paper, past the margin.
- Fitting a sheet to several pages, such as 2 by 3, can put the end of a page in another row than Excel.
- In a very narrow column, a number shows `####` where Excel rounds it to make it fit.
- Alt+= does nothing when the whole block is selected and has no empty cells. Select also the row below it, or the column beside it.
- Sorting from an empty cell beside a list sorts nothing, although the message says that row 1 has been sorted. Click inside the list first.
- Opening a file that is already open does not move it to the top of the recent files.
- Hyperlinks and groups of rows or columns cannot be made. Those of a file are kept.
- A row does not grow by itself with turned text, nor with a word longer than its cell.
- In a very narrow column, a row can be one or two lines taller than it needs.
- The height that a sheet gives to its empty rows, and the option that hides all the rows after the last one, are kept in the file but not applied. Those sheets can look different, and end their pages in other rows than in Excel.
- A wrapped text that does not fit in its merged cell shows its last line, where Excel shows the first.

## Requirements (for building)

- Node.js 18 or later
- Rust (stable, MSVC toolchain on Windows)
- Visual Studio Build Tools with C++

## Development

```bash
npm install
npm run tauri dev
```

Run the tests:

```bash
npm test
```

## Building the installer

```bash
npm run tauri build
node src-tauri/release.mjs           # the same for publishing: no local paths in the exe
node src-tauri/release.mjs --beta    # "Sheetlight Beta", a separate app that lives beside Sheetlight
```

The NSIS installer is written to `src-tauri/target/release/bundle/nsis/`. The executable is named **Sheetlight**.

## Architecture

- `src/grid` — canvas renderer, viewport, hit-testing, selection
- `src/editor` — in-cell editor, formula bar, autocomplete
- `src/engine` — `WorkbookEngine` contract and formula engine adapter
- `src/model` — commands, undo/redo, selection state, clipboard
- `src/files` — opening and saving `.xlsx`, `.csv` and `.xls`
- `src/charts` — chart model and renderer
- `src/shell` — title bar, contextual bar, tabs, bottom bar, palette, dialogs
- `src/lib` — number formats, locale, theme, utilities
- `src-tauri` — native window, file associations and local file I/O
- `tests` — unit tests, real-world workbook corpus, benchmarks

## License

[MIT](LICENSE) © sergiiopm

The licenses of everything inside the program are in `src-tauri/THIRD-PARTY-NOTICES.txt`, which goes in the
installer. After changing a dependency, `node src-tauri/notices.mjs` writes it again, and `--check` says whether
it is up to date.
