# PDF: which engine reads and which one writes

Research and spike of December 2026. The spike is `crates/pdf`, the judge is
`tools/pdf-qa`. "Verified" means run here on the test files; the rest names its
source.

## Decision

1. **Draw, select and search with PDFium**, the build without V8, through a small
   binding of our own (about 30 functions).
2. **Change files with `lopdf` and our own operations. No qpdf.** The bet was PDFium
   plus qpdf. The evidence is for the first half and against the second.
3. **Small changes are appended, big ones write the file again.** Turning, filling in,
   highlighting and signing by hand leave the original bytes as they were.
   Joining, splitting, deleting, ordering, reducing and passwords cannot.
4. **Read in a separate process from the first version**, with a memory limit and
   low integrity. AppContainer is the next step, not the first one.
5. **pdf.js stays as plan B for drawing**, and as the example to follow for the
   text layer and the form fields.

### Why not qpdf

qpdf is an excellent repairer and it is our main judge. As a part of the app it loses:

- Its page operations do not solve the hard part. Verified: joining keeps the
  bookmarks of the first file only, and those of removed pages lead nowhere.
  The code that moves bookmarks, links, tags and layers had to be ours either way.
- It does not append incremental updates. Every save writes the whole file, and
  that ends any signature.
- It is a C++ DLL of 7.4 MB (2.1 MB packed) that opens files from strangers. Its last two
  releases, both of December 2026, close about a dozen security reports, some of
  them memory faults. `lopdf` is Rust: damage there is an error, not a hole.
- What we give up is repair. With 94 files `lopdf` opened all but two, and qpdf
  refused those same two. But it lost content **in silence** in four damaged ones. The
  spike now notices, searches the whole file for the objects, and if that is not enough asks PDFium
  to repair a copy, and says so.

## Evidence

81 public files and 18 made here: tagged and not, PDF/A-1 to 3, PDF/UA, plain and XFA
forms, scans in color and black and white, 1,000 and 5,364 pages, Chinese, Arabic
and Hebrew, layers, attachments, signatures, passwords from RC4 to AES-256, damaged ones,
bombs. The judge works out from the original what each result must have, and reads it
with qpdf, pypdf, `pdftotext`, pyHanko, veraPDF and PDFium for the pictures.

| Operation | Fine | Of them, with a loss it announced | Refused with a reason | Wrong |
|---|---|---|---|---|
| Open and save untouched, same bytes | 92 | 0 | 0 | 0 |
| Turn a page | 85 | 16 | 7 | 0 |
| Fill in a form | 18 | 8 | 1 | 0 |
| Highlight with a comment | 54 | 15 | 4 | 0 |
| Draw a signature | 85 | 23 | 7 | 0 |
| Join, before another file | 90 | 51 | 2 | 0 |
| Join, after another file | 90 | 64 | 2 | 0 |
| Split | 90 | 36 | 2 | 0 |
| Delete a page | 41 | 24 | 1 | 0 |
| Turn the order around | 29 | 9 | 1 | 0 |
| Reduce, light | 90 | 50 | 2 | 0 |
| Reduce, medium | 90 | 50 | 2 | 0 |
| Reduce, strong | 90 | 50 | 2 | 0 |
| Put a password | 90 | 26 | 2 | 0 |
| Take it off | 90 | 12 | 0 | 0 |
| **Total** | **1124** | 434 | 35 | **0** |

- **The judge can fail.** 19 good results were broken on purpose, one thing each: a bookmark, a link, an attachment, two
  pages swapped, one bit of the original, a loss left out of the list. It saw the 19. The first time it missed
  one, a gray square after reducing, and that check was missing.
- **What it found in our own code**, all fixed: content lost in damaged files, a signature
  removed without saying so, attachments with their own encryption left scrambled, names out of
  order that qpdf rejects, lists so long that pypdf refuses them, and files that still said PDF/A
  after a highlight broke it.
- **Damaged at random.** 9,000 damaged copies of the small files, one operation each. Some were refused and none made
  the program fall. It took a hostile file made by hand to find a reducing that lasted 14 seconds; it now has a budget.
- **Refused on purpose**, with a reason: certified files whose author forbids the change, one that
  protects only its attachments, a text longer than its field, and three files too damaged for `lopdf` and PDFium, one of which qpdf repairs.
- One file with the new Brotli filter opens only in the spike and in pdf.js, so no
  judge proves it. PDFium does not draw it yet.
- Not tested: Adobe Acrobat, which is not on this PC, and printing.

## Engines compared

### To draw, select and search

