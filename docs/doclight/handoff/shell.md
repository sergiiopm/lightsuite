# Shell handoff

State on 2026-12-25, 02:00. The app still runs the old editor: `App.tsx`, `src/components`,
`src/hooks`, `src/files`, `src/lib`, `index.css`, `src-tauri` and `package.json` are untouched.

## Done
- `src/app/i18n.ts`: es and en catalogs per area, `registerMessages`, typed `t(key, params)`,
  `translate(key)` for run-time keys, plurals with `one|many` and `count`, `useLanguage`.
- `src/app/locales/common.{es,en}.ts` and `common.ts`, the pattern for the other areas.
- `src/app/shortcuts.ts`: `formatShortcut` and `matchesShortcut` for "Mod+Shift+K".
- `tests/app/i18n.test.ts` covers the three.

## Half done, on disk and not committed
Everything below passes `tsc` and has never been rendered or tested. Nothing imports it yet.
- `src/ui/Button.tsx`: `Button`, `IconButton` (tooltip, pressed or mixed, caret).
- `src/ui/Popover.tsx`: `Popover`, `Menu`, `MenuItem`, `MenuLabel`, `MenuSeparator`, over the native popover.
- `src/ui/Dialog.tsx` over the native dialog, `src/ui/SidePanel.tsx`.
- `src/ui/fields.tsx`: `Field`, `TextField`, `NumberField`, `Select`, `Checkbox`.
- `src/ui/tooltip.ts`: one tooltip for any `data-tip`. `installTooltips()` must be called at startup.
- `src/ui/input-mode.ts`: `fromKeyboard()`, used to skip motion.
- `src/ui/ui.css` (needs `tokens.css` loaded before it), `src/ui/index.ts`.

To check first: a tooltip inside a modal dialog, focus return when a popover closes, a second click
on a menu button, `appearance: base-select` in WebView2.

## Next steps
1. Render the primitives in headless Chromium, light and dark, fix, and commit `src/ui`. The features
   agent needs them.
2. Document store outside React: one `Editor` per tab from `createDoclightEditorOptions` plus the
   `pagination` plugin, its own element per tab, hidden tabs kept laid out, scroll saved per tab.
   Update the bar after paint, so it does not add to typing latency.
3. Shell on the mockup: title bar, tabs, contextual bar with overflow, outline, status bar, palette,
   context menus. Call `registerFeatures()` from `src/features/index.ts` once it exists.
4. Header, footer and note editing: nested editor on `beginStoryEdit` / `endStoryEdit` for headers and
   footers, saved with `setStory`. The layout has no equivalent for notes.
5. Rust: `docx_open/new/save/media/add_media/close` over `crates/docx`, atomic save ported from
   Sheetlight's `files.rs`, fonts, recent files, watcher, snapshots, PrintToPdf.
6. Browser dev mode with JSON fixtures, Playwright flows, screenshots at 1440 and 820 px, p95 typing.
7. Last, remove the old editor, mammoth, docx, jszip, turndown, lucide, Radix and Tailwind if unused.

## Findings
- `doclightKeymap` has English Word keys. Spanish ones go through `DoclightOptions.shortcuts`:
  Ctrl+Q left, Ctrl+T center, Ctrl+D right. Also Ctrl+Shift+K is small caps there and must be the link.
- `BASE_CSS` falls back to a blue `--dl-accent`. The shell must set it to `var(--ink)`, together with
  `--dl-paper`, `--dl-auto-color`, `--dl-change`, `--dl-comment` and `--dl-find`, for both themes.
- `Session::save` takes `&self`, so saving can run off the UI thread behind an `Arc`.
- Images from Markdown have ids that start with `src:`; the shell has to resolve them from the file's folder.
