# drawing

Draws the objects of Office files the way Office does: shapes with their text, groups, SmartArt and charts, with the
colors and the fonts of the file. It knows nothing of slides, pages or sheets; what only one kind of file has, it asks.

## What it takes

- **The XML of a part**, parsed (`Src { doc, part }`).
- **A `Host`**: gives the text and the relationships of other parts, and says at which address the page finds a
  picture. Its other methods have an answer of their own, for hosts whose shapes have nothing special. `crates/pptx`
  uses them for placeholders, tables and the names of its shapes.
- **The colors**: `Palette::new(theme, maps)`, the theme and the elements that map its colors (`clrMap`,
  `clrMapOvr`), from the closest to the farthest.
- **The box**: a `Place`, in EMU.

```rust
let theme = Src { doc: &theme_doc, part: "ppt/theme/theme1.xml" };
let canvas = Canvas::new(&host, theme, Palette::new(&theme_doc, &maps), "i1".into());
let mut html = String::new();
canvas.tree(Src { doc: &doc, part }, tree, Space::PAGE, &None, &mut html);   // every shape under `tree`
let Lacks { fonts, objects } = canvas.lacks();
```

## What it gives

HTML: one `div` for each shape, placed in CSS pixels (96 to the inch), with its outline or its chart as SVG and its text
laid out by the browser. The page needs `drawing::STYLE`, a positioned element around, and the `@font-face` rules of
`fonts::office_faces` for the fonts that Office keeps for itself.

- Ids begin with the prefix given to `Canvas::new`. Two drawings of one page need different ones.
- `Lacks.fonts`: fonts with text that this PC does not have; a similar one is drawn.
- `Lacks.objects`: kinds of the objects left as an empty box, one for each, such as `radar`, `stock` or `diagram`. The box is
  `<div class="x0" data-lacks="radar"></div>`, without words, because the page knows its language.
- `Lacks.simpler`: kinds of what is drawn, but simpler than Office does, such as `3d` or `textEffect`. The list is in
  `simpler.rs`. `Canvas::look_over` notes those of the XML that a host draws; charts and SmartArt look at their own.
- A field in the text of Word is `<span data-field="PAGE \* roman">ii</span>`: its instruction, and the value that was
  last saved, or nothing. The page puts the live one.

## Word

`word::Document` draws the objects of a document, and `docx::Session::objects` gives it all it needs:

```rust
let objects = session.objects().speaking("es"); // for the titles that Office writes on its own
if let Some(object) = objects.draw(xml, links.as_ref(), "o12") {
    // object.html goes in a positioned box of object.width by object.height CSS pixels
}
```

On a page with other things, `drawing::style_inside(".object")` gives the style only for what is inside that box.

## Modules

| Module | |
| --- | --- |
| `canvas` | fills, lines, shapes, groups, SmartArt, frames |
| `text` | paragraphs and their styles |
| `charts`, `numbers` | charts, and the formats of their numbers |
| `geometry`, `place` | preset and custom outlines; where a shape is inside its groups |
| `color`, `paint` | colors of the theme and their changes; SVG of fills, lines and effects |
| `fonts` | fonts of this PC, their measures, and what replaces the ones it lacks |
| `word` | objects of Word: their frames, and text written as Word does; `word/vml` the ones of before 2010, with their text boxes, WordArt and embedded objects |
| `warp` | letters as outlines, bent to follow the lines of a WordArt |
| `metafile` | EMF, WMF and TIFF as PNG, drawn by Windows |

`xml`, `package`, `ns` and `error` are the files of `crates/docx`, compiled from there.

## Borrowed

The formulas of the preset geometries come from Apache POI, Apache License 2.0: see `assets/README.md`,
`assets/LICENSE-APACHE-2.0.txt` and `assets/NOTICE.txt`. Fonts are never copied: Windows and Office's are read where they are.
