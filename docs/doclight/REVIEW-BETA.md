# Independent review of Doclight 1.0.0-beta.1

25 December 2026. `doclight-beta.exe` of commit 8478b8b (SHA-256 `0127895c…b67730`), run hidden with its own data folder.
The documents were made by Word 365 for this review and are not in the corpus. Word was the judge.
"Confirmed" means seen in this exe. Lines are those of e49415b, under `apps/doclight` unless another path is given.

**Verdict: it can be installed.** No text was lost in a saved file, Word opened every file, and nothing changed where
nobody had edited. One rule until there is a build with finding 1 fixed (4717413): do not update a table of contents, nor send a PDF whose
pages matter, from a document in Aptos, which is Word's own default font. Finish those in Word.

## Serious

### 1. In documents with Aptos, "update fields" writes wrong page numbers in the table of contents, without a warning
Confirmed. `src/editor/core/styles/fonts.ts` (`fontFamilyCss`), `src/features/insert/fields.ts:81`.
1. In Word, make a report with the default font, Aptos, about ten pages and a table of contents.
2. Open it in Doclight, press F9 without editing anything else, save.

Three of 20 entries that were right became wrong: 2.2 from page 3 to 2, 4.3 from 7 to 6, 5.2 from 8 to 7. Aptos is a font that
Office downloads for itself and Windows does not have (`%LOCALAPPDATA%\Microsoft\FontCache\4\CloudFonts`). Doclight draws the text in
Arial, so lines and pages break elsewhere. The screen, the status bar and the exported PDF are wrong too, and nothing
says so. Aptos has been Word's default for new documents since 2024, so this is the common case. The
font names in the file are kept. The corpus uses Calibri and Cambria, so no test can see it.
**Fix:** load the fonts of the Office cache when they are there. If a font of the document is missing, name it in a notice, and warn before
updating page numbers or exporting. Add documents in Aptos to the corpus.

**Answer:** fixed in 4717413 and 0b1e471. The fonts of the Office cache are read where Office keeps them, only the faces a document uses, and only
through a number, so the page gets no other file. Three documents of the corpus, in Aptos, Aptos Display and Aptos Narrow with a table of contents, have Word's
page breaks (before, one of them had 8 wrong). In the real app F9 leaves Word's numbers and the PDF has the same pages, with Aptos inside. Without the cache, or with any other
font missing, the text goes in the closest one with its widths adjusted, a notice names the font, and Doclight asks before updating page numbers or exporting. There a break
can still differ from Word's: 11 pages for 12 in one of the three. Looking for the fonts took 17 ms on a busy PC. Tests: `tests/layout/{word,fonts}.test.ts`,
`tests/app/fonts.test.ts` and `src-tauri/tests/app/fonts.mjs`. `word.test.ts` now says SKIPPED, and why, when it does not compare.

## Important

### 2. Page borders and line numbers are missing on the screen and in the PDF, without a notice
Confirmed. `crates/docx/src/session.rs:352` (`preserved`). A document with both, exported from Doclight, has neither. The `.docx` keeps
them. The README says that the app "tells you when it finds something it cannot show".
**Fix:** count them in `preserved`, with a text that says that they are not shown nor printed. Later, draw them.

**Answer:** fixed in c6dc258 by drawing them, on the screen and in the PDF. In `47-page-borders-line-numbers-en`, made with Word, the numbers of the nine pages are
Word's, less than 1 pt from their place, and so are the borders: from the page or the text, with or without the header, only on the first page or on the others, with
shadow. Borders made of pictures are not drawn, and a notice says that they are neither shown nor printed. Waves and combined lines are drawn with the
nearest line of the same width. Tests: `tests/layout/page-marks.test.ts`, `crates/docx/tests/features.rs`, `src-tauri/tests/app/marks.mjs`.

