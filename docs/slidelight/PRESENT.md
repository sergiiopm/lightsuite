# Presenting and output (area D)

Branch `feat/slidelight-present`, from `feat/slidelight-pictures` at `7c33d2c`. Read `HANDOFF.md`, `PLAN.md` and
`ARCHITECTURE.md` first. `PICTURES.md` tells what came before in this worktree.

## Goals, in this order

1. **PDF**: one slide per page, exactly the size of the slide, text that can be selected and searched, sharp
   pictures, fonts included, hidden slides out by default. Also with notes, and several slides per page to hand
   out. Compared with PowerPoint's PDF. Then printing through the dialog of Windows.
2. **Presenting with two screens**: the slide on one; on the other the script as a teleprompter with the present
   line marked, the next slide and the time, as `design/guion.html` draws it. With one screen, the same view can be
   asked for. Screens connected or removed halfway, different scales, keys of keyboards and clickers, black screen,
   jump to a slide by its number, Esc always leaves. The presenter view is always dark. This PC may have only one
   screen: what could only be simulated is said.
3. **Basic transitions** stored in the file (none, fade, push), which PowerPoint plays the same. The setting for
   reduced motion is respected. Other transitions and animations of imported decks are never touched, only said not
   to be played. Animated paragraphs of imported decks keep pointing to the right one when lines come or go.

## Limits

- Owned: `src/present`, `src/print`, `src-tauri/src/{screens,page}.rs` and new files; in shared files, single
  lines. Area A goes on in `feat/slidelight`: take in its work with `git merge feat/slidelight` at milestones.
  No more commits on `feat/slidelight-pictures`. Never `apps/doclight` nor `crates/docx`.
- No window on the owner's screen: everything on the hidden desktop of the tests. Never print on a real printer.
- PowerPoint opens every saved file without repair and can edit it. Only touched parts change. It is single instance:
  only when no POWERPNT.EXE that we did not start is running, and never `taskkill /im`.
- One heavy process at a time, `-j 6`; one target folder without debug info, under 5 GB.
- No installs, associations, versions, push or subagents. No personal data or local paths in files.
- Interface: neutral, nothing scales, nothing from the keyboard is animated. Skills emil-design-eng and animate.

## State

Started.
