# Findings

What Doclight loses or changes, judged by Word. Full pass on 25 December 2026 over the 51 files
of the corpus with the candidate **1.0.0-beta.2**, commit 1436aa6, SHA-256 `df324d09…b783`.
The real app was driven with that very exe. Kept by QA, which does not edit the engine or the editor.

## Summary

A file is right when Word sees nothing in it that the edit did not ask for. Differences seen in
Word or on the image and found harmless, or made by the check itself, are listed under "Harmless".

| Check | Files right |
|---|---|
| Opened and saved without edits | 51 of 51 |
| A character in every paragraph, note and header, engine alone | 51 of 51 |
| Basic edits | all 51 of 51, cell 18 of 18, control-enter 1 of 1 |
| Headers, footers, notes, text boxes | all |
| Tables, 18 files | row-insert 17, row-delete 16, col-insert 18, col-delete 17, merge-across 17, merge-down 17, split 15, col-resize 17, col-drag 17 |
| Images, lists, breaks | image-insert 51 of 51, image-resize 6 of 6, object-copy 6 of 10, list-level 4 of 4, list-restart 4 of 4, page-break 50 of 51, section-break 51 of 51, picture pasted alone 51 of 51 |
| Comments | all, comment-add 49 of 49 |
| Tracked changes | type 50 of 51, delete 49 of 51, bold 50 of 51, enter 50 of 51, align 51 of 51, join 41 of 43, rows 18 of 18, accept-all 4 of 4, reject-all 3 of 4 |
| Dialogs and mail merge | toc 17 of 17, captions 51 of 51, references 46 of 48, language 51 of 51, setup-all 50 of 51, setup-onward 50 of 51, table-borders 17 of 18, paragraph-borders 50 of 51, list-legal 32 of 34, list-headings 17 of 17, style-new 47 of 51, style-edit 51 of 51, style-delete 51 of 51, crop 6 of 6, merge 47 of 51 |
| Paste from Word | merge 12 of 16, source 12 of 16 |
| Equations read back after Word saves them | 57 of 60, the other three harmless |

"Files right" counts files with no difference of any kind, so a harmless one also takes a file off.

### The Windows app itself

| Edit | Files right |
|---|---|
| nothing, undo, type, save as, bold, Enter, page setup, page break | 51 of 51 each |
| cell, row below | 18 of 18 each |
| header 9 of 9, comment deleted 3 of 3, note deleted 5 of 5, their paragraph deleted 8 of 8 | all |
| table of contents | 51 of 51 |
| page numbers of a table of contents after F9, Aptos included | 6 of 6 |
| typing in the row just added, in the column just added | 18 of 18, 18 of 18 |
| typing next to a comment card at 820 and 1180 px | 6 of 6 |
| mail merge | 47 of 51 |
| pasting what Word copies | 13 of 16 |
| copying three blocks to the end of the same file | 50 of 51 |
| copying the whole document to an empty one | 45 of 50, see 21 |
| export to PDF, against Word's | 44 of 51, see 19 and 20 |

## Open

- **19. Serious. A document with a picture further down cannot be exported to PDF or printed, and
  nothing says so.** Files 18 and 52, always, untouched too. Open the file, do not scroll,
  Ctrl+K, "Export to PDF", give a name. No file appears and no notice either, after 28 seconds.
  Ctrl+P stops at the same place. `editor/core/views/image.ts:25` gives every picture
  `loading="lazy"`. The copy made for printing keeps it, WebView2 does not load what is far from the
  screen, and `printPages` in `layout/plugin.ts:118` waits for `decode()` for ever. Seen in the running app,
  the pictures of the copy stay with `complete` false. Setting `loading` to "eager" in the copy
  before `decode()` should be enough, not tried, and a time limit would avoid the silence.
  beta.1 does the same with 18, so it is not new. Owner **layout**.
  **Answer, 365bc6d and 87727ce.** The copy loads its pictures at once and every wait of this path has a limit. A picture that is broken or never answers
  is left out and said, and any other failure ends in a notice. With the wait gone, 18 printed an empty page at the end, also fixed.
  `src-tauri/tests/app/output.mjs` has 18, 52, a broken picture and 200 photographs of 12 megapixels (483 MB of PDF in 37 s, debug build, busy PC).
- **20. Important. In the PDF charts, SmartArt, embedded objects, grouped shapes and WordArt are grey
  boxes** with the words "chart", "smartArt", "ole", "group" or "textBox". Files 35, 36, 37, 38, 51. The notice at
  opening says that they are kept, not that they do not print. In 51 the borders of the table
  style are missing too, and in 35 the text of a shape is black instead of white. Owner **layout**.
  **Answer, 365bc6d.** They are still grey boxes, but one question before the PDF or the print names them, with the missing fonts if there are any.
  The borders of 51 and the text of 35 are as in Word. The plan to draw the objects is in `docs/doclight/handoff/layout.md`.
- **21. Serious. Copying a whole document to another loses its charts, SmartArt and embedded
  objects when saving, and nothing says so.** Files 36, 37, 38, 51, and one old WordArt of 35.
  Ctrl+A, Ctrl+C, open an empty file, Ctrl+V. In 36 the boxes are there on the screen, but the
  saved file does not have them, so one finds out on opening it again. No notice in 36 or 51. Copying within the
  same file keeps them. Owner **editor (clipboard)** and **engine**.
