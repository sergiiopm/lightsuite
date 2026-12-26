# Slidelight: reading and saving .pptx

Research and spike of December 2026. The spike is `crates/pptx`, the judge is
`tools/pptx-qa`. "Verified" means seen in PowerPoint 16 or in a file it wrote;
the rest names its source.

## Decision

1. **Patch the original package, as Doclight does.** It fits PresentationML better
   than Word: a slide is a part of its own, so most edits rewrite one small file.
2. **Draw with the DOM: HTML for text, SVG for shapes.** One renderer for editing,
   thumbnails and presenting. No canvas, no native renderer.
3. **Share the package and XML code of `crates/docx`.** The spike compiles four of
   its files from where they are, without changing a line.
4. **Edit the slide's tree in place, never rebuild it from a model.** Unlike the
   Word engine, which regenerates an edited paragraph, an edit here changes
   attributes, runs or whole elements of the original XML.

## Evidence

Every file is saved untouched and with up to ten edits. One check is one saved
file: its parts are compared with the original's, and then PowerPoint opens both and
compares shapes, places, notes, comments, animations, transitions, sections, custom
shows and pictures. A check is fine only if both agree.

| Files | Checks | Fine |
|---|---|---|
| 11 decks made with PowerPoint, 10 in `crates/pptx/tests/fixtures` | 77 | 77 |
| 4 decks with odd cases built by the tests: highest slide id, links in notes and masters, repeated shape ids | 31 | 31 |
| 6 templates and 12 themes installed with Office, 3 strict files | 176 | 176 |
| 145 public samples of Apache POI and python-pptx | 821 | 819 |
| 7 public samples that come damaged, see below | 44 | 44 |

All of it was run again with the final code. The two that were not fine are no loss: a
text typed outside the visible slide, and a diagram of PowerPoint 2003 that
PowerPoint names differently in the duplicate.

- **The 7 damaged ones** count apart because the evidence is weaker. PowerPoint
  only opens them by repairing them, as downloaded, before we touch them. Original and
  saved file were both opened through that repair, and match.
- An earlier version of this page said 862 of 874. That was wrong: 52 of the good ones
  belonged to 8 files that PowerPoint had not opened, and 9 of the 874 were
  notes of the tool, not checks. The eighth file only had the wrong extension:
  it holds macros and is called `.pptx`. With `.pptm` it opens, and is among the 145.
- In the public files PowerPoint compared the first five slides; the parts of the
  package were compared on all.

- **Untouched**: every file has the same parts, in the same order, with the same bytes.
- **Edited**: typing or moving changes one part, the slide (two if an old embedded
  object moves). Reordering changes `presentation.xml`.
- 12 damaged or encrypted samples are refused with an error and none crashes the spike.

### What patching has to know

A .pptx says the same thing in several places. Each of these broke a file or
would have, and each is now in the spike:

| Edit | What also has to change |
|---|---|
| Move or retype a shape | Its twin: `mc:AlternateContent` holds one copy for new readers and one for old ones, with the same id. Other shapes may repeat that id and must not change, so a shape is named by id and position among its equals |
| Move an embedded object | The picture inside it and, in older files, its VML shape, found by `id` or `o:spid`. If they disagree PowerPoint shows a ghost picture |
| Move a placeholder | It may have no position of its own. It then gets one, size included |
| Move inside a group | The distance goes through the scale, turn and mirroring of every group |
| Duplicate a slide | Its own copy of notes, charts, their workbooks, diagrams, comments and objects; shared layout and media; a new `creationId`, but only for the slide; a slide id that is free, not the highest plus one, which may pass the limit; its section. PowerPoint copies the same, checked for notes, charts and both kinds of comments |
| Delete a slide | Its section, custom shows, the parts nobody else uses, and the links to it from slides, notes, layouts, masters and the outline in `viewProps.xml`. If something else points to it the deletion is refused and the deck stays as it was |
| Reorder | The section lists, which must follow the order of the slides |
| Add or remove any part | `[Content_Types].xml`; some writers also declare each `.rels` there |

Deleting works by reach: parts that could be reached before and not after. What was
already loose in the package stays.