### 3. The card of a tracked change covers the text, and what is typed next is lost or goes to another cell
Confirmed at the default window size, 1180 px. `src/features/review/MarginNotes.tsx:166` and `230`.
1. Open a contract with a table that has a tracked change of format, and put the cursor in the row "Total".
2. The card "Cambia el formato" covers the third column. Click where its cell "2.500,00" is, press End and Tab, type "TRAS TAB".

The click falls on the card and the text loses the focus. "TRAS " is lost, and "TAB" goes into the old cell, "ToTABtal". The person sees
it, and Ctrl+Z undoes it, but figures can end up in the wrong cell. **Fix:** put the card where it does not cover the block that is being
edited, and keep the focus in the text when the card is clicked outside its buttons.

**Answer:** fixed in 66f2f77. Where the page leaves no margin for the card, it opens in a strip under the document, which takes its room from the page
instead of covering it. The line of the cursor stays in sight, and the strip waits 350 ms so that a double click or a drag is not moved. A click on it
outside its buttons leaves the focus in the text. The same fault was in the notices, now in their own row, in the outline of narrow windows,
which closes when one goes on writing, and in the find panel, which moves the page if the word found is behind it. `src-tauri/tests/app/cards.mjs`, with real
mouse and keys at 820 x 420, 820 x 600, 1000 x 700, 1180 x 860 and 1440 x 900. Three of its steps fail with the build before the fix, with "7.000,00" covered.

## Minor

4. **A drop cap made by Word is drawn over the line above**, on the screen and in the PDF. Confirmed. `src/layout/frames.ts`. The file is right.
   **Answer:** fixed in 4717413 and 0b1e471. The space for the letter was that of Aptos, with an Arial drawn in it. With the right font, or with a substitute of the
   same height, it stays in its place. The spaces of the paragraphs around it were also added up where Word joins them, up to 12 pt too low. The new
   `46-dropcaps-en` looks as in Word. Tests: `tests/layout/{fonts,objects}.test.ts` and `src-tauri/tests/app/marks.mjs`.
5. **After "Insert row below", the cursor stays in the old row**, so what is typed next goes there. Confirmed. `src/editor/core/commands/tables.ts:106`.
   That Word goes to the new row is from memory, not checked here.
   **Answer:** fixed in 842e2c2. Checked in Word, for a row below and above and a column right and left. It selects what it adds, and what is typed goes to its
   first cell. Doclight puts the cursor there. `tests/editor/commands.test.ts`, and `src-tauri/tests/app/beta.mjs` in the real app.
6. **Pasting a whole document into another one drops its sections**: landscape pages become portrait, and the styles of its contents are duplicated
   ("TDC 11", "TDC 21"). The text arrives. Confirmed.
   **Answer:** fixed in e4f38dc. What is copied takes its sections with their headers and footers, and a style that the document already has, of the same type and
   name, is used instead of copied. As in Word, the last section pasted takes the page setup of the document it goes to, so a last page in landscape
   becomes portrait unless there is a section break after it. `tests/editor/browser/behavior.test.ts` and `beta.mjs`.
7. **The notice about content controls is not true.** It says that Doclight does not edit them, and the text inside can be edited and is saved well. A
   watermark is "1 elemento especial", which tells nobody what it is. Confirmed. `src/app/locales/files.es.ts`.
   **Answer:** fixed in 6d2d4cf. The notice says that the text of the controls can be changed here, and that lists, dates and check boxes are changed in Word. A
   watermark, a drawing and an image in an old format of Word have their names, and the rest is "partes que Doclight no reconoce". In Spanish and English.
   `crates/docx/tests/features.rs`, `tests/features/app.browser.test.ts` and `beta.mjs`.
8. **Nothing in the window says "Beta" or its version**, and it has the icon of the installed Doclight. With both installed it is easy to open the wrong
   one, and by its README 0.2 loses images, headers and comments when it saves a Word file. From the code, not installed.
   **Answer:** fixed in 7859c6c. The window is called "Documento 1 - Doclight Beta", the title bar says "Beta" in grey, and the settings say "Doclight Beta
   1.0.0-beta.1". It all comes from `beta.conf.json`, so the normal build shows none of it. Checked with both builds in `beta.mjs`. The icon is the same, with a
   proposal in `handoff/features.md`.
