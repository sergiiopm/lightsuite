//! An open deck: its edits, its history, and the only way out of it.
//!
//! The truth is the package. The script is read from it, and every change to
//! the script is written to it at once, so undo has one thing to go back to.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::arrange::{holds_script, End, Route, ShapeView, Shift, Stack};
use crate::carry::{self, Arrived, Carried};
use crate::clip::Clip;
use crate::compose::{LayoutView, Theme, LOOKS};
use crate::deck::{parse, Deck};
use crate::error::{Error, Result};
use crate::footers::Footers;
use crate::find::{Rewrite, TextAt};
use crate::format::{Dress, Styles};
use crate::lines::{guess, Arrange, Compositions, Line, Old, Reading};
use crate::looks::{self, Look};
use crate::media::{Media, Pic};
use crate::motion::Passing;
use crate::package::rels_path;
use crate::para::Run;
use crate::script::{Read, ReadLine, Verdict};
use crate::sections::Section;
use crate::shapes::ShapeKey;
use crate::template::{self, Composition};

const HISTORY: usize = 500;
/// Each session has a number, so that a clip knows whether it is at home.
static SESSIONS: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Deserialize)]
pub struct Written {
    pub id: u32,
    pub title: Vec<Run>,
    pub lines: Vec<Line>,
    pub notes: String,
}

/// A change to the deck. Slides are named by their id, which is chosen by who makes them.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Edit {
    /// Slides of the script that changed, and the order of all when that did.
    Script {
        #[serde(default)]
        order: Option<Vec<u32>>,
        slides: Vec<Written>,
    },
    /// Another composition; none leaves it to the text.
    Compose { slide: u32, composition: Option<Composition> },
    /// Moves, resizes and turns.
    Arrange { slide: u32, shapes: Vec<Shift> },
    /// `grow` is how much a box that takes the height of its text goes down and gets taller, in EMU.
    Text {
        slide: u32,
        id: u32,
        nth: usize,
        text: String,
        /// The same letters with their looks, by paragraphs.
        #[serde(default)]
        runs: Option<Vec<Vec<Run>>>,
        /// Row and column, in a table.
        #[serde(default)]
        cell: Option<[usize; 2]>,
        #[serde(default)]
        grow: Option<[i64; 2]>,
    },
    Remove { slide: u32, shapes: Vec<ShapeKey> },
    Stack { slide: u32, shapes: Vec<ShapeKey>, to: Stack },
    Group { slide: u32, shapes: Vec<ShapeKey> },
    Ungroup { slide: u32, shapes: Vec<ShapeKey> },
    Copy { slide: u32, shapes: Vec<ShapeKey>, dx: i64, dy: i64 },
    /// What is on the clipboard, by its key: see [`Session::offer`].
    Paste { slide: u32, clip: String },
    /// Left, top, width and height, in EMU.
    Shape { slide: u32, kind: String, at: [i64; 4] },
    /// A new line, or the ends of one there is.
    Line {
        slide: u32,
        #[serde(default)]
        line: Option<ShapeKey>,
        /// For a new one, also the next.
        #[serde(default)]
        route: Route,
        /// At its start and at its end.
        #[serde(default)]
        arrows: [bool; 2],
        ends: [End; 2],
    },
    Notes { slide: u32, text: String },
    Order { order: Vec<u32> },
    /// The slides in this order, each in its section. Without sections the order stays.
    Sections { sections: Vec<Section> },
    /// Other letters here and there, which look like the ones that go.
    Rewrite { changes: Vec<Rewrite> },
    Duplicate { slide: u32, copy: u32 },
    /// `more`: others that go with it.
    Delete {
        slide: u32,
        #[serde(default)]
        more: Vec<u32>,
    },
    /// Slides from the clipboard after another one, by their key: see [`Session::offer_slides`]. `ids` are the numbers they get.
    /// `keep`: with the look they had. `again`: in the place of what the last change was.
    PasteSlides {
        after: u32,
        ids: Vec<u32>,
        clip: String,
        #[serde(default)]
        keep: bool,
        #[serde(default)]
        again: bool,
    },
    /// A picture from [`Session::stash`]. In a script it is one more line, after another one.
    Picture {
        slide: u32,
        line: u32,
        #[serde(default)]
        after: Option<u32>,
        media: u64,
        name: String,
        alt: String,
    },
    /// Another picture in the same frame.
    Replace { slide: u32, id: u32, nth: usize, media: u64, name: String, alt: String },
    /// Fractions cut from left, top, right and bottom.
    Crop { slide: u32, id: u32, nth: usize, crop: [f64; 4] },
    /// What a shape says to who does not see it.
    Alt { slide: u32, id: u32, nth: usize, text: String },
    /// A slide with the places of a layout of the deck.
    Insert { slide: u32, layout: String, after: u32 },
    Layout { slide: u32, layout: String },
    Theme { theme: Theme },
    /// Passed over when presenting, or not.
    Hide { slide: u32, on: bool },
    /// How slides come in. One with a transition of others keeps it.
    Transition { slides: Vec<u32>, kind: Passing },
    /// The date, the footer and the number of these slides. Without `covers`, covers are left with none.
    Footers { slides: Vec<u32>, covers: bool, footers: Footers },
    /// The look of letters and paragraphs.
    Format { places: Vec<Dress> },
    /// Changes the fill and the line of shapes.
    Paint { slide: u32, shapes: Vec<ShapeKey>, coat: crate::Coat },
    /// Rows, columns and sizes of a table. Without its last row or column it goes.
    Table { slide: u32, id: u32, nth: usize, change: crate::TableChange },
    /// A new table, in the first empty place that takes one or in the middle.
    InsertTable { slide: u32, rows: usize, columns: usize },
}

