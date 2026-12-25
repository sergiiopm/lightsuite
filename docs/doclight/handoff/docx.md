# Handoff: crates/docx

State on 2026-12-25, 02:00. The engine is finished, committed and tested. Nothing
is half done and nothing of it is uncommitted.

## Done

- The whole schema of ARCHITECTURE section 3, reading and writing, with unknown
  content preserved as in section 4. API, CLIs and conventions for the editor are in
  `crates/docx/README.md`.
- `docx2json` and `json2docx`, and an opened document for tests in other languages
  in `crates/docx/tests/fixtures/51-proposal-en.json`.
- `cargo test`: 46 pass (16 unit, 4 over the corpus, 26 handwritten features).
  Clippy and rustfmt are clean.
- Speed, release build: 60-300-pages-en opens in about 50 ms (34 to 130 ms with the
  PC busy) and saves in 60 ms. The other long documents take under 10 ms.
- No contract changes were made by this crate. `model.rs` mirrors `document.ts`,
  including the fields the editor added.

## Checked in Word

| Check | Result |
|---|---|
| `wordqa roundtrip --edited`, 46 files | all open; 43 look the same to Word and in print, see below |
| Corpus rewritten from the model alone (`DOCX_REBUILT`), 46 files | all open and give the same snapshot as the original |
| Results of `tests/features.rs` (`DOCX_SAVED`) | all open except 3 whose input is invalid on purpose |

The 3 files of the edited round trip that did not match:

- 26-fields-en and 40-unicode-en lose a space in `Symbol: `. It comes from the QA
  tool: `untouch` removes its mark from the end of a text and leaves a space with
  no `xml:space="preserve"`. Rewritten without the mark, both files match.
- 52-long-report-es: Word died while measuring the original, so it was not
  compared there. The rewritten version matches.

## Known gaps

- An edited paragraph loses rsids, its paragraph id and spelling marks. Bold,
  italic and size gain their complex-script twin (`w:bCs`...) if it was missing.
- Content controls around table rows or cells survive text edits, not structural ones.
- Comments inside text boxes, block-level equations and `altChunk` stay raw.
- `HYPERLINK` fields are `field` nodes, not links.
- Reshaping or resizing a shape drops its VML fallback.
- A signature is kept but not valid after an edit. `docProps` is not updated.
- A `.dotx` keeps its template content type when saved.
- Row format changes (`trPrChange`) stay in `rawTrPr`.

## Next steps

1. In `tools/word-qa/wordqa/engine.py`, make `untouch` add `xml:space="preserve"`
   to the `w:t` it leaves with a space at the edge, then run `qa.ps1 roundtrip
   --edited` again. It belongs to the QA agent.
2. When the editor is wired to the crate, it must add the `Hyperlink` character
   style to new links and delete from `parts` the notes and comments the body no
   longer refers to.
3. Update `docProps/core.xml` (modified date, last author) on save, if wanted.