9. **The two READMEs are out of date.** They say pre-beta, not tested as a Windows app, not ready for real work.
10. **A process killed while saving leaves its temporary file** until the next save of that document after 10 minutes. Confirmed, and reasonable.

## The findings of REVIEW.md

| # | Finding | State | How it was checked here |
|---|---|---|---|
| 1 | Merge replaces files | Fixed | `merge.mjs` on this exe |
| 2 | Merge loses new images | Fixed | `merge.mjs` on this exe, saved and unsaved templates |
| 3 | Deleted comments and notes stay | Fixed | Own contract: all deleted, and no part of the file has their text |
| 4 | Superscript after a note | Fixed | Own steps, and the XML |
| 5 | Page break takes the cover | Fixed | Own steps. Three paragraphs, only the title is Heading 1 |
| 6 | First letters after Ctrl+N | Fixed | No delay between keys, and five new documents in a row |
| 7 | Typing deletes a new image | Fixed | Own steps, also with the image selected by a click |
| 8 | Ctrl+G in Spanish | Fixed | It saves |
| 9 | `ReplaceFileW` can delete both copies | Fixed by reading | The errors are only simulated in `disk.rs`, whose tests pass |
| 10 | `leftover.rs` ends a live browser | Fixed | Group `twins` on this exe, and its tests |
| 11 | A page crash leaves the window dead | Fixed | Group `crash` on this exe, page and browser |
| 12 | A panic closes the app | Fixed | Group `panic`, on a release build of e49415b with `test-panic` made for this review, not the candidate itself |

Of 13 to 28, these were seen working here: 13, 14, 16, 17, 18, 22, 25 and 26 to 28. The rest were not repeated. The limits accepted there are reasonable for a beta.

## What worked

- **Contract** with ten tracked changes, comments, answers and a multilevel list. Accepting all and rejecting all in Doclight gives the same document as in
  Word. After suggesting more changes in Doclight, rejecting everything in Word gives back the original.
- **Report** with contents, notes, four sections, a landscape one and different headers. Editing one header changes only that one. Deleting across a section break,
  bold on everything and replacing in all the text give what is expected in Word.
- **Form** with a nested table, merged cells, four content controls, fields, an equation, wrapped images and a text box. Everything else stays as it was. Also as `.dotx` and `.docm`.
- **Template** with its own styles, borders, line numbers, variables and properties, and a watermark, which is drawn.
- After undoing everything the document is "saved" again. Only the edited paragraphs change in the XML, and they lose their revision-save ids.
- **Saving:** read-only, locked by another program, changed outside even just before Ctrl+S, deleted, three documents when closing, six kills during a save of 300 pages
  (always a whole file). Recovery of three documents, one of them changed on disk meanwhile, which asks before overwriting.
- **Hostile files:** linked images, remote template, HTML inside, `file:` and unknown links, 3,000 nested tables, 400 MB of zeros, cut and empty files. No request left, nothing
  hung. The page cannot read, export or open a dialog outside what the person chose.

## Beside Doclight 0.2.6

Read from `windows/hooks.nsh`, `beta.conf.json`, the script Tauri generated and the registry of this PC. The candidate installer itself was not unpacked.

| | Doclight 0.2.6 | Beta |
|---|---|---|
| Folder in `%LOCALAPPDATA%` | `Doclight` | `Doclight Beta` |
| Data | `com.doclight.app` | `com.doclight.beta` |
| Exe | `doclight.exe` | `doclight-beta.exe` |
| Own key in `HKCU\Software` | `doclight` | `Doclight Beta` |
| Types | `Doclight.Docx`, `.Markdown`, `.Txt` | `DoclightBeta.Docx`, `.Markdown`, `.Txt` |