/// A text measured by the page.
#[derive(Debug, Clone, Deserialize)]
pub struct Fitted {
    pub id: u32,
    pub nth: usize,
    pub scale: f64,
    pub less: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideView {
    pub id: u32,
    /// Changes whenever the slide is drawn in another way.
    pub rev: u64,
    pub auto: bool,
    /// The only texts to measure. None is all of them, on slides that are ours.
    pub touched: Option<Vec<ShapeKey>>,
    /// It cannot be read. It is there, it can go, and nothing is written in it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub damaged: bool,
    #[serde(flatten)]
    pub reading: Reading,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub order: Vec<u32>,
    /// Slides that are not as they were.
    pub slides: Vec<SlideView>,
    /// Slides whose texts have to be measured before saving.
    pub unfit: Vec<u32>,
    pub revision: u64,
    pub dirty: bool,
    pub undo: bool,
    pub redo: bool,
    /// Where the caret goes, as the page wrote it.
    pub caret: Option<String>,
    /// Shapes that this change made, to go on with them.
    pub made: Vec<ShapeKey>,
    pub sections: Vec<Section>,
    /// What became of the slides that this change brought.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arrived: Option<Arrived>,
    /// What is behind the keys of the letters of these slides.
    pub looks: BTreeMap<String, Look>,
}

#[derive(Clone, Default)]
struct State {
    edits: Edits,
    /// Numbers of the lines of each slide, in reading order.
    lines: BTreeMap<u32, Vec<u32>>,
    /// Slides that follow what their text asks for.
    auto: BTreeSet<u32>,
    unfit: BTreeSet<u32>,
    /// Texts changed on slides of others, whose other texts keep the size they came with.
    touched: BTreeMap<u32, Vec<ShapeKey>>,
    revision: u64,
    /// Layouts that are compositions.
    known: Arc<Compositions>,
}

const NONE: Footers = Footers { date: None, footer: None, number: false };

type Edits = BTreeMap<String, Option<Arc<[u8]>>>;

struct Entry {
    state: State,
    before: Option<String>,
    after: Option<String>,
}

pub struct Session {
    deck: Deck,
    /// Everything of the state but the edits, which live in the deck.
    state: State,
    scripted: bool,
    /// Slides that cannot be read.
    damaged: BTreeSet<u32>,
    lang: String,
    undo: Vec<Entry>,
    redo: Vec<Entry>,
    revs: HashMap<u32, u64>,
    counter: u64,
    next_line: u32,
    saved: u64,
    stash: BTreeMap<u64, Media>,
    /// Pictures that left the script, by their line: pasting brings them back.
    kept: HashMap<u32, Pic>,
    made: Vec<ShapeKey>,
    number: u64,
    clip: Option<(String, Arc<Clip>)>,
    carried: Option<(String, Arc<Carried>)>,
    arrived: Option<Arrived>,
    /// The revision that the last slides that came in made.
    pasted: Option<u64>,
}

impl Session {
    pub fn new(lang: &str) -> Result<Session> {
        let mut s = Session::open(template::new_deck(lang)?)?;
        s.lang = lang.to_string();
        let (id, part) = s.deck.slide_ids()?.into_iter().next().ok_or(Error::Invalid("no slide".into()))?;
        s.deck.write_lines(id, &part, &[], &[], &HashMap::new(), Arrange::Guess { first: true }, &mut s.state.known, lang)?;
        s.state.auto.insert(id);
        Ok(s)
    }

    pub fn open(bytes: Vec<u8>) -> Result<Session> {
        let deck = Deck::open(bytes)?;
        let slides = deck.slide_ids()?;
        let damaged: BTreeSet<u32> = slides.iter().filter(|(_, part)| !deck.legible(part)).map(|s| s.0).collect();
        // A script is written over whole slides, with their notes and their layouts. Without one of those it is a deck to touch by hand.
        let whole = |part: &str| deck.notes(part).is_ok() && deck.chain(part)[1..].iter().all(|p| deck.sound(p));
        let scripted = deck.has_tag(template::TAG) && damaged.is_empty() && slides.iter().all(|(_, part)| whole(part));
        let known = if scripted { deck.compositions() } else { Vec::new() };
        let lang = deck.language();
        let mut s = Session {
            deck,
            state: State { known: Arc::new(known), ..State::default() },
            scripted,
            damaged,
            lang,
            undo: Vec::new(),
            redo: Vec::new(),
            revs: HashMap::new(),
            counter: 0,
            next_line: 0,
            saved: 0,
            stash: BTreeMap::new(),
            kept: HashMap::new(),
            made: Vec::new(),
            number: SESSIONS.fetch_add(1, Ordering::Relaxed),
            clip: None,
            carried: None,
            arrived: None,
            pasted: None,
        };
        for (i, (id, part)) in s.deck.slide_ids()?.into_iter().enumerate() {
            let Ok(read) = s.deck.reading(&part, &[], &mut s.next_line) else { continue };
            s.state.lines.insert(id, read.lines.iter().map(|l| l.id).collect());
            // Not written anywhere: a slide arranged as its text asks goes on doing so.
            if s.scripted && !read.by_hand && read.composition == Some(guess(&read.title, &read.lines, i == 0)) {
                s.state.auto.insert(id);
            }
        }
        Ok(s)
    }

    /// Whether the deck was written here, so it has a script.
    pub fn scripted(&self) -> bool {
        self.scripted
    }

    /// The day, for the dates that follow it.
    pub fn set_today(&mut self, day: [u16; 3]) {
        self.deck.today = Some(day);
    }

    pub fn deck(&self) -> &Deck {
        &self.deck
    }

    /// The slide in a place of the deck.
    pub fn slide_at(&self, index: usize) -> Result<Option<u32>> {
        Ok(self.deck.order()?.get(index).map(|s| s.0))
    }

    pub fn revision(&self) -> u64 {
        self.state.revision
    }

    /// The only way out: the original package with the parts that changed.
    pub fn bytes(&self) -> Result<Vec<u8>> {
        self.deck.save()
    }

    pub fn unfit(&self) -> Vec<u32> {
        self.state.unfit.difference(&self.damaged).copied().collect()
    }

    pub fn mark_saved(&mut self, revision: u64) {
        self.saved = revision;
    }

    /// A rescued deck is not saved anywhere yet.
    pub fn mark_unsaved(&mut self) {
        self.saved = u64::MAX;
    }

    pub fn dirty(&self) -> bool {
        self.state.revision != self.saved
    }

    /// The whole deck, as after opening it.
    pub fn everything(&mut self) -> Result<Changed> {
        let all = self.deck.slide_ids()?;
        self.report(all, None)
    }

