# tests

- `unit/` — Vitest unit tests (`npm test`). Tests may also live next to the
  code as `src/**/*.test.ts`.
- `corpus/` — realistic Spanish `.xlsx` / `.xls` / `.csv` files with
  expectations, used by the Vitest guard and the Rust tests in
  `src-tauri/tests` (private files go in `corpus/private/`, git-ignored)
- `grid/`, `editor/` — Vitest tests of those modules; `grid/browser/` runs in
  headless Chromium
- `bench/` — how to run the benchmarks (`src-tauri/benches`) and where results go
- The whole app, with real keys and files: `src-tauri/tests/app` (`npm run test:app`)

QA overview, Excel behavior spec and benchmark results: `docs/qa/`.
