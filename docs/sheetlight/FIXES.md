# Corrections after the review

Handoff of the work on [REVIEW.md](REVIEW.md), in the branch `feat/sheetlight-review-fixes`. The answer to
each finding is under it in REVIEW.md. This file says what the work is, its limits and where it is.

## Goal

That everyday work never loses or falsifies data. The verdict of the review was that Sheetlight is not ready to
be trusted with real files.

## Order

1. Tests that start the real app (open, type, Ctrl+S, close, read the file), and one function for saving and one
   for the CSV options.
2. S1, S5, S2, S3, S4, S6, S7, S8, S9. When a full correction is not safe, the operation is refused with a clear
   message before risking data.
3. H1 to H6, the medium ones, the low ones. H1 includes recovering unsaved documents after the app ends badly,
   as Doclight does.
4. `npm audit fix` without breaking versions, and the file with the licenses of third parties, as Doclight does.

## Rules

- One subject per commit. Each fault has a test that fails without the correction, in the real app when the fault
  was in the app. The expected result is checked against Excel, not from memory.
- After saving changes: `qa.ps1 roundtrip` and `edit`, with the new cases.
- Opening, scrolling, typing and saving do not get slower. Compare processor time, alternating runs.
- The section "Functions" of the review is another branch (`feat/sheetlight-ironcalc`), and the interface another
  (`feat/sheetlight-fidelity`): merge it when it reaches a milestone, with its interface and the logic of this one.
- One heavy process at a time, `-j 6`, one target folder without debug information, under 8 GB.
- Do not touch the installed Sheetlight, its data or associations, nor an Office that someone else started. No
  push, no versions, nothing installed.

## After the review of the beta

[REVIEW-BETA.md](REVIEW-BETA.md), in two halves: the engine in `feat/sheetlight-ironcalc`, the interface and the build in `feat/sheetlight-beta2`.
The answers are under each finding.

`src-tauri/tests/app/day.mjs` is a day of work with the keyboard and the mouse, and the same steps done by Excel (`files/day.py` writes `files/day.json`).
With `SHEETLIGHT_KEEP=file.xlsx` it leaves what it saved, and `python day.py check file.xlsx` opens it in Excel and says what is different.

## State

| | |
| --- | --- |
| Done | real app tests, S1 to S9, H1 to H6, the medium and low ones, licenses and `npm audit`, filter buttons of tables, pictures |
| Open | the section "Functions", in the other branch |
| When merging IronCalc 0.9.1 | take out of `src-tauri/src/engine/workbook/doubtful.rs` the rules of what it corrects, and run `qa.ps1` whole |

`cargo test` and `cargo build` leave an exe that looks for the development server: build the app again before its tests.

How to run them, from `apps/sheetlight`:

```
npx tauri build --debug --no-bundle      # the app the tests start
npm run test:app                         # all, or with part of a title: npm run test:app -- S2
cd src-tauri && cargo test
```

Processor time against `93f2e8f` (optimized build, a workbook of 60,000 rows by 12 columns with 20,000 formulas, medians of 11 alternating
runs): opening it eight times 1.75 and 1.77 s, typing 100 cells 3.45 and 3.52 s, saving 0.92 and 0.91 s. Scrolling was not
measured.

To measure on an idle PC: `npm run bench`, and `cargo test --release --lib big_csv_bench -- --ignored --nocapture`.
