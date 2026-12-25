# Handoff: crates/docx

The engine is finished, committed and tested.

## Done

- The whole schema of ARCHITECTURE section 3, reading and writing, with unknown
  content preserved as in section 4. API, CLIs and conventions for the editor are in
  `crates/docx/README.md`.
- `docx2json` and `json2docx`, and an opened document for tests in other languages
  in `crates/docx/tests/fixtures/51-proposal-en.json`.
- `cargo test`: 51 pass (17 unit, 4 over the corpus, 30 handwritten features).
  Clippy and rustfmt are clean.
- Speed, release build: 60-300-pages-en opens in about 50 ms (34 to 130 ms with the
  PC busy) and saves in 60 ms. The other long documents take under 10 ms.
- `save_as` sets the modified date and the content type of the extension. Errors tell a password
  (`Encrypted`) from an old `.doc` (`Legacy`).
- One addition to the contract, `lock` of rows and cells (`ControlLock`).
- Editing every paragraph of the 46 files leaves everything else intact by XML
  (`qa.ps1 roundtrip --edited --no-word`). It was 30 before keeping the complex-script twins,
  the marks between paragraphs, the bookmarks inside links and the run that ends a field.

## Checked in Word

`qa.ps1 roundtrip --edited`, 46 files: all open and look the same, 41 are identical in every
check. In the other 5 (19, 25, 26, 50, 52) Word saves a `w:fldSimple` as a complex field. The engine
writes it as it was; Word converts it because the edited paragraph has no revision-save ids.

## Known gaps

- An edited paragraph loses rsids, its paragraph id and spelling marks.
- Content controls around table rows or cells survive text edits, not structural ones.
- Comments inside text boxes, block-level equations and `altChunk` stay raw.
- `HYPERLINK` fields are `field` nodes, not links.
- Reshaping or resizing a shape drops its VML fallback.
- A signature is kept but not valid after an edit.
- Row format changes (`trPrChange`) stay in `rawTrPr`.

## Next steps

Rewriting the controls around rows and cells when the structure of a table changes.