| | PDFium | pdf.js 6.5 | hayro 0.10 | WebView2 viewer | Windows.Data.Pdf |
|---|---|---|---|---|---|
| License | BSD, Apache | Apache | MIT, Apache | part of Windows | part of Windows |
| Adds to the installer, packed | 3.1 MB | 1.7 MB | not measured | 0 | 0 |
| Text with positions, search | yes | yes | glyphs only, we would build it | its own box, no API for us | **no** |
| Fill in, annotate | yes, but see writing | yes, with its interface | no | annotating is turned off, filling in not checked | no |
| Written in | C++ | JavaScript, some WebAssembly | Rust, no `unsafe` | closed | closed |
| Verdict | **chosen** | plan B | watch it | out | out |

- **They draw the same.** 161 pages of 91 files, first, middle and last. The three agree on 149. In eight
  of the others only the weight of small letters changes: pdf.js draws them heavier, and PDFium some bold
  ones. In four an engine could not open the file. PDFium fails with an encrypted one, with Brotli
  and with a damaged one; pdf.js with that same one and another.
- **pdf.js was close.** It is smaller, brings its form and annotation layers made, and
  runs in the sandbox of Chromium. It lost on time to the first page, on memory (five to
  twelve times more in text files) and because it would live in the same page as the interface, which can
  call the app. In 2024 a font could run JavaScript there (CVE-2024-4367).
- **hayro surprised.** It draws as well as the other two, is Rust from top to bottom and was almost four
  times faster than PDFium on the building plan. It has no text or forms layer, and its
  authors list missing transparency features. Worth measuring again in a year.
- **WebView2** opens a PDF and lets the app hide buttons, little more. Microsoft documents that annotating
  is off and that its search API only gives the first match and the count. We could not know
  what was selected or save our way.
- **Windows.Data.Pdf** has a page count, page sizes and "draw this page". Verified by
  listing its members: no text.
- **`pdfium-render`**, the Rust crate, is MIT or Apache as you choose. It is good, and about
  225,000 lines, most of them bindings for versions we would not use. Ours is about 300.

### To change the file

| | Appends | Joins with bookmarks, links, forms, tags | Notes |
|---|---|---|---|
| `lopdf` and our code | yes | yes, ours | 4.3 s to open and save 94 files |
| qpdf 12.4 | no | bookmarks of the first file only | best repair |
| PDFium | yes, but an untouched save grows | no: loses all of them, attachments and layers too | writes 41 to 104 KB for one highlight in our real files |
| pdf.js | yes, about 1 KB | most, not layers, metadata or all the named places; fields with the same name become one | runs in the page |

MuPDF and Ghostscript are AGPL and were not used, not even as judges.

## What is kept and what is lost

"Said" means the operation returns it in a list that the app must show.

| | Turn, fill in, highlight, sign | Join | Split, delete, order | Reduce | Protect, take off |
|---|---|---|---|---|---|
| How | appended | written again | written again | written again | written again |
| Text | same | same | same | same | same |
| Bookmarks | same | of all files | those of removed pages go, said | same | same |
| Links | same | kept, clashing names get a number | those to removed pages go, said | same | same |
| Forms | same; XFA goes on filling in, said | kept, clashing names get a number, said; XFA goes, said | kept; fields with no box left go | same | same |
| Attachments | same | of all | kept | same | same |
| Tags | same | joined; said if a file has none | kept, those of removed pages go | same | same |
| Layers | same | of all | kept | same | same |
| Page labels | same | kept | kept | same | same |
| PDF/A, PDF/UA | kept if the change allows it, otherwise the claim goes, said | claim goes, said | kept | kept | password: claim goes, said |
| Signatures | see below | removed, said | removed, said | not valid, said | not valid, said |

- **Conformance**, by veraPDF: 142 results of 15 files, before and after. None claims a standard it lost.
  Turning, splitting, deleting and reducing kept it in every file that had it.
  A highlight cannot be PDF/A-1, because it is transparent. In PDF/UA each new note would need its
  own tag, which the spike does not write.
- **Filling in** draws the value itself, for western letters. With others the value is saved and each
  viewer draws it. Fields that the form calculates with a script keep their old value. Both are said.

### Signatures

An appended change does not touch the signed bytes. Verified with pyHanko on two public files and three signed here:

| Change on a signed file | Signed bytes | Signature | Is the later change allowed? |
|---|---|---|---|
| Open and save untouched | intact | valid | nothing changed |
| Fill in a field | intact | valid | yes, counted as filling in |
| Turn, highlight, sign by hand | intact | valid for the version it signed | **no**, reported as another change |
| Join, split, reduce, password | gone | gone | |

One of the public files had already been changed after signing, and pyHanko says so before we touch it.

So the app should say "the signature covers the version before your change", not "the signature is still valid".
Certified files carry a rule. The spike reads it and refuses what the author forbids. pyHanko
counts every added comment as unsafe, whatever the author allowed, and says so among its known issues. Acrobat may
be kinder with notes, and was not here to compare.