### What patching does not solve

- **Stored results go stale.** `normAutofit` keeps the font scale PowerPoint
  computed, a SmartArt keeps its finished drawing, a chart its cached numbers and
  `docProps/app.xml` the slide titles. Editing the source means recomputing the
  result. The shrink-to-fit scale is needed from day one, because typing in a body
  placeholder triggers it. PowerPoint may not store it either: in our deck it
  wrote a bare `<a:normAutofit/>` over text that did not fit.
- **Animations count paragraphs.** `p:pRg` refers to them by number, so adding one
  to an animated list needs the numbers shifted. PowerPoint opens a file that does not, with effects for
  paragraphs that are gone. `motion.rs` does it since area D: each animation follows
  its paragraph and goes with it.
- **Slide zooms** name their slide by id, not by relationship. Deleting the target
  leaves the zoom with an id that no longer exists. PowerPoint opens it, as the
  review checked with a zoom written by hand. An app should turn it into a picture.

## Rendering

| | DOM and SVG | Canvas | Native (Direct2D, Skia) |
|---|---|---|---|
| Text fidelity | Our decks: the same line breaks, lines within 2 px in 960. Public decks: a few lines break one word apart | The same glyphs, but line breaking, bullets, justification and bidi are ours to write | Best control, all of it ours to write |
| Editing text | Caret, IME, selection, spelling and accessibility come with the browser | To be rebuilt | To be rebuilt, and to be embedded in a WebView |
| Shapes | SVG draws the ECMA formulas directly | The same | The same |
| Cost of a slide | 1.0 to 2.2 times canvas to put it, 1.2 to 1.5 times per dragged frame | 1 | Not measured |
| Presenting | Compositor animates opacity and transforms | Every frame redrawn by us | Best for video and 3D transitions |
| Shared with Doclight | Text editor, fonts, tables | Little | Nothing |

The cost is main-thread time on four of our slides (`tools/pptx-qa/drawing.py`),
with the canvas favoured because its lines came already broken. It excludes
painting on the GPU process. Both stay far below a frame. Four slides are few: measure again with heavy real decks. ARCHITECTURE.md of
Doclight rejected canvas for the same reason: caret, IME, spelling, accessibility.

Thumbnails: draw the DOM slide once, keep it as a picture, and refresh it when
the slide is idle. Hundreds of live slides in the panel would be the one place
where the DOM is too heavy; this is a judgement, not a measurement.

Rules found by comparing pictures, worth keeping:

- A line at 100 % is 1.2 times the font size, not the height the font asks for.
  Tested with Calibri, Calibri Light and Georgia.
- Tighter spacing removes space above the line; CSS removes half from each side.
- PowerPoint does not join letters into ligatures by default. The browser does.
- Numbers of a list use the font of the text, not the `buFont` they inherit.
- Titles and bodies take their defaults from the master alone. The presentation's
  `defaultTextStyle` only reaches text boxes, dates, footers and slide numbers.

`FIDELITY.md` has what came after, and what is still drawn wrong. What the spike drew wrong or not at all: charts and metafiles (a box or nothing),
pattern fills and tiled textures, recolored pictures, picture overlays, shadows on
text, warped text, right-to-left paragraphs, custom tabs, gradients with an
off-centre focus, some crops that go beyond the picture, and turned text in SmartArt.

A pixel comparison (share of pixels that visibly differ) gives a median of 0.6 % on
our decks and 2.8 % on templates and themes, up to 75 % where a theme recolors its
background picture. It punishes a shift of one pixel, so read the pictures, not the number.

## What a first version does with each thing

View, edit, or keep (saved untouched and drawn as well as possible).
Difficulty and risk go from 1 to 5.

