# Word QA

Judges Doclight against Microsoft Word: what Word does with a file is the truth.

```powershell
.\tools\word-qa\qa.ps1 roundtrip              # open and save every file, compare in Word
.\tools\word-qa\qa.ps1 roundtrip --edited     # same, after typing in every paragraph
.\tools\word-qa\qa.ps1 roundtrip --no-word    # structural checks only, seconds
.\tools\word-qa\qa.ps1 layout <folder>        # Doclight's page breaks against Word's
.\tools\word-qa\qa.ps1 xmldiff a.docx b.docx  # structural diff and lint of any two files
.\tools\word-qa\qa.ps1 corpus                 # rebuild the corpus with Word
.\tools\word-qa\qa.ps1 reference              # measure files whose content changed
.\tools\word-qa\qa.ps1 selftest [--word]      # prove the checks catch what they should
.\tools\word-qa\qa.ps1 cleanup                # kill Word left behind by a crashed run
```

Commands that take files accept name prefixes: `roundtrip 12 50`. The exit code
is 0 when everything agrees, 1 when something differs, 2 when it could not run.
It needs Windows, Python 3.12, Rust, and Word for everything except `--no-word`,
`xmldiff`, `layout` and `selftest`. The first run creates `.venv`.

## Corpus

`tests/docx-corpus` holds files made by Word from the recipes in `generator/`.
`manifest.json` lists the features of each one.

- Files start from `generator/base.dotx`, not from this PC's Normal template.
- Authors, dates and random ids are replaced, and a build fails if a personal
  name or path is still inside. All content is fictional.
- Rebuilding gives equivalent files, not always identical bytes: Word orders
  some lists and drawings by random ids. Commit a rebuilt file only when its
  recipe changed, and run `reference` after it.
- Charts, the embedded object, the tracked move, the grouped shapes, the
  right-to-left run, the list restart and one picture rotation are written as XML and
  then opened and saved by Word, because creating them through automation needs
  Excel, the clipboard or a visible window.
- Style ids are Spanish (`Ttulo1`) even in English files, as a Spanish Word
  writes them. Match built-in styles by `w:name`, never by id.

## Reference format

`tests/docx-corpus/reference/<name>.json`

```jsonc
{
  "file": "08-breaks-en.docx", "sha256": "...", "word": "16.0.20625", "pages": 4,
  "breaks": [{"page": 2, "paragraph": 10, "offset": 179}],
  "paragraphs": [{"i": 0, "page": 1, "y": 88.5, "lines": [0], "text": "Pagination controls"}]
}
```

- `paragraph` and `i` count every body `w:p` in document order from 0, table
  cells and content controls included; text boxes, headers and notes excluded.
- `offset` is where the page starts, in UTF-16 units of the paragraph's visible
  text. Field results count, field codes and hidden text do not, deleted text
  does. Tabs, breaks, images and note marks count 1; bookmarks 0.
- `y` is the top of the first line in points from the top of the page.
- `lines` are the offsets where each line starts.
- Documents over 60 pages have neither `y` nor `lines`: Word is too slow.
- Tracked changes are shown inline, both insertions and deletions.

PDFs go to `.work/reference-pdf`, outside git. They show the final text, without
markup or comments.

## Layout format

`layout` reads one JSON per document, named like the corpus file
(`08-breaks-en.json`), with the reference format. Only `pages` and `breaks` are
required. `paragraphs`, with `i`, `page` and optionally `y` and `lines`, adds
finer figures, and `sha256` lets the tool notice a stale file.

The columns are pages (Doclight/Word), exact breaks, the worst break in lines
of text (+2 means Doclight breaks two lines later), paragraphs on the right page,
paragraphs with the same line breaks, and the median and worst vertical shift.
A document agrees when the page count and every break are exact.

## Round trip

For each file: `docx2json` and `json2docx` from `crates/docx` (built into
`.work/cargo`), then four checks.

| Column | What it compares |
|---|---|
| lint | missing parts, relationships, content types, notes and styles in the saved file |
| xml | every part, ignoring attribute order, revision-save ids, caches and where text is cut into runs |
| word | Word's own view: text, styles, formatting, lists, tables, comments, revisions, headers, notes, fields, sections, pages |
| image | the PDF Word prints, page by page at 72 dpi |

`REFUSE` means Word would not open the file. Word runs with alerts off, so where
it would offer a repair it fails instead, and `selftest --word` checks that.

An untouched document is copied almost verbatim by the engine, so the plain
round trip proves preservation, not the writer. `--edited` types a private
character at the end of every paragraph, saves, removes it and expects the
original back. It ignores paragraph ids, which an edited paragraph may lose.

Details are in `.work/roundtrip/plain` and `.work/roundtrip/edited`: `report.json`, and per file the model, the saved
document, `xml-diff.txt` and `pages/` (before, after, difference).
`DOCX_CLI_DIR` points to other builds of the CLIs.

## Living with the user's Word

The tools start a private hidden Word, with alerts off and macros disabled,
and reuse it for all files. They only quit or kill that process, identified by
pid and start time. If a document from outside the repository ends up in it, it
is shown and left alone. They never change Word's options, user name, printer,
clipboard, recent files or Normal template. Each call has a timeout. When Word
hangs, the file is reported, that process is killed and the next file gets a new
one.