Nothing is shared. The beta only adds itself to "Open with". Today `.docx` opens in Word and `.md` in 0.2.6, and that does not change. Uninstalling removes only its own
keys, and its data only if the box is ticked. There are no automatic updates, and the final version will not replace the beta, which has to be uninstalled by hand.

## Tests

- `tests/layout/word.test.ts` says "breaks pages where Word does", and only with fonts that Windows has. That is how finding 1 passed. It is also skipped without a word when the engine CLI is not built.
- `shell.mjs`, "looks for them next to the exe", checks the error when the licenses are missing. Nothing checks that they open when they are there.
- `shell.mjs`, "opens files dropped on the window", passes if the tab is called "notes.md" or "notes".
- One run of `cargo test --lib` in `src-tauri` failed with the PC busy, and the next six passed. The name of the test was not kept. It is a test that depends on the time.
- Everything else passes at e49415b: 721 of the interface, with the one of Word pages run apart, 67 of the engine, 34 of the native side, and `contract`, `proposal`, `merge` and
  the groups of `shell.mjs` on this exe. `native.mjs`, `messages.mjs` and `start.mjs` were not run.

## Repository

- A personal email address is the author of 51 commits. Decide before publishing the history. It is not in the files.
- The exe has no local paths. `notices.mjs --check` passes, with 229 components. No incompatible license was found in that list.

## Not checked

- Installing, updating and uninstalling for real, and "Open with".
- Printing on paper, a full disk, a power cut, network and cloud folders, a screen reader, a real input method.
- Speed. The PC was busy.
- Adding to the Windows dictionary, so as not to change the one of the user.
- Antivirus: Windows refused to start a script of this review that wrote files with commands inside. They were replaced by harmless ones, so DDE fields were not tried.

## Review of beta.2

25 December 2026. `doclight-beta.exe` of 1436aa6 (SHA-256 `df324d09…9b783`), run hidden with its own data. The changes are those of 8478b8b..1436aa6. The documents
were made by Word 365 for this review and are not in the corpus. The full comparison with Word is a separate review.

**Verdict: hand it over.** The corrections close what they say, with one gap in finding 1 that needs a rare font. Nothing that saved well in beta.1 was seen to save
worse. The rule about Aptos and tables of contents is no longer needed.

### The findings

| # | State | How it was checked here |
|---|---|---|
| 1 | **Partly** | A report of 15 pages in Aptos with a table of contents, three sections and notes: F9 changes none of its 32 entries. See A |
| 2 | Closed | Four sections, with and without borders and numbers, every 1 or 5 lines, by page or continuous. In the PDF the seven pages have Word's numbers on Word's lines. A double border is a little heavier |
| 3 | Closed | Own contract at 820 and 1180 px, page at 100 and 150 %, screen at 150 %, and `cards.mjs`, which also covers a screen at 100 %. Three of its steps fail with the exe of beta.1 |
| 4 | Closed | Own drop cap beside the PDF of Word |
| 5 | Closed | `beta.mjs` on this exe. Not repeated with an own document |
| 6 | Closed, see B and C | Own report pasted at the end, in the middle, over everything and over a selection across sections. Word opens the results. Undo gives back the text and the sections, also in the saved file |
| 7 | Closed | Own document with two controls and a watermark |
| 8 | Closed | Title of the window, title bar, and the version in the settings |

### Faults

