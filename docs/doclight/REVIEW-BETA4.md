# Independent review of Doclight 1.0.0-beta.4

26 December 2026. `doclight-beta.exe` of cd5ca6a (SHA-256 `e5c3aa1e…4ffb92`), run hidden with its own data folder. Word 365 was the judge.
The documents are those of the corpus, and public ones with drawings that were already on this disk. Two more were made from them for this review.

**Verdict: deliver after fixing 1.** No text was lost or changed in a saved file, Word opened every one without repair, and nothing crashed or hung.
The fault is in the PDF: text of a box that Word fits to its content can be missing from it, and nothing says so.

## Faults

### 1. `ENTRA`. A text box that grows with its text in Word does not grow here, and what does not fit is missing from the PDF, without a notice
Confirmed twice, in two runs of the app, with a file made from one paragraph of the public `docx-objects/shapes/t2.docx`, and once more in `t2.docx` itself.
1. Open a document with a text box set in Word to "Resize shape to fit text" (`a:spAutoFit`), with two lines and room for four.
2. Click at the end of its text and write six more lines. Click outside. Save, and export the PDF.

| | What is seen |
|---|---|
| Page | The box keeps its height and stays scrolled: lines 5 to 8, without the first four, and no sign that there are more |
| PDF of Doclight | Lines 1 to 4 and the top of the fifth. No question before, no notice after |
| Saved file | All eight lines |
| Word, with that file | The box grows and prints all eight |

The model of a shape has no trace of `a:spAutoFit`, and it is drawn with the height that the file says (`crates/docx/src/drawing.rs`, `apps/doclight/src/editor/core/views/shape.ts`).
A box that nobody edits is right, because Word saves it with its real height. The boxes that Doclight makes are of a fixed size, and say so in the file.
**Fix:** make the box as tall as its text when the file says so. If that is too much for one round, name the boxes whose text does not fit before the PDF and in print, and go back to the first line when the cursor leaves.

## Notes, not faults

- **Aptos in a drawing came out as Times in one PDF.** Once, in `zenodo-en-04`, the tenth document of a session. Then right in the 13 PDFs made to repeat it, at once, later, edited, and after other documents. From the code:
  `awaitFonts` in `src/app/fonts.ts` waits for the fonts of the text (`usedFonts`) and not for those of the drawings, so a drawing whose font is still loading can be printed without it.
- **`Ctrl+O` did not fail again**: 59 of 59 in a row, with eight documents, some just after a key, a palette or `F6`, and 35 of 35 at bad moments: at the start, during the load of 300 pages, during a PDF, after a cancel, twice in a row and with nothing open.
  The median was 1.2 s until the dialog had its answer, and the longest 2.2 s.
- `app-split` marks file 33: after joining two cells and splitting them, the second has lost its `w:tcPrChange`. Its old and new properties were the same, so nothing that is seen changes.
- "Delete column" in a cell as wide as the table takes the whole table away, also with "Suggest changes", and leaves no mark. Word does exactly the same.

## Known limits, for the README

- The letters of a drawing in a font that Office has and the page does not find, as Barlow Semi Condensed, are drawn in Times, on the page and in the PDF, and no notice names the font. Text can then be cut inside its box. The README says that a notice names it.
- A picture flipped in Word is drawn without the flip, and one with other colors, blur, glow, reflection or perspective, without them. Nothing is said before the PDF.
- Text of automatic color on a dark shape stays black. Word makes it white.
- Shapes sized as a part of the page have the size that was last saved, and can be wider than in Word.
- Old shapes that overlap can be in another order, and some lose the grey of their sides.
- In a pie chart with labels inside, two of them can be one over the other (`uk-gov-07`).
- In a file that has no paper size at all, Doclight takes Letter, and Word took A4 on this PC.
- With six tabs in a window of 560 px, the tab that is open is not among those in sight. It is in the list.
- After inserting a text box, the cursor stays outside it.
- On dark paper, drawings have a white ground.

## What worked

