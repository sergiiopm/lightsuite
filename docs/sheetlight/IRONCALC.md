# Our copy of IronCalc

Branch `feat/sheetlight-ironcalc`, its own git worktree, started from `feat/sheetlight-fidelity`.
The copy of the engine is another repository, next to it, in the branch `sheetlight`.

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
  [patch."https://github.com/ironcalc/IronCalc"]
  ironcalc = { path = "<copy>/xlsx" }
  ironcalc_base = { path = "<copy>/base" }
  ```

- Nothing is published from here: the fork and the pull requests are made by the coordinator.

## State

25 December 2026. `Cargo.toml` points to IronCalc 0.9.1 as its authors publish it (`119aada6`), without
the corrections. **They reach Sheetlight when the copy is on GitHub**: change the address and the
`rev` of the two lines of `Cargo.toml`, and then

1. `cargo test`, and take out of `tests/corpus/known-gaps.json` what the tests say that passes now;
2. see if `whole_ranges` in `engine/workbook/formulas.rs` is still needed: the copy no longer
   intersects those ranges;
3. put the new figures in `apps/sheetlight/docs/qa/FINDINGS.md`.

Different from Excel, with `qa.ps1 values`:

| Engine | `30-functions` (602) | `31-edge-cases` (4,267) |
|---|---|---|
| 341ec87, the one before | 40 | 800 |
| 0.9.1, `119aada6`, the one of `Cargo.toml` | 28 | 452 |
| The copy, with the corrections | 17 | 111 |

Going from 341ec87 to 0.9.1 broke nothing: it needed small changes in seven files, and all the tests pass.

## Corrections

The order is the one to send them in. "On top of" says which one has to be there first; the others go
on their own on top of the `main` of IronCalc. Each has a branch `pr/<name>` in the copy that compiles
and passes the tests by itself.

| # | Branch | What was wrong | Without an error | On top of | State |
|---|---|---|---|---|---|
| 1 | `xlsx-tests-windows` | The tests of `xlsx` did not compile on Windows | — | | ready |
| 2 | `datedif` | `DATEDIF` with `"yd"` and `"md"` | yes | | ready |
| 3 | `text-order` | Order of texts: ñ, accents, signs, hyphens | yes | | ready |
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

0.9.1 already corrected `CONVERT` of temperatures, `SECOND`, `AGGREGATE`, `AREAS`, unions and
intersections, `LOOKUP(2,1/(…))`, `UPPER("ß")` and dates of 1900.

## Still different

With an error, so nobody is misled:

- Not known: `BAHTTEXT`, `GETPIVOTDATA`, `A1#`, `FORECAST.ETS`.
- References to several sheets (`Jan:Dec!A1`) and to other workbooks.
- `RANDBETWEEN` with arrays; `VLOOKUP(range,…,{2,3})` in an old array formula gives more values than Excel.

Without an error:

- `LEN`, `MID`, `REPLACE` with emoji: Excel counts two for some, the engine one.
- The last digits of `BESSELJ`, `BESSELY`, `XIRR`, `RATE`, `IMCOT`, `IMSEC`, `IMTAN`. The largest is
  one in the seventh digit, in `BESSELJ`.
- `=(1.1-1-0.1)`, with parentheses around it, gives 0 and Excel 8.3E-17.
- `SUMPRODUCT` of a single empty cell gives 0 and Excel `#VALUE!`.
- `DATEVALUE("22/08/2024")` is read even if the region puts the month first, where Excel gives `#VALUE!`.
- Numbers of more than 15 digits in a formula keep them all.

What `qa.ps1 values` counts besides is not a fault: `VERDADERO` for `TRUE`, `F1C1` for `R1C1` and the
texts `"TRUE"` and `"#N/A"` as criteria, because the Excel of the tests is in Spanish, and
`TEXTSPLIT`, `TEXTBEFORE` and `TEXTAFTER`, that it does not have.

Not corrected, from `REVIEW.md`: a formula with 20,000 nested parentheses overflows the stack of the
parser and closes the app. In the engine with its language in Spanish (Sheetlight uses it in English),
a number joined to a text keeps the point.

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

The PC was in use. To repeat it on an idle one, with the copy and without it:
`cd apps/sheetlight/src-tauri && cargo bench --bench engine -- recalc edit_big`.

## Bring the changes of the authors

In the copy, with `origin` being the repository of the authors:

```bash
git fetch origin
git rebase origin/main sheetlight    # the corrections they took disappear on their own
cargo test && cargo clippy --all-targets --all-features -- -D warnings
```

Then, in Sheetlight, `cargo test` and `qa.ps1 values`, `roundtrip` and `edit`: the figures above must
not get worse. If they do, stay on the revision before and write here why. Rebase the branches
`pr/…` that are still open too.
