# Sheetlight against Excel

Found with [`tools/excel-qa`](../../../../tools/excel-qa/README.md) (Excel 16.0, build 20625) on 29
workbooks made by Excel, 600 formulas, 1,900 formatted cells and the CSV files of `tests/corpus`.
Last run: 25 December 2026.

| Check | Result |
|---|---|
| Open and save without edits | 29 of 29 workbooks the same, and CSV files byte for byte |
| 25 kinds of edits against the same ones in Excel | 432 pairs, none repaired or refused by Excel: 300 the same, 82 with the differences below (12 are only the address of a linked file), 40 that Excel does not allow, 10 that Sheetlight refuses with a message |
| Results of formulas | 585 of 602 in `30-functions` and 4,156 of 4,267 in `31-edge-cases`. Half of the rest is not a fault: the Excel of the tests does not have `TEXTSPLIT` and the like |
| What cells show | every cell written down from Excel, except one odd format and the short Spanish names of months and days, which depend on Windows |

## Corrected

Most serious first. Each one has a test.

| Problem | Where it was seen | Cause |
|---|---|---|
| **Saving lost whatever the engine does not know**: pivot tables, slicers, sparklines, rich text, protection, printing, macros, names of styles… | nearly every workbook | The file was written again from the engine. Now the original is patched, and what was not edited stays as it was |
| **Every saved CSV was encoded twice**: accents turned into `?` (Windows-1252), unreadable UTF-16, a second mark at the start of UTF-8 | all the CSV files | The store encoded, and then the actor did it again |
| **Codes kept as text turned into numbers** (`08001` → 8001) when sorting, copying, filling or inserting | 01, `clientes_inventario` | The cells were typed again without saying they were texts |
| Wrong results after sorting or copying rows of a table (`[@Price]` stayed on the old row) | 06 | The engine makes the reference absolute |
| `.xls` formulas that read other sheets took the wrong cells | `nominas_legacy.xls` | A bug of calamine 0.36 |
| Ranges that lost an edge turned into `#REF!` | 07, 26 | The engine moves references one by one |
| Files that Excel had to repair or could not open after deleting a sheet or columns | 04, 05, 26 | Rules that named what no longer exists |
| Pasting transposed left the references of formulas as they were | — | Not done |
| `#VALUE!` in place of dates such as `15 de marzo de 2023`, and `€9.360,00` for `9.360,00 €` | 01, 26, `presupuesto_familiar` | The formatter of the engine. Sheetlight has its own now |
| Times and cents rounded down (`11:29` for `11:30`) | `horario_calendario` | The binary number was rounded, not the 15 digits |
| Notes lost their format and conversations when their row moved | 10 | They were written again |
| E-mail addresses turned blue and underlined when inserting a row | `clientes_inventario` | The cell was typed again |
| A number typed in a cell of dates was saved as a date before 1904 | 24 | Only the dates typed were counted as the engine does |
| In the file, the copy of a sheet went on using the names of the first one | 31 | Names of the workbook were not copied, and in the app they were |
| New rows were left out of the group of the row above | 18 | They were written without their level |

The faults that the independent review found are in [`docs/sheetlight/REVIEW.md`](../../../../docs/sheetlight/REVIEW.md), each one with its answer.

## Open: results

The engine is our copy of IronCalc, with 14 corrections ([`IRONCALC.md`](../../../../docs/sheetlight/IRONCALC.md)).
The document warns when it is opened if a formula does not give the result that Excel saved; the
formula is kept, and Excel calculates it again.

**Another value, without an error.** That warning tells in a file. A formula typed here has nothing to compare
with: there is a notice for logical values and errors as text in `COUNTIF` and the like, names of months,
`VALUE` and `DATEVALUE` of a text written in the formula, `BESSELJ` and `CELL("address")`
(`engine/workbook/doubtful.rs`), and none for the rest. How a user would notice:

