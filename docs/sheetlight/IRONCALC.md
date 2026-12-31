# Our copy of IronCalc

Branch `feat/sheetlight-ironcalc`, its own git worktree, started from `feat/sheetlight-fidelity`.
The copy of the engine is <https://github.com/sergiiopm/IronCalc>, branch `sheetlight`, and a clone next
to this worktree (`fork` is the copy and `origin` the repository of the authors).

## Where this stands

31 December 2026: the copy is at `b9ce2dd7`, with number 22: the dates that a file keeps as text (`t="d"`)
were `#N/IMPL`. A real workbook gave 2,011 wrong results of 2,781 for twelve such dates.

30 December 2026, for beta 9: the copy was at `44c71acf`. While sending number 14 to the authors we found that a
minus before a product in parentheses was written without them, so `=C1/-(A1*B1)` became `=C1/-A1*B1`, also in the
files of Excel when they were opened. Nothing is half done.
What rows do not do as in Excel is in `apps/sheetlight/docs/qa/FINDINGS.md`.

## Goal

The formulas of Sheetlight give the results of Excel. What IronCalc works out differently is
corrected in a copy of ours and offered to its authors, one pull request for each subject. The first
to go are the wrong values that come **without an error**, because nobody notices them.

## Rules

- What Excel does is the truth: ask it (`tools/excel-qa`), do not trust the documentation or memory.
- Each correction is one commit with its test, in the style of IronCalc (`FIX: …`,
  `base/src/test/test_*.rs`), and knows nothing of Sheetlight.
- Before a commit: `cargo fmt`, `cargo test`, and clippy with the options of the `Makefile` of IronCalc.
- Never commit a path of this PC. To try the copy, make `apps/sheetlight/src-tauri/.cargo/config.toml`
  (not committed, nor the `Cargo.lock` that it changes):

  ```toml
  [patch."https://github.com/sergiiopm/IronCalc"]
  ironcalc = { path = "<copy>/xlsx" }
  ironcalc_base = { path = "<copy>/base" }
  ```

- Nothing is published from here: the fork and the pull requests are made by the coordinator.

## State

31 December 2026. `Cargo.toml` points to the copy, commit `b9ce2dd77f82d3942142f189fe291ebb9a6a563a`:
IronCalc 0.9.1 (`119aada6`), the 22 changes below, and a test that nests every operator in every other one. Built from
there, all the tests pass, and `qa.ps1 roundtrip` and `values` give what they gave.
With `ad0598b6`, `qa.ps1 edit` (505 pairs, none refused or repaired by Excel).

Four pull requests are sent: 1 and 2 are in IronCalc, and 3 and 14 wait for an answer. The other branches `pr/…`
are only in the clone. Nothing is written to the authors without the maintainer deciding it.

After changing the `rev`: `cargo test`, and take out of `apps/sheetlight/tests/corpus/known-gaps.json` what
the tests say that passes now. `whole_ranges`, in `engine/workbook/formulas.rs`, was for ranges that the
copy no longer intersects; it does no harm, and it can be taken out when the branches are together.

Different from Excel, with `qa.ps1 values`:

| Engine | `30-functions` (602) | `31-edge-cases` (4,267) |
|---|---|---|
| 341ec87, the one before | 40 | 800 |
| 0.9.1, `119aada6` | 28 | 452 |
| The copy, `a3e36092` and `ad0598b6` | 17 | 111 |

Going from 341ec87 to 0.9.1 broke nothing: it needed small changes in seven files, and all the tests pass.

## Corrections

The order is the one to send them in. "On top of" says which one has to be there first; the others go
on their own on top of the `main` of IronCalc. Each has a branch `pr/<name>` in the copy that compiles
and passes the tests by itself.

