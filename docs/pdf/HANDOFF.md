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
chosen a mockup **and** Doclight has delivered its beta 3. The thread of the suite says when.

| Part | Where | State |
|---|---|---|
| Research, engine | `docs/pdf/PDF.md` | in hand, agent "PDF: motor, prueba técnica y evidencia" |
| Research, tools | `docs/pdf/TOOLS.md` | done. Moves into `PDF.md` when the engine is decided, with the sizes of the features |
| Technical test, no interface | `crates/pdf`, judge in `tools/pdf-qa` | in hand, same agent |
| Three mockups | `docs/pdf/design`, brief in its `HANDOFF.md` | in hand, agent "PDF: maquetas Página, Mesa y Receta". The shared core and Página are done and reviewed by the coordinator, with 14 corrections asked for. Mesa, Receta and `index.html` come next |
| Names, marks and colors | `design/src/marks.js` and `marca.*` | done, to be placed in `index.html` |
| Independent review | `docs/pdf/REVIEW.md` | waits for the others |

At the end the owner is told in a few lines which mockup is recommended and why, where to open
them and what has to be decided.

## Decided, not open

- **Design of the suite.** Neutral greys, light and dark. Schibsted Grotesk. Color only in the
  mark, never in buttons, selection or states. Icons of the suite. Tabs in the title bar, one bar
  that changes with what is selected, Ctrl+K palette, slim status bar. Nothing changes size when
  pressed or opened, and nothing done from the keyboard is animated. Rejected before: generic icons,
  blurred shadows, dirty tones, yellow accents, boxes everywhere. The skills of Emil Kowalski are
  mandatory. Interface in Spanish and English, following Windows.
- **Licenses.** The suite is MIT. MuPDF and Ghostscript are AGPL and cannot be used.
- **Passwords.** One is only taken off by who knows it. None is ever forced.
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
  same time, and one heavy process between all of them (`cargo` with `-j 6`).
- The PC is shared and Doclight goes first. A test that fails with the processor loaded is repeated alone.
  Speed measured on a busy PC is a hint and not a measure.
- Do not close programs that others opened, do not open windows on the screen, do not install anything and do
  not change which program opens a PDF.
- No personal files. Test PDFs are public and live in a temporary folder. One enters the repo only
  if its license allows it, and that is written down.
- The repo is public. No personal data, names or local paths in files, metadata or commits.
- Code, comments and technical docs in English. Small Conventional Commits with explicit paths. No push,
  no merge, no release until the owner says so.
