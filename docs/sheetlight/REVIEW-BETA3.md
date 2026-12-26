# Independent review of Sheetlight Beta 1.1.0-beta.3

26 December 2026. Exe with SHA-256 `20bef6a6…e9d3`, built from e13c457, driven hidden. Every saved book was opened in the real Excel, also hidden, and the PDFs were compared with those of Excel.

**Verdict. Do not deliver yet. Deliver after fixing the ten points below, G1 to G5 and E1 to E5. The faults of beta 2 are fixed.**

Paths of code are inside `apps/sheetlight`. Books named with a number are in `tools/excel-qa/corpus`.

## GRAVE

### G1. Formulas and texts that Excel does not accept are saved, and then Excel does not open the workbook

- Shortest way. Go to an empty place, press Alt+=, wait a moment, press Enter and save. The cell holds `=SUM()`.
- Typed with Enter, with no message, the cell shows `#ERROR!`. Seen with `=SUMA()`, `=SI()`, `=BUSCARV(A1)`, `=REDONDEAR(1)`, `=HOY(1)`, `=CONTAR.SI(A1:A3)`, `=SI(1;2;3;4)`, `=ABS(1;2)`, `=PROMEDIO()`, `=LET(x;1)`, `=SI.ERROR(1)`, `=FILTRAR(A1:A3)`, `=BUSCARX(1;A1:A2)` and `=INDICE(A1:A3)`.
- The same happens with a text of more than 255 characters inside a formula, with more than 255 arguments, and with a cell of more than 32,767 characters.
- Excel does not open the file, not even with its repair.
- Cause. `readFormula` (`src/editor/language.ts:149`) checks syntax and names, but not the number of arguments nor these lengths.
- What to do. Refuse them when they are typed, as Excel does. Alt+= with nothing to add must not leave a formula that can be accepted.
- Beta 2 has the same with typed formulas. My review of beta 2 missed it. The way with Alt+= is new.

### G2. Sheets that hide the rest of their columns lose their layout and cannot be printed

- In Excel, hide from column E to the last one and save. The file has `defaultColWidth="0"`. The public book `ExcelTables.xlsx` is also like this.
- The hidden columns are shown, and widths and merges are lost on the screen. Ctrl+P says "No se pudo imprimir: defaultSize must be > 0". What is saved is right in Excel.
- It is new in beta 3 (826a5cb). Beta 2 shows these books well.
- Cause. `default_width` in `src-tauri/src/xlsx_package/patch/sheet.rs` gives 0, and `src/grid/geometry/AxisModel.ts` does not accept it.

### G3. Deleting all the cells of a group of sparklines leaves a file that Excel does not open

- Open `14-sparklines.xlsx`, delete row 5 and save. The same happens when deleting columns C to F, or rows 2 to 9.
- An empty `x14:sparklineGroup` stays in the file. When it is taken out by hand, Excel opens it.
- Cause. `CONTAINERS` in `src-tauri/src/xlsx_package/patch/rewrite.rs` removes a container only when it has no children, and this group keeps its colours.

### G4. In packages without a default type for `rels`, a new chart makes a file that Excel does not open

- Take a book whose `[Content_Types].xml` names each `.rels` part with an `Override`, with no `<Default Extension="rels">`. Excel opens it. Insert a chart in a sheet without charts, or duplicate a sheet that has charts, and save.
- The new `sheetN.xml.rels` and `drawingN.xml.rels` have no content type.
- Editing, new empty sheets, and a chart in a sheet that already had one are right.
- Cause. `Package::set_rels` (`src-tauri/src/xlsx_package/package.rs:190`) does not add the type. None of the public books that I used comes like this.

### G5. Duplicating a sheet with cells mapped to XML makes a file that Excel does not open

- Open the public book `55850.xlsx`, duplicate the first sheet and save.
- The part `tableSingleCells1.xml` is copied, so two sheets map the same XML cells. Without the copied part, Excel opens the file.
- What to do. Do not copy that part. It is a rare kind of book.

## ENTRA

### E1. Rows with automatic height are always shown and printed with the usual height

