# What is here, and where it comes from

- `slide.css` is ours. How a slide is drawn, over the styles of `crates/drawing`.
- `table-styles.txt` is ours. Office knows 74 table styles by heart, and a file may only name one by its number without saying
  how it looks. PowerPoint writes the style in full the first time a table uses it, so how each one looks was read from there,
  in terms of the elements of ECMA-376 (part 1, 20.1.4.2). This list says those facts in a notation of its own, and `src/tables.rs`
  writes the elements. No text of a file of Microsoft is kept. The first version of this list was such a text, and it was replaced.

The formulas of the preset shapes, with their license, are in `crates/drawing/assets`.
