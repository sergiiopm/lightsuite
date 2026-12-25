# Findings

What Doclight loses or changes, judged by Word. Run on 25 December 2026 over the
46 files of the corpus with commit 405590b, the last full pass. What was fixed later was run
again on the files of each finding, with commits 6666b36 and 47f1b13 in a worktree of their
own, and closed here. The summary is not updated until the next full pass. Kept by QA, which
does not edit the engine or the editor.

## Summary

| Check | Files right |
|---|---|
| Opened and saved without edits | 46 of 46 |
| A character in every paragraph, note and header, engine alone | 46 of 46 |
| Basic edits | none 46 of 46, undo 46 of 46, type 45 of 46, cell 14 of 14, bold 46 of 46, enter 45 of 46, control-enter 1 of 1, unbold 46 of 46, rejoin 45 of 46, all 46 of 46 |
| Headers, footers, notes, text boxes | header 6 of 6, footer 5 of 5, footnote 3 of 3, endnote 1 of 1, textbox 1 of 1, stories 8 of 8, header-enter 6 of 6, footnote-enter 3 of 3, header-new 38 of 38, footnote-new 45 of 45, endnote-new 45 of 45 |
| Tables | row-insert 10 of 13, row-delete 10 of 13, col-insert 12 of 13, col-delete 11 of 13, merge-across 12 of 13, merge-down 12 of 13, split 11 of 13, col-resize 12 of 13, col-drag 12 of 13 |
| Images, lists, breaks | image-insert 45 of 45, image-resize 5 of 5, object-copy 3 of 9, list-level 2 of 4, list-restart 4 of 4, page-break 45 of 45, section-break 42 of 45 |
| Comments, seven files | comment-add 2 of 7, comment-reply 0 of 2, comment-resolve 2 of 2, comment-delete 0 of 2 |
| Tracked changes, ten files | track-type 8 of 10, track-delete 8 of 10, track-bold 8 of 10, track-enter 8 of 10, track-align 7 of 10, track-join 0 of 8, track-row-insert 2 of 4, track-row-delete 2 of 4, accept-all 2 of 4, reject-all 1 of 4 |
| Dialogs and mail merge | toc 7 of 12, captions 38 of 45, references 0 of 42, setup-all 43 of 45, setup-onward 37 of 45, table-borders 11 of 13, paragraph-borders 43 of 45, list-legal 28 of 30, list-headings 12 of 12, style-new 41 of 45, style-edit 45 of 45, style-delete 45 of 45, crop 5 of 5, merge 36 of 45 |
| Paste from Word | paste-merge 4 of 16, paste-source 4 of 16 |
| Equations read back after Word saves them | 57 of 60, the other three harmless |

"Files right" counts files with no difference of any kind, so a harmless one also
takes a file off. File 60, 300 pages, is only in the first two rows and in the basic
edits. `references` is 0 because of finding 16 alone in most files. Word also guesses the
language of notes while it saves, which moves a file or two from run to run (23).

## Open

- **9, what is left. A section break drops the tracked deletion of a paragraph mark.** File 31,
  `section-break`. The `w:rPr` of the mark is lost from its `w:pPr`. Enter is right.
  Owner **editor** (`split`).
- **9 too. Giving a paragraph a new style drops its pending format change.** File 33,
  `style-new`. Word shows 7 changes before and 6 after. Owner **editor**.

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
| 10. An accepted join kept the wrong paragraph format | 01, 05, 30 to 33, 50 | 6666b36 |
| 11. Columns of different widths stayed when their number changed | 22 | 47f1b13 |
| 12. A table of contents without a content control was duplicated | 25, 51, 52 | 6666b36 |
| 13. The title of a table of contents took a number | 10 | 6666b36 |
| 14. The language was that of the theme | 10, by its references only | 47f1b13 |
| 15. "Update fields" changed locked fields | 26 | 6666b36 |
| 16. "más arriba" where Word writes "más atrás" | 27 | 47f1b13 |
| 17. Demoting an item of a list with one level | 09, 11 | 47f1b13 |
| 18. A reference to "1)" showed "1" | 11 | 6666b36 |

After a tracked join inside a table of contents, 25, a small difference is left.
In merged letters Word goes on counting captions, and so does Doclight.

## Paste from Word

9 of 16 fixtures arrive whole, as "merge" with 47f1b13 and as "source" with 6666b36. It was 4.
Images, equations, notes, multilevel numbers and continued lists now arrive. A picture
pasted alone is right in 46 of 46 files. Owner **editor (html-import)**.

- The last list item of a paste loses its number or bullet, 10, 11.
- A chart arrives as a picture, and a heading cell turns bold, 51.
- Tracked changes arrive as if accepted, without the deleted text, 31. Not a fault if intended.
- An italic that came from a style becomes direct, 03.
- An extra Symbol character, 40, and a link mark on an image, 28. Both harmless.

## The Windows app itself

`editor --edits app` runs doclight.exe on a hidden desktop and opens, edits and saves with
mouse and keyboard. Tried on 17 files, three of them with only some edits, with 47f1b13 or 6666b36, all right in the end:
nothing, undo, type, cell, header, save as, bold, Enter, row below, page setup and table
of contents. Without edits the saved parts have the same bytes. No fault of the app found.

## Minor, no visible effect in Word

- Empty `w:moveFromRangeStart`, `w:moveToRangeStart` and their ends stay after accepting
  or rejecting moves. File 32. **Editor**.
- Adding, answering or deleting a comment creates empty `footnotes.xml` and
  `endnotes.xml`. Also deleting rows in 29. **Engine** (`session.rs`).
- A cell split again loses its alignment, 51. Any edit of a table drops
  `w:tblGridChange`, 33. **Editor**.

## Equations

57 of 60 read back the same after Word saves them, inline and display. The other
three are changes Word makes. Primes and `*` are stored as plain signs, and an empty
equation disappears.

## Fixed and checked again

- Double-struck, script and fraktur letters, and `\mathbf`, survive Word.
- `w:bCs`, `w:iCs` and `w:szCs` no longer appear, the ends of tracked moves and the
  bookmarks of links stay in place, and field ends keep their properties. With a
  character typed in every paragraph, 46 of 46 files go back to the original.
- `w:fldSimple` stays in our file. It is Word that writes it as a complex field.
- Enter in a plain-text content control leaves the document as it was, byte for byte.
- A style deleted in the editor disappears from the file, and nothing keeps its name.

## Not covered

- The full pass with the current engine, and the app on the other 29 files.
- In the app, dialogs other than page setup, table of contents and save as, and the real clipboard.
- Tracking runs on ten files, those with revisions or something hard to track.
- Paste uses what Word offers for a whole document, not a selection. The user's clipboard is never touched.
- Borders of pages, and everything else the dialogs do not offer.
