# Prooflight

A light app for PDF files on Windows. Everything is done on your own computer, with no account and no cloud.

## State

**Beta. Work on copies of your files.** Install it with [Lightsuite](../../README.md#download), which also keeps it up to date. It has been installed, updated and uninstalled in a newly installed Windows 11, and what it sends to a printer has been looked at there. Nobody has tried yet network and cloud folders, a full disk, or a screen reader.

A PDF is opened and one works on it. There is no list of separate tools. Step back with `Ctrl` and the wheel, or with `Ctrl+M`, and the pages lie on a table, where they are ordered, turned, taken out and joined with those of other files. The files that you open are never changed until you save, and each result is compared with the original before it is written.

## What it does

- Reading, with continuous scroll, zoom, outline, links, search without case or accents, and copying text
- Recognising the text of scanned pages, to search, select and copy it. The reader is the one that Windows has, on your computer, and the page looks the same as before
- Joining files, splitting, ordering, turning, copying and deleting pages
- Reducing, with the result beside the original and its size before saving
- Putting a password, and taking it off when you know it
- Pictures to PDF, and pages to pictures
- Filling in forms, signing by hand, highlight, underline, strike out and notes
- Turning a PDF into a Word document (`.docx`) that one can go on writing in, with its paragraphs, headings, lists, tables, headers, notes and pictures
- Printing, undo of everything, recovery after a crash, tabs, light and dark, Spanish and English

## Known limits

- A Word document made from a PDF is not a copy of the page. Its lines can break in another place, because the text goes as paragraphs and not in boxes.
- Of what goes to Word, drawings and formulas are pictures, turned text goes straight, and the notes, marks and signatures over the page, the text that is not seen and the background of the page do not go. Prooflight says which, and in which pages.
- A scanned page goes to Word with the text that is recognised in it, without its photos, its signatures, or the lines of its tables. It has to be read over.
- Tables without lines, text around a picture and letters with an unusual font are what most often needs a look in Word.
- A PDF whose owner does not allow copying cannot be turned into Word.
- Closing the tab or the window while a PDF is being turned into Word stops it without a question. No half file is left.
- A link to a program or to a network folder goes to Word as it is. Prooflight does not open them.
- The text of a scan is read in one language for each file, the one that fits it best of those that Windows has for reading pictures. With another one, accents may be wrong, and Prooflight says which language to add.
- Handwriting, stamps and small or blurred print are read badly or not at all, and so are the words of a scan under typed text. The text can be searched and copied, and not corrected.
- After recognising the text of a file that weighs little, the medium reduction may not be possible. It says so.
- A scan with text that another program recognised is left as it is, even if that text is bad.
- It does not turn a PDF into Excel, sign with a certificate or change the text of a PDF.
- A signature with a certificate stops being valid when the file changes. Prooflight says so before saving.
- Fields that a script of the form calculates are not calculated.
- The signature by hand is a drawing, without the value of a certificate.
- Once the size is chosen, the reduced pages are seen in the comparison, and on the page when the saved file is opened again.
- Pictures go in as JPEG or PNG. Pages come out as PNG at 200 dots per inch.
- Text that is written from right to left is selected and copied, but the selection does not follow its order well.
- Passwords are not kept in the recovery copy, so they are asked for again.
- In a certified file that allows no changes, turning or marking is accepted and then cannot be saved. The message does not say why.
- A file whose owner forbids it can be joined, and only saving says no, without saying which one it is.
- After turning a page of a signed file the bar says that the signature will be lost, and it stays, covering the version before.
- Bookmarks, links and names of fields that change are told after saving, not before.
- The title and author of a joined file, and what it did when opened, go without a word.
- Some lists that keep a code show the code, and not its text, when the file is opened again.
- The search says "Nothing" for an instant while it is still looking.
- A file with an unusual protection filter opens and cannot be saved.
- A file protected by MuPDF or PyMuPDF, which write the protection straight in the trailer, opens and cannot be saved.
- Letters that cannot be drawn, such as Polish, Greek or Russian ones, leave the drawing of the fields to each program when a form that asks for it is joined. The app says it, and some readers then draw the other form their own way too.
- A text that does not fit in its field is cut in other readers, because letters of automatic size do not go below 4 points. The whole value is in the file.
- Some fields allow a number of letters and do not say so while they are being filled in. With more, the file cannot be saved, and the message says why.
- When a page is duplicated, its fields get another name, so scripts of the form do not count them.
- Deleting, in the copy of a page, a note that the file already had deletes it in the first page too.
- Files whose links go by a name written in an uncommon way cannot be joined or split. It is said, and no file is written.

## Shortcuts

| Action | Keys |
| --- | --- |
| Command palette | `Ctrl+K` |
| Find | `Ctrl+F` |
| Go to a page | `Ctrl+G` |
| The table, and back | `Ctrl+M` |
| Zoom in, zoom out, the whole page | `Ctrl` `+`, `Ctrl` `-`, `Ctrl+0`, or `Ctrl` and the wheel |
| Save, save as, print | `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+P` |

## Development

See the [architecture](../../docs/pdf/ARCHITECTURE.md) and the [handoff](../../docs/pdf/HANDOFF.md). PDFium is not in the repo, `node src-tauri/pdfium.mjs` brings it.
