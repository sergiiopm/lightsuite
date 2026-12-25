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
```

| Part | What it does |
|---|---|
| `fetch` | Downloads the 81 files of `files.json` and checks their sha256 |
| `make` | Makes 25 files: known passwords, signatures with our own certificate, names that clash, scans, odd values, damage, bombs |
| `judge` | Every operation on every file. Works out from the original what must be there and compares. Pictures in color, all the pages up to 12 and five of longer files |
| `selftest` | Breaks 45 good results on purpose. The judge must see all of them, and say nothing of the same results untouched |
| `fuzz` | Damages files at random and builds others with deep trees, loops and shared nodes. The spike may refuse them, never fall |
| `conform` | veraPDF before and after. A file must not claim a standard it lost. Needs the judge's files |
| `fidelity` | The same pages by PDFium, pdf.js and hayro, compared. Sheets in `out/fidelity` |
| `reduce` | Size per level and for a size asked for |
| `notices` | Writes the licenses for the installer, `crates/pdf/THIRD-PARTY-NOTICES.txt` |
| `sizes`, `bench` | Size of each engine, and speed on this PC |
| `pdfium_probe`, `js/ops.mjs` | What PDFium and pdf.js lose when they do the writing |

## Reading the result

`WRONG` is a difference the spike did not announce, or a file another engine rejects.
`said a loss` is a difference it did announce. `refused` is an error with a reason and no file.
`no judge opens it` is a file only the spike can read, so nothing is proved about it.

## Limits

- `pdftotext` 4.00 cannot read AES-256 and reads XFA values instead of the form. The judge gives
  it a copy that qpdf decrypted or repaired.
- `files.json` marks as `live` the files that their publisher replaces. A new hash is said, not refused.
- Nobody has opened the results in Adobe Acrobat. It is not installed here.
