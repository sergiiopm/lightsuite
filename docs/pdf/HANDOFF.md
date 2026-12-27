# PDF app, handoff

The fourth app of Lightsuite, Prooflight. This file says what is wanted, what is
decided and where the work is, so that it can go on after the PC is switched off.

It was made in the branch `feat/pdf-discovery`, which is in `main`.

## Start here (26 December 2026)

- **It is called Prooflight.** Mark Cinta with magenta `#c2189b`, only in the mark. The interface is Página, with the table of Mesa on stepping back.
- **The app is in `apps/prooflight`**, by `ARCHITECTURE.md`, with all of the first version: reading, finding, the table, reducing, password,
  pictures, forms, notes, signing, printing and recovery, each with its tests in the real app. What it does not do is in its `README.md`.
- **The two faults that were known are fixed**, with tests: the `/DA` that some fields lost on joining, and the warning of the properties that go on rescuing `Broken_Offsets`.
- **Beta 6 was reviewed** in `REVIEW-BETA6.md`, with eight faults in what is new, all fixed. The conversion to Word has its own, `REVIEW-WORD.md`.
- **Beta 1 was reviewed** in `REVIEW-BETA1.md`, with six faults to fix. The six are fixed, each with its test, and go in **beta 2**. What is left as it is, in the "Known limits" of its `README.md`.
- **The password is that of the file that was opened**, whatever pages it has left. A joined file never brings its own. The bar (`Session::view`) and what is saved (`Session::order`) follow it, and `tests/session.rs` compares both.
- **The judge** of `tools/pdf-qa` has three more operations after that review, `single`, `repeat` and `join-asks`, which see its faults 1, 3 and 4 in the engine of beta 1.
- With `PROOFLIGHT_DATA_DIR` nothing goes out of the app in any build: links go to a file and what is printed too. So the tests run whole on the exe that is given out.
- **Beta 1 does not start in a clean Windows.** It asks for the libraries of Visual C++. The command of Tauri 2.13 no longer tells the crate 2.11 to put them inside, so both stay in 2.11 in `package.json`. `runtime.mjs` stops a build that needs them.
- The installer is made with `beta.mjs`, by steps with `--only`. The build itself needs up to 25 minutes in a turn when the PC is busy, and 3 when it is not.
- **Beta 2 was reviewed** too, with three faults of forms, fixed in **beta 3**. A copy of a page has its own number (`Sheet::copy`), and what is written in its form is kept by it. `Order::run` turns the copies into pages
  of the file with `compose` before writing in any of them, and `apart` has their values. On joining, every form that asks to be drawn is drawn by `edit::draw_all`, the first one too, and `NeedAppearances` only stays if a box
  could not be drawn with all its letters, which is said. `edit::letters` says which letters a font has.
- **Beta 3 was reviewed** with those three closed and two faults more, fixed in **beta 4**. The letters of a font are read from its `/Differences` by `letters` in `edit.rs`, because `lopdf` drops all of them for one name that it does not know. The copy of a page is saved also without the first one.
- **Beta 4 was reviewed and is delivered.** The judge ran over all its files with that engine, 4,051 checks, and 17 are marked. None of them is new to beta 4:
  - 12 are two test files whose links by name are written in objects apart (`made-aes256~indirect`, `made-alpha~indirect`). They are refused and no file is made, as the `README.md` says.
  - 4 are `libreoffice-form` and `pdflatex-forms`, that ask for `NeedAppearances`. Joined, they are seen with the drawing of the file and of the engine, and 0.1 % of the page changes. The button of the second is written twice because the drawing that came with it writes over the page.
  - 1 is `cosigned`, a false alarm. The value is drawn, and is too small for the judge to see it.
- The judge needs parts of under 10 minutes. `intel-sdm` goes alone, with a few `--ops` at a time.
- **Left:** nothing of this round. Nobody has opened the saved files in Acrobat yet.

### Build and test

From `apps/prooflight`, with the engine of `src-tauri/pdfium.mjs` brought once.

| What | How |
|---|---|
| Engine | `PDFIUM_DLL=<src-tauri/pdfium/pdfium.dll> cargo test` in `crates/pdf` |
| Native | `cargo test --lib` in `src-tauri`, with the exe built before |
| Page | `npx vitest run` |
| Real app, on a hidden desktop | the commands at the top of `tests/app/all.mjs` |
| Installer | `node src-tauri/release.mjs --beta`, or `beta.mjs`, which also runs every test on that exe |

## What the owner asked for

A PDF viewer that also does what iLovePDF does, such as reducing, joining and splitting.

Approved:
- **An app of its own**, with the design of the other three, lighter than what exists
  (Stirling PDF takes 255 MB on Windows).
- **Not a grid of separate tools.** A PDF is opened and one works on it. Another one is dropped
  on top to join them, pages are taken out to split it, and the result of reducing is
  seen before saving.
- **Everything on the PC.** No file goes out to the internet.
- **First version:** view, search, copy text, print, fill in forms, highlight and comment, join,
  split, order, turn and delete pages, reduce, pictures to PDF and back, password, drawn signature.
- **Done after it:** recognising the text of scans, with the reader that Windows has, and PDF to Word, which was out until
  27 December 2026, when the owner asked for it. It is in `crates/pdf/src/word`, and in the app with the name "Pasar a Word".
- **Later:** signature with a certificate, and real redaction (the data leaves the file).
- **Out:** PDF to Excel, and editing the text of a PDF.

## This phase

Research, a small technical test and three mockups, all done. The owner has chosen and Doclight delivered its beta 3 on 25 December 2026,
so the app can be built.

