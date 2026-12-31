# Slidelight architecture

The interface is Guion (`design/guion.html`): the deck is one text, the script, and
the slides compose themselves from it.

## 1. One truth: the package

The open `.pptx` in the Rust engine (`crates/pptx`) is the only document. The
script is **a reading of it**, never a second copy saved somewhere else.

| In the script | In the package |
|---|---|
| Title | Text of the title placeholder |
| Line | One paragraph of a content placeholder, in reading order |
| List and level | `buChar` or `buAutoNum`, and `lvl`, of that paragraph |
| Bold, italic | `b`, `i` of its runs |
| Note | Body of the slide's notes page |
| Composition | The layout the slide uses |
| "By hand" | A placeholder of the slide has a place of its own |

So nothing has to be reconciled when the file is opened again, or after PowerPoint
changed it. What the script does not show (pictures, loose boxes, charts) stays where it is.

**How a line knows its paragraph.** While a deck is open every line has a number,
given by the engine in reading order and kept in the session next to the package. The
editor sends whole slides as `[{id, text, list, level}]`. A known id edits that
paragraph and nothing else, a missing id removes it, a new one adds a paragraph after
the line above. Numbers are not saved: on opening they are given again.

**A figure is dressed, not split.** In Columns and Figure, "42 stalls open" shows a big
42 over its text. That is still one paragraph: the first run is larger and a line break
takes the place of the space. Reading undoes it.

**Which decks have a script.** Those with the tag `SLIDELIGHT` (`custDataLst`, the tags
of the PowerPoint object model, which PowerPoint keeps). Any other deck opens
without one and is edited on the slide.

**The script beside a deck of others is another thing**: a list to read (`src/reading`, `script.rs`), without editor. When
the deck opens, the page asks for its slides a few at a time and `worth.ts` decides once whether it is offered. Each line has
the shape and the paragraph it is, letter by letter, so going to it, finding and painting need nothing else.

## 2. One way out

Save, save as, the recovery copy and the tests call the same two steps, in this order:

1. `flush()` in the page: waits for the queue of edits, and measures every slide that
   changed and was not measured yet, on screen or not.
2. `Session::bytes()` in the engine: the original package with the parts that changed.

No other function may produce the bytes of a deck. (Lesson of Doclight's review: its tests
saved in a way the app did not use.)

Saving never fails in silence. The dialog says apart "cancelled" and "could not be shown", the file is
read back after it is written, and an error stays in a notice of the window, whatever tab is open.
Anything half done counts as unsaved: a text on the slide, the notes, or a change that is
still being measured (`Deck.during`). Saving, closing and undoing wait for it.

## 3. Edits and undo

- The page keeps the text being typed. After each change it sends the difference between
  the last script sent and the current one. One request at a time; what is typed meanwhile
  goes together in the next one. Typing never waits for the engine.
- Every edit, of the script or of a shape, is one command and one entry of the history.
  An entry holds the changed parts (shared, not copied), the ids of the lines, and the
  caret. Undo swaps entries, so **one Ctrl+Z covers script, slides and notes**.
- Typing within 900 ms joins the entry before. An edit that fails leaves nothing behind.
- Undo answers with the slides whose parts changed; the page replaces those in the script.
- The page keeps `steps`: the text after each thing that is undone by itself. Each goes as its own edit, so undoing at once
  after typing is the same as doing it later.
- The open slide always has a line below its title (`script/spare.ts`), empty until someone writes in it. It comes and goes
  with the caret, and the engine never gets it. So whether a slide changed is asked of what it says (`saysSame`), not of its nodes.
- ProseMirror decides by itself where the mouse puts the caret. A place outside any text is the end of a slide, and the text
  nearest to it is the note, so `createSelectionBetween` chooses another. The empty places of a slide come and go when the hand
  is done (`hold` in the editor), because a text that moves under it would be selected, or take the second click of a double one.
- Before a key that uses the selection, the page asks the browser for it (`look` in the editor, a `selectionchange` in
  `shell/keys.ts`), because it says it late. Keys held meanwhile come back as events that are not of the browser, and the
  editor does by itself (`byHand`) what the browser would have done.
- Measuring results (`fit`) belong to the entry they came from and never make one.

## 4. Drawing and measuring

- The engine writes a slide as HTML and SVG at its real size, 96 px per inch. The page puts
  it in a shadow root and scales it with a transform. The same HTML is the live slide,
  the composition previews and the presentation.
- Sizes are written as `calc(24px*var(--k))`, and line heights with `--r`. Fitting a text
  changes two variables and reads one height.
- **Autofit is measured in the page and stored in the file** (`normAutofit`), following the
  steps PowerPoint uses. See `RISKS.md`.
- Imported slides keep the scale PowerPoint stored until their text changes.

### The canvas

- `src/stage/live.ts` has the pointer and the keys, `places.ts` the arithmetic, `commands.ts` the actions
  of the bar and the palette. The engine draws and says where each shape is (`deck_shapes`).
- The page sends **distances** (`dx, dy, dw, dh, turn`), never places. `arrange.rs` works on the
  slide and writes them back through groups that are turned or scaled, fits the groups around their
  content and takes along the lines that join a shape.
- While a size or a turn is being dragged, `deck_preview` draws the slide as that edit would leave it, without
  making it. Only the last one asked for is drawn. A move is only a transform of the page.
- A press that comes before the last change is drawn waits for it. If not, its distance would be
  measured from an old place.
