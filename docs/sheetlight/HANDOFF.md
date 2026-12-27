# Sheetlight handoff

**Now (26 December 2026, branch `feat/sheetlight-beta2`): all of the correction list is done, and `main` and `feat/sheetlight-ironcalc` (printing, fast lookups) are merged. Beta 3 has been reviewed (`REVIEW-BETA3.md`). Of its ten points, all are done and merged, those of the engine (G2 to G5, E1 to E3) with `feat/sheetlight-ironcalc`. The review of beta 5 left P1 and P2, about pasting, which are done here, and what was left of E1, which is of the engine. What is given is beta 6 (`1.1.0-beta.6`), the last one. It is made with `node src-tauri/beta.mjs <folder>`, which runs every test on the exe that it gives.**
- What Excel would not open is refused in `src/editor/limits.ts`: numbers of arguments (`excel-counts.json`, from `qa.ps1 counts`) and lengths. `readFormula` asks it for typing, filling and replacing, and `SessionManager.send` for the length of any cell. A file is never asked.
- `@tauri-apps/cli` and `api` stay in 2.12, with the crate `tauri`: 2.11 refuses to build with it, and 2.13 asks for libraries of Visual C++. `beta.mjs` looks at them.
- A busy clipboard is given by WebView2 as empty formats, without an error: `browserClipboard.read` in `src/hooks/clipboard.ts` tries again 15 times. All the paste commands go through it, and Ctrl+V when its event comes empty. It asks for the HTML `unsanitized`: the clean one has neither the formats nor the text that Excel hides.
- Whoever waits before `controller.apply` gives it the session of when it was asked. A paste is given up if the workbook, the sheet or the content (`session.changes`) are others, or something is being typed.
- The hidden desktops of the tests share one clipboard, not that of the user: `app.mjs` puts the tests that use it in one part.
- `recent.json`, in the data folder, is a copy of the recent files for the launcher, written by the shared `recent.rs` of Doclight.
- Lists: `engine/list.rs` (block, headers), `engine/workbook/lists.rs` (tables), `csv_store/query.rs`, sent by `engine_list_at`. Sort, filter and charts use it. Reference: `excelqa lists`, `tests/lists.rs`.
- Alt+=: `engine/sums.rs`, sent by `engine_sums_at`. Ctrl+D and Ctrl+R are `EngineOp::Fill` with `copy`. Reference: `excelqa keys`, `tests/keys.rs`. Where they are not those of Excel is in `OWN` of each test and in FINDINGS.md.
- Conditional formats: the rules live in the XML of each sheet and nowhere else (the list of the engine is always empty). `engine/workbook/conditional.rs` works out which cells each one marks, `format_rules.rs` and `format_xml.rs` turn a rule of the panel into XML and back, and `xlsx_package/patch/formats.rs` writes them when saving. Rules that are not touched keep their bytes. The panel is `src/formats`, with formulas in the language of the app only there. Its preview (`previewFormats`) changes neither the document nor the undo steps. Formulas are relative to the corner of all the areas of a rule together, as in Excel; validations, to their first area. Reference: `excelqa rules` and `made`, `tests/conditional.rs`; real app: `formats.mjs`.
- What is not done is said once, from `src/locales/missing.ts` (search) and `src/files/fidelity.ts` (`limits`, when a file has it).
- `[profile.release]` is thin LTO with 16 units; `release.mjs` without `--beta` and `run.mjs --published` build in one piece.
- On the real app: `node src-tauri/tests/app/app.mjs`, with `lists.mjs` for all this and `print.mjs` for printing, PDF and `recent.json`.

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