| Area | 1.0 | Difficulty | Risk | Notes |
|---|---|---|---|---|
| Slides: add, duplicate, delete, reorder, hide | edit | 2 | 2 | Working in the spike, except add and hide |
| Layouts, masters, themes | view, change layout | 3 | 3 | Editing masters after 1.0. Inheritance is slide, layout, master, then the master's text styles; content placeholders match by `idx`, the others by type |
| Text, bullets, numbering, links | edit | 3 | 3 | Up to nine levels, seven sources of formatting |
| Autofit | edit | 4 | 4 | The algorithm is not published. Measure it against PowerPoint |
| Shapes, 187 presets, freeforms | edit | 2 | 1 | All presets come from published formulas. Editing points later |
| Fills, lines, shadows | edit solid, gradient, picture; view the rest | 3 | 2 | |
| Glow, reflection, soft edges, 3D, artistic effects | keep | 5 | 2 | Drawn without the effect |
| Groups | edit | 3 | 2 | Nested, turned and mirrored groups resolve like PowerPoint |
| Connectors | edit | 3 | 2 | PowerPoint does not reroute on opening, so we must when a shape moves |
| Tables | edit | 4 | 3 | A built-in style may be named by id and missing from the file: 1 of 22 samples with tables |
| Pictures, crop, crop to shape | edit | 2 | 2 | WMF and EMF need a converter; TIFF too |
| Charts | view the common ones, keep | 4 | 3 | No picture of the chart is stored, so not drawing it leaves a hole |
| SmartArt | view, keep | 2 | 1 | PowerPoint stores the finished drawing. Without it, a box |
| Video and audio | play, insert, keep | 3 | 3 | Playback depends on the codecs of WebView2 |
| Embedded objects | view, keep | 2 | 2 | A picture is stored, often a metafile |
| Equations, ink, 3D models | view, keep | 1 | 1 | The fallback is a picture |
| Transitions | cut, fade, push, wipe; keep | 3 | 2 | Extensions such as Morph come with a simpler fallback |
| Animations | play appear, fade, fly in by click; keep | 5 | 4 | A general timeline language. After 1.0, or a small subset |
| Notes | edit | 2 | 1 | A part per slide, made the first time |
| Comments | view, reply | 3 | 3 | Two formats, legacy and threaded |
| Sections | edit | 2 | 2 | An extension in `presentation.xml` |
| Embedded fonts | keep | 4 | 2 | Used when installed. Reading `.fntdata` is a font decoder and a licensing question |
| `extLst` and unknown content | keep | 1 | 1 | Nothing to do: it is never regenerated |
| Macros, signatures | keep | 1 | 2 | Never run. A signature stops being valid after an edit |

## What is kept and what is lost

Kept: every part an edit does not name, byte for byte, and inside an edited slide
everything outside the touched element or run.

Lost or changed, on purpose:

- A field or a link typed over becomes plain text. Typing next to it does not.
- Text that holds an equation cannot be replaced over the equation: it is refused.
- Links to a deleted slide are removed, wherever they are. PowerPoint leaves them
  pointing to another one.
- A digital signature is no longer valid after an edit.
- `docProps` (titles, counts, thumbnail) is not updated. PowerPoint does not mind.

## Sharing with `crates/docx`

Compiled unchanged by the spike: `package.rs`, `xml.rs`, `ns.rs`, `error.rs`,
1,679 lines. They would become a crate (`crates/opc`) with these changes:

- `ContentTypes` and `RelTable` only add. Slides are also deleted, so they need to
  remove. The spike does it by hand.
- `Ns` has no value for PresentationML or its extensions. The spike goes by
  structure and local names.
- `Error::NotDocx` needs a neutral name.
- The 2 GB limit counts the whole package. Decks with video get there; media should
  be left out of the count, and streamed when saving instead of held in memory.

`theme.rs` should be replaced for both apps by `color.rs` of the spike. It applies
`shade` and `tint` in linear light and knows the color map. `drawing.rs`, `media.rs`
and the text half of `props.rs` are tied to WordprocessingML and do not fit.
The model does not fit either: Word is one flow of paragraphs, a slide is a tree of
boxes with coordinates.

Recommendation: make `crates/opc` when Slidelight starts, not now. Sheetlight
needs the same, so decide it with the three engines in view.

## Existing projects