**Saving**
- `editor 33 50 --edits app-split`: 50 is right, 33 is the note above.
- `editor 18 35 36 37 38 41 50 --edits app`: 73 of 75. The other two are the same one, 0.03 % of the pixels of a page of file 18 after typing in it.
- 79 public documents with charts, SmartArt, groups, WordArt, old shapes and boxes, watermarks, embedded files, EMF and WMF. In each one: write at the start and at the end, save, undo everything, save, redo, save. Only `document.xml` and the
  dates of `core.xml` change. After undoing, everything else is byte for byte the original, and redo gives back the first save. Three files lose the empty folders of their zip. Word opens the 79 without repair, 77 of them compared
  and with the same text, objects, fields and tables. For the other two, `mathtype` and `ole-anchor`, Word cannot make a PDF of the original, so there was nothing to compare with.
- Six whole documents (comments with answers, charts, SmartArt, shapes, an embedded file, frames) pasted one after another at the end of a proposal, each with its source closed. Word has the six comments and all the objects. Undoing it all gives back the original file, byte for byte.
- A read-only file is not touched and the app offers a copy. `Ctrl+S` and `Ctrl+W` at once after the last key keep that key.

**A working day.** A report of seven pages from nothing, with a long name with ñ and a dash: headings, two kinds of list, a table, a picture, notes, header, page number, table of contents, a comment, 72 replacements undone and redone
around two saves, and tracked changes. Word opens it with the same seven pages, breaks and page numbers in the contents. Closed and opened, it has the same text. Killed with two documents not saved, both come back, and the file on disk was not touched.

**Drawings beside Word.** The first pages of 18 documents with charts and SmartArt, and of some 50 with shapes and old pictures, looked at one by one next to the PDF of Word. But for the limits above they are the same, with data tables, units and legends in place.
The question before the PDF came in those with 3D, patterns, textures and effects of letters, and named NVIDIA Sans, which this PC does not have. Page and window were also looked at in dark, in English, with six tabs, and at 820 and 560 px.

**Big documents**, on the slow cores, with other work on the PC

| | 300 pages of the corpus | 120 photographs of 12 megapixels |
|---|---|---|
| Open | 3.3 s | 2.9 s |
| A key, median and worst | 39 and 451 ms at the start, 26 and 138 at the end | 7 and 121 ms |
| Longest stop while scrolling | 0.4 s | 0.25 s |
| Save | 0.5 s | 2.8 s, all 120 inside |
| PDF | 13.7 s, 309 pages, as Word | 16.2 s, 60 pages, 14 MB |
| Most memory, with its browser | 820 MB | 1.7 GB, then 1.3 |

## Not checked

- The installer, updating, "Open with", printing on paper or the dialog of Windows, network folders and a full disk.
- The clipboard of Windows. The page got its own, so as not to touch that of the user.
- A picture in TIFF, a chart of the kinds that stay as a grey box, text around objects in columns, and clicks in headers and columns. The tests of the app cover part of it, and were not run again here.
- The tests of the repository, and speed as such: the PC was busy.

## Beta 5

26 December 2026. `doclight-beta.exe` of 47bb68f (SHA-256 `d072ac8b…d61b78`), run hidden. Only the fix of the fault above was looked at, what it can have broken, and four points that came with it.

**Verdict: not delivered yet. One `GRAVE`, which was there before this beta.** The fix of the text boxes is right, and nothing else stops the delivery.

### `GRAVE`. Word refuses a file that got its first picture in a header or in a note, if its package has no default type for `.rels`
Some programs write `[Content_Types].xml` without `<Default Extension="rels">`, and give each `.rels` its own `Override`. Word opens such a file. Two routes, each seen twice:
1. `01-runs-es` with its types written that way. "Insertar encabezado", "Insertar imagen", save. `word/_rels/header1.xml.rels` has no type.
2. `23-footnotes-es`, the same way. A new note with a picture in it, save. `word/_rels/footnotes.xml.rels` has no type.

Word says that both files seem to be corrupt. Doclight says nothing. The same steps in the same files with their usual types give files that Word opens. In a changed package, typing, a header with only text and a picture in the body are right too.
None of the 217 documents on this disk comes like that, so it is rare, but the person is left with a file that Word does not open.
**Fix:** `finish()` in `crates/docx/src/session.rs` writes new `.rels` in two places, and neither tells `ContentTypes`. `copies.rs` (mail merge) also writes them without a type. That one was read and not run.

### Text boxes that grow
Heights are in points: that of the file saved by Doclight, and that of Word 365 once it sizes the box again. Most boxes were made by Word itself.

