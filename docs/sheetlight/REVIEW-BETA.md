# Independent review of Sheetlight Beta 1.1.0-beta.1

25 December 2026. Exe reviewed: `sheetlight-beta.exe`, SHA-256 `10a01429…6527c`, commit `1fa31df`. Paths are relative to `apps/sheetlight`.
Made with workbooks written by Excel for this review (budget, invoices, stock, report, bank CSV), edited in the real exe with key and
mouse events, saved, and opened again in a private Excel 16.0.

**Verdict: not yet for real files.** Saving is solid and the 15 old findings are closed as far as they could be tried, but four everyday
things still show or save something false: amounts typed with the numeric keypad, subtotals of a filtered list, dates with the default format of Excel, and
formulas that name a whole table. None of them says anything, except the last one in files.

"Confirmed" means seen in the exe, and in Excel where a value of Excel is given.

## Serious

### B1. Amounts typed with the numeric keypad are falsified. Confirmed

| Keys on the keypad | Excel, region of this PC (en-US) | Sheetlight |
|---|---|---|
| `12.5` | 12.5 | 12 May (46154) |
| `1.250` | 1.25 | 1250 |
| `9.99` | 9.99 | the text `9.99`, which sums skip |
| `1234.5` | 1234.5 | the text `1234.5` |

`=SUM` of those four gives 47404 instead of 1258.24.
- Where Windows uses the decimal comma, Excel is known to write a comma with this key. That was not measured, because Excel keeps its separators in
  the settings of the user. Sheetlight ignores the region, so it does the same in both.
- Cause: nobody looks at `code === "NumpadDecimal"` (`src/grid/input/keyboard.ts`, `isTypingKey`; `src/editor/EditorTextarea.tsx`), and
  `DEFAULT_LOCALE` is always es-ES (`src/lib/locale.ts:87`).
- Fix: that key writes a comma in a value and a point inside a formula, in the grid, the cell and the formula bar. Test it with key events.

**Corrected.** The key writes the decimal mark of the region (`src/lib/keypad.ts`): in the grid, the cell, the formula bar and every field where
numbers are written or looked for. In a formula too, because its marks are those of the region now (B9). Without NumLock it still deletes. The
region comes from Windows, as in Excel, or is chosen in the settings ("Formato de números y fechas"): marks, dates and separators of formulas and CSV.
Test: `B1 …` and `the region of Windows …` in `src-tauri/tests/app/typing.mjs`, with the key as "." and as ",", and with both regions.

### B2. SUBTOTAL counts the rows that a filter set in Sheetlight hides. Confirmed

Stock list, filter Familia by "Fresco": `=SUBTOTAL(9,H2:H31)` stays at 16.592,75. Excel gives 5.092,25. In a table, 24.490,11 for 4.822,05.
The wrong value is also the one saved in the file; Excel corrects it on opening, other readers do not.
- `SUBTOTAL(101…111)` is right, and so are files that come already filtered from Excel. The tests do not filter first, so they do not see it.
- Cause: `op_filter_column` and `op_filter_table` (`src-tauri/src/engine/workbook/filter.rs:105`, `:129`) hide the rows but do not tell the engine
  that a filter did it. It takes them as hidden by hand (`cell_hidden_status`, `base/src/functions/subtotal.rs:205` of the engine).
- Fix: keep the filter of the engine (`auto_filter`, `has_filters`) up to date in `apply_filter`, also in undo, and calculate again.

**Corrected.** The rows that a filter hides are told to the engine as such, also in undo.

### B3. Dates with the default format of Excel are shown with the month first. Confirmed

Excel gives number format 14 to every date typed in it. 3 April 2026 is shown as `04-03-26`, which reads as 4 March, while the formula bar says
`03/04/2026`. Typing `05/04/2026` in such a cell shows `04-05-26`. Format 22 (date and time) shows 4 March as `3/4/26 18:00`. `=TODAY()` and
`=DATE(2026,4,3)` typed here show `12/25/2026` and `4/3/2026`, next to typed dates that go day first. The stored value is right.
- Cause: 14 and 22 are read as the fixed codes `mm-dd-yy` and `m/d/yy h:mm` (`base/src/number_format.rs:30`, `:38` of the engine). In Excel they follow
  the region. The list of `tools/excel-qa/excelqa/display.py` has neither.
