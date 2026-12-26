# Independent review of Sheetlight Beta 1.1.0-beta.3

26 December 2026. Work in progress. Exe `20bef6a6…e9d3`, Excel hidden by COM.

**Verdict so far: deliver after fixing G1 and G2.**

## GRAVE

### G1. Some formulas that Excel does not accept are saved, and then Excel does not open the workbook

Type `=SUMA()`, `=SI()`, `=BUSCARV(A1)` or `=ABS(1;2)` and press Enter, or press Alt+= in an empty place and then Enter. The cell shows `#ERROR!`. Save.
Excel cannot open the file.

### G2. Sheets that hide the rest of their columns lose their layout, and cannot be printed

In Excel, hide from column E to the last one, and save. The file has `defaultColWidth="0"`. Hidden columns are shown, widths are lost,
and Ctrl+P says "No se pudo imprimir: defaultSize must be > 0". Beta 2 shows it well.