| Project | License | Use for us |
|---|---|---|
| Apache POI | Apache-2.0 | Preset formulas (in `crates/drawing/assets`) and test files |
| python-pptx | MIT | Reference for placeholders; test files. Last push in 2024 |
| Open XML SDK | MIT | Schema validation in tests, .NET |
| ShapeCrawler | MIT | .NET, edits through the SDK |
| PptxGenJS | MIT | Only writes new files |
| pptx-glimpse, PptxViewJS, PPTXjs | MIT | Viewers in JavaScript, to SVG, canvas and HTML. Worth reading for charts |
| PPTist | AGPL-3.0 | A full editor. It converts to a model of its own and states import fidelity as about 90 % |
| ONLYOFFICE | AGPL-3.0 | Canvas renderer and its own binary model |
| LibreOffice | MPL-2.0 for most of the code; GitHub reports GPL-3.0 | Best open reference for autofit and table styles |

The AGPL ones cannot be used in an MIT app. None of those reviewed combines a
patching writer with a browser editor. Their READMEs and licenses were read, not
their code, and none was run against our decks.

## Size of a 1.0

Sizes are judgements, not measurements. To add and compare them, S counts 1, M 2,
L 4 and XL 8. S is a detail of the spike finished; XL is comparable to Doclight's
pagination and tables together. The points only compare rows of this
page. They are not a time, and one or two points of difference mean nothing.

### What every proposal needs

| Area | Size | First version |
|---|---|---|
| `crates/opc` and the engine: finish the edits, insert objects, new decks | M | yes |
| Text in shapes, on Doclight's editor, with inheritance and autofit | XL | yes |
| Slide canvas: select, drag, resize, turn, snap, align, group | L | yes |
| Pictures, crop, metafiles | M | yes |
| Layouts, themes, new slide | M | yes |
| Sections, notes, thumbnails | M | yes |
| Presenting: full screen, second screen, basic transitions | L | yes |
| Undo across text, objects and slides; clipboard, also between decks; find | M | yes |
| Shell: tabs, files, autosave and recovery, palette | M | yes |
| PDF and printing | M | yes |
| Tests against PowerPoint | M | yes |
| Tables | L | |
| Charts, viewing the common types | L | |
| Connectors that follow their shapes | M | |
| Animations: play appear and fade, keep the rest in step with the text | M | |
| Comments: view and reply, two formats | M | |
| Video and audio: play and insert | M | |
| Accessibility: reach every object by keyboard, reading order; spelling languages | M | |
| **Total** | **50 points** | **32** |

Media and PDF were S before the review. Media depends on the codecs of WebView2,
and PDF inherits every gap of the drawing.

### What each interface adds

The proposals are in `docs/slidelight/design`. What they draw for moving around the deck,
and for the person presenting, is counted here and not above.

| Proposal | What it adds | Size | Risk, 1 to 5 |
|---|---|---|---|
| **Escena** | Time line: run through, reorder, stay usable with 60 slides | M | 2 |
| | Planned minutes, saved in the .pptx | S | 2 |
| | Rehearsal and presenter with real time over the plan | S | 1 |
| **Mural** | Wall of live slides: sections, drag, sizes, headlines, editing in place | L | 3 |
| | Versions of the deck | M | 2 |
| | One edit for every similar object | M | 3 |
| | Presenter with a map to jump and come back | S | 1 |
| **Guion** | Script: one text for the whole deck, with slides, notes, bold and links | L | 3 |
| | Script and shapes in step, both ways, also in slides arranged by hand | L | 4 |
| | Compositions that measure and fit, with the colors and fonts of any theme | L | 4 |
| | Compositions as real layouts and placeholders that PowerPoint can edit | L | 4 |
| | A script out of a deck made by others, loose boxes included, as the main view | L | 5, see the next section |
| | Teleprompter | S | 1 |

| | Escena | Mural | Guion |
|---|---|---|---|
| Added | 4 | 9 | 21 |
| Total for a 1.0 | 54 | 59 | 71 |
| Total for the first version below | 36 | 41 | 53 |
| Highest risk it adds | 2 | 3 | 5 |

Guion costs about a third more than Escena, and half more in the first
version. It saves nothing in exchange: a slide arranged by hand needs the whole canvas.

What each cost rests on:

- **Escena, minutes.** The format has no field for planned time. `advTm` in the
  transition is close, but it is the time after which PowerPoint advances by itself, so
  using it would change how the deck plays there. The minutes need data of our
  own, which patching keeps. That PowerPoint keeps it when it saves is not tested.
- **Mural, versions.** They fit the format's custom shows, which PowerPoint plays by name.
  The spike already keeps them right when slides go. The "Aparte" tray can be a
  section with hidden slides.
- **Mural, wall.** It is the one place with many live slides, where the DOM is
  heaviest. Its speed was not measured. Pictures of the idle slides are the way out.
- **Guion, in step.** A line can only follow a shape if the engine knows which paragraph
  it is after any edit, here or in PowerPoint. Nothing in the spike does it.
- **Guion, compositions.** They need autofit, risk 1 below, before anything else. The mockup
  measures one font and uses its own fixed colors.
- **Guion, import.** Measured in the next section: half the slides come out good.

**A cheaper Guion.** Decks written in Slidelight have a script; imported decks open
without one, edited on the slide as in the other two. That drops the row with risk
5 and leaves 17 points added, 67 in total.

### A script from decks made by others

A second spike (`crates/pptx/src/script.rs`, `pptx-spike script deck.pptx`) reads each
slide as a title, lines with level, notes, and pictures, charts and tables by name.
Placeholders go first. Loose boxes are ordered by cutting the slide at its
widest empty bands, and the title is guessed by size and place. Each slide gets a verdict:
**good** (it can be used as it is), **acceptable** (it needs a touch, such as a missing title or a
line out of place) or **poor** (it cannot be followed, or the content is not in it).

The sample is 49 public decks, 1,417 slides, drawn at random with a fixed seed, one per author,
body or project: 22 of universities and conferences (13 in Spanish), 13 of British
and Canadian administrations, 5 of Microsoft and NVIDIA, 9 of business, mostly pitch
decks. The rules were tuned on other files and not changed after seeing these.

| | Good | Acceptable | Poor |
|---|---|---|---|
| Automatic, all slides | 52 % | 33 % | 16 % |
| Automatic, each deck counting the same | 56 % | 30 % | 14 % |
| By eye, 60 random slides, without seeing the verdict | 52 % | 35 % | 13 % |
| Universities and conferences, automatic | 67 % | 25 % | 8 % |
| Administrations, automatic | 54 % | 39 % | 7 % |
| Microsoft and NVIDIA, automatic | 34 % | 40 % | 26 % |
| Business, 8 pitch decks in English, automatic | 21 % | 35 % | 44 % |

- **The verdict is right on the whole and not slide by slide.** It agrees with the eye in 41 of 60 slides.
  It was wrong by two steps in 3, two of them called good: one had its content in a picture and the
  other figures mixed up in its title. With 60 slides the margin of the 52 % is about 13 points.
- **32 of 49 decks** have at least 9 of 10 slides that are not poor.
- **The nearest to a client proposal is the worst.** By eye, of the 11 business slides, 2
  were good, 6 acceptable and 3 poor. These decks have cards, steps and figures in loose boxes.

Typical failures, the most frequent first: many loose boxes (steps and their
numbers apart, cards, matrices); no title, or one guessed badly; content that is inside a picture;
labels of a drawing left out though they were the subject; SmartArt whose stored order is not
the order seen; bullets, page numbers and footers typed by hand.

**Typing back works for words and not for new lines.** One line in up to 10 slides of 48 decks (447
slides; one protected deck was left out) was typed three ways, and PowerPoint measured text and boxes:

| Typed in the script | The design holds | What breaks |
|---|---|---|
| The same words in another order | 443 of 447, 99 % | Almost nothing |
| The line a third longer | 381 of 447, 85 % | Leaves the slide, or runs over a neighbour |
| A new line below | 244 of 447, 55 % | The same, and in 51 the new line does not look like the start of the one above |

Only the shape typed in changes. Those 51 are nearly all lines that start in bold and end without
it: the new one copies the end. The design counts as held when the text passes the end of a box that nobody
sees and touches nothing. The text of a SmartArt can be read and not typed. Checking that a deck
still opens showed two faults, now fixed: a new line lost the size of the one above, and decks that
declare namespaces on each element refused new lines.

