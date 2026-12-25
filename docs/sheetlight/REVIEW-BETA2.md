# Independent review of Sheetlight Beta 1.1.0-beta.2

26 December 2026. Not finished: the last section lists what is still to do.

**Verdict: not yet for real files.** Sorting mixes data without a word (S1, S2). No file was destroyed in 25 workbooks, and Excel repaired none of them.
Once S1 and S2 are corrected, it is fit for copies, and for real files after H1 and H2.

"Confirmed" means seen in the exe under review (SHA-256 `c1b8720f…c765`). Excel ran hidden, by COM. Paths are under `apps/sheetlight`.

## Serious

### S1. Sorting with one cell selected moves other blocks of the sheet. Confirmed

List in A1:C5, another block in E1:F3, column D empty. Select A4, "Ordenar de A a Z", save.
Excel sorts A1:C5. Sheetlight sorts A1:F5, the whole used area: the rates of the block at the right go to other rows. A title above goes in among the
names, and a total below becomes one more client with `=SUM(#REF!:B3)`. A loose `=B2` becomes `=B5`. The filter has the same fault: from one cell
it put its buttons on A1:O1, over empty columns and another table. Ctrl+Z restores it. Version 1.0.0 has the same function.
- Cause: `dataRangeFor` (`src/hooks/selection-ops.ts:220`) gives the used range for one cell. It is used in `src/hooks/actions/data-actions.ts:93` and `:149`.
- Fix: use `current_region` of the engine (`src-tauri/src/engine/workbook/filter.rs:90`) for sorting, filtering and guessing the header.
- `tests/shell/selection-ops.test.ts:113` expects the wrong range, so it has to change too.

### S2. Sorting one column selected inside a list breaks its rows. Confirmed

Names in A2:A5 and ages in B2:B5. Select B2:B5, or the whole column B, and sort. Only the ages move: Zoe 30, Ana 25, Luis 41, Eva 19 becomes 19, 25, 30, 41.
Excel asks whether to extend the selection. Sheetlight says nothing. Ctrl+Z restores it.
- Cause: the same `dataRangeFor`, which takes a selection of several cells as it is.
- Fix: when there is data beside the selection, ask as Excel does, with "extend" as the first option.

## High

### H1. "Reemplazar todo" never works. Confirmed

In any workbook it says "No se pudo buscar." and changes nothing. Tried in a small sheet, in 12,000 cells, and with "," to ".". It is new in beta 2.
- Cause: `replaceAll` (`src/hooks/actions/find-actions.ts`) sends `Number.MAX_SAFE_INTEGER` as the limit, and the engine reads a `u32` (`src-tauri/src/engine/types.rs:319`), so it refuses the query. It came in with commit 1d86f5e.
- Fix: a limit that fits in `u32`, or an optional one.
- `tests/shell/commands.test.ts:314` and `:329` use a pretend engine and do not see it. A test in the app is missing.

### H2. Common lookups make the workbook very slow. Confirmed

