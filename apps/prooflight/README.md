# Prooflight

A light app for PDF files on Windows. Everything is done on your own computer, with no account and no cloud.

## State

**In development. Work on copies of your files.** There is no download yet.

A PDF is opened and one works on it. There is no list of separate tools. Step back with `Ctrl` and the wheel, or with `Ctrl+M`, and the pages lie on a table, where they are ordered, turned, taken out and joined with those of other files. The files that you open are never changed until you save, and each result is compared with the original before it is written.

## What it does

- Reading, with continuous scroll, zoom, outline, links, search without case or accents, and copying text
- Joining files, splitting, ordering, turning, copying and deleting pages
- Reducing, with the result beside the original and its size before saving
- Putting a password, and taking it off when you know it
- Pictures to PDF, and pages to pictures
- Filling in forms, signing by hand, highlight, underline, strike out and notes
- Printing, undo of everything, recovery after a crash, tabs, light and dark, Spanish and English

## Known limits

- It does not turn a PDF into Word or Excel, recognise the text of a scan, sign with a certificate or change the text of a PDF.
- A signature with a certificate stops being valid when the file changes. Prooflight says so before saving.
- Fields that a script of the form calculates are not calculated.
- The signature by hand is a drawing, without the value of a certificate.
- Once the size is chosen, the reduced pages are seen in the comparison, and on the page when the saved file is opened again.
- Pictures go in as JPEG or PNG. Pages come out as PNG at 200 dots per inch.
- Text that is written from right to left is selected and copied, but the selection does not follow its order well.
- Passwords are not kept in the recovery copy, so they are asked for again.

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