**Conclusion about Guion.** The script is a good way to read and correct imported decks, and not a good
way to restructure them. So the cheaper Guion stands, with one addition whose reading and typing
already work in the spike: imported decks open on the slide, with their script beside it to move around and correct
words. Adding lines or changing the composition of an imported slide is done on the slide.

**How it was used.** The app offers it, to read, find and move, in decks with at least half of their slides good and at most
one in ten poor. That is 25 of the 49, and one of the nine of business. A poor slide is drawn in the place of its
text, and lines equal in half of the slides, which are footers typed by hand, are left out. Words are corrected on the slide.

**The number that would change it: 70 % of good slides in the decks the user really
receives.** It is 52 % here and 21 % in pitch decks. At 70 % or more, the script can be the main
view of imported decks too. If it stays near the 21 % and most of the work is on decks made by others,
choose Escena. To know it, run `script.py stats` on ten of the user's own decks, with their
permission; nothing leaves the PC.

### Smallest useful version

Open a deck made by others, correct its texts, move things, change pictures, add and
order slides, write notes, present it and save a PDF. Those are the rows marked
"yes": 32 points plus the interface. Tables, charts and the rest are kept and drawn as
well as possible, not edited. A deck with charts would show a hole when presented, so
until charts are drawn the app must say so on opening.

### Order of work

1. Autofit against PowerPoint, on its own. It can change the plan, and Guion rests on it.
2. If Guion is chosen, `script.py stats` on the user's own decks, before any interface.
3. `crates/opc`, the engine and undo.
4. Text in shapes, then the canvas, then the interface chosen.
5. Presenting and PDF. This is the smallest useful version.
6. Charts and tables, then the rest of the first table.

## Main risks

1. **Autofit.** Text that shrinks differently is easy to see. No experiment here
   shows that it can be matched. Do this first, with a tool that compares sizes
   against PowerPoint.
2. **Fonts.** A deck opened without its fonts breaks lines elsewhere, in PowerPoint
   as well. Worse, several of Office's current themes use fonts that PowerPoint
   showed and the browser did not find: PowerPoint has them for itself. Those decks
   need a substitute chosen by width.
3. **Charts and metafiles** leave holes in decks from companies. Both need a
   drawing of our own.
4. **Presenting** is where people forgive nothing: video, two screens, animations.
5. **Checks are blind in part.** Without alerts PowerPoint opens some damaged files
   without a word; see the README of the tool. The lint has to grow with the edits.

## Open questions

1. **Which interface?** See what each adds in "Size of a 1.0". Recommended: if Guion, the
   cheaper one, and only after steps 1 and 2 of the order of work. If most of the work
   is on pitch decks made by others, Escena.
2. **Animations in 1.0?** Recommended: keep them all, play only appear and fade on
   click, and say so when presenting a deck that has others.
3. **Charts in 1.0?** Recommended: draw bar, line, pie and scatter, and open
   the data for editing later.
4. **Masters?** Recommended: change layout and theme colors in 1.0, edit masters later.
5. **Deleting a slide others link to.** Recommended: remove the links, as now, and
   tell the user how many.
6. **`crates/opc`.** Recommended: yes, when the second app needs it, with the owner
   of `crates/docx`.

## Sources

- [ECMA-376 Part 1, 5th edition](https://ecma-international.org/publications-and-standards/standards/ecma-376/):
  13.3 (parts of a presentation), 19.3.1.36 (`ph`), 19.5 (animation), 19.7.13 (slide ids
  from 256 to below 2147483648), 21.1.2.1.3 (`normAutofit`), and the preset
  geometries that come with it.
- [MS-PPTX](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-pptx/), revision 25.0
  of August 2024: sections, threaded comments and newer transitions. Its index was read;
  the structures were taken from files PowerPoint wrote.
- [MS-OI29500, normAutofit](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500/d39a4528-75c3-4542-88aa-db874e68085c)
  and [font part](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500/ea097c57-5794-4624-b08e-017b47051b1d).
