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
