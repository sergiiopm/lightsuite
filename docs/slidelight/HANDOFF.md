# Handoff: .pptx research and spike

Kept by the agent that owns `crates/pptx`, `tools/pptx-qa` and `docs/slidelight`
(not `docs/slidelight/design`, which has another owner). Branch
`feat/slidelight-discovery`.

## Goal

Find out how Slidelight can read and save .pptx without losing anything, and
prove it with a small spike. **The app must not be built yet.**

1. **Research**, from primary sources (ECMA-376, Microsoft's open specs) and open
   source projects with their licenses. For each of these, say whether a first
   version views, edits or only preserves it, with difficulty and risk: slides,
   layouts, masters, themes and property inheritance; text (autofit, bullets,
   placeholders); shapes and preset geometries; groups, tables, charts, SmartArt,
   pictures and crops, video and audio, OLE; transitions and animations; notes,
   comments, sections, embedded fonts, `extLst` and `mc:AlternateContent`.
   Compare DOM/SVG, canvas and native rendering for fidelity and speed (editing,
   thumbnails, presenting) and recommend one. Decide with evidence whether the
   Word engine's idea (patch the original package) fits PresentationML, and what of
   `crates/docx` could be shared, without moving code now.
2. **Spike** in `crates/pptx`: open, list slides with shapes, text and resolved
   position; change the text of a shape, move a shape, duplicate, reorder and
   delete a slide; save by patching; the simplest rendering to HTML or SVG that
   lets fidelity be judged next to PowerPoint's picture. A proof, no UI.
3. **Test** with decks made by PowerPoint through COM covering the list, its
   installed templates if usable, and public samples. PowerPoint opens every saved
   file without repair; an untouched file is identical part by part; an edit
   changes only the affected parts; compare slide pictures.
4. **Deliver** `docs/slidelight/PPTX.md` (decision, evidence, what is kept, what is
   lost, size of a 1.0 by areas, main risks, open questions with a
   recommendation), the spike with tests, and this file.

## Rules

- Work only in the worktree of this branch, never in the main checkout. No push,
  merge into main, version bump, release, stash, reset or branch change.
- Write only in the paths above. Commit often, `git commit -- <paths>`,
  Conventional Commits, with the co-author line of the agent.
- At most 2 heavy processes at once; compile Rust with `-j 6`. The PC is shared:
  no absolute timings. Compare processor time in alternating runs and leave one
  command to measure on an idle PC.
- **Office**: never use, change or close an instance you did not start. Record the
  pid of what you start and close only that; never `taskkill /im`. PowerPoint is
  single instance, so automation attaches to the user's one: before each run check
  that no POWERPNT.EXE exists, and if there is one, wait or do other work.
- Never use the user's own files. Public samples go to a temporary folder and
  enter the repo only if their license allows it and it is recorded.
- The repo is public: no personal data, names or local user paths in files or in
  document metadata.
- Code, comments and docs in English. The final report is in Spanish, under 200
  words: recommendation, what works, what fails, what was not checked, decisions
  for the user; it ends with branch, worktree path and last commit.
- No subagents. State only what was verified.

## State on 2026-12-25

**Decision by the owner, 2026-12-25: the interface is Guion** (`design/guion.html`), the
script on one side and the slides that come out of it. Escena and Mural are discarded.

Research, spike and tests are finished and committed. Nothing is half done.

- `docs/slidelight/PPTX.md`: decision, evidence, scope of a 1.0, risks, questions.
- `crates/pptx`: `deck.rs` package and edits, `text.rs` text edits, `shapes.rs` places
  and inheritance, `geometry.rs` presets, `color.rs`, `render.rs` HTML. It compiles
  four files of `crates/docx` through `#[path]`, so a change there can break it.
- `tools/pptx-qa`: README, `qa.py`, `selftest.py`, `decks.py`, `extra.py`,
  `drawing.py`, `speed.py`.

The findings of `REVIEW.md` about the spike, the tests and PPTX.md are answered there,
under each one.

### Checked

`cargo test`: 37 pass, 15 in the modules and 22 over decks. In PowerPoint, with the
final code: 108 of 108 on our decks and odd cases, 176 of 176 on installed templates,
themes and strict files, 819 of 821 on 145 public samples, and 44 of 44 on 7 more that
PowerPoint only opens by repairing them. PPTX.md explains the two that fail and why the 7 count apart.

Script from other people's decks (`script.rs`, `tools/pptx-qa/script.py`): 49 public decks,
1,417 slides, 52 % good, 33 % acceptable, 16 % poor; 60 judged by eye agree on the whole.
Typing back holds the design in 99 % of the cases with the same words and 55 % with a new line.
The figures of the paragraph above come from before `script.rs` and two small fixes to new
paragraphs in `text.rs`; since then only our own decks were run again in PowerPoint, 72 of 72.

The 49 decks came from Zenodo, the open data portals of the United Kingdom and Canada, and GitHub.
They are not in the repository; their licenses vary and were not checked one by one.

### Before pushing

Do not push this branch as it is, not even for a pull request. Commit 6b7ff16 holds
`10-fonts.pptx`, a deck with the Georgia font embedded, which is not ours to publish,
and 59d2b97 a person's name. Later commits remove both, but they stay in the history:
squash the branch locally first. `decks.py 10-fonts` makes the deck again outside git.

### Known failures of the spike

- Animated paragraphs are not renumbered when paragraphs come or go.
- A group does not grow when a shape inside it moves out, and connectors do not follow.
- `fontScale` is read, never computed.
- A slide zoom keeps the id of its deleted slide. PowerPoint opens it.
- Drawing: see the list in PPTX.md, "Rendering".

### Not checked

- Opening with the repair dialog visible. PowerPoint ran without alerts, and
  `selftest.py` shows damage it accepts in silence.
- Playback of media, transitions and animations.
- Files with threaded comments written by PowerPoint for a real account: ours was
  written from the specification and then saved by PowerPoint.
- Speed on an idle PC. `cd tools/pptx-qa; .venv\Scripts\python speed.py <deck.pptx>`
- Our output against the schemas of ECMA-376.

### Next steps

1. The user chooses an interface, with the costs in "Size of a 1.0" of PPTX.md, and
   answers the open questions there.
2. Autofit first: a tool that compares font scale with PowerPoint over many boxes. If
   Guion is chosen, also `script.py stats` on the user's own decks, before any interface.
3. `crates/opc` out of `crates/docx`, agreed with its owner.
4. Turn the spike into the engine: tree edits, insert objects, renumber animations.

Public samples: `test-data/slideshow` of apache/poi at 338882ac8898 and every
`.pptx` of scanny/python-pptx. They are not in the repository.
