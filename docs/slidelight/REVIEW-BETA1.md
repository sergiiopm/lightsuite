# Independent review of Slidelight 1.0.0-beta.1

Question answered: can somebody use this today instead of PowerPoint, on copies of real decks and for new ones, without losing work?

**Verdict: deliver after fixing 1 fault.** It is GRAVE 1 below. It touches few files (3 of the 199 public decks at hand), but in those the saved deck does not open in PowerPoint and Slidelight says nothing. No ENTRA fault was found.

Reviewed: the installer candidate `beta1` (dd701b0, exe SHA-256 `dd6decdb…5b44`), and from the middle of the review on `beta1b` (c07f822, exe `5571758c…a3739`). Everything was done on copies, driving the real application, and the results were opened in PowerPoint.

## GRAVE

### 1. Some decks do not open in PowerPoint after adding a note or a slide

- **Files:** decks whose `[Content_Types].xml` has no `<Default Extension="rels">` and declares each `.rels` with an `Override`. LibreOffice 5 wrote them so. Seen in `LIBRE_OFFICE-100610-0.pptx`, `bug60993.pptx` and `ececapstonespring2012.pptx`.
- **Steps:** open the deck, write a note on any slide, Ctrl+S, open it in PowerPoint.
- **Happens:** PowerPoint refuses the file (error -2134147070, with its alerts off). The original opens. Slidelight saves without a word.
- **Also with:** a new slide (Ctrl+M), and pasting a slide from another deck. **Not with:** text, tables, pictures, duplicating, deleting or moving.
- **Repeated:** in the three decks, and with both executables.
- **Cause:** `add_part` in `crates/pptx/src/deck.rs` writes the new `_rels/*.rels` without giving them a content type. Duplicating works because it copies the type of the original.
- **Proof:** adding by hand only `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` to the same saved file makes PowerPoint open it. An `Override` for each new `.rels` does too.
- **Correction:** declare that default, if it is missing, whenever a `.rels` is added. The test needs a deck without the default, for the three routes (note, new slide, pasted slide).

## ENTRA

None.

## What held

- **Real decks.** 16 decks with text, tables, moved shapes, notes, and slides duplicated, moved and deleted. Undoing everything and saving gives the same parts, byte for byte, in 16 of 16; redoing everything, in 16 of 16. PowerPoint opens 15 without repair; the other is GRAVE 1. Four more with sections, footers, layouts, hidden slides and several slides moved at once: the same, 4 of 4.
- **Slides between tabs.** 12 pairs of decks (charts, SmartArt, video, embedded objects, comments, animations, several masters, macros, 16:9 and 4:3), each pasted with the look of the destination and keeping its own. One undo gives back the original in 12 of 12. PowerPoint opens the 24 files.
- **Tables.** 6 real ones, some with merged cells: write, add and delete rows and columns, bold. Undone the same in 6 of 6; PowerPoint opens the 6.
- **Copying format.** It takes the chosen shape, reaches several, and one undo removes it.
- **Gallery.** The 48 shapes are drawn, take text and open in PowerPoint.
- **New deck.** Ten slides by keyboard, 27 steps undone and redone, presented, taken to PDF, reopened with its script. PowerPoint opens it.
- **Accidents.** Closing unsaved asks. Killed while writing, it offers the recovery. Killed 0 to 300 ms after Ctrl+S in a 68 MB deck, the file is whole. Read-only, locked, damaged, empty, password, old format and a path of 302 characters are handled or told clearly.
- **Size.** 270 slides and 79 MB open in 2.6 s and save in 0.9 s. With 271 more pasted (542 slides), saving takes 15 s.
- **Presenting and PDF.** All the keys tried, click, wheel, and two simulated screens with notes. The PDF has the pages and words of PowerPoint's in 3 decks (40 pages), save for the numbering noted below.
- **Appearance.** Spanish and English, light and dark, 1440 and 560 px: the bar fits, no text out of place, every tab stop has a name.
- **Earlier review.** Five of its faults tried again at random (M1, M2, M6, H4 and the order of several slides): still corrected.