- **22. Minor. A cell split again loses its alignment.** Files 12, 51. Owner **editor**.
- **23. Minor. Pasting from Word brings a chart as a picture and turns a heading cell bold.** File 51.
  Owner **editor (html-import)**.
- **24. Minor. A title with direct format takes another one when a tracked join is rejected or
  accepted.** File 51. Owner **editor**.
- **25. Not judged by QA, seen while testing 19. Typing after a click on the dots of a table of contents goes to the start of the document.**
  File 52. Click between an entry and its page number and type. The cursor of the browser is beside the tab, and that of the
  editor stays where it was. Owner **editor**.
  **Fixed in ad835ef.** The tab, the picture and the equation told the editor to ignore any change inside them, the caret included. Its
  relatives are fixed too: column borders, the grey area, the margin beside a table row, the blank end of a page and the line over the
  notes. `tests/layout/clicks.test.ts` clicks on 50 places and then types a letter, Enter, Backspace or pastes, and
  `src-tauri/tests/app/clicks.mjs` does it in the real app.

## Harmless

- Mail merge. 20 has blank pages that Word adds between sections, and 26, 52 and 60 print the total number
  of pages of the whole result, as Word does.
- Copying a whole document leaves out what was deleted with changes tracked, 31, 33, 50.
- Paste. 31 leaves out the deleted text on purpose, 40 brings one Symbol character more, 28 a link mark on a picture.
- Any edit of a table drops `w:tblGridChange`, 33. Deleting a row takes its comment with it, 29.
- Rejecting keeps the comments that Word drops with the rejected text, 29, 50.
- PDF. 01, 03, 05 and 17 have the same words, but Word writes small capitals and the "fi" ligature with other letters.
  In 41 the watermark looks the same, but Word draws it without text.
- `references` in 25 and 26 and `setup-all` in 12 are fields and column widths that Word or the check pairs differently.
  Every field is still in the file.
- Empty marks of moves stay after accepting or rejecting, 32. A new style on a paragraph with a
  pending format change shows one change fewer in Word, 33, though the file has them all.
- `w:fldSimple` stays in our file. It is Word that writes it as a complex field.
- Equations. Primes and `*` are stored as plain signs, and an empty equation disappears.

The difference in the header of file 41 was an empty `w:t` that our own check left when taking its mark
away. Doclight writes that header as Word does.

## Against the earlier candidates

| | 47f1b13 | beta.1, 8478b8b | beta.2, 1436aa6 |
|---|---|---|---|
| Files | 46 | 46 | 51 |
| Untouched, and a character everywhere | 46, 46 | 46, 46 | 51, 51 |
| Tracked join | 30 of 37 | 35 of 37 | 41 of 43 |
| Paste from Word | 9 of 16 | 12 of 16 | 12 of 16 |
| Notes and comments deleted with their text | left in the file, five files | right | right |
| PDF of a file with pictures further down | not tried | fails, 18 | fails, 18 and 52 |

Nothing got worse from beta.1 to beta.2. The five new files, with Aptos, page borders and line
numbers, are right.

## Closed

Each was seen right in Word, in the files where it failed.

| Finding | Files | Commit checked |
|---|---|---|
| 1. Copied or merged charts and SmartArt stopped Word from opening the file | 36, 37, 51 | 47f1b13 |
| 2. A tracked deletion that cuts a field stopped Word from opening the file | 25 | 6666b36 |
| 3. New sections lost page borders and line numbers | 20 | 6666b36 |
| 4. Merged letters went on counting notes | 23, 24 | 6666b36 |
| 5. A footnote with its own mark got a number too when merged | 23 | 6666b36 |
| 6. Rejecting a tracked row broke vertical merges | 13 | 6666b36 |
| 7. Deleting a row across a vertical merge was not tracked | 13 | 6666b36 |
| 8. Accepting or rejecting left changes in table properties | 33 | 6666b36 |
| 9. Enter dropped a pending format change | 31, 33 | 47f1b13 |
| 9b. A section break dropped a tracked deletion. Not a loss, Word writes the same | 31 | 47f1b13 |
| 10. An accepted join kept the wrong paragraph format | 01, 05, 30 to 33, 50 | 6666b36 |
| 11. Columns of different widths stayed when their number changed | 22 | 47f1b13 |
| 12. A table of contents without a content control was duplicated | 25, 51, 52 | 6666b36 |
| 13. The title of a table of contents took a number | 10 | 6666b36 |
| 14. The language was that of the theme | all | 47f1b13 |
| 15. "Update fields" changed locked fields | 26 | 6666b36 |
| 16. "más arriba" where Word writes "más atrás" | 27 | 47f1b13 |
| 17. Demoting an item of a list with one level | 09, 11 | 47f1b13 |
| 18. A reference to "1)" showed "1" | 11 | 6666b36 |
| Notes and comments stayed in the file after deleting their text | 23, 24, 29, 30, 52 | 8478b8b |
| A tracked deletion that ends in a field was not tracked | 26 | 8478b8b |
| Accepting a join lost bookmarks | 25, 27 | 8478b8b |

## Not covered

- Copying the whole of file 60 to another document.
- What happens on paper: Ctrl+P was followed up to the moment of printing, not to a printer.
- PDFs of documents with tracked changes. Word prints them without marks, so they are not compared.
- In the app, dialogs other than page setup, table of contents, mail merge, save as and export to PDF.
- Paste uses what Word offers for a whole document, not a selection. The user's clipboard is never touched.
- The dialogs do not offer page borders or line numbers. They are only checked to survive edits.
