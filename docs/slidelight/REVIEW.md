# Independent review of the Slidelight discovery

Reviewed at 7a5d21c on 2026-12-25 by an agent that took no part in the work.
Nothing was fixed. "Confirmed" means reproduced in this review.

## Verdict

Good to show, with three corrections said aloud: the PowerPoint figure is a little
inflated, the sizes in PPTX.md do not include what Guion needs, and the
recommendation of Guion leaves out its main weakness as a text editor.
Patching the package is well supported: no hostile case lost content, and one
produced a file that PowerPoint refuses. Do not push the branch with its history.

## Serious

**S1. The Georgia font is still in the history.** Confirmed.
`git show 6b7ff16 --stat` lists `crates/pptx/tests/fixtures/10-fonts.pptx` (204 KB),
removed in 7a5d21c. HANDOFF.md says so and asks for a squash merge. Pushing the
branch itself, even for a pull request, would already publish it. The history has
to be rewritten or squashed locally before any push.

*Spike:* not done, because rewriting history was outside the task. `HANDOFF.md` now says that
the branch must be squashed locally before any push, a pull request included, and that
the same squash removes the name of the last minor finding.

**S2. The sizes describe a different app from the one recommended.** Confirmed by reading.
"Size of a 1.0" in PPTX.md sizes a classic slide canvas. Guion also needs
a script kept in step with the slides, compositions that arrange themselves, their
translation to PowerPoint layouts and placeholders, and a script made from imported
decks. None has a row, a size or a test. The mockup's HANDOFF.md
leaves the check against real .pptx files for later. Choosing Guion now means
choosing without knowing its cost.

*Mockups:* `index.html` now shows this next to Guion, in the table and in the
recommendation: it is the most expensive to build, its script comes out badly from
decks made of loose boxes, and it should be tried on real files first. If the work is
mostly touching up decks made by others, it recommends Escena. The relative costs there are
marked as judged by eye. The missing sizes and the test with real decks are still to be done.

*Spike:* sized. "Size of a 1.0" in PPTX.md now has a common base and what each proposal adds,
in points that can be compared: Escena 54, Mural 59, Guion 71. Reading a script out of
loose boxes is the row with most risk. It was then tested on 49 public decks: 52 % of the slides
give a good script, 33 % an acceptable one and 16 % a poor one. See "A script from decks made by others".

**S3. Guion's script does not behave as one text.** Confirmed, at 1440 px.
Each line is a separate editable field.
- Drag from line 1 to line 3 of slide 6: only part of line 1 is selected.
  Shift+Down selects nothing further and Ctrl+A takes one line.
- Paste three lines from the clipboard: they stay inside one line of the script
  instead of making three.

This is a mockup, but "you write one continuous text" is the reason given for
recommending it. Neither `index.html` nor HANDOFF.md mentions the limit.

*Mockups:* fixed. The script is now one editable text. Dragging, Shift with the arrows and
Ctrl+A select across lines and slides; typing, deleting, cutting and copying act on all of it.
Pasted lines become lines and an empty line starts a slide. Only plain text is kept, and
`index.html` says so next to Guion. Input methods (Chinese, Japanese) are written for but not tested.

## Medium

**M1. "862 of 874" includes 52 checks that PowerPoint never judged.** Confirmed.
For the 8 public files that PowerPoint refuses, `with_powerpoint` in `qa.py` returns early
and the static results stay as "ok". `.work/save/report*-of-8.json` shows it.
PowerPoint therefore accepted about 810, not 862. PPTX.md defines a check as a saved file
that PowerPoint compares, so the text is wrong too. It does say that only five
slides per public file were compared, and that not everything was run again after the fixes.

*Spike:* fixed, and all 8 files are now judged. Seven open through PowerPoint's own
repair, so original and saved file are compared after it and counted apart: 44 of 44. The
eighth had the wrong extension for its content and opens with the right one. The other public samples
give 819 of 821. Everything was run again with the final code; still five slides
per public file. The definition of a check in PPTX.md is corrected, and `qa.py` no longer
counts as judged what PowerPoint did not open.

