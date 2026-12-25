# Handoff: pagination layer

State on 2026-12-25, fourth session. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.
How it works, API, figures and known gaps are in `apps/doclight/src/layout/README.md`.

## State

150 of 150 tests pass (16 s). All 46 corpus documents break every page where Word does.

| Asked for | Result |
| --- | --- |
| Tabs in headers, footers and notes | Center, right, decimal and leader tabs, as in the body. |
| Drop caps and frames | Placed, with the text beside them. |
| Text at both sides of an object | Done, square and tight. |
| Columns of different width | Done. `22-columns-en` has the same lines as Word. |
| Numbers and places of notes | As in Word: restart by section or page, own marks, formats, endnotes after each section. |
| Building the editor, 503 ms | 347 ms. The rest is not layout, see below. |
| Picture over the table of contents, page 1 of `60-300-pages-en` | Word prints the same: the picture is inside that entry. The later breaks differed because of kerning, table borders and the space over footnotes. Fixed. |

## For the model, the engine and mail merge

Measured in Word 365 with files made for it:

- Word ignores `format`, `start` and `restart` of `settings.footnotes` and `settings.endnotes`. Only
  `settings.endnotes.position` works. The comments of `Section.footnotes` and `Settings.footnotes` in
  `document.ts` say that a section without its own takes them. It does not.
- `beneathText` is ignored in the settings and works in the section. The model keeps it only in `Section.raw`, and
  the layout reads it there. A `position` in `Section.footnotes` would be cleaner.
- `noteNumbers` in `features/merge/merge.ts` differs from Word in two points. It mixes in the numbering of the
  settings, and a section that counts apart sets `before` to zero, while Word goes on counting its notes.

## For the editor and the shell

- Tiptap draws the document once before it adds the plugins and again after. Passing the plugins when the editor is
  created, or mounting it on a detached element, would save most of the 347 ms.
- The links of the table of contents are blue and underlined here, black in Word.
- `PageDialog` could offer columns of different width. The engine reads and writes them.

## Not checked

- A real input method, a real printer or the print dialog.
- Tight wrapping of rotated objects.
