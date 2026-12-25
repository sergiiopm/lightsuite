# Review of the engine research and the spike

Independent review, December 2026. First part: `PDF.md`, `crates/pdf` and `tools/pdf-qa`. The mockups come later.
Nothing was fixed. `$S` is `pdf-spike.exe`. "Made" means a small file built for the test, and the row says how.

## Verdict

**Yes, the engine can be decided with this evidence**: PDFium to read, `lopdf` and our own code to write. The claims that
decide it held when repeated with other files, and no fault below asks for another engine.
**The "0 wrong" cannot be used as proof that the writer is safe.** 70 files it had not seen gave two real faults that its own
judge catches, and others the judge cannot see: an attachment lost, pictures destroyed, fields to sign that vanish, all without a word.
The separate process also has a hole that undoes part of its purpose. Fix 1 to 7 and teach the judge 8 before building on this code.

## Findings

| # | Severity | What happens | How to repeat | Proposal |
|---|---|---|---|---|
| 1 | High | **Reducing destroys pictures whose `DecodeParms` is a reference.** The predictor is ignored and filter bytes are taken as pixels. With a soft mask they come out as black boxes. The list only says "detail of 24 of 24 pictures" | `25sigs.pdf` of `esig/dss`: `$S reduce 25sigs.pdf out.pdf medium`. All three levels. Same with a made RGB picture, predictor 15 | Resolve references before decoding, and leave alone any picture whose decoded length is not exactly the expected one |
| 2 | High | **Joining loses an attachment in silence** when both files have one with the same name, written as ASCII in one and UTF-16 in the other. Names are compared as bytes and later decoded into one map (`merge_names`, `label_tree`). The list is empty | Made: two one-page files, each with an attachment `factura.xml`, name tree key `(factura.xml)` and `<FEFF0066...>`. `$S join out.pdf a.pdf b.pdf` leaves one, that of the second | Compare decoded names. Count attachments before and after inside the operation |
| 3 | High | **A hostile document can read and change another open one.** The mappings are created inheritable and stay so, and every new child inherits all of them. `PDF.md` says nobody else can open them | A parent opens document A with `Child::open`, then B with a child that tries `MapViewOfFile` on every handle number. It read `%PDF-1.7` of A and wrote on it. That child did not lower its integrity, which does not take away handles already held | Pass an explicit handle list (`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`), and give the file as a read-only handle |
| 4 | High | **Fields waiting to be signed vanish in silence** when joining, splitting, deleting or ordering. Only signatures with a value are announced. A contract loses the place to sign because a page was taken out | `empty_signature_field.pdf` of `ctt-gob-es/clienteafirma`: `$S order in.pdf out.pdf 1`. `pdf-with-field-mdp.pdf` of `esig/dss` loses 34 | Keep them when empty. Nothing is false about them |
| 5 | High | **Lists show the internal code and not the text.** `fill` draws the export value, and `info` gives only that. A person who chooses "Bureau d'imposition Clervaux" sees `CL` on the page. List boxes are redrawn as one line, without the other options | `pades-signed-filled-form.pdf` of `esig/dss`: `$S fill in.pdf out.pdf "T.Bureaux_d_imposition=CL"` | Return code and text, save the code, draw the text. Draw list boxes whole |
| 6 | High | **The program falls with a 124 KB file.** `keep` in `prune_form` has no depth limit, unlike the rest: stack overflow, exit `c00000fd`, which `catch_unwind` cannot stop. `PDF.md` says nothing made it fall | Made: `AcroForm` whose field has a kid, which has a kid, 2,000 deep (1,000 passes). `$S order in.pdf out.pdf 1`, also `join` | `limits::DEPTH` there. Make the fuzzer build trees and not only change bytes |
| 7 | High | **Memory without limit in the writer.** `limits::STREAM` is per stream and nothing adds them up. A 2 MB file takes 5.4 GB in one second just to be opened. An 18 MB one takes 4.5 GB to reduce, with six pictures decoded at once | Made: 20 `ObjStm` that inflate to 100 MB each, `$S info`. 8 pictures of 14,000 x 14,000, `$S reduce ... medium` | A budget for the whole file. Writing in a child with a memory limit from the first version, not "should" |
| 8 | High | **The judge does not see much of what can be lost**, see the next table. It compares pictures in gray, on three pages at most, and never metadata, language or the attributes of a field | `spoil` functions passed to `judge()`, as `selftest.py` does | Add each as a case of the self test. Compare in color, and all pages when they are few |
| 9 | Medium | **Joining leaves two fields with the same name in silence**, for the reason of finding 2. Viewers treat them as one, so typing in one can change the other | Made: field `Nombre` in ASCII in one file and in UTF-16 in the other. `$S join`, then `$S info` lists `Nombre` twice | Compare decoded names |
| 10 | Medium | **Links and bookmarks that give the page as a number lead to another page.** They are read, and not moved. Not announced. Standard only for remote files, but readers follow them | Made: 4 pages, `/Dest [2 /Fit]`. After `$S delete in.pdf out.pdf 2` it leads to old page 4. After joining behind another file it leads to a wrong page | Turn them into references on opening |
| 11 | Medium | **Filling in skips the scripts that format and validate, and says nothing.** Only calculated ones are announced. `1234.5` stays as typed where Acrobat would show two decimals and the currency, and a value out of range is accepted | Made: text field with `AA` `F` and `V`. Real forms that have them: Social Security (`seg-social.es/descarga/es/48533`, 17 fields), form 145 (2) | Do the usual `AFNumber`, `AFDate` and `AFSpecial` without JavaScript, and announce the rest |
| 12 | Medium | **Filling in a field that a signature locked** spoils the signature, with the same soft sentence as any other change. Only `DocMDP` is read, not `FieldMDP` | Made: form signed with pyHanko and `FieldMDP` All, then `$S fill`. pyHanko goes from allowed to not allowed | Read the lock and refuse, as with certified files |
| 13 | Medium | **Medium is not safe for small print in color scans.** At 150 dpi, in letters of 5 points, 6 and 8 are hard to tell apart. `PDF.md` keeps black and white at 300 for this very reason. Stamps and text of 7 points or more stay readable | Made: page at 300 dpi with text of 5 to 10 points and a red stamp. Look at crops of both | 200 dpi for scans that fill the page, or show the crop before saving |
| 14 | Medium | **Black and white: gray made of dots is lost.** A dithered photo at 600 dpi becomes black blobs at medium. Scans of 600 x 300 fall to 300 x 150, because one ratio serves both directions, and small letters fill in | Made: the same page in 1 bit, dithered, and at 600 x 300. `$S reduce ... medium` | Detect dots and keep the pixels. One ratio for each direction |
| 15 | Medium | **JPEG with `ColorTransform 0` changes color** when reduced, 86 % of the page. The setting is dropped and the new JPEG means something else. A JPEG with a palette is also spoiled, 43 % | Made: RGB JPEG with that `DecodeParms`. Gray JPEG with an `Indexed` space | Honor it, and leave alone a JPEG whose color space is not gray, RGB or ICC |
| 16 | Medium | **Content protected by its own `Crypt` filter is lost.** Part of the page and the attachments come out scrambled in 8 results, and only "password protection" is announced. The guard looks at the default filter only | `crypt_filters.pdf` of pdf.js: `$S order in.pdf out.pdf 1` | Refuse any stream with a `Crypt` filter that is not the default |
| 17 | Medium | **Joining a PDF portfolio first** leaves `Collection` in the result, so a viewer may open it as a list of files and not as pages. If it goes second, the portfolio view goes. Neither is said | Made: one page, one attachment, `/Collection`. `$S join` both ways | Take it off and say so |
| 18 | Medium | **The JBIG2 encoder has a doubtful origin.** The notice of `jbig2enc-rust` 0.6.5 says that part of it was a port of GPL code until November 2026, that its replacement does not claim to be clean, and that the methods may be patented. `PDF.md` says nothing | `NOTICE` in the crate | The owner decides. The spike only needs the plain lossless region, small enough to write ourselves. CCITT G4 is the other way |
| 19 | Low | The language of the second file is lost when joining, so a screen reader reads Spanish as another language. Not said. 18 real files | `aeat-145` (form 145 of the Tax Agency) after any file: `/Lang` is gone | Put it on the tags of that file, or say so |
| 20 | Low | Deleting a page keeps the alternative text of its pictures if the tag has no content of its own. The comment in the code promises that nothing stays hidden | Made: a `Figure` tag with `Alt`, `Pg` on page 2 and no `K`. `$S delete ... 2`, and the text is in the file | Remove tags whose page is gone |
| 21 | Low | A page used twice: the copied popup and reply still point to the notes of the first one | Made: note, popup and reply. `$S order in.pdf out.pdf 1,1` | Move `Parent` and `IRT` to the copies |
| 22 | Low | Time without limit: joining two files with 30,000 fields of the same name does not end in 40 s | Made, 1.9 MB | Remember the last number used for each name |
| 23 | Low | The "color scan, 1 page at 300 dpi" of the size table is a **bright red page** (median 249, 3, 2). The test file came out wrong, so that row proves nothing about a scan | Look at `made-scan-color300.pdf` | Fix `make.py` and measure again |
| 24 | Low | `tools/pdf-qa/1` is a stray file of one byte. `crash-child` writes to a fixed folder in `%TEMP%` and ignores `PDFQA_WORK` | `git ls-files tools/pdf-qa/1` | Remove it. Use the variable |
| 25 | Low | No list of notices. PDFium brings 19 more license files, among them FreeType and the JPEG group, and `jpeg-encoder` asks for the JPEG notice too | `licenses` in the PDFium package, `cargo metadata` | A notices file in the installer |

