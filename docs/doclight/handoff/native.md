# Native side handoff

## Where 1.0 is, 31 December 2026
- **It is beta 10 with another name for who looks at it.** After the five days of use only what it prints changed (see *Printing* below), and nothing in the way of compiling it.
- **What nobody sees still has the names of the beta**, on purpose: the identifier `com.doclight.beta`, the folder of the data, the ID of the window for the taskbar and the types `DoclightBeta.*`.
  From them hang the settings, the recent documents, the recovery copies, the jump list, the pins and what people chose in *Default apps*, which Windows lets no program choose again. Do not "clean" them.
- **Its installer takes the place of the beta** (`windows/hooks.nsh`), and the line of the beta in the list of Windows goes the last. While it is there, the launcher runs the installer again.
  Tried in a new Windows 11 with everything chosen, pinned and not saved, cut halfway, with the exe of the beta in use, by hand with the beta open, and over 0.2.6.
- **1.0.1** is 1.0 without the keys of the browser, with which what was not saved could be lost (see *How it works*).
- **1.1.0** has several windows. A tab pulled out of the bar has its own, and goes on in it with its unsaved changes and with what can be undone.
  A window taken by its only tab to the bar of another one joins it, in the place where the pointer is (see *How it works*).
- The exe and the installer are in `doclight-candidate-1.1.0-final`, next to the other worktrees.
- **Updating a table of contents keeps its levels** (e5d00aa). `tocLevels` answers with the range of its `\o`, or the deepest of its `\t`, or all nine. A new table takes three. Other levels chosen in the dialog are written in the instruction.
- **Memory of the page tests.** In beta 8 they lost some processes for lack of memory with four at a time, and three files among them were never named nor repeated, so the READY of the script was not whole.
  Run again whole with two at a time, over the same build, all 63 files pass at once, 1227 tests, in three minutes and without reaching 8 GB.
- Since then `candidate.mjs` runs them after the exe, two at a time, and compares what passed with the files on the disk, so that one that is lost cannot go unseen.
- To build it again and run every test, from `apps/doclight` (21 minutes):
  `node src-tauri/candidate.mjs <worktree> <new folder> [commit]`. With `--only <text>` it runs some steps again and copies nothing.

### Después
1. A drawing in Barlow Semi Condensed is drawn in Times, on the page and in the PDF, with no notice. `find_fonts` finds its files among those of Office, and the page never gets them.
2. "Reemplazar todo" does not change the text in boxes, although the search counts it.
3. Text that is turned in its box (`vert270`) is drawn straight, and is cut in the PDF without a notice.
4. Closing the app and opening it again at once can leave no window when the PC is very busy (1 of 27).
5. A file that beta 5 left without that type is given it only when its `.rels` are written again.
6. The PDF has no bookmarks for the headings: the page draws them as plain paragraphs.

Owns `apps/doclight/src-tauri/**`, `apps/doclight/src/app/backend*.ts` and `crates/docx`
(see [docx.md](docx.md)).

## Build, start and test
From `apps/doclight`, after `npm install`:

```
npx tauri dev                        with hot reload
npx tauri build --no-bundle          target/release/doclight.exe
npx tauri build                      also the installer, in target/release/bundle/nsis
node src-tauri/release.mjs           the same for publishing: no local paths in the exe
node src-tauri/notices.mjs           after changing a dependency: writes THIRD-PARTY-NOTICES.txt
npx tauri build --debug --no-bundle  builds in seconds, runs slower
```

- **There is one edition.** Until 1.0, `beta.conf.json` made a second app that lived beside the old 0.2.
- `DOCLIGHT_EXE=<path>` runs every test of `tests/app` on another exe, except `native.mjs`, which needs its own page.
- **To make a version**, raise it in `tauri.conf.json`, `package.json` and `Cargo.toml`, commit, and run `node src-tauri/candidate.mjs <worktree> <folder> [commit]`. It installs,
  builds, runs every test on that exe, looks for anything private inside, and gives the two files only if all pass.
- **Drawings** (`src/drawings.rs`): `draw_objects` draws a few objects of an open document outside its thread, and `drawing_rules` gives the
  style and the fonts that all share. Nothing here changes a document.
- **Fonts of Office** (`src/office_fonts.rs`): the page asks by a number, which only a font found inside the folder has. On each
  request the file must still be there, not be a link, and still be a whole font. A cut font counts as missing, so the notice appears.
  One damaged inside is refused by the browser: the text goes in another font, and no notice says so.
- **A font by its whole name** ("Arial Negrita", "Cambria Bold") is what Word does: if Windows has that whole name, that font. If it only knows
  the family once the style is taken off ("Arial Bold" on a Spanish Windows), the regular one of the family. Otherwise it is missing. The browser
  knows no whole names, so the page declares them with `local()`.