## Reducing

Only pictures change. Text, links, tags and forms are the same objects, packed tighter. If the
result is not smaller, the original is what is saved.

| Level | Photos and color scans | Black and white |
|---|---|---|
| Light | 200 dpi, quality 85 | 400 dpi |
| Medium | 150 dpi, quality 75 | 300 dpi |
| Strong | 100 dpi, quality 60 | 300 dpi |

Size after, against the original:

| File | Before | Only packed | Light | Medium | Strong | Half was asked |
|---|---|---|---|---|---|---|
| Color scan, 1 page at 300 dpi | 1.8 MB | 100 % | 23 % | 8 % | 3 % | 23 % |
| Color scan, book of 125 MB | 125 MB | 100 % | 75 % | 43 % | 19 % | 43 % |
| Black and white scan, report | 5.8 MB | 99 % | 58 % | 58 % | 58 % | 39 % |
| Black and white scan at 600 dpi | 67 KB | 100 % | 43 % | 33 % | 33 % | 43 % |
| Official journal, text and scans | 29 MB | 85 % | 51 % | 50 % | 50 % | 50 % |
| Book of text with pictures | 2.5 MB | 92 % | 66 % | 61 % | 52 % | 48 % |
| PDF 1.7 standard, text | 21 MB | 42 % | 41 % | 41 % | 40 % | 42 % |
| Bill of 1,039 pages, text | 2.3 MB | 88 % | 88 % | 88 % | 88 % | 88 %, not reached |
| Tax form | 138 KB | 88 % | 88 % | 88 % | 88 % | 88 %, not reached |

- **The rest is the same.** In every file it could reduce, 90 in all, text, bookmarks, links, attachments, tags,
  labels and layers read the same before and after, and no square of 8 pixels changes visibly beyond 0.2 % of the page.
  The longest took 19 seconds, the book of 125 MB.
- **By size.** It looks for the least damage that fits, in nine steps. If not even the last one
  fits it says so and gives the smallest. A file of text and fonts hardly shrinks, and the app
  should say that before trying.
- **Black and white** uses JBIG2 without loss, never the mode that reuses similar letters, which
  has changed digits in scans in the past. Each picture is read back and compared before
  it is accepted. At 200 dpi small digits became doubtful to the eye, so no level goes under 300;
  only the last steps of a target size do.
- **Left alone, and said:** pictures of few colors, which JPEG would smear, and CMYK ones, whose color would move.
- **Thrown away, and said:** thumbnails and private data of the program that made the file.

## Reading in a separate process

The file enters and the pixels leave by shared memory. Verified:

| What | Result |
|---|---|
| Start, open the 1,039-page bill, draw page 1 | 33 to 46 ms, against 7 to 10 ms inside the app |
| One page at 2x: inside, apart, apart by pipe | 9.0, 10.7, 30.3 ms |
| 24 pages at 2x with 1, 2 and 4 processes | 242, 131, 85 ms |
| A fault on purpose in the child | the child ends with 0xC0000005, the app goes on and opens another |
| Content that inflates without end, limit of 512 MB | the child falls in 0.3 s, the app stays at 5 MB |
| Forms inside forms without end | the child falls in 1 s |
| A picture that says it is enormous | drawn blank, child at 10 MB |
| A page slower than the patience given | the child is ended, the app goes on |
| A file with JavaScript and "launch" actions | drawn, nothing runs |

- **PDFium is not thread safe**, its header says so, and it asks for one call at a time. Several
  pages at once means several processes. Two are enough: the visible page and the next ones.
- **What the child can still do**, probed from inside. With low integrity it cannot write files,
  and the job forbids starting programs. It **can still read files and use the network**.
- **AppContainer** would close both. It needs a profile per user, starting the child
  with its security capabilities, and permission for that container on the install folder. Not tested, because it
  leaves a profile in the system. The restriction that forbids the graphic part of the kernel was tested, and
  PDFium does not start with it, because it loads `user32` and `gdi32`.
- **The writer also reads files from strangers.** It is Rust and nothing made it fall, but it can use memory and
  time. In the app it should run in the same kind of child.

## Speed and size

The PC was shared and busy. These are medians of 3 or 5 runs, good for comparing and not as promises.
pdf.js ran in headless Chromium with its worker. Its pages wait for the next frame, so
about 17 ms is its floor.

