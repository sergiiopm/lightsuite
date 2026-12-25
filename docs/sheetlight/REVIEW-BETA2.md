# Independent review of Sheetlight Beta 1.1.0-beta.2

26 December 2026. Work in progress: this file grows while the review goes on.

**Verdict: not yet for real files.** Sorting with one cell selected mixes what is beside the list, without a word (S1).

## Serious

### S1. Sorting with one cell selected moves other blocks of the sheet. Confirmed

List in A1:C5, another block in E1:F3, column D empty. Select A4, "Ordenar de A a Z", save.
Excel sorts A1:C5. Sheetlight sorts A1:F5, the whole used area: the rates of the block at the right go to other rows. A title above goes in among the
names, and a total below becomes one more client with `=SUM(#REF!:B3)`.
- Cause: `dataRangeFor` (`apps/sheetlight/src/hooks/selection-ops.ts:220`) gives the used range for one cell.
- Fix: use `current_region` of the engine (`src-tauri/src/engine/workbook/filter.rs:90`) for sorting, filtering and guessing the header.
