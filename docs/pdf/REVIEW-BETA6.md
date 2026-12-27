# Prooflight 1.0.0-beta.6, independent review

27 December 2026, by who had not written any of it, on the exe of commit 53dfc00. It looks at what is new: a PDF as a Word document, and the text of
scans. The files were made for it. Each fault was seen twice. Word was a hidden instance, with repairing off.

**Deliver after fixing 0 to 4. All the eight are fixed in the beta 6 that is given**, each with its test.

## Faults, and what was done

| | Fault | Now |
|---|---|---|
| 0, grave | A scan with little text and a stamp or a title typed over it came to Word with the stamp alone. A page counted as a scan only with four letters read for each one that is seen, so the rest was taken for hidden text over a background | What our recogniser put there always is the text of the page. A picture as large as the page goes as a picture if nothing could be read in it, unless there is a text over it |
| 1, grave | Text that repeats at the top of the pages was taken for a header. Four certificates came out as one page, with their title once | A header needs a clear gap before the text, and on pages that are alike only what stands at the very margin is one |
| 2, grave | A scan whose owner forbids changes went as a picture "because no text could be read", and nobody had tried | It is read, because the file does not change. If Windows has no reader, the notice says so and how to add it |
| 3, grave | "The text can be searched and copied" in a file that does not allow copying | It says only searching |
| 4, grave | A fixed number in a footer became the number of the page, so "versión 2" was "versión 1" | Only a number that goes on with the pages |
| 5 | Short pages ran together, because the paper left under them was taken for the bottom margin | Each one is a page |
| 6 | What is written by hand is lost and the notice did not say it | It does |
| 7 | The undo button of a notice undid the last change, whatever it was | It goes when the file changes again |

## Known limits that it found

In the README of the app: reducing after recognising, closing while it turns a PDF into Word, and links to a program or to a network folder. The reader of Windows also takes "El" for
"EI" and "lo" for "10" at times, words of a scan that are under typed text are lost, and two notices together cover half of a window of 560 x 640.

## Looked at, and well

- Word opened 24 of the results without repairing them, wrote in them, saved them and printed them.
- 300 pages without scans, 6.6 s; 61 scanned pages with their own text, 27 s; 284 pages of 131 MB, under 50 s. 100 scanned pages recognised in under 10 s. Stopping, and closing the tab or the window, ended it in 0.1 s and left no file.
- A signed file, a password, pages on their side, two columns, the photo of a paper, empty pages. Turning and saving while it recognises, undo, redo, and undo after saving.
- The pages after recognising are the same, pixel by pixel, in the three files that were compared. The file grows by about 2 %.

## Not looked at

Printing, joining after recognising, a folder without permission, a PC without a language to read pictures, a file that is open in Word (only the tests of the app), a damaged file that still opens,
contrast under the pointer, and beta 5 beyond reducing, turning, copying and taking out pages. Nobody else has looked at the corrections: they have their tests, and the judge of `tools/pdf-qa` gives the same or better in all.
