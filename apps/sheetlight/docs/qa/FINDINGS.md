# Sheetlight against Excel

Found with [`tools/excel-qa`](../../../../tools/excel-qa/README.md) (Excel 16.0, build 20625) on 33
workbooks made by Excel, 4,869 formulas, 1,915 formatted cells, 265 data bars, 193 icons and the CSV files of `tests/corpus`.
Last run: 25 December 2026.

| Check | Result |
|---|---|
| Open and save without edits | 33 of 33 workbooks the same, and CSV files byte for byte |
| 28 kinds of edits against the same ones in Excel | 505 pairs, none repaired by Excel: 351 the same, 99 with the differences below (13 are of the workbook with linked files, nearly all only its address), 43 that Excel does not allow, 12 that only Sheetlight refuses, with a message |
| Results of formulas | 585 of 602 in `30-functions` and 4,156 of 4,267 in `31-edge-cases`. Half of the rest is not a fault: the Excel of the tests does not have `TEXTSPLIT` and the like |
| What cells show | 1,915 cells with 147 formats, the ones that follow Windows (14 and 22) included. Not compared: `0;[<-5]"muy"0;"z"0`, and the short Spanish names of months and days, which depend on Windows. Of the formats that fill with a character (`* `, `0*-`), only that they say the same |
| Data bars and icons | where Excel draws the 265 bars, and which of the 193 icons it puts |
| Conditional formats of a file | the 97 rules of `36-rules` mark the cells that Excel marks, with the same colours (in a scale, up to one unit of 255 apart) |
| Conditional formats made here | every kind of the panel, in a new workbook, in one with macros and in six of the corpus: Excel opens them without repairing, with the same rules, kinds, cells and order, and shows the same |
| Copied rules | 32 ways of copying, filling and clearing, with the rules and validations that Excel leaves |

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
| Dates that the file keeps as text (`t="d"`, `2027-01-01T00:00:00.000Z`) were `#N/IMPL`, and an `IFERROR` that read them gave 0 | a workbook of forecasts | The engine did not read that kind of cell. A time zone (`+02:00`) or a day that does not exist, for which Excel does not open the file, is `#VALUE!` |
| Times and cents rounded down (`11:29` for `11:30`) | `horario_calendario` | The binary number was rounded, not the 15 digits |
| Notes lost their format and conversations when their row moved | 10 | They were written again |
| E-mail addresses turned blue and underlined when inserting a row | `clientes_inventario` | The cell was typed again |
| A number typed in a cell of dates was saved as a date before 1904 | 24 | Only the dates typed were counted as the engine does |
| In the file, the copy of a sheet went on using the names of the first one | 31 | Names of the workbook were not copied, and in the app they were |
| New rows were left out of the group of the row above | 18 | They were written without their level |

Found by the [review of the beta](../../../../docs/sheetlight/REVIEW-BETA.md), after the first beta. The first five left something false without a word:

| Problem | Cause |
|---|---|
| **B1.** Amounts typed with the keypad were falsified: `12.5` was 12 May, `1.250` was 1250 | Nobody looked at which key it was. It writes the decimal mark of the region |
| **B2.** `SUBTOTAL(9,…)` counted the rows that a filter set here hides, and that value was saved | The engine took them as hidden by hand |
| **B3.** Dates with the default format of Excel (14, and 22 with the time) were shown with the month first | They were read as fixed codes. In Excel they follow Windows |
| **B4.** Formulas that name a whole table: `Tabla1[]` of a file gave `#NAME?`, and `ROWS(Tabla1)` typed here gave `#¿NOMBRE?` in Excel | The engine did not read the brackets, and they were not written |
| **B6.** Ends of month went on by 28 days when filling | It asked for the same day in all of them |
| **B5.** Copying to another workbook turned formulas into values without a word | Now they go as formulas when they only refer to their own sheet and those cells. When they do not, a notice says how many arrived as values |
| **B7.** Data validation was kept but not applied | What is typed is checked as Excel does, with its lists and messages |
| **B8.** Rows typed or pasted under a table stayed out of it | The table grows, with its formats, rules and calculated columns |
| **B9.** Formulas in Spanish were refused, or saved as `#NAME?` | They are read and shown as in Excel in Spanish. The file has them in English |
| **B10.** Light fills could not be read in the dark theme | The text is dark or light by what is under it |
| Data bars and icons were kept but not drawn | They are drawn as Excel does |
| Conditional formats and validations of the cells copied, filled or painted were lost when saving | They only followed what moves. Now each way of copying leaves the rules that Excel leaves |
| Rules did not go with the cells that move when others are deleted, and a rule without a format of its own painted with the first one of the workbook | The place of rules was worked out as that of references |
| Editing one cell of a CSV filled its short lines with separators | Every line was written with the width of the longest |
| The styles of tables were kept but not shown | The 60 of Excel and those of the workbook are drawn, compared cell by cell with its PDFs |
| Columns without a width of their own were narrower than in Excel: 64 px instead of 80 in every file of the Spanish Excel | `baseColWidth` and `defaultColWidth` were not read |
| Cells made bold by a rule were also shown in italics | `<i val="0"/>` was read as an italic |
| Looking at another sheet asked to save; a workbook could be saved as `.xls` with another kind inside; formulas with names or `INDEX` had an `@` that Excel does not show | — |
| **Sorting from a cell took rows apart**: other lists, titles and totals of the sheet were moved with the list | Review of beta 2 (S1) | The whole used range was sorted. The list around a cell is now worked out as Excel does, in one place for sorting, filters and charts, and what was taken as a header is said |
| **Sorting one column left the others where they were** | Review of beta 2 (S2) | It was not asked. Now it is, as in Excel, and a table is never sorted by a part |
| "Replace all" never worked | Review of beta 2 (H1) | Its limit did not fit in the number that the engine expects |
| Rows with automatic height had the usual one, on the screen and in print, so only the last line of a wrapped text was read | Review of beta 3 (E1) | The height of the file is used, and rows without any get the one that Excel gives |
| A sheet with the rest of its columns hidden (`defaultColWidth="0"`) showed them and could not be printed | Review of beta 3 (G2) | They are hidden |
| **Excel did not open the file** after deleting all the cells of a group of sparklines, after adding a chart to a package that names its `.rels` one by one, or after duplicating a sheet with cells of an XML map | Review of beta 3 (G3, G4, G5) | The group goes with them, the new `.rels` have a type, and that part is not copied |
| A workbook with icons could not be printed, and a centred text that went out of the last column was cut | Review of beta 3 (E2, E3) | Icons are drawn in the paper, and the text is part of what is printed |
| The date, the name of the file, `tauri.localhost` and the number of the page were printed over and under a sheet whose paper was not that of the printer | The first days of use of Doclight, which had the same | The print window of WebView2 adds them unless its box *Headers and footers* is clear. It now is at each start |
| F5 under a question left an empty workbook in the place of the one that was open, and nothing was offered until the next start. A page whose process died or hung left a window that did not work and could not be closed | Trying the keys of the browser in the four apps, before 1.1.0-beta.10 | The browser has no keys of its own, a page that dies loads again, and any page that starts lets the engine go of the workbooks of the last one, after a copy of what was not saved. A window whose page hangs closes at the second try, and the copies stay |
| A row did not grow with a large font chosen before typing, nor with Alt+Enter, and one that grew here was not taller in Excel | Review of beta 5 (E1) | The engine set a height of its own as if by hand. Now it sets none, and a row that was edited is saved without the old one |

Found when conditional formats began to be made here:

| Problem | Cause |
|---|---|
| Some rules of a file marked other cells than in Excel | The engine worked them out. Now `conditional.rs` does, from the XML of the sheet |
| A rule of several areas looked at other cells when its first area was not the one of the corner | Its formula is relative to the corner of all of them, measured in Excel. That of a validation, to its first area |
| Excel did not open a workbook with a union, an intersection or a text of more than 255 characters in a rule | A rule takes less than a cell. `qa.ps1 refused` asked Excel for 130 formulas in the nine places of a rule, and `rule_limits.rs` refuses what it does not open |
| In a workbook that counts from 1904, the dates of the rules marked other cells and were saved four years later | Only the dates of the cells were moved. Now a number of a rule is moved with the cells that it is compared with |
| `1.000`, `10,5` and `15/6/2026` were read in a rule as Windows writes them, not as chosen in the options | The engine read them. Now the page does, as those of the cells, and gives the engine a value that is the same in every region |
| 0 or 2.7 in "How many" made a rule of 1 or 3 | The field corrected it alone. Now it says what it has to be |

Found after beta 8, the first one while sending the corrections of the engine to its authors, and the other by a test of the real program that failed now and then:

| Problem | Cause |
|---|---|
| **A minus before a product in parentheses gave another result**: `=C1/-(A1*B1)` and `=(-(A1*B1))^2`, on opening a file of Excel, and those typed here once they were saved, moved, or rows were inserted before them | The engine writes each formula to keep it and reads it again, and it wrote `=C1/-A1*B1`. A test nests now every operator in every other one |
| A small CSV said *Loading* at the bottom for ever, almost always when it was opened in a window that was already there | It ended loading before its tab was there to hear it. The last thing said is kept now until the tab comes, also when it is that the file could not be read |

The last four of the table before this one were found by the [review of beta 8](../../../../docs/sheetlight/REVIEW-BETA8.md). The faults that the first independent review found are in [`docs/sheetlight/REVIEW.md`](../../../../docs/sheetlight/REVIEW.md), each one with its answer.

## Open: results

