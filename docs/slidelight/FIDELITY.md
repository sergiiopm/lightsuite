# Fidelity (area E)

Branch `feat/slidelight-fidelity`, from `feat/slidelight-present` at `d86d04c`, with `feat/slidelight` up to `a111757`
taken in. Read `HANDOFF.md`, `PLAN.md` and `ARCHITECTURE.md` first.

Goal: a deck made by others looks as in PowerPoint, on the slide, in thumbnails, presenting and in the PDF. What to
do first was decided by measuring real decks, not by guessing.

## Results

A slide looks right when under 0.5 % of its pixels are wrong. A pixel is wrong when no pixel within two of it, in
PowerPoint's picture, has its color. Up to ten slides of each deck, with a fixed seed.

| | Slides | Before | After |
| --- | --- | --- | --- |
| Seen: 49 public decks used while working | 474 | 214 (45 %) | 398 (84 %) |
| Unseen: 25 other decks, first look | 235 | 100 (43 %) | 175 (74 %) |
| The same 25, after one round on what they showed | 235 | 100 (43 %) | 184 (78 %) |

The honest figure for a deck that nobody has looked at is the second row. The median slide has 0.09 % wrong (seen) and
0.18 % (unseen). The decks are not in the repo: their licenses do not allow it.

**Processor time** of the engine, 74 decks and 2101 slides: 0.85 ms a slide before, 0.93 now, with charts drawn where
there was a box. Finding the fonts of the PC takes 50 to 140 ms, once, off the main thread.

**Saving**: the 74 decks saved without changes keep every part identical. Two lose the empty folder entries of their
ZIP, as before this work. `qa.py save`: 80 of 80 checks, with PowerPoint.

## Order, by number of slides

What put more slides wrong went first, also before what the plan asked for:

1. **Text** (line height, last line, spacing, kerning, stand-in fonts, autofit). Almost every wrong slide had some.
2. Gradients, lines, heads and effects of shapes.
3. Tables: built-in styles that the file only names, shared edges, row heights.
4. Charts. In few slides, but those were wholly wrong.
5. Tabs, metafiles, SVG next to a PNG.

## What is where

- `render.rs` slides, texts, tables. `geometry.rs` shapes. `paint.rs` fills, lines and effects. `color.rs`.
- `charts.rs` writes SVG: bar, column, line, area, pie, doughnut and scatter, also mixed and with a second axis.
  Sheetlight's charts were not used: it paints them on a canvas from the page, and here the same drawing has to be
  sharp at any size and serve the slide, the thumbnails, the window of the audience and the PDF.
- `numbers.rs` number formats. `metafile.rs` EMF and WMF. `fonts.rs` fonts of the PC. `tables.rs` and
  `assets/table-styles.txt` the styles of tables that Office knows by heart, in a list of our own.
- App: `media.rs` serves the fonts of Office at `/font/<id>`, read where Office has them and copied nowhere.
  `stage/drawing.ts` `bringFonts` loads only the ones a slide uses. `stage/lacks.ts` tells, once per deck, which fonts
  are missing and how many objects are not drawn. Those are always kept in the file.

## Rules found by measuring PowerPoint

They are nowhere in the specification. Each is next to its code; these are the ones most likely to be undone by mistake.

- Text ends at the descent of its last line, without the rest of its line spacing nor the space after the last
  paragraph, unless `spcFirstLastPara`. It decides anchors and heights of rows.
- Kerning is off unless the file asks for it, or has no `defaultTextStyle` at all.
- The stand-in for a missing font depends only on how its name begins, or is Arial if the deck says it carries it.
  "Cambria Bold" is found by its whole name, which Windows has in its own language: elsewhere "Arial Bold" is the
  usual Arial.
- Shares of a pie are rounded so that they add up to 100. A piled area takes a missing value as zero.
- A chart without sizes has a title of 18 points if it says a style of 2010 (`c14:style`), and 10 if not.
- The region of a table style on the other side of an edge also has a say, as with the line over the totals.
- Soft edges: eroded 0.875 of the radius, blurred 0.33.

## What still looks wrong

- Not drawn: radar, stock, surface, bubble and pie-of-pie charts. A box, and a notice when the deck opens.
- Patterns are their average color. 3D, reflections and scenes are drawn flat. Pictures as tiles are stretched.
- Labels of a pie with a size given by hand can go inside when PowerPoint puts them outside.
- Lines that break a letter before or after, mostly in narrow cells and long addresses. In a table it moves all below.
- Tables with many thin lines: up to a pixel off, as the browser gives whole pixels to each row.
- **Right to left is not done.** The plan has it in this area, and it did not come up in the decks measured.
- Vertical text in cells, lines with only zero-width spaces, a raw line feed inside `a:t`.
- Two slides are wrong and unexplained: PowerPoint moves a placeholder, and ignores the table style of the file.

## Checking

```
python fidelity.py theirs|ours|score|sheet <folder> …    tools/pptx-qa, see its first lines
python foreign.py                                        rebuilds 12-foreign.pptx
cargo run --release --example drawing -- deck.pptx       crates/pptx, time of each slide
```

`crates/pptx/tests/foreign.rs` and `apps/slidelight/tests/app/foreign.test.mjs` hold the rules on a deck of our own.

**For who merges**: `tests/app/all.mjs` of `feat/slidelight` said "all passed" with failures, because `failed += await …`
reads the count before waiting. It is mended here. On a busy PC, tests that wait for windows (`present`, `print`) or type
thousands of letters (`show`) fail now and then, also without this work: `JOBS=3` helps.
