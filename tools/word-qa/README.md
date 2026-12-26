# Word QA

Judges Doclight against Microsoft Word: what Word does with a file is the truth.

```powershell
.\tools\word-qa\qa.ps1 roundtrip              # open and save every file, compare in Word
.\tools\word-qa\qa.ps1 roundtrip --edited     # same, after typing in every paragraph
.\tools\word-qa\qa.ps1 roundtrip --no-word    # structural checks only, seconds
.\tools\word-qa\qa.ps1 editor                 # edit every file in the real editor, compare in Word
.\tools\word-qa\qa.ps1 editor --edits tables   # the same with other edits, see Editor
.\tools\word-qa\qa.ps1 equations              # open every kind of equation we write in Word
.\tools\word-qa\qa.ps1 layout <folder>        # Doclight's page breaks against Word's
.\tools\word-qa\qa.ps1 xmldiff a.docx b.docx  # structural diff and lint of any two files
.\tools\word-qa\qa.ps1 corpus                 # rebuild the corpus with Word
.\tools\word-qa\qa.ps1 reference              # measure files whose content changed
.\tools\word-qa\qa.ps1 selftest [--word]      # prove the checks catch what they should
.\tools\word-qa\qa.ps1 cleanup                # kill Word left behind by a crashed run
```

Commands that take files accept name prefixes: `roundtrip 12 50`. The exit code
is 0 when everything agrees, 1 when something differs, 2 when it could not run.
It needs Windows, Python 3.12, Rust, the npm packages of `apps/doclight` with
Playwright's Chromium for `editor` and `equations`, and Word for everything except `--no-word`,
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

## Editor

`editor` proves that a small edit changes nothing else. `editor/run.mjs` opens
each model in headless Chromium with the options the app uses, edits it with the
keyboard, the mouse or the editor's commands, and exports it. Then the engine
saves it and Word compares. Name files first, then edits or groups:
`editor 12 50 --edits tables type`. Without `--edits` it runs `basics`.

| Group | Edits |
|---|---|
| basics | nothing, undo, type, type in a cell, bold, split, and the way back |
| stories | type and split in headers, footers and notes, type in a text box, new header and notes |
| tables | insert and delete rows and columns, merge, split, resize by command and by mouse |
| objects | insert and resize an image, list level and restart, page and section break |
| comments | add, reply, resolve, delete |
| tracking | seven edits with changes tracked, then accept and reject all |
| features | what the dialogs write: table of contents, captions, references, page setup, borders, lists, styles, crop, mail merge |
| paste | Word's clipboard HTML and RTF of 16 corpus files into file 05, as "merge" and as "source" |
| app, app-more | edits in the real Windows app, see The real app |
| app-paste, app-copy | in the real app, what Word copies, and Ctrl+C and Ctrl+V |

What each may change is written in `EDITS`, in `wordqa/editor.py`:

- **bytes**: every part has the same bytes, save dates aside.
- **exact**: without the typed character the file equals the original, images included.
- **local**: only the blocks, parts and kinds of XML difference listed. Every
  character of the body must still be there with its formatting, and fields,
  notes, drawings and marks may not decrease. Word must show what the edit was for,
  for example the same list numbers as the editor.

In the features group the functions of the dialogs run with the arguments a dialog
gives, `examine` asks Word about the result, and `wordqa/features.py` compares.
`merge` saves the template, one file for each of three records and a document with
all of them, which has to print the same words as the three files together.

In the tracking group, Word rejects the changes and must give the original; the
editor accepts and rejects them too and must agree with Word.

`LEAK` means something outside the edited block changed, `w3` that only Word sees
the three differences, `-` that the file has nowhere to make the edit. Losses the
engine also has by itself are listed as `engine` in `.work/editor/<group>/report.json`,
the others as `editor`, which can also mean a node only the editor creates.

Headers and notes are edited in an editor of their own, created as `app/story.ts`
does, not through the app. `engine/` is a small program that saves with an added
image, which `json2docx` cannot do.

`fixtures` rewrites `fixtures/paste`. The HTML, and the RTF when only it has the pictures, come straight from Word's document
object, so the clipboard is not touched, and names and paths are removed.

`equations` writes the list in `editor/equations.ts` with the equation feature, lets
Word open and rewrite it, and checks that Word kept each one and that the editor
reads Word's version as the same LaTeX. `.work/equations` has the PDF.

## The real app

`editor <files> --edits app` starts `doclight.exe` on a desktop nobody sees, through the
harness of `apps/doclight/src-tauri/tests/app`, and works with mouse and keyboard: it opens
the file, edits, saves with Ctrl+S and closes the tab. Word then judges the file the app wrote.
Three apps run at once, each with its own data folder, or as many as `QA_JOBS` says.
`DOCLIGHT_EXE` names another exe, for example the candidate to be handed over.

- `app-more` updates fields with F9, exports the PDF and compares it with Word's by letters and
  as an image, types in the row or column just added, and types next to a comment card at two widths.
  It also prints up to the dialog of Windows, merges and splits cells, settles tracked joins against Word,
  and clicks beside the text to see where the typing goes. The words of the questions of the app are in `edits.json`.
- `app-paste` hands the page what Word copies, without any clipboard.
- `app-copy` uses real Ctrl+C and Ctrl+V on a private clipboard, never the user's, for some blocks and for
  the whole document, to an empty file, twice, and to the end of file 51. Apps
  running at the same time share it, so set `QA_JOBS=1`. Windows file dialogs do not open there.

Build it first, in `apps/doclight`:

```powershell
npx tauri build --debug --no-bundle
cargo build --example hidden --manifest-path src-tauri/Cargo.toml
```

The app goes on tracking changes in files that have it on, so there new revisions are expected.
`failed.png` shows the screen when an edit could not be made.

To judge one commit while others work, use a worktree with its own `npm ci` and builds.

## Living with the user's Word

The tools start a private hidden Word, with alerts off and macros disabled,
and reuse it for all files. They only quit or kill that process, identified by
pid and start time. If a document from outside the repository ends up in it, it
is shown and left alone. They never change Word's options, user name, printer,
clipboard, recent files or Normal template. Each call has a timeout. When Word
hangs, the file is reported, that process is killed and the next file gets a new
one.

## Objects

`objects.py` compares the drawing of charts, SmartArt and shapes, each one alone on a page. Its first lines say how. The
documents stay outside git. Word runs hidden with `tools/pptx-qa/hidden.py`.