- Fix: show 14 as `dd/mm/yyyy` and 22 as `dd/mm/yyyy h:mm`, saving the same number of format, and give 14 to the dates of formulas.

**Corrected.** Formats 14 and 22 follow the region of Windows, as in Excel, and the file keeps the same number of format.

### B4. Formulas that name a whole table. Confirmed

- Typed here: `=VLOOKUP("b",Tabla1,3,FALSE)` gives 2,5, but Excel opens the saved file with `#¿NOMBRE?` until the cell is entered again.
  The same with `ROWS(Tabla1)`. Excel writes `Tabla1[]` in the file, and Sheetlight writes `Tabla1`.
- From a file: `Tabla1[]` gives `#NAME?` here. The warning on opening tells it, and the formula is kept. Inside `IFERROR` it becomes a plain 0.
  Looking up in a table by its name is common: 40 formulas of the test invoices.
- Fix: read `Name[]` as the data of the table (`base/src/expressions/lexer/structured_references.rs`), and write the brackets when saving.

**Corrected.** `Tabla1[]` is read, and the brackets are written when saving.

## High

### B5. Copying to another workbook turns formulas into values. Confirmed
`=B3*2` copied to another tab arrives as 1400, without a word. Excel pastes the formula. FINDINGS does not tell it.
- Cause: `same_doc` in `src-tauri/src/engine/workbook/paste.rs:195`.
- Fix: paste formulas that only refer to their own sheet. For the rest, say that values were pasted.

**Corrected.** They go as formulas when they only refer to their own sheet and those cells. When they do not, a notice says how many arrived as values.

### B6. Filling dates at the end of the month goes wrong. Confirmed
31/01/2026 and 28/02/2026, dragged: 28/03, 25/04, 23/05, 20/06. Excel: 31/03, 30/04, 31/05, 30/06.
- Cause: `month_step` (`src-tauri/src/engine/workbook/fill.rs:253`) asks for the same day in all of them, so it counts 28 days.
- Fix: when all of them are the last day of their month, go on with ends of month.

**Corrected.** Ends of month go on with ends of month.

### B7. Data validation is not applied, and nobody says so. Confirmed
"Inventada" in a list cell, `abc` and `-5` in whole numbers from 0, `123` where 13 characters are asked: all accepted. Excel refuses them. There is no list
to choose from either. The rule is kept in the file. FINDINGS does not tell it.
- Fix: check what is typed. Until then, say it on opening and in FINDINGS.

**Corrected in the interface.** Arrow in the active cell, Alt+Down, keyboard and mouse in the list, the message next to the cell, and the three kinds
of refusal of Excel (`src/shell/CellRule.tsx`, `BreachDialog` in `src/editor/EditorPopups.tsx`). What a rule accepts is said by the engine
(`rules.rs`). Test: `B7 …` in `src-tauri/tests/app/rules.mjs`.

### B8. Rows typed under a table stay out of it. Confirmed
Typed below the last row of `Clientes`, the saved table is still `$A$1:$C$7`. Excel makes it grow while typing, so here sums and lookups by the name of the
table skip the new rows. Inserting a row inside is right, calculated columns included.

**Corrected.** The table grows with what is typed or pasted under it, with its formats, rules and calculated columns.

### B9. Formulas in Spanish are not explained. Confirmed
`=SUMA(1;2)`, `=SUM(A1;A2)` and `=A1*1,21` are refused with "Hay un problema con esta fórmula". `=SUMA(A1:A2)`, `=SI(…)` and `=PROMEDIO(…)` are
accepted, give `#NAME?` and are saved so. `=SUM(A1*1,21)` gives another number, because the comma separates.
- Fix: the least is a message that says "function names in English, commas between arguments, point for decimals", and offers `SUM` for `SUMA`. The Spanish names
  are already in `src/editor/functions.ts`.

