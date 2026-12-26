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

The three are done, with the work of `feat/slidelight` up to `7254d74` taken in.

**PDF and printing** (`src/print`, `src-tauri/src/output.rs`, Ctrl+P). `sheets.ts` puts the slides, already fitted,
in pages of their own document and WebView2 prints it: to a file (Doclight's `page.rs`), or through the dialog of
Windows. The dialog of the app closes first, because a modal one makes the rest inert and the PDF would lose its
outline and tags.

**Two screens** (`src/present`, `src-tauri/src/screens.rs`, F5, Shift+F5, Alt+F5 with the script). `run.ts` has where it
is and what each key does; `show.ts` the presentation; `surface.ts` the slide, the same in this window and in the one
of the audience (`show.html`), which only draws what it is told by a `BroadcastChannel`. Rust looks at the screens
every half second, starting from what it told the page, and a presentation waits for the windows of the last one.

**Transitions** (`crates/pptx/src/motion.rs`, `src/present/motion.ts`, the menu beside the button that presents).
- None, fade and push from the right, 0.7 s, for the slide that comes in. What an imported fade or push says of its
  time and direction is played as it is. Any other is `other`: never written, its choices are off, and
  "use in all" passes over it.
- Played only when going on to the next one. Going on again ends the one that runs. With less movement asked for in
  Windows, a push is a fade.
- An imported deck says once, when it opens, how many slides have effects that are not played, and the view with the
  script says it on each.
- Animations follow their paragraph when lines come, go or change, and die with it. What is equal is matched by
  its text; between two equal ones, the changed ones in order.

**Animations by click** (`crates/pptx/src/play.rs`, `src/present/player.ts`). The engine reads the main sequence as steps, each with what comes
in or goes out, whole or by paragraphs, and when: on the click, with the one before or after it. The page plays entrances and exits
as appear, fade or wipe, and the rest as a fade, at most 0.7 s each. Going back undoes the last step at once. The view with the
script shows what is still to come. With less movement asked for in Windows, shapes come and go at once. PDF and thumbnails show it all.

**Videos and sounds** (`src-tauri/src/reels.rs`, `src/present/reels.ts`). Those inside the file are written to `playing` in the data folder,
where Windows deletes them as they are closed, and are served in parts. They follow volume, muted, loop, trims and poster frame of the
file, start by themselves, with a click of the sequence or with one on them, and stop with their slide. The page asks the player of WebView2
whether it can play each one, and what it cannot, or is missing or far away, is told when the deck opens and when presenting starts.

## Checks

- Everything through the real app on the hidden desktop: `print`, `present`, `motion` and `show` tests, and the rest.
- PDF against PowerPoint's for four decks: same page size and words, 0.01 to 1.3 % of the pixels differ, 3.7 % in
  `06-media`.
- `tools/pptx-qa/motion.py` in PowerPoint: our transitions are its fade and its push, 0.7 s; those of others stay;
  each animation is about its paragraph after changing, adding, removing and swapping lines; files open without
  repair, can be edited and saved.
- `qa.py save --no-ppt`: every check is fine.

## Limits

- Never printed on paper: only up to the dialog of Windows, which was dismissed.
- Simulated, by a file that only debug builds read: screens plugged and pulled out halfway, and other scales. Seen on
  two real screens, but on the hidden desktop: each window covers its own. Not seen: the taskbar and other windows
  under the slide. No real clicker was tried, only the keys that they send.
- PowerPoint said which transition each slide has and how long it lasts. Its playing was not compared by eye with ours.
- A film of 97 MB played with about 125 MB of memory in the process of the app, which was seen once and is not a promise.
- Not done: transitions when jumping, going back or on the first slide, their sound, and slides that go on by
  themselves after a time. All of it stays in the file.
