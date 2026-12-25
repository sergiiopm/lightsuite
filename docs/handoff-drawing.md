# Drawing of Office objects

One crate, `crates/drawing`, draws shapes with their text, groups, SmartArt and charts for every application.
How it is used is in [its README](../crates/drawing/README.md). Branch `feat/drawing-crate`.

## State

| Step | |
| --- | --- |
| 1. The move out of `crates/pptx` | done |
| 2. What only Word has | not started |
| 3. One function in `crates/docx` that gives the SVG of an object | not started |
| 4. Compared with Word | not started |

## Step 1

Slidelight draws the same: the 2134 slides of 85 decks (74 public ones and our fixtures) are byte by byte equal before
and after, and so are their 2033 pictures. Time to draw a slide: 1.12 ms before, 1.13 after.

`slide.css` lost the rules of the text of shapes, which are now `crates/drawing/assets/objects.css`; `pptx::STYLE` has
both, so the page needs no change.
