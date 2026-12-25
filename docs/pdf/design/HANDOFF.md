# PDF app mockups, handoff

## Goal

Three interactive mockups of the PDF app of Lightsuite, so that the owner can choose one. Mockups only,
no app. They differ in **how one works**, not in color or in where a panel sits. The goals and rules of
`../HANDOFF.md` apply.

The five flows below have to work in the three, each in its own way:
1. Read and search a long document.
2. Join two PDFs.
3. Take some pages out.
4. Reduce the size, seeing the result before saving.
5. Sign a contract.

## The story, the same in the three

Estudio Marea answers a tender of the town of Villaluz (same fictional world as the mockups of Doclight and
Slidelight). It reads the terms and looks for the deadlines ("plazo"). It joins the photographic annex.
It sends the plumbing pages to the plumber. The electronic office of the town takes 5 MB at most, so the
file has to weigh less. Then it signs the works contract.

| Document | Pages | Weight | What it has |
|---|---|---|---|
| Pliego del mercado de Abastos | 42 | 2,1 MB | Cover, contents, report, 24 numbered clauses, technical terms, budget tables (plumbing is 23 to 25), 8 drawings, calendar, award criteria, and an offer form with fields to fill in on 41 and 42. Bookmarks. It carries the digital signature of the town |
| Anexo fotográfico | 12 | 10,1 MB | Scans, 300 dpi, a bit crooked: minutes of visits with stamps, and pictures. No bookmarks |
| Contrato de obra | 8 | 412 KB | Clauses. On page 8, two places to sign, "El promotor", already signed by hand, and "El contratista", empty |

- Pages are real text in HTML, at real size (A4, 794 by 1123 px at 100 %). It can be selected and found. No
  lorem ipsum: clauses that a Spanish public work would have, amounts that add up, the same names everywhere.
- Paper stays white in the dark theme: it is somebody's document. The interface around it is dark.
- **Reducing is real.** Scans are JPEG pictures. The page draws them again on a canvas with fewer pixels and
  lower quality, reads the bytes it got, and shows that picture and that weight. Text pages do not change. The levels are the ones of the engine.
  Light is 200 dpi and quality 85. Medium is 150 and 75, but 200 dpi in a scan that fills its page. Strong is 100 and 60.
- The weights before reducing are measured, not typed: every page of the annex was made at 300 dpi and quality 85. Page 3 goes
  whole into the mockups, so Light has something to lose there. The others go smaller, to keep each file under 5 MB.
- A PDF dropped from the PC cannot be read by a mockup. Say so, and use the sample annex in its place.

## Rules of the look, closed

Suite tokens (`apps/doclight/src/ui/tokens.css`), Schibsted Grotesk, neutral greys, light and dark. Color only in the
mark. Title bar with tabs (40 px), one contextual bar (48), status bar (30), Ctrl+K palette. Suite icons, and new
ones in the same language: 20 px grid, hairline for what is on the page, solid ink for what the tool
does, square corners. Selection is black with a white edge. The outline is a thin line with a marker.
Nothing changes size when pressed or opened. Nothing done from the keyboard is animated. Menus fade 120 ms in and
80 ms out. What is dragged follows the pointer, and its neighbours make room in 160 to 200 ms.

Rejected before, do not bring back: icons of a library, blurred or colored shadows, dirty tones, yellow, a box
around everything, cards, pills, badges, decoration, zoom on press. Highlights in a document are content, but
do not make them yellow by default.

Text for the person is in Spanish, short and concrete. No colons in titles or sentences, no angular quotes, no
exclamation marks. Say what will be lost before it is lost, next to what causes it, without a dialog that blocks.

## Página

**The page takes the window, and everything happens on it.** What is touched decides what the bar offers.

- **The line.** At the left, one thin vertical line is the whole document from the first page to the last, to
  scale. Ticks are pages, headings sit where they are, a thick marker covers what is on screen. It is outline,
  scroll map and results at once. Passing over it shows that page small, with its number. Pressing goes there.
  With no room for every heading, the lower levels go first.
- **Reading.** One column of continuous pages, as wide as the window allows (about 860 px at 1440). Each page
  has its number outside, at its top left corner.
- **Search** (Ctrl+F). The bar becomes the search, with the count and next and previous. Hits are marks on the
  line, and the headings give way to the sentences where the word is, under their heading.
- **Text selected**: copy, highlight, strike, comment, search it. Comments live in the right margin, as in Doclight.
- **Pages selected** by pressing their number, Shift for a range, or typing "23-25, 31" in the bar. The bar becomes
  take out, turn, delete, print. Taking out opens a new tab with those pages and says that they are still
  in the first one, with the way to remove them.
