# Sheetlight 1.1.0-beta.8, independent review

27 December 2026, by who had not written any of it, on the exe of commit 830e5e1. It looks at what is new, the panel that makes, changes, orders and deletes conditional formats.
Each fault was seen twice, and what is saved was opened in a hidden Excel.

**Deliver after fixing the five below. All are fixed in the beta 8 that is given**, each with its test.

## Faults, and what was done

| | Fault | Now |
|---|---|---|
| 1, grave | A rule with a union or an intersection of cells made a workbook that Excel does not open | Excel was asked for 130 formulas in the nine places where a rule takes one (`qa.ps1 refused`). What it does not open is said where it is written, and is not accepted |
| 2, grave | The same with a text of more than 255 characters | The same |
| 3, grave | In a workbook that counts from 1904, the date of a new rule was saved four years later, and the rules that it already had marked other cells | The dates of a rule are moved as those of the cells, when it is read, painted and saved |
| 4, grave | The values were read as Windows writes them and not as chosen in the options. With Spanish chosen on a Windows in English, `1.000` was 1, and `10,5` and `15/6/2026` were texts | The page reads them, as it does in a cell, and gives the engine a value that is the same in every region |
| 5 | "How many" with 0, 2000 or 2.7 made another rule without saying it | It says what it has to be |

## Known limits that it found

- "Between" says that the minimum is above the maximum only with plain numbers. It does no harm, Excel and Sheetlight take them in either order.
- A sheet that does not exist is accepted in a formula, as in a cell, and Excel shows it as `#REF!`.
- Going to another sheet with a rule half written drops it without a word, and accepting a rule without changing it is a step of undo that does nothing.
- In a window 1,280 wide the new button sends two others of the bar to "More tools".

## Looked at, and well

- Undo and redo through making, changing, ordering and deleting rules, rows and columns. The list is the same at every step, and the rules that are undone are byte for byte those of the file.
- One rule changed among 73. The others, those of the other sheets and the rest of the sheet keep their bytes.
- A workbook with macros, one that can only be read, one that is open in Excel, and the recovery after killing the app.
- Renaming, copying and deleting a sheet that a rule names, cells that are cut, merged cells, tables, filters, frozen panes, the preview of printing.
- 100,000 rows with two rules on the whole column. Typing and moving are as quick as before.
- The panel in dark, in English and at 640 x 480.

## Not looked at

Contrast was judged by eye. The limits of scales and bars were opened in Excel but not compared cell by cell. Nobody else has looked at the corrections, they have their tests.
