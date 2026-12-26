# Review of the whole app

Slidelight at `090a1e7`, release build `slidelight-7-graficos.exe`, 2026-12-25, by a reviewer who had not worked on it.

## Verdict

**Yes, it can be tried with copies of real decks, to open, look at, reorder, correct words, write notes, export and
present. It does not replace PowerPoint yet.** In the files tried, nothing that was not touched changed, and undoing
everything gave back every part. PowerPoint opened all 21 decks saved by the app that it was given.

Three things are in the way:

1. On a deck made by others there is **no formatting at all**, for text or shapes, and **table cells cannot be written**.
2. In a deck written here and then styled in PowerPoint, **pressing Enter inside a line loses that styling in what
   goes to the new line**, without a word. "40 m²" can become "40 m2".
3. **Objects it cannot draw go to the PDF as an empty box, and videos do not play**, and neither is said at that moment.

"Confirmed" means seen in the release exe, on the hidden desktop, with key and mouse events. Anything else says so.

## Serious

### S1. Splitting or cutting a line of the script loses its formatting. Confirmed

- **Repeat**: save a deck written here. In another program make "de barrio" red, underline a word and put the 2 of
  "40 m2" as a superscript. (Done here with python-pptx.) Open it, put the caret inside the line, press Enter, save.
- **Result**: what goes to the new line has no color, size, underline or superscript. Splitting before the superscript
  leaves "2 al aire libre" as plain text. Joining the lines again with Backspace does not bring it back in the file; undo
  does. Cutting the text of a line and pasting it in the same place loses it too.
- **Not affected**: typing at either end, bold on one word, moving a line or a slide, bullets, another composition.
- **PowerPoint**: keeps the look of every letter.
- **Cause**: the script only carries bold, italic and links. A line with a new number starts from
  `Para::after(previous)` (`crates/pptx/src/lines.rs:533`, `para.rs:113`), which has the look of the last letter above
  and not of the letters that moved.
- **Correction**: when a new line follows one that lost its end, take the letters from the old paragraph, with their
  properties, if the text matches. For cut and paste, keep the old paragraph by a key, as `kept` does for pictures. The
  least that is acceptable is a notice.

### S2. Text of a deck made by others cannot be formatted. Confirmed

- **Repeat**: open any PowerPoint deck and write in a text of a slide. The bar has only align, order and delete.
  Ctrl+B, Ctrl+I and Ctrl+U do nothing. Tab does not change the level of a list. There is no size, font, color,
  alignment, bullets or line spacing, and no fill or line for a shape.
- In a deck written here, boxes and shapes drawn on the slide have the same lack.
- Ctrl+K hides what is disabled, so "negrita", "tamaño" and "tabla" find nothing at all.
- **Cause**: `text.bold` and the rest are enabled only `inScript` (`src/shell/commands.ts`), the writer on the slide is
  plain text (`src/stage/text.ts`), and `Edit` has no change of format (`crates/pptx/src/session.rs`).
- **Correction**: an edit of format for a range of a paragraph, then bold, italic, underline, size, color, alignment
  and level in the bar while a text is taken or written. Then fill and line. `HANDOFF.md` does not list this
  as a limit and it is the first one.

### S3. Tables of others cannot be edited, and nothing says so. Confirmed

- **Repeat**: double click on a cell and type. The frame stays around the table, the letters go nowhere, no notice.
- The words can be found with Ctrl+H, which offers to replace them. The replacement itself was not run here.
- **PowerPoint**: a click puts the caret in the cell.
- **Cause**: `writes` is true only for `sp` (`crates/pptx/src/arrange.rs:425`), and `write()` returns in silence when it
  is false (`src/stage/live.ts`).
- **Correction**: write in cells first, rows and columns later. Until then, a double click has to say that it cannot.
  SmartArt and charts go through the same silent return.

## High

### H1. The PDF leaves with empty boxes and does not warn. Confirmed

- **Repeat**: a slide with a radar chart, Ctrl+P, save the PDF. The page has a dotted box with the word "chart", in
  English also in Spanish. PowerPoint's PDF has the chart.
- There is a notice when the deck opens. The PDF dialog and its "saved" notice say nothing, and that is when it matters.
- **Cause**: `render.rs`, after the match on `chart`, writes the kind of the object. `print` only knows slides that fail
  whole (`print.blank`).
- **Correction**: say in the dialog which slides have something that is not drawn. Write the kind in the language of the
  app on the slide, and nothing on paper.

### H2. Videos and sounds do not play when presenting, and nothing says so. Confirmed

