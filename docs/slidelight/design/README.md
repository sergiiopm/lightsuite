# Slidelight interface mockups

Open `index.html`: it shows the three proposals side by side and links to them.
Every page is self-contained and works offline. Nothing is decided yet.

| | Escena | Guion | Mural |
|---|---|---|---|
| Idea | The slide takes the window; the deck is a line of time | The deck is a text; slides compose themselves | The whole deck on a wall, edited in place |
| Slides live | On the line, as long as you will speak | In the script | On the wall, by sections |
| Moving | Press and drag along the line | Put the caret somewhere else | Step back, come closer |
| Design is edited | Bar, and handles on the slide | Compositions of the same content, below the slide | Bar, on one slide or on every similar object |
| Notes | Under the line, always visible | In the same text | Under the slide, up close |
| Presenter | Real time drawn over the plan | The script as a teleprompter | A map to jump and come back |
| Key flow | Rehearse, then keep the real times | Enter twice makes a slide | A short version for a shorter meeting |
| Slide width at 1440x900 | 1072 px | 808 px, 1035 px with the script hidden | 1045 px up close |

**Recommendation: Guion, on one condition.** A client proposal is a text first,
and this is the only one that helps with that part. But it is the most expensive
to build and the worst with decks made by others: when their text sits in loose
boxes instead of placeholders, the script comes out unordered or incomplete. It
also needs a script kept in step with the slides, compositions translated to
PowerPoint layouts, and scripts read from imported decks. None of that is in the
sizes of `../PPTX.md`. Try the last one on real decks before building. If the
work is mostly touching up decks made by others, choose Escena.

## Reasons
- **Suite style is taken as closed.** Tokens, bar, palette, status bar and icon
  language come from Doclight. The outline's line with a marker becomes the time
  line in Escena, the margin of the script in Guion and the headlines in Mural.
- **Color only in the mark.** Selection is black with a white edge, so it reads
  on any slide color. The deck has its own colors because it is a document.
- **Stepping closer in Mural does not zoom.** "Nothing scales" is decided, so
  opening a slide cuts to it with a short fade. Ctrl and wheel resizes the wall
  directly under the hand.
- **The presenter view is always dark**, to keep light off the speaker's face.
- **A slide follows the text until someone arranges it by hand.** From then on
  it is "A mano" and only gains or loses the lines that change.
- **The script is one editable text.** Selections cross lines and slides; pasted
  lines become lines, an empty line starts a slide, tabs become table columns and
  "> " marks a note. Only plain text is kept.
- **Texts are measured before they are placed.** When they do not fit they close
  up, then shrink to 16 px, and then the script says so instead of overlapping.
- **Secondary text is darker than in Doclight** (`--ink-3`), whose value gives less
  than 4.5 to 1 on light greys. Doclight has the same fault.

## Motion
Built with emil-design-eng and animate, and checked by hand against the
criteria of review-animations. Where they ask for scale on press or on opening,
the suite's decision wins.

| What moves | How | Why |
|---|---|---|
| Popovers, slide preview on the line | Opacity, 120 ms in, 80 ms out, strong ease-out; a transition, so it can be interrupted | Prevents a jarring change |
| Contextual bar | Opacity, 130 ms, only with the pointer | Same |
| Dropped slide and its neighbours | Translate, 200 ms, only with the pointer | Shows where things went |
| Opening a slide in Mural | Opacity, 120 ms, only with the pointer | Softens the cut |
| Changing slide, palette, presenter, anything from the keyboard | Nothing | Done hundreds of times a day |

With reduced motion there is no movement, only opacity.

## Files
- `src/`: `deck.js` sample deck, pictures and compositions; `core.*` shared
  shell, selection, palette and presenting; one `.css` and `.js` per proposal.
- `node docs/slidelight/design/build.mjs` writes the four pages.
- `shoot.mjs` takes `shots/` (1440 and 820 px, light and `-oscuro`) and
  `check.mjs` drives the pages. Both need `PW` (path of playwright-core) and
  `CHROME` (path of a headless Chromium). Run `build.mjs` again after
  `shoot.mjs`, because the index embeds shots.
- URL options: `?tema=dark`, and `?ritmo=200` for the rehearsal clock of Escena,
  which already runs 20 times faster than real time.

## Licenses
- Pictures and icons were drawn for this mockup.
- Archivo, SIL Open Font License 1.1, subset to Latin (`src/fonts/archivo-OFL.txt`).
- Schibsted Grotesk, SIL Open Font License 1.1, from `apps/doclight/src/assets`.

Names, studio, market and figures are fictional.
