# What iLovePDF does, and what we do about it

The menu of [ilovepdf.com](https://www.ilovepdf.com/) and the page of each tool, read on 25 December 2026.
It has 33 tools. This list moves to `PDF.md` when the engine is decided.

**First** is the first version, **later** comes after it, **no** is left out. Sizes are S, M, L and XL, as in
the plan of Slidelight (S counts 1, M 2, L 4, XL 8). They are judgements and only compare rows. Risk goes from 1 to 5.

| Tool of iLovePDF | What it offers there | Here | Size | Risk | How, or why not |
|---|---|---|---|---|---|
| **Organize** | | | | | |
| Merge PDF | Files in the order one wants, 25 at most for free | First | M | 3 | Drop one on another. The hard part is what is not seen: bookmarks, links and forms with repeated field names |
| Split PDF | By ranges, every N pages, by maximum size, and "smart" with a prompt | First | M | 2 | Take pages out, every N pages, by bookmark, by size. Not the smart one |
| Remove pages | Press the pages | First | S | 2 | Links and bookmarks to pages that are gone |
| Extract pages | One file, or one for each page | First | S | 2 | The same operation as splitting |
| Organize PDF | Sort, add and delete | First | M | 2 | Dragging, with undo |
| Scan to PDF | The phone takes a picture and sends it to the browser | No | | | It needs a server between phone and PC. A scanner connected to the PC could come later (M) |
| **Optimize** | | | | | |
| Compress PDF | Three levels, no preview | First | L | 4 | Levels and a target size, seeing the result before saving |
| Repair PDF | Tries, and gives back what it can | First | S | 2 | A damaged file is rebuilt on opening, and the app says so and what is missing |
| OCR PDF | Standard and advanced, over 50 languages, straightens and turns | Later | L | 3 | See "Later" below |
| **Convert to PDF** | | | | | |
| JPG to PDF | Orientation, size, margin, one file or several | First | S | 1 | Turned pictures of phones, HEIC, WebP |
| Word to PDF | Upload and download | No | | | Doclight saves as PDF |
| PowerPoint to PDF | Upload and download | No | | | Slidelight saves as PDF |
| Excel to PDF | Upload and download | No | | | Belongs to Sheetlight, which does not do it yet |
| HTML to PDF | A web address or files | No | | | Every browser prints to PDF, and it would mean going out to the internet |
| **Convert from PDF** | | | | | |
| PDF to JPG | Each page, or the pictures inside | First | S | 1 | Also PNG |
| PDF to Word | With and without OCR | No | | | Out by decision. It is the hardest and it usually comes out badly |
| PDF to PowerPoint | With and without OCR | No | | | The same |
| PDF to Excel | With and without OCR | No | | | The same |
| PDF to PDF/A | Eight levels, only for those who pay | Later | L | 4 | Fonts and color profiles that are missing have to be put in. What matters first is not to break a PDF/A that comes in |
| **Edit** | | | | | |
| Rotate PDF | All, or only the upright or the flat ones | First | S | 1 | |
| Add page numbers | Place, margin, range, text | Later | S | 1 | Spanish files often ask for numbered pages. Cheap, so the first one after the first version |
| Add watermark | Text or picture, mosaic, transparency, over or below | Later | S | 1 | |
| Crop PDF | One page or all | Later | S | 2 | Cropping only hides. What is outside stays in the file, and the app has to say so |
| Edit PDF, annotate | Text, shapes, comments, highlights | First | M | 2 | Highlight, strike, comment, and writing on top, which is how a form without fields is filled in |
| Edit PDF, the text | Move, change and delete what is written | No | | | Out by decision |
| PDF Forms, fill in | Text, boxes, options, lists | First | M | 3 | The value has to be seen in any other reader |
| PDF Forms, create | By hand, or found by itself | Later | L | 3 | |
| **Security** | | | | | |
| Unlock PDF | "Just press the unlock button" | First | S | 2 | Only for who knows the password. See "Passwords" below |
| Protect PDF | Password to open, and permissions | First | S | 2 | AES-256. Permissions depend on the good will of the other reader, and the app says so |
| Sign PDF | Draw, type or upload; initials, date, stamp | First | M | 2 | Drawn, and a picture of it. Kept on the PC for the next time |
| Sign PDF, digital | With a certificate, only for those who pay | Later | L | 4 | See "Later" below |
| Sign PDF, sending it | Others sign in order, with a deadline | No | | | It needs a server and accounts |
| Redact PDF | By text, card, phone, mail, and "smart" | Later | L | 5 | See "Later" below |
| Compare PDF | Text side by side, or one over the other | Later | L | 3 | Useful with two versions of a contract. Nobody has asked for it |
| **Intelligence** | | | | | |
| AI Summarizer | | No | | | The document goes to a server |
| Translate PDF | | No | | | The same |
| PDF to Markdown | | No | | | As hard as PDF to Word |

Three rows are counted twice because iLovePDF puts two different things under one name.

Around the tools it has workflows (several tools in a row, kept with a name, only for those who pay), several files
at once, and the right button of the Explorer in its app for Windows. Repeating the same on several files is what the
mockup Receta is about. The right button can come later (S), without taking over who opens a PDF.

## What is around

| | License | Windows installer | What it is |
|---|---|---|---|
| iLovePDF Desktop | Closed | Microsoft Store | Works on the PC. Reading is free, the tools cost 60 € a year |
| Stirling PDF 3.6.3 | Open core | 243 MB | About as many tools as iLovePDF, in a grid |
| PDFsam Basic 6.0.11 | AGPL-3.0 | About 95 MB (figure of its Linux and Mac packages) | Joins, splits, turns, extracts |
| PDF Arranger 1.14.0 | GPL-3.0 | 60 MB | A table of pages |
| Paperlight 1.1.0 | AGPL-3.0 | 63 MB | Reader and 36 tools, in Python. The nearest to this idea, two months old |
| SumatraPDF 3.6.1 | GPL-3.0 | 10.6 MB | The light reader everybody knows. It reads and annotates. No tools for pages or size |

Sizes are those of the last release on 25 December 2026, from GitHub or their own site. Doclight has an installer of 2.7 MB, and the engine
that draws PDFs adds about 4, so an app under 10 MB is within reach. The light one has no tools, and the ones with
tools weigh 60 MB or more.

## Passwords

- A PDF can have two. One opens the file. The other gives permission to print, copy or change it, and the file
  opens without it.
- **The second one is easy to jump over by accident.** Several libraries write the file back without its restrictions as soon
  as it opens. Joining a restricted file to another one, or taking pages out of it, would do the same.
- So the app asks for the password of permissions before any change that the file forbids, joining and taking pages
  out included. Whoever does not know it can read, and nothing more.
- No password is ever guessed.

## Later

- **OCR.** Windows has a reader of its own (`Windows.Media.Ocr`) that adds no weight, but it only knows the
  languages installed on that PC, and Microsoft documents it for apps with package identity. The newer one of the
  Windows App SDK is said to need a PC with a neural processor. The other way is Tesseract (Apache-2.0), with a file for each language.
  None was tested. What is found goes under the picture as text that is not seen, so the page does not change.
- **Signing with a certificate.** In Spain it means the certificates of the FNMT and the DNIe, which live in the store of
  Windows. The file is appended to and never rewritten. It has to be accepted by Acrobat and by the validator of the
  government, which are the ones that count.
- **Real redaction.** What is under the black box has to leave the file: text, pixels of the picture, hidden
  OCR text, comments, bookmarks, metadata and earlier versions of the file. A failure here is a leak, so it comes
  last and with its own tests. Until then the app must not have anything that looks like a black box to hide with.
