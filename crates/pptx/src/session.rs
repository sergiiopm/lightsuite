//! An open deck: its edits, its history, and the only way out of it.
//!
//! The truth is the package. The script is read from it, and every change to
//! the script is written to it at once, so undo has one thing to go back to.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::arrange::{holds_script, End, Kind, ShapeView, Shift, Stack};
use crate::deck::Deck;
use crate::error::{Error, Result};
use crate::lines::{guess, Arrange, Compositions, Line, Old, Reading};
use crate::package::rels_path;
use crate::para::Run;
use crate::shapes::ShapeKey;
use crate::template::{self, Composition};

const HISTORY: usize = 500;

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
        #[serde(default)]
        grow: Option<[i64; 2]>,
    },
    Remove { slide: u32, shapes: Vec<ShapeKey> },
    Stack { slide: u32, shapes: Vec<ShapeKey>, to: Stack },
    Group { slide: u32, shapes: Vec<ShapeKey> },
    Ungroup { slide: u32, shapes: Vec<ShapeKey> },
    Copy { slide: u32, shapes: Vec<ShapeKey>, dx: i64, dy: i64 },
    /// Left, top, width and height, in EMU.
    Shape { slide: u32, kind: Kind, at: [i64; 4] },
    /// A new line, or the ends of one there is.
    Line {
        slide: u32,
        #[serde(default)]
        line: Option<ShapeKey>,
        #[serde(default)]
        arrow: bool,
        ends: [End; 2],
    },
    Notes { slide: u32, text: String },
    Order { order: Vec<u32> },
    Duplicate { slide: u32, copy: u32 },
    Delete { slide: u32 },
    /// Passed over when presenting, or not.
    Hide { slide: u32, on: bool },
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
}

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
    known: Compositions,
    lang: String,
    undo: Vec<Entry>,
    redo: Vec<Entry>,
    revs: HashMap<u32, u64>,
    counter: u64,
    next_line: u32,
    saved: u64,
    made: Vec<ShapeKey>,
}

impl Session {
    pub fn new(lang: &str) -> Result<Session> {
        let mut s = Session::open(template::new_deck(lang)?)?;
        s.lang = lang.to_string();
        let (id, part) = s.deck.slide_ids()?.into_iter().next().ok_or(Error::Invalid("no slide".into()))?;
        s.deck.write_lines(id, &part, &[], &[], &HashMap::new(), Arrange::Guess { first: true }, &s.known, lang)?;
        s.state.auto.insert(id);
        Ok(s)
    }

    pub fn open(bytes: Vec<u8>) -> Result<Session> {
        let deck = Deck::open(bytes)?;
        let scripted = deck.has_tag(template::TAG);
        let known = if scripted { deck.compositions() } else { Vec::new() };
        let lang = deck.language();
        let mut s = Session {
            deck,
            state: State::default(),
            scripted,
            known,
            lang,
            undo: Vec::new(),
            redo: Vec::new(),
            revs: HashMap::new(),
            counter: 0,
            next_line: 0,
            saved: 0,
            made: Vec::new(),
        };
        for (i, (id, part)) in s.deck.slide_ids()?.into_iter().enumerate() {
            let Ok(read) = s.deck.reading(&part, &[], &mut s.next_line) else { continue };
            s.state.lines.insert(id, read.lines.iter().map(|l| l.id).collect());
            // Not written anywhere: a slide arranged as its text asks goes on doing so.
            if s.scripted && !read.by_hand && read.composition == Some(guess(&read.lines, i == 0)) {
                s.state.auto.insert(id);
            }
        }
        Ok(s)
    }

    /// Whether the deck was written here, so it has a script.
    pub fn scripted(&self) -> bool {
        self.scripted
    }

    pub fn deck(&self) -> &Deck {
        &self.deck
    }

    pub fn revision(&self) -> u64 {
        self.state.revision
    }

    /// The only way out: the original package with the parts that changed.
    pub fn bytes(&self) -> Result<Vec<u8>> {
        self.deck.save()
    }