- In Excel, write a long text in a narrow column with "Ajustar texto", and save. In Sheetlight, on the screen and in the PDF, **only the last line of the text can be read**. A title with a font of 16 or more has its top cut, and so have large numbers.
- In a test book, "Descripción larga del artículo número 1 que ocupa varias líneas dentro de su celda y acaba en FIN1" is shown as "acaba en FIN1", with no sign that there is more.
- The same happens with "Ajustar texto" on a text written in Sheetlight, because the row does not grow.
- Cause. Excel writes the height it has worked out (`ht="60"`) without `customHeight`, and `sheet_info_impl` (`src-tauri/src/engine/workbook/queries.rs:119`) uses only the heights with that mark.
- The file is right. Saving keeps `ht` and Excel shows it well. Beta 2 has the same on the screen, but now it is also printed.
- What to do. As a minimum, use the `ht` of the file. Rows that grow by themselves in Sheetlight can be a known limit, if it is written.

### E2. A book with icon sets cannot be printed or made a PDF

- Open the public book `ConditionalFormattingSamples.xlsx` and press Ctrl+P. It says "No se pudo imprimir: e.drawImage is not a function". One sheet with icons stops the whole workbook.
- Cause. `drawIcon` (`src/grid/render/marks.ts:300`) uses `drawImage`, which `src/print/svg-context.ts` does not have.

### E3. A centred text longer than its cell is cut in the PDF

- Put a long centred text in the last column that has data, and make a PDF. Its last words are missing, and Excel prints them. Nothing is said.
- Cause. `contentOf` (`src/print/content.ts`) follows only the texts aligned to the left.

### E4. "Pegar valores", paste special and "Pegar" of the menu can do nothing and say nothing

- Copy some cells and press Ctrl+Shift+V. Reading the clipboard waits for a permission of WebView2, which is in the state `prompt`. Nothing is pasted while nobody answers.
- I work on a hidden desktop, so I have not seen whether the question appears in a normal window. Ctrl+V is right.
- What to do. Add `.enable_clipboard_access()`, as `apps/doclight/src-tauri/src/lib.rs:99` does.

### E5. The search does not say that links and groups are not done

- Search for "hipervínculo" or "agrupar". It says "No hay nada con ese nombre". The rest of what the app does not do is told well.

## Known limits, one line each

- A sheet whose file does not say the paper comes out in Letter, and here Excel gives A4.
- A number that Excel rounds to fit in a very narrow column comes out as `####`.
- A column wider than the page runs to the edge of the paper, and Excel cuts it at the margin.
- "Fit to 2 by 3 pages" shares the rows in another way.
- Alt+= with a full block selected does nothing. Excel puts the sums below.
- Opening a file that is already open does not move it to the first place of the recent files.
- Sorting from an empty cell beside a list says that row 1 has been sorted, and nothing changes.

## What works

- Sorting and filtering from one cell take only the list. A title, a total set apart and other lists stay in place. Before separating a column, the app asks.
- "Reemplazar todo" works, also with formulas and with 12,002 changes.
- An edit over 5,000 BUSCARV on 20,000 rows takes 0.6 s, typing included. 5,000 CONTAR.SI take 0.8 s, and 2,000 SUMAR.SI.CONJUNTO take 1.1 s.
- Ctrl+D, Ctrl+R and Alt+= over data are right, and can be undone.
- Printing. Areas, breaks, repeated rows and columns, hidden rows, columns and sheets, scale, A3, headings and headers were compared with the PDFs of Excel. A book of 70,000 rows gives 730 pages. No number is cut.
- Saving. 25 books with two edits each lose nothing but the calculation chain, and no saved value is wrong. 38 books with sort, fill, replace, filter and undo after saving, 56 books with rows and columns deleted, and 224 results of deleting the first sheet, duplicating, inserting a chart and emptying cells all open in Excel, except those of G3 and G5.
- A CSV of a bank, with `;` and Windows-1252, changes only in the lines that were touched.
- `recent.json` keeps its order, has no repeated files, recovers when it is broken, and drops a missing file with a message.

## Not looked at

- The installer and the first start after installing.
- Printing on paper.
- A full disk, or a file locked while it is being saved.
- Copying to and from an Excel that is running.
- Text from the emoji panel or from dictation.
- Workbooks with the 1904 dates and arrays at the same time.
- Code undone against the tests. The tests were not run in this review.

# Beta 4 and beta 5

