# Excel QA

Judges Sheetlight against Microsoft Excel: what Excel does with a workbook is the truth.
What it found is in [`FINDINGS.md`](../../apps/sheetlight/docs/qa/FINDINGS.md).

```powershell
.\tools\excel-qa\qa.ps1 roundtrip            # open and save every workbook: nothing may change
.\tools\excel-qa\qa.ps1 edit                 # the same edits in Sheetlight and in Excel, compared
.\tools\excel-qa\qa.ps1 edit --only sort 06  # one kind of edit, one workbook
.\tools\excel-qa\qa.ps1 values               # the results of the formulas
.\tools\excel-qa\qa.ps1 display              # write down what Excel shows with each number format
.\tools\excel-qa\qa.ps1 marks                # write down where Excel draws data bars and icons
.\tools\excel-qa\qa.ps1 rules                # write down which cells each kind of conditional format marks
.\tools\excel-qa\qa.ps1 made                 # conditional formats made by Sheetlight, read by Excel
.\tools\excel-qa\qa.ps1 refused              # what Excel does not open in a conditional format
.\tools\excel-qa\qa.ps1 lists                # what goes together around a cell, for sorting and filters
.\tools\excel-qa\qa.ps1 lists around         # what sorting and filtering leave in a sheet with more around the list
.\tools\excel-qa\qa.ps1 keys                 # what Ctrl+D, Ctrl+R and Alt+= write
.\tools\excel-qa\qa.ps1 corpus               # make the workbooks again with Excel
.\tools\excel-qa\qa.ps1 selftest             # damaged files must be noticed
.\tools\excel-qa\qa.ps1 cleanup              # close the Excel processes that a broken run left
```

Names are prefixes (`roundtrip 12 13`), `-v` shows every difference, and `edit --shard 1/2` and
`2/2` (also with `made` and `refused`) share the work between two runs. The exit code is 1 when something fails. It needs Windows,
Python 3.12, Rust and Excel. The first run creates `.venv`. Sheetlight is run without a window, by
`apps/sheetlight/src-tauri/examples/qa.rs`, through the same engine as the app.

## What is checked

- **roundtrip**: the saved file has the same parts, byte for byte, and Excel opens it.
- **edit**: Sheetlight edits a cell, changes a format, inserts and deletes rows and a column,
  sorts, copies and fills cells with rules, and renames, moves, duplicates and deletes a sheet.
  Excel does the same to the original.
  Both files are compared part by part, whatever the order and the numbers of styles, and Excel
  opens ours without repairing it. `opens, Excel refused the edit` is for edits that Excel does not
  allow in that workbook, such as inserting through a pivot table.
- **values**: every formula worked out by Sheetlight against the result that Excel saved, and the
  functions that Sheetlight does not know. `30-functions` has 600 formulas and
  `31-edge-cases` 4,300, the most used functions with odd arguments: empty cells, numbers written as
  text, errors, whole columns, wildcards, dates and arrays.
- **display**: writes `apps/sheetlight/tests/corpus/number-formats.json`, about 1,900 cells, which
  the Rust tests compare with the formatter of Sheetlight.
- **marks**: writes `apps/sheetlight/tests/corpus/marks.json`, where Excel draws the 265 bars of
  `35-bars-icons` (measured in a PDF, with and without the extensions of Excel 2010) and which icon
  each of 193 cells has, which the Rust tests compare with Sheetlight.
- **rules**: writes `apps/sheetlight/tests/corpus/rules.json`, which cells of `36-rules` each of its 97
  conditional formats marks, which `tests/conditional.rs` compares with Sheetlight.
- **made**: Sheetlight makes conditional formats of every kind in a new workbook, in one with macros
  and in those of the corpus that already have some, and saves. Excel has to open them without
  repairing, with the same rules in the same order, and show the same in each cell.

- **names**: asks Excel for the name of every function, error, logical value and part of a table in Spanish, by writing
  it in `Formula` and reading `FormulaLocal`, and writes `apps/sheetlight/src/editor/excel-names.json` and
  `apps/sheetlight/tests/editor/excel-formulas.json`. It needs Excel in Spanish.

What Excel did is kept in `.work` (`edit --fresh` asks it again).

## Corpus

`corpus/` holds workbooks made by Excel from `excelqa/recipes.py`: formats, borders and merges,
conditional formats, validation, tables, names, charts, images and shapes, notes and comments,
links, pivot tables, slicers, sparklines, filters, printing, protection, outlines, several sheets,
dynamic and matrix formulas, external links, macros, dates from 1904, rich text, Arabic and emoji.
The big ones (functions, many rows) are made when needed and not committed. The content is
fictional, and authors, dates and paths are taken out.

## Excel

Always a new hidden Excel, never one that was already open: the process is noted in `.work` with its
time of creation and only that one is closed, also when the script is cut, for example by a time
limit: a guard waits for the script to end. Open files with `excel.open`; one opened in another way
from outside the repository is taken for the user's, shown and left open.

Excel keeps many options for the user of the PC: AutoCorrect (`AutoFillFormulasInLists` too),
separators, calculation, default format, add-ins. They are not touched. When a test needs one, it is
read first and put back in a `finally` (`excel.remembered(…)` does it). A script that is cut does not
get there, so such a script has no time limit. The separators and the language are never changed.