- `DOCLIGHT_OFFICE_FONTS=<folder>` replaces the font cache of Office, only together with `DOCLIGHT_DATA_DIR`. An empty one tests a PC without Aptos.
- **Set `DOCLIGHT_DATA_DIR` to a new folder to run a build next to the installed app.** It has
  its own data, WebView2 profile and single instance, and stays out of the taskbar menu. Without
  it, a release build shares the identifier with the installed app and hands its files to it. A debug one adds `.dev` to it.
- To look inside, `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` and
  Playwright's `connectOverCDP`.

Tests, none of which shows a window (`examples/hidden.rs` runs the app on a hidden desktop):

```
cargo test --lib                          from src-tauri: files, errors, recovery
npx vitest run tests/app/backend.test.ts  the browser fallback
node src-tauri/tests/app/native.mjs       every call of backend.ts in the real app
cargo build --example hidden              once, from src-tauri, for the next one
node src-tauri/tests/app/shell.mjs        the shipped interface: add --debug, or a group: files, window, keys, clipboard, restart, crash, twins, licenses
node src-tauri/tests/app/windows.mjs      documents in several windows: add --debug, or a group: move, crash, many
node src-tauri/tests/app/fonts.mjs        Aptos with the fonts of Office, without them, damaged, and by whole name: add --debug, or a group: aptos, missing, names, damaged
node src-tauri/tests/app/output.mjs       PDF and printing with far, broken and 200 big pictures, what is not drawn, and the memory: add --debug
node src-tauri/tests/app/selected.mjs     keys with a chart, a diagram, an embedded file or a block selected: add --debug
node src-tauri/tests/app/pickers.mjs      font, page and link: they open with the focus where one writes: add --debug
node tests/app/shots-bar.ts <folder>      the bar at nine widths, in both languages and for each selection, to look at it
node src-tauri/tests/app/measure.mjs      memory, time and size of the PDF of an album of 60 photographs, or as many as you say
node src-tauri/tests/app/marks.mjs        page borders, line numbers and drop caps: add --debug
node src-tauri/tests/app/start.mjs        time until the window and the text, release build
```

`native.mjs` replaces `target/debug/doclight.exe` with one that has a test page. Close every test
process before building again, or the exe is locked.

The group `panic` of `shell.mjs` needs `npx tauri build --no-bundle --features test-panic`. Build again without it afterwards.

`doclight.exe` is 10.0 MB since it unwinds after a panic (7.3 MB before). Measured on 0.2.6 (commit 47f1b13), installer 2.7 MB. Counted from the start of the
process, the window shows after 0.4 to 0.65 s and the text of a document is painted after 0.7 to 0.9 s
(medians of several rounds, with other work using about 60 % of the CPU). The files were already in memory: the
first start after turning on the PC takes longer and is not measured.

**Never tried**: installing, uninstalling, updating from 0.2.x and the registry keys of `windows/hooks.nsh`,
adding a word to the dictionary, network drives, and the Snap Layouts menu with a real mouse
(only the answer to Windows is tested).

## How it works
- **One API**, `src/app/backend.ts`. `backend.native.ts` calls the commands of `src/commands.rs`,
  `backend.browser.ts` runs on fixtures. ARCHITECTURE calls the commands `docx_open`, `docx_save`...;
  the real names are private to `backend.native.ts`.
- **Saving**: parse and write on a worker thread, compare the file with the one that was read, write a
  temporary file, flush it, and swap both with `ReplaceFileW`. A failure leaves the old file whole. If the old file is
  gone and the new one cannot take its name, it stays beside it and the error `copyKept` has its path. The next save of
  a document removes temporary files of it older than 10 minutes. The own files of Doclight use a plain rename.
- **Files the page may touch** (`src/allowed.rs`): `readFile`, `exportText` and `exportPdf` take only paths from a dialog, a
  drop, the command line, the recent files, or right inside a picked folder. `open` and the saves are not limited.
- **The browser has no keys of its own** (`src/browser.rs`, the other four have the one of `crates/one-window`). It had F5, Ctrl+P, Ctrl+F and others, and the page only
  stopped those that it listens to. Under a question it listens to none, so F5 loaded the page again, and what had been written since the last recovery copy
  was lost. `AreBrowserAcceleratorKeysEnabled` turns them off, and the keys still reach the page. Those of editing stay, as Ctrl+C and Ctrl+Z.
  It is set right after the window is made, because once a page begins to load it only counts for the next one. With `npx tauri dev` they stay.
- **Crashes** (the same file): `ProcessFailed` loads the page again, or starts the app again if the browser died (0.4 to 0.7 s, once about 9 s
  with the PC busy). Any page load forgets the open documents and keeps their snapshots, so the page offers them.
  A panic in the engine is an error of that call.
