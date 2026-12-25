# PowerPoint QA

Judges the spike of `crates/pptx` against Microsoft PowerPoint.

```powershell
cd tools/pptx-qa
python -m venv .venv; .venv\Scripts\pip install -r requirements.txt
cargo build --release --manifest-path ..\..\crates\pptx\Cargo.toml -j 6

.venv\Scripts\python qa.py save              # untouched and edited files, in PowerPoint
.venv\Scripts\python qa.py save --no-ppt     # the same without PowerPoint, seconds
.venv\Scripts\python qa.py look              # our drawing of each slide next to PowerPoint's
.venv\Scripts\python selftest.py             # prove that the checks notice damage
.venv\Scripts\python decks.py [name]         # rebuild the decks with PowerPoint
.venv\Scripts\python extra.py               # decks from installed templates, kept out of git
.venv\Scripts\python fidelity.py score folder tag  # decks of others against PowerPoint, see its first lines
.venv\Scripts\python foreign.py            # rebuild 12-foreign.pptx, without PowerPoint
.venv\Scripts\python drawing.py slide.html   # DOM against canvas, as a ratio
.venv\Scripts\python speed.py deck.pptx      # processor time, for an idle PC
.venv\Scripts\python hidden.py fit.py make 90      # autofit of PowerPoint, see docs/slidelight/RISKS.md
.venv\Scripts\python hidden.py compose.py           # edit our compositions in PowerPoint
.venv\Scripts\python hidden.py judge.py folder      # decks saved by the app: repair, pictures, type and save
.venv\Scripts\python hidden.py motion.py out *.pptx  # transitions and animated paragraphs
.venv\Scripts\python script.py stats *.pptx        # how good a script each deck gives, no PowerPoint
.venv\Scripts\python script.py sheet out *.pptx    # random slides next to their script, to judge by eye
.venv\Scripts\python script.py back out *.pptx     # type lines back and measure the design in PowerPoint
```

`save` and `look` take any files; without them they use `crates/pptx/tests/fixtures`.
`--shard 1/8` takes one file in eight and `--slides 5` compares five slides per
file. Results go to `.work`, outside git. It needs Windows, PowerPoint, Python 3.12,
Rust, Edge for `look`, and ffmpeg for `decks.py`.

## What `save` checks

Each file is saved untouched and with up to ten edits: type in a shape, change
its paragraphs, move a shape, one with an inherited place, one in a group and an
embedded object, duplicate, delete and reorder slides, and several at once.

1. Untouched: the same parts, in the same order, with the same bytes.
2. Edited: only the parts that the edit is about changed, appeared or went.
3. Lint: no dangling relationship, missing content type, repeated id, or section
   list that disagrees with the slides, beyond what the original already had.
4. PowerPoint opens it, and slide by slide has the same shapes, places, notes,
   comments, animations and transition, the same sections and custom shows, and
   the same picture. An edited slide must look or be placed differently.

PowerPoint runs without alerts, so a file it would offer to repair fails to open. When
that happens with the original itself, the original and every saved file are opened
through PowerPoint's repair and compared in the same way. The result counts those files
apart, as well as any that PowerPoint does not open at all, for which only steps
1 to 3 say something. The files get the extension that their content declares, because
PowerPoint refuses any other. Slide numbers are left out of the pictures when a
slide changes place.

`PPTX_CASES=<folder> cargo test` in `crates/pptx` writes the odd decks its tests build
(the highest slide id, links in notes and masters, repeated shape ids), to be
passed to `save`.

`selftest.py` shows the exceptions: it opens without a word a file with an
unknown element, a repeated shape id, a section list that disagrees or a slide
without content type. Nothing was lost in those cases, and the lint sees the last two.

## What `canvas.py` checks

`hidden.py canvas.py <folder> [text...]` opens each deck in PowerPoint and compares the place, size, turn and
order of every shape with what the engine reads. With texts, only the files whose name has one
of them, and it leaves their pictures. The decks come from `PPTX_CASES` or `canvas.test.mjs --shots`.

## Living with the user's PowerPoint

PowerPoint is single instance. The tools refuse to start while a POWERPNT.EXE
exists, print the pid of the one they start, and leave it running if a
presentation of someone else or a window appears in it. A call that hangs ends only
that process, and only if it has no window. An empty file `.work/stop` ends a
long run before its next shard.