**Corrected, going further.** Formulas are typed and shown as Excel in Spanish does, `=SUMA(1;2)` or `=SUMA(1,2)` according to the region, with
`VERDADERO`, `#N/D` and `{1\2;3\4}`. The engine and the files stay in English (`src/editor/language.ts`). The 521 names come from Excel
(`qa.ps1 names`), and the translation is checked both ways with every formula of the corpora. English is understood where it can only be read that
way; the setting "Funciones" puts it back. What is not understood says which part it is and offers the likely name. "Buscar y reemplazar" looks in what
the formula bar shows. Test: `B9 …`, `tests/editor/language.test.ts`.

### B10. Light fills cannot be read in the dark theme. Confirmed
Text without a colour of its own is drawn white, also over light fills: rows marked by a conditional format (#FFCCCC), headers in light blue. Nothing in `src/grid`
looks at the fill. Fix: dark text over light fills.

**Corrected.** Text without a colour of its own is dark or light by what is under it: fills, conditional formats, table styles, colour scales and
data bars (`src/lib/contrast.ts`). `tests/unit/contrast.test.ts` measures the contrast, and `B10 …` looks at the pixels in both themes.

## Medium and low

| Level | Problem | State |
|---|---|---|
| Medium | Name box: `Resumen!B9` and Enter changes sheet, but the focus stays in the box, and what is typed next is lost. Always. `navigateTo` returns without `grid.focus()` (`src/editor/session.ts:818`) | Corrected, with 26 other ways out of a box, menu or dialog. Test: `after any box …` |
| Medium | Data bars and icon sets are kept but not drawn, and neither the app nor FINDINGS says so | Corrected: drawn as in pictures of Excel, the 20 icon sets included (`src/grid/render/marks.ts`) |
| Medium | A date typed in a column of normal width shows `#######`. Excel widens the column | Corrected with the rule measured in Excel: dates, amounts and formulas widen a column whose width nobody chose; a General number first gives decimals away. Undone with what was typed |
| Medium | `12.5` with the point of the main keyboard is 12 May, and `9.99` a text. In Spanish regions Excel does the same; with the region of this PC it reads numbers. It is a decision, but it is not told to the user | Corrected: it follows the region of Windows |
| Medium | `A1="VERDADERO"` is false and `A1&""` gives `TRUE`, without a notice. `COUNTIF(A:A,"VERDADERO")` gives 0 with one. FINDINGS has both | Confirmed |
| Low | The notice of `COUNTIF` also comes up with `COUNTIF(A:A,TRUE)`, which is right | Corrected |
| Low | "No se pudo guardar" stays on screen after the next save goes well, and notices pile up | Corrected. Test: `notices go …` |
| Low | In a cell with text format, `0012` is kept as it is, but the notice says that it was saved as a number | Corrected |
| Low | Looking at another sheet marks the workbook as unsaved, and closing asks. A habit of saying "No guardar" is dangerous | Corrected |
| Low | Save as `x.xls` or `x.txt` writes an `.xlsx` with that name; Excel warns of the extension. `.xlsm` and names without extension are right | Corrected: it says so and asks again with `.xlsx` |
| Low | `'007` is repeated when filling. Excel goes on with 008 | Corrected |
| Low | Editing one cell of a CSV with a short heading adds `;;;;` to the lines of the heading | Corrected |
| Low | Formulas with a name inside appear as `=@ROUND(…)`. Excel gets them right | Corrected |
| Low | `IRONCALC.md` had the name of a person, in a public repository. Corrected | By reading |

Found while correcting, and corrected: columns of a file were 5 px wider than in Excel, and those changed here 5 px narrower in it; `12,5%` got one decimal
and not two; `Alt+Down` or a click just after moving found the list of the cell before. Dates typed here, and amounts with the currency of the region,
were saved with the code of their format and not with its number, so Excel showed `03-04-26` for `3/4/2026`. A calculated column written by another
program did not go on in the new rows of its table.

## Old findings

| Finding | Now | How |
|---|---|---|
| S1 separators of CSV | Closed | Exe: comma and tab files, saved without and with edits |
| S2 whole thousands | Closed | Exe: `1.234` is 1234, and the text is kept |
| S3 row at the edge of a table with totals | Closed | Exe: first and last row, opened in Excel without repair |
| S4 filtered rows | Closed | Exe: Delete, copy, Ctrl+Enter, sort. But see B2 |
| S5 saving or closing while typing | Closed | Exe: Ctrl+S and closing the window |
| S6 changed by another program | Closed | Exe: asks, and Cancel keeps the other file |
| S7 CSV over the limit of rows | Closed | Exe: 1,048,701 lines, refuses to save over it |
| S8 shifted cells | Closed | Exe: `SUM(P1:P5)` to `P1:P4` and back |
| S9 cutting a named cell | Closed | Exe: `IVA` to another sheet, name and results right in Excel |
| H1 hostile files, recovery | Closed | Exe: 12 files, no fall, answers within 0.4 s. Killed with two documents unsaved: both offered and recovered |
| H2 `TODAY()` silenced the warning | Closed | Exe: file with `TODAY` and `NOW`, the other three are told |
| H3 typed formulas do not warn | Partly | Exe: it warns of `COUNTIF` with text. Not of `A1&""`, nor of B2 |
| H4 pasting from Excel | Not tried | It needs the clipboard of the user. Only their tests with files of Excel |
| H5 workbook saved as CSV | Closed | Exe: asks before, and stays unsaved |
| H6 saving over a file open in another tab | Not seen in the exe | The dialog of Windows to replace could not be answered. Their engine test covers it |

Tests by another way than the app: B2 is the case left. `qa.ps1 edit` sends operations to the engine, so it does not see the keys, the
focus nor the notices, and none of its edits is a fill, a copy between workbooks, or a formula calculated after filtering.

## Is FINDINGS honest?

What it lists is true: the differences found by these sessions in tables, formats and conditional formats are there and are minor. The full run of 432
pairs was not repeated. It is not complete, though. Missing: B1, B2, B3, B4 (typed), B5, B6, B7, B8, B10, bars and icons. Its line "what cells show: every cell" is wrong,
because the formats 14 and 22 were not in the list.

## What went well

- Four sessions by keyboard (58 steps), and the same steps in Excel: the same values and formulas except `#REF!` cells already known. Undoing all of it gives back the original,
  and doing it again gives the same. No file needed repair.
- Sorting, deleting rows, filling down and clearing in a table: right in Excel, and undone completely.
- 275 formulas with the usual functions and awkward cases: 273 the same. `XIRR` differs in the ninth digit, and `INDEX(…,0,2)` could not spill in this layout.
- Read-only file, file locked by another program, missing folder: a message, still unsaved, nothing left behind. Killed at 4 moments of saving
  60,000 rows: the file was always whole, the old one or the new one.
- Spanish values (`1.234,56`, `12,5%`, `03/04/2026`, `VERDADERO`), accents and AltGr. Both kinds of bank CSV.
- 820 and 1440 px, light and dark: nothing covers the edited cell, dialogs fit, Escape goes back to the grid, F6 goes round.
- Installer, by its script, not installed: name, folder, keys, file types and shortcuts of its own (`Sheetlight Beta`, `SheetlightBeta.*`,
  `com.sheetlight.beta`). It writes nothing of Sheetlight 1.0.0. It adds itself to "Open with", not as the default program.
- Permissions are the least of the window and dialogs, with a content policy. No local paths nor personal data in the exe or in the 76 commits, except the line above. Notices of licenses are
  there, without GPL.

## Not checked

- Copy and paste with a running Excel, in both directions.
- The keypad in Excel with the decimal comma.
- Workbooks of 100 MB, disks that vanish during the save, a power cut.
- That both versions live together once installed. Only the script was read.
- The engine corrections were tried through the formulas above, not one by one.

## Order suggested

1. B1, B2, B3 and B4, each one with a test that goes through the exe.
2. B5, B6 and B8, which leave wrong data or miss it without a word.
3. B7 and B9: at least a message.
4. B10 and the focus of the name box, which are small.