5,000 `VLOOKUP` with exact match over 20,000 rows, measured alone: 16 s to open, 15.8 s for each edit of the data, 13 s for an edit of a cell that nobody uses, 16.8 s to save.
Excel recalculates it in 0.08 s. Measured with other things running, so less exact: 5,000 `COUNTIF` 17.8 s to open and 15.8 s to edit, 5,000 `INDEX`+`MATCH` 20 and 13 s, 2,000 `SUMIFS` 8.5 and 7.5 s.
400 `SUM(B:XFD)` over an empty sheet take 39 s to open.
- Cause: every edit recalculates everything (IronCalc #849, in `benchmarks.md`), and each lookup reads its whole range.
- Fix: recalculate only what depends on the edit, and keep an index for exact lookups. Until then, tell it in FINDINGS and in the app.

### H3. Everyday actions are missing and nothing says so. Confirmed

Printing and PDF (Ctrl+P does nothing), Ctrl+D, Ctrl+R, Alt+=, Ctrl+;, Ctrl+T, Shift+F2 and Ctrl+\*. There is no command to create tables, validation, conditional formats, notes, links or names,
nor to remove duplicates, split text into columns, group, protect or insert a picture. The search of commands only says "No hay nada con ese nombre".
`docs/PLAN.md:54` leaves several for later, but FINDINGS does not tell the user.
- Cause: they are not in `src/hooks/app-commands.ts`.
- Fix: first printing, Ctrl+D, Ctrl+R and Alt+=. For the rest, a line in the search that says that it is not there yet.

## Medium

All confirmed.

- **Protection of sheets is not applied.** Typing in a locked cell or inserting rows is accepted without a word. The file keeps its protection. FINDINGS does not say it.
- **A heavy rule in one workbook blocks all of them.** A conditional format `SUMPRODUCT(ROW($1:$1048576))>0` over a whole sheet leaves the engine busy for more than 45 s. The other open workbooks do not take what is typed and cannot be saved.
- **The replace panel is cut in Spanish.** Its content is 27 px wider than the panel (`src/shell/shell.css:184`): the close button, the field and "Reemplazar" stick out. At 820 and 1440, in both themes. It fits in English.
- **Ctrl+Alt+V writes "v" in the cell.** It is the shortcut shown for paste special. `isTypingKey` (`src/grid/input/keyboard.ts:32`) takes Ctrl+Alt as AltGr.
- **Filling hours and months.** `09:00` is copied; Excel goes on with 10:00, 11:00. `feb-26` (`mmm-yy`) goes on by days and shows feb-26 six times; Excel gives mar-26, abr-26.

## Low

All confirmed.

- Strict Open XML files (`SampleSS.strict.xlsx`) are refused as "no es válido o está dañado", which is not true.
- With the region of the United States, `5 am` stays a text and `1.2.3` and `3.4.2026` become dates; Excel does the opposite. `1 - 2` and `%5` stay texts.
- `12345678901234567890` keeps …600000 where Excel keeps …500000.
- Ctrl+A inside a list selects the whole sheet. Excel selects the list first.
- "Se conservarán 1 vínculo externo" is wrong grammar.
- "Igual que el gráfico", in the series of a chart, wraps into two cut lines.
- A ZIP bomb of 3 GB is refused in 3.8 s, but uses 2 GB of memory at its peak.

Questions, as they may be choices:

- An HTML page saved as `.xls`, usual in the exports of banks, is refused as damaged. Excel opens it with a warning. Is that wanted?
- With Spanish functions, a typed `TRUE` becomes VERDADERO. Excel leaves a text. Is that wanted?

Seen once and not again: the page of the app fell ("Target crashed") in a run that was cut by its time limit.

## What went well

- **Nothing lost.** 25 workbooks (10 made for this, 15 public samples: pivots, slicers, macros, notes, charts, rules, tables, links, 70,000 filtered rows) edited in two ways and saved. Excel repaired none, only the touched parts changed, and no saved value differs from what Excel recalculates. `sample-beta.xlsx` does not open in Excel in its original either.
- **Rows and columns.** Inserting and deleting gives the same as Excel in 7 workbooks. The one with validation differs only because the validation refused the test value.
- **Formulas.** 195 typed formulas equal Excel in three settings: Spain with Spanish names, and United States with Spanish and with English names. The only difference is the known one, `TRUE`/`FALSE` joined to a text.
- **Typed values.** 153 in both regions, with no wrong amount.
- **Accidents.** Killed at 8 moments of saving 70,000 rows, the file was always whole. Locked, read-only, no permission, folder renamed, changed outside: right message, still unsaved, and it saves afterwards. Recovery brings back 4 documents, also after a second kill.
- **Hostile files.** No fall apart from the heavy rule above. No code executed, no requests from the page and no other programs started.
- **Design.** 820 and 1440, light and dark, 100 and 150 %: no button moves or changes size, and the focus is visible.
- **Beta 1.** Seen closed: B2 with the filter of a table, B3, B4, B6, B7 with a typed value, B8, B9 and B10.

## FINDINGS

What it lists is true. It lacks S1, S2, H1, H2, H3, the protection that is not applied, the filling of hours and months, the strict files and the heavy rule.

## Not done

- Point 9, whether the tests notice undone code: the copy is prepared, but no fault has been tried.
- Point 2: B1 with the keypad, B2 in a loose list, B5, B7 with a list, and most of the medium and low table of beta 1.
- Point 3, still to compare: formats, merging, freezing, hiding and widths as saved for Excel, a bank CSV with `;` in Windows-1252, paste values, cut, find next, tabs and zoom.
- Point 4: the rows and columns of the 1904 workbook, as Excel refuses that insertion.
- Point 5: H2 with bounded ranges and with 500 `SUMIFS`.
- Point 6, copying with a running Excel: left as not done, as agreed. By reading only, formulas copied between both seem to arrive as values, and nothing says so.
- Point 7: a full disk.
- Text entered without a key event (emoji panel, dictation) was lost, but only in a simulation. To be tried for real.
- The installer was read, not run.

## Order to correct

S1 and S2 together, H1, Ctrl+Alt+V and the cut panel (small), the protection, the heavy rule, H2, H3, the filling, and the rest.
