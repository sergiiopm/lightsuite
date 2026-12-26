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