    fn report(&mut self, changed: Vec<(u32, String)>, caret: Option<String>) -> Result<Changed> {
        let mut slides = Vec::with_capacity(changed.len());
        for (id, part) in changed {
            let ids = self.state.lines.get(&id).cloned().unwrap_or_default();
            let damaged = self.damaged.contains(&id);
            let reading = if damaged { Reading::default() } else { self.deck.reading(&part, &ids, &mut self.next_line)? };
            self.state.lines.insert(id, reading.lines.iter().map(|l| l.id).collect());
            let touched = (!self.scripted).then(|| self.state.touched.get(&id).cloned().unwrap_or_default());
            slides.push(SlideView { id, rev: self.revs.get(&id).copied().unwrap_or(0), auto: self.state.auto.contains(&id), touched, damaged, reading });
        }
        let runs = slides.iter().flat_map(|s| s.reading.lines.iter().flat_map(|l| &l.runs).chain(&s.reading.title));
        let keys: BTreeSet<&str> = runs.filter_map(|r| r.look.as_deref()).collect();
        let looks = looks::describe(keys.into_iter());
        Ok(Changed {
            looks,
            order: self.deck.slide_ids()?.into_iter().map(|s| s.0).collect(),
            slides,
            unfit: self.unfit(),
            revision: self.state.revision,
            dirty: self.dirty(),
            undo: !self.undo.is_empty(),
            redo: !self.redo.is_empty(),
            caret,
            made: std::mem::take(&mut self.made),
            sections: self.deck.sections()?,
            arrived: self.arrived.take(),
        })
    }

    /// Slides whose parts are not the ones of `before`, with a new revision each.
    fn differences(&mut self, before: &Edits) -> Result<Vec<(u32, String)>> {
        let now = self.deck.edits();
        let same = |a: Option<&Option<Arc<[u8]>>>, b: Option<&Option<Arc<[u8]>>>| match (a, b) {
            (Some(Some(a)), Some(Some(b))) => Arc::ptr_eq(a, b) || a == b,
            (a, b) => a == b,
        };
        let parts: BTreeSet<&String> =
            before.keys().chain(now.keys()).filter(|k| !same(before.get(*k), now.get(*k))).collect();
        let notes = parts.iter().any(|p| p.contains("notesSlide"));
        // The theme, a master or a layout is part of every slide on it.
        let above: Vec<&String> =
            parts.iter().filter(|p| ["theme/", "slideMasters/", "slideLayouts/", "tableStyles"].iter().any(|d| p.contains(d))).copied().collect();
        let mut chains: HashMap<String, bool> = HashMap::new();
        let mut out = Vec::new();
        for (id, part) in self.deck.slide_ids()? {
            let mut own = parts.contains(&part) || parts.contains(&rels_path(&part));
            if !own && !above.is_empty() {
                let layout = self.deck.related(&part, "slideLayout").unwrap_or_default();
                own = *chains.entry(layout.clone()).or_insert_with(|| {
                    let master = self.deck.related(&layout, "slideMaster").unwrap_or_default();
                    let theme = self.deck.related(&master, "theme").unwrap_or_default();
                    // A layout more in the list of the master does not change how the others look.
                    above.iter().any(|p| **p == layout || **p == theme || (**p == master && !self.only_lists(before, p)))
                });
            }
            if own || (notes && self.deck.related(&part, "notesSlide").is_some_and(|n| parts.contains(&n))) {
                out.push((id, part));
            }
        }
        for (id, _) in &out {
            self.counter += 1;
            self.revs.insert(*id, self.counter);
        }
        Ok(out)
    }

    fn snapshot(&self) -> State {
        State { edits: self.deck.edits().clone(), ..self.state.clone() }
    }

    fn restore(&mut self, state: State) {
        self.deck.set_edits(state.edits.clone());
        self.state = State { edits: Edits::new(), ..state };
    }

    /// One change and one entry of the history. `merge` joins it to the entry before.
    pub fn apply(&mut self, edit: Edit, merge: bool, before: Option<String>, after: Option<String>) -> Result<Changed> {
        if matches!(edit, Edit::PasteSlides { again: true, .. }) {
            return self.instead(edit, after);
        }
        let old = self.snapshot();
        let brings = matches!(edit, Edit::PasteSlides { .. });
        if let Err(e) = self.run(edit) {
            self.restore(old);
            return Err(e);
        }
        let changed = self.differences(&old.edits)?;
        if changed.is_empty() && old.lines == self.state.lines && self.deck.edits() == &old.edits {
            // The same text written again: nothing to undo.
            self.state.unfit = old.unfit;
            let auto = std::mem::replace(&mut self.state.auto, old.auto);
            self.state.auto = auto;
            return self.report(changed, None);
        }
        self.counter += 1;
        self.state.revision = self.counter;
        self.redo.clear();
        if brings {
            self.pasted = Some(self.state.revision);
        }
        match self.undo.last_mut().filter(|_| merge) {
            Some(last) => last.after = after,
            None => self.undo.push(Entry { state: old, before, after }),
        }
        if self.undo.len() > HISTORY {
            self.undo.remove(0);
        }
        self.report(changed, None)
    }

    /// Makes a change in the place of the last one, which leaves no trace.
    fn instead(&mut self, edit: Edit, after: Option<String>) -> Result<Changed> {
        // Something written meanwhile is not to be thrown away.
        if self.pasted != Some(self.state.revision) {
            return Err(Error::Invalid("something else was changed since".into()));
        }
        let now = self.snapshot();
        let last = self.undo.pop().ok_or_else(|| Error::Invalid("there is nothing to change".into()))?;
        self.restore(last.state.clone());
        if let Err(e) = self.run(edit) {
            self.restore(now);
            self.undo.push(last);
            return Err(e);
        }
        let changed = self.differences(&now.edits)?;
        self.counter += 1;
        self.state.revision = self.counter;
        self.redo.clear();
        self.pasted = Some(self.state.revision);
        self.undo.push(Entry { after, ..last });
        self.report(changed, None)
    }

    pub fn undo(&mut self) -> Result<Option<Changed>> {
        let Some(entry) = self.undo.pop() else { return Ok(None) };
        let now = self.snapshot();
        let caret = entry.before.clone();
        self.restore(entry.state);
        let changed = self.differences(&now.edits)?;
        self.redo.push(Entry { state: now, before: entry.before, after: entry.after });
        self.report(changed, caret).map(Some)
    }

