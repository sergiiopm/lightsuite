# pdf

Technical test of the PDF app: a library and `pdf-spike`, a command for each operation. The
decision and the figures are in `docs/pdf/PDF.md`, the judge in `tools/pdf-qa`.

| File | What |
|---|---|
| `pdfium.rs` | Draw, extract and find text, repair. Own binding, about 60 functions |
| `child.rs` | Processes apart with limits, one to read and one to write. Each gets the handles of its own document and no more |
| `work.rs` | The operations that write, as the process apart receives them |
| `object.rs` | Open and write with `lopdf`, append an incremental update, refuse what it cannot read well |
| `compose.rs` | Join, split, delete and order, with everything that hangs from the pages |
| `edit.rs` | Turn, fill in, highlight, comment and draw a signature, appended |
| `scan.rs` | Which pages are only a picture, and the order, language and place of the words that a reader of pictures gives |
| `layer.rs` | Those words over the page as text that is not seen, appended |
| `reduce.rs` | Smaller pictures, by level or by size |
| `jbig2.rs` | JBIG2 without loss, the plain region of the standard and nothing else |
| `word/` | A PDF as a `.docx`: `read` takes what is on a page, `understand` makes paragraphs, lists and tables of it, `write` uses the crate `docx`, and `convert` does it all and compares the letters |
| `protect.rs` | Put a password, take off a known one |

`pdfium.dll` is not in the repo. Put it beside the program or in `PDFIUM_DLL`. Without
arguments `pdf-spike` lists its commands. A line `lost<TAB>...` says what an operation could
not keep. It ends with 3 when the password is missing, 4 when it refuses, 5 when the owner
of the file does not allow it, 1 with any other error. What writes runs in a process apart. With `PDF_SPIKE_HERE=1` it
runs in the same one, to look for a fault.

`pdf-spike word <in.pdf> <out.docx>` says what did not go as text with lines `lost<TAB>what<TAB>pages`.

```
cargo test -j 6          needs no PDFium
```

`tests/review.rs` has the attacks and faults of `docs/pdf/REVIEW.md`, one test for each. `tests/child.rs` plays the hostile
process that looks for the files of others.

`THIRD-PARTY-NOTICES.txt` has the licenses of PDFium, its parts and the crates, for the installer. It is written by
`python -m pdfqa.notices` in `tools/pdf-qa`.

`examples/hayro_draw.rs` and `examples/lopdf_roundtrip.rs` are only for comparing engines.
