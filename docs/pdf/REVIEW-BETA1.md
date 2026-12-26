# Prooflight 1.0.0-beta.1, independent review

26 December 2026. Tested: `prooflight-beta.exe`, SHA-256 `964fdf27…e07a0b`, built from `40c5b11`, on a hidden desktop with its own data folder and copies of
files. Judges, none of them the engine of the app: MuPDF (drawing, text, fields, notes), qpdf 12 and pikepdf (structure), pdf.js (text, drawing). Nothing was fixed.

## Verdict

**Deliver after fixing six, four of them GRAVE.** None is in the common path of reading, filling in, marking or signing one file. They are in
duplicating, taking pages out, joining forms and joining a file with a password. No crash or hang was seen.

## Faults

Each was seen at least twice on this exe, except the drawing part of 4, measured on one result of it and one of the debug build.

### 1. GRAVE. Duplicating a page with a form empties the copy, and what is said is not true
- Steps: open `annotation-text-widget.pdf` (filled in), `Ctrl+M`, choose page 1, `Ctrl+D`, `Ctrl+S`.
- The table shows the copy filled in. In the saved file page 2 has no fields and none of their text: 7 fields on page 1, 0 on page 2, and 160 letters instead of 651.
- It says "Algunos campos con el mismo nombre en los dos archivos cambian de nombre". There is one file, and nothing changed its name. Nothing is asked before saving.
- Cause: `build_pages` in `compose.rs` leaves out the widgets of a repeated page and reports "form fields in the copy of page N". `lost.ts` matches it with
  `/form fields/`, which is the sentence for joined names.
- Expected: the copy keeps its fields with another name, as joining the file with itself already does well, or at least their drawing. If not, say it before saving.

### 2. GRAVE. The password goes away while the window says that it is there
- Steps: open `made-aes256.pdf` with its password, join a PDF without one at the end, remove the pages of the first, `Ctrl+S`.
- The status bar says "Con contraseña" before and after saving. The file on the disk has no `/Encrypt` and anybody opens it. Nothing is said.
- The other way round too: a plain file, with a protected one joined and its own pages removed, is saved with the password of the joined one, and the window does not say so.
- Cause: `Session::view` looks at `sources[0]`, and `Job::order` gives `Lock::Keep` the password of the first file **that still has pages**.

### 3. GRAVE. A few pages taken out of a big PDF give a file that qpdf refuses
- Steps: leave only page 31 of `irs-p17.pdf`, `pdf32000.pdf` or `intel-sdm.pdf`, and save. 3 of 5 big files.
- `qpdf --check`: "ignoring object with impossibly large id 71418 … unable to find trailer dictionary while recovering damaged file". pikepdf, and what is built on qpdf, cannot open it.
  MuPDF, pdf.js and PDFium do. Acrobat was not tried.
- Also with small files joined, as `type3font.pdf` (seen on the debug build).
- Cause: the objects keep the numbers of the original, so a file of 155 KB has ids over 70 000. Numbering them again before writing should be enough. The check of the app cannot see it, because it only asks PDFium.

### 4. GRAVE. Joining a form can change how the fields of the first file look, in silence
- Steps: open `r2/Formulario_prueba_PDF.pdf`, join `qpdf__field-types.pdf`, save, and look at page 1.
- In MuPDF the picture of a button and a bar code disappear, and the choice of the list is no longer marked: 7.6 % of the page changes. pdf.js draws it differently too, with 20 pieces of text instead of 26.
  Prooflight does not show it, because PDFium ignores this.
- Cause, proved: `merge_form` copies `NeedAppearances` of the second file to all the form, so viewers draw again every field of the first one. With only that flag set to false, the page is
  identical (0.00 %). Joined with a file without the flag, also identical.

### 5. ENTRA. Rescuing a damaged file still does not say that its properties are lost
- Steps: open `Single_Page_Broken_Offsets`, turn the page, save. It only says "El archivo estaba dañado y se escribe reparado".
- The engine does report "the title, the author and what else the damaged file said of itself". In `lost.ts` that line matches `/damaged file/` first, so it becomes the same sentence and is dropped as repeated.

### 6. ENTRA. Reducing cannot be applied with the pointer in a narrow window
- Steps: window of 560 px, "Reducir". "Cancelar" goes from 666 to 748 px and "Aplicar" from 750 to 821, outside the window, and the bar does not scroll. "Aplicar" is cut below about 820 px and its middle is out from about 760.
  The least width of the window is 560. `Escape` leaves. `Enter` on the comparison does not apply it.

## What was compared and is right

- **161 cases** on this exe, 23 files by 7 operations (turn, order, duplicate, join, reduce, password, note): text, drawing, values, notes, links, outline, attachments, layers, metadata. Apart from the above, nothing changed that was not
  announced, except the small things under "Known limits". 16 of the 161 were refusals, 14 to open two very damaged files and 2 to save a certified one.
