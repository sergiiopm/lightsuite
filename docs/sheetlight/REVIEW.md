# Independent review of Sheetlight

Code reviewed: commit `335e9d9`, 25 December 2026. Paths are relative to `apps/sheetlight`.

**Verdict: not ready to be trusted with real files.** Saving a workbook without edits is solid, and
so is undo. But everyday actions still lose or falsify data without a word: saving a comma CSV,
editing a CSV with whole thousands, inserting a row at the edge of a table with totals, clearing a
filtered range, saving or closing while a cell is being typed.

How it was checked: the real app (own build of this commit, own identifier and data, driven through
the devtools protocol with real keys), the engine through the same commands that the interface uses,
and a private hidden Excel for the expected results. "Confirmed" means that it was reproduced;
"by reading" means that it was only seen in the code.

## Why the tests did not see it

The tests of the project go through paths that the app does not take. This matters more than any
single failure below.

- The QA driver (`src-tauri/examples/qa.rs`) saves only `.xlsx` and never passes CSV options. The app
  always passes a delimiter. The claim "CSV files byte for byte" holds for the tests and not for the app.
- `csvSaveOptions` (`src/files/csv.ts:58`), which would do the right thing, is tested and never called.
  `lostOnSaveMessage`, `defaultSavePath` and `isMacroWorkbook` are not used either.
- The careful atomic save with its tests is `atomic_write` (`src-tauri/src/files.rs:76`). Documents are
  saved by another one, `write_atomic` (`src-tauri/src/engine/actor.rs:136`).
- Finishing the open edit before a command is tested in `tests/shell/integration-points.test.ts` with a false
  editor. In the app the key never gets that far (S5).
- There are no tests of the whole app (`tests/e2e` has only a README).

Fix: a small set of tests that starts the app and does open, type, Ctrl+S, close, and reads the file.

## Serious: data lost or falsified in everyday use

### S1. Ctrl+S rewrites comma and tab CSV files with semicolons. Confirmed
Open a CSV with commas and press Ctrl+S, without editing. `1,"Peña, SL",12.50,08001` becomes
`1;Peña, SL;12.5;08001`. The same with tabs. Whatever program reads that file next gets one column.
- Cause: `src/hooks/session-manager.ts:312` always sends the delimiter of the settings, `;`.
- Fix: send none when the file already was a CSV (the engine keeps the detected one), and use the
  setting only for new files. `csvSaveOptions` already does this.

### S2. A CSV with whole thousands is read 1,000 times smaller, and saved wrong. Confirmed
`Alquiler;1.234` and `Obra;2.500` (Spanish thousands, no decimals in the file) are opened as 1.234 and
2.5. Sums are wrong without a warning. After editing any other cell and saving, `2.500` is `2.5` in the
file.
- Cause: `detect_decimal` (`src-tauri/src/csv_store/parse.rs:251`) answers "." when nothing decides, and
  a test asserts it. It also looks only at the first 200 records, so a decimal comma further down is missed (by reading).
- Fix: with `;` and nothing but ambiguous numbers, assume the decimal comma; look at the whole file while
  it loads. When saving, write the cells that were not edited with their original text.

### S3. Excel cannot open the workbook after inserting a row at the edge of a table with totals. Confirmed
Table with a header in row 3 and totals in row 34. Insert a row just before the totals (the natural way
to add a record) or just below the header, save: Excel refuses the file. Inserting elsewhere is fine, and
so are tables without totals.
- Cause, verified by correcting the saved file by hand: the totals become `SUBTOTAL(109,$G$4:$G$33)`
  while the table part still says `totalsRowFunction="sum"`. With `SUBTOTAL(109,Table[Total])` Excel opens it.
- Fix: keep structured references when rows move, or else write `totalsRowFunction="custom"` with its
  formula (`src-tauri/src/xlsx_package/patch/structure.rs:756`). Add both positions to `qa.ps1 edit`:
  its insertions do not touch the edges.

### S4. Delete on a filtered range also clears the hidden rows. Confirmed
Filter a list, select the visible cells of a column, press Delete, remove the filter: the hidden cells
are empty too. Excel clears only the visible ones (known behaviour of its interface; its automation,
which clears all, cannot show it). Deleting rows, filling and copying do not skip hidden rows either (by reading).
- Cause: `op_clear` and `op_insert_delete` (`src-tauri/src/engine/workbook/ops.rs:295` and `:603`) and the
  internal copy know nothing about the filter.
- Fix: when a filter is on, resolve the selection to its visible rows before every operation of the interface.

### S5. Saving or closing while typing in a cell loses what was typed. Confirmed
Type in a cell without pressing Enter.
- Ctrl+S does nothing at all: no save, no message, the editor stays open.
- Closing the window, if nothing else had changed, closes it without asking and the text is lost.
- Causes: `src/editor/EditorTextarea.tsx:147` stops every key, so global shortcuts (also Ctrl+W, Ctrl+N, F12)
  never reach the window. `onCloseRequested` in `src/hooks/use-app-controller.ts:146` looks only at `anyDirty`.