| | Doclight | Word |
|---|---|---|
| The box of the fault, with six more lines | 114.6 | 114.6 |
| Its text replaced by one line | 20.6 | 20.6 |
| A long text that wraps | 87.8 | 87.8 |
| The same, wider by its handle | 47.5 | 47.5 |
| Bold and larger letters | 52.0 | 51.2 |
| In a paragraph and in a table cell, six lines | 142.6 | 142.6 |
| The second of two in one paragraph, and in a header, five lines | 120.1 | 120.2 |
| Round corners, five lines | 133.4 | 133.6 |
| With changes suggested | 120.1 | 120.2 |

- The PDF has all the lines. Each undo takes the height back with its text, and a change of width is one step.
- With nobody editing a box, the boxes of the file stay as they were. After undoing everything, only the date in `core.xml` differs.
- Of two boxes in a paragraph, only the one that is edited changes. A fixed box keeps its height, goes back to its first line, and its PDF cuts it where Word does. Those in a group stay as they were.
- Word opens the 18 files of these checks without repair.

### Fonts of drawings
The PDF had Aptos in the seven tries with the document that failed once, at once after opening, later, edited and after other documents. NVIDIA Sans, which is missing, is named in the notice and before the PDF.
One case is still open, and is the limit that was already written. A drawing in Barlow Semi Condensed is drawn in Times, on the page and in the PDF, with no notice. The app does find its four files among those of Office (`find_fonts`), but the page never gets them.
So the README and the notes of the beta promise a notice that does not come here.

### The window that stayed blank
**63 starts and none blank.** With a new data folder, 15 with the PC as it was and 15 with every core busy. With the same folder, 15 and 18. The median was 1.2 s as it was, and the longest 14 s. Busy, the longest was 28 s, with every core at its limit.
Closing the window and opening the app again at once worked 26 times of 27, in about a second with the PC as it was.
The other time, with 24 threads burning on 20 cores, there was no page in 40 s, and it is not known if it would have come.
An app killed and started again at once, under the same load, had no page nor visible main window in 30 s once in four times. Killed and started again, it opened in 6 s. In both cases Word also ran out of time in other checks, so it is noted as lack of processor and not as a fault.
This does not explain the 25 minutes in `about:blank`, which was not seen again.

### `Ctrl+End` inside a text box
**It can stay as a known limit.** The view goes to the end of the document, the cursor is seen there, and so is what is typed. Nothing is deleted, and it can be undone. `Ctrl+Home` does the same with the start, and `PageDown` leaves the box.
Those that could delete stay inside the box: `Ctrl+A`, `Ctrl+Shift+End` and `Ctrl+Shift+Home`, followed by typing or by `Delete`.

### More known limits
- Text that is turned inside its box (`vert270`) is drawn straight, and what does not fit is missing from the PDF, without a notice. Word makes the box wider.
- "Replace all" does not touch the text in boxes, although the search counts it.
- A box in a header does not push the text of the page down, as it does in Word.

### Not checked
Pasting a chart and adding a link in a file with those types: the test did not manage to add them. A comment with a link, and a file really written by LibreOffice 5. Installing and updating, which are tested elsewhere.

## Beta 6

26 December 2026. `doclight-beta.exe` of ccf82a0 (SHA-256 `760dfa59…711a31`). **Verdict: deliver.**
- **The `GRAVE` is fixed.** The two routes, a comment with a link that comes pasted, and the mail merge (three letters and one document, with charts and a picture in the header), each in packages without the default for `rels` and without any default. Word opens all of them, with their pictures, charts and links.
- **Eight real files without any default**, from the public tests of LibreOffice: five written by LibreOffice 5, one by 4.2, one by Word and one with a prefix in its types. In each, some text, a picture in the header and a picture in a note, saved apart. Word opens the 24. They are less rare than was said above: 89 of the 1,539 files there have none.
- **Nothing else moved.** Ten documents with the usual types, a letter and then a picture in each: `[Content_Types].xml` is the same byte for byte as with beta 5, and so is every other part but the date in `core.xml`. Word opens the 20.
- **The text box** that grows has 114.6 points, as in Word, its PDF has the eight lines, and undoing gives back the document of the file. The other known limits of beta 5 stay.

## Beta 7

26 December 2026. `doclight-beta.exe` of 147cd05 (SHA-256 `72745ff6…57beed`). **Verdict: deliver once fault 1 is fixed.** The outline by the name of the style is right.