26 December 2026. Only the ten points above, and the same checks of saving as for beta 3. G1 to G5, E1 to E3 and E5 were checked on the exe of beta 4 (`af7e9bd0…`), and E4 on that of beta 5 (`0b40eb14…`), which changes only how the clipboard is read.

**Verdict. Do not deliver beta 5 yet. Two faults of pasting prevent it, P1 and P2. Both change data without a word, and both have a small fix. The other nine points do not prevent it.**

## What prevents it

### P1. Pasting from Excel with anything but Ctrl+V changes the values without a word

- Copy cells in Excel and use "Pegar" of the menu or of the search, "Pegar valores", Ctrl+Shift+V, or paste special with "Valores".
- What comes in is what Excel shows, and not what the cells have. `08001` becomes 8001, `00123` becomes 123, 0.12345 becomes 0.12, 1234.567 becomes 1234.57, and a code of 19 digits becomes 1.23E+18.
- Ctrl+V with the same clipboard is right in all of them.
- To repeat it, put `src-tauri/tests/clipboard/excel.html` and `excel.xml` on the clipboard, as "HTML Format" and "XML Spreadsheet". Seen in four runs. I could not copy from a running Excel on a hidden desktop, so these files of the repository, which look like a real copy, stand for it.
- Cause. `navigator.clipboard.read()` cleans the HTML. It takes out `mso-number-format` and the mark of Excel, so `fromExcel` (`src/hooks/clipboard.ts:56`) says no, and the `XML Spreadsheet` is not asked for. I checked that both are missing in what it gives.
- What to do. When the HTML comes from that reading, always ask the engine for the `XML Spreadsheet`.
- Beta 3 pasted nothing in these ways, so the fault could not be seen.

### P2. A paste that waits for the clipboard can land in another workbook

- With the clipboard held by another program, press Ctrl+V or Ctrl+Shift+V in a workbook, and go to another one before it is free. The paste goes to the second workbook, over the cell that was selected in the first. In the test, A1 of the other book was overwritten, and the first book did not change. Seen twice with each key.
- In the same wait, what is typed in the cell is overwritten when the paste arrives.
- Cause. `paste` (`src/hooks/app-controller.ts:532`) takes the selection before reading, and `apply` uses the workbook that is on the screen after reading. Beta 5 waits up to 6 seconds, so there is time for it.
- What to do. Apply it to the workbook where it was asked for, and give it up, saying so, when the workbook or the cell has changed since then.

## The ten points

| Point | Result |
| --- | --- |
| G1 | Fixed. All the formulas and long texts of the first list are refused with a clear message, also with Alt+= and with "Reemplazar todo". Pasted from outside, or in a CSV, they stay as text, and Excel opens the file. |
| G2 | Fixed. A book made in Excel and `ExcelTables.xlsx` are shown, edited, saved and printed as in Excel, with the same pages and texts. The rest stays hidden in Excel. Showing the columns and undoing it are right. |
| G3 | Fixed. `14-sparklines.xlsx` opens in Excel after deleting its rows and columns. |
| G4 | Fixed. Also with no default type at all, in the corpus, my own books and the public ones, after duplicating, inserting a chart, and a new sheet with a chart. |
| G5 | Fixed. |
| E1 | Fixed for the files that come from Excel, on the screen and in the PDF. Not for what is typed here, see below. |
| E2 | Fixed. The icons are printed as in Excel. |
| E3 | Fixed. The end of the centred texts is printed. |
| E4 | It pastes text and cells of Sheetlight in the six ways. An empty clipboard is told. One held for 0.6 seconds is waited for, and so is one held for 5 seconds. One held for 14 seconds is told after 6. See P1 and P2. |
| E5 | Fixed. |

## E1, what is left

These do not lose data. They are worth fixing, because `LEEME.md` says that the rows grow by themselves.

- **A row does not grow when the size of the letter is chosen before typing, nor with Alt+Enter.** Choose size 28 in an empty cell and type a title, and its top is cut. Type three lines with Alt+Enter, and only the last one can be read. It is the same in beta 3.
  - Cause. On typing, `set_user_input` of the fork (`base/src/user_model/common.rs`) sets a height of its own for the row, too small, and marks it as set by hand. In Excel the row has 23 points instead of 36, and 33 instead of 45, so Excel cuts the text too.
  - What to do. Do not set a height there. Undoing leaves the mark as well.
