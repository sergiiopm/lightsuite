# Benchmarks

Every performance target of `docs/PLAN.md`, in one command (Windows):

```bash
npm run bench                 # builds, measures the engine and then the app
npm run bench -- --no-build   # again, with what is built: one minute
npm run bench -- --jobs 6     # threads to build with
npm run bench -- --published  # with the build that is published; building takes over 10 minutes
```

Run it on an idle PC. The usual build is that of the tests and the betas, with a
lighter link than what is published, and takes about five minutes.

- **Engine** (`src-tauri/benches/engine.rs`): through the engine actor, the same path as the
  commands of the app. The big files are made on the spot (`benches/support/data.rs`) and never
  committed. On its own, and with filters: `cd src-tauri && cargo bench --bench engine -- open_csv recalc`.
- **App** (`tests/bench/run.mjs`): starts the real app and asks its page through the devtools
  protocol. It has its own identifier and browser folder and its window is out of the screen, so an
  installed Sheetlight is left alone, and only the processes it starts are closed.

CI: the **Benchmarks** workflow (`.github/workflows/bench.yml`, by hand) runs the engine part on
`windows-latest`; every CI run also does a 1 % debug run so the bench cannot rot.

## Targets

| PLAN metric | Benchmark | Target | How it is measured |
|---|---|---|---|
| Open 1M-row CSV < 5 s, browsable while loading | `open_csv`, `open_csv_es` | < 5000 ms | `openDocument` until `loading` is false; "browsable after" = when `openDocument` returns and blocks can be fetched. `_es`: same rows as a Spanish export (BOM, `;`, decimal comma, dd/mm/yyyy) |
| Open 10 MB .xlsx (~100k x 20) < 2 s | `open_xlsx` | < 2000 ms | `openDocument` on a 15 MB, 100k x 20 workbook with 100k formulas (harder than the target): `inspect` + IronCalc load + full evaluate |
| Recalc 100k chained formulas < 200 ms | `recalc_chain` | < 200 ms | `setCells` A1 on `A2=A1+1 … A100000`, wall time of the apply (full recalc) |
| Scroll / selection 60 fps, also at 1M rows | `fetch_blocks_csv`, `fetch_blocks_xlsx` | < 16 ms per viewport | `fetchBlocks` for a 50 x 20 viewport (4 blocks of 64 x 16) at random rows, the engine half of a scroll jump; the grid's 60 fps is measured by `tests/grid/browser/perf.test.ts` |
| Save (no PLAN number) | `save_csv`, `save_xlsx` | = the open budget | `saveDocument` of the opened big file |
| Edit on a big workbook | `edit_big`, `big_ops` | info | `setCells` G2 with a full recalc of 2M cells; inserting a row, deleting a column, sorting, bold and clearing a column, with the time to undo |
| Cold start < 1 s | `start` | < 1000 ms | from starting the process to the first frame with a whole sheet (`sheetlight:sheet-drawn`), median of 5 |
| Idle RAM < 150 MB | `idle memory` | < 150 MB | private working set of the app and its WebView2 processes, 8 s after starting |
| Scroll 60 fps | `scroll …` | 60 fps | time between frames during 4 s of wheel over the two big files |
| Installer < 15 MB | — | — | not measured here |

## Results

### 2026-12-25, Windows, `quick` profile

i5-13600KF, 32 GB, in use by other programs meanwhile, so take the times as a rough guide. "Before"
is the same engine bench at the start of this work, on the same PC.

| Benchmark | Target | Before | Now |
|---|---|---|---|
| start | < 1000 ms | — | 310–400 ms |
| idle memory | < 150 MB | — | 97–100 MB |
| scroll, 100k x 20 workbook and 1M row CSV | 60 fps | — | 144 fps (that of the screen), no late frames |
| start with the 100k x 20 workbook | info | — | 0.9–1.2 s |
| open_xlsx | < 2000 ms | 2605 ms | 450–670 ms |
| save_xlsx | < 2000 ms | 4334 ms | 0.9–1.7 s |
| open_csv | < 5000 ms | — | 410–510 ms |
| save_csv | < 5000 ms | — | 610–750 ms |
| recalc_chain | < 200 ms | — | 14–37 ms |
| edit_big | info | — | 145–270 ms |
| sort 100k x 20 | info | 88 s and 9.9 GB | 0.6 s |
| insert a row | info | 6.6–13 s | 0.5 s |
| delete a column | info | 3.5 s | 2.1 s |

With the big workbook open, the app takes 375 MB, 172 MB of them in the engine.

What is left to gain: deleting a column spends its two seconds in the formulas that the engine
moves one by one, and `edit_big` in recalculating everything after each edit (IronCalc #849).

### 2026-10-14 — Linux container, **debug build** (not comparable with the targets)

Machine: linux x86_64 · Intel Xeon @ 2.10 GHz (cloud VM) · 4 logical cores ·
profile **debug** · scale 1 · 1 run each. The QA box only allows debug builds,
so these numbers check that every benchmark runs end to end at full size;
unoptimized Rust is often an order of magnitude slower than the release build. The
release numbers that count come from the **Benchmarks** workflow on
`windows-latest` (to be added below by whoever runs it).

| Benchmark | Target | Debug median | Peak RSS | Detail |
|---|---|---|---|---|
| open_csv | < 5000 ms | 7243 ms | 91 MB | 1,000,001 rows x 10, 82 MB; browsable after 5 ms; detected `,` / utf-8 / `.` |
| fetch_blocks_csv | < 16 ms | 1 ms | 91 MB | p95 2.1 ms, <= 29 KB per call |
| save_csv | < 5000 ms | 8854 ms | 247 MB | 82 MB written |
| open_csv_es | < 5000 ms | 7474 ms | 247 MB | 83 MB; browsable after 5 ms; detected `;` / **utf-8-bom** / `,` |
| open_xlsx | < 2000 ms | 25968 ms | 247 MB | 100,001 rows x 20 + 100k formulas, 15.3 MB |
| fetch_blocks_xlsx | < 16 ms | 3 ms | 247 MB | p95 5.5 ms, <= 59 KB per call |
| edit_big | info | 1057 ms | 247 MB | full recalc of 2M cells / 100k formulas |
| save_xlsx | < 2000 ms | 34939 ms | 469 MB | 15.4 MB written |
| recalc_chain | < 200 ms | 245 ms | 469 MB | 100k chained formulas |

What the debug run already shows:

- **Browsable while loading holds**: `openDocument` returns in ~5 ms for a
  1M-row CSV and blocks are served while the loader streams.
- **Block fetches are far inside a frame** even unoptimized (p95 2–6 ms for a
  full viewport jump), on both backends.
- **`recalc_chain` is already ~245 ms in debug**, so the release build should
  be well under 200 ms.
- **`save_xlsx` is the slowest path** (35 s debug, 1.3x the open). Watch it in
  the release run against the 2 s budget.
