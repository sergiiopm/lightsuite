# Handoff: Slidelight

**2026-12-26. There is one branch.** `feat/slidelight` has the work of `feat/slidelight-show` and `main`. Done and committed: format, tables, the
gallery of shapes, letters typed before their time, the bar that fits, copying slides between decks, and all that the installer needs.
- The review of the first beta (`REVIEW-BETA1.md`) found one fault, corrected: a new `.rels` had no type in decks without a default for them, and
  PowerPoint refused the file. "Slidelight Beta" 1.0.0-beta.2 has it, exe and installer (`slidelight-candidate-beta2`): `node src-tauri/beta.mjs <worktree> <folder>` from `apps/slidelight`, here step by
  step with `--only`, because a turn on this PC lasts ten minutes. The installer has not been run.
  The exe of dd701b0 (`slidelight-candidate-beta1`) has no hooks of the tests: links, dictionary and printing are real there. Never run the tests on it.
- Next, the reviewer looks at that correction only.

Branch `feat/slidelight`, from `main`. Never merge or push `feat/slidelight-discovery`:
its history holds a font that is not ours to publish.

## Goal

Build Slidelight, the PowerPoint alternative of Lightsuite: Tauri 2, Rust, React 19,
TypeScript, Vite, as Doclight. The interface is **Guion** (`design/guion.html`, the reference
for behaviour and looks): the deck is one text, the script, and slides compose themselves
from it. Phase 1 was a plan, the three main risks proved with PowerPoint as the judge, and an
app that runs end to end. Later phases are split among agents as `PLAN.md` says.

## Decisions taken

- Guion in its cheaper form: decks written here have a script; imported decks are edited on the
  slide, with a script beside it only to read, and only where it can be trusted.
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
- Own identifier (`com.slidelight.app`, and `com.slidelight.beta` for the beta) and data folder. Nothing installed on this PC. The installer offers
  Slidelight in "Open with" and takes no file type.
- **Office**: PowerPoint is single instance. Before a run check that no POWERPNT.EXE
  exists; if one does, wait. Close only what you started, by its pid, never `taskkill /im`.
- Never the user's own files. Samples of others enter the repo only with a license recorded.
- The repo is public: no personal data, names or local paths in files or metadata.
- The PC is shared: no absolute timings.
- Code and docs in English, reports in Spanish. State only what was verified.

## The task in hand

1. **Done.** Area A of `PLAN.md`, the slide canvas.
2. **Done.** Area B, pictures and compositions. Its handoff is `PICTURES.md`.
3. **Done.** Area C, the script, in this order:
   1. Writing must feel perfect, since the whole app rests on it: letters on the slide within 50 ms also in long
      decks, caret, selection across slides, undo, paste from Word and the web, Enter, Tab and Backspace at
      every edge, dead keys and accents. Nothing typed is ever lost.
   2. Copy shapes and pictures between slides and between decks.
   3. Drag to reorder slides and lines, sections, links, find and replace.
   4. Spelling with the Windows dictionaries, as Doclight does.
   5. The script beside an imported deck, to read, find and move, only where it can be trusted (`PPTX.md`
      measured how often it comes out well). Where it does not, the deck stays as it was.
4. **Done.** Area D, PDF, printing, presenting and transitions, merged here from `feat/slidelight-present`. Its
   handoff is `PRESENT.md`.
5. **Done.** Area E, charts, tables and fidelity. Its handoff is `FIDELITY.md`.
6. **Done.** Independent review of the whole app, `REVIEW-APP.md`. Its last part says what was done with each finding.
7. **In hand.** What it found. Format of text, tables, fill and lines in `feat/slidelight`; presenting, output, comments, damaged
   files, footers, zoom and tests in `feat/slidelight-show`, to be merged there.

Every edit is opened in PowerPoint without repair, only the touched parts change, and it is checked
through the real app. At each milestone a runnable copy with a **new name** goes to
`slidelight-candidate`, beside the worktrees. The owner may have an older one open: never
overwrite or close it.

## State on 2026-12-25

| Read | For |
|---|---|
| `PLAN.md` | phases, who owns which paths, list for the beta |
| `ARCHITECTURE.md` | model, the one way out, undo, script, canvas, commands, borrowed files |
| `PICTURES.md`, `PRESENT.md`, `FIDELITY.md` | areas B, D and E |
| `REVIEW-APP.md` | the review of the whole app, and what was done |
| `RISKS.md` | the three risks and how to prove them again |
| `PPTX.md`, `REVIEW.md` | the format, and the review of the first spike |

### Works in the real app

- **Script**: live slide; Enter twice makes a slide; compositions chosen by the text or by hand; bold, italic,
  links, lists with levels, notes; paste from Word and the web with its lists and links; lines and slides taken by
  their margin; sections with names; spelling with the dictionaries of Windows, with its own menu.