    pub fn redo(&mut self) -> Result<Option<Changed>> {
        let Some(entry) = self.redo.pop() else { return Ok(None) };
        let now = self.snapshot();
        let caret = entry.after.clone();
        self.restore(entry.state);
        let changed = self.differences(&now.edits)?;
        self.undo.push(Entry { state: now, before: entry.before, after: entry.after });
        self.report(changed, caret).map(Some)
    }

    /// Stores what the page measured. It completes the last change, so it makes no entry of its own.
    /// Measures of an older drawing are of no use.
    pub fn fit(&mut self, slide: u32, rev: u64, texts: &[Fitted]) -> Result<bool> {
        if self.revs.get(&slide).copied().unwrap_or(0) != rev {
            return Ok(false);
        }
        let index = self.index(slide)?;
        let ours = |t: &&Fitted| self.scripted || self.state.touched.get(&slide).is_some_and(|k| k.contains(&ShapeKey { id: t.id, nth: t.nth }));
        for t in texts.iter().filter(ours).cloned().collect::<Vec<_>>() {
            self.deck.set_fit(index, ShapeKey { id: t.id, nth: t.nth }, t.scale, t.less)?;
        }
        self.state.unfit.remove(&slide);
        Ok(true)
    }

    /// The place of a slide that can be read.
    fn index(&self, slide: u32) -> Result<usize> {
        self.legible(slide)?;
        self.place(slide)
    }

    fn legible(&self, slide: u32) -> Result<()> {
        let part = || self.deck.order().ok()?.iter().find(|s| s.0 == slide).map(|s| s.1.clone());
        match self.damaged.contains(&slide) {
            true => Err(Error::Xml { part: part().unwrap_or_default(), message: "the slide is damaged".into() }),
            false => Ok(()),
        }
    }

    fn place(&self, slide: u32) -> Result<usize> {
        self.deck.order()?.iter().position(|s| s.0 == slide).ok_or_else(|| Error::Invalid(format!("no slide {slide}")))
    }

    fn part(&self, slide: u32) -> Result<String> {
        self.legible(slide)?;
        let order = self.deck.order()?;
        order.iter().find(|s| s.0 == slide).map(|s| s.1.clone()).ok_or_else(|| Error::Invalid(format!("no slide {slide}")))
    }

    /// The slide drawn, to be styled with [`crate::STYLE`].
    pub fn render(&self, slide: u32, base: &str) -> Result<String> {
        self.deck.section(self.index(slide)?, base)
    }

    /// The slide drawn with each composition, without changing it.
    pub fn previews(&mut self, slide: u32, base: &str) -> Result<Vec<(Composition, String)>> {
        let old = self.snapshot();
        let mut out = Vec::new();
        let read = self.deck.reading(&self.part(slide)?, &[], &mut self.next_line.clone())?;
        let tabs = read.lines.iter().any(|l| l.text().contains('\t'));
        let pictures = read.lines.iter().filter(|l| l.picture.is_some()).count();
        for c in Composition::ALL {
            // Those that have something to arrange.
            let applies = match c {
                Composition::Photo => pictures == 1,
                Composition::Table => tabs,
                _ => true,
            };
            if !applies && read.composition != Some(c) {
                continue;
            }
            let drawn = self.compose(slide, Some(c)).and_then(|()| self.render(slide, base));
            self.restore(old.clone());
            out.push((c, drawn?));
        }
        Ok(out)
    }