- **Windows** (`src/window.rs`). The one of the start is `main`, the others `w2`, `w3` and so on, each with its page, and all share the browser. A window costs about 100 MB.
  Each document has a home, the window whose page has it, and only that one hears of its changes on disk, closes it or asks about it.
  What is opened from outside goes to the window that was used last. A page that dies more than its times takes only its window away.
- **A document that changes windows** (`src/moving.rs`, `src/app/windows.ts`). The page writes down all it knows of it (`src/app/carry.ts`): the text, what the file has, what can be
  undone, the place and the notices. Rust hands that to the other page, which has it in its memory before the first one lets go. On its way the document has no home, so
  that nothing that happens to either window closes it, and if nobody takes it in 30 seconds it comes back with a notice. Its images, its file and its recovery copy never move.
- **What can be undone** is kept inside `prosemirror-history`, which gives out no way to read it (`src/editor/core/carry.ts`). If a new version of it changes, the document
  arrives without what can be undone, and `tests/editor/carry.test.ts` fails.
- **A tab pulled out of the bar** opens its window first, before its text is written down, which takes a while in a long document. The window is under the pointer and
  Windows carries it from there, as if it were held by its bar, so the edges that divide the screen and the other screens work by themselves. If the button is already up, the window stays whole on that screen.
  All of a quick pull can come to the page as one release out of the bar, with no move before it.
  Tried with a real mouse in a new Windows 11, on one screen. Its place on two is a test with hidden windows, on the screens that the PC has.
- **A window that joins another one** (`src/joining.rs`, `useGuest` in `src/shell/TitleBar.tsx`). It has to be held by its only tab. By the free room of its bar it only moves.
  When the pointer gets to the bar of another window, `WM_CANCELMODE` ends the move of Windows, which would maximize it or give it half of the screen at the edges. From there Rust
  follows the pointer, the page of the other window draws the tab in its place, and the one in the hand is cloaked (`DWMWA_CLOAK`), which leaves it the keys and the mouse.
  24 pixels out of the bar, as far as to pull a tab out, Windows carries it again.
- **It joins when the button is up, and not before.** Until then no document has moved, so that leaving, Esc, or a window that closes have nothing to bring back, and a long document is not
  written down each time that it goes by. Then its page sends it as the menu of the tab does (`join` in `src/app/windows.ts`). If it does not arrive, its window is seen again with it.
- Each page says where its bar is (`setBar`), and says that it has none under a dialog, because a document that came while it asks whether to close would close with the rest.
  The window in front at the pointer is the one that counts. Those of Windows itself that are always on top do not, as its offer to divide the screen.
  A window is cloaked only once the other page says that it has drawn the tab, so that one that hangs never leaves a document out of sight.
- **Images** go through `http://doclight-media.localhost`, never as base64.
- **Changes on disk**: date and size every 2 s, which also works on network and cloud folders. `reload(id)`
  returns the document again with a new id, and leaves the old one open if the file cannot be read.
- **Recovery**: `saveSnapshot` keeps a real `.docx` in `<data>/recovery`. Saving, closing or accepting to
  close the window deletes it. A page that hangs can be closed on the second try and keeps its snapshots.
- **PDF** uses DevTools `Page.printToPDF`, the engine of `PrintToPdf`, because it respects the size of each
  `@page` and adds the outline and the accessibility tags.
  The browser keeps the PDF and `IO.read` gives it 4 MB at a time, so the memory of the app does not depend on its size.
  Before, 60 photographs of 12 megapixels (145 MB of PDF) took 1.6 GB of the app. Now they take what the open document does, 187 MB.
- **Printing** is `window.print()`, the print window of WebView2. When the paper of the printer is not that of the document, it makes the page fit, as
  Word does, and in the room that is left it writes the date, the title and `tauri.localhost`, with the box *Headers and footers* marked by default.
  No CSS and no setting of WebView2 takes that away. `src/print_window.rs` clears the box in what the browser remembers (`EBWebView/Default/Preferences`) each
  time the app starts, before there is a browser, and leaves the printer and the paper that were chosen. Sheetlight has the same file.
  Tried in a new Windows 11 with a driver that leaves in a file what a printer receives, with documents in Letter, A4 and A5 on A4.
  The dialog of Windows, as in Slidelight, has no header either, but no preview. A page without its size would make "Save as PDF" of that window use the paper of the printer.
- **Pictures of a PDF** (`src/layout/print-pictures.ts`): 200 pixels per inch, which is what Word 365 leaves with its default options. It brings
  down 300 and leaves 240, so the limit here is 250. A JPEG stays a JPEG, the others are PNG, and an SVG is not touched. "Export to PDF with the
  original images" skips it, and so does printing. The pictures come a few at a time, so `holdPrinted` keeps those of a document closed meanwhile.
