# PDF: which engine reads and which one writes

Research and spike of December 2026, corrected after the review in [REVIEW.md](REVIEW.md), which also says what was
done with each finding. The spike is `crates/pdf`, the judge is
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
4. **Read and write in separate processes from the first version**, with a memory limit and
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
  them memory faults.
- `lopdf` is Rust, so a damaged file does not become a hole in memory. It can still end the program or take all its
  memory, and with our code it did both: a tree of fields 2,000 deep, and 2 MB that asked for 5.4 GB. Both are
  limited now, and writing runs apart for the ones nobody has thought of.
- What we give up is repair. With 94 files `lopdf` opened all but two, and qpdf
  refused those same two. But it lost content **in silence** in four damaged ones. The
  spike now notices, searches the whole file for the objects, and if that is not enough asks PDFium
  to repair a copy, and says so. With writing in its own process, qpdf could still be added as the repairer of last resort.

What decides is the first two points. The safety of the language only helps.

## Evidence

81 public files and 25 made here: tagged and not, PDF/A-1 to 3, PDF/UA, plain and XFA
forms, scans in color and black and white, 1,000 and 5,364 pages, Chinese, Arabic
and Hebrew, layers, attachments, signatures, passwords from RC4 to AES-256, damaged ones,
bombs. The judge works out from the original what each result must have, and reads it
with qpdf, pypdf, `pdftotext`, pyHanko, veraPDF and PDFium for the pictures.

| Operation | Fine | Of them, with a loss it announced | Refused with a reason | Wrong |
|---|---|---|---|---|
| Open and save untouched, same bytes | 94 | 0 | 0 | 0 |
| Turn a page | 86 | 16 | 8 | 0 |
| Fill in a form | 22 | 9 | 3 | 0 |
| Highlight with a comment | 55 | 15 | 6 | 0 |
| Draw a signature | 86 | 23 | 8 | 0 |
| Join, before another file | 89 | 49 | 5 | 0 |
| Join, after another file | 89 | 63 | 5 | 0 |
| Split | 89 | 33 | 5 | 0 |
| Delete a page | 39 | 23 | 3 | 0 |
| Turn the order around | 31 | 6 | 3 | 0 |
| Reduce, light | 90 | 42 | 4 | 0 |
| Reduce, medium | 90 | 43 | 4 | 0 |
| Reduce, strong | 90 | 43 | 4 | 0 |
| Put a password | 90 | 20 | 4 | 0 |
| Take it off | 90 | 11 | 0 | 0 |
| **Total** | **1130** | 396 | 62 | **0** |

The table is of the 97 files under 20 MB, 1,195 checks with the ones that nobody opens. The four larger ones give 48 more, 0 wrong. They
refuse more often, because the owners of two of them do not allow changes.

### What these figures prove, and what they do not

- **"0 wrong" is not proof that the writer is safe.** It says that the judge found nothing among the things it knows how
  to look at, in files that were also used to write the code. The first round had 0 wrong as well, and a reviewer with 70 other
  files found an attachment lost, pictures destroyed and places to sign that vanished. Expect more of these.
- **The 70 files of the reviewer** are the nearest thing to a fair test, and only the first time. Today they give 872 checks and 0 wrong, after correcting
  the engine and also the judge, which had false alarms with them.
  They count as known from now on, so the next review needs other files.
- **The judge can fail.** 45 good results are broken on purpose, one thing each, and it must see every one. It sees the 45, and says
  nothing of the same results untouched. Before the review it had 19 cases, and missed 12 of the 18 that the reviewer
  tried: colors, the language, the properties, the attributes of a field, a value drawn that is not the one saved. What
  nobody has thought of breaking is still not proved.
- **Files damaged at random** prove less than it seemed. In the first round 9,000 copies with changed bytes made nothing fall, and
  a file of 124 KB made by hand did. Now one of each three is built with a tree that no program would write: thousands of
  levels, loops, or nodes with several parents. The first 1,500 found one more fault, a form whose fields share their kids and whose reading
  never ended. The last run, 9,000 copies, had no fall in
  any operation. That says that these shapes are covered, not that none is left.
- **PDFium itself does not end** with some of those forms, 9 of the 9,000. The process apart is stopped and the app goes on, so in the app it
  is a file that cannot be shown.
- **What the judge found in our own code** in the first round, all fixed: content lost in damaged files, a signature
  removed without saying so, attachments with their own encryption left scrambled, names out of
  order that qpdf rejects, lists so long that pypdf refuses them, and files that still said PDF/A
  after a highlight broke it.
- **Refused on purpose**, with a reason: certified files whose author forbids the change, fields that a signature closed, content with
  an encryption filter of its own, a text longer than its field, trees more than 256 levels deep, files that ask for more
  memory than the limit, and three too damaged for `lopdf` and PDFium, one of which qpdf repairs.