- Fix: let through the keys of `GLOBAL_COMMANDS`; on closing, settle the edit first, wait for the engine, then look.

### S6. A file changed by another program is overwritten without asking. Confirmed
Open a workbook, change the file from outside (Excel, a synchronised folder), edit and press Ctrl+S: the
other changes are gone.
- Fix: keep size, time and a hash on opening and saving, compare in `write_atomic`, and offer to save apart.

### S7. A CSV over 1,048,576 rows loses the rest when it is saved. Confirmed
A file of 1,048,700 lines, one cell edited, saved: 1,048,576 lines. The status bar says that only the
first rows were loaded, but the save goes ahead over the original and reports nothing lost. An error of
reading halfway takes the same path (`src-tauri/src/csv_store/loader.rs:253`, by reading).
- Fix: an incomplete document must not be saved over its own file.

### S8. Sums keep the wrong range after deleting or inserting cells. Confirmed
`=SUM(A1:A5)`, delete A3 moving cells up: Sheetlight keeps `A1:A5` and takes in the next cell (1,120), Excel
gives `A1:A4` (120). Inserting A3 moving down leaves out the last one (100; Excel `A1:A6`, 150). Ranges of charts do
not follow either. The wrong formula is saved, so it is wrong in Excel too.
- Cause: `op_shift_cells` (`src-tauri/src/engine/workbook/paste.rs:425`) moves the block as a cut.
- Fix: adjust ranges as with whole rows. Until then, refuse it when a formula reads part of the block.

### S9. Cutting a cell that has a name leaves the name behind. Confirmed
The name `IVA` is `Resumen!F1`. Cut F1 to another sheet: `=B2*IVA` gives 0, and Excel 170.33. Saved like that.
- Fix: move names, and their ranges in conditional formats, validation and charts, along with a cut.

## High

### H1. Hostile or broken files bring down the app, with all unsaved work. Confirmed
- A formula with 20,000 nested parentheses ends the process (stack overflow, `0xC00000FD`). `catch_unwind`
  in `engine/actor.rs:589` cannot catch it, and there is no recovery of unsaved documents. Limit the depth before parsing.
- A merge of `A20:XFD1048576` leaves the engine without an answer (over 25 s), and with it all the documents.
- The limit of 2 GB (`xlsx_package/package.rs:21`) trusts the size that the file declares. A zip that lies was
  opened with 829 MB of memory. Count the bytes really read.
- Rejected properly: truncated files, garbage, entity bombs, external entities.

### H2. One `TODAY()` or `NOW()` silences the warning of different results. Confirmed
A workbook with 7 wrong formulas warns of 7; with a `TODAY()` in any cell it warns of 1.
- Cause: `changes_every_time` (`src-tauri/src/engine/workbook/save.rs:395`) gives up on the whole workbook.
- Fix: leave out only the formulas that depend on a volatile one. The warning should also say which cells they are.

### H3. Formulas typed in Sheetlight never warn. Confirmed
The comparison needs the result saved by Excel. `=COUNTIF(A1:A6,"<>x")` typed in the app gives 2 (Excel 4), and nothing
says so. Fix the first functions of the table below, and mark the other ones when they are typed.

### H4. Pasting from Excel changes values. Confirmed with HTML written by Excel
Text `08001` becomes 8001 and a 19-digit text loses its last digits (`mso-number-format:"\@"` is
ignored); `'00123` becomes 123; 0.12345 shown as 12% becomes 0.12. In the other direction, `08001` copied from Sheetlight arrives in Excel as 8001.
- With a Windows that uses the point for decimals, as the one of these tests, `1,234` is pasted as 1.234 and `1,234.57` as a
  text. Sheetlight always reads numbers as in Spain, whatever Windows says.
- Cause: `parse_css` and `parse_html_table` (`src-tauri/src/engine/workbook/paste.rs:752`, `:829`), `css_of` in `clipboard.rs`.
- Fix: read and write `mso-number-format` and `x:num`; take separators from Windows for what comes from outside.

### H5. Saving a workbook as CSV throws away formulas and other sheets, and closes clean. By reading, and in the engine
The notice comes after the save, does not name formulas, and the tab becomes the CSV without unsaved changes: closing it
does not ask. Excel warns first. Fix: ask before writing, and leave the workbook as unsaved.

### H6. A document can be saved over a file that is open in another tab. Confirmed in the engine
The other tab does not find out, so its next save would write over the first (S6). The native dialog was not driven.
Fix: refuse it, as Excel does.

## Medium and low

