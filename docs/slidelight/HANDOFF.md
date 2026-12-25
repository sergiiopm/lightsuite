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

## Phase 2, the task in hand

1. **Done.** The "Save as" that failed once: find the races, and make it impossible for a save to
   fail without the person seeing it.
2. **Done.** Hidden slides are passed over when presenting.
3. **Done.** Area A of `PLAN.md`, the slide canvas, by mouse and keyboard, with undo and with the script in step.
4. Area B is done by another agent in the worktree `slidelight-pictures`, branch
   `feat/slidelight-pictures`. This branch owns `session.rs`, the commands and the shell, and
   merges that one when its agent says that it is ready.
5. Area C comes after.

Every edit is opened in PowerPoint without repair, only the touched parts change, and it is checked
through the real app. At each milestone a runnable copy with a **new name** goes to
`slidelight-candidate`, beside the worktrees. The owner may have an older one open: never
overwrite or close it.

## State on 2026-12-25

| Read | For |
|---|---|
| `PLAN.md` | phases, who owns which paths, list for the beta |
| `ARCHITECTURE.md` | model, the one way out, undo, canvas, commands, borrowed files |
| `RISKS.md` | the three risks and how to prove them again |
| `PPTX.md`, `REVIEW.md` | the format, and the review of the first spike |

### Works in the real app

- **Script**: live slide; Enter twice makes a slide; Cover, Title and text, Columns and Figure,
  chosen by the text or by hand; bold, italic, lists with levels, notes; text from outside becomes slides.
- **Slides**: duplicate, move, delete, hide. Undo and redo of everything.
- **Canvas**, in decks of both kinds: take one, several (Shift, band, Ctrl+A) or the inner shape of a
  group; move, resize, turn, snap with guides, align, distribute, order, group, copy, delete; draw text
  boxes, five shapes, lines and arrows that join shapes and follow them; write in empty places of
  imported slides; boxes that grow with their text.
- **Files**: tabs, new, open, drop, save, save as; recovery after a crash; files changed outside.
- Full screen presentation, Ctrl+K, light and dark, Spanish and English.

### The save that failed once

**Cause found: the disk of the PC stops.** It came back in 2 of 20 runs of all the tests, with each step of the save
timed. Five separate processes got stuck writing between 17:25:10 and 17:25:11 and all were freed at 17:25:22: the disk
answered nobody for 12 s. No save was lost, all 656 ended well. The test gave up at 10 s; now it waits 30. The
app says after 6 s that the file is still being saved, counts it as unsaved meanwhile and goes on taking edits.
It is not the queue of the page, the dialog or a lock of ours.

Reading the path found real silent losses, which had nothing to do with it and are closed: a dialog that
Windows could not show was taken as "cancelled",
a text the engine refused was taken as sent, closing within a second of writing on the slide did not
ask, two decks could be saved to the same new file, errors were seen only in their own tab, and
the recovery copy was skipped during a save. Now dialogs are our own (`dialogs.rs`), what was written is read back,
and any failure stays on screen with "Try again".

### Checked

- Engine 65 tests, native side, script and canvas arithmetic 52, real app 63 in 6 files, three runs.
- 41 decks made by the engine tests (`PPTX_CASES`) and the ones saved by the canvas test open in
  PowerPoint without repair, with each shape where we say (`tools/pptx-qa/canvas.py`).
- Screenshots at 1440 and 820 px, light and dark, looked at one by one.

### Known limits

- Bent connectors follow their shapes but are not routed again around them.
- No copy and paste of shapes between slides. SmartArt is not resized; charts and embedded objects are not
  copied; placeholders and tables do not go into groups. The commands are off for them.
- Deleting a place with text removes it at once. PowerPoint first leaves it empty.
- Places that only take pictures, charts or tables are not written in. Area B fills them.
- The rest, with its owners, is in `PLAN.md`.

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

    npm test                                                             # script editor and canvas arithmetic
    cargo test                                                           # src-tauri; with --release in crates/pptx
    npm run test:app                                                     # real app, 40 s; what it needs is in tests/app/all.mjs
    node tests/app/show.test.mjs --shots <folder>                        # pictures of the window
    node tests/app/canvas.test.mjs --shots <folder>                      # the same of the canvas, with its decks
    node tests/app/speed.mjs                                             # against the targets

Without `tauri/custom-protocol` the app looks for the server of `npm run dev`, port 1430.
`SLIDELIGHT_DATA_DIR` gives it another data folder. Tests run on a desktop that nobody sees.

## Next

1. Merge `feat/slidelight-pictures` when it is ready. `holds_script` in `arrange.rs` must then count the
   pictures and the table of a script, the variants of `Edit` go together, and
   `Edit::Move` is now `Edit::Arrange`.
2. Area C, the script.
3. D and E after them, or beside if the PC allows.
4. `packages/ui`, `crates/opc` and `crates/desk` when Doclight's beta is closed.