    fn run(&mut self, edit: Edit) -> Result<()> {
        match edit {
            Edit::Script { order, slides } => self.write(order, slides),
            Edit::Compose { slide, composition } => self.compose(slide, composition),
            Edit::Arrange { slide, shapes } => {
                let index = self.index(slide)?;
                let keys: Vec<ShapeKey> = shapes.iter().map(Shift::key).collect();
                if self.says(index, &keys)? {
                    self.state.auto.remove(&slide);
                }
                if shapes.iter().any(|s| s.dw != 0 || s.dh != 0) {
                    self.touch(slide, &keys);
                }
                self.deck.arrange(index, &shapes)
            }
            Edit::Text { slide, id, nth, text, runs, cell, grow } => {
                let (index, key) = (self.index(slide)?, ShapeKey { id, nth });
                self.touch(slide, &[key]);
                let part = self.part(slide)?;
                let before = self.deck.text(&part)?;
                let text: String = text.chars().filter(|&c| c >= ' ' || matches!(c, '\n' | '\u{b}' | '\t')).collect();
                self.deck.ensure_text(index, key)?;
                self.deck.write_text(index, key, cell, &text, runs.as_deref())?;
                if self.deck.text(&part)? != before {
                    self.state.lines.remove(&slide);
                }
                match (grow, cell) {
                    (Some([_, dh]), Some(cell)) => self.deck.grow_row(index, key, cell, dh),
                    (Some([dy, dh]), None) => self.deck.arrange(index, &[Shift { id, nth, dy, dh, ..Shift::default() }]),
                    (None, _) => Ok(()),
                }
            }
            Edit::Remove { slide, shapes } => {
                let index = self.index(slide)?;
                let says = self.says(index, &shapes)?;
                self.deck.remove_shapes(index, &shapes)?;
                self.state.touched.remove(&slide);
                if says {
                    self.state.lines.remove(&slide);
                    if self.state.auto.contains(&slide) {
                        return self.compose(slide, None);
                    }
                }
                Ok(())
            }
            Edit::Stack { slide, shapes, to } => {
                self.read_again(slide);
                self.deck.stack(self.index(slide)?, &shapes, to)
            }
            Edit::Group { slide, shapes } => {
                self.by_hand(slide, &shapes)?;
                self.made = vec![self.deck.group(self.index(slide)?, &shapes, self.spanish())?];
                Ok(())
            }
            Edit::Ungroup { slide, shapes } => {
                self.read_again(slide);
                self.made = self.deck.ungroup(self.index(slide)?, &shapes)?;
                Ok(())
            }
            Edit::Copy { slide, shapes, dx, dy } => {
                self.by_hand(slide, &shapes)?;
                self.made = self.deck.duplicate_shapes(self.index(slide)?, &shapes, dx, dy)?;
                Ok(())
            }
            Edit::Paste { slide, clip } => {
                let clip = self.clip.as_ref().filter(|c| c.0 == clip).map(|c| c.1.clone());
                let clip = clip.ok_or_else(|| Error::Invalid("that is not on the clipboard any more".into()))?;
                let same = clip.from == self.number;
                self.made = self.deck.put_clip(self.index(slide)?, &clip, same)?;
                let made = self.made.clone();
                // Pictures are lines of the script.
                self.by_hand(slide, &made)?;
                if !same {
                    // The letters may be others here.
                    self.touch(slide, &made);
                }
                Ok(())
            }
            Edit::Shape { slide, kind, at } => {
                self.made = vec![self.deck.add_shape(self.index(slide)?, &kind, at, &self.lang)?];
                Ok(())
            }
            Edit::Line { slide, line, route, arrows, ends } => {
                let index = self.index(slide)?;
                match line {
                    Some(line) => self.deck.set_ends(index, line, ends),
                    None => {
                        self.made = vec![self.deck.insert_line(index, route, arrows, ends, self.spanish())?];
                        Ok(())
                    }
                }
            }
            Edit::Notes { slide, text } => self.deck.set_notes(&self.part(slide)?, &text),
            Edit::Order { order } => self.sort(&order),
            Edit::Sections { sections } => {
                if !sections.is_empty() {
                    let order: Vec<u32> = sections.iter().flat_map(|s| s.slides.iter().copied()).collect();
                    let have: BTreeSet<u32> = self.deck.order()?.iter().map(|s| s.0).collect();
                    if order.len() != have.len() || order.iter().copied().collect::<BTreeSet<_>>() != have {
                        return Err(Error::Invalid("sections need every slide, each once".into()));
                    }
                    self.sort(&order)?;
                }
                self.deck.set_sections(&sections)
            }
            Edit::Rewrite { changes } => {
                let slides: BTreeSet<u32> = changes.iter().map(|c| c.slide).collect();
                for slide in slides {
                    let mine: Vec<&Rewrite> = changes.iter().filter(|c| c.slide == slide).collect();
                    let emptied = self.deck.rewrite(self.index(slide)?, &self.part(slide)?, &mine)?;
                    if emptied {
                        self.state.lines.remove(&slide);
                    }
                    let keys: Vec<ShapeKey> = mine.iter().filter(|c| !c.notes).map(|c| ShapeKey { id: c.id, nth: c.nth }).collect();
                    if keys.is_empty() {
                        continue;
                    }
                    self.touch(slide, &keys);
                    if self.state.auto.contains(&slide) {
                        self.compose(slide, None)?;
                    }
                }
                Ok(())
            }
            Edit::Duplicate { slide, copy } => {
                let index = self.index(slide)?;
                self.deck.duplicate_slide_as(index, Some(copy))?;
                if self.state.auto.contains(&slide) {
                    self.state.auto.insert(copy);
                }
                if self.state.unfit.contains(&slide) {
                    self.state.unfit.insert(copy);
                }
                Ok(())
            }
            Edit::Picture { slide, line, after, media, name, alt } => self.picture(slide, line, after, media, &name, &alt),
            Edit::Replace { slide, id, nth, media, name, alt } => {
                let (index, media) = (self.index(slide)?, self.stashed(media)?);
                self.deck.replace_picture(index, ShapeKey { id, nth }, &media, &name, &alt)
            }
            Edit::Crop { slide, id, nth, crop } => {
                let index = self.index(slide)?;
                self.deck.set_picture_crop(index, ShapeKey { id, nth }, crop)
            }
            Edit::Alt { slide, id, nth, text } => {
                let index = self.index(slide)?;
                self.deck.set_alt(index, ShapeKey { id, nth }, &text)
            }
            Edit::Insert { slide, layout, after } => {
                if self.scripted {
                    return Err(Error::Invalid("slides of a script are written in it".into()));
                }
                self.deck.insert_from_layout(slide, &layout, after)
            }
            Edit::Layout { slide, layout } => {
                if self.scripted {
                    return Err(Error::Invalid("slides of a script have compositions".into()));
                }
                self.deck.change_layout(self.index(slide)?, &layout)?;
                self.state.lines.remove(&slide);
                self.state.unfit.insert(slide);
                Ok(())
            }
            Edit::Theme { theme } => {
                let fonts = self.deck.theme()?.fonts;
                self.deck.set_theme(&theme)?;
                if fonts != theme.fonts {
                    // Every text has other widths now.
                    let all: Vec<u32> = self.deck.slide_ids()?.into_iter().map(|s| s.0).collect();
                    self.state.unfit.extend(all);
                }
                Ok(())
            }
            Edit::Hide { slide, on } => self.deck.set_hidden(&self.part(slide)?, on),
            Edit::Transition { slides, kind } => {
                // Those that are damaged stay as they are, and the rest does not wait for them.
                for &slide in slides.iter().filter(|s| slides.len() == 1 || !self.damaged.contains(s)) {
                    let part = self.part(slide)?;
                    self.deck.set_transition(&part, kind)?;
                }
                Ok(())
            }
            Edit::Footers { slides, covers, footers } => {
                for &slide in slides.iter().filter(|s| slides.len() == 1 || !self.damaged.contains(s)) {
                    let part = self.part(slide)?;
                    let none = !covers && self.deck.is_cover(&part);
                    self.deck.set_footers(&part, if none { &NONE } else { &footers })?;
                }
                Ok(())
            }
            Edit::Format { places } => {
                let slides: BTreeSet<u32> = places.iter().map(|p| p.slide).collect();
                for slide in slides {
                    let mine: Vec<&Dress> = places.iter().filter(|p| p.slide == slide).collect();
                    self.deck.dress(self.index(slide)?, &mine)?;
                    self.touch(slide, &mine.iter().map(|p| ShapeKey { id: p.id, nth: p.nth }).collect::<Vec<_>>());
                }
                Ok(())
            }
            Edit::Paint { slide, shapes, coat } => self.deck.paint(self.index(slide)?, &shapes, &coat),
            Edit::Table { slide, id, nth, change } => {
                let (index, key) = (self.index(slide)?, ShapeKey { id, nth });
                let sizes = matches!(change, crate::TableChange::Edge { .. } | crate::TableChange::Height { .. });
                if self.scripted && !sizes && self.deck.listed(index, key)?.placeholder.is_some() {
                    // Its rows are lines of the script.
                    self.state.lines.remove(&slide);
                }
                if !self.deck.change_table(index, key, &change)? {
                    self.deck.remove_shapes(index, &[key])?;
                }
                Ok(())
            }
            Edit::InsertTable { slide, rows, columns } => {
                self.made = vec![self.deck.add_table(self.index(slide)?, rows, columns, &self.lang, self.scripted)?];
                Ok(())
            }
            Edit::Delete { slide, more } => {
                for slide in std::iter::once(slide).chain(more) {
                    self.deck.delete_slide(self.place(slide)?)?;
                    self.forget(slide);
                }
                Ok(())
            }
            Edit::PasteSlides { after, ids, clip, keep, .. } => self.paste_slides(after, &ids, &clip, keep),
        }
    }