**A. Important, rare. A font of Office that the browser refuses is replaced without a notice, and it need not be damaged.** `src/app/fonts.ts` (`look`), `src/editor/core/styles/font-faces.ts` (`loadFonts`).
`PMingLiU`, as Office keeps it on this PC, passes the checks of `office_fonts.rs`, and WebView2 refuses it (`FontFace.status` is "error"). A document of 12 pages in Word has 10 here. There is no
notice, F9 does not ask, and it writes wrong numbers in 8 of 12 entries: chapter 3 goes from page 3 to 2, and chapter 12 from 11 to 10. Export goes through the same check. This is finding 1 again, for one font.
The handoff knows it as "a font damaged inside", but here the file is the one Office downloaded and Word uses it. Every other face that the test asked for, from the 28 families in that folder, loads, Aptos included, so few
people will see it. **Fix:** after `loadFonts`, count as missing a font whose face ended in "error". The notice and the question then work as they are. Until then the README is not exact when it says that a notice names every missing font.

**B. Minor. Pasting over a selection that includes a section break changes the footer of the last section.** `keepHeaders` in `src/editor/core/clipboard/plugin.ts` protects the section where the selection starts, which
is the one that goes away, and not the one where it ends. With Ctrl+A and paste, a last section that had an empty footer shows "Pie DOS", that of the document pasted. Pasting without a selection is right. What Word does in this case was
not compared. **Fix:** use the section of the end of the selection.

**C. Minor. A picture watermark in a pasted header is lost on saving, without a word.** Its relationship belongs to the other document, and the writer leaves out what it cannot resolve. The file is valid and the text of the header
arrives. Beta.1 lost the whole header, so it is not a step back. **Fix:** say what was not pasted.

**D. Minor. What is typed while a file is loaded again is lost.** `reload` in `src/app/files.ts` now waits up to 400 ms for fonts between reading the file and changing the editor, and the keys still go to the old one. Seen
with fonts delayed on purpose. It needs a click on "Volver a cargar", a font not used before, and typing at once. By the code, saving a `.md` as `.docx` has the same wait. **Fix:** `holdKeys`, as in a new document.

### Fonts

- **Reach.** The page gets only fonts found in the folder, by an id. Links out of it, files changed later and paths are refused. No way out was found, reading the code and trying addresses in the app.
- **Faces.** 28 families of Office, five of Windows and two invented ones in one document, each in regular, bold, italic and both. The two invented ones are named in the notice. With the exception of A, every face asked for loads.
- **A font that arrives late.** With 2.5 s of delay, simulated in the page, the document opens after 0.6 s. What is typed meanwhile stays whole, with the focus and the cursor in sight, and the 15 pages of Word are there at the end.
- **Start.** Ten restarts after a kill took from 0.5 to 0.9 s on a busy PC. That is not a verdict on speed.

### Saving

Three documents open at once, each edited and saved, with nothing of one in another, and Word opens them. Two unsaved ones, one in Aptos, come back after a kill. `contentOf` did not change. On this exe pass `beta`, `cards`, `fonts`, `marks`,
`contract`, `proposal`, `merge`, `messages`, and the groups `files`, `window`, `clipboard`, `restart`, `crash` and `twins` of `shell.mjs`.

### Tests

Eighteen pieces of the fixes were undone one by one in a copy of the repository, and their tests run again. Those of `crates/docx` passed, but were not tried without their fix. Those of sections, styles, rows, columns, borders, numbers, drop caps, late fonts, missing fonts, the name of the build and the notices fail, as they should.
In `office_fonts.rs`, compiled apart, so do those of links, replaced files and versions. These pass without their fix, so nothing protects it:

- `keepHeaders`: `behavior.test.ts` passes without it, which is how B went unseen.
- `uncover` of the find panel: `find.browser.test.ts` passes without it. Here it worked in the real app.
- The check that every table of a font is inside the file. The cut font of the test fails for another reason, a table that is read.
- `keepLineInSight` has no test in the browser. `cards.mjs` checks the line of the cursor, but was not run without it.

### The READMEs

True, with 51 documents in the corpus, except for two phrases. "Several windows" in the root one: Doclight has one window, and what is tested is a second launch that hands over its files. And the notice for every missing font, by A.

### Not checked

