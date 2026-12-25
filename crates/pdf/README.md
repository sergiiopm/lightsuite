# pdf

Technical test of the PDF app: a library and `pdf-spike`, a command for each operation. The
decision and the figures are in `docs/pdf/PDF.md`, the judge in `tools/pdf-qa`.

| File | What |
|---|---|
| `pdfium.rs` | Draw, extract and find text, repair. Own binding, about 30 functions |
| `child.rs` | The same in a separate process, with limits |
| `object.rs` | Open and write with `lopdf`, append an incremental update, refuse what it cannot read well |
| `compose.rs` | Join, split, delete and order, with everything that hangs from the pages |
| `edit.rs` | Turn, fill in, highlight, comment and draw a signature, appended |
| `reduce.rs` | Smaller pictures, by level or by size |
| `protect.rs` | Put a password, take off a known one |

`pdfium.dll` is not in the repo. Put it beside the program or in `PDFIUM_DLL`. Without
arguments `pdf-spike` lists its commands. A line `lost<TAB>...` says what an operation could
not keep. It ends with 3 when the password is missing, 4 when it refuses, 1 with any other error.

```
cargo test -j 6          needs no PDFium
```

`examples/hayro_draw.rs` and `examples/lopdf_roundtrip.rs` are only for comparing engines.
