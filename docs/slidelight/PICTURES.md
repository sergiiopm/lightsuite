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

Design chosen, engine started.