| Level | Problem | State |
|---|---|---|
| Medium | New rows inside a table do not get its calculated columns; Excel fills them | Confirmed |
| Medium | Copying or shifting cells of a table turns structured references into fixed ranges, also in other sheets | Confirmed |
| Medium | Duplicating a sheet with slicers loses them in the copy, and neither the operation nor the save (`lost: []`) says so. FINDINGS lists the loss, not the silence | Confirmed |
| Medium | Saving does not flush to disk (`sync_all`), so a power cut can leave an empty file; the temporary name is fixed | By reading |
| Medium | `1234.5` and `9.99` typed become numbers. In Spanish Excel they are texts, and `src/lib/locale.ts` says so too: it hands the text on without marking it and the engine reads it again | Confirmed |
| Medium | After deleting a sheet, formulas keep its name instead of `#REF!` | Confirmed |
| Medium | A 16-digit number typed loses its last digit, and `08001` its zero, without a hint. Excel does the same | Confirmed |
| Low | `"csp": null`, and the commands `read_file_bytes` and `write_file_bytes` accept any path and are not used: remove them. `opener:default` is not needed either | By reading |
| Low | Editing a CSV with LF line endings writes CRLF | Confirmed |
| Low | Filling `T1` goes on to `T5` | Confirmed |
| Low | The message for a read-only file does not say that it is read-only | Confirmed |

## Functions

The 40 differences of 602 are real and were measured again. By what the user sees:

- **13 show an error**, so nobody is misled: `AGGREGATE` (3), `GROWTH` inside `INDEX`, `FORECAST.ETS`, `BAHTTEXT`, `CELL("address")`,
  `INDIRECT` with `F1C1`, `SHEET(ref)`, `VALUE("16:48")`, `AREAS`, union, intersection.
- **21 give another value without an error**. Common in real workbooks: `COUNTIF`, `SUMIF` and `SUMIFS` with `<>text`,
  `LOOKUP(2,1/(…))`, `TRUE` joined to a text, `SECOND` (and `HOUR`), `CONVERT` of temperatures. Less common: `MATCH` −1,
  `DATEDIF "yd"`, `STDEVA`, `STDEVPA`, `VARA`, `VARPA`, `COUNTIF` with `#N/A`, `TEXT` with fractions or `@@`, `DATEVALUE` in another
  order, `INDIRECT` with `R1C1`, `ADDRESS`, `LEN` with emoji, `UPPER("ß")`, `DATE` in 1900.
- **6 differ only in the last digits**: `BESSELJ`, `BESSELY`, `XIRR`, `IMCOT`, `IMSEC`, `IMTAN`.

Another 246 formulas were made with the most used functions. 7 differ, and these are not in FINDINGS:
`SUMPRODUCT(1/COUNTIF(r,r))`, the usual way to count distinct values, gives `#DIV/0!` (Excel 6); `HOUR(0.7499999)` gives 17
(Excel 18); `SUMIF` and `SUMIFS` with `<>text` (49.75 for 45.75).

Correct first: `<>text`, `SUMPRODUCT(1/COUNTIF())`, `LOOKUP(2,1/…)`, `AGGREGATE`, `HOUR` and `SECOND`, `CONVERT`.

## Claims

| Claim | Result |
|---|---|
| 28 workbooks open and save the same | True, run again |
| 11 kinds of edit, Excel opens all | True for the 223 pairs, run again from nothing. False in general: S3 |
| Pivots, macros and the rest are kept | True in what was tried, `.xlsm` included; saved as `.xlsx`, the loss of macros is reported |
| CSV keeps its encoding | True (Windows-1252, UTF-16, UTF-8). The delimiter is not kept: S1 |
| Codes stay text when sorting or copying | True inside the app. False through the clipboard: H4 |
| 40 of 602 formulas differ | True |
| Speed targets | Not checked |

Also good: 26 kinds of edit undone and saved give files identical to the original, part by part; dates from 1904; sorting; locked and
read-only files leave the original intact and no leftovers; killing the app at 8 moments of a CSV save never left a half-written
file; closing with several unsaved documents asks for each one; formulas in a CSV stay as text.

## Public repository

The 12 commits and the tree have no personal addresses, names or local user paths, and the metadata of the
workbooks says only "Sheetlight corpus" or "Sheetlight QA" (search by patterns). Two things to do:
there is no file with the licenses of third parties, and `npm audit` reports a critical advisory of Vite
(GHSA-p4f5-76q4-ffq7, development server exposed to the network; it does not reach the installed app). `npm audit fix` solves it.

## Not checked

Speed; the native dialogs; the real clipboard (replaced, not to disturb the one of the PC); a Windows with Spanish
regional settings; files over 2 GB; `.ods`, `.xlsb` and files with a password; the installer and updates; touch and pen;
screen readers.

The tests of the project all pass: 266 in Rust (13 ignored) and 530 of the interface (45 skipped).

## Order suggested

S1, S5 and S2 (few lines each), S3, S7 and S6 (one check when saving), S4, S8 and S9, H1, and the functions. With S1 to S9
closed and tests of the real app for each one, it can be used with copies of real files.