### What the judge saw and what it missed

18 results broken in ways its author did not try.

| Seen | Missed |
|---|---|
| Text of a note gone | Author, date and replies of notes gone |
| Attachment cut in half | Attachment with another file name |
| Bookmark to the next page | Bookmark to another place and zoom of its page |
| Text that no longer copies | Bookmarks closed and in another color |
| Two fields with one name | Title and metadata gone |
| Page 3 of 11 cropped | Language gone |
| | Alternative text gone |
| | Field turned read only, with one letter and other help |
| | **Another value drawn than the one saved** |
| | **Red and blue swapped after reducing** |
| | Black square on page 3 of 11 |
| | Content of a removed page left in the file |

Two more, on filling in, do not count: my change altered the original bytes, and the judge saw that instead.
It also has false alarms with new files, 20 in all: form feeds inside the text, a value kept as a stream, names such as `Sí` in Latin-1, empty tag trees, and
boxes that no field owns.

## Checked without finding a fault

- **New files.** 70 public PDFs that are not in `files.json`: Spanish forms (Tax Agency 030 and 145, Social Security, DGT), @firma, DSS, PDFBox, pdf.js and
  py-pdf samples. Producers: Word, Excel, LibreOffice, OpenOffice, Acrobat, Distiller, Quartz, Google Docs, pdfTeX, iText, Ghostscript, Corel, cairo, Qt. 877 checks: 31 marked wrong, of which 11 are real
  (findings 1 and 16) and 20 are false alarms.