- **Repeat**: `06-media.pptx`, F5. There is no `video` or `audio` element, only the still picture.
- The notice says "animations or a transition", because PowerPoint stores a timing for each video. Nobody would
  understand that the video will not play until they are in front of the audience.
- **Correction**: play them, or a notice of its own when opening and again when presenting. No document lists it as a limit,
  and `PPTX.md` promises "play, insert" for 1.0.

### H3. A new shape on a cover cannot be seen. Confirmed

- **Repeat**: new deck, type a title, insert a rectangle. Its fill is `#0f3d33` and so is the background.
  As there is no color for shapes (S2), it cannot be mended here.
- **Correction**: choose the fill by the background of the layout, or give new shapes an outline.

### H4. Comments are invisible. Confirmed

- **Repeat**: `11-modern-comments.pptx`. Nothing on the slide, no count, no notice. They are kept in the file.
- Somebody can send a deck back without knowing that a colleague had left remarks in it.
- **Correction**: a count in the status bar first, reading them later.

### H5. Animations are not played. Confirmed, and it is said

- Everything is shown from the start. In a class or a pitch built by clicks this changes the talk. The notice is clear.
- **Correction**: appear by click, which is the most used, before the rest.

## Medium

| | What | Repeat and cause | PowerPoint and correction |
|---|---|---|---|
| M1 | Typing with a shape taken does nothing. Confirmed | Click a title, type "Nuevo": it is lost in silence. `key()` in `live.ts` has no case for letters | It replaces the text. Start writing with that letter |
| M2 | The first letter can be lost. Confirmed with fast scripted keys | Draw a text box, or click an empty place, and type at once: "ola". From 40 ms on, all arrive on this PC. `write()` waits for the engine and the keys are not held | Hold the keys with `holdKeys`, as in the order of slides |
| M3 | Ctrl+M starts at the first layout. Confirmed | On a content slide, Ctrl+M and Enter make a title slide. `Looks.tsx:146` looks for `aria-current`, which inserting does not have | It repeats the layout of the current slide. Start on that one |
| M4 | A new slide has no footer or number. Confirmed | In a deck whose slides have both, the new one has neither | What PowerPoint does by hand in the same deck was not compared |
| M5 | "Aspecto" opens in the corner of the window. Confirmed | Take a shape, then Ctrl+K, "aspecto". It covers the title bar, because its button is not in the bar then (`toolOf`) | Anchor it to the bar when the button is missing |
| M6 | One damaged slide closes the door to the whole deck. Confirmed | Cut one `slideN.xml` short: "El archivo está dañado". If a slide or a layout is missing it says "No es una presentación de PowerPoint", which is false | It offers to repair. Open the rest, and tell apart `MissingPart` in `error.rs:102` |
| M7 | Outlined WordArt is almost invisible. Confirmed | White letters with an outline are drawn pale grey without it, also in the PDF | Not in the list of `FIDELITY.md`. Draw the outline of letters |
| M8 | There is no zoom. Confirmed | Nothing in the bar, in Ctrl+K or with Ctrl and + | Small text of a dense slide cannot be reached well |
| M9 | In the smallest window the script disappears. Confirmed | At 560 by 480, which the app allows, it is 20 px high | Hide the compositions, or a larger minimum height |

## Low

- A subtitle that is empty says "Haz clic para escribir un título". `live.ts:207` looks for `itle`, which is in `subTitle`. Confirmed.
- Notices of files that did not open pile up, one for each, until they are closed by hand. Confirmed with ten.
- Killed while saving a deck of 70 MB, the app left a `~slidelight-*.tmp` of the same size beside it in four of eight runs. They
  are cleaned by a later save, after ten minutes. The deck was whole every time.
- In the script Tab changes the level and never leaves. F6 does, and only Ctrl+K says it.

## The 30 things people do most