- `src-tauri/tests/app/measure.mjs` measures an album: opening, going through it and its PDF. The open document stays whole in the memory of
  the app, 480 MB for 200 photographs and twice that for a moment while it opens. The page does not keep the pictures decoded.
- **Snap Layouts**: an invisible child window over the maximize button tells Windows what it is
  (`src/snap.rs`). It needs `supportedOS` in `windows/app.manifest`. The page paints the states from
  `onMaximizeButton`.
- **Spelling**: `checkWord(word, language)` and `addToDictionary` ask the checker of Windows, the one behind
  WebView2's underlines. `ContextMenuRequested` was tried first: its suggestions arrive with no text,
  because WebView2 fills them in later.
- **File types**: no program can make itself the default one, Windows leaves that to the person. `windows/hooks.nsh`
  offers the app in `RegisteredApplications`. Then it has its page in Default apps, and the next time that a file of each
  type is opened Windows asks which program to use, with this one marked as new. A type whose program was chosen by hand
  is not asked. `AssocQueryString` does not show that Windows will ask, and names the old program until then. The betas
  before 27 December 2026 did not register themselves, so as not to ask those who also had the normal ones. Do not use
  `fileAssociations` of `tauri.conf.json`, which takes the types from Word.
- **Starting after a crash**: the WebView2 processes of a dead Doclight keep the data folder for 0.2 to 5 s, and a
  new webview waits for them (up to 10 s seen) or joins them and never answers. `src/leftover.rs` waits half a
  second for the folder and then ends whoever has it. Only that: it checks that it is `msedgewebview2.exe` with
  our lock file open. Restarting after a kill takes 0.5 to 1 s.
- If WebView2 still does not start in 30 s, a message says so and the app ends, instead of staying alive without a
  window and taking the files of every later launch.
- `icons/build.mjs` makes the icon from `packages/brand/marks`.

## For the features
- **Licenses**: `backend.showNotices()` opens `THIRD-PARTY-NOTICES.txt`, which the installer leaves next to the exe, in the
  program the user has for text files. It fits in Settings, as "Licenses". It rejects with `notFound` if the file is
  not there. Opening it in the user's program is not tested, as it would show a window.

## For the shell
- `existing(paths)` says which files are already there. `missingImage` comes from both saves and from `saveSnapshot`.
- One session can write many letters: each `saveDocx` starts from the package as it was opened, with the added images.
- Spelling in the menu: on `contextmenu`, take the word under the pointer and the language of its run, and
  call `checkWord`. Null means it is well written. Then the menu with Ctrl is not needed.
- `reload` in `src/app/files.ts` opens the file twice to be safe. `backend.reload(id)` does it in one step.
- `region()` gives the country of Windows and the language of its menus.

## For the editor
- **`Section.raw`** is what `w:sectPr` has outside the model (page borders, line numbers, paper code). A new section
  must carry the `raw` of the one it was cut from: `{ ...section, id }` already does. The engine merges it with the
  values of the new section. An existing section that loses its `raw` keeps what the file had.
- **`Section.footnotes` and `endnotes`** (`NoteNumbering`): format, start, restart. For mail merge, put
  `restart: "eachSect"` in every section. The same fields in `Settings` are for the whole document, and only there
  `endnotes.position: "sectEnd"` works, which puts the endnotes of each letter at its end. Word ignores it in a section.
- **`locked`** on a `field` node is `w:fldLock`: "update fields" must skip it. Read only, and an editor that drops it
  changes nothing in the file.
- `Settings.language` is now that of `Normal`, then of the document defaults, then of the theme.
- Repeated charts and diagrams need nothing from the editor: the engine gives each copy its own parts on saving.
- `tableRow` and `tableCell` have `lock` (`ControlLock` in `document.ts`), from the content controls around
  them: `contentLocked` protects the content, `sdtLocked` the row or cell, `sdtContentLocked` both. It is read
  only. An editor that drops it changes nothing in the file.
- `controls` of rows and cells works as asked in `editor.md`: read, written around the neighbours that share an
  `id`, and divided in two with a new `w:id` when the rows between them do not have it. It is out of the hash, so
  changing only `controls` writes nothing. The control of a cell that continues a vertical merge is not in the model.
- **`table.rawTblGridChange`** is the pending change of the grid. Null or absent removes it, so the schema needs the
  attribute, or any save of a table that has one drops it.
- Levels added to a list go into its `w:abstractNum`, where Word looks for them.
- `rawRPr` now also has a `w:b`, `w:i` or `w:sz` that came without its complex-script twin.