| File | Engine | Open and first page, ms | Page 1x | Page 2x | Search all | Peak MB |
|---|---|---|---|---|---|---|
| Official bulletin, 11 pages | PDFium | 25 | 26 | 32 | 28 | 23 |
| | pdf.js | 200 | 18 | 17 | 34 | 211 |
| Tax form, 6 pages | PDFium | 12 | 5 | 11 | 12 | 19 |
| | pdf.js | 126 | 18 | 18 | 45 | 162 |
| Bill, 1,039 pages | PDFium | 7 | 3 | 9 | **936** | 29 |
| | pdf.js | 91 | 17 | 18 | 1,153 | 348 |
| PDF 1.7 standard, 21 MB | PDFium | 22 | 3 | 6 | 1,024 | 83 |
| | pdf.js | 88 | 17 | 17 | 1,664 | 401 |
| Scan, 125 MB | PDFium | 72 | 34 | 47 | 372 | 642 |
| | pdf.js | 119 | 46 | 51 | 697 | 1,028 |
| Building plan, 1 page | PDFium | 1,064 | 1,093 | 1,192 | 1 | 154 |
| | pdf.js | 1,560 | 1,258 | 1,242 | 15 | 510 |

An earlier run, with the PC busier, gave the same order with larger gaps: searching the bill took 1,092 and 2,195 ms.
Both found the same number of words in every file but the scan (880 and 875). hayro took 278 ms with the plan. The
memory of pdf.js is that of its page only.

| Part | On disk | Packed as in the installer |
|---|---|---|
| `pdfium.dll` | 7.9 MB | 3.1 MB |
| The whole spike: `lopdf`, picture codecs and our code | 5.2 MB | 1.6 MB |
| qpdf, not used | 7.4 MB | 2.1 MB |
| pdf.js with its fonts and tables, not used | 5.1 MB | 1.7 MB |

## Main risks

1. **We own the hard part of the writer.** About 2,800 lines that no one else uses. The judge is
   what makes it bearable, so it must run on every change.
2. **`lopdf` reads some damaged files badly without saying so.** We guard the cases we found. Others may exist.
3. **PDFium needs updating often**, as part of Chromium. The build we use comes out every Monday.
4. **A password makes some files grow**, since `lopdf` does not pack objects when it encrypts. The Intel manual
   goes from 25 to 56 MB. It is worth fixing in our writer or in `lopdf`.
5. **A plan takes a second per zoom.** It needs a rough picture first, and pieces.
6. **Selecting text in Arabic and in columns** was only checked as extracted text, not with a mouse.

## Open questions

| Question | Recommendation |
|---|---|
| Append or write again when only the order of pages changes? | Write again. Appending works, but the file keeps removed pages, and who deletes a page expects it gone |
| Highlight in a PDF/A file? | Allow it and say that the copy stops being PDF/A |
| Change a signed file? | Always on a copy, with the sentence above |
| Which reducing level first? | Medium. Show the size before saving |
| Tag our notes for PDF/UA? | Yes, but after the first version |
| Digital signature with a certificate? | Another project. A signature by hand proves nothing, and the app must say so |
| Restrictions set by an owner? | Respect them. The spike takes off a password only with the one that gives every right |
| AppContainer? | A test of its own before the first public version, together with the installer |

## Sources

- PDFium: [header with the note on threads](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdfview.h), [maintainers on several processes](https://groups.google.com/g/pdfium/c/HeZSsM_KEUk), [builds](https://github.com/bblanchon/pdfium-binaries)
- [`pdfium-render`](https://github.com/ajrcarey/pdfium-render), [`lopdf`](https://github.com/J-F-Liu/lopdf), [`hayro`](https://github.com/LaurenzV/hayro)
- [qpdf release notes](https://qpdf.readthedocs.io/en/stable/release-notes.html)
- [pdf.js](https://github.com/mozilla/pdf.js), [CVE-2024-4367](https://github.com/advisories/GHSA-wgrm-67xf-hhpq)
- WebView2: [differences with Edge](https://learn.microsoft.com/microsoft-edge/webview2/concepts/browser-features), [features and known limits](https://learn.microsoft.com/microsoft-edge/webview2/concepts/overview-features-apis), [toolbar](https://learn.microsoft.com/dotnet/api/microsoft.web.webview2.core.corewebview2settings.hiddenpdftoolbaritems)
- [Windows.Data.Pdf](https://learn.microsoft.com/uwp/api/windows.data.pdf), [AppContainer](https://learn.microsoft.com/windows/win32/secauthz/appcontainer-isolation), [its profile](https://learn.microsoft.com/windows/win32/api/userenv/nf-userenv-createappcontainerprofile)
- [pyHanko](https://docs.pyhanko.eu), [its known issues](https://docs.pyhanko.eu/en/latest/known-issues.html), [veraPDF](https://verapdf.org), [Xpdf](https://www.xpdfreader.com)
- The test files, with address, hash and license, are in `tools/pdf-qa/files.json`