- The installer, "Open with", paper, and the same list as in the review of beta.1.
- Real Ctrl+C and Ctrl+V with whole documents. The page got its own clipboard, so as not to touch the one of the user. `shell.mjs clipboard` uses the real one, apart, with a short text.
- Pasting sections with tracked changes on, borders measured from the text in own documents, and side panels other than cards, find and notices.
- `native.mjs`, which needs another build, `start.mjs`, the `panic` and `licenses` groups, and the whole suite of the interface. 118 of its tests were run, in eight files, and the 69 of `crates/docx`. All pass.

### Answers, for beta 3

Checked in the real app, hidden, with a build that has these corrections. Without its correction, each of the new tests below was run and fails, except the
steps added to `beta.mjs` and `fonts.mjs`, which were only run with it.

- **A.** Fixed in d94c22a. A face that ends in "error" makes its font count as missing, with the same notice and the same question before F9, the table of contents
  and the PDF. The question about page numbers now also comes in a document that was never saved, because the numbers stay in it. With the `PMingLiU` of this PC, the
  notice and the question appear. `tests/app/fonts.test.ts` and `fonts.mjs`.
- **D.** Fixed in 47de74b. The keys wait and are repeated in the document that was read, with the cursor where it was, or in the one that was open if the file cannot be
  read. The same when a text file becomes a `.docx`. Backspace, Delete, the arrows and what is pasted with the keys were lost in every wait of this kind, also in a new document, and
  now they are repeated. Not covered: text composed with an input method, as in Chinese or Japanese. `tests/app/files.test.ts` and `beta.mjs`. The arrows and the paste are only tried in the first.
- **C.** Fixed in e53feb7 and 7ba4ebe. The images that a kept piece names are copied with it, in the text, headers and notes. A picture watermark pasted with its header is in the
  saved file, and Word shows it. What needs more than images, as a chart or an embedded object, stays out, and a notice says how many. Before, it was shown
  and disappeared on saving. `features.rs` of `crates/docx` and `behavior.test.ts`.
- **B.** Fixed in 7ba4ebe. Measured in Word through its own commands, without the clipboard. When the end of a section is deleted, by a paste, a key or typing over it, the section that
  follows keeps its page setup, and also the headers and footers it was taking from the ones before. Doclight does the same, in `plugins/sections.ts`, for all of them. Typing over the end of a
  section left the text in the section before, and that is fixed too. **One change to what this review called right:** pasting sections without a selection. In Word, a section that takes its
  footer from the one before then shows that of the pasted one, and now it does here. `commands.test.ts`, `behavior.test.ts` and `beta.mjs`.
- **Tests.** `keepHeaders` is gone, and what replaces it fails without it. In 613275d, `uncover`, `keepLineInSight` and the check of the tables of a font have theirs.
- **The READMEs.** Corrected both phrases.

## Review of beta.3

25 December 2026. `doclight-beta.exe` of 6a72813 (SHA-256 `d26c8f59…353949`), run hidden with its own data. The changes are those of 1436aa6..6a72813. The documents
were made by Word 365 for this review and are not in the corpus. The full comparison with Word is a separate review.

**Verdict: hand it over.** The corrections close the findings. No text, object or file was lost in anything tried here. What is left is minor, and two of the faults are new in this beta, A and B.

### What was checked

| # | State | How |
|---|---|---|
| 1. PDF and printing | Closed, see C | Own files of 14 and 196 pages, with far pictures, a PNG of 11000×8000, broken ones, and old formats. All the pages come out, the question and the notice count well, and the file on disk does not change. Typing during the export goes to the document. Closing the window during it leaves no half file. A folder that disappears gives a notice |
| 2. Objects to another document | Closed, see F | Two charts (one linked to an outside workbook), two SmartArt, an embedded Word file, WordArt, pictures in header and notes. Whole document copied, source closed, pasted once and twice, undone, redone, cut and pasted back, saved each time and opened again. No repeated, missing or orphan part. Word opens the four results it was given without repair |
| 3. Typing after a click | Closed for the text, see A and E | About 900 clicks over a grid at 1180 and 820 px and at 67 %, in columns, tables and next to floating pictures. After each, a letter and an undo, and the text is whole. In right-to-left and left-to-right text cut by a page, all lines right, also at 125 and 150 % |
| 4. Typing during a reload | Closed, see D | Five kinds of change made by another program, the same paragraph included. What was typed arrives whole and in order, and undo takes only that |
| 5. Pasted sections | **The author is right** | See below |
| 6. Cells and joins | Closed, see B | Own merged cells and joins with tracked changes, accepted and rejected, equal to Word paragraph by paragraph |
| 7. Saving | No step back | See below |