**1. `ENTRA`. Updating a table of contents that does not say its levels loses the entries from level 4 down, without a notice.**
- Steps: open a file whose table is `TOC \h \u \z`, with no `\o "1-n"`, put the caret in it, "Actualizar". `F9` goes through the same code.
- Expected: Word takes the nine levels. Got: three. In `testTOCFlag_u.docx`, from the public tests of LibreOffice, 7 entries before and in Word, 4 after. In three files made with the npm library `docx`, with headings of six levels, 18 entries become 9, also when the
  instruction names them (`\t "Heading 1,1,…Heading 6,6,"`). With `\o "1-6"` the 18 stay. The headings and the text are not touched, and Word can build the table again.
- Cause: `tocLevels` (`features/insert/fields.ts:134`) answers 3 when there is no range. For a table that is already in the file it should be 9, or the highest level of its `\t`.
- The line is older, and beta 6 loses the same three entries in `testTOCFlag_u.docx`. What is new is its reach: in files whose styles have no level, beta 6 saw no headings and did not offer to rebuild the table. Now it does.

What was right:
- **Outline against `Paragraph.OutlineLevel` of Word, 39 documents**: npm `docx`, LibreOffice 5.1 to 26.8, one that by its parts seems to come from Google Docs, Word in Spanish, German, Dutch, Portuguese, Hungarian, French and English, styles without a level, styles based on
  a heading, level 9 and levels in the paragraph itself. In 38 the headings, their order and their levels are the same. The other is under known limits.
- **Updating the table, 16 real files**: Word opens all of them. Apart from fault 1 and `tdf154478.docx` (known limits) no entry is lost, in files with and without levels in the styles.
- **Saving, 12 files**: untouched, each is the same byte for byte. After one letter, `styles.xml` is the same byte for byte, and only `document.xml` and `core.xml` change.
- **`.md`**: the headings come out with their level, `#` to `######`. A heading inside a table comes out as text of the cell.
- **The look of a heading style, 10 files**: italic and underline put into the style and saved. Word opens the 10, shows the change, and every outline level is the same as before. In `styles.xml` only that style changes, and no level is written into it.

Known limits, none of them new:
- `tdf154478.docx` shows one of its two headings, and updating leaves 1 entry of 3 and takes away its second table, which was empty. Of the two lost, one is the title of the table and the other an empty heading. Betas 6, 7 and 8 write the same.
- With some multilevel lists the number of a heading is not the one of Word (`tdf157131.docx`, `tdf170602.docx`), and updating writes that number in the table.
- In four files the dialog does not recognise the table and offers only to insert another (`toc_doc.docx`, `TOC_field_f.docx`, `linked_char_style_heading.docx` and one made with npm `docx`). Not looked into.
- With two tables in a file, "Actualizar" does one.
- An empty paragraph with a heading style gives an empty `#` line in the `.md`.

Not checked: a table of contents written by Google Docs itself, as there was no such file at hand. If its instruction has no range, fault 1 is what happens to it.

### With beta 8

26 December 2026. `doclight-beta.exe` of 016f9ba (SHA-256 `8b8e7cf6…964097`). **Verdict: deliver.** Fault 1 is fixed.
- **The four files of the fault**, with "Actualizar" and with `F9`: `testTOCFlag_u.docx` keeps its 7 entries and the three of npm `docx` their 18. Their instruction is not changed. The file that beta 7 had left with 4 gets its 7 back.
- **The 16 real files**: "Actualizar" and `F9` write the same `document.xml` in each. No entry is lost but in `tdf154478.docx`, as before. Word opens all of them.
- **Other levels in the dialog**, five files, first 2 and then 5: the instruction says `\o "1-2"` and `\o "1-5"`, the dialog shows the new number after reopening, and `F9` keeps the entries. Word opens them and its own update gives the same number of entries.
- **A new table** stays at 3 levels, two files.

One more known limit. With no `\o`, the numbers of `\t` are levels of the table and not of the headings. In a table that puts them at other levels, `\t "Heading 2,1,Heading 3,2"`, beta 8 takes the headings of levels 1 and 2 and leaves out those of level 3, which beta 7 kept. Seen only in
files made for this. None of 493 documents at hand has such a table, and Word did not build one from those files, so there is nothing to compare with. Taking all nine levels when there is no `\o` would leave none out, at the cost of entries too many.