- **Slides**: duplicate, move, delete, hide. Undo and redo of everything.
- **Canvas**, in decks of both kinds: take one, several (Shift, band, Ctrl+A) or the inner shape of a
  group; move, resize, turn, snap with guides, align, distribute, order, group, delete; copy and paste, also to
  another deck; draw text boxes, 41 shapes and 7 lines from a gallery with search, lines that join shapes and follow them; write in empty places
  of imported slides; boxes that grow with their text. Typing over a taken shape writes in it, in place of what it said.
- **Format** of letters, paragraphs, fill and line, on the slide and in the script, for a part of a text, whole shapes or several, and
  copying it from one to another.
- **Tables**: writing in the cells, Tab and the arrows, rows and columns, dragging their edges, format, and new ones.
- **Links** to addresses and to slides, in the script. They work while presenting.
- **Find and replace** (Ctrl+F, Ctrl+H, F3), in the script, the slide and the notes of decks of both kinds, with whole
  words and regular expressions.
- **Script beside an imported deck**, when at least half of its slides come out good and at most one in ten poor: 25 of
  the 49 public decks that were measured. A line goes to its shape, two clicks write in it on the slide, the number
  moves the slide, and a slide that reads poorly is shown drawn. A switch goes back to the slides and is
  remembered. It cannot be typed in: `PPTX.md` tells why.
- **Pictures, themes and layouts** (`PICTURES.md`). **PDF, printing, two screens and transitions** (`PRESENT.md`).
- **Videos, sounds and animations** when presenting (`PRESENT.md`). The PDF and the dialog of print say before going on what they do
  not draw, and on which slides.
- **Comments** of both kinds, to read: how many, a mark on the slide and a panel with their answers.
- **Damaged decks**: a slide that cannot be read is shown as damaged, is never written, and the rest goes on. The same when a layout, a theme
  or a picture is missing. When what is missing leaves nothing to open, the message names the part.
- **Footer, date and number** (Ctrl+K, "pie"), in one slide or in all, with or without the covers. A new slide has them when its layout or
  its master asks for them, as in PowerPoint, and also when most of the nearest slides do.
- **Zoom** from 10 to 400 % (Ctrl and the wheel, +, - or 0, and the status bar). Something dragged to the edge moves the slide.
- **Files**: tabs, new, open, drop, save, save as; recovery after a crash; files changed outside.
- Ctrl+K, light and dark, Spanish and English.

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

- Unit tests, engine, native side and every test in the real app pass: the numbers of the last run are at the end
  of this section.
- PowerPoint opens without repair what the tests leave of the engine, links, sections, order, rewriting and pasted
  shapes (`PPTX_CASES`, `--shots` and `judge.py`).
- Reading an imported deck changes nothing: opened, read and saved, every part is the same. Moving a slide changes
  only `presentation.xml`.
- Screenshots at 1440 and 820 px, light and dark, looked at one by one.

Last run, 2026-12-26, with the copying of slides in: 160 engine tests, 21 of `crates/drawing`, 30 of the native side, 122 units, and 240 in the
real app, on the very exe of the beta.
Next to others on a busy PC some fail when the disk stops for seconds, each time others; `beta.mjs` repeats those by themselves. The app holds real keys
while it undoes, and what a test makes by itself (a paste, a click) went before them: `settle()` of the harness waits. The packages of Tauri in
`package.json` go with the version of the crate, or `tauri build` refuses.
PowerPoint opened without repair the decks of the new shapes and tables. Before the branches were joined it had opened 139 of the 140 decks that
the tests leave; the other one is damaged by its test on purpose.

`speed.mjs`, release build, with other agents compiling: letter on the slide 26 ms (95 %: 45), and 32 ms (95 %: 52 to 61) in a
deck of 400 slides, over the target of 50. The copy before area C gave the same on the same loaded PC, and both met it earlier
that day with less load (10 to 14 ms). To be measured again on an idle one.

### Known limits

- **Not there yet**: inserting or editing charts, SmartArt, videos and sounds; making animations; writing or answering
  comments.
- **Tables**: cells are not merged nor split, only kept; a table pasted from outside does not spread over the cells of another one; Ctrl+Tab
  does not write a tab in a cell.
- **Copy format** while a text is written: a key pressed while another change of format is still running, and a click on another shape before
  it ends, is about the other shape. With whole shapes that needs a key between two clicks, all within the time of one change.
- The gallery has what is used most, not the 187 presets. The others are drawn, moved and kept, and cannot be made.
- Videos linked in the network or in the internet are never opened, only told. WMV, AVI and any codec that WebView2 lacks do not play.
  A sound that goes on across slides stops with its own. Animations: emphasis, paths and those started by another object stay still.
- The date of a footer is shown as of today in the usual formats of nine languages. In any other it shows the text that is stored.
- "In all" does not write in the master that new slides have footers, so in PowerPoint a slide added later may come without them.
- Seen big, the slide does not go by itself to what find or a comment points at, only to what is chosen with Tab.
- What a kill left beside a deck is cleaned at the next start only in folders of disks of the PC that hold recent files, and only when its deck is
  still there. Elsewhere it waits for a later save, as before.
