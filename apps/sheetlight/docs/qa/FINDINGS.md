# Sheetlight against Excel

Found with [`tools/excel-qa`](../../../../tools/excel-qa/README.md) (Excel 16.0, build 20625) on 28
workbooks made by Excel, 600 formulas, 1,900 formatted cells and the CSV files of `tests/corpus`.
Last run: 25 December 2026.

| Check | Result |
|---|---|
| Open and save without edits | 28 of 28 workbooks the same, and CSV files byte for byte |
| Eleven kinds of edits against the same ones in Excel | 223 pairs, none repaired or refused by Excel; 154 the same, 50 with the small differences below, 16 that Excel does not allow, 3 with nothing to compare |
| Results of formulas | 574 of 602 in `30-functions` and 3,815 of 4,267 in `31-edge-cases`; the corrections prepared for the engine bring them to 585 and 4,156 (see [`IRONCALC.md`](../../../../docs/sheetlight/IRONCALC.md)) |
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

## Open: results

IronCalc works these out differently. The document warns when it is opened if a formula does not
give the result that Excel saved; the formula is kept, and Excel calculates it again. Most of them are
corrected already in our copy of the engine, which Sheetlight does not use until it is published;
what will still differ then is in [`IRONCALC.md`](../../../../docs/sheetlight/IRONCALC.md).

| Importance | Formulas |
|---|---|
| High | `COUNTIF` with `<>text`, which leaves out blank cells; `SUMPRODUCT(1/COUNTIF(…))`; `MIN(IF(…))` with empty cells; `MATCH` with −1 on data out of order |
| High | Not known: `GETPIVOTDATA`, `BAHTTEXT`, `A1#` |
| High | Not read: references to several sheets (`SUM(Jan:Dec!A1)`), to other workbooks (their last value is not used) |
| Medium | `STDEVA`, `VARA`, `STDEVPA`, `VARPA` with logical values; `VALUE("16:48")`; `DATEDIF` with `"yd"`; `SHEET(ref)`; `TEXT` with `# ?/?`, `@@` or a language; `TRUE` joined to a text gives `TRUE` and not `VERDADERO` |
| Medium | `FORECAST.ETS`, `CELL("address")`; `INDIRECT` with `F1C1` |
| Low | `LEN` with emoji; the last digits of `BESSELJ`, `BESSELY`, `XIRR`, `IM…` |

`LAMBDA`, `MAP`, `VSTACK` and the like could not be compared, because this Excel does not have them.

## Open: saving after an edit

| Importance | Difference | Workbook |
|---|---|---|
| Medium | A duplicated sheet does not take its slicers, nor its names of sheet, nor a copy of its pivot table | 07, 12, 13, 27 |
| Medium | Deleting a column of a table turns the formulas that named it into ordinary references | 06 |
| Medium | In a workbook that counts from 1904, a plain number typed in a cell of dates is saved as a date before 1904. Dates typed as dates are right | 24 |
| Low | New rows do not join the group of the ones around them, nor extend sparklines | 14, 18 |
| Low | Editing one CSV cell writes the whole file: numbers lose the zeros at the end (`1,50` → `1,5`) and unneeded quotes go, as in Excel | CSV |
| Low | Sorting does not leave the mark of the order in the file | 06, 10, 25, 26 |
| None | Active sheet after moving one, heights that Excel works out again, numbers inside pivot caches, order of links | several |

## Open: what is shown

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

Workbooks with a password, `.xlsb`, `.ods`, files made by other programs (Google Sheets,
LibreOffice), Power Query, data models, and running the macros that are kept.