- **Join.** Drag a tab, or a file, over the page. The pages open at the nearest gap and say "Anexo fotográfico, 12
  páginas, detrás de la 28". Over the line, any point of the document can be chosen. The same from the bar and
  the palette. The new pages come with a heading of their own on the line.
- **Reduce.** The bar takes three levels and a target ("menos de 5 MB"). Over the page there is a curtain that is
  dragged: at one side the original, at the other the result. It starts at the picture that changes most.
  Pages of text say that they do not change.
- **Sign.** One signs on the paper. The pen writes on the page itself, over the line of the contract. After a
  moment, or with Enter, the ink becomes an object that can be moved and sized. The last signature is offered.

## Mesa

**The sheets lie on a table. Every row is a file that will be saved.** One steps back to arrange and comes closer
to read.

- **The table.** Terms (42 sheets) and annex (12) are both in view at 1440 by 900. Sheets are small real pages. The
  bookmarks are labels over the first sheet of each part. Ctrl and wheel changes the size of the sheets under the hand.
  Each row has its name (it can be typed), pages and weight. A tab of the title bar is a table; the contract is another.
- **Closer** (double click, Enter, Space). Two pages side by side like an open book, one if the window is narrow, with
  the row as a thin strip below. Escape steps back. It cuts, with a short fade; nothing grows.
- **Search.** Sheets without the word fade back and the others show where it is on the sheet and how many times. "Coger
  estas 9 hojas" makes a selection of them. Enter comes closer to the first.
- **Take out.** Press, Shift, Ctrl or a marquee choose sheets. Dragged to an empty place they are a new row,
  a new PDF. Ctrl copies instead of moving. Until it is saved the files on the disk do not change, and the table says so.
- **Join.** Drag a row by its name over another one: at the end, or between two sheets. A file from the PC, the same.
- **Reduce.** "Reducir" puts under each sheet what it weighs, as a figure and a bar, so that one sees which ones are to
  blame. It is applied to a row or only to the chosen sheets. A loupe follows the pointer over a
  sheet and shows it at real size, half before and half after.
- **Sign.** The signature and the initials are slips of paper in a tray at the bottom. One is dragged to a sheet; it
  fits on the line and the page comes closer to adjust it. The initials can go on every sheet at once, as
  contracts ask for in Spain.

## Receta

**One says what has to come out. Every change is a line that can be corrected, and the original is not touched.**

- **The column** (about 420 px, it can be hidden). A thin line goes down from what comes in ("Entra") to what goes out
  ("Sale"), and the steps hang from it. A step is a sentence with parts that can be changed in place: "Unir
  *Anexo fotográfico* *al final*", "Reducir hasta *5 MB*", "Quitar las páginas *4-9*", "Sacar las páginas *23-25*
  a *Fontanería.pdf*", "Firmar en la página *8*, sobre *El contratista*", "Para abrirlo hará falta *la contraseña*".
- Steps are turned off, moved, corrected or deleted, and the result follows. Choosing a step shows the
  document as it is up to there; the marker of the line says which one is seen.
- **One field at the end of the line** adds steps by writing: "23-25" offers to keep them, take them out, remove or
  turn them; "5 mb" offers to reduce; "unir" offers files; "firmar", the places found. With nothing written it
  shows the few things that can be done.
- **Join.** A tab, or a file, dropped on the document adds the step with its place, after the page under the pointer or at the end.
  The document does not step back: a line shows where it goes in, and the sentence corrects it afterwards.
- What a step loses is said in the step: "Se pierde la firma digital del Ayuntamiento".
- **Sale** has the name, pages and weight of the file, or files, and saves a copy. After saving it can be repeated with other
  PDFs, and the recipe can be kept with a name ("Para la sede electrónica").
- **At the right**, the file as the other person will receive it, to read. While there are no steps, the column is the outline.
  Search shows the sentences in the column.
- **Reduce** compares the original and the result side by side, moving together.
- **Sign.** The step has the paper to draw on, and the list of places found in the document.

## Files

As in `docs/slidelight/design` of the branch `feat/slidelight`: `src/` with a shared core (`core.*`, `docs.js`) and one
`.css` and `.js` for each proposal; `build.mjs` writes the self-contained pages (`pagina.html`, `mesa.html`,
`receta.html`, `index.html`); `shoot.mjs` takes `shots/` at 1440 and 820 px, light and dark; `check.mjs` drives the five flows
in the three pages. Options in the address: `?tema=dark`, `?marca=a|b|c` for the mark and the name, and one to open each
state for the shots.