- **PDFium does not open a file that encrypts its content and not its strings** (`StmF` other than `StrF`), as
  `bug1782186.pdf` of pdf.js. The others do. It is rare, and the app must say clearly that it cannot open that
  kind of protection, and not that the password is wrong.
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

- **They draw the same.** 175 pages of 97 files, first, middle and last, compared in color. The three agree on 159. In twelve
  of the others only the weight of small letters changes: pdf.js draws them heavier, and PDFium some bold
  ones. In four an engine could not open the file. PDFium fails with an encrypted one, with Brotli
  and with a damaged one; pdf.js with that same one and another.
- **pdf.js was close.** It is smaller, brings its form and annotation layers made, and
  runs in the sandbox of Chromium. It lost on time to the first page, on memory (five to
  twelve times more in text files) and because it would live in the same page as the interface, which can
  call the app. In 2024 a font could run JavaScript there (CVE-2024-4367).
- **pdf.js in an isolated frame** (`<iframe sandbox="allow-scripts">`, with no access to the app) would take away that last
  reason. It was not tried. It does not change the decision, because time and memory are the same inside a frame. If plan B is
  ever needed, that is the way to do it.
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
| pdfcpu 0.16.4, Apache-2.0, 17.8 MB | not looked at | no: differs from what was expected in 14 of 14 files on joining and in 10 of 11 on deleting | loses layers, attachments, page labels and tags |
| pdf.js | yes, about 1 KB | most, not layers, metadata or all the named places; fields with the same name become one | runs in the page |

MuPDF and Ghostscript are AGPL and were not used, not even as judges.

## What is kept and what is lost

"Said" means the operation returns it in a list that the app must show.

| | Turn, fill in, highlight, sign | Join | Split, delete, order | Reduce | Protect, take off |
|---|---|---|---|---|---|
| How | appended | written again | written again | written again | written again |
| Text | same | same | same | same | same |
| Bookmarks | same | of all files | those of removed pages go, said | same | same |
| Links | same, also those that give the page by its number | kept, clashing names get a number | those to removed pages go, said | same | same |
| Forms | same; XFA goes on filling in, said | kept, clashing names get a number, said; XFA goes, said | kept; fields with no box left go | same | same |
| Places to sign, still empty | same | kept | kept | same | same |
| Attachments | same | of all, counted before and after | kept | same | same |
| Language | same | of the first; that of the others goes to their tags, said if they have none | same | same | same |
| Portfolio view | same | goes, said | same | same | same |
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
  viewer draws it. Said.
- **Lists** return the code and the text of each option. The code is saved and the text is drawn. A box with several lines is
  drawn whole, with the chosen one marked.
- **Scripts of a field.** Nothing runs them. Fields that a script calculates keep their old value, and those with a script
  that gives form to the value or checks it keep what was typed. Both are said.
- **Left for the app:** doing without JavaScript the usual `AFNumber`, `AFDate` and `AFSpecial`, which is what most forms use. Until
  then `1234.5` stays as typed where Acrobat would show two decimals and the currency, and a value out of range is accepted.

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
Certified files carry a rule, and a signature can close some fields or all. The spike reads both and refuses what they forbid. pyHanko
counts every added comment as unsafe, whatever the author allowed, and says so among its known issues. Acrobat may
be kinder with notes, and was not here to compare.

## Reducing

Only pictures change. Text, links, tags and forms are the same objects, packed tighter. If the
result is not smaller, the original is what is saved.

| Level | Photos and color scans | Black and white |
|---|---|---|
| Light | 200 dpi, quality 85 | 400 dpi |
| Medium | 150 dpi, quality 75. A picture that fills its page, 200 dpi | 300 dpi |
| Strong | 100 dpi, quality 60 | 300 dpi |

Size after, against the original:

| File | Before | Only packed | Light | Medium | Strong | Half was asked |
|---|---|---|---|---|---|---|
| Color scan made here, 1 page at 300 dpi | 2.2 MB | 100 % | 23 % | 16 % | 4 % | 23 % |
| Color scan, book of 125 MB | 125 MB | 100 % | 75 % | 61 % | 19 % | 37 % |
| Black and white scan, report | 5.8 MB | 99 % | 58 % | 58 % | 58 % | 38 % |
| Black and white scan at 600 dpi | 67 KB | 100 % | 43 % | 34 % | 34 % | 43 % |
| Official journal, text and scans | 29 MB | 85 % | 51 % | 50 % | 50 % | 50 % |
| Book of text with pictures | 2.5 MB | 92 % | 66 % | 64 % | 52 % | 48 % |
| Bill of 1,039 pages, text | 2.3 MB | 88 % | 88 % | 88 % | 88 % | 88 %, not reached |
| Tax form | 138 KB | 88 % | 88 % | 88 % | 88 % | 88 %, not reached |

Color scans shrink less at medium than in the first round (the book went to 43 %), which is the price of keeping their small print.
The first row was measured before with a page that had come out red, and proved nothing. The PDF 1.7 standard is no longer here, because its owner
does not allow changes and the spike now respects it.