| | In a deck written here | In a deck of others |
|---|---|---|
| 1 Open, save, save as | works | works |
| 2 Write and correct text | works | works, not in tables, charts or SmartArt |
| 3 New slide | works | works, see M3 |
| 4 Move, duplicate, delete slides | works | works |
| 5 Bold and italic | works in the script, missing in boxes | **missing, nothing says so** |
| 6 Size of the letter | **missing, nothing says so** | **missing, nothing says so** |
| 7 Font | of the whole deck, in "Aspecto" | the same |
| 8 Color of the letter | **missing, nothing says so** | **missing, nothing says so** |
| 9 Align text | **missing, nothing says so** | **missing, nothing says so** |
| 10 Bullets and levels | works | **missing, nothing says so** |
| 11 Insert a picture, crop, replace | works | insert works, the rest not tried |
| 12 Shapes and arrows | five shapes and lines | the same |
| 13 Fill and outline of shapes | **missing, nothing says so** | **missing, nothing says so** |
| 14 Move, resize, align, group | works | works |
| 15 Insert a table | hard to find: tabs in the script | **missing, nothing says so** |
| 16 Edit a table | works in the script | **missing, nothing says so** |
| 17 Insert or edit a chart | **missing, nothing says so** | **missing, nothing says so** |
| 18 SmartArt | missing | shown, not edited, nothing says so |
| 19 Copy and paste shapes | works | works |
| 20 Copy slides between decks | missing, in the documents only | missing, in the documents only |
| 21 Undo | works | works |
| 22 Speaker notes | works | works |
| 23 Change layout or theme | works | layouts and theme are there |
| 24 Transitions | three | three; others are kept and said |
| 25 Animations | missing | kept, not played, said |
| 26 Video and sound | missing | kept, not played, **nothing says so** |
| 27 Present, with notes and two screens | works | works |
| 28 PDF and print | works | works, see H1 |
| 29 Comments | missing | kept, **nothing says so** |
| 30 Footer, date, slide number | **missing, nothing says so** | drawn, cannot be changed or added |

Links on the slides of others and spelling outside the script are limits that `HANDOFF.md` tells.

## What went well

- **Nothing is lost.** 18 public decks, 5 to 133 slides: typed, moved, new slide, duplicated, saved. Only the slides touched, the
  new ones, their notes and the lists of the package changed. After undoing, no part was different. The same with decks
  made in PowerPoint with charts, table, connectors, transitions, animations, notes, sections and a comment.
- PowerPoint opened those 18, two edited decks of its own and one of the script, with alerts off, so one it wanted to
  repair should have failed. A line added in the middle of an animated list moved the animations that follow.
- **Accidents**: eight kills between 0 and 450 ms after Ctrl+S in a deck of 70 MB, read-only, locked by another
  program, changed by another program, folder renamed, closing with work, a second launch. The file was whole
  and the message clear each time. After a kill, what had been written until the last pause came back.
- **Script**: accents, a composed key, emoji of several parts, nested lists, HTML as Word and the web give it, a real copy
  and paste in a clipboard apart, undo and redo of everything.
- **PDF** against PowerPoint's in 19 pages: same page size, 0.1 to 2.8 % of the pixels differ, and the words are the same but for the
  radar chart. Links to addresses stay.
- **Hostile files**: 19, with cut ZIP, bomb, entities, 6000 nested groups, paths going outside, pictures by HTTP and by network
  path, HTML in names. No fall and no request seen from the page. The traffic of the process itself was not captured.
- **Design**: neutral, sober and of the same family as Doclight. No text under 4.5 to 1 in the main window, light or dark; a visible
  frame on every button of the bar with the keyboard; the button measured does not change size when pressed. Texts read as written by a person,
  in both languages. Beside Doclight the bar looks bare: size, font, color and alignment are what is missing.

## The tests

They drive the real window, with trusted keys and mouse, and saved files are read by another process. That is good. Ways that people
do not use: paste is an event made by the page, so the real clipboard is never read; presses go to the page
through the debugger of the web view; screens are simulated. The debug exe is tested, never the release.
No test looks at the formatting of a line that is split, which is how S1 got through.

**Thirteen pieces of code were undone one by one in a copy. Tests noticed eight and missed five.** Engine and native pieces were run
against all their tests, those of the page against the files of the app tests that concern them.

- Noticed: animations that follow their paragraph; measures of an old drawing; links of a line that goes to another slide; a file changed by
  another program before saving; Escape during a drag; a press before the last change is drawn; Shift+Enter on the slide; the
  notice of objects that are not drawn.
- Missed:
  1. Closing no longer waits for changes on their way (`settled()` in `files.ts`). `save`, `files`, `links` and `print` pass. This one guards
     against losing work, and needs a test first.
  2. The saved file is not read back (`documents.rs`).
  3. Deleted parts stay in `[Content_Types].xml` (`bury` in `deck.rs`).
  4. A line added under a bold one is bold too (`Para::after`).
  5. The history has no limit.

## The documents

- `HANDOFF.md` calls area E "in hand, by another agent" and its merge "next". It is merged. Its known limits leave out the
  largest: S2, S3, H2 and H4.