- **48 forms** filled in, up to 25 fields each: every text value is in the file, and no field that was not touched changed.
- **360 cases more**, 120 public files by 3 operations, only on the debug build of the same code. They gave faults 3 and 4.
- Undo after saving and saving again gives back the original byte by byte. Redo and save works.
- Reducing: 2.3 MB to 356 KB with no difference that can be seen in the text at 200 dpi. In no case was the result bigger.
- Highlights fall on their words in pages turned by 0, 90, 180 and 270 degrees with a crop box.
- Killed with work not saved: fields and notes come back and are in the file saved from the recovered copy. Joined pages come back on the screen (not saved and read again), and it asks for the password again. Killed 0.9 s after asking to save: the original was whole and the copy was offered.
- File in use, read-only, path of 397 characters, folder, empty file, other kinds of file, wrong password, same file twice, saving over a file, closing with changes: always said, and nothing lost.
- Pictures to PDF: turn from the camera, CMYK, transparency, 16 bits and palette. Pages out as JPEG with a number each.
- Search without accents or case, and through a hyphen at the end of a line.
- Design at 560 and 1280 px, Spanish dark and English light: neutral, colour only in the mark, no text cut except fault 6 and the long names of tabs.

## Speed, with other work on the PC

| File | From start to drawn | To the end | Table |
| --- | --- | --- | --- |
| 5364 pages, 27 MB | 3.2 s | 0.2 s | 1.9 s |
| 756 pages, 22 MB | 1.5 s | 0.2 s | 0.3 s |
| 284 scans, 131 MB | 2.7 s | | |

A search through 756 pages takes 2 s, with the first results in 0.5 s. The processes add up to about 890 MB with the 5364 pages and 640 MB with the 756, counting shared memory more than once.
Leaving one page of the 5364 took 26 and 53 s.

## Known limits, for the README

- In a certified file that allows no changes, turning or marking is accepted and then cannot be saved. The message does not say why or what to do.
- A file whose owner forbids it can be joined, and only saving says no, without saying which of the files it is.
- After turning a page of a signed file the bar says that the signature "se perderá", and it stays, covering the version before.
- Bookmarks, links and changed names of fields are told after saving, not before.
- Title and author of a joined file, and what it did when opened, go away without a word.
- Some lists that keep a code show the code and not the text when the file is opened again ("YT" and not "Yukon").
- The search says "Nada" for an instant while it is still looking.
- One file with an unusual protection filter opens and can never be saved.

## Note, seen once

With the disk very busy, one save took more than 6 s and for a moment the file was not at its path. That test ended the app there, so it is not known how it finished.
The replacement of Windows is in two steps, and the code keeps the new content beside it if it fails. Not repeated.

## Not looked at

The installer (nothing is installed on this PC), printing (the test hook is only in debug builds, so only the code was read), dropping files with the pointer, Acrobat, a full disk, measured contrast, a screen reader, a whole session with the keyboard only,
and taking a password off or signing by hand beyond what the tests of the app do.

# Beta 2

26 December 2026. Tested: `prooflight-beta.exe`, SHA-256 `be10674e…c7cc`, built from `eb9b68e`, with the same files, judges and hidden desktop. Nothing was fixed.

## Verdict

**Not yet. Three GRAVE faults prevent it**, all in forms: two are what is left of faults 1 and 4, and one is new and comes from the correction of 4. The other four faults are closed, and nothing that was right in the
161 operations and 48 forms is now different.

## What prevents it

### A. GRAVE. After duplicating a page with a form, filling in the copy writes over the first page
- Steps: open a form, `Ctrl+M`, choose page 1, `Ctrl+D`, `Ctrl+S`. It says "Los campos de la página duplicada llevan otro nombre, para rellenarse aparte". Without closing the file, write "Persona 1" in page 1 and "Persona 2" in page 2, and save.
- Both pages have "Persona 2", in the window and in the file (`name` and `name-2`). What was written in page 1 is lost, and nothing says so. Seen twice in the window and once by the commands with `qpdf-form-filled-by-acrobat.pdf`.
- After closing and opening the file again, each copy is filled in apart as it should.
- Cause: the window still works on the pages it opened, where the copy and the first page are the same field. The names are only made when writing the file.
- Expected: a copy with values of its own in the same session, or the saved file read again after saving, and before saving something that does not let one write over the other unseen.

