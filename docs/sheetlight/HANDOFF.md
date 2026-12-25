# Sheetlight handoff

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

Not yet: no interface redesign (it comes later, reusing Doclight's `src/ui`).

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
- Code, comments and docs in English; UI text in Spanish.
- No subagents. State only what was verified. Final report in Spanish, under 200 words
  (what works, what fails, what was not checked), ending with branch, worktree, commit.
- Keep this file current at each milestone.

## State

Just started: nothing done yet.