- **A row that grows here is not taller in Excel**, also when its file said no height. After "Ajustar texto" on a long text, Excel shows 15 points instead of 60, and only the last line can be read. `LEEME.md` says it only for the rows that already had a height.
  - What to do. In the rows that changed, write neither `ht` nor `x14ac:dyDescent`. I took both out by hand, and Excel gave each row its right height. Taking out only `ht` is not enough.
- Untouched rows keep the height of the file. Undoing, inserting and deleting rows, sorting and changing the width of a column are right in Sheetlight, and the heights in the PDF are within 3 points of those of Excel.
- 70,000 rows with heights take as long as in beta 3 to open, edit, sort, insert, undo, replace, save and lay out for printing. In one first run, inserting a row took 9.8 seconds, with other heavy work on the PC. It did not happen again in two more runs.

## Nothing else is worse

- 25 books with two edits each, 38 with sort, fill, replace, filter and undo, 56 with rows and columns deleted, and those with sheets deleted, duplicated and with charts give the same as in beta 3, except G3 and G5, which are now right.
- 20 books printed again give the same pages and texts as Excel, except for the known limits.

## Not looked at in beta 4 and 5

- Copying from an Excel that is running.
- The heights with other screens than 100 %.
- The books of G4 with images inserted here.

# Beta 6

Only the four points asked for, on the portable of beta 6, built from `2b42f25`. The SHA-256 of the exe and of the installer match.

**Verdict. Deliver it.** P1, P2 and E1 are fixed, nothing serious was found, and there is one known limit, which beta 5 has too.

| Point | Result |
| --- | --- |
| P1 | Fixed. |
| P2 | Fixed. |
| E1 | Fixed, on the screen, in the PDF and in Excel. |
| Sort, filter, fill, replace all, hide and freeze | Right, with one book and with two open. |

## P1, pasting from Excel

- `08001`, `00123`, a code of 19 digits, 0.12345, 1234.567, a third shown as 33 %, a negative shown between brackets, dates with time, errors, long texts, line breaks, double spaces, merged cells and a hidden row come in with their exact value. It is so in the nine routes, which are the three shortcuts, the menu, the search and paste special.
- A web table, web paragraphs, tabbed text and cells of Sheetlight come in the same as in beta 5.
- The formats on the clipboard were made by Excel itself, but put there by my script. Copying from an Excel window was not possible in the hidden session.

## P2, a busy clipboard

With the clipboard held for 2 seconds, in the three shortcuts:

- Changing to another book or sheet, typing, deleting, inserting a row or undoing in the meantime. Nothing is pasted, nothing is lost, and a message says so.
- Moving the selection, or going to another book and coming back. It pastes where it was asked.
- Pasting in one cell and then in another. One is pasted and the other is told.

Pasting many times in a hurry, with arrows and Enter, 20 of 20 are right with 30 ms or more between keys. In a slow book, with 5,000 lookups over 20,000 rows, all are right at 80 and at 150 ms, also when typing between pastes.

**Known limit.** With less than about 20 ms between keys, or less than about 40 ms with the processor slowed 6 times, some pastes fall on the same cell and overwrite each other, or what was typed, without notice. Only a script or a macro keyboard goes that fast in my tests. When a paste ends, the selection goes back to the pasted cell, so an arrow pressed while it was being applied is undone. Not moving the selection when it has changed in the meantime should fix it.

## E1, height of the rows

- Size 28 chosen before typing, three lines with Alt+Enter, wrapped text and a smaller size again. In Excel each row has the height that its own autofit gives. Undoing leaves no mark.
- Edited rows are saved without `ht` and `x14ac:dyDescent`. In 25 books with one edit, the 70,797 untouched rows keep their height and their mark exactly, and the heights set by hand stay.
- What is left is small. In files that were not made by Excel and give no height, the rows that were not edited stay short in Excel after changing the width of a column.

## Saving

25 books with two edits each, 56 with rows and columns deleted, 38 with sort, fill, replace, filter and undo, and those with sheets deleted, duplicated and with charts give the same as in beta 4. Excel repairs none.

## Not looked at in beta 6

- Copying from an Excel that is running.
- Anything outside the four points.