**M2. A duplicated slide keeps the `creationId` of the original.** Confirmed.
`pptx-spike edit 08-structure.pptx out.pptx dup:1` leaves 1231509590 in `slide1.xml`
and `slide7.xml`. PowerPoint's own duplicate gets a new one. `duplicate_slide`
takes the first element called `creationId`, which in current decks is the one of
a shape (`a16`, with no `val`), so it changes nothing. PPTX.md says that the duplicate gets
a new one. PowerPoint opens the file; the effect on co-authoring was not tested.

*Spike:* fixed. The slide's own `creationId` changes and the ones of shapes, notes and
comments stay, as in a duplicate made by PowerPoint. Test: `a_duplicate_has_a_creation_id_of_its_own`.

**M3. Deleting a slide leaves broken links in notes, layouts and masters.** Confirmed.
Add a link to slide 5 in the notes of slide 1, in a layout or in the master, then
`del:5`. The relationship and the link stay and point to a part that is gone.
`delete_slide` only cleans other slides. PowerPoint opens all three without a word;
stricter readers may not. PPTX.md says that links to a deleted slide are removed.

*Spike:* fixed. Every part that stays in the deck is cleaned, `viewProps.xml` included, whose
outline also names slides. Test: `a_deleted_slide_leaves_no_link_anywhere`. PowerPoint opens it.

**M4. Duplicating can produce a file PowerPoint refuses.** Confirmed.
With a slide whose id is 2147483647, the highest allowed, `dup:1` writes 2147483648.
PowerPoint opens the original and refuses the result. Rare, but the only lost
file of this review. The new id has to be a free one, not the maximum plus one.

*Spike:* fixed. When the next id passes the limit it takes the lowest free one. Test:
`a_duplicate_takes_a_free_id`. PowerPoint opens it.

**M5. A refused deletion leaves the deck half changed.** Confirmed.
If another slide points to the deleted one with something that is not a link,
`delete_slide` returns an error, but the slide is already out of the list (6 before,
5 after) and `save` writes it that way. The command line hides it because it stops.
An app would lose a slide after saying that it could not delete it.

*Spike:* fixed. An edit of several steps that fails is undone whole: deleting, duplicating
and moving a shape. Earlier edits stay. Tests: `a_refused_deletion_changes_nothing` and
`a_refused_duplicate_changes_nothing`.

**M6. An edit reaches every shape that shares an id.** Confirmed.
Give two shapes of a slide the same id, which PowerPoint accepts, and type in one:
the text of both is replaced. `shapes::copies` cannot tell a twin in
`mc:AlternateContent` from another shape. It breaks the promise that only the
edited shape changes.

*Spike:* fixed. A twin is now the shape in the same place of another branch of the same
`mc:AlternateContent`. A shape is named by its id and its position among those that share it
(`5#2` on the command line), so the second one can be edited too. Tests:
`a_repeated_shape_id_does_not_spread_an_edit` and `a_twin_is_told_from_a_stranger`.

**M7. Slides that Guion composes can overlap.** Confirmed, at 1440 px.
- A new slide with nine lines of about 62 characters: the separators
  cross the second line of each text. The threshold was not measured.
- Move the title of slide 6 by hand, then add seven lines in the script: from the
  second one on they land on top of each other at the bottom edge.

`check.mjs` only tests the fit of the sample deck, so it passes.

*Mockups:* fixed. Texts are measured before they are placed; they close up, then shrink to
16 px. What still does not fit is left out of the slide and the script says so beside
the caret. The same holds for slides arranged by hand. Both cases are in `check.mjs`.
At 820 px the end of the script was hidden under the status bar; fixed too.

**M8. The next slide loses its figures in Escena's presenter view.** Confirmed.
Open `escena.html` and press F5. In "Después", the 31, 0 and 9 of slide 2 are almost white
on white. The rule `.pe .nx b` in `escena.css` also reaches the `<b>` of the slide.

*Mockups:* fixed. The rule only reaches the title of "Después", and slides no longer
inherit color or size from the interface. `check.mjs` compares every slide between the
views, and the presenter shot now starts at slide 1, with slide 2 as the next one.

**M9. What is missing from PPTX.md to decide on building.** By reading.
- No total, no order of work and no smallest useful version. The table has one XL,
  four L, five M and two S, relative to an engine that itself has no figure.
- No row for undo, clipboard, find, autosave and recovery, spelling, accessibility
  or the shell. Comments, connectors and basic animations are promised for 1.0
  and have no size.