    /// Slides for the clipboard, as they are now.
    pub fn carry(&self, slides: &[u32]) -> Result<Carried> {
        let places = slides.iter().map(|&s| self.index(s)).collect::<Result<_>>()?;
        Ok(self.deck.carry(places, self.number, self.scripted))
    }

    /// What the next [`Edit::PasteSlides`] with this key puts.
    pub fn offer_slides(&mut self, key: &str, carried: Arc<Carried>) {
        self.carried = Some((key.to_string(), carried));
    }

    fn paste_slides(&mut self, after: u32, ids: &[u32], clip: &str, keep: bool) -> Result<()> {
        let carried = self.carried.as_ref().filter(|c| c.0 == clip).map(|c| c.1.clone());
        let carried = carried.ok_or_else(|| Error::Invalid("that is not on the clipboard any more".into()))?;
        let arrived = self.deck.put_slides(&carried, carried.from == self.number, after, ids, keep, &self.state.known)?;
        for &id in ids.iter().filter(|_| !arrived.refused) {
            let index = self.place(id)?;
            let part = self.deck.slide(index)?.1;
            let read = self.deck.reading(&part, &[], &mut self.next_line)?;
            self.state.lines.insert(id, read.lines.iter().map(|l| l.id).collect());
            if self.scripted {
                if !read.by_hand && read.composition == Some(guess(&read.title, &read.lines, index == 0)) {
                    self.state.auto.insert(id);
                }
                self.state.unfit.insert(id);
            } else if arrived.other_look {
                let texts = carry::texts_of(&self.deck, index)?;
                self.touch(id, &texts);
            }
        }
        self.arrived = Some(arrived);
        Ok(())
    }

    /// Whether a master only has other layouts in its list than it had.
    fn only_lists(&self, before: &Edits, part: &str) -> bool {
        let without = |text: &str| -> Option<String> {
            let doc = parse(part, text).ok()?;
            let list = crate::deck::child(&doc, doc.root()?, "sldLayoutIdLst")?;
            let mut patch = crate::xml::Patch::new(&doc);
            patch.remove(list);
            Some(patch.finish())
        };
        let old = match before.get(part) {
            Some(Some(d)) => String::from_utf8(d.to_vec()).ok(),
            _ => self.deck.original(part),
        };
        let now = self.deck.text(part).ok();
        matches!((old, now), (Some(a), Some(b)) if without(&a).is_some() && without(&a) == without(&b))
    }

    /// Keeps the bytes of a picture until an edit puts it on a slide. The page has them ready before.
    pub fn stash(&mut self, media: Media) -> u64 {
        self.counter += 1;
        self.stash.insert(self.counter, media);
        // Only the last few: what is on a slide is in the package.
        while self.stash.len() > 24 {
            self.stash.pop_first();
        }
        self.counter
    }

    /// Shapes of a slide for the clipboard. Nothing changes.
    pub fn take(&mut self, slide: u32, shapes: &[ShapeKey]) -> Result<Clip> {
        let index = self.index(slide)?;
        let mut clip = self.deck.take(index, shapes)?;
        clip.from = self.number;
        Ok(clip)
    }

    /// Pictures of the script for the clipboard, by their lines.
    pub fn take_lines(&self, lines: &[u32]) -> Result<Clip> {
        let mut clip = Clip::default();
        clip.from = self.number;
        for &line in lines {
            if let Some(pic) = self.picture_of(line)? {
                clip.pictures.insert(line, pic);
            }
        }
        Ok(clip)
    }

    /// The picture of a line, with its bytes, also when the line has gone.
    fn picture_of(&self, line: u32) -> Result<Option<Pic>> {
        let mut found = None;
        if let Some((slide, ids)) = self.state.lines.iter().find(|(_, ids)| ids.contains(&line)) {
            let mut there = HashMap::new();
            self.deck.old_lines(*slide, &self.part(*slide)?, ids, &mut there)?;
            found = there.remove(&line).and_then(|o| o.pic);
        }
        let mut found = found.or_else(|| self.kept.get(&line).cloned());
        if let Some(pic) = &mut found {
            self.deck.hold(pic);
        }
        Ok(found)
    }

    /// What the next [`Edit::Paste`] with this key puts. `lines` are pictures for lines that the script is about to have:
    /// the number that each one had where it comes from, and the one it has here. Gives back the ones there are.
    pub fn offer(&mut self, key: &str, clip: Arc<Clip>, lines: &[(u32, u32)]) -> Vec<u32> {
        let mut here = Vec::new();
        for (from, line) in lines {
            if let Some(pic) = clip.pictures.get(from) {
                self.kept.insert(*line, pic.clone());
                here.push(*line);
            }
        }
        self.clip = Some((key.to_string(), clip));
        here
    }

    fn stashed(&self, key: u64) -> Result<Media> {
        self.stash.get(&key).cloned().ok_or_else(|| Error::Invalid("that picture has not arrived".into()))
    }

    pub fn theme(&self) -> Result<Theme> {
        self.deck.theme()
    }

    /// The slide drawn with the colors and fonts of each look.
    pub fn looks(&mut self, slide: u32, base: &str) -> Result<Vec<(&'static str, Theme, String)>> {
        let old = self.snapshot();
        let mut out = Vec::new();
        for look in &LOOKS {
            let theme = Theme { colors: look.colors.map(String::from).to_vec(), fonts: look.fonts.map(String::from) };
            let drawn = self.deck.set_theme(&theme).and_then(|()| self.render(slide, base));
            self.restore(old.clone());
            out.push((look.id, theme, drawn?));
        }
        Ok(out)
    }