- **Their own numbers.** The self test sees 19 of 19. 18 of their files, 245 checks, 0 wrong.
- **qpdf** 12.4.4 with two other files: joining keeps the 35 bookmarks of the first and not the one of the second, and splitting leaves
  all 35 for 20 pages. The spike keeps 36. Its release notes give 12 security fixes in the two releases of December 2026.
- **Appending.** Four other files grow 4 to 5 KB with a drawn signature and keep their bytes. A certified file refuses what its author forbids.
- **The child.** Low integrity cannot write or start programs, and can read files and use the network, as `PDF.md` admits. A fault leaves the parent alive. It does not start without the graphic part of the kernel.
- **Hostile files without a fall:** arrays 200,000 deep, page tree in a loop, 50,000 bookmarks deep, 40,000 page labels, a page content that inflates to 2.9 GB.
- **Web claims that hold:** PDFium is not thread safe, WebView2 turns annotating off and its search gives only the first match and the count,
  CVE-2024-4367, pyHanko and comments, builds every Monday. The license of hayro too.
- **Pictures left as they should:** 16 bits, spot colors, inverted range, palette. Soft mask with `Matte`, Lab in JPEG 2000 and EXIF turns came out right.
- **Reducing** a 1930s report in black and white and a page with photos: no difference that matters at 300 dpi.
- **Licenses** of about 90 crates: all permissive, with the doubt of finding 18. **Repo:** no names, mail, local paths or picture metadata found in `docs/pdf`, `crates/pdf` and `tools/pdf-qa`.

