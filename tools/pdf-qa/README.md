# pdf-qa

Test files and judge for the PDF engine (`crates/pdf`). The judge reads every result with
programs that share no code with the writer: qpdf (through pikepdf), pypdf, Xpdf's
`pdftotext`, pyHanko for signatures and veraPDF for PDF/A and PDF/UA. PDFium draws the
pictures, and writes none of the files it judges, except when it repairs a damaged one.

Everything downloaded or made goes to `%TEMP%\lightsuite-pdf`, or to `PDFQA_WORK`.
Nothing is uploaded and nothing goes into the repo.

## Set up

```
python -m venv %TEMP%\lightsuite-pdf\venv
%TEMP%\lightsuite-pdf\venv\Scripts\pip install -r requirements.txt
cargo build --release -j 6 --bin pdf-spike --example hayro_draw      (in crates/pdf)
```

In `%TEMP%\lightsuite-pdf\engines`:

| Folder | What | Needed for |
|---|---|---|
| `pdfium` | `pdfium-win-x64.tgz` of bblanchon/pdfium-binaries, chromium/8230 | everything |
| `node` | `npm i pdfjs-dist@6.5.438 playwright-core` | fidelity, bench, sizes |
| `verapdf/app` | veraPDF 1.30.4, with Java 17 | conform |
| `qpdf` | qpdf 12.4.4 msvc64 | sizes |

Also `pdftotext` 4.00 (it comes with Git for Windows) and a headless Chromium of Playwright, or
the one in `PDFQA_CHROMIUM`.

## Run

From this folder, with the Python of the venv:

```
python -m pdfqa             everything, about 15 minutes; tables in out/report.txt
python -m pdfqa --quick     without the files over 20 MB, reducing and speed
python -m pdfqa.judge made- irs-w9 --ops join,turn     some files, some operations
python -m pdfqa.judge --folder <folder>                the PDFs of a folder, which nobody prepared
python -m pdfqa.judge --folder <folder> --odd          the same files written in seven other ways that are just as valid
```

| Part | What it does |
|---|---|
| `fetch` | Downloads the 81 files of `files.json` and checks their sha256 |
| `make` | Makes 28 files: known passwords, signatures with our own certificate, names that clash, scans, odd values, links inside the page, things repeated, wrong checksums, damage, bombs. One more, a form that leaves its drawing to the viewer, is joined to all the others |
| `judge` | Every operation on every file, also the last page by itself (`single`), the first one twice (`repeat`) and a form that asks to be drawn again joined at the end (`join-asks`). Works out from the original what must be there and compares. Pictures in color, all the pages up to 12 and five of longer files |
| `odd` | Writes a file again in seven ways that are valid and unusual (all direct, all indirect, deep page tree, strange syntax, numbers with gaps, odd streams, updates). `--odd` of the judge uses it. The verdicts must be the same |
| `selftest` | Breaks 48 good results on purpose. The judge must see all of them, and say nothing of the same results untouched |
| `fuzz` | Damages files at random and builds others with deep trees, loops and shared nodes. The spike may refuse them, never fall |
| `conform` | veraPDF before and after. A file must not claim a standard it lost. Needs the judge's files |
| `fidelity` | The same pages by PDFium, pdf.js and hayro, compared. Sheets in `out/fidelity` |
| `reduce` | Size per level and for a size asked for |
| `notices` | Writes the licenses for the installer, `crates/pdf/THIRD-PARTY-NOTICES.txt` |
| `scans` | Makes 27 scans of known texts, crooked, on their side, with noise and in columns, and says the share of words that the app read right and how far they lie from their letters. `apps/prooflight/src-tauri/examples/recognise.rs` writes the results |
| `sizes`, `bench` | Size of each engine, and speed on this PC |
| `pdfium_probe`, `js/ops.mjs` | What PDFium and pdf.js lose when they do the writing |

## Reading the result

`WRONG` is a difference the spike did not announce, or a file another engine rejects.
`said a loss` is a difference it did announce. `refused` is an error with a reason and no file.
`no judge opens it` is a file only the spike can read, so nothing is proved about it.
`not finished` is a file whose judge took more than `--seconds` (900) or `--megabytes` (3000).
`not compared` is a text that `pdftotext` did not finish in a minute. Each file has a process
of its own, so one alone stops nothing, and what it started ends with it (`capped.py`).

## Limits

- `pdftotext` 4.00 cannot read AES-256 and reads XFA values instead of the form. The judge gives
  it a copy that qpdf decrypted or repaired.
- `files.json` marks as `live` the files that their publisher replaces. A new hash is said, not refused.
- With `--odd`, `~indirect` files whose links go by name are refused when joining or splitting, with a reason and no file. PDFium does
  not follow a name that is an object of its own, so the engine cannot check that the link still leads to its page.
- Two files of the second batch are said wrong in `join-after` for less than 0.2 % of the pixels: `pdflatex-forms` and `libreoffice-form`.
  Both ask each viewer to draw their fields again. Joined, they keep the drawing they carry, because asking for it would change the first file.
- Nobody has opened the results in Adobe Acrobat. It is not installed here.