### B. GRAVE, new in beta 2. Joining a form that asks to be drawn can leave its filled fields blank
- Steps: join after any PDF a form with `NeedAppearances`, whose field has "Łódź", Greek, Russian, or a value with a typographic dash or quotes ("a – b") kept in the usual coding of PDF. Save.
- In MuPDF and pdf.js the field was seen before joining and is blank after. The value is still in the file, and Prooflight shows it, so who joins does not notice. Nothing is said. Beta 1 left it visible.
  "Ñandú", "José" and "1.200 €" are right. Seen with three different forms, and once in the window. It also happens with `qpdf__field-types.pdf` as it comes ("salad πʬ xyz").
- Cause: `own_looks` takes the flag out, and `draw_all` cannot draw those letters. It only counts as blind the box that has no drawing at all, and these have an old empty one, so "boxes without a drawing" is not reported.
- Expected: draw them, or keep the flag when one cannot be drawn. At the very least, say it.

### C. GRAVE, the other side of fault 4. If the first file is the one that asks to be drawn, the joined form changes its looks
- Steps: open `qpdf__field-types.pdf`, join `r2/Formulario_prueba_PDF.pdf`, save. In MuPDF the picture of a button, the bar code and the mark of the list disappear from the joined page: 7.56 % of it changes, and 0.00 % with the flag off.
  The same with `qpdf__need-appearances-utf8.pdf` first, and 2.33 % when `annotation-text-widget.pdf` is joined. Nothing is said. It was there in beta 1 and the first review did not try this order.
- Cause: `own_looks` is only for `index > 0`. The flag of the first file stays, and it is for all the form.

## The six faults of beta 1

| Fault | Now |
| --- | --- |
| 1. Copy of a page with a form | In the file, right: 10 forms copied three times each, same fields, 0.00 % of difference, no shared names. Reopened and filled in, 108 values, all in their page. In the same session, fault A |
| 2. Password | Closed. See below |
| 3. Pages of a big PDF | Closed. The five files, and `type3font.pdf` joined, pass qpdf and pikepdf |
| 4. `NeedAppearances` | The first file does not change (0.00 %). See B and C |
| 5. Notice of a rescue | Closed. "Se pierden el título, el autor y las demás propiedades del archivo dañado" |
| 6. Reducir in a narrow window | Closed. At 560 px "Aplicar" ends at 550, and it is whole at every width up to 900. `Enter` applies |

## What else was tried and is right

- **Password**: opened with one and joined with a plain file, the other way round, two protected files with different passwords (RC4, AES-128 and AES-256, also with "contraseña"), with the pages of the first or of the second removed, with the password changed or taken off,
  and saved twice in nearly every case. The result always has the password of the file that was opened, or the one that was asked for, and the bar agrees. Pages taken out to a new file keep it too, and the bar says so.
- **Pages of big PDFs**: 8 pages of `pdf32000`, 6 of `irs-p17`, 5 of `intel-sdm`, 4 of `rfc9110`, 3 of `freeculture`. Text, drawing, links to the web and between the pages that stay, outline and page labels are right, also after a second save. In files without labels the pages count again from 1.
- **From right to left**: `uscis-m618-ar.pdf` (116 pages) with a Spanish one, an English one, a Hebrew one and a form, in both orders, and in the middle of another. Text, drawing and links are the same.
- Copying a page of an XFA form now removes the XFA version. It is asked before saving.

## Known limits, for the README

- A file that writes its protection straight in the trailer, as MuPDF and PyMuPDF do, opens and cannot be saved: "Tiene contraseña", with no way out. The same if it is joined to another. It was the same in beta 1, nothing is lost, and 1 of 79 protected files of the collection is like that.

## Not looked at

What was not looked at in beta 1, and the 360 cases of the debug build, which were not repeated. Saving over 6 s with a busy disk was not seen again and not looked for.

# Beta 3

26 December 2026. Tested: `prooflight-beta.exe`, SHA-256 `d5c1b3a2…`, built from `b22e912`, only for A, B and C of beta 2. Nothing was fixed.

## Verdict

**Not yet, for one GRAVE fault (D).** What is written with a dash, typographic quotes or an ellipsis is saved with other letters drawn, in silence. A is closed for the values. B is closed for blank fields, but D comes in there too.
C is closed when all the letters can be drawn, and is told when not. There is also a new refusal (E) that does not lose anything but leaves without saving, and should go in the same build.

### D. GRAVE. "a – b" is written in a form as "a ± b"
- Steps: open `form_two_pages.pdf` or `aeat-145.pdf`, write `a – “b”…` in a text field, save, and open it in another reader. It reads `a ± ªbº¼` in MuPDF and in pdf.js. The value in the file is right, and Prooflight shows the value, so who fills it in does not see it.
  Nothing is said. The same when joining a form with `NeedAppearances` that has such a value: "a – b" was seen well before and is "a ± b" after.