| Importance | Formula | How it is noticed |
|---|---|---|
| High | A logical value as text, in Spanish: `COUNTIF(A:A,"VERDADERO")`, `SUMIF` and the like | It counts 0 where Excel in Spanish counts them, and the other way round with `"TRUE"`. `COUNTIF(A:A,TRUE)` is right |
| Medium | A logical value joined to a text: `A1&""`, `CONCATENATE` | `TRUE` is read in the middle of a Spanish sentence, and comparing it with `"VERDADERO"` fails |
| Medium | Numbers and dates as text where Windows uses the decimal comma or puts the day first: `VALUE("1,234")`, `1.5&""`, `DATEVALUE("3/4/2024")` | 1234 for 1.234, `1.5` for `1,5`, 4 March for 3 April. The formulas always follow the way of the USA. By reading: the Windows of the tests has it too, and gives the same |
| Medium | Names of months in `TEXT(A1,"mmmm")`, where Windows is in Spanish | `February` for `febrero`. By reading, as above |
| Low | `LEN`, `MID`, `REPLACE` of a text with emoji | The length is 1 less for each emoji: a limit of characters checked with `LEN` lets through what Excel does not |
| Low | `BESSELJ` | From the seventh digit on. `XIRR` from the eighth, `BESSELY` from the ninth, and `RATE`, `IMCOT`, `IMSEC`, `IMTAN` in what is already 0 or in the last one |
| Low | `=(1.1-1-0.1)`, with parentheses around all of it | 0 for 8.3E-17: better here. It is seen only in a comparison such as `=(…)=0` in another cell |
| Low | `COUNTIF(A:A,"#N/A")` or with another error as text | Here it counts the errors. Excel in Spanish wants `"#N/D"`, which counts 0 here |
| Low | `SUMPRODUCT` of one empty cell | 0 for `#VALUE!` |
| Low | `DATEVALUE("22/08/2024")` where the month goes first | A date for `#VALUE!` |
| Low | A range and an array together in an old array formula: `VLOOKUP(A1:A5,…,{2,3},FALSE)` | More values than in Excel, so a sum of them is higher |
| Low | `CELL("address")` of another sheet, `CELL("type")` in Spanish | The name of the workbook inside the address; `l` for `r` |

**With an error**, so nobody is misled:

| Importance | Formulas |
|---|---|
| High | Not known: `GETPIVOTDATA`, `BAHTTEXT`, `A1#` |
| High | Not read: references to several sheets (`SUM(Jan:Dec!A1)`), and to other workbooks (their last value is not used) |
| Medium | `FORECAST.ETS`; `INDIRECT` with `F1C1`; `TEXT` with the years in Spanish (`"dd/mm/aaaa"`); `RANDBETWEEN` with arrays; `IF("VERDADERO",…)` |

`LAMBDA`, `MAP`, `VSTACK` and the like could not be compared, because this Excel does not have them.

## Open: saving after an edit

| Importance | Difference | Workbook |
|---|---|---|
| Medium | A duplicated sheet does not take its slicers, which is said, nor a copy of its pivot table | 07, 12, 13, 27 |
| High | Conditional formats of cells copied or filled are not saved, and copied bars and icons are not shown | rules of the app tests |
| Medium | Deleting a column of a table turns the formulas that named it into ordinary references | 06 |
| Low | In a workbook that counts from 1904, a plain number of 1,462 or more typed in a cell of dates is taken as one that counts from 1900. Dates typed as dates and smaller numbers are right | 24 |
| Low | New rows do not extend sparklines | 14 |
| Low | Editing one CSV cell writes the whole file: numbers lose the zeros at the end (`1,50` → `1,5`) and unneeded quotes go, as in Excel | CSV |
| Low | Sorting does not leave the mark of the order in the file | 06, 10, 25, 26 |
| Low | Some cells of a table, of a pivot table or of half a merged cell are not shifted, and one cell is not pasted over whole columns. A message says so. Excel does some of them | 03, 06, 12, 13, 31 |
| Low | Cells cut or shifted: data bars lost when they go to another sheet, drawings that stay in their place, the look of the table that Excel leaves in cells taken out of it | 06, 09, 23, 26, 31 |
| Low | Rows hidden by a filter do not move the drawings that are under them | 13 |
| None | Active sheet after moving one, heights that Excel works out again, numbers inside pivot caches, order of links | several |

## Open: the rest

- After renaming a header of a table, formulas typed with the new name need the file to be saved and opened again.
- A CSV that becomes a workbook (a formula, a format) loses its undo history.
- After the app ends badly, what was being typed in a cell and the undo history are not recovered.
- Filling does not go on with ordinals (`1er`, `9no`).
- HTML from a program that is not Excel does not say which cells are merged when their text only overflows: they are
  taken as not merged.

## Open: what is shown


- Pictures are shown where they are, turned and cropped. Shapes, text boxes, grouped or linked pictures and
  EMF, WMF and TIFF ones are kept but not shown.

- The style of tables (`Table Style Medium 9` and the others) is kept but not shown: they are seen without their colours.
- `.xls` files: only the formats of dates are read, not the other formats nor colours. The document
  says so, and the original is left alone because it is saved apart as `.xlsx`.
- `=INDEX(…)` in old workbooks appears as `=@INDEX(…)`, and the engine drops parentheses that are not
  needed.
- `718,8 - 59,9*12` shows `-0,00 €`, where Excel gives 0.
- `* ` in a format does not fill the cell, so the currency of an accounting format stays next to the
  number.

## Warned before saving

Saving as `.xlsx` loses nothing that was found. The document says when it opens that a formula gives
another result, or that an `.xls` comes without formats or with fixed values. Saving a workbook as
CSV reports what is lost.

## Not checked

Workbooks with a password, `.xlsb`, `.ods`, files really made by other programs (Google Sheets,
LibreOffice; four written by hand with what they leave out open), Power Query, data models, and running the macros that are kept.
