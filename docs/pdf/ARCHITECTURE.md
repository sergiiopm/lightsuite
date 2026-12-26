# Prooflight, architecture

`apps/prooflight` is the window, `crates/pdf` the engine. The interface is Página, and the table of Mesa when one steps back
(`docs/pdf/design`). Evidence behind the engine is in `PDF.md`.

## 1. One truth, one way out

- The files that were opened are never changed in memory. A `Session` has its **sources** (the original bytes) and a **plan**: which pages in
  which order and how turned, values of fields, notes, ink, size and password. Undo and redo are earlier and later plans.
- **`Job::run` is the only function that makes a file**, from the sources and the plan. Saving, printing, pictures of pages, the preview of
  reducing and files taken out all go through it. A plan without changes gives the original bytes.
- The app writes with Doclight's `disk.rs` (never half a file) and reads it back.
- What cannot be kept comes in `Outcome::lost`, and the window says it before saving.

## 2. Processes

The app never parses a PDF. The same program, started as `prooflight child ...`, reads (PDFium) or writes (`lopdf`), with low
integrity and a limit of memory (`child.rs`). A reader that falls is started again at the next question. Every result is compared with the
originals by PDFium before it is given (`check.rs`).

## 3. The contract: `pdf::session`

```rust
Desk { program, pdfium }                                  // how to start the helpers
Session::open(desk, name, bytes, password) -> Session     // Error::Password asks for one
session.view() -> View                                    // all that the window shows
session.edit(Edit, merge) -> View                         // one step of undo; merge joins it to the last one
session.undo() / redo() -> Option<View>
session.add(name, bytes, password) -> source              // a file to join; its pages come in with Edit::Insert
session.take(&[sheet]) -> Session                         // those pages as a file of their own
session.sheet(id) -> (Arc<Source>, page, turn)            // drawing and reading, with the session unlocked
session.job() -> Job;  job.run() -> Outcome               // the way out, slow, on a copy of the plan
session.kept() / restore(...)                             // the plan as JSON, for the recovery copy

source.draw(page, turn, width, area, hidden) -> Bitmap    // width in pixels of the whole page; area of it
source.facts(page) -> Facts                               // letters with boxes, links, fields, notes
source.find(words, from page) -> hits                     // without case or accents
source.outline() -> bookmarks
```

- `Edit`: `move`, `copy`, `turn`, `remove`, `insert`, `fill`, `note` (also ink), `unnote`, `drop` (a note that came with the file), `size`, `lock`.
- A **sheet** is a page of the plan. Its id never changes, and a page can be there twice.
- **Places are in points of the PDF page**, `[left, bottom, right, top]`, before any turn. `Facts` has the visible box of the page and its own turn.
  `geometry.ts` is the only code that goes from there to the screen.
- Letters are those of PDFium, one number each. Selection, copying, search and highlights use ranges of them.
- Errors are `pdf::Error`. A wrong or missing password is not damage.

What the writer has to offer, each `(bytes, password, ...) -> Outcome`, in the order in which `Job::run` calls it:

| Step | Function | State |
|---|---|---|
| Values, for each source, by its own names | `edit::fill` | there |
| Notes removed, for each source, by their place in `/Annots` | `notes::remove` | there |
| Pages, if they are not the ones of the only source in order | `compose::compose` | there |
| Turns alone, appended | `edit::turn` | there |
| Highlight, underline, strike out, note at a point, with text | `notes::add` | there |
| Ink: lines of points `x, y, thickness`, in one note for each signature | `notes::add` | there |
| Size, by level or by bytes | `reduce::reduce`, `reduce_to` | there |
| Password: keep, new or none | `protect` | there |
| Pictures to PDF, one page each, a JPEG as it is | `pictures::to_pdf` | there |

## 4. The window

- Native: from Slidelight, compiled by path where it is Doclight's (`allowed, leftover, page, recent, snap, window`, and `disk` through
  `build.rs`). `documents.rs` is the store: identity of files, saving, watching, recovery.
- Pictures of pages go by `http://prooflight-media.localhost/<doc>/<sheet>?w=..&r=..` as BMP, and never as base64.
- Links and fields, notes and ink are layers over the page (`src/fill`, `src/mark`, `src/sign`), and `read/geometry.ts` places them all.
- Printing: the result is drawn in the reader, in bands, and the app sends them to the printer. The printer never sees the PDF.
- Recovery: the sources are copied once and the plan at each pause. Passwords are not written there, so they are asked again.
- Front: React, `@/` is Doclight's `src` and `~/` is its own. The page object, the state of each tab and the commands have no React.

## 5. Who touches what

| Path | Who |
|---|---|
| `crates/pdf/src/{session,order,child,pdfium}.rs`, `apps/prooflight` | the app |
| `crates/pdf/src/{compose,edit,notes,pictures,protect,reduce,object,unpack,jbig2,work,check}.rs`, `tools/pdf-qa` | the engine |

Tests in the real app: `apps/prooflight/tests/app`, on a hidden desktop. They read the saved file with another program or engine.
