# docx

The `.docx` engine of Doclight, with no dependency on Tauri. It reads a package
into the model of `apps/doclight/src/model/document.ts` and saves an edited model
by patching the original package.

```rust
let (mut session, opened) = docx::open(bytes)?;      // or docx::new_blank()?
let media = session.add_media(png)?;                  // -> MediaInfo, its id goes in `mediaId`
let bytes = session.media("word/media/image1.png")?;
let saved = session.save(body, parts)?;               // the session can save again later
let options = SaveOptions { format: Format::from_extension("docm"), modified: Some(SystemTime::now()) };
let saved = session.save_as(body, parts, &options)?;  // other content type, dated in docProps
```

```
docx2json <in.docx|blank> <out.json> [--media <folder>] [--pretty]
json2docx <original.docx|blank> <edited.json> <out.docx>
```

## What saving guarantees

- Without edits, every part is written byte for byte.
- A part is only rewritten when its content changed. Inside it, blocks equal to
  the original are copied from it, so an edit cannot damage its neighbours.
- `save` always starts from the package that was opened and takes the full
  state. `dirty` flags are hints and are not needed.
- Generated XML is parsed again before it is written. A mistake is an error, not
  a broken file.

## Conventions the editor relies on

- `raw`, `rawPPr`, `rawRPr`, `rawTcPr`... hold what the model does not describe.
  Keep them and send them back. When a value and its raw form disagree, the value wins.
- Ids of new comments, notes, lists, sections, bookmarks and changes can be any
  string. They become numbers in the file, so reopen to see the final ones.
- A reference to a note or comment that is not in `parts` is dropped. The reverse
  is not cleaned up: delete the notes and comments the body no longer refers to.
- New links get no style of their own. Add the `Hyperlink` character style.
- `rawInline` nodes say what they are in `label`. Show `text`, or nothing if empty.

| `label` | Meaning |
|---|---|
| `fieldStart`, `fieldCode`, `fieldEnd` | a field that spans paragraphs, such as a table of contents |
| `wrapStart`, `wrapEnd` | limits of an inline content control, smart tag or text direction |
| `marker` | invisible range limits, such as permissions or moves |
| `commentRef` | a comment without a range |
| `noteNumber` | the number at the start of a note |
| `symbol`, `tab`, `break`, `ruby` | special characters |
| `image`, `textBox` | legacy VML |
| `chart`, `smartArt`, `group`, `canvas`, `drawing`, `ole`, `unknown` | objects kept as they are |

## Known limits

- An edited paragraph loses its revision-save ids, paragraph id and spelling marks.
- Content controls around table rows or cells survive text edits, not structural ones.
- Comments inside text boxes, block-level equations and `altChunk` stay raw.
- `HYPERLINK` fields are `field` nodes, not links.
- Resizing or reshaping a shape drops its VML fallback for Word 2007.
- A digital signature is kept but no longer valid after an edit.
- `docProps` gets the modified date when something changed, never an author.

## Tests

`cargo test` runs handwritten cases and three checks over `tests/docx-corpus`.
To look at the results in Word, `DOCX_SAVED=<folder>` keeps what `tests/features.rs`
saves and `DOCX_REBUILT=<folder>` keeps the corpus written from the model alone.
`tools/word-qa` compares the corpus against Word.

`tests/fixtures/51-proposal-en.json` is an opened document for tests in other
languages.