## The two questions of the coordinator

**Copied slides in PowerPoint.** They open, with right sizes and their look kept. In 3 pairs compared with PowerPoint's own insertion the pictures are almost identical. With the look of the destination, Slidelight joins covers and sections to the destination's layout of the same type; PowerPoint brings the source's layout when the names differ. So a cover can lose its design, and "Mantener el aspecto original" gives it back.

**Clicking just below the title of a new deck.** A known limit, not an ENTRA. Between 12 and 80 px below the title, the caret goes to "Notas para quien presenta" and the text ends in the notes. Nothing is lost, the slide beside shows at once that the text is not there, and Enter after the title does write on the slide. A newcomer will stumble here all the same. The LEEME should say "Enter after the title writes the text", and making that click create a line of text should be the first thing after the beta.

## Notes, not counted as faults

- With keys sent at machine speed (0 ms apart), some letters of the last cells of a table were lost at times. Never at 25 to 200 ms per key, in some 50 tables, also with the processor slowed. Worth a look at `leaveCell` in `src/stage/live.ts`, because the loss is silent.
- In slide 6 of `template-Pitchbook` the PDF numbers a list (2)(3)(4) and PowerPoint (1)(2)(3). Seen in one deck; cause not found. The file is not changed.

## Known limits, for the README

- The links of slides written by others cannot be edited; Ctrl+Shift+K only works in the script.
- With the look of the destination, white text of a dark slide can end up on white.
- Links to slides that were not copied are lost; the notice names them.
- A row added beside empty cells can come out taller than the others.
- A table inserted in a script slide that already has lines lies over the text.
- Some tables without style in PowerPoint are drawn with colour (`bug68703`); the file is not changed.
- Large photos (5000 × 3300) take 1 to 1.5 s each, and 4 to 6 s with many in one deck and the computer busy.
- Long section names are cut without an ellipsis in the list.
- Three notices at once on opening take a third of a low window.

## Not looked at

Installing, updating and uninstalling. Paper printing and its dialog. Following links and adding words to the dictionary. A deck really open in PowerPoint (only a simulated lock). Accepting the overwrite of a file open in another tab. 50 photos in one deck. A real second screen, or losing it halfway. Strict files. Screen readers. Network folders. Video and sound by eye. The owner's own decks.

`beta1` had no test hooks, so its actions were real. Checked in the scripts used: no link was opened, no word was added to the dictionary and nothing was printed. There is nothing to undo.

## Beta 2

**Verdict: deliver.** GRAVE 1 is corrected. No file was lost, changed in silence or refused by PowerPoint.

Looked at: only that correction (d7f7069), on the exe of 1.0.0-beta.2 (SHA-256 `fd181545…e926`, built from de69134).

- **Files.** 13 real ones without the default for `rels`: the three of the report and the 10 found among 425 `.pptx` of LibreOffice's tests (`sd/qa/unit/data/pptx`, those under 3 MB). And 5 more decks (four of PowerPoint's kind, one of 31 slides, and one made in Slidelight), each without the default for `rels` and without any default at all.
- **Routes.** Notes, new slide, slide duplicated, layout changed, picture, shapes with charts pasted, slides copied from another deck with SmartArt and with sound and video (with both looks), and several of these in one file. Links in the deck made in Slidelight, since those of other decks cannot be edited.
- **PowerPoint** opens the 219 results, with the right number of slides. The notes, links, sound, video and charts added were read back in the real files and in the deck made in Slidelight. The pictures of two files with several routes were looked at and are right.
- **The check does see the fault.** The same note written with beta 1b in two of LibreOffice's files gives files that PowerPoint refuses.
- **Undo.** Undoing and saving gives back every part of the original, byte for byte, in the 219.
- **Ordinary decks.** The same steps (text, note, slide duplicated, slide pasted, picture) in five decks with beta 1b and with beta 2 give the same file, byte for byte, in 5 of 5.

Not looked at: a deck that beta 1 already saved without the type. PowerPoint still refuses it as it is; the test of the branch says that adding a slide in beta 2 mends it.