- `Changed.made` are the shapes that an edit created, which become the chosen ones. `SlideView.touched`
  are the texts of an imported slide that have to be fitted; the others keep what PowerPoint stored.
- In a deck with a script, taking away a box of the script takes away its lines.

### Copying, order, links and finding

- **Shapes**: `clip.rs` keeps in the engine what was copied, with its pictures and all it needs, under a key. On the clipboard
  of Windows goes that key and the text (`stage/clipboard.ts`). Copying the script puts HTML with the same key for its
  pictures (`script/html.ts`, which also reads what Word and the web give).
- **Order**: `src/order/drag.ts` follows the hand for slides, lines and sections. With sections, `sections.rs` writes the
  list and the order together, and a slide is always in one.
- **Links**: a run has an address or "#" and the number of a slide (`links.rs`). They are written so that they
  keep the color of the text.
- **Finding**: `find.rs` gives every paragraph with its place, the page looks for words in it, and `Edit::Rewrite` changes
  letters by their place. What is found is painted with highlights of CSS, so nothing is added to the script nor to the slide.
- **Spelling** (`src/words`): the web view underlines; the suggestions and the dictionary are those of Windows.

## 5. Compositions

Each composition is a layout of the deck with real placeholders, described as data in
`crates/pptx/src/template.rs`. They are recognised by the placeholder numbers, which
PowerPoint keeps, not by their name.

| Composition | Placeholders | Takes |
|---|---|---|
| Cover | title, subtitle | any lines |
| Title and text | title, body | any lines |
| Columns (2, 3 or 4) | title, one per column | 2 to 4 lines, each with the list below it |
| Figure | title, figure, body | first line short |

A slide made here follows the script (**automatic**) until a composition is chosen
or something is moved. By hand, a new line joins the box of the line above it.

## 6. Processes and commands

One window, one WebView2, the engine in the main process. Commands run on worker threads.

`new_deck, open_deck, reload_deck, save_deck, close_deck`, `deck_edit(id, edit) -> Changed`,
`deck_undo, deck_redo`, `deck_fit` (what the page measured), `deck_render(id, slide)`,
`deck_previews(id, slide)` for the compositions, `deck_shapes` and `deck_preview` for the canvas, `save_snapshot, recoveries, open_recovery`,
and those of the window and the dialogs, as in Doclight. The list is in `src-tauri/src/lib.rs`
and its contract in `src/app/{model,backend}.ts`. Pictures come from
`http://slidelight-media.localhost/<deck>/<part>`.

`Edit` is one of `Script, Compose, Text, Notes, Order, Duplicate, Delete, Hide`, and for shapes `Arrange, Remove, Stack,
Group, Ungroup, Copy, Paste, Shape, Line`. The rest, as `Sections` and `Rewrite`, are in `session.rs`. A new kind of
change is a new variant, and gets undo, recovery and saving without more work.

In the page, `src/app/deck.ts` has the only queue towards the engine. Keys that arrive while an
edit changes the order of the slides are held and given back, so none works on the old order.

## 7. Boundaries

| Path | Owns |
|---|---|
| `crates/pptx/src/{deck,text,shapes,arrange}.rs` | package edits |
| `crates/pptx/src/render.rs` | a slide: background, master, layout, placeholders, tables |
| `crates/drawing` | shapes and their text, SmartArt, charts, colors, fonts; for every application |
| `crates/pptx/src/{lines,para,template}.rs` | script, compositions, new decks |
| `crates/pptx/src/session.rs` | commands, history, the one way out |
| `apps/slidelight/src-tauri` | files, window, recovery |
| `apps/slidelight/src/script` | the editor of the script |
| `apps/slidelight/src/stage` | live slide, fitting, selection, compositions |
| `apps/slidelight/src/{order,links,find,words,reading}` | moving, links, finding, spelling, the script of decks of others |
| `apps/slidelight/src/{looks,print}` | pictures and themes, paper and PDF |
| `apps/slidelight/src/present` | presentation |
| `apps/slidelight/src/shell`, `src/app` | window, bar, palette, files |

## 8. Borrowed from Doclight

`@/` in Slidelight is `apps/doclight/src`, and `~/` its own source. Used: `ui` (with tokens, icons,
tooltip and the font), `app/{i18n,store,messages,shortcuts,hold}`, `app/locales/common`,
`shell/{Question,FileName}`, `shell/shell.css` and `features/palette/search`. In Rust, `#[path]`
compiles `allowed, disk, leftover, page, recent, snap, window` from Doclight and
`error, ns, package, xml` from `crates/docx`. A change there can break Slidelight.

Copied and adapted, because the original knows about documents of Word: `TitleBar`, `Palette`,
`Notices`, `app/files.ts`, `app/prefs.ts`, `src-tauri/src/{documents,commands,system,error}.rs`
and `tests/app/harness.mjs`.

To share for real once Doclight's beta is closed:
- `packages/ui`: `src/ui`, tokens, font, `i18n`, `store`, `messages`, `shortcuts`,
  `hold`, theme, title bar, question, notices, palette and its search, opening and closing files.
- `crates/opc`: the four files above, with the changes listed in `PPTX.md`.
- `crates/desk`: the seven Rust files above, with the app name as a parameter. Until then
  `src-tauri/build.rs` writes a copy of `disk` with the names of Slidelight, so its temporary files are `~slidelight-*`.