| Part | Where | State |
|---|---|---|
| Research, engine | `docs/pdf/PDF.md` | done and reviewed. The decision stands: PDFium to read, `lopdf` and our own code to write |
| Research, tools and sizes | `docs/pdf/TOOLS.md` | done. The first version counts 33 points with Página, 38 with Mesa, 40 with Receta |
| Technical test, no interface | `crates/pdf`, judge in `tools/pdf-qa` | working, with faults being fixed. The review found 25, 24 fixed and one announced. Then 679 public files that nobody had used, in two rounds, found twelve more, four of them high. The agent "PDF: motor, prueba técnica y evidencia" has fixed the first six and is with the others, listed below |
| Three mockups | `docs/pdf/design`, brief in its `HANDOFF.md` | done by the agent "PDF: maquetas Página, Mesa y Receta", reviewed twice, checked in a browser by the coordinator, and ready to be shown |
| Names, marks and colors | in `docs/pdf/design/index.html` | done |
| Independent review | `docs/pdf/REVIEW.md` | done, by "PDF: revisión independiente", with the answers at the end. The one of the mockups is in `docs/pdf/design/REVIEW.md`, 28 findings, a second look that says that they can be shown, and the answers to both |

What is left, in this order:
1. The mockup is chosen, Página with the table of Mesa on stepping back. The owner still has to choose name, mark and color, in
   `docs/pdf/design/index.html`.
2. The engine agent fixes the second list. The coordinator checks it with the whole judge, with the two rounds of files again, and with
   files nobody has used. Then the reviewer looks at the fixes.
3. The plan of the app, starting with what the mockups do not draw: the mix of Página and Mesa, opening with a password, refusals, damaged
   files, progress, pictures to PDF and back, and splitting every so many pages, by chapters or by size.

The second list of faults, December 2026, all with a real public file behind:

| | Fault | Weight |
|---|---|---|
| G | Reducing cuts a stream at 32 KB when its checksum is wrong. `lopdf` gives back the part it read and says that all is well. Nine of the ten pages of a paper lost half their text | high |
| I | A picture with a predictor comes out broken, because the old parameters stay next to the new filter | high |
| J | A file whose owner password is empty is opened, and its protection taken off, without knowing any password | medium |
| H | A result with an empty page in the tree, which other programs refuse to open | medium |
| K | A JPEG 2000 that does not start at zero moves two pixels, and tiny pictures become a JPEG that is not worth it | low |
| L | Fields that are in no page go away without a word | low |

G is the reason of a new rule. **No file is handed over before looking at it.** After writing, another process opens the result with PDFium and
compares pages, text, notes and fields with the original. If something that should be there is not, nothing is saved and it is said.

How to look for faults that the tests do not have. The judge passes with zero wrong over the files it was written with, so that
number says little. Two ways have worked:

- **Files nobody has used.** Each round takes files from repositories that were never touched, runs the same judge over them, and looks at each
  bad row by hand, because some are of the judge. The first round were 252 files of 11 projects and 50 bad rows in 14 files. The second,
  427 files of 18 projects. Links written inside the page, and not as an object of their own, had been lost since the first day and no test had one.
- **The same file written another way.** A PDF can say the same thing in many valid ways. `odd.py` writes one again with its values inside the
  page or apart, with another tree of pages, other numbers, other cuts in the streams or saved in several times. The result has to be the same.

What a run of the judge needs, learned the hard way: a limit of time for each program it calls (`pdftotext` never ends with one public file), and
a limit of memory for each process (one took 12 GB).

## Decided, not open

- **Design of the suite.** Neutral greys, light and dark. Schibsted Grotesk. Color only in the
  mark, never in buttons, selection or states. Icons of the suite. Tabs in the title bar, one bar
  that changes with what is selected, Ctrl+K palette, slim status bar. Nothing changes size when
  pressed or opened, and nothing done from the keyboard is animated. Rejected before: generic icons,
  blurred shadows, dirty tones, yellow accents, boxes everywhere. The skills of Emil Kowalski are
  mandatory. Interface in Spanish and English, following Windows.
- **Licenses.** The suite is MIT. MuPDF and Ghostscript are AGPL and cannot be used.
- **Passwords.** One is only taken off by who knows it. None is ever forced. What the owner of a file forbids is respected in every
  operation, joining and taking pages out included, and what was protected stays protected.
- **Signed files.** Changing the pages of one, or reducing it, breaks its signature, so the app warns before and offers to save
  a copy. The signed original is never written over without asking.
- **Closing with changes asks**, as in the other apps.

## Lessons of the other apps

- Tests passed and the app lost data, because they saved by another path than the app. There is one
  function that saves, and tests run in the real app and read the saved file.
- The worst fault is to fail in silence. What cannot be done or kept is said before.
- A reviewer who took no part finds what the others do not. Nothing is good without one.

## Rules

- Write only in this worktree. The main checkout and the other worktrees belong to other agents. Do not
  touch `apps/doclight`, `crates/docx` or what is already in `packages`. Shared changes are
  asked for in the thread of the suite.
- The coordinator runs with maximum effort. Agents run on Opus 5.6 with medium effort, two at most at the
  same time, and one heavy process between all of them (`cargo` with `-j 6`, everything heavy with `nice -n 10`).
  They take turns with a small script outside the repo, `heavy.sh` in the temporary folder of the tests.
- The PC is shared and Doclight goes first. A test that fails with the processor loaded is repeated alone.
  Speed measured on a busy PC is a hint and not a measure.
- Do not close programs that others opened, do not open windows on the screen, do not install anything and do
  not change which program opens a PDF.
- No personal files. Test PDFs are public and live in a temporary folder. One enters the repo only
  if its license allows it, and that is written down.
- The repo is public. No personal data, names or local paths in files, metadata or commits, nor in the reports of reviewers.
- Code, comments and technical docs in English. Small Conventional Commits with explicit paths. No push,
  no merge, no release until the owner says so.