- In 40 of 59 public forms where it could be tried, among them `160F-2019`, `aeat-145` and `ss-ta1`. The letters of Spanish, "€" and "º" are right. Wrong: – — … “ ” ‘ ’ • ƒ. Word and phones write the dash, the quotes and the ellipsis on their own, so pasted text has them.
- It was already in beta 1 and 2, with other wrong letters and with "€" too ("5 €" was drawn as "5 •"). The first review compared the values of the 48 forms and only the first letters of the drawing, so it did not see it.
- Cause: the usual font of Acrobat forms, `/Helv`, has an `/Encoding` with `/Differences` and no `/BaseEncoding`. `letters` asks lopdf for the encoding, which answers with the standard one and leaves the differences out.
  There the dash is 0xB1, which in that font is "±".
- Expected: read `/Differences` over the base, or, when they are there, draw with the own Helvetica in WinAnsi, which is what already happens with "ñ".

### E. Known limit, but worth correcting. A page of a form duplicated and the first one removed cannot be saved
- Steps: a form of two pages, `Ctrl+M`, duplicate page 1, remove the first of the two, `Ctrl+S`. "No se ha guardado F.pdf. El archivo no se ha podido leer entero." The same with "Guardar como", and with a form of one page. Undoing the removal lets it save. In beta 2 the same kind of removal was saved.
- Nothing is lost and it is said, although the sentence is about something else. The engine says "it has 2 pages and had to have 1".
- Cause: in `order.rs`, `whole` compares the pages chosen with `sources[0].2`, the number before the copies were added. When both are the same number and in order, the file goes out with the extra page and the check stops it.

## A, B and C

- **A. Closed for the values.** In the window: a page filled in, copied, and the copy copied again. Each one keeps what is written, also the check box, after three undos and redos, two saves without closing, and killing the app and recovering. Lists too.
  By commands, work at random over 10 forms (duplicate, fill in text, boxes, round ones and lists, undo, redo, move, turn, remove, save, close and open): 702 saved files and 20,907 values against a model of its own, **none in another page or lost**. The only refusals were those of E.
- **B.** The three forms with Łódź, Greek, Russian, dashes, quotes, "€" and an emoji: never blank in MuPDF. In pdf.js they look as they did before joining. When a letter cannot be drawn, the flag stays and it is said after saving: "Algunos campos se pueden ver distintos en otros programas". The dash is fault D.
- **C.** With forms whose letters can be drawn, 9 pairs in both orders: the page of the other file is identical (0.00 %), with the picture, the bar code and the mark of the list. With the three pairs as they come, whose file has "salad πʬ xyz", the flag stays
  and MuPDF still draws `Formulario_prueba_PDF` without them (7.56 %), now in both orders. It is said, but in general words and after saving, so it is a known limit.
- **What was right**: the 161 operations and the 48 forms give the same as in beta 2, line by line.

## Not looked at

Acrobat, printing of the wrong letters, and everything outside A, B and C.

# Beta 4

26 December 2026. Tested: `prooflight-beta.exe`, SHA-256 `ed32ebf1…`, built from `fc1583a`, only for D and E of beta 3 and the quick cases of A, B and C. Nothing was fixed.

## Verdict

**Deliver.** D and E are closed, A, B and C still are, and nothing was found that is lost or changed in silence.

- **D. Closed.** `a – “b”… • ƒ ñ € ‘c’ ™ Ž` was written in 61 forms of the public collection, 546 fields, and in six forms of the reviewer's own making, and read in full in MuPDF and pdf.js. No letter comes out as another one.
  `aeat-145`, `160F-2019`, `ss-ta1` and `form_two_pages` are among them. Also in fields of several lines, one letter per box, automatic size, drop-down and list.
- **D, joined.** Five forms that ask to be drawn, with that text, joined after a PDF and before another form: no letter changed.
- **E. Closed.** 24 cases with six forms of one, two and more pages: duplicated and the first removed, duplicated twice and the first removed, the first two removed, and the last page duplicated and removed. Each one saved, opened again, filled in and saved twice: 304 values, all in their place.
  In the window too, also with "Guardar como", undo and saving again.
- **A, B and C.** At random over 10 forms, 276 saved files and 7,639 values, none in another page, and no refusal. No field is blank after joining, and the 9 pairs in both orders keep the other form identical (0.00 %).

## Known limits, for the README

- A text that does not fit in its box is cut at the edge in other readers. With automatic size the letter goes down to 4 points and no further, as in the small boxes of `aeat-145`. The value in the file is whole.
- In `ss-48533.pdf` the field "Texto65" admits two letters, and by commands the limit is not told beforehand. With three, saving is refused and it says why. It was the same in beta 3. Its other fields were not read with the whole text.

## Not looked at

Acrobat, printing, and everything outside D, E and those quick cases.
