# Slidelight plan

A light, open source alternative to PowerPoint for Windows, part of Lightsuite. MIT.
Interface in Spanish and English, following Windows.

## Principles
- **Write first.** A deck written here is a text. Slides follow it.
- **Never lose anything of a file.** Saving patches the original package.
- **What it saves, PowerPoint edits normally.** Layouts and placeholders, not loose boxes.
- **Quiet.** Neutral interface, one contextual bar, Ctrl+K, nothing from the keyboard moves.
- Decks made by others are edited on the slide. Beside it, a script to read where it can be trusted.

## Speed targets of the first version
On an idle PC, release build. `apps/slidelight/tests/app/speed.mjs` measures them.

| What | Target |
|---|---|
| Start until one can type | under 1 s |
| Open 100 slides until the first is seen | under 1 s |
| Letter in the script, 100 slides | under 16 ms, 95 % |
| That letter on the slide | under 50 ms, 95 % |
| Change slide | under 50 ms, 95 % |

All were met on 2026-12-25 on a PC doing other work, which is a hint and not a measure.
Run `node tests/app/speed.mjs` on an idle one.

## Phases

### 1. Base (done)
Model, the three risks (`RISKS.md`), an app that runs end to end. What it does and what it lacks is in `HANDOFF.md`.

### 2. In parallel, one agent for each area
Each owns its paths. `session.rs` gets commands by adding variants to `Edit`; the page, by adding files and
one line in `shell/commands.ts`. Changes to another area are asked for, not made.

| Area | Owns | Delivers |
|---|---|---|
| **A. Slide canvas** | `src/stage`, `crates/pptx/src/{arrange,shapes}.rs` | resize, turn, snap, align, order, group, multiple selection, text boxes and shapes, connectors that follow |
| **B. Pictures and compositions** | `crates/pptx/src/{compose,template,media}.rs`, `src/looks` | insert, crop, replace pictures; With picture, Quote and Table; theme colors and fonts; change layout in imported decks |
| **C. Script** | `src/script`, `crates/pptx/src/lines.rs` | sections, drag to reorder, links, find and replace, spelling, script beside imported decks to read and move |
| **D. Presenting and output** | `src/present`, `src/print`, `src-tauri/src/{screens,page}.rs` | second screen with the script as teleprompter, basic transitions, PDF and printing |
| **E. Fidelity** | `crates/drawing`, `crates/pptx/src/render.rs`, `tools/pptx-qa` | charts, tables, metafiles, tabs, right to left, substitute fonts, autofit on imported decks |

What phase 1 left short, and whose it is:

- A: **done**, see `HANDOFF.md`. Left: routing bent connectors, colors of shapes.
- B: **done**, see `PICTURES.md`.
- C: **done**, see `HANDOFF.md`. Left: copying whole slides between decks, folding sections, links on imported slides.
- D: **done**, see `PRESENT.md`.
- E: **done**, see `FIDELITY.md`. Left: right to left, less common charts, patterns, 3D. Autofit of imported texts keeps
  the stored step until they change.

A and E both touch what is drawn. A reads `data-id` and the places. It wrote three small things in files of E:
`sites()` in `geometry.rs`, and in `render.rs` the count behind `data-nth` and the reading of `spAutoFit`.

### 3. Hardening
Independent review, real decks, speed, accessibility, installer, first beta.

## Needed for a first beta
- [ ] Everything of phase 1 passes in the real app on real decks (so far on our samples)
- [x] Pictures: insert, replace, crop, With picture
- [x] Canvas: resize, align, text boxes and basic shapes
- [x] Format of text: font, size, bold, italic, underline, color, alignment, bullets, levels and spacing, in the script and on the slide
- [x] Fill and line of shapes
- [x] Write in the cells of tables of others
- [x] A gallery of shapes, with search
- [x] Order of slides by dragging, sections, find
- [x] Presenter view with the script on a second screen
- [x] PDF, which says before what it does not draw
- [x] Videos, sounds and animations by click when presenting
- [x] Comments are seen
- [x] A damaged slide does not close the deck
- [x] Footer, date and number
- [x] Zoom of the slide
- [ ] Bar, line, pie and scatter charts are drawn. A deck with others says so when it opens
- [x] At least one theme besides the first
- [x] Animated paragraphs are renumbered when lines come or go
- [ ] Independent review without open serious findings
- [ ] Installer beside PowerPoint, without taking the `.pptx` association

## Not in 1.0
Macros, cloud, live co-authoring, editing masters, SmartArt and 3D, morph.