    /// The layouts of the deck drawn: empty, or with what a slide has. The last one says which it has.
    pub fn layouts(&mut self, slide: u32, with: bool, base: &str) -> Result<(Vec<(LayoutView, String)>, Option<String>)> {
        let old = self.snapshot();
        let index = if with { self.index(slide)? } else { self.place(slide)? };
        let now = self.deck.related(&self.deck.slide(index)?.1, "slideLayout");
        let mut out = Vec::new();
        for l in self.deck.layouts() {
            let drawn = if with {
                self.deck.change_layout(index, &l.part).and_then(|()| self.render(slide, base))
            } else {
                let id = (256..).find(|i| self.place(*i).is_err()).unwrap_or(u32::MAX);
                self.deck.insert_from_layout(id, &l.part, slide).and_then(|()| self.render(id, base))
            };
            self.restore(old.clone());
            // One that cannot be drawn is not offered.
            out.extend(drawn.ok().map(|d| (l, d)));
        }
        Ok((out, now))
    }

    fn picture(&mut self, slide: u32, line: u32, after: Option<u32>, media: u64, name: &str, alt: &str) -> Result<()> {
        let media = self.stashed(media)?;
        let part = self.part(slide)?;
        let pic = Pic::new(&media, name, alt, "p:", "a:");
        if !self.scripted {
            let index = self.index(slide)?;
            return self.deck.place_picture(index, pic);
        }
        let ids = self.state.lines.get(&slide).cloned().unwrap_or_default();
        let read = self.deck.reading(&part, &ids, &mut self.next_line)?;
        let mut lines = read.lines;
        // Zero is before all of them.
        let at = if after == Some(0) { 0 } else { after.and_then(|a| lines.iter().position(|l| l.id == a)).map_or(lines.len(), |i| i + 1) };
        if ids.contains(&line) {
            return Err(Error::Invalid("that line is there already".into()));
        }
        lines.insert(at, Line { id: line, runs: Vec::new(), list: Default::default(), level: 0, picture: Some(line) });
        let mut old = HashMap::new();
        self.deck.old_lines(slide, &part, &ids, &mut old)?;
        old.insert(line, Deck::fresh_line(pic));
        let first = self.index(slide)? == 0;
        let arrange = if self.state.auto.contains(&slide) { Arrange::Guess { first } } else { Arrange::Keep };
        self.deck.write_lines(slide, &part, &read.title, &lines, &old, arrange, &mut self.state.known, &self.lang)?;
        self.state.lines.insert(slide, lines.iter().map(|l| l.id).collect());
        self.state.unfit.insert(slide);
        Ok(())
    }

    /// Finds the pictures of lines that are new where they are: from another slide, copied, or gone before.
    fn bring(&mut self, slides: &[Written], old: &mut HashMap<u32, Old>) -> Result<()> {
        for l in slides.iter().flat_map(|s| &s.lines) {
            let Some(of) = l.picture.filter(|_| old.get(&l.id).is_none_or(|o| o.pic.is_none())) else { continue };
            for id in [l.id, of] {
                let found = match old.get(&id).and_then(|o| o.pic.clone()) {
                    Some(pic) => Some(pic),
                    None => self.picture_of(id)?,
                };
                if let Some(mut pic) = found {
                    self.deck.hold(&mut pic);
                    old.insert(l.id, Deck::fresh_line(pic));
                    break;
                }
            }
        }
        // Those that leave their slide take their bytes with them.
        for (id, o) in old.iter_mut() {
            let stays = slides.iter().any(|s| s.id == o.slide && s.lines.iter().any(|l| l.id == *id));
            if let Some(pic) = o.pic.as_mut().filter(|_| !stays && o.slide != 0) {
                self.deck.hold(pic);
                self.kept.insert(*id, pic.clone());
            }
        }
        Ok(())
    }

    fn spanish(&self) -> bool {
        self.lang.to_ascii_lowercase().starts_with("es")
    }

    /// Whether the script says what is in one of these shapes.
    fn says(&self, index: usize, keys: &[ShapeKey]) -> Result<bool> {
        Ok(self.scripted && self.deck.shapes(index)?.iter().any(|s| keys.contains(&s.key()) && (holds_script(s) || s.depth == 0 && s.kind == "pic")))
    }

    /// What takes a picture out of its place, or adds one, leaves the slide as the person arranged it.
    fn by_hand(&mut self, slide: u32, shapes: &[ShapeKey]) -> Result<()> {
        if self.says(self.index(slide)?, shapes)? {
            self.state.auto.remove(&slide);
        }
        self.read_again(slide);
        Ok(())
    }

    /// Pictures are lines of the script, so what adds, hides or sorts shapes may change which ones there are.
    fn read_again(&mut self, slide: u32) {
        if self.scripted {
            self.state.lines.remove(&slide);
        }
    }

    /// Texts that have to be measured again.
    fn touch(&mut self, slide: u32, keys: &[ShapeKey]) {
        self.state.unfit.insert(slide);
        let all = self.state.touched.entry(slide).or_default();
        for k in keys {
            if !all.contains(k) {
                all.push(*k);
            }
        }
    }

    /// How the texts of a slide look, with everything they inherit.
    pub fn styles(&self, slide: u32) -> Result<Styles> {
        self.deck.styles(self.index(slide)?, &self.part(slide)?, self.state.lines.get(&slide).map_or(&[], Vec::as_slice))
    }

    /// The texts of a slide with their places.
    pub fn texts(&self, slide: u32) -> Result<Vec<TextAt>> {
        if self.damaged.contains(&slide) {
            return Ok(Vec::new());
        }
        self.deck.texts(&self.part(slide)?, self.state.lines.get(&slide).map_or(&[], Vec::as_slice))
    }

