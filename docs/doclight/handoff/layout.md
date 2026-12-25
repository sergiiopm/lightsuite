# Handoff: pagination layer

State on 2026-12-25, third session. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.
How it works, API, figures and known gaps are in `apps/doclight/src/layout/README.md`.

## State

137 of 137 tests pass (36 s on a busy PC). All 46 corpus documents break every page where Word does.

| Asked for | Result |
| --- | --- |
| Tabs in headers, footers and notes | Center, right, decimal and leader tabs, as in the body. |
| Drop caps and frames | Placed, with the text beside them. |
| Text at both sides of an object | Done, square and tight. |
| Columns of different width | Done in the layout. Needs the widths from the engine, see below. |
| Building the editor, 503 ms | 347 ms. The rest is not layout, see below. |
| Picture over the table of contents, page 1 of `60-300-pages-en` | Word prints the same: the picture is inside that entry. The later breaks differed because of kerning, table borders and the space over footnotes. Fixed. |

## Needed from the Rust engine (`crates/docx`)

The contract already has these fields, all optional.

1. `Section.columns.widths: { width, space }[]`, twips. Read and write `<w:cols w:equalWidth="0">` with its
   `<w:col w:w w:space>`. Until then such files open with equal columns. Check that saving keeps the original ones.
2. `RunProps.kern` (`w:kern`, half-points) and `RunProps.ligatures` (`w14:ligatures`, false for `none`), in the
   document defaults and in styles. When a file lacks them, write `kern: 0` and `ligatures: false`: absent means
   "not read", and is taken as on.
3. New blank documents should carry `w:kern` and `w14:ligatures` in the defaults, as those of Word do.

## For the editor and the shell

- Tiptap draws the document once before it adds the plugins and again after. Passing the plugins when the editor is
  created, or mounting it on a detached element, would save most of the 347 ms.
- The links of the table of contents are blue and underlined here, black in Word.
- `PageDialog` could offer columns of different width once the engine reads them.

## Not checked

- A real input method, a real printer or the print dialog.
- Endnotes against Word beyond `24-endnotes-en`, where they fit on the last page.
- Tight wrapping of rotated objects.