**5.** In Word, through `FormattedText`, `InsertFile` and `InsertXML`, a section that inherits its footer shows the one of the pasted section after a paste before it. The three agree, and Doclight's saved file has the same
footers, headers and orientation. Ctrl+V of Word itself was not used, so as not to touch the clipboard of the person.

**7.** Four documents with unsaved work, two of them with objects pasted from a third. The app was killed. All four came back, each with its own text, and after saving no part was missing. The files on disk had not been touched before that. `contentOf` did not change.

### Faults

**A. Minor, new in this beta. A click in the right margin beside a floating picture can send the cursor to the end of the paragraph.** `nearestInLine` in `src/editor/core/plugins/clicks.ts`. When `posAtCoords` finds nothing in the paragraph, the
result is the `end` of the whole paragraph and not that of the line. With one column it was 1 line in each of two documents, of 34 and of 204 lines, always 336 px away. With two columns and a paragraph that goes on in the next page it was
7 or 8 of 28, and the cursor was on the next page, out of sight. Beta.2 stays at the right height in all of them. What is typed is not lost, and undo takes it back. **Fix:** fall back to the end of `line`.

**B. Minor, new in this beta. Splitting a merged cell that begins with a table repeats a letter.** `splitCell` in `src/editor/core/commands/tables.ts`. If the last block of the first column is a table, an empty paragraph is added to `own`, and
its size is then counted when cutting the first cell, so the cut starts two positions late. "Hola mundo" goes to its place and an extra "H" stays in the first cell, also in the saved file. **Fix:** measure `own` before adding the paragraph, and insert it.

**C. Minor. Exporting a second document while the first is being made does nothing, and its notice never goes away.** `output` in `src/app/output.ts`. It says "Preparando las páginas de B", B has no PDF, and the notice stays after A ends, because
`dismissTag` only takes the one of A. The person may believe that it is still working. **Fix:** say that another export is under way, and remove that notice at the end. In the same file, closing the tab during the export gives
an error in English inside the Spanish notice, "The view has no pagination".

**D. Minor. After a reload the cursor is kept as a number.** `showAgain` in `src/app/files.ts`. If the other program added text before it, what is typed lands inside another word, as in "pueAbc finrto". Nothing is lost.
**Fix:** look for the same paragraph, or go to the start of the one at that place.

**E. Minor, also in beta.2. One click on a header or a footer, and typing, writes where the cursor was before**, maybe out of sight. It opens with a double click, as in Word.

**F. Minor, also in beta.2. Comments do not go with the text to another document, and nothing says so.** The notice for what cannot come does not count them.

### Tests

Twenty-eight pieces of the corrections were undone one by one in a copy of the repository, twenty of the interface and eight of `crates/docx`, and their tests run again. Twenty-two make a test fail, as they should. Six do not:

- `MOVES_ONLY` in `track/rewrite.ts`. The test that splits a cell with changes tracked passes without it.
- The headers, footers and notes in `undrawnIn` (`src/app/undrawn.ts`). A chart that is only in a header could stop being named before the PDF.
- `pasteCopied` in the paste of the menu (`src/shell/commands.ts`). No test names it.
- `drop_added` in `unused.rs`, and the ready drawing of a diagram that was just added in `copies.rs`.
- `ignoreMutation` of tabs. `clicksPlugin` settles the same clicks by itself, so this one is no gap.

