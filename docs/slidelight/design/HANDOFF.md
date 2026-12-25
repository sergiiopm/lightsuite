# Slidelight mockups, handoff

## Goal
Three interactive interface mockups for Slidelight, the presentation app of
Lightsuite, so that the owner can choose one. Mockups only, no app.

## Rules from the brief
- Suite style, closed: neutral grey, light and dark; Schibsted Grotesk; color
  only in the app mark; the suite's own icons; title bar with tabs, one
  contextual bar instead of a ribbon, Ctrl+K palette, slim status bar; outline
  of the "line with marker" kind; nothing scales when pressed or opened;
  nothing done from the keyboard is animated.
- Rejected before: generic icons, glossy or blurred shadows, dirty tones,
  yellow accents, boxed panels everywhere, decorative clutter.
- The three differ in how one works: where slides live, how one moves, where
  properties are edited, how notes and presenting work, how much room the
  slide gets. Not three variations of PowerPoint.
- Real job: a client proposal of about 12 slides, written, reviewed, presented.
- Each is one self-contained HTML page (fonts embedded, no network) with
  believable Spanish content and fictional names. Working: moving between
  slides; selecting text, picture and shape with the bar changing; light and
  dark; palette; one key flow; presenter view. At 1440 and 820 px wide.
- index.html shows the three side by side with idea, strength, cost and a
  recommendation.
- Emil Kowalski skills are mandatory (emil-design-eng, animate, and the
  criteria of review-animations). Check own screenshots, light and dark, both
  widths; correct misalignments by measuring pixels.
- User-facing Spanish: no colons in titles or running text, no angular quotes.
- Headless Chromium only, no windows on screen, no Office program.
- Write only in docs/slidelight/design. Branch feat/slidelight-discovery is
  shared: commit with `git commit -- <paths>`, no stash, reset, branch change,
  push or merge. Conventional Commits, Co-Authored-By line. Docs in English.
- Public repo: no personal data or local paths. Pictures drawn here, or with a
  license recorded in the README.
- Final report in Spanish, under 150 words: the three ideas in one line each,
  recommendation, what is unfinished, path of index.html, branch, worktree,
  last commit.

## The three
- **Escena**: the slide takes the window; the deck is a time line below it.
  Key flow: rehearse, and the line learns the real times.
- **Guion**: the deck is written as a text; slides compose themselves beside it.
  Key flow: write, and choose among compositions of the same content.
- **Mural**: the whole deck on a wall, by sections, edited in place.
  Key flow: a short version of the deck for a shorter meeting.

## State
Done: the three pages, `index.html` with a comparison and a recommendation
(Guion), `shots/`, README. `check.mjs` passes (objects, undo, line, script,
wall, versions, palette, presenter, bar and text fit at 1440 and 820 px).

Half done, on purpose, because these are mockups:
- File menu entries, the second tab, search inside the script and image
  replacement by a file do nothing real.
- The script keeps plain text only: no bold or links inside a line.
- "Nueva versión" picks slides with a simple rule, not by reading them.
- Composition by input methods (Chinese, Japanese) is written but not tested.
- Not tried on a touch screen, nor on Windows with other display scalings.

The faults of `../REVIEW.md` that belong to the mockups are answered there, and
`check.mjs` reproduces them.

Next: the owner chooses. Then write the chosen one down as closed decisions here,
as in `docs/doclight/design/README.md`, and check Guion against real .pptx
files made by others with the findings of the .pptx research before building anything.
