# Pictures and compositions (area B)

Branch `feat/slidelight-pictures`, from `feat/slidelight`. Read `HANDOFF.md`, `PLAN.md` and `ARCHITECTURE.md` first.

## Goals, in this order

1. **Pictures**: insert from a file, paste and drop; replace, crop, alternative text; PNG, JPEG,
   GIF, SVG as PowerPoint stores them; big photos without bloating the file or slowing the app.
   A picture belongs to its line of the script, visible there, and follows it when the slide moves.
2. **Compositions** With picture, Quote and Table (tabs in the script become columns), as real layouts
   and placeholders that PowerPoint edits normally, chosen by the content or by hand, with text
   that measures and fits.
3. **Imported decks**: a new slide from any of its own layouts, and changing the layout of a
   slide, without losing anything.
4. **Looks**: colors and fonts of the theme can be changed, and three more themes, different from
   each other and free of clichés (no gradients, glows, purple by default or decorative shapes).
   The deck has color; the interface stays neutral. Only fonts of Windows or Office, or free ones
   that may be distributed, with their licenses noted. The Emil Kowalski skills are mandatory for
   interface work: emil-design-eng, and animate if anything moves.

## Limits

- Paths of area B in `PLAN.md` and new files. Area A works at the same time in `feat/slidelight`
  and owns `stage`, `arrange.rs`, `shapes.rs`, `session.rs`, the shell and its commands: there only
  variants and single lines. Take in its work with `git merge feat/slidelight` at milestones.
  Never `apps/doclight` nor `crates/docx`.
- PowerPoint opens every saved file without repair and can edit it. Only the touched parts change;
  imported decks that nobody touched stay identical part by part. PowerPoint is single instance:
  only when no POWERPNT.EXE that we did not start is running, and never `taskkill /im`.
- Checks go through the real app on the hidden desktop. Pictures of it at 1440 and 820 px, light and
  dark, looked at one by one.
- One heavy process at a time, `-j 6`; one target folder without debug info, under 5 GB.
- No installs, associations, versions, push or subagents. No personal data or local paths in files.
- Interface: nothing scales when pressed or opened, nothing from the keyboard is animated.

## State

The four goals work in the real app, with area A up to `3d0a75e` merged in. Not pushed.

How it is made
- **A picture is a line of the script** (`Line.picture`), a `picture` node in the editor. Its place
  among the lines is kept in the `extLst` of its `p:pic`, which PowerPoint keeps when it saves.
  JPEG fills its place; the other formats are shown whole, with air, on a panel of the layout.
- The page makes pictures smaller before they reach the engine (`src/looks/images.ts`): long side up to
  3200 px, over 3 MB written again, camera turns applied, WebP, AVIF and BMP converted, GIF as it is, SVG
  with its PNG. `stash_media` takes raw bytes.
- Pictures without a place in their composition share the free area (`template::spare_place`). One
  moved by hand stays where it was left.
- **The look of a table is in its cells** (`table.rs`): PowerPoint ignores the table styles that a deck
  brings. Long tables lose air between rows before their letters shrink.
- Imported decks: `slide.new` opens their layouts, `slide.layout` changes one. The canvas marks the empty
  places, and those of pictures ask for a file.
- Looks: Mercado, Taller, Cuaderno and Cartel (`compose.rs`, `LOOKS`), ten colors and two fonts.
  Every font comes with Windows or Office, so none is distributed and no license has to be noted.

Checked
- Engine tests, unit tests, and in the real app `pictures` (14), `canvas`, `write`, `show`, `files`,
  `samples` and `save`.
- PowerPoint opened without repair, typed in and saved 12 decks: two saved by the app and ten imported ones with a
  new slide, another layout, a picture and another theme. The script reads the same afterwards.
- `qa.py save --no-ppt`: untouched imported decks are identical part by part.
- Pictures of the window at 1440 and 820 px, light and dark: `pictures.test.mjs --shots <folder>`.

Known limits
- A picture pasted into the script of another deck is left out, with a notice.
- Pictures in a placeholder cannot be duplicated on the canvas or grouped; in the script they are copied and pasted.
- Our drawing of a table of 14 rows differs from PowerPoint's in 4 % of its pixels: rows are a little taller there.
- Not checked: pictures dropped from the Explorer by hand (the test makes the event), AVIF and BMP, a screen reader.

Next: merge into `feat/slidelight`.
