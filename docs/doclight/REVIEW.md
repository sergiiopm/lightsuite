# Independent review of the beta candidate

25 December 2026. Commit 47f1b13 and the `doclight.exe` built from it, driven hidden with its own data
folder. The files were written for this review, not taken from the corpus, unless it says so. Word 365 was the judge.

**Verdict: not ready for real work yet.** Opening, saving and recovering are solid. Findings 1 to 5 lose or leak
content, or spoil common documents, without a warning. All five look like small fixes. After them it is fit for
a beta.

"Confirmed" means seen in the real app. Lines are those of 47f1b13, under `apps/doclight` unless another path is given.

## Serious

### 1. Mail merge, one file per row, replaces existing files without asking
Confirmed. `src/app/host.ts:44`.
1. Put an `Ana.docx` in a folder.
2. Merge a list that has a row "Ana", with "One file per row", and choose that folder.

`Ana.docx` is replaced, with no question, and the panel says "3 files saved". Running a merge again destroys any
letter corrected by hand. **Fix:** look for existing names before writing the first file, then ask once whether to
replace them, or number the new ones.

**Answer:** fixed in 5d44841 and 07c7571. All the names are looked for before the first file, and one question offers to replace them, to
number the new ones or to cancel. If a file fails halfway, the panel says how many were saved and why it stopped. Test "one file per row asks once before
replacing" in `tests/app/leaving.test.ts`. Numbering was also tried in the Windows app, and the old file kept its content.

### 2. Mail merge loses images that are not in the saved template
Confirmed for both results. `src/app/host.ts:41-44`, `src/app/files.ts:89-94`.
1. Open a saved `.docx` with merge fields, insert an image, do not save.
2. Merge to one document, or to one file per row.

The merged document shows empty images, and the saved files have no `word/media`. Nothing warns. The letters start from the
template on disk, which does not have the image yet. From the code, not run: with a template that was never saved,
"one file per row" copies no image at all, and `copyMedia` (`files.ts:101`) only walks the body, so a logo in a
header is lost too. **Fix:** make the copies from the open session instead of the disk. Also make the
engine refuse a `mediaId` it does not have, so that a lost image is an error and never a silent save.

**Answer:** fixed in 5d44841 and 5b6399a. The images come from the open session, also those of headers, notes and text boxes, and with a template
never saved. The rest of the package still starts from the file on disk, if there is one. The engine refuses an image it does not have, and the app says so. Test "merged letters have the images of
the open document" in `tests/app/leaving.test.ts`. In the Windows app, photo and logo were in every file, with a template saved and never saved.
An image that a Markdown file cannot read, as those of the web, leaves its text in the Word copy, with a notice.

**Answer, engine:** fixed in 5b6399a. Saving a `mediaId` that is not in the package, in the text, a shape, a header, a note or
a comment, is the error `missingImage` and writes nothing. A file that already came without one of its images can still
be saved. Tests: `an_image_the_package_lacks_is_an_error` in `crates/docx/tests/features.rs`, and "an image that is not
there" in `src-tauri/tests/app/native.mjs`.

### 3. Deleted comments and footnotes stay inside the saved file
Confirmed. `src/app/session.ts:236`.
1. Open a file with a commented paragraph and a paragraph with a footnote.
2. Select both paragraphs, delete them, save.
3. Read `word/comments.xml` and `word/footnotes.xml` in the file. Both texts are still there.

A contract can reach the other party with an internal comment its author believes deleted. The core has
`partsForSaving` for exactly this, and the shell calls `getParts`. No product code calls `partsForSaving`. The tests
and Word QA do (`tools/word-qa/editor/page.ts:45`), so they check a save that the app does not make. "Delete comment"
removes its text (from the code). **Fix:** use `partsForSaving` in `content()`, and test through the app's own save.

**Answer:** fixed in 5d44841. `contentOf` in `src/app/content.ts` is the only way out, for save, save as, recovery copies, text copies and merged
letters, and Word QA saves with it too. Test "deleted comments and notes are in no file" in `tests/app/leaving.test.ts`. In the Windows app, the text of a
deleted note and of a deleted comment is in no part of the saved file. Deleted images leave the package since 5b6399a.

**Answer, engine:** the same happened with a deleted image, chart, header or link: its file or address stayed inside the
`.docx`. Fixed in 5b6399a (`crates/docx/src/unused.rs`). Tests: `what_is_deleted_leaves_the_file` empties every file of the
corpus, and `what_stays_keeps_its_parts` deletes blocks one at a time. Word opened the 94 files they write.

