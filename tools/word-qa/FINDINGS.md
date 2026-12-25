# Findings

What Doclight loses or changes, judged by Word. Last run on 25 December 2026 over the 51 files
of the corpus with the candidate **1.0.0-beta.3**, commit 6a72813, SHA-256 `d26c8f59…3949`, in the
real app with that very exe. Kept by QA, which does not edit the engine or the editor.

**Verdict. Hand it over.** No file loses anything when it is opened and saved, and the two serious faults
of beta.2 are gone. The worst that is left is finding 26, with changes tracked, and Ctrl+Z undoes it.

## Summary

The first two rows, paste, tables and tracked changes are of beta.3. The others of this table are of beta.2, and were not run again.

A file is right when Word sees nothing in it that the edit did not ask for. Differences seen in
Word or on the image and found harmless, or made by the check itself, are listed under "Harmless".

| Check | Files right |
|---|---|
| Opened and saved without edits | 51 of 51 |
| A character in every paragraph, note and header, engine alone | 51 of 51 |
| Basic edits | all 51 of 51, cell 18 of 18, control-enter 1 of 1 |
| Headers, footers, notes, text boxes | all |
| Tables, 17 files | row-insert 16, row-delete 15, col-insert 17, col-delete 16, merge-across 16, merge-down 16, split 16, col-resize 16, col-drag 16. All that is left is harmless |
| Images, lists, breaks | image-insert 51 of 51, image-resize 6 of 6, object-copy 6 of 10, list-level 4 of 4, list-restart 4 of 4, page-break 50 of 51, section-break 51 of 51, picture pasted alone 51 of 51 |
| Comments | all, comment-add 49 of 49 |
| Tracked changes, 50 files | type 49 of 50, delete 48 of 50, bold 49 of 50, enter 49 of 50, align 50 of 50, join 40 of 42, rows 17 of 17, accept-all 4 of 4, reject-all 3 of 4 |
| Dialogs and mail merge | toc 17 of 17, captions 51 of 51, references 46 of 48, language 51 of 51, setup-all 50 of 51, setup-onward 50 of 51, table-borders 17 of 18, paragraph-borders 50 of 51, list-legal 32 of 34, list-headings 17 of 17, style-new 47 of 51, style-edit 51 of 51, style-delete 51 of 51, crop 6 of 6, merge 47 of 51 |
| Paste from Word | merge 12 of 16, source 12 of 16 |
| Equations read back after Word saves them | 57 of 60, the other three harmless |

"Files right" counts files with no difference of any kind, so a harmless one also takes a file off.

### The Windows app itself, beta.3

| Edit | Files right |
|---|---|
| export to PDF, untouched and without scrolling, against Word's | 45 of 50, the other five name first what is not drawn, see 20 |
| export to PDF after typing | 45 of 50, the same five |
| printing, up to the dialog of Windows, with no picture blank | 50 of 50 |
| whole document to an empty one, twice to an empty one, to the end of file 51 | 51 of 51 each |
| three blocks copied inside a file | 50 of 50 |
| clicks beside the text and typing, 5 places | 50 of 50. In seven the test expected another place, and it was the cell, column, note or shape beside the click, a footer, or a page still moving |
| two cells merged and split again, changes not tracked | 14 of 14, the original comes back. 44 was not reached by the test, its row goes over two pages |
| the same with changes tracked, 33 and 50 | 0 of 2, see 26 |
| join tracked and then accepted, or rejected, against Word doing the same | 27 of 27 each |
| F9 6 of 6, row and column just added 17 of 17 each, comment cards 6 of 6 | all |
| what Word copies | 13 of 16, as beta.2 |
| nothing, undo, type, save as, bold, Enter, page setup, page break, table of contents | 50 of 50 each |
| cell and row below 17 of 17, header 8 of 8, comment, note or their paragraph deleted | all |
| mail merge | 47 of 50, the three are 20, 26 and 52, harmless |
| typing while a file is loaded again, 01, 15, 18, 52, 60 | 5 of 5, each key once and in order |
| PMingLiU, two files | the notice, and the question before F9 and the PDF, are there |

File 60 is in the first two rows of the summary, the copies and the reload. Its PDF, tables and tracked changes were not run with beta.3.
200 photographs give a whole PDF of 484 MB in 42 s. In a first try with the PC full, the page of the app started again in the middle of it. That was not seen again.

## Open