- `PLAN.md` ticks "Pictures", "Canvas" and "PDF" for the beta. Formatting of text is not in the list at all, and should be.
- `README.md` of the repo still says "Planned" for Slidelight, and the app has no README.
- `crates/pptx/assets`: the Apache license, notice and origin of the shape formulas are right. `README.md` does not
  mention `tableStyles.xml`, which its own comment says is as PowerPoint writes it. Record where it comes from and
  why it can be published, before publishing.
- No names of people, addresses or local paths were found in the documents, code or authors of the sample decks.

## Not checked

- Real decks of the user, a deck with macros, a full disk, a network drive, a USB stick pulled out.
- Printing, which was not to be done. A screen reader, touch, another scale of Windows, input methods other than a composed accent.
- Transitions by eye, a second screen lost halfway, a real clicker.
- Pasting from a running Word or browser. Pictures dropped from the Explorer.
- Speed: the PC was busy. PowerPoint's repair dialog, as alerts were off.
- The whole suite in the real app was not run again; the engine tests were, and pass.

## What was done

On 2026-12-25 and 26, in two branches that are now one.

| | Done | Left |
|---|---|---|
| S1 | What goes to a new line, or is cut and pasted, takes its letters with it | |
| S2, row 13 | Font, size, color, bold and the rest, alignment, lists, levels and spacing, for a part of a text or for whole shapes, on the slide and in the script. Fill, line, and copying a look | |
| S3 | Cells are written with a click. Tab, arrows, rows, columns, edges and format. Charts and SmartArt say that they cannot be written | Merging and splitting cells |
| H3 | A new shape takes a color that is seen over what is behind it | |
| M1 | Typing with a shape taken writes in it, in place of what it said, from the first letter | |
| M2 | Letters typed while a box is being made, or a click is being answered, wait and go in | |
| Row 12 | 41 shapes and 7 lines, in groups and with search | The rest of the 187 presets |
| H1 | Before saving or printing, the dialog lists the slides with something that is not drawn and its kind. The box on the slide says it in the language of the app, and on paper it is empty | |
| H2 | Videos and sounds play as the file says. Those that cannot are told by slide, when opening and when presenting | WMV and AVI, and addresses of the network and the internet |
| H4 | Count in the status bar, marks on the slide and a panel with answers, for old and modern comments | Writing them |
| H5 | Entrances and exits of the main sequence, by shape and by paragraph, forwards and back | Emphasis, paths and other triggers, which the notice counts |
| M3 | The layout of the current slide has the keys from the start | |
| M4, row 30 | A dialog for footer, date and number. A new slide has those of its layout, as PowerPoint, or those of its neighbours. PowerPoint itself brings them only when the layout or the master asks | It does not write that wish in the master |
| M5 | It opens by the bar | |
| M6 | The other slides open, and the damaged one stays byte by byte. A missing part is named. 19 hostile files are a test of the engine | |
| M7 | The notice of the deck and the dialogs of print and PDF say that some effects of letters are drawn simpler | Drawing the outline. It is kept in the file |
| M8 | Zoom by wheel, keys and status bar. Moving, sizing, drawing and writing are tested at a small and a large one | |
| M9 | In little height the compositions leave their place to the script, and the slide is smaller | |
| Low | Files that did not open are told in one notice, by reason. What a kill left is cleaned at the next start. An empty subtitle no longer says that it is a title | |
| Tests | Closing waits for changes, the saved file is read back, deleted parts leave the list of types, and the history has a limit. Each was undone in a copy and its test failed | The bold line after a bold one |
| Documents | `HANDOFF.md`, `PLAN.md`, both `README.md`, and the origin of the table styles, which are now a list of our own with the same effect in the 74 | |

Last run, 2026-12-26, all in one branch: 151 tests of the engine, 21 of `crates/drawing`, 30 of the native side, 122 units, and 227 of the 232 in the real app.
The other five fail only at times, next to others on a busy PC; one pasted text in the wrong place and is being looked at. PowerPoint opened without repair the decks of the new shapes and tables, and, before the branches were joined, 139 of the 140 that the tests
leave; the other one is damaged by its test on purpose. Opening a deck of 400 slides and drawing one took the same time in the engine as before this branch, within the noise of a PC at work.

**It failed at times**: `dress.test.mjs`, "fill and line of shapes". Commands of format asked the engine first and looked at what was taken afterwards, so a
click right after Ctrl+Shift+C copied the look of the shape that was clicked. Now what is taken is read when the key is pressed, and `shapes.test.mjs` clicks without waiting.
