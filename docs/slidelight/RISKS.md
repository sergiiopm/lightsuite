# The three risks, proved

PowerPoint 16 for Windows is the judge in all of them.

## 1. A text that fits as in PowerPoint

**Holds.** Over 90 boxes (4 fonts, 14 to 60 pt, 1 to 10 paragraphs, three line spacings, wide
and narrow) our page chooses the same step of autofit as PowerPoint in 85, and one step
away in the other 5. Letters and lines drawn at the same step take the same height within
2 pt in 78 of 90; the rest wrap one word differently, mostly in Franklin Gothic.

What PowerPoint does, and `apps/slidelight/src/stage/fit.ts` with it:

- Thirteen steps of `fontScale/lnSpcReduction`: 100/0, 100/10, 92.5/10, 92.5/20, then
  7.5 points less each time down to 25/20, which it writes even when the text still spills.
- Shrunk letters are rounded to whole points. A line takes `1.2 × size × (spacing − reduction)`.
- It takes the first step that fits, leaving about 0.6 % of air.

PowerPoint computes this only for a presentation with a window, so the check runs on a
desktop that nobody sees. It keeps the step stored in the file until that text is edited, so what
we save is what is seen there.

    cd tools/pptx-qa && python hidden.py fit.py make 90      # about 1 min
    cd apps/slidelight && node tests/fit/compare.mjs         # 20 s

## 2. Compositions that PowerPoint edits as its own

**Holds.** The deck of `pptx-spike sample` has the four compositions as six real layouts.
PowerPoint opens it without repair, and there we typed in a title and in a list, added a slide from
"3 columnas" and filled its four placeholders, gave another layout to a slide of ours, moved
a box, and saved. Reopened here, every slide reads right, the new one included, and the tag
that says "this deck has a script" is still there.

- A composition is known by the numbers of its placeholders, not by its name. A layout from
  elsewhere has none, and its slide keeps its boxes.
- A figure ("42 stalls open" with a big 42) is one paragraph: the number has its own size and a
  line break takes the place of the space. PowerPoint keeps it when the layout changes.
- Theme fonts are Franklin Gothic Medium and Arial, which come with every Windows. Chromium needs
  `local()` for the first: by family it takes a heavier one.

    cd tools/pptx-qa && mkdir -p .work/compose
    ../../crates/pptx/target/release/pptx-spike sample .work/compose/ours.pptx
    python hidden.py compose.py                                      # 15 s
    ../../crates/pptx/target/release/pptx-spike read .work/compose/theirs.pptx
    cd ../../apps/slidelight && node tests/fit/side.mjs              # ours next to PowerPoint's

## 3. Script and shapes in step

**Holds**, because there is nothing to keep in step: the package is the only copy and the script is
read from it. `crates/pptx/tests/session.rs` covers it through the calls the app makes:

- Lines, lists and notes come back the same after saving and reopening, and the bytes too.
- On a slide arranged by hand each line stays in its box, a new one joins the box of the line above,
  and an emptied box stays in its place, also after reopening.
- A line moved to another slide takes its formatting along, but not its links.
- One undo covers script, slides, notes and caret; undoing everything gives the first bytes back.

What is not saved, on purpose:

- Whether a slide was "automatic". On opening, one arranged as its text asks is taken as such. So a
  composition chosen by hand that is also the one the text asks for follows the text again.
- Empty lines of the script. They exist while they are being written.

## The same, through the app

`apps/slidelight/tests/app` drives the real window and saves with its own dialog.

- A deck of five slides pasted as text and saved: PowerPoint opens it without repair, types in it and
  saves; its lines break at the same words as in our drawing, and it opens here again with its script.
- `01-text` and `08-structure`, edited on the slide, duplicated and reordered: the same.
- The ten samples opened and saved without changes are equal part by part.
- `qa.py save`, 72 of 72. `qa.py look`, median difference of 0.60 % over 29 slides; the worst is
  `09-objects` slide 1, 11 %.

    cd tools/pptx-qa && python hidden.py judge.py <folder of saved decks>
    cd apps/slidelight && node tests/fit/side.mjs <deck> <folder>/<name of the deck>
