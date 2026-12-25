# Drawing of Office objects

One crate, `crates/drawing`, draws shapes with their text, groups, SmartArt and charts for every application.
How it is used is in [its README](../crates/drawing/README.md). Branch `feat/drawing-crate`.

## State

| Step | |
| --- | --- |
| 1. The move out of `crates/pptx` | done |
| 2. What only Word has | charts and SmartArt done; groups, canvases and shapes drawn, their text not yet measured; previews of embedded objects, WordArt and VML missing |
| 3. One function in `crates/docx` that gives the drawing of an object | done, see below |
| 4. Compared with Word | `tools/word-qa/objects.py`; unseen documents not measured yet |

## Step 3

`session.objects().draw(xml, links, prefix)` in `crates/docx/src/objects.rs` gives `Object { html, width, height, lacks }`,
or `None`, and then the grey box stays. It only reads. `objects()` reads the theme and the settings, so one is kept for
all the objects of a page. The first drawing of the process also looks at the fonts of the PC, 30 ms; each chart
takes about 1 ms.

Charts have the same layout in Word and in PowerPoint. Word's differ in the area: white with a grey border, round when
the file does not say otherwise (`Host::framed`).

Measured with `objects.py`, as Word draws it when under 1 % of its pixels are wrong: 75 of 76 charts of our own, and 60 of
72 charts and SmartArt of public decks taken to Word.

## Step 1

Slidelight draws the same: the 2134 slides of 85 decks (74 public ones and our fixtures) are byte by byte equal before
and after, and so are their 2033 pictures. Time to draw a slide: 1.12 ms before, 1.13 after.

`slide.css` lost the rules of the text of shapes, which are now `crates/drawing/assets/objects.css`; `pptx::STYLE` has
both, so the page needs no change.
