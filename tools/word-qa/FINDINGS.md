# Findings

What Doclight loses or changes, judged by Word. Run on 25 December 2026 over the
46 files of the corpus, with the engine and editor of commit 405590b, in a checkout where the engine was being changed. Kept by QA, which does not edit the engine or the editor.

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

## Word cannot open the file

1. **A chart or SmartArt copied and pasted, or merged into a single document.**
   Files 36, 37, 51. Every copy of the drawing points to the same relation
   (`r:id`, `r:dm`, `r:lo`, `r:qs`, `r:cs`), and Word does not accept two drawings
   on one chart or diagram. Copying those parts, with all the parts below them,
   fixes the file; new drawing ids or copying only the first part do not.
   One file per record is fine. Owner **engine**, on saving a repeated relation.
2. **A selection across two paragraphs deleted with changes tracked, when it cuts
   a hyperlink with a field.** File 25, `track-join`. Fields inside `w:del` are
   written with `w:instrText`; Word needs `w:delInstrText`, and changing only that
   makes it open. `lint` now reports it. Owner **engine**.

## Something is lost or wrong

3. **A new section loses its page borders and line numbers.** File 20, with a
   section break, "from here on" in page setup, and in every merged letter but the
   last. Anything of `w:sectPr` outside our model is lost, note numbering too.
   The new section needs the XML of the one it was cut from. Owner **engine and editor**.
4. **Merged letters go on counting notes.** Files 23, 24, 25, 52. The second letter starts
   at note 8, not 1. `mergeAll` says each letter counts from one, and it does for
   pages and lists. It needs `w:footnotePr` and `w:endnotePr` with
   `w:numRestart w:val="eachSect"`. Endnotes also print together at the end.
   Owner **features (merge)** and **engine**, since the section model has no field for it.
5. **A footnote with its own mark gets a number as well when merged.** File 23. The
   copies are written with `w:footnoteRef` before the `*`. Owner **engine**.
6. **Rejecting a tracked new row breaks a table with vertical merges.** File 13. The merged
   cell stays one row too tall and the rows below shift. `removeRow` does not undo
   what `addRow` did to the cell. Owner **editor** (`track/review.ts`).
7. **Deleting a row across a vertical merge is not tracked.** File 13. It is deleted for good
   and rejecting does not bring it back. Owner **editor**.
8. **Accepting or rejecting everything leaves the changes in the properties of tables.** File 33.
   `tblPrChange`, `tcPrChange`, `trPrChange` and `tblGridChange` stay, so Word still
   shows them as pending, and rejecting does not restore the width. Owner **editor**.
9. **Enter, a section break or a new style drops a pending format change.** File 33 loses
   `w:pPrChange`, and 31 the tracked deletion of a paragraph mark. Owner **editor** (`split`).
10. **Accepting a tracked join keeps the format of the first paragraph.** Word keeps
    that of the second. Files 01, 05, 30, 31, 32, 33, 50. Owner **editor**.
11. **Number of columns on a section with columns of different widths.** File 22. The old
    `w:equalWidth="0"` and `w:col` stay, so Word keeps the old widths. Owner **engine**.
12. **A table of contents outside a content control is not recognised.** Files 25, 51, 52. The
    dialog adds a second one instead of updating it. `findToc` only looks for
    `sdtBlock`. Owner **features and editor**.
13. **The title of a new table of contents takes a number when Heading 1 has one.** File 10. The
    title becomes "1. Contents", so every heading goes up by one and the entries
    just written are wrong. `TOC Heading` needs `w:numId w:val="0"`. Owner **editor** (`styles/defaults.ts`).
14. **The language is that of the theme, not of the text.** The 23 English files, made on a Spanish PC. Dates, "above" and merged amounts come out in
    Spanish. `Normal` has `w:lang w:val="en-GB"` and wins. Owner **engine** (`Settings.language`).
15. **"Update fields" changes locked fields.** File 26, a date with `w:fldLock`. Owner
    **engine** to expose it and **features** to respect it.
16. **"más arriba" where Word writes "más atrás"**, and "más adelante" for below. Owner **features** (`relative`).
17. **Demoting an item of a list that only defines its first level.** Files 09 and 11. The editor shows the item without a number and Word goes on with
    1), 2), 3). The level has to be added to the list. Owner **editor** (`changeListLevel`).
18. **A reference to the number "1)" shows "1".** Word only drops a final dot. File 11.
    Owner **features** (`numberAt`).

## Paste from Word

4 of 16 fixtures arrive whole. Owner **editor (html-import)**.

- Images are lost and their alternative text is pasted in their place, 17, 28, 51.
  The HTML only has paths to temporary files, so the pictures have to come from
  another clipboard format.
- Equations disappear without notice, 34. Word puts them in the HTML as `m:oMath`,
  inside `<!--[if gte msEquation 12]>`, which the editor could read.
- Footnotes and endnotes become links `[1]` with the notes as paragraphs at the end, 23, 24.
- Multilevel numbers lose their first levels, "1.1." becomes "1.", 10. A list that went on at VII starts at I, 11.
- Tracked changes become underlined and struck text, 31.
- Hidden text is dropped, 01. An italic that came from a style becomes direct, 03.
- A bullet in the Symbol font and the tabs of a table of contents change, 40, 51.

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

- The dialogs are not clicked. Their functions run with the arguments the dialogs give.
- Page numbers in a table of contents are only checked to be there. Where each
  program breaks pages belongs to the layout tests.
- Tracking runs on ten files, those with revisions or something hard to track.
- Paste uses the HTML Word offers for a whole document, not a selection, and no other
  clipboard format. The user's clipboard is never touched.
- Borders of pages, and everything else the dialogs do not offer.
- The app's own open and save. The test uses the same editor and the same engine.