### 4. Text typed after a footnote is written as superscript
Confirmed. `src/editor/core/commands/insert.ts:176`.
1. Type "uno", press Ctrl+Alt+F, type the note, press Escape.
2. Type " sigue".

" sigue" takes the `FootnoteReference` style, on screen and in the file. Word goes on with normal text (checked).
It happens with every note written in the middle of a sentence. The tests insert notes and never type after them.
**Fix:** the style of a note mark must not pass to what is typed next.
**Answer:** fixed in 609306a. Typing after a note, comment, reference, link or equation takes the format of the text beside it. `tests/editor/browser/typing.test.ts`
types 42 scenarios with the keyboard, one of them a whole document, and compares the structure with what Word left for the same steps.
It still failed in the app once the note had text. Fixed in 8fb7cd2, test "writing a note does not change what is typed after its mark" in `tests/editor/fields.test.ts`.

### 5. A page break stays inside the paragraph, so a heading takes the cover with it
Confirmed, and compared with Word. `src/editor/core/commands/editing.ts:79`.
1. New document. Type "Portada", press Ctrl+Enter.
2. Press Ctrl+Alt+1 and type "Titulo".

"Portada" also becomes Heading 1. The outline and the table of contents show "Portada Titulo" on page 1, and a table of
contents inserted there lands on the cover. Word leaves three paragraphs, with the break alone in the second. This is
the first thing anyone does in a proposal with a cover. **Fix:** split the paragraph when inserting the break, as Word does.
**Answer:** fixed in 609306a, for page and column breaks. Section breaks already split. Same test, and the 46 files of Word QA stay identical when
only opened and saved. Inside a table cell the break stays in its paragraph, where Word splits the table.

## Important

### 6. The first letters after Ctrl+N go to the previous document
Confirmed. `src/app/files.ts:58`. Press Ctrl+N and type "Hola" at once. The "H" is added to the document that was open,
which becomes modified, and the new one says "ola". The same happens while a file opens. Main has a fix since 3b5041d,
not in this candidate and not reviewed here.

### 7. Typing right after inserting an image deletes the image
Confirmed. The new image stays selected, so the next letter replaces it. In Word, typing with a selected picture kept it
(checked by automation). Ctrl+Z brings it back, but the user may be looking at the text.
**Fix:** put the cursor after the image, or make typing with a selected image write after it.
**Answer:** both, in 609306a, also for shapes and equations. A click still selects them. Test "a selected object" in `tests/editor/browser/typing.test.ts`.

### 8. In Spanish, Ctrl+G does nothing
Confirmed. `src/shell/keys.ts:10`, `src/shell/commands.ts:112-142`. Ctrl+G saves in Spanish Word. Here it is swallowed without a
word and the document stays unsaved. Ctrl+N is bold there and opens a tab here, and the bar shows N, K and S,
which invites those keys. The README says that the shortcuts follow Word in each language.
**Fix:** at least make Ctrl+G save in Spanish. The rest is a decision for the owner.

**Answer:** Ctrl+G saves in Spanish since 5d44841. Ctrl+S, Ctrl+N and Ctrl+B keep their universal meaning by decision of the
owner, and the README says so. Test "Ctrl+G saves in Spanish" in `tests/app/files.test.ts`, and tried in the Windows app.

### 9. A rare failure of `ReplaceFileW` can delete both copies of a file
From the code and Microsoft's documentation, not reproduced. `src-tauri/src/disk.rs:118` and `138`. Without a backup name, error
1176 (`ERROR_UNABLE_TO_MOVE_REPLACEMENT`) means that the old file is already gone and the new one keeps its
temporary name. If the `rename` that follows also fails, as with an antivirus or a sync client holding the file, the
code deletes the temporary file. The text is then only in memory. **Fix:** pass a backup name, or keep the temporary
file and name it in the error when the target no longer exists.

**Answer:** fixed in 5cb9fc9. The old file keeps another name during the swap, so error 1176 moves nothing. If the swap stops
half way (1177), Doclight tries for a second more, then puts the old file back. If that fails too, the new content stays as
`name (Doclight 1).docx` and the error `copyKept` says where. Tests in `src-tauri/src/disk.rs`:
`a_save_never_ends_without_a_copy_on_the_disk` goes through 1175, 1176, 1177 and an unsupported drive, with every way the next
steps can fail, and `waits_for_who_holds_the_new_file`. The errors are simulated: none has been seen in a real disk.