## Two remarks on the comparison

- "`lopdf` is Rust: damage there is an error, not a hole" is too strong. Findings 6 and 7 are not holes, but they end the program. The argument
  that weighs is that qpdf neither appends nor solves joining. If writing also runs in the child, qpdf could still be the repairer of last resort.
- pdf.js was put aside partly because it shares the page with the interface. A sandboxed frame without access to the app was not considered. It does not change the
  decision, because time and memory do not depend on it, but it matters if plan B is ever needed.

## Suspicions, not reproduced

- The job sets no limits on the clipboard or the desktop, so the child may read what the user copied. Not tried, so as not to touch the clipboard of this PC.
- Scripts that name a field by its old name should stop working after a clash renames it. The list speaks of the name and not of the scripts.

## Not checked

- Adobe Acrobat, printing, and any viewer other than PDFium for how filled values look. Selecting text with the mouse.
- `pdfcpu`, which the coordinator has. The figures of `TOOLS.md` about other apps and prices.
- Speed: the PC was shared, so none of their times was confirmed or denied. The 225,000 lines of `pdfium-render`. That no text comes from `Windows.Data.Pdf`.
- XFA was seen only in files of the original set. No office scanner file, Chinese form or InDesign file is among the 70. Two encrypted files were refused by the spike and the judge alike, because I had no password.
- The full run on the 94 files, the 9,000 damaged copies and the 142 results of veraPDF were not repeated.

## Answers

Each attack was repeated first, to see it fail, and is now a test in `crates/pdf/tests/review.rs`, `tests/child.rs` or the self test
of the judge.