- Bent connectors follow their shapes but are not routed again around them.
- SmartArt is not resized; embedded objects and controls are not copied; places of text and tables do not go into groups.
- Whole slides are not copied between decks. Sections cannot be folded.
- Links are edited in the script only, not on the canvas of imported decks. The PDF does not follow links between slides.
- Find does not look inside SmartArt or charts.
- The menu with spelling suggestions is of the script. A text on the slide and the notes have that of the web view.
- The script of an imported deck is judged once, when it opens. It says nothing of tables but their name, and the
  footers typed by hand that it hides are those equal in half of the slides.
- Deleting a place with text removes it at once. PowerPoint first leaves it empty. Empty places for charts or tables are not filled.
- The rest, with its owners, is in `PLAN.md`.

### Not checked, for the reviewer

- Real decks of users, a screen reader, touch, a scale of Windows other than this PC's.
- Pasting from a real Word: the HTML of the tests is written after what Word gives.
- "Paste" in the menu of the script reads the clipboard of a page in the tests. Whether WebView2 asks for
  permission with the real one was not seen. Ctrl+V does not go that way.
- The red underline did not show at once after pasting, only after typing. It was not looked into.
- Opening in PowerPoint with its repair dialog visible: it ran without alerts, in which case a
  file it would repair fails to open.
- Speed on an idle PC.
- The installer: it is built, and nobody has installed, updated or removed the app with it.

Any build with a data folder of its own (`SLIDELIGHT_DATA_DIR`) never opens a browser nor changes the dictionary of the person: it writes
to `opened` and `learned` in that folder (`trouble.rs`).

## Copying slides between decks (`feat/slidelight-show`, 2026-12-26)

- Done, with tests in the engine (`crates/pptx/tests/carry.rs`) and in the app (`tests/app/slides.test.mjs`).
- Engine, `carry.rs`. The clipboard keeps a clone of the source `Deck`, which shares its bytes. `Edit::PasteSlides` brings each slide with
  what hangs from it, parts that several share once. `again` puts them in the place of the last change, so keeping the look they had is
  the same entry of the history, and only when nothing else was changed since.
- Look of here: the layout of the same `type`, then the same name; if none, that layout is added to the master here. No empty places are
  added, and the background and color map of the slide go, as in PowerPoint. Look of there: its master comes once, whatever is pasted later.
- Another size: loose shapes and letters by the smaller ratio, centered. Places of a kept master by width and height apart, and its letters
  by the smaller ratio, which was not checked against PowerPoint.
- A footer, date or number that has no place here keeps the one it had. What PowerPoint does then was not looked at.
- Sections do not come. Comments come with their authors. Links to slides that did not come are taken off and told by the name of the shape.
- Duplicate and hide act on one slide, even with several marked.
- A strict Open XML file and a normal one cannot be mixed. Nothing is pasted, and it says why.
- App, `src/slides/`. `marks.ts` is what is taken in the list, `clipboard.ts` the clipboard. The key goes in `data-slides` of the HTML.
- In a script, words copied from end to end of its slides go to another script as slides, with their shapes. Within the same one, or when
  only a piece is selected, they are words, as always.
- The app has one window (single instance), so copying goes between tabs.

## Build, open and test

    npm install                                                          # apps/slidelight
    npm run build
    cargo build -j 6 --release --features tauri/custom-protocol          # src-tauri
    target/release/slidelight.exe

    node src-tauri/notices.mjs                                           # licenses of what is inside, after changing a dependency
    npm test                                                             # script editor and canvas arithmetic
    cargo test                                                           # src-tauri; with --release in crates/pptx and crates/drawing
    npm run test:app                                                     # real app, five windows at a time (JOBS), about three minutes; with four the dialogs of Windows are not late on a busy PC; what it needs is in tests/app/all.mjs
    node tests/app/reading.test.mjs --shots <folder> --deck <file>       # the script beside another deck, in pictures
    node tests/app/show.test.mjs --shots <folder>                        # pictures of the window
    node tests/app/canvas.test.mjs --shots <folder>                      # the same of the canvas, with its decks
    node tests/app/speed.mjs                                             # against the targets

Without `tauri/custom-protocol` the app looks for the server of `npm run dev`, port 1430.
`SLIDELIGHT_DATA_DIR` gives it another data folder. Tests run on a desktop that nobody sees.

## Next

1. After the beta, first of all:
   - A click just below the title of a new deck should make a line of text. Now it goes to the notes.
   - Letters lost at times in the last cells of a table with keys at machine speed (0 ms apart). See `leaveCell` in `src/stage/live.ts`: the loss is silent.
   - Slide 6 of `template-Pitchbook` numbers a list (2)(3)(4) in the PDF, and PowerPoint (1)(2)(3). Cause not found; the file does not change.
2. `packages/ui`, `crates/opc` and `crates/desk` when Doclight's beta is closed.
