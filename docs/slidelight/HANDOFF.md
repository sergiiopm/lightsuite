# Handoff: Slidelight

Branch `feat/slidelight`, from `main`. Never merge or push `feat/slidelight-discovery`:
its history holds a font that is not ours to publish.

## Goal

Build Slidelight, the PowerPoint alternative of Lightsuite: Tauri 2, Rust, React 19,
TypeScript, Vite, as Doclight. The interface is **Guion** (`design/guion.html`, the reference
for behaviour and looks): the deck is one text, the script, and slides compose themselves
from it. Phase 1 was a plan, the three main risks proved with PowerPoint as the judge, and an
app that runs end to end. Later phases are split among agents as `PLAN.md` says.

## Decisions taken

- Guion in its cheaper form: decks written here have a script; imported decks open without
  one and are edited on the slide.
- Never lose anything of an imported file: saving patches the original package.
- Closed style: neutral greys, light and dark, Schibsted Grotesk, color only in the isotype
  (`packages/brand`), own icons, title bar with tabs, one contextual bar, Ctrl+K. Nothing scales
  when pressed or opened, nothing from the keyboard is animated. No generic "AI" looks.
  Interface work follows the skills emil-design-eng and animate.
- `ui`, tokens, fonts and i18n are Doclight's, through an alias. `apps/doclight` and
  `crates/docx` are not edited while its beta closes. What to share later is in `ARCHITECTURE.md`.
- Spanish and English, following the language of Windows.

## Limits

- Work only in the worktree of the branch. No push, merge into main, version bump or release.
  Commit often with explicit paths, Conventional Commits, and the co-author line of the agent.
- Doclight has priority: one heavy process at a time, `-j 6`. One target folder, no debug
  info, under 8 GB (3.3 GB now with debug and release).
- Own identifier (`com.slidelight.app`) and data folder. Nothing installed, no file associations.
- **Office**: PowerPoint is single instance. Before a run check that no POWERPNT.EXE
  exists; if one does, wait. Close only what you started, by its pid, never `taskkill /im`.
- Never the user's own files. Samples of others enter the repo only with a license recorded.
- The repo is public: no personal data, names or local paths in files or metadata.
- The PC is shared: no absolute timings.
- Code and docs in English, reports in Spanish. State only what was verified.

## State on 2026-12-25

Phase 1 is finished and committed. Nothing is half done.

| Read | For |
|---|---|
| `PLAN.md` | phases, who owns which paths, list for the beta |
| `ARCHITECTURE.md` | model, the one way out, undo, commands, borrowed files |
| `RISKS.md` | the three risks and how to prove them again |
| `PPTX.md`, `REVIEW.md` | the format, and the review of the first spike |

### Works in the real app

Script and live slide; Enter twice makes a slide; Cover, Title and text, Columns and Figure,
chosen by the text or by hand; bold, italic, lists with levels, notes; duplicate, move and delete
slides; undo and redo of all of it; text pasted from outside becomes slides; moving a box; tabs,
new, open, drop, save, save as; recovery after a crash; files changed outside; text, notes and
order of imported decks; full screen presentation; Ctrl+K; light and dark; Spanish and English.

### Checked

- Engine 53 tests, native side 19, script editor 44, real app 40.
- PowerPoint: see "The same, through the app" in `RISKS.md`.
- Screenshots at 1440 and 820 px, light and dark, looked at one by one.

### Known limits

The list with its owners is in `PLAN.md`. Also: temporary files are called `~doclight-*`.

The real app tests were run many times side by side. Two failures were seen once each and not
again: "no file dialog", where the test started a window while the web view of the one before was
still ending (it now waits), and "not written" after Save as in `samples`, **whose cause was not
found**. If it comes back, the message now says which windows and notices were open.

### Not checked

- Real decks of users, a second screen, a screen reader, touch, a scale of Windows other than this PC's.
- Opening in PowerPoint with its repair dialog visible: it ran without alerts, in which case a
  file it would repair fails to open.
- Speed on an idle PC.
- Installer: there is none.

## Build, open and test

    npm install                                                          # apps/slidelight
    npm run build
    cargo build -j 6 --release --features tauri/custom-protocol          # src-tauri
    target/release/slidelight.exe

    npm test                                                             # script editor
    cargo test                                                           # src-tauri; with --release in crates/pptx
    npm run test:app                                                     # real app, 40 s; what it needs is in tests/app/all.mjs
    node tests/app/show.test.mjs --shots <folder>                        # pictures of the window
    node tests/app/speed.mjs                                             # against the targets

Without `tauri/custom-protocol` the app looks for the server of `npm run dev`, port 1430.
`SLIDELIGHT_DATA_DIR` gives it another data folder. Tests run on a desktop that nobody sees.

## Next

1. The owner tries the app and confirms the split of phase 2 in `PLAN.md`.
2. Start with A, B and C, each in its worktree. D and E after them, or beside if the PC allows.
3. `packages/ui`, `crates/opc` and `crates/desk` when Doclight's beta is closed.