`index.html` compares the three (idea, what it does best, what it costs, what to try, limit of the mockup, table,
recommendation) and lets one choose the name and the mark live. The names and marks are made by the
coordinator in `src/marks.js`.

## State

Stage 2 done, corrected and reviewed twice: `pagina.html`, `mesa.html`, `receta.html` and `index.html`, with their scripts. All the checks of
`check.mjs` pass at 1440 and 820 px, light and dark. The recommendation (Página, with the table of Mesa when stepping back) and the cost of building each one are written in
`src/index.html`. What is left is for the owner to choose.

What the correction left as rules:

- **Dragging puts one clear sheet over the window** (`grab()` in `core.js`, `.hand`), which carries the cursor. No class on the page
  may change an inherited property (`cursor`, `scrollbar-color`) or use `*`: with 54 sheets it cost 80 to 180 ms. Now it is under 1 ms.
- **The frame of the document shows only when Tab gets to it** (`.tabbed`). After a drag, or Escape, the focus goes back to the document.
- **What is shown together with a notice leaves room for it**, and a small table counts the tray of the signature in the size of its
  sheets, as long as they stay at 160 px or more.
- **The digital signature has three levels.** Filling a field respects it. Turning, highlighting, commenting and signing by hand keep
  the signed bytes, so it covers the version before the change. Joining, removing, taking out, ordering and reducing lose it.
  Saving proposes a copy in the last two, with a different question.

What the review left as rules (`REVIEW.md` has the answers one by one):

- **One way to do each thing.** The button, the menu, the key and the palette all call `act(name)` in `core.js`, which looks first in
  `page.do` and then in `DO`. An order of the palette is a name, a key and that action. `check-last.mjs` goes over every order and compares
  what the person sees with what the button and the key do.
- **Saving remembers the state that was saved.** Every state has a number (`d.v`) and saving keeps it (`d.safe`), so undoing past the
  saved state is a change again. "No guardar" brings back what is in the disk (`d.disk`).
- **What is half done belongs to its tab**, a comment (`d.draft`) and the strokes of a signature (`d.pen`). The ink of Receta is kept
  when the pointer goes up, and the wait only delays how the page is painted.
- **A stroke has to be long enough to be a signature** (`isInk`), and never replaces the one kept if it is not.
- **Every list is one stop of Tab**, with the arrows inside (`data-list`).
- **Tabs shrink to 92 px, then they scroll**, and a button opens the list of all.
- **Closing asks through `pending(id)`**, which counts what is not saved and what is half done (`page.half()`), a comment or a signature. The same for the window.
- **With no pages chosen, the orders of pages are about the one being read** (`chosenActs`), and they say its number. An order also answers to
  the other words that people use for it (`ALSO`).

- **In Mesa the sheets of the table are never taken out to read** (`.far`). They stay in a layer that moves whole and waits out of the window, and
  the pages being read go in another (`.nigh`). Taking them out cost 110 to 145 ms at each step, now 11 to 19. Until the movement ends nothing may
  move that layer (`tuck`), and coming closer scrolls the page, which calls there too.
- **On the table a photo is a small copy** (`SMALL`, 240 px), and the whole one is only for reading. The app needs the same, small pictures of the pages
  kept apart, or every movement stops to open the scans again.

Left for the app, from the review:

- **Choosing a sentence with the keyboard** (23), to highlight or comment it without the mouse.
- **The first signature, when none is kept** (26). The mockups always have one.

What another page can take from `src/core.js`: `boot(page)` draws the window and calls the page object back (`bars`, `stage`,
`init`, `arrive`, `all`, `leaves`, `goTo`, `key`, `do`). `d.pages` is replaced, never changed in place, because the headings
are kept by its identity. The documents go before the core in the build, inside a function of their own.

Differences with the brief of Página, to decide:

- **Joining takes a step back.** A page of 860 px is taller than the window, so the gaps between pages are nearly always out of
  sight. While something is dragged the pages become small, with two gaps in view, and go back when it is dropped.
- **At 820 px the names of the line are hidden** until the pointer or the keyboard is on it, and then they cover part of the page.
  Touch has no way to pass over it, only to press and drag.
- **Files from the PC** cannot be read, so the sample annex takes their place, and it is said.

To decide in Mesa and Receta:

- **Receta never writes over the original**, so saving a signed PDF asks nothing. The steps after taking pages out do not reach
  the file that was taken out.
- **Not tested** with a pen or a touch screen. The movements of Mesa were recorded frame by frame in Chrome with a graphics card and no window, not yet on
  the screen of a person. The text may look soft for an instant when coming closer.
