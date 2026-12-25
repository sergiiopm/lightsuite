# Native side handoff

Owns `apps/doclight/src-tauri/**`, `apps/doclight/src/app/backend*.ts` and `crates/docx`.

## Done
- `src/app/backend.ts`: the typed API, with es and en error texts (`describeError`). `backend.native.ts`
  calls Rust, `backend.browser.ts` runs on JSON fixtures and is driven by tests through `window.doclight`.

## Half done
- The Rust commands behind `backend.native.ts` do not exist yet.