- **The rest is the same.** In the 92 files it could reduce, text, bookmarks, links, attachments, tags,
  labels and layers read the same before and after. In the pages the judge draws, no more than 0.2 % of the squares of 8 pixels change visibly in any color.
  The longest took 26 seconds, the book of 125 MB, with the PC busy.
- **By size.** It looks for the least damage that fits, in nine steps. If not even the last one
  fits it says so and gives the smallest. A file of text and fonts hardly shrinks, and the app
  should say that before trying.
- **A scan of a page keeps 200 dpi at medium.** At 150, in letters of 5 points, 6 and 8 are hard to tell apart. Strong goes to 100,
  so the app should say there that small print suffers.
- **Black and white** uses JBIG2 without loss, never the mode that reuses similar letters, which
  has changed digits in scans in the past. Each picture is read back and compared before
  it is accepted. At 200 dpi small digits became doubtful to the eye, so no level goes under 300;
  only the last steps of a target size do. Each direction has its own ratio, for faxes of 600 by 300. Grays made of dots
  keep all their points, because fewer of them turn into stains.
- **The JBIG2 encoder is ours**, 200 lines written from the standard (T.88) and checked against its own example. The crate used
  before says that part of it was a port of GPL code. The size hardly changes, see below.
- **Left alone, and said:** pictures of few colors, which JPEG would smear, CMYK ones, whose color would move, JPEG whose colors
  mean something else than usual, and any picture whose data is not exactly as long as its size asks for.
- **Thrown away, and said:** thumbnails and private data of the program that made the file.

Size at medium with each encoder, with the same levels for both, those of before the change for scans:

| File | `jbig2enc-rust`, before | Ours | |
|---|---|---|---|
| Report of 1930, 5.8 MB | 3,579,172 | 3,581,036 | +0.05 % |
| Book of text with pictures, 2.5 MB | 1,595,928 | 1,595,949 | +0.00 % |
| Official journal, 29 MB | 15,368,592 | 15,367,948 | -0.00 % |
| Scan at 600 dpi, one page | 23,054 | 23,119 | +0.28 % |
| Small sample in CCITT | 10,067 | 10,148 | +0.80 % |

## Separate processes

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
- **Each child gets the handles of its own document and no more.** This was wrong in the first round, where a hostile
  document could read and change another open one. Now the list of handles is explicit, the file is given
  to read only, and its mapping has an empty access list, because without it the child could widen its own handle. The attack is a test
  that runs with the others.
- **What the child can still do**, probed from inside. With low integrity it cannot write files,
  and the job forbids starting programs. It **can still read files and use the network**. It may also be able to read the clipboard,
  which was not tried.
- **AppContainer** would close both. It needs a profile per user, starting the child
  with its security capabilities, and permission for that container on the install folder. Not tested, because it
  leaves a profile in the system. The restriction that forbids the graphic part of the kernel was tested, and
  PDFium does not start with it, because it loads `user32` and `gdi32`.
- **The writer runs apart too**, with the same locks and a limit of 1.5 GB plus six times the size of the files. The app gives it the files by shared
  memory and gets the result through a pipe. Time of the whole command, inside and apart, median of 7:
  tax form 94 and 91 ms, bill of 1,039 pages 65 and 84 ms, a file of 21 MB 2.5 and 2.9 s, one of 125 MB 1.0 and 1.8 s.
- **Limits inside the writer**, so that it says why instead of being stopped: 256 levels for any tree, 64 MB for each pack of objects and
  256 MB for all of them, and 768 MB for the pictures being worked on at once.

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

Two more runs with the PC busier, the last one with the code of today, gave the same order. In the last one searching the bill took 1,333 and 1,860 ms.
Both found the same number of words in every file but the scan (880 and 875). hayro took 278 ms with the plan. The
memory of pdf.js is that of its page only.

| Part | On disk | Packed as in the installer |
|---|---|---|
| `pdfium.dll` | 7.9 MB | 3.1 MB |
| The whole spike: `lopdf`, picture codecs and our code | 4.4 MB | 1.4 MB |
| qpdf, not used | 7.4 MB | 2.1 MB |
| pdf.js with its fonts and tables, not used | 5.1 MB | 1.7 MB |

## Main risks

1. **We own the hard part of the writer.** About 4,000 lines that no one else uses. The judge makes it
   bearable, so it must run on every change, but it only sees what it was taught. New files from outside, and a review by someone else
   before the first version, are worth more than running it again.
2. **`lopdf` reads some damaged files badly without saying so.** We guard the cases we found. Others may exist.
3. **PDFium needs updating often**, as part of Chromium. The build we use comes out every Monday.
4. **A hostile form can hang PDFium.** The process apart is stopped after its patience and the app goes on, but the person waits those
   seconds. The app should say that the file cannot be shown. (A password no longer makes files grow. The Intel manual stays at 25 MB, where it went to 56.)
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