    /// A slide of others as it is read, and how far that can be trusted.
    pub fn read(&self, slide: u32) -> Result<Read> {
        if self.damaged.contains(&slide) {
            return Ok(Read { verdict: Verdict::Poor, title: Vec::new(), lines: Vec::new(), things: Vec::new(), labels: 0 });
        }
        let script = self.deck.script(self.index(slide)?)?;
        let texts: HashMap<(ShapeKey, usize), String> =
            self.texts(slide)?.into_iter().filter(|t| t.id > 0).map(|t| ((ShapeKey { id: t.id, nth: t.nth }, t.para), t.text)).collect();
        // Letter by letter as it is on the slide, for who counts them.
        let line = |l: crate::Line| ReadLine {
            shape: l.from.map(|f| f.0),
            para: l.from.map_or(0, |f| f.1),
            level: l.level,
            text: l.from.and_then(|f| texts.get(&f).cloned()).unwrap_or(l.text),
        };
        Ok(Read {
            verdict: script.verdict,
            title: script.heading.into_iter().map(line).collect(),
            lines: script.lines.into_iter().map(line).collect(),
            things: script.things.into_iter().filter_map(|t| t.thing).collect(),
            labels: script.labels,
        })
    }

    /// The shapes of a slide, for the canvas.
    pub fn shapes(&self, slide: u32) -> Result<Vec<ShapeView>> {
        self.deck.shape_views(self.index(slide)?)
    }

    /// A slide as an edit would leave it, without making it.
    pub fn preview(&mut self, slide: u32, edit: Edit, base: &str) -> Result<String> {
        let old = self.snapshot();
        let drawn = self.run(edit).and_then(|()| self.render(slide, base));
        self.restore(old);
        self.made.clear();
        drawn
    }

    fn forget(&mut self, slide: u32) {
        self.state.touched.remove(&slide);
        self.state.lines.remove(&slide);
        self.state.auto.remove(&slide);
        self.state.unfit.remove(&slide);
    }

    fn compose(&mut self, slide: u32, composition: Option<Composition>) -> Result<()> {
        if !self.scripted {
            return Err(Error::Invalid("the deck has no script".into()));
        }
        let part = self.part(slide)?;
        let ids = self.state.lines.get(&slide).cloned().unwrap_or_default();
        let read = self.deck.reading(&part, &ids, &mut self.next_line)?;
        let first = self.index(slide)? == 0;
        let arrange = Arrange::As(composition.unwrap_or_else(|| guess(&read.title, &read.lines, first)));
        let mut old = HashMap::new();
        self.deck.old_lines(slide, &part, &ids, &mut old)?;
        self.deck.write_lines(slide, &part, &read.title, &read.lines, &old, arrange, &mut self.state.known, &self.lang)?;
        match composition {
            Some(_) => self.state.auto.remove(&slide),
            None => self.state.auto.insert(slide),
        };
        self.state.unfit.insert(slide);
        Ok(())
    }

    fn write(&mut self, order: Option<Vec<u32>>, slides: Vec<Written>) -> Result<()> {
        if !self.scripted {
            return Err(Error::Invalid("the deck has no script".into()));
        }
        let have = self.deck.slide_ids()?;
        let order = order.unwrap_or_else(|| have.iter().map(|s| s.0).collect());
        let unique: BTreeSet<u32> = order.iter().copied().collect();
        if order.is_empty() || unique.len() != order.len() {
            return Err(Error::Invalid("a script needs slides, each once".into()));
        }
        // Lines may come from slides that change or go in this same edit.
        let mut old: HashMap<u32, Old> = HashMap::new();
        let gone: Vec<u32> = have.iter().map(|s| s.0).filter(|id| !unique.contains(id)).collect();
        for (id, part) in &have {
            if gone.contains(id) || slides.iter().any(|s| s.id == *id) {
                self.deck.old_lines(*id, part, self.state.lines.get(id).map_or(&[], Vec::as_slice), &mut old)?;
            }
        }
        self.bring(&slides, &mut old)?;
        for (i, id) in order.iter().enumerate().filter(|(_, id)| !have.iter().any(|h| h.0 == **id)) {
            let layout = self.state.known.first().map(|k| k.2.clone()).or_else(|| self.deck.related(&have[0].1, "slideLayout"));
            self.deck.insert_slide(*id, &layout.ok_or_else(|| Error::Invalid("no layout".into()))?)?;
            self.state.auto.insert(*id);
            // It comes in as the one before it.
            if let Some(before) = i.checked_sub(1) {
                let like = self.deck.passing(&self.part(order[before])?);
                self.deck.set_transition(&self.part(*id)?, like)?;
            }
        }
        // One that begins without words is a cover until it has some, and then it brings what the others have at the bottom.
        let covers: Vec<u32> = slides.iter().map(|s| s.id).filter(|id| self.part(*id).is_ok_and(|p| self.deck.is_cover(&p))).collect();
        for s in &slides {
            let part = self.part(s.id)?;
            let first = order.first() == Some(&s.id);
            let arrange = if self.state.auto.contains(&s.id) { Arrange::Guess { first } } else { Arrange::Keep };
            self.deck.write_lines(s.id, &part, &s.title, &s.lines, &old, arrange, &mut self.state.known, &self.lang)?;
            self.deck.set_notes(&part, &s.notes)?;
            let there = |l: &&Line| match l.picture {
                Some(_) => old.get(&l.id).is_some_and(|o| o.pic.is_some()),
                None => l.runs.iter().any(|r| !r.text.is_empty()),
            };
            let ids = s.lines.iter().filter(there).map(|l| l.id).collect();
            self.next_line = self.next_line.max(s.lines.iter().map(|l| l.id).filter(|&i| i < 1 << 31).max().unwrap_or(0));
            self.state.lines.insert(s.id, ids);
            self.state.unfit.insert(s.id);
        }
        // When they have their composition, because a cover has none.
        for (i, id) in order.iter().enumerate().filter(|(_, id)| covers.contains(id) || !have.iter().any(|h| h.0 == **id)) {
            let part = self.part(*id)?;
            if self.deck.is_cover(&part) || self.deck.has_footers(&part) {
                continue;
            }
            self.deck.follow_footers(&part, i.checked_sub(1).map(|b| order[b]))?;
        }
        for id in gone {
            self.deck.delete_slide(self.index(id)?)?;
            self.forget(id);
        }
        self.sort(&order)
    }

    fn sort(&mut self, order: &[u32]) -> Result<()> {
        if self.deck.order()?.iter().map(|s| s.0).eq(order.iter().copied()) {
            return Ok(());
        }
        for (to, id) in order.iter().enumerate() {
            let from = self.place(*id)?;
            if from != to {
                self.deck.move_slide(from, to)?;
            }
        }
        Ok(())
    }
}