- **20. Known limit. Charts, SmartArt, embedded objects, grouped shapes and WordArt are grey boxes in the PDF
  and on paper.** Files 35, 36, 37, 38, 51. Since 365bc6d a question names them before, with the right
  number in the five files, for the PDF and for printing, and also the border of pictures of 47. Owner **layout**.
- **23. Minor. Pasting from Word brings a chart as a picture and turns a heading cell bold.** File 51.
  Owner **editor (html-import)**.
- **26. Important. With "Suggest changes" on, merging cells of the same row breaks the row.** File 12. Turn on
  "Suggest changes", drag from "Item" to "Quantity" in the first table, "Merge cells". "Item" takes two
  columns, "Quantity" stays as a cell of its own, and the row has five columns in a table of four, on the screen and in the saved file.
  "Split cell" is not offered then, and there is no change to reject. No text is lost and Ctrl+Z undoes it. Merging down, columns and
  rows are right. Files 33 and 50 have the changes on when they open. beta.2 does the same. Owner **editor (tables)**.

The review of beta.3 (`docs/doclight/REVIEW-BETA.md`) adds six minor ones, A to F, with their steps. A and B are new in beta.3, a
click at the right of a floating picture that goes to the end of the paragraph, and a letter repeated when a merged cell that begins with a table is split.
F says that comments do not go with the text to another document. The checks of copies here did not look at comments.

## Harmless

- Closing 43 at once after "Save as" asked whether to save, once in four tries and with the PC busy. Nothing was lost.
- `w:proofState`, a note of Word about its own spelling check, comes and goes in tracked changes of 17, 28, 34, 36, 37. It was not counted.
- An accepted join in 51 leaves the font Cambria by its name where Word says the heading font of the theme, which is Cambria. Not the same if the theme is changed.
- 28 keeps a bookmark when a tracked change is settled where Word drops it, and 39 differs in the mark of a content control with its sample text.
- Mail merge. 20 has blank pages that Word adds between sections, and 26, 52 and 60 print the total number
  of pages of the whole result, as Word does.
- Copying a whole document leaves out what was deleted with changes tracked, 31, 32, 33, 50.
- Paste. 31 leaves out the deleted text on purpose, 40 brings one Symbol character more, 28 a link mark on a picture.
- Any edit of a table drops `w:tblGridChange`, 33. Deleting a row takes its comment with it, 29.
- Rejecting keeps the comments that Word drops with the rejected text, 29, 50.
- PDF. 01, 03, 05, 17 and 52 have the same words, but Word writes small capitals and the "fi" ligature with other letters.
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

| | beta.1, 8478b8b | beta.2, 1436aa6 | beta.3, 6a72813 |
|---|---|---|---|
| Files | 46 | 51 | 51 |
| Untouched, and a character everywhere | 46, 46 | 51, 51 | 51, 51 |
| PDF of 18 and 52 without scrolling | fails, 18 | never ends | right |
| What the PDF does not draw | grey box, not said | grey box, not said | grey box, named before |
| Whole document to another | not tried | 45 of 50 | 51 of 51 |
| Tracked join | 35 of 37 | 41 of 43 | 40 of 42 without file 60 |
| Cell split again | loses alignment | loses alignment, 12 and 51 | right |
| Typing after a click on dots, borders or margins | not tried | goes elsewhere | right, but for fault A of the review |
| Paste from Word | 12 of 16 | 12 of 16 | 12 of 16 |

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
| 19. A file with pictures further down made no PDF and did not print, in silence | 18, 52 | 6a72813 |
| 21. A whole document copied to another lost charts, SmartArt and embedded objects | 35 to 38, 51 | 6a72813 |
| 22. A cell split again lost its alignment | 12, 51 | 6a72813 |
| 24. A title with direct format took another when a tracked join was settled | 51 | 6a72813 |
| 25. Typing after a click on the dots of a table of contents went to the start | 25, 43 to 45, 52 | 6a72813 |

## Not covered

- What happens on paper: Ctrl+P was followed up to the moment of printing, not to a printer.
- PDFs of documents with tracked changes. Word prints them without marks, so they are not compared.
- In the app, dialogs other than page setup, table of contents, mail merge, save as and export to PDF.
- Paste uses what Word offers for a whole document, not a selection. The user's clipboard is never touched.
- The dialogs do not offer page borders or line numbers. They are only checked to survive edits.