| # | What was done | Commit |
|---|---|---|
| 1 | Fixed. References in the filters are resolved on opening, and a picture whose decoded length is not exactly the expected one stays as it is | `ae37e5b` |
| 2 | Fixed. Names are compared decoded, and the attachments are counted before and after. If the count is wrong, there is no result | `8756c83` |
| 3 | Fixed. Explicit list of handles and a document to read only. The mapping also needed an empty access list, because the child could widen its own handle. The attack is an automatic test | `00a295b` |
| 4 | Fixed. Places to sign that are empty stay | `8756c83` |
| 5 | Fixed. Code and text are returned, the code is saved and the text drawn. List boxes are drawn whole, with the chosen option marked | `82ec32a` |
| 6 | Fixed. Every walk of a tree has a limit of depth and visits each node once. The fuzzer builds deep trees, loops and shared nodes, and with them found one more, a reading of fields that never ended | `8756c83`, `886241c`, `f24ef2f` |
| 7 | Fixed. Budgets for the whole file with a clear error, and writing in a process apart with a memory limit | `00a295b` |
| 8 | Fixed. The self test has 45 cases, with the 12 that were missed among them. The false alarms are gone, and it checks that the results untouched give none. A fault of the judge itself now counts as wrong, because one had made it skip 14 files in silence | `f24ef2f`, `2132f05` |
| 9 | Fixed, as 2 | `8756c83` |
| 10 | Fixed. Places by number become references on opening | `8756c83` |
| 11 | Announced. Doing `AFNumber`, `AFDate` and `AFSpecial` is left for the app, and `PDF.md` says so | `82ec32a` |
| 12 | Fixed. `FieldMDP` and the lock of a signature are read, and filling in those fields is refused | `82ec32a` |
| 13 | Fixed. A picture that fills its page keeps 200 dpi at medium | `ded71af` |
| 14 | Fixed. One ratio for each direction, and grays made of dots keep all of them | `ded71af` |
| 15 | Fixed. Those JPEG are left alone, and it says so | `ded71af` |
| 16 | Fixed. A file with an encryption filter of its own is refused | `00a295b` |
| 17 | Fixed. The portfolio view goes and it says so | `8756c83` |
| 18 | Fixed. Own encoder, written from the standard without looking at that crate, which is no longer used. At most 0.8 % larger, usually under 0.3 % | `7f575b1` |
| 19 | Fixed. The language goes to the tags of that file, or it says that it is lost | `8756c83`, `886241c` |
| 20 | Fixed. Tags of a page that is gone go with it | `8756c83` |
| 21 | Fixed. Popups and replies of a repeated page point to their own copies | `8756c83` |
| 22 | Fixed. 30,000 equal names take under two seconds | `8756c83` |
| 23 | Fixed. The scan is now a gray page with text and a stamp, and `PDF.md` has the new figures | `f24ef2f` |
| 24 | Fixed. `crash-child` uses `PDFQA_WORK`. The stray file is out | `00a295b`, `2fcc750` |
| 25 | Fixed. `THIRD-PARTY-NOTICES.txt` in `crates/pdf`, written by `python -m pdfqa.notices`. The app has to add it to its own | `0a59dce` |

The two remarks on the comparison are in `PDF.md`. Of the suspicions, the clipboard is noted there as not tried. Scripts that name a field by
its old name stay as they are after a clash, and that is not said yet.

## Second set of new files

681 files that the code had never seen, 252 and then 429, gave twelve faults. Four of them were serious, and none showed in the 167 files known
until then. Each has a test that failed before.

| # | Severity | Fault | What was done | Commit |
|---|---|---|---|---|
| A | High | Notes written inside their page changed links with those of another file, or were lost | They get a number of their own before anything moves | `d6157c1` |
| B | High | With the identity of the file kept apart, the result with password did not open | The identity is resolved first | `d6157c1` |
| C | Medium | Of two fields with one full name, only one was filled in | All that share the name are filled in, as readers do | `d6157c1` |
| D | Medium | Changing a page that the tree has twice changed both | The repeated page gets a copy | `d6157c1` |
| E | Low | An object with the number 0 was written, and others do not open that | It goes | `d6157c1` |
| F | Low | A place with the number of a page that does not exist | It leads nowhere, as before | `d6157c1` |
| G | High | A wrong checksum in a stream cut the text of each page, in silence | One unpacker of our own, which says whether it got to the end. What cannot be read whole is copied as it was. Wrong checksums in the packs of objects are mended before reading | `7d75810`, `b4dfc4c` |
| H | Medium | A damaged table of objects left a hole in the tree of pages | It is searched for again, or repaired by PDFium, or refused | `7d75810` |
| I | High | Settings left from a filter that was no longer there spoiled the stream packed again | They go wherever the filter changes | `7d75810` |
| J | Medium | A password that PDFium asks for was not asked for by the writer | Both follow the same rule, and a wrong one is always refused | `7d75810` |
| K | Low | JPEG 2000 with its parts moved, and tiny pictures, came out worse as JPEG | They are left as they were | `7d75810` |
| L | Low | Fields that are on no page vanished without a word | They stay. One that lost its only visible box goes | `7d75810`, `20f0c68` |

Besides, no result is given now before PDFium has compared it with the originals (`ac48653`). That net caught a fault of this same round: the
search for wrong checksums took plain text for a pack and wrote over a link (`b4dfc4c`).
