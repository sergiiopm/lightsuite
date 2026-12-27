# Review of PDF to Word

27 December 2026, by who made the judge (`python -m pdfqa.word` in `tools/pdf-qa`) and not the converter. Commit c483509.

**Can somebody use this to go on working on their document, and does it ever lose something without saying it? Yes for letters, reports, minutes and simple invoices; and yes, it still changes some things
in silence, among them the clause numbers of a contract.**

| 50 documents of Word, printed to PDF in two ways and brought back | Aim | Over all | Mean of files |
|---|---|---|---|
| Words, and in their order | 99.5 | 99.8, 99.9 | 99.9, 100 |
| Paragraphs cut where they were | 90 | 97.9 | 96.4 |
| Bold, italic, size, color | 95 | 99.9 or more | 100 |
| Tables with the same rows and columns | 90 | **82.9** | **83.3** |
| Lists, headings | 80 | 96.5, 83.4 | 97.2, 89.0 |
| Opened by Word without repairing, with 109 public and everyday PDFs | 100 | 209 of 209 | |

The document of 300 pages (measured with e6d055e): words 100, paragraphs 99.4, tables 100. Of 150 damaged files, 105 converted and 45 refused; none broke the program.
Against the version of 20:08, no file got worse.

## Faults left, by weight

**1 to 3 are fixed in the beta 6 that is given**, after this review: the numbers of a list are those of the PDF, words with a ligature are whole and commas stay in their place (`rfc9110`: 2,321 words cut, now 2), and a fixed number
is no page number. Of 4, `ArabicCIDTrueType` is whole and `uscis-m618-ar` went from 85.0 to 93.6 % of its words: 576 are still lost without a word. Over the public files, words lost in silence went from 167 to 78. Nothing got worse. The rest is as it says.

1. **Clause numbers change.** `50-contract-es`: an empty clause 9.1 is dropped, Word counts again, and 9.2 and 9.3 become 9.1 and 9.2. Nothing is said.
2. **Commas out of place and words cut.** `rfc9110`: the commas of a line go to its end, and one word in 18 is cut after a ligature ("defi nition"). Seen in this file only.
3. **A fixed page number.** `qpdf-page-labels-and-outlines`: when the numbers do not begin at 1, the header says the same number on every page.
4. **Arabic with lam-alef** comes with letters swapped: `uscis-m618-ar`, some 2,600 words, and `ArabicCIDTrueType`.
5. **Tables**: two tables one below the other become one (`15-tables-styled`); a nested table is lost as such (`14`); a table without lines comes as text (`50`).
6. Pictures that bleed over the margins shrink (`51`), and the figure of `tracemonkey` loses its labels and has black boxes.
7. Crowded forms (`irs-1040`) come apart. The text is there, the form is not.

## Not proved

- The files over 2 MB were not opened in Word with the last version, only with the first one, where all those that were made opened. `intel-sdm` (5,000 pages) did not end in 60 seconds and took 2.4 GB, and
  nobody has looked at its content nor at that of `govinfo-fr-issue`.
- The app part was not judged here, only `pdf-spike word`.