| # | Branch | What was wrong | Without an error | On top of | State |
|---|---|---|---|---|---|
| 1 | `xlsx-tests-windows` | The tests of `xlsx` did not compile on Windows | — | | in IronCalc, #2035 |
| 2 | `datedif` | `DATEDIF` with `"yd"` and `"md"` | yes | | in IronCalc, #2036 |
| 3 | `text-order` | Order of texts: ñ, accents, signs, hyphens | yes | | sent, #2037 |
| 4 | `criteria` | `COUNTIF`, `SUMIF`…: `<>text`, `<=text`, blanks, wildcards | yes | 3 | ready |
| 5 | `arrays-in-single-values` | `SUMPRODUCT(1/COUNTIF(r,r))`, `SUM(LARGE(r,{1,2,3}))` | some | 4 | ready |
| 6 | `legacy-intersection` | `SUMPRODUCT((MONTH(r)=1)*r2)` read from a file | some | 5 | ready |
| 7 | `lookups` | `MATCH` with −1, `XLOOKUP` in arrays, `INDEX` with one number | some | 5 | ready |
| 8 | `averages` | `AVERAGE(IF(…))`, `STDEVA`, `VARA`… with logical values and texts | yes | 7 | ready |
| 9 | `rounding-errors` | `1.1-1-0.1`, `INT(4.35*100)`, `MOD`, equality with 15 digits | yes | 6, 8 | ready |
| 10 | `number-formats` | `TEXT` with fractions, `@`, and dates out of range | yes | 4 | ready |
| 11 | `texts-as-numbers` | `VALUE("16:48")`, `"(5)"`, `"1 1/2"`, dates with names | no | 10 | ready |
| 12 | `offset-rank-sheet` | `OFFSET` with negative sizes, `RANK`, `SHEET(ref)`, `CELL("address")` | no | 7 | ready |
| 13 | `empty-cells` | `MIN(IF(…))`, `AVERAGE(IF(…))` skipped the empty cells | yes | 8 | ready |
| 14 | `power-parentheses` | `2^3^2` was written `(2^3)^2`, and a long chain overflowed the stack. `C1/-(A1*B1)` was written `C1/-A1*B1`, and `(-(A1*B1))^2` was `-A1*B1^2` | yes | | sent, #2038 |
| 15 | `filtered-rows` | `SUBTOTAL(9, …)` counted the rows hidden by hand in a sheet with a filter | yes | | only in `sheetlight` |
| 16 | `table-references` | `T[]`, `[ [#All], [c] ]`, capitals, columns with a new line; `SHEET(T[])` | no | | only in `sheetlight` |
| 17 | `formula-at` | A formula that is not in a cell (data validations), and tables that change | — | 16 | only in `sheetlight` |
| 18 | `rules-without-format` | A conditional format without a format of its own painted with the first one of the workbook | yes | | only in `sheetlight` |
| 19 | `single-values` | `@` before `ROUND(name,2)` and `INDEX` with `MATCH`; typed, they were saved as dynamic arrays | no | 6 | only in `sheetlight` |
| 20 | `searched-ranges` | 5,000 `VLOOKUP` over 20,000 rows took 16 s at each edit: every one read the whole column | — | 4, 7 | only in `sheetlight` |
| 21 | `typed-heights` | Typing several lines or in a large font set a height for the row, too small and as if by hand | yes | | only in `sheetlight` |
| 22 | `iso-dates` | Dates kept as ISO 8601 text in the file (`t="d"`) were `#N/IMPL!`, and what read them an error or the value of an `IFERROR` | some | | only in `sheetlight` |

0.9.1 already corrected `CONVERT` of temperatures, `SECOND`, `AGGREGATE`, `AREAS`, unions and
intersections, `LOOKUP(2,1/(…))`, `UPPER("ß")` and dates of 1900.

## Still different

In [`FINDINGS.md`](../../apps/sheetlight/docs/qa/FINDINGS.md), "Open: results", with how each one is noticed.

A formula with 20,000 nested parentheses overflows the stack of the parser. The limit is in Sheetlight
(`xlsx_package/limits.rs`, branch `feat/sheetlight-review-fixes`), which says why it refuses the file. A
limit in the parser would turn the formula into an error. Two things were left:

- Chains such as `----1` pass that limit up to 32 KB, and with 64 MB of stack about 32,000 levels
  brought the app down, with the old engine and with ours. The stack is now 256 MB (`ENGINE_STACK`).
- The engine wrote `2^3^2` as `(2^3)^2`, so a long chain of powers became nested parentheses. It is
  corrected in the copy (number 14).

## Speed

Processor time of a full recalculation in a release build, alternating engines, as part of that of 0.9.1:

| Formulas | Against 0.9.1 | Against 341ec87 |
|---|---|---|
| Chain of 100,000 | 1.0 | 0.9–1.0 |
| 100,000 simple ones (`IF`, `ROUND`, `SUM`, `&`) | 0.8–0.9 | 0.9–1.0 |
| `SUMIF`, `COUNTIFS` on 20,000 rows | 0.4 | 0.65 |
| `VLOOKUP`, `MATCH`, `XLOOKUP` on 20,000 rows | 0.25 | 0.3 |
| `SUM`, `STDEV`, `MEDIAN` on 20,000 rows | 1.0 | 0.02 |
| `SUMPRODUCT`, `SUM(IF(…))` on 20,000 rows | 0.5 | 0.35 |
| `TEXT`, `VALUE` | 0.6 | 0.6 |

5,000 formulas that search the same 20,000 rows, seconds of one evaluation in a release build (number 20):
`VLOOKUP`, `INDEX(MATCH)` and `XLOOKUP` 0.03, `COUNTIF` and `SUMIF` 0.06, `SUMIFS` with two criteria 0.43. Before,
16 for `VLOOKUP`. Where each formula reads another range (`SUMIF($A$2:A2,…)` copied down) nothing is shared: 12 s.

The PC was in use. To repeat it on an idle one, with the copy and without it:
`cd apps/sheetlight/src-tauri && cargo bench --bench engine -- recalc edit_big`.

## Bring the changes of the authors

In the copy, with `origin` being the repository of the authors:

```bash
git fetch origin
git rebase origin/main sheetlight    # the corrections they took disappear on their own
# after the tests: push to `fork`, and the new commit in `Cargo.toml`
cargo test && cargo clippy --all-targets --all-features -- -D warnings
```

Then, in Sheetlight, `cargo test` and `qa.ps1 values`, `roundtrip` and `edit`: the figures above must
not get worse. If they do, stay on the revision before and write here why. Rebase the branches
`pr/…` that are still open too.