- "Media S" and "PDF S" look low. Media is rated 3 of 5 in difficulty and depends on
  codecs; PDF inherits every gap of the drawing.
- Autofit is the first risk and no experiment was made to show that it can be solved.
- DOM is a reasonable choice, but its speed was measured on four slides, without
  painting, and thumbnails are a judgement. PPTX.md admits both.

*Spike:* PPTX.md now has totals, an order of work, a smallest useful version and rows for all
of these; media and PDF go up to M. The two experiments, autofit and speed with
heavy decks, were not made: they are the first step of the order of work and a note in "Rendering".

## Minor

- **Slide zoom.** Deleting its target keeps `sldZmObj sldId="260"`, an id that no longer
  exists. PowerPoint opens it. Confirmed with a hand-written zoom; PPTX.md says not tested.
  *Spike:* PPTX.md now says so and proposes turning the zoom into a picture. The code did not change.
- **Wrong background swatch in Guion.** After composing a new slide, "Fondo" shows
  dark green on a white slide. Confirmed.
  *Mockups:* fixed.
- **Contrast in light mode.** Secondary text (`--ink-3`) gives 3.69 on the canvas, 4.15 on
  the bar and 4.44 on paper, under 4.5. It affects sections, minutes and `Ctrl K`. Dark passes.
  *Mockups:* fixed, at least 4.5 in both themes. The value came from Doclight, which
  has the same fault and was not touched.
- **Cut comments in Mural.** Comments under the slides end in an ellipsis at both
  widths; the full text is in the tooltip and up close.
  *Mockups:* fixed, they wrap in full.
- **Objects cannot be reached with Tab.** Already declared in the mockups' HANDOFF.md.
  *Mockups:* fixed. Tab reaches them, the arrows move them, Enter writes and
  Escape leaves.
- **A person's name in a public repo.** `docs/slidelight/design/HANDOFF.md`, lines 5 and 59,
  and in the history from 59d2b97. The common rules forbid it.
  *Mockups:* removed from the file. It is still in the history from 59d2b97, so it needs
  the same squash as S1.
- **Apache license.** `crates/pptx/assets/README.md` credits POI and links to the license.
  Apache 2.0 asks for a copy of the text, and for POI's NOTICE where it applies.
  *Spike:* both added next to the file.

## What held up

**Spike**
- Its 26 tests pass. 77,000 random text edits over the fixtures, with fields, breaks,
  emoji and several runs, gave no wrong text; only edits over equations were refused.
- Every slide of the fixtures and a SmartArt sample, duplicated and then without its
  original: PowerPoint opens all with the same shapes, notes, comments and sections.
  The copy shares only layouts, masters and media with the original.
- Emptying sections and custom shows, reordering with both, `.pptm` with its macro intact,
  strict files, UTF-16 parts and parts nobody references: all open, nothing lost.
- Moving inside nested, turned groups: PowerPoint measures the exact distance
  in the six shapes of the fixture.
- Modern comments: the copy matches the one PowerPoint makes.
- The 12 files: true in substance. The 8 originals do fail to open under automation,
  and the damaged picture opens. The move of the old embedded object was not repeated.

**Mockups**
- `check.mjs` passes its 48 checks. The key flows of the three work, and those of
  Guion and Mural also at 820 px. No page errors and no network requests.
- No color outside the mark, except swatches that show the document's own color. Nothing
  scales when pressed or opened. The buttons of the bar share position and height.
- The slide widths in the comparison are exact.
- The three are different ways of working. The comparison is fair to Escena and
  Mural in facts, but it gives Guion's costs too gently (S2, S3).

**Repository**
- Fixture metadata names only "Lightsuite", and there are no local paths. The largest
  file is `index.html`, 826 KB. Archivo comes with its OFL text.

## Not checked

- PowerPoint with its repair dialog visible. It ran without alerts, as in the
  original work, so "without repair" means that it opened and kept what was compared.
- Validation against the ECMA-376 schemas; there is no .NET SDK on this PC.
- A slide zoom made by PowerPoint, real threaded comments, playback of media.
- The drawing against PowerPoint: the figures were read, not measured again.
- Alignment inside the mockups by pixels beyond the bar buttons, touch, and other
  display scalings.