### 10. `leftover.rs` can end the browser of a Doclight that is alive
Confirmed, only with a data folder of its own. `src-tauri/src/leftover.rs:31`, `src-tauri/src/lib.rs:106`.
1. Start with `DOCLIGHT_DATA_DIR=C:\x\data`.
2. Start again with `C:\x\.\data\`.

The single instance uses a hash of the text of the path, so both run. The second one ends the browser of the first, whose
window stays dead. The installed app has a fixed identifier and I found no normal way to reach this.
- **Another app:** it only ends `msedgewebview2.exe` that has our lock file open, so an antivirus or another app is safe.
- **Reused pid:** there is a gap between `RmGetList` and `OpenProcess`. If the browser ends and its number goes to the
  WebView2 of another app in that instant, that one is ended. It is extremely unlikely, but it cannot be excluded.

**Fix:** hash the canonical path. After `OpenProcess`, compare the start time with `Process.ProcessStartTime`, which
Restart Manager already gives.

**Answer:** fixed in 07c7571, both parts. Tests: `a_data_folder_has_one_instance` (`src-tauri/src/lib.rs`), the group `twins` of
`shell.mjs` with the same steps in the real app, and `a_number_taken_by_another_browser_is_left_alone` (`leftover.rs`), with a
process of the same name and number and another start time.

### 11. If the page crashes, the window stays dead
Confirmed with `Page.crash`. Nothing listens to `ProcessFailed`. The window does nothing, the first close is ignored and the
second, more than 4 s later, works. The recovery copies are kept. **Fix:** on `ProcessFailed`, load the page
again, which already offers the recovery.

**Answer:** fixed in 07c7571. The page loads again and offers the recovery. If what dies is the whole browser, the app starts
again and offers it too. After four crashes in a minute, or if the browser dies in the first 10 s, a message says so instead of
trying for ever. Test: group `crash` of `shell.mjs`, which kills both.

### 12. A panic in the engine closes the app
From the code. `src-tauri/Cargo.toml:51` sets `panic = "abort"`, so the "internal error" that `on_large_stack`
(`crates/docx/src/session.rs`) prepares can never happen: every tab goes down, back to its last recovery copy. About 20,800
mutated files caused no panic, so the risk is low. **Fix:** `panic = "unwind"` in the app, and measure the size.

**Answer:** fixed in 07c7571. The exe goes from 7.3 to 12.8 MB, or to 10.0 MB with `opt-level = "s"` for everything but the engine,
which is what is set: opening and saving 300 pages takes the same. Test: group `panic` of `shell.mjs`, on a release exe built with the feature `test-panic`,
where the engine panics when a document says so: that tab shows an error and keeps its text, the file is untouched, and the
other tab and later saves work.

## Minor

13. **Comments and changes are signed "Doclight"** until a name is set (`src/features/settings/store.ts:55`). A contract would
    reach the other party like that. Ask for the name the first time. Confirmed.
    **Answer:** fixed in 139ee6c. The first note signed "Doclight" has a field for the name, in the margin, and the keys stay in the text or the comment. The
    name also signs what was written before since the app opened, in every open document. Tests "asks for the name in the first comment or change" in
    `tests/features/app.browser.test.ts`, "signs" in `tests/features/palette.test.ts`, and `src-tauri/tests/app/contract.mjs`, that reads the authors in the file.
14. **Merged documents have no recovery copy** until they are edited (`files.ts:362` follows changes only). From the code.
    **Answer:** fixed in 5d44841. Any document that starts with unsaved work gets its copy after 3 s, templates too. Part of the test
    "merged letters have the images" in `tests/app/leaving.test.ts`.
15. **A kill during a save leaves `~doclight-*.tmp`** beside the document for ever. Confirmed in 6 kills. The
    document was whole every time. Clean them on the next save.
    **Answer:** fixed in 5cb9fc9. The next save of the same document removes them once they are 10 minutes old, as a newer one may
    be of another PC in the same network folder. If the document is missing they stay, because they may be its only copy.
    Test: `removes_what_a_killed_save_left_but_never_the_only_copy` in `src-tauri/src/disk.rs`.
16. **"Discard" in the recovery question** deletes every document at once, with no dates, no choice for each one and no second question.
    **Answer:** fixed in 5d44841. Each document has its date, its folder and a box. "Discard" asks again, Escape and "Not now" keep everything, and what is
    not marked stays for the next time. Test "recovers the documents one chooses" in `tests/app/leaving.test.ts`.
17. **Recovering a file that is already open** gives two tabs with the same name, and saving asks for a new
    one. Say in the tab that it is recovered. Confirmed.
    **Answer:** fixed in 5d44841. The tab says "(recovered)" until it is saved, and a notice says that the file is open in another tab. Saving still asks for a
    name, so that neither replaces the other. Test "a recovered file that is already open", and tried in the Windows app after killing it.
18. **Pressing Alt+F4 several times** queues the same question as many times. Confirmed.
    **Answer:** fixed in 5d44841. While it asks, closing again does nothing. Test "closing the window again while it asks" in
    `tests/app/files.test.ts`.
19. **Extreme documents freeze the window**, and the other tabs with it: one paragraph of 1.6 million letters, in a file
    of 4 kB. Tables of 2,500 rows and paragraphs of 72,000 letters are fast.
    **Answer:** much shorter, not gone. Commit bc12277, test `tests/layout/long.test.ts`. In the browser build, the longest stop
    went from 2.7 s to 0.6 s when opening, and from about 2 s to 0.2 or 0.4 s for each key. Finding the pages now goes in slices. What is
    left is Chromium laying out the paragraph again as one piece. It grows with the length and cannot be sliced.
20. **Documents without fonts of their own** appear in the interface typeface, where Word uses Times New Roman, and the size box is empty. Confirmed.
    **Answer:** fixed in 39db774, test "uses Word's own font and size" in `tests/editor/styles.test.ts`. Times New Roman 10 pt applies
    on reading only, so saving adds nothing to the file.
21. **The number of a footnote disappears** while the note is being written. Confirmed.
    **Answer:** fixed in 6b339e2, test "a note that is being written" in `tests/layout/notes.test.ts`, with notes from a file, new ones
    and those with their own mark. The number is drawn over the editor and is never text.
22. **No automatic corrections:** straight quotes, `--`, `(c)`. Lists with `- ` and `1. ` do work.
    **Answer:** done in 609306a, each with its own Ctrl+Z. Test "corrections while typing" in `tests/editor/browser/typing.test.ts`. Quotes follow the language of the
    text, measured in Word. Capitals are off by default. The core has the option `autoCorrect`. The setting in the interface is pending.
    The settings have a tab "Writing" since 139ee6c, with one box for each correction. Test "changes settings at once" in `tests/features/tools.browser.test.ts`.
23. **The palette is literal:** "page number" gives "Section and page numbers" first, and "plantillas" and "administrar estilos" give nothing.
    **Answer:** fixed in 494c9d8. It compares the start of each word without accents or endings, and each action has other names in both languages. "page
    number" gives "Insert page number" first, "plantillas" the templates and "administrar estilos" the styles. Tests `tests/features/palette.test.ts` and "finds" in
    `tests/features/app.browser.test.ts`.
24. **Contrast in the light theme:** 3.7 to 1 in the text of the empty outline, 4.1 in "Mixed styles" and in the "Ctrl K" hint. The dark theme passes.
    **Answer:** fixed in 494c9d8, changing `--ink-3`. The dark theme also had one text at 3.7, the keys of the marked row of the palette. A test measures
    every text of the window over the color behind it, in both themes, with 4.5 as the least. It is in `tests/features/app.browser.test.ts`.
25. **No key goes from the text to the bar.** F6, Alt and Alt+F10 do nothing. The palette covers most of it.
    **Answer:** fixed in 5d44841. F6 goes from the text to the bar, the outline, the open panel, the status bar and the tabs. Shift+F6 goes back, and Escape returns to
    the text. Alt and Alt+F10 still do nothing. Test "F6 goes from the text to the bar" in `tests/app/editing.test.ts`.

Found afterwards by the tests of real use:

26. **Text after a footnote is still written as its mark** if one writes something in the note, and so are the paragraphs that follow. Finding 4 again.
    Writing the note clears the stored format, and `paragraphMarkPlugin` does not set it again. Test "the text goes on as normal after a footnote" in `proposal.mjs`.
    **Answer:** fixed in 8fb7cd2, and that test passes in the Windows app.
27. **A double click took the space after the word**, as WebView2 does on Windows, and typing over it joined two words.
    **Answer:** fixed in 609306a. Test "suggests changes" in `contract.mjs`.
28. **Suggesting 950 over 900 keeps the 9**, and marks "00" and "50". Word marks both numbers whole. The text is right after accepting or rejecting. Same test.
    **Answer:** fixed in 8fb7cd2, and that test passes in the Windows app.

## Safety with hostile files

Nothing got through. Tried in the app or in the engine:
- DTDs and entity bombs are refused. Nested tables, absurd spans and measures, cyclic styles, a 900-megapixel PNG and zip entries
  with `..` are harmless. Nothing is extracted to disk.
- Linked images, `INCLUDEPICTURE`, a remote template and an SVG with a script and a remote image made no request to a local server.
- `file:` and UNC links are refused, `javascript:` and `data:` ones have no address. CSS in names and colors has no effect.
- Pasted HTML with scripts, handlers, frames and styles leaves only the text.
- The CSP and the Tauri permissions are tight.

Defence in depth: `read_file`, `export_text` and `export_pdf` accept any path (`src-tauri/src/commands.rs`). A script in the
page could read the user's files. Accept only paths that came from a dialog, a drop or the command line.

**Answer:** done in 07c7571 (`src-tauri/src/allowed.rs`), also for the recent files and for what is right inside a folder that
was picked. Tests: `only_what_the_user_pointed_at`, and "other files only if the user pointed at them" in `native.mjs`. Opening
and saving documents still take any path, but only of the types Doclight opens.

## What worked

- Save, save as, a name without extension, `.md` copies, a read-only folder, a file changed or deleted outside, closing with
  several modified tabs, typing during a save, recovery with two documents, undo back to "saved".
- Disk full, with a simulated error: the message is clear and the document stays modified.
- Eight files saved by LibreOffice: identical content when untouched. After changing nearly every paragraph, the same pages, tables,
  images, notes and changes in Word.
- A contract with comments and tracked changes: suggesting, replying, accept all, reject all, undo. Word opens the result with the right changes.
- Light and dark, 820 and 1440 px, 100 and 150 %, Spanish and English: nothing cut or outside the window, and every button has a name.

## Code

- `src/layout/engine.ts` has 1,846 lines, three times the next file. It is the part nobody would dare to touch. Split it by phase.
- Test suite: 595 pass, 1 skipped (`tests/layout/word.test.ts`, when the engine CLI is not built).
  **Answer:** the slow random test of `tests/editor/track.test.ts` runs in groups since 609306a, under a second each, and covers more edits since 8fb7cd2.
- The tests go around the shell where it fails: findings 1 to 5 live between the tested functions and the app.
  Write a proposal, a contract and a merge in the real app, and check the saved file.
  **Answer:** written in 7e8dbf1, `proposal.mjs`, `contract.mjs` and `merge.mjs` in `src-tauri/tests/app`. They use the keyboard, the mouse and the file dialogs of the hidden
  Windows app, and read the saved file with their own code. At 47f1b13 they fail for findings 1 to 5. They found 26 to 28 on the way, and
  every step passes at 8fb7cd2.

## Public repository

- **Personal data:** a personal email address is the author of some commits. Decide before the history is published.
- **Local paths:** `doclight.exe` holds about 200 paths with the Windows user name, from Rust. Build with `--remap-path-prefix`.
  **Answer:** `node src-tauri/release.mjs` builds without them, and fails if the exe names the folders of the PC. Commit 99591e8.
- **Notices:** there is no list of third-party licenses, and MIT, BSD and MPL ask for their notices with the binary. The licenses
  themselves are compatible, and the font has its OFL file.
  **Answer:** the settings open the list since 139ee6c, "Third-party licenses". The list itself is of the native side.
  **Answer:** `src-tauri/THIRD-PARTY-NOTICES.txt`, written by `src-tauri/notices.mjs` from what is really linked and bundled (229
  components), goes in the installer. `backend.showNotices()` opens it. `notices.mjs --check` fails if it is old. Commit 99591e8.
- **Development tools:** `npm audit` reports `vite` (critical) and `source-map-js` (high). Neither ships in the app.

## Not checked

- A real full disk (needs administrator rights) and a real power cut. Killing the process was used instead.
- Installing, updating, uninstalling and file associations.
- Paper and the print dialog. PDF export was run, and its pages were not compared with Word.
- Network and cloud folders, an elevated instance, a screen reader, a real input method.
- A pixel comparison with the approved design. The screens were only looked at.
- `leftover.rs` with a reused pid, reviewed only by reading.