    pub fn unfit(&self) -> Vec<u32> {
        self.state.unfit.iter().copied().collect()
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
            let reading = self.deck.reading(&part, &ids, &mut self.next_line)?;
            self.state.lines.insert(id, reading.lines.iter().map(|l| l.id).collect());
            let touched = (!self.scripted).then(|| self.state.touched.get(&id).cloned().unwrap_or_default());
            slides.push(SlideView { id, rev: self.revs.get(&id).copied().unwrap_or(0), auto: self.state.auto.contains(&id), touched, reading });
        }
        Ok(Changed {
            order: self.deck.slide_ids()?.into_iter().map(|s| s.0).collect(),
            slides,
            unfit: self.unfit(),
            revision: self.state.revision,
            dirty: self.dirty(),
            undo: !self.undo.is_empty(),
            redo: !self.redo.is_empty(),
            caret,
            made: std::mem::take(&mut self.made),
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
        let mut out = Vec::new();
        for (id, part) in self.deck.slide_ids()? {
            let own = parts.contains(&part) || parts.contains(&rels_path(&part));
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
        let old = self.snapshot();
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
        match self.undo.last_mut().filter(|_| merge) {
            Some(last) => last.after = after,
            None => self.undo.push(Entry { state: old, before, after }),
        }
        if self.undo.len() > HISTORY {
            self.undo.remove(0);
        }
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

    fn index(&self, slide: u32) -> Result<usize> {
        self.deck.slide_ids()?.iter().position(|s| s.0 == slide).ok_or_else(|| Error::Invalid(format!("no slide {slide}")))
    }

    fn part(&self, slide: u32) -> Result<String> {
        let found = self.deck.slide_ids()?.into_iter().find(|s| s.0 == slide);
        found.map(|s| s.1).ok_or_else(|| Error::Invalid(format!("no slide {slide}")))
    }

    /// The slide drawn, to be styled with [`crate::STYLE`].
    pub fn render(&self, slide: u32, base: &str) -> Result<String> {
        self.deck.section(self.index(slide)?, base)
    }

    /// The slide drawn with each composition, without changing it.
    pub fn previews(&mut self, slide: u32, base: &str) -> Result<Vec<(Composition, String)>> {
        let old = self.snapshot();
        let mut out = Vec::new();
        for c in Composition::ALL {
            if !self.known.iter().any(|k| k.0 == c) {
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
            Edit::Text { slide, id, nth, text, grow } => {
                let (index, key) = (self.index(slide)?, ShapeKey { id, nth });
                self.touch(slide, &[key]);
                self.state.lines.remove(&slide);
                let text: String = text.chars().filter(|&c| c >= ' ' || matches!(c, '\n' | '\u{b}' | '\t')).collect();
                self.deck.ensure_text(index, key)?;
                self.deck.set_text(index, key, &text)?;
                match grow {
                    Some([dy, dh]) => self.deck.arrange(index, &[Shift { id, nth, dy, dh, ..Shift::default() }]),
                    None => Ok(()),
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
            Edit::Stack { slide, shapes, to } => self.deck.stack(self.index(slide)?, &shapes, to),
            Edit::Group { slide, shapes } => {
                self.made = vec![self.deck.group(self.index(slide)?, &shapes, self.spanish())?];
                Ok(())
            }
            Edit::Ungroup { slide, shapes } => {
                self.made = self.deck.ungroup(self.index(slide)?, &shapes)?;
                Ok(())
            }
            Edit::Copy { slide, shapes, dx, dy } => {
                self.made = self.deck.duplicate_shapes(self.index(slide)?, &shapes, dx, dy)?;
                Ok(())
            }
            Edit::Shape { slide, kind, at } => {
                self.made = vec![self.deck.add_shape(self.index(slide)?, kind, at, &self.lang)?];
                Ok(())
            }
            Edit::Line { slide, line, arrow, ends } => {
                let index = self.index(slide)?;
                match line {
                    Some(line) => self.deck.set_ends(index, line, ends),
                    None => {
                        self.made = vec![self.deck.insert_line(index, arrow, ends, self.spanish())?];
                        Ok(())
                    }
                }
            }
            Edit::Notes { slide, text } => self.deck.set_notes(&self.part(slide)?, &text),
            Edit::Order { order } => self.sort(&order),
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
            Edit::Hide { slide, on } => self.deck.set_hidden(&self.part(slide)?, on),
            Edit::Delete { slide } => {
                self.deck.delete_slide(self.index(slide)?)?;
                self.forget(slide);
                Ok(())
            }
        }
    }

    fn spanish(&self) -> bool {
        self.lang.to_ascii_lowercase().starts_with("es")
    }

    /// Whether the script says what is in one of these shapes.
    fn says(&self, index: usize, keys: &[ShapeKey]) -> Result<bool> {
        Ok(self.scripted && self.deck.shapes(index)?.iter().any(|s| keys.contains(&s.key()) && holds_script(s)))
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
        let part = self.part(slide)?;
        let ids = self.state.lines.get(&slide).cloned().unwrap_or_default();
        let read = self.deck.reading(&part, &ids, &mut self.next_line)?;
        let first = self.index(slide)? == 0;
        let arrange = Arrange::As(composition.unwrap_or_else(|| guess(&read.lines, first)));
        let mut old = HashMap::new();
        self.deck.old_lines(slide, &part, &ids, &mut old)?;
        self.deck.write_lines(slide, &part, &read.title, &read.lines, &old, arrange, &self.known, &self.lang)?;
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
        for id in order.iter().filter(|id| !have.iter().any(|h| h.0 == **id)) {
            let layout = self.known.first().map(|k| k.2.clone()).or_else(|| self.deck.related(&have[0].1, "slideLayout"));
            self.deck.insert_slide(*id, &layout.ok_or_else(|| Error::Invalid("no layout".into()))?)?;
            self.state.auto.insert(*id);
        }
        for s in &slides {
            let part = self.part(s.id)?;
            let first = order.first() == Some(&s.id);
            let arrange = if self.state.auto.contains(&s.id) { Arrange::Guess { first } } else { Arrange::Keep };
            self.deck.write_lines(s.id, &part, &s.title, &s.lines, &old, arrange, &self.known, &self.lang)?;
            self.deck.set_notes(&part, &s.notes)?;
            let ids = s.lines.iter().filter(|l| l.runs.iter().any(|r| !r.text.is_empty())).map(|l| l.id).collect();
            self.next_line = self.next_line.max(s.lines.iter().map(|l| l.id).filter(|&i| i < 1 << 31).max().unwrap_or(0));
            self.state.lines.insert(s.id, ids);
            self.state.unfit.insert(s.id);
        }
        for id in gone {
            self.deck.delete_slide(self.index(id)?)?;
            self.forget(id);
        }
        self.sort(&order)
    }

    fn sort(&mut self, order: &[u32]) -> Result<()> {
        for (to, id) in order.iter().enumerate() {
            let from = self.index(*id)?;
            if from != to {
                self.deck.move_slide(from, to)?;
            }
        }
        Ok(())
    }
}
