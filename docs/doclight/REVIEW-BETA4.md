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
