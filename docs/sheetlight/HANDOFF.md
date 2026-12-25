# Sheetlight handoff

**Now (26 December 2026, branch `feat/sheetlight-beta2`): S1 of REVIEW-BETA2.md is half done, and none of its code is committed.**
- Rule: `engine/list.rs` (block, headers), `engine/workbook/lists.rs` (tables), `csv_store/query.rs`, sent by `engine_list_at`. Sort, filter and charts use it; the copies in `selection-ops.ts` and `charts/infer.ts` are gone.
- Interface, also written: question before sorting part of the columns (`data-actions.ts`), notice about the header with a button (`Notices.tsx`, `app-controller.ts`).
- Last runs: `cargo test --test lists` failed with 7 differences; `vitest run tests/shell tests/charts` 174 passed, 2 failed (`commands.test.ts`, new tests; look at the tests first). `tsc` has two unused helpers in `selection-ops.test.ts`.
- Edited after that and neither compiled nor tested: capitals and the leading blank in `list.rs`; the guard in `tools/excel-qa/excelqa/excelapp.py`.
- `tests/common/lists.xlsx` and `lists.json` are older than the cases in `excelqa/lists.py` (capitals, blanks, tables made after the loose cells). Make them again with `python -m excelqa.lists`.
- To correct: with an empty active column, Excel sorts by the first column of the list (case "empty cell beside").
- Next: those points, then the test that nothing outside the block changes (engine, and exe with the mouse), all the tests, a row in FINDINGS.md, commit. After it, "After S1" of the coordinator.

Branch `feat/sheetlight-fidelity`, its own git worktree. Read this first, then
`apps/sheetlight/CLAUDE.md`, `apps/sheetlight/docs/ARCHITECTURE.md` and
`apps/sheetlight/docs/qa/FINDINGS.md`.

## Goals (from the coordinator's brief)

Sheetlight exists already (1.0.0). Do not start over. Priority order: opening,
editing and saving a workbook loses nothing; correct results against Excel; speed.

1. **Comparison with Excel** through COM, in `tools/excel-qa`, modelled on
   `tools/word-qa`. Varied workbooks made by Excel: number and date formats, styles,
   borders, merges, conditional formatting, data validation, tables, named ranges,
   charts of several types, images and shapes, comments and notes, hyperlinks, pivot
   tables, slicers, sparklines, autofilter, frozen panes, print setup, headers,
   protection, hidden and grouped rows, several sheets, dynamic arrays (FILTER, SORT,
   UNIQUE, XLOOKUP, LET, LAMBDA), array formulas, external links, macros in .xlsm,
   1904 dates, rich text in cells, Arabic and emoji, 100k rows. Check
   - a) open and save without edits: nothing changes;
   - b) edit a cell, change a format, insert and delete a row and a column, sort,
     rename a sheet, save: only what is affected changes, Excel opens without repair;
   - c) values and formula results equal Excel's after recalculation; list
     unsupported functions;
   - d) what cannot be kept is warned about before saving.
   Findings go to `apps/sheetlight/docs/qa/FINDINGS.md`: loss, file, cause, importance.
2. **Fix the failures**, most serious first: silent data loss, wrong results, files
   Excel repairs, the rest. Prefer patching the original package to rewriting it (the
   Doclight rule: what is not understood is kept byte for byte). Each fix has a test.
3. **Speed.** Repeatable benchmarks for the targets in `apps/sheetlight/docs/PLAN.md`
   (cold start, 100k x 20 .xlsx, 1M row CSV, scroll, recalculation, memory). Improve
   the clear bottlenecks found in profiles. Leave one command that runs the whole
   benchmark in a few minutes; the coordinator runs it on an idle PC.

The interface was redesigned afterwards on this branch with Doclight's pieces: see `DESIGN.md`.

## Rules

- Write only in `apps/sheetlight`, `tools/excel-qa`, `docs/sheetlight`. Never in the
  main checkout or another repository.
- Do not run or alter the installed Sheetlight, its data or the PC's file
  associations: own data folder, own WebView2 user data folder.
- Office: never use, change or close an instance you did not start. Always a new hidden
  Excel; record its pid and close only that. Never `taskkill /im`.
- Never use the user's own files. Test files come from Excel or public samples (a
  sample enters the repo only if its license allows it, and that is recorded).
- Public repo: no personal data, names or local user paths, metadata included.
- Shared PC: at most 2 heavy processes, Rust with `-j 6`. No absolute timings there:
  compare before and after with processor time and alternating runs.
- Commit often, Conventional Commits, explicit paths, co-author trailer. No push, no
  merge into main, no version bump, no release.
- Code, comments and docs in English; UI text in Spanish and English.
- No subagents. State only what was verified. Final report in Spanish, under 200 words
  (what works, what fails, what was not checked), ending with branch, worktree, commit.
- Keep this file current at each milestone.

## State

25 December 2026. The three goals are done as far as this branch goes.

- **Comparison**: `tools/excel-qa` (README there). 28 of 28 workbooks open and save the same;
  11 kinds of edits give files that Excel opens without repairing, with the small differences
  listed in `apps/sheetlight/docs/qa/FINDINGS.md`; 562 of 602 formulas equal.
- **Fixes**: saving patches the original package; CSV files keep their encoding; texts that look
  like numbers stay texts; tables, notes, `.xls` formulas and transposing corrected; number formats
  written by Sheetlight itself and checked against Excel. Each with a test.
- **Speed**: `npm run bench` in `apps/sheetlight` measures everything. All the targets of the plan
  are met on this PC, which was in use: the numbers that count are the ones of an idle one.

### Next

1. Decide what to do with the functions that IronCalc works out wrong or does not know (`CONVERT`,
   `COUNTIF "<>…"`, `LOOKUP(2,1/…)`, `AGGREGATE`…). They are inside the engine: correct them
   upstream, or keep a fork. The recommendation is a fork that sends its corrections upstream.
2. Deleting a table column should keep structured references; duplicated sheets should take their
   slicers and names.
3. Formats of `.xls` files (calamine does not give them).
4. The size of the installer, and the benchmark with `--release` on an idle PC.
5. The interface redesign, reusing `src/ui` of Doclight.

### Good to know

- Where things are: `src-tauri/src/xlsx_package/{structure,patch}` (saving),
  `src-tauri/src/engine/workbook/{save,read,bulk,number_format}.rs`.
- `cargo test` compares the fast ways with the slow ones on the corpus. With
  `SHEETLIGHT_WORKBOOKS=<folder>` the same tests run on any other folder of workbooks.
- After touching saving, run `qa.ps1 roundtrip` and `qa.ps1 edit` (two shards, under a minute).
- `cargo bench` with the release profile takes over 10 minutes to link. `npm run bench` does not.