On this exe pass `beta`, `clicks`, `objects`, `output`, `fonts`, `marks`, `cards`, `contract`, `proposal`, `merge`, `messages`, and the groups `files`, `window`, `clipboard`, `restart`, `crash` and `twins` of `shell.mjs`.
The PDF of 200 photographs did not end in its 100 seconds with the PC busy. Repeated alone, it did in 21.

### The READMEs

What changed in them is true, with three exceptions, all small:

- `src/editor/core/README.md` says that a click "never leaves the old cursor for the next key". By E, not in headers and footers. And by A, it is not always the nearest line.
- `apps/doclight/README.md` says that Doclight "tells you when it finds something it cannot show". Gradients and arrowheads are not drawn and nothing says it, as `handoff/layout.md` admits. One line under "Known limits" is enough.
- The "Not tested" list of the root README leaves out the full disk, which the one of Doclight has.

### Not checked

- Printing on paper, and the dialog of Windows beyond opening it. Installer, "Open with", network and cloud folders, and a full disk.
- Real Ctrl+C and Ctrl+V with whole documents. The page got its own clipboard, so as not to touch the one of the user. `shell.mjs clipboard` uses the real one, apart, with a short text.
- Groups of shapes in own documents, since Word would not make them hidden. `objects.mjs` covers them with file 35.
- Clicks on text with tracked changes in right-to-left paragraphs, and in the notes at the foot of the page.
- `native.mjs`, `start.mjs`, the `panic` and `licenses` groups, and the whole suite of the interface. Only the files of the corrections were run.

### Answers, for beta 4

What Doclight has to do was measured in Word 365 before each correction. Each of the new tests was run without its correction and fails.

- **A.** Fixed in bfe2f01. The place that is found has to be in the line that was clicked. If it is not, the nearest letter of that line is taken. `tests/layout/clicks-beside.test.ts`.
- **B, and finding 26 of `tools/word-qa/FINDINGS.md`.** Fixed in b891ca3. A cell that has a table in it keeps all its content in the first cell when it is split. With "Suggest changes" on, Word
  merges, splits, adds and takes out columns without marking it, so there is nothing to accept or reject afterwards, and now Doclight does the same. Rows are marked, as before.
  Whole rows that are merged become one. `tests/editor/tables.test.ts` compares 21 cases with what Word has after saving, opening, and accepting or rejecting (`tests/editor/word/tables_in_word.py`), and `beta.mjs` does it in the app.
- **C.** Fixed in 8981764. A second PDF says which document is being prepared, no notice stays, and closing the tab before the pages are ready says so in the language of the app. Closed later, the PDF is finished and a notice says it. `tests/app/output.test.ts` and `output.mjs`.
- **D.** Fixed in 272eb39. The cursor goes to the same words, wherever they are now. If they are gone, to the paragraph at that place. `src/app/place.ts`, `tests/app/place.test.ts`, `files.test.ts` and `beta.mjs`.
- **E.** Fixed in 80437ab and 94ac107. In Word, one click on a header or a footer puts the cursor in the nearest line of the text of that page, and it is what it does now. `tests/layout/clicks.test.ts` and `clicks.mjs`.
- **F.** Fixed in d26858e. As in Word, a comment goes when all of its text is copied, with its replies, author, date and state, and does not when only a part is. Copied inside its document it is repeated. Word has no
  comments in notes, headers or footers, and leaves them out in silence. Doclight does too, and says how many. `behavior.test.ts` and `objects.mjs`.
- **Tests.** Five of the six have theirs, in b891ca3 and f5c8345. `ignoreMutation` of tabs has none, for the reason given above.
- **The READMEs.** The three lines are corrected.

New, and not corrected. **In a section with columns, a floating picture that text goes around is not well laid out.** It can be drawn in another column, with a hole where the text avoids it, and text can go over the bottom margin.