The engine is our copy of IronCalc, with 21 corrections ([`IRONCALC.md`](../../../../docs/sheetlight/IRONCALC.md)).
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
| Medium | Deleting a column of a table turns the formulas that named it into ordinary references | 06 |
| Low | In a workbook that counts from 1904, a plain number of 1,462 or more typed in a cell of dates is taken as one that counts from 1900. Dates typed as dates and smaller numbers are right | 24 |
| Low | New rows do not extend sparklines | 14 |
| Low | Editing one CSV cell writes the whole file: numbers lose the zeros at the end (`1,50` → `1,5`) and unneeded quotes go, as in Excel | CSV |
| Low | Sorting does not leave the mark of the order in the file | 06, 10, 25, 26 |
| Low | Some cells of a table, of a pivot table or of half a merged cell are not shifted, and one cell is not pasted over whole columns. A message says so. Excel does some of them | 03, 06, 12, 13, 31 |
| Low | Deleting cells in the middle of a rule: the ones that take their place have it here, and in Excel not always. Two rules that say the same in cells side by side are joined by Excel when it saves, and here not: they look the same | 26, 35 |
| Low | Rules copied to another workbook: those that name another sheet stay behind, and the names of the workbook do not go with the ones that use them | — |
| Low | A colour scale, bar or icon with a limit that is a formula (`$B$1`): inserting or deleting before that cell does not change the limit in the file | — |
| Low | Cells cut or shifted: drawings that stay in their place, the look of the table that Excel leaves in cells taken out of it | 06, 09, 23, 26, 31 |
| Low | Rows hidden by a filter do not move the drawings that are under them | 13 |
| None | Active sheet after moving one, heights that Excel works out again, numbers inside pivot caches, order of links | several |

## Open: the rest

- After renaming a header of a table, formulas typed with the new name need the file to be saved and opened again.
- A CSV that becomes a workbook (a formula, a format) loses its undo history.
- After the app ends badly, what was being typed in a cell and the undo history are not recovered.
- Filling does not go on with ordinals (`1er`, `9no`).
- HTML from a program that is not Excel does not say which cells are merged when their text only overflows: they are
  taken as not merged.

- Lists and Alt+= are those of Excel in the 215 cases of `tests/lists.rs` and `tests/keys.rs`, but for these, on purpose. A
  table is a list of its own, and what is beside it is not sorted with it. Totals in a column with numbers above and
  at the left are of the left ones. Totals side by side add the same rows, also when the first column has a gap. With
  whole columns, the total goes under the data and not in the last row.

## Open: what is shown

- Pictures are shown where they are, turned and cropped. Shapes, text boxes, grouped or linked pictures and
  EMF, WMF and TIFF ones are kept but not shown.
- The styles of tables are shown; those of pivot tables are kept but not shown. The style of a table cannot be changed.
- `.xls` files: only the formats of dates are read, not the other formats nor colours. The document
  says so, and the original is left alone because it is saved apart as `.xlsx`.
- The engine drops parentheses that are not needed, and shows an `@` that Excel does not in `INFO` and in a
  `WEEKNUM` of several cells inside another function.
- A bar with one of the 64 old colours by its number (`indexed`) is drawn with the usual colour of its kind.
- A format written by hand with the same code as the format 14 or 22 (`mm-dd-yy`, `m/d/yy h:mm`) and a number of
  its own is shown as those two, by the order of Windows. Excel shows it as it is written.
- `718,8 - 59,9*12` shows `-0,00 €`, where Excel gives 0.
- `* ` in a format does not fill the cell, so the currency of an accounting format stays next to the
  number.
- A row grows with its largest letter and its wrapped texts, not with a rotated text nor with a word longer than
  its cell, which Excel breaks. It is fitted again when a column changes its width, and in Excel it is not.
- The rows with something edited are saved without a height, unless it was set by hand, and Excel fits them when it
  opens the file. The others keep what the file said, also the ones that grow here with a narrower column.
- A wrapped text that does not fit in its merged cell shows its last line, where Excel shows the first.

## Open: what is printed

The app prints and makes PDFs with the setup of the file (`src/print/README.md`). Its pages and breaks
are those of the PDF of Excel in 24 workbooks made for it and in the corpus, except for these:

- A fit to 2 by 2 pages can differ in one row, because the percentage is 76 where Excel takes 74 or 75.
- Texts in a font that is not in Windows, such as Aptos Narrow, are written with Calibri, which is wider: a text
  that goes out of its cell can end one page later.
- What is not shown on the screen is not printed either (shapes, slicers, sheets that are only a chart, some kinds of
  chart), nor the pages that only had that. Notes at the end and pictures in headers are left out too.
- Theme colours in headers and footers are black. A print has 1,000 pages at most.

## Warned before saving

Saving as `.xlsx` loses nothing that was found. The document says when it opens that a formula gives
another result, or that an `.xls` comes without formats or with fixed values. Saving a workbook as
CSV reports what is lost.

## Not checked

Workbooks with a password, `.xlsb`, `.ods`, files really made by other programs (Google Sheets,
LibreOffice; four written by hand with what they leave out open), Power Query, data models, and running the macros that are kept.
