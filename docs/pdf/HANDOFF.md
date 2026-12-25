# PDF app, handoff

The fourth app of Lightsuite. It has no name yet. This file says what is wanted, what is
decided and where the work is, so that it can go on after the PC is switched off.

Branch `feat/pdf-discovery`, from local `main` at cccfe11. Nothing is pushed or merged.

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
- **Later:** OCR, signature with a certificate, and real redaction (the data leaves the file).
- **Out:** PDF to Word or Excel, and editing the text of a PDF.

## This phase

Research, a small technical test and three mockups. **The app is not built** until the owner has
chosen a mockup **and** Doclight has delivered its beta 3. The beta was delivered on 25 December 2026, so only the choice is missing.

| Part | Where | State |
|---|---|---|
| Research, engine | `docs/pdf/PDF.md` | done and reviewed. The decision stands: PDFium to read, `lopdf` and our own code to write |
| Research, tools and sizes | `docs/pdf/TOOLS.md` | done. The first version counts 33 points with Página, 38 with Mesa, 40 with Receta |
| Technical test, no interface | `crates/pdf`, judge in `tools/pdf-qa` | done. The review found 25 faults, 24 fixed and one announced. Then 252 public files that nobody had used found six more, two of them high, and the agent "PDF: motor, prueba técnica y evidencia" is fixing those |
| Three mockups | `docs/pdf/design`, brief in its `HANDOFF.md` | done by the agent "PDF: maquetas Página, Mesa y Receta". Two rounds of corrections, checked in a browser by the coordinator |
| Names, marks and colors | in `docs/pdf/design/index.html` | done |
| Independent review | `docs/pdf/REVIEW.md` | done, by "PDF: revisión independiente", with the answers at the end. The one of the mockups is in `docs/pdf/design/REVIEW.md`, 28 findings, and it is looking at them a second time |

What is left, in this order:
1. Show the mockups to the owner when the second look of the reviewer passes, in a few lines: which one is recommended and
   why, where to open them and what has to be decided. The recommendation is Página, with the table of Mesa seen when stepping back.
2. The engine agent fixes what the new files found. The coordinator checks it with the whole judge, and with files nobody has used.
3. The owner chooses mockup, name, mark and color. Then the plan of the app, starting with what the mockups do not draw:
   opening with a password, refusals, damaged files, progress, pictures to PDF and back, and splitting every so many pages.

How to look for faults that the tests do not have. The judge passes with zero wrong over the files it was written with, so that
number says little. Each round takes files from repositories nobody has used, runs the same judge over them, and looks at each
bad row by hand, because some are of the judge. The first round were 252 files of 11 projects and 50 bad rows in 14 files.
Links written inside the page, and not as an object of their own, had been lost since the first day and no test had one.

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
