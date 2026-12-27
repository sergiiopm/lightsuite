//! An open document: files that never change and a plan of what they have to become. Undoing is an earlier plan. The only
//! way to a file is [`Job::run`]. See `docs/pdf/ARCHITECTURE.md`.

use crate::child::{self, Child};
use crate::compose::Pick;
use crate::facts::{Bookmark, Facts, Finding, Info, Shot};
use crate::order::{Gone, Lock, Note, Order, Size};
use crate::pdfium::Bitmap;
use crate::scan::Paper;
use crate::work::Work;
use crate::{Error, Outcome, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

/// Steps that can be undone. A plan is small, because what does not change is shared.
const STEPS: usize = 500;

/// How to start the processes that read and write.
#[derive(Clone, Debug)]
pub struct Desk {
    /// The one that calls [`child::serve`] when its first argument is `child`.
    pub program: PathBuf,
    pub pdfium: PathBuf,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A file as it was opened, with the processes that read it.
pub struct Source {
    pub name: String,
    pub bytes: Vec<u8>,
    pub password: Option<String>,
    pub info: Info,
    desk: Desk,
    /// The second one starts when the first is busy, so that a search does not stop the drawing.
    readers: [Mutex<Option<Child>>; 2],
    outline: OnceLock<Vec<Bookmark>>,
    /// What it no longer has of the file that it stands for, when it is one with recognised text.
    lost: Vec<String>,
}

impl Source {
    pub fn open(desk: &Desk, name: &str, bytes: Vec<u8>, password: Option<String>) -> Result<Source> {
        let mut reader = Child::viewer(&desk.program, &desk.pdfium, &bytes, password.as_deref())?;
        let info = reader.info()?;
        if info.sizes.is_empty() {
            return Err(Error::Damaged("it has no pages".into()));
        }
        let readers = [Mutex::new(Some(reader)), Mutex::new(None)];
        Ok(Source { name: name.into(), bytes, password, info, desk: desk.clone(), readers, outline: OnceLock::new(), lost: Vec::new() })
    }

    /// A file that we made of another one, with what was lost on the way, to say it when it is saved.
    pub fn made(mut self, lost: Vec<String>) -> Source {
        self.lost = lost;
        self
    }

    pub fn lost(&self) -> &[String] {
        &self.lost
    }

    pub fn paper(&self, page: usize) -> Result<Paper> {
        self.ask(|r| r.paper(page))
    }

    pub fn pages(&self) -> usize {
        self.info.sizes.len()
    }

    /// Asks a reader that is free. One that fell starts again with the next question, so a bad page only loses itself.
    fn ask<T>(&self, question: impl FnOnce(&mut Child) -> Result<T>) -> Result<T> {
        let mut slot = match self.readers.iter().find_map(|r| r.try_lock().ok()) {
            Some(free) => free,
            None => lock(&self.readers[0]),
        };
        if slot.is_none() {
            *slot = Some(Child::viewer(&self.desk.program, &self.desk.pdfium, &self.bytes, self.password.as_deref())?);
        }
        let answer = question(slot.as_mut().expect("just started"));
        if matches!(answer, Err(Error::Engine(_))) {
            *slot = None;
        }
        answer
    }

    pub fn shoot(&self, shot: &Shot) -> Result<Bitmap> {
        self.ask(|r| r.shoot(shot))
    }

    pub fn facts(&self, page: usize) -> Result<Facts> {
        self.ask(|r| r.facts(page))
    }

    pub fn search(&self, words: &str, from: usize) -> Result<Finding> {
        self.ask(|r| r.search(words, from))
    }

    pub fn outline(&self) -> Result<&[Bookmark]> {
        if self.outline.get().is_none() {
            let read = self.ask(Child::outline)?;
            let _ = self.outline.set(read);
        }
        Ok(self.outline.get().map_or(&[], Vec::as_slice))
    }

    /// Ends the processes. The next question starts one again.
    pub fn rest(&self) {
        self.readers.iter().for_each(|r| drop(lock(r).take()));
    }
}

/// A page of the plan. Its id stays the same wherever it goes.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sheet {
    pub id: u32,
    pub source: usize,
    pub page: usize,
    /// Degrees over its own turn.
    pub turn: i64,
    /// Which copy of the page it is, 0 for the one that came in the file. What is written in a copy is only of that copy.
    #[serde(default)]
    pub copy: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Placed {
    #[serde(default)]
    pub id: u32,
    pub sheet: u32,
    #[serde(flatten)]
    pub note: Note,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Value {
    pub source: usize,
    #[serde(default)]
    pub copy: u32,
    pub name: String,
    pub value: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Plan {
    sheets: Arc<Vec<Sheet>>,
    values: Arc<BTreeMap<(usize, u32, String), String>>,
    notes: Arc<Vec<Placed>>,
    gone: Arc<Vec<Gone>>,
    size: Option<Size>,
    lock: Lock,
    /// The source that is the file that was opened. It is another one once its text is recognised.
    base: usize,
}

/// The same as text, with keys that JSON takes and without the new password.
#[derive(Serialize, Deserialize)]
struct Kept {
    sheets: Vec<Sheet>,
    values: Vec<Value>,
    notes: Vec<Placed>,
    gone: Vec<Gone>,
    size: Option<Size>,
    /// There was a new password, which has to be given again.
    locked: bool,
    unlocked: bool,
    next: u32,
    #[serde(default)]
    base: usize,
    /// What each source lost, see [`Source::made`].
    #[serde(default)]
    lost: Vec<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
pub enum Edit {
    /// `to`: the gap where they go, from 0 to the number of pages, counted before moving.
    Move { sheets: Vec<u32>, to: usize },
    Copy { sheets: Vec<u32>, to: usize },
    Turn { sheets: Vec<u32>, by: i64 },
    Remove { sheets: Vec<u32> },
    /// Pages of a file that was added, all of them if none is said.
    Insert { source: usize, pages: Option<Vec<usize>>, to: usize },
    Fill {
        source: usize,
        /// The one of the page where it is written.
        #[serde(default)]
        copy: u32,
        name: String,
        value: String,
    },
    /// Without an id it is a new one. With it, it takes the place of the one that had it.
    Note { note: Placed },
    Unnote { id: u32 },
    /// Takes away a note that came with the file.
    Drop { gone: Gone },
    Size { size: Option<Size> },
    Lock { lock: Lock },
}

impl Edit {
    fn name(&self) -> &'static str {
        match self {
            Edit::Move { .. } => "move",
            Edit::Copy { .. } => "copy",
            Edit::Turn { .. } => "turn",
            Edit::Remove { .. } => "remove",
            Edit::Insert { .. } => "insert",
            Edit::Fill { .. } => "fill",
            Edit::Note { .. } => "note",
            Edit::Unnote { .. } | Edit::Drop { .. } => "unnote",
            Edit::Size { .. } => "size",
            Edit::Lock { .. } => "lock",
        }
    }
}

struct Step {
    plan: Plan,
    /// What made it, for the words of undo.
    name: &'static str,
    /// No two states have the same number, so going back to the saved one is seen.
    number: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct SourceView {
    pub name: String,
    pub pages: usize,
    pub bytes: usize,
    pub signatures: usize,
    pub locked: bool,
    pub form: bool,
    pub xfa: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct SheetView {
    pub id: u32,
    pub source: usize,
    pub page: usize,
    pub copy: u32,
    pub turn: i64,
    /// In points, once turned.
    pub w: f32,
    pub h: f32,
    #[serde(skip_serializing_if = "str::is_empty")]
    pub label: String,
}

/// All that the window shows, after every change.
#[derive(Clone, Debug, Serialize)]
pub struct View {
    pub revision: u64,
    pub dirty: bool,
    pub undo: Option<&'static str>,
    pub redo: Option<&'static str>,
    pub sources: Vec<SourceView>,
    /// None when they are the same as in the last view that was given.
    pub sheets: Option<Vec<SheetView>>,
    pub values: Vec<Value>,
    pub notes: Vec<Placed>,
    pub gone: Vec<Gone>,
    pub size: Option<Size>,
    /// `keep`, `put` or `off`. The password itself never goes to the window.
    pub lock: &'static str,
    /// Whether it opens with a password as it is planned.
    pub locked: bool,
    /// The pages are not those of the file, in its order.
    pub moved: bool,
    /// The source that is the file that was opened.
    pub base: usize,
}

pub struct Session {
    desk: Desk,
    sources: Vec<Arc<Source>>,
    now: Step,
    past: Vec<Step>,
    next: Vec<Step>,
    saved: Option<u64>,
    numbers: u64,
    ids: u32,
    /// The pages of the last view.
    given: Option<Arc<Vec<Sheet>>>,
}

impl Session {
    pub fn open(desk: &Desk, name: &str, bytes: Vec<u8>, password: Option<String>) -> Result<Session> {
        Ok(Session::of(desk, vec![Arc::new(Source::open(desk, name, bytes, password)?)]))
    }

    /// The same with a file that is already open.
    pub fn with(desk: &Desk, source: Source) -> Session {
        Session::of(desk, vec![Arc::new(source)])
    }

    fn of(desk: &Desk, sources: Vec<Arc<Source>>) -> Session {
        let pages = sources[0].pages();
        let sheets = (0..pages).map(|page| Sheet { id: page as u32 + 1, source: 0, page, turn: 0, copy: 0 }).collect();
        let plan = Plan { sheets: Arc::new(sheets), ..Plan::default() };
        let now = Step { plan, name: "", number: 0 };
        Session {
            desk: desk.clone(),
            sources,
            now,
            past: Vec::new(),
            next: Vec::new(),
            saved: Some(0),
            numbers: 0,
            ids: pages as u32,
            given: None,
        }
    }

    pub fn sources(&self) -> &[Arc<Source>] {
        &self.sources
    }

    pub fn revision(&self) -> u64 {
        self.now.number
    }

    pub fn dirty(&self) -> bool {
        self.saved != Some(self.now.number)
    }

    pub fn mark_saved(&mut self, revision: u64) {
        self.saved = Some(revision);
    }

    pub fn mark_unsaved(&mut self) {
        self.saved = None;
    }

    fn untouched(plan: &Plan, sources: &[Arc<Source>]) -> bool {
        plan.sheets.len() == sources[plan.base].pages() && plan.sheets.iter().enumerate().all(|(n, s)| s.source == plan.base && s.copy == 0 && s.page == n && s.turn % 360 == 0)
    }

    pub fn sheets(&self) -> &[Sheet] {
        &self.now.plan.sheets
    }

    /// The file that was opened, with its recognised text if it has any.
    pub fn base(&self) -> &Arc<Source> {
        &self.sources[self.now.plan.base]
    }

    /// Files with their text recognised take the place of the same ones without it, in one step. Pages, values and notes
    /// that go stay as they are. False if none of them is used.
    pub fn stand(&mut self, instead: Vec<(usize, Arc<Source>)>) -> Result<bool> {
        let mut plan = self.now.plan.clone();
        for (old, new) in instead {
            if self.sources.get(old).is_none_or(|o| o.pages() != new.pages()) {
                return Err(Error::Engine("a file that is not the same one".into()));
            }
            if plan.base != old && !plan.sheets.iter().any(|s| s.source == old) {
                continue;
            }
            // Nobody reads the old one until this is undone.
            self.sources[old].rest();
            let at = self.add(new);
            if plan.base == old {
                plan.base = at;
            }
            Arc::make_mut(&mut plan.sheets).iter_mut().filter(|s| s.source == old).for_each(|s| s.source = at);
            Arc::make_mut(&mut plan.gone).iter_mut().filter(|g| g.source == old).for_each(|g| g.source = at);
            let values = std::mem::take(Arc::make_mut(&mut plan.values));
            plan.values = Arc::new(values.into_iter().map(|((s, copy, name), v)| ((if s == old { at } else { s }, copy, name), v)).collect());
        }
        Ok(self.put(plan, "recognise", false))
    }

    /// The pages as they go now.
    pub fn order(&self) -> Vec<u32> {
        self.now.plan.sheets.iter().map(|s| s.id).collect()
    }

    /// Everything again, for a window that has nothing yet.
    pub fn everything(&mut self) -> View {
        self.given = None;
        self.view()
    }

    pub fn view(&mut self) -> View {
        let plan = &self.now.plan;
        let same = self.given.as_ref().is_some_and(|g| Arc::ptr_eq(g, &plan.sheets));
        let sheets = (!same).then(|| {
            let one = |s: &Sheet| {
                let info = &self.sources[s.source].info;
                let [mut w, mut h] = info.sizes[s.page];
                if s.turn.rem_euclid(180) != 0 {
                    std::mem::swap(&mut w, &mut h);
                }
                let label = info.labels.get(s.page).cloned().unwrap_or_default();
                SheetView { id: s.id, source: s.source, page: s.page, copy: s.copy, turn: s.turn.rem_euclid(360), w, h, label }
            };
            plan.sheets.iter().map(one).collect()
        });
        let was = self.sources[0].password.is_some();
        let view = View {
            revision: self.now.number,
            dirty: self.dirty(),
            undo: (!self.past.is_empty()).then_some(self.now.name),
            redo: self.next.last().map(|s| s.name),
            sources: self
                .sources
                .iter()
                .map(|s| SourceView {
                    name: s.name.clone(),
                    pages: s.pages(),
                    bytes: s.bytes.len(),
                    signatures: s.info.signatures,
                    locked: s.password.is_some(),
                    form: s.info.form,
                    xfa: s.info.xfa,
                })
                .collect(),
            sheets,
            values: values(plan),
            notes: plan.notes.to_vec(),
            gone: plan.gone.to_vec(),
            size: plan.size,
            lock: match plan.lock {
                Lock::Keep => "keep",
                Lock::Put(_) => "put",
                Lock::Off => "off",
            },
            locked: match plan.lock {
                Lock::Keep => was,
                Lock::Put(_) => true,
                Lock::Off => false,
            },
            moved: !Session::untouched(plan, &self.sources),
            base: plan.base,
        };
        self.given = Some(plan.sheets.clone());
        view
    }

    /// A file to join. Its pages are nowhere until an [`Edit::Insert`] puts them.
    pub fn add(&mut self, source: Arc<Source>) -> usize {
        self.sources.push(source);
        self.sources.len() - 1
    }

    /// Where a page of the plan comes from, to draw or read it with the session free.
    pub fn sheet(&self, id: u32) -> Option<(Arc<Source>, Sheet)> {
        let sheet = self.now.plan.sheets.iter().find(|s| s.id == id)?;
        Some((self.sources[sheet.source].clone(), *sheet))
    }

    /// Notes of a page of a source that are not there any more.
    pub fn hidden(&self, source: usize, page: usize) -> Vec<usize> {
        self.now.plan.gone.iter().filter(|g| g.source == source && g.page == page).map(|g| g.index).collect()
    }

    pub fn edit(&mut self, edit: Edit, merge: bool) -> Result<()> {
        let mut plan = self.now.plan.clone();
        let name = edit.name();
        let ids = self.ids;
        match edit {
            Edit::Move { sheets, to } => {
                let chosen: HashSet<u32> = sheets.into_iter().collect();
                let all = &plan.sheets;
                let to = to.min(all.len());
                let kept = |range: &[Sheet]| range.iter().filter(|s| !chosen.contains(&s.id)).copied().collect::<Vec<_>>();
                let moved = all.iter().filter(|s| chosen.contains(&s.id)).copied();
                let next: Vec<Sheet> = kept(&all[..to]).into_iter().chain(moved).chain(kept(&all[to..])).collect();
                if next == **all {
                    return Ok(());
                }
                plan.sheets = Arc::new(next);
            }
            Edit::Copy { sheets, to } => {
                let chosen: HashSet<u32> = sheets.into_iter().collect();
                let mut all = plan.sheets.to_vec();
                let mut notes = plan.notes.to_vec();
                let mut copies = Vec::new();
                for sheet in all.iter().filter(|s| chosen.contains(&s.id)) {
                    self.ids += 1;
                    let copy = Sheet { id: self.ids, copy: self.ids, ..*sheet };
                    // It starts with what its page has now, and from there each one goes its way.
                    let values: Vec<_> = plan.values.range((sheet.source, sheet.copy, String::new())..).take_while(|(k, _)| (k.0, k.1) == (sheet.source, sheet.copy)).map(|(k, v)| ((k.0, copy.copy, k.2.clone()), v.clone())).collect();
                    if !values.is_empty() {
                        Arc::make_mut(&mut plan.values).extend(values);
                    }
                    for note in plan.notes.iter().filter(|n| n.sheet == sheet.id) {
                        self.ids += 1;
                        notes.push(Placed { id: self.ids, sheet: copy.id, note: note.note.clone() });
                    }
                    copies.push(copy);
                }
                let to = to.min(all.len());
                all.splice(to..to, copies);
                plan.sheets = Arc::new(all);
                plan.notes = Arc::new(notes);
            }
            Edit::Turn { sheets, by } => {
                if by % 90 != 0 {
                    return Err(Error::Refused("a page turns by 90 degrees at a time".into()));
                }
                let chosen: HashSet<u32> = sheets.into_iter().collect();
                for sheet in Arc::make_mut(&mut plan.sheets).iter_mut().filter(|s| chosen.contains(&s.id)) {
                    sheet.turn = (sheet.turn + by).rem_euclid(360);
                }
            }
            Edit::Remove { sheets } => {
                let chosen: HashSet<u32> = sheets.into_iter().collect();
                Arc::make_mut(&mut plan.sheets).retain(|s| !chosen.contains(&s.id));
                if plan.sheets.is_empty() {
                    return Err(Error::Refused("a file needs at least one page".into()));
                }
                Arc::make_mut(&mut plan.notes).retain(|n| !chosen.contains(&n.sheet));
            }
            Edit::Insert { source, pages, to } => {
                let count = self.sources.get(source).ok_or_else(|| Error::Refused("that file is not here".into()))?.pages();
                let pages = pages.unwrap_or_else(|| (0..count).collect());
                if pages.is_empty() || pages.iter().any(|p| *p >= count) {
                    return Err(Error::Refused("pages that the file does not have".into()));
                }
                let first = self.ids + 1;
                self.ids += pages.len() as u32;
                let mut there: HashSet<usize> = plan.sheets.iter().filter(|s| s.source == source).map(|s| s.page).collect();
                let new: Vec<Sheet> = pages
                    .into_iter()
                    .enumerate()
                    .map(|(n, page)| {
                        let id = first + n as u32;
                        Sheet { id, source, page, turn: 0, copy: if there.insert(page) { 0 } else { id } }
                    })
                    .collect();
                let all = Arc::make_mut(&mut plan.sheets);
                let to = to.min(all.len());
                all.splice(to..to, new);
            }
            Edit::Fill { source, copy, name, value } => {
                // A copy is known by its page. Written in one that is not here, it would be lost without a word.
                if copy != 0 && !plan.sheets.iter().any(|s| s.source == source && s.copy == copy) {
                    return Err(Error::Refused("that page is not here".into()));
                }
                Arc::make_mut(&mut plan.values).insert((source, copy, name), value);
            }
            Edit::Note { mut note } => {
                let notes = Arc::make_mut(&mut plan.notes);
                if note.id == 0 {
                    if !plan.sheets.iter().any(|s| s.id == note.sheet) {
                        return Err(Error::Refused("that page is not here".into()));
                    }
                    self.ids += 1;
                    note.id = self.ids;
                    notes.push(note);
                } else {
                    let old = notes.iter_mut().find(|n| n.id == note.id).ok_or_else(|| Error::Refused("that note is not here".into()))?;
                    *old = note;
                }
            }
            Edit::Unnote { id } => Arc::make_mut(&mut plan.notes).retain(|n| n.id != id),
            Edit::Drop { gone } => {
                if !plan.gone.contains(&gone) {
                    Arc::make_mut(&mut plan.gone).push(gone);
                }
            }
            Edit::Size { size } => plan.size = size,
            Edit::Lock { lock } => plan.lock = lock,
        }
        if !self.put(plan, name, merge) {
            self.ids = ids;
        }
        Ok(())
    }

    /// The next step, if it changes anything.
    fn put(&mut self, plan: Plan, name: &'static str, merge: bool) -> bool {
        if plan == self.now.plan {
            return false;
        }
        self.numbers += 1;
        let step = Step { plan, name, number: self.numbers };
        let before = std::mem::replace(&mut self.now, step);
        self.next.clear();
        if !(merge && before.name == name && !self.past.is_empty() && self.saved != Some(before.number)) {
            self.past.push(before);
            if self.past.len() > STEPS {
                self.past.remove(0);
            }
        }
        true
    }

    pub fn undo(&mut self) -> bool {
        let Some(before) = self.past.pop() else { return false };
        self.next.push(std::mem::replace(&mut self.now, before));
        true
    }

    pub fn redo(&mut self) -> bool {
        let Some(after) = self.next.pop() else { return false };
        self.past.push(std::mem::replace(&mut self.now, after));
        true
    }

    /// Some pages as a document of their own, with their notes and values. This one stays as it is.
    pub fn take(&self, sheets: &[u32]) -> Result<Session> {
        let chosen: HashSet<u32> = sheets.iter().copied().collect();
        let mut plan = self.now.plan.clone();
        Arc::make_mut(&mut plan.sheets).retain(|s| chosen.contains(&s.id));
        Arc::make_mut(&mut plan.notes).retain(|n| chosen.contains(&n.sheet));
        plan.size = None;
        if plan.sheets.is_empty() {
            return Err(Error::Refused("a file needs at least one page".into()));
        }
        let mut new = Session::of(&self.desk, self.sources.clone());
        new.ids = self.ids;
        new.now.plan = plan;
        new.saved = None;
        Ok(new)
    }

    /// What has to be done to have the file, on a copy, so that the session is free meanwhile.
    pub fn job(&self) -> Job {
        Job { desk: self.desk.clone(), sources: self.sources.clone(), plan: self.now.plan.clone(), revision: self.now.number }
    }

    /// The plan as text, for the recovery copy. The new password is not in it.
    pub fn kept(&self) -> String {
        let plan = &self.now.plan;
        let kept = Kept {
            sheets: plan.sheets.to_vec(),
            values: values(plan),
            notes: plan.notes.to_vec(),
            gone: plan.gone.to_vec(),
            size: plan.size,
            locked: matches!(plan.lock, Lock::Put(_)),
            unlocked: plan.lock == Lock::Off,
            next: self.ids,
            base: plan.base,
            lost: self.sources.iter().map(|s| s.lost.clone()).collect(),
        };
        serde_json::to_string(&kept).unwrap_or_default()
    }

    /// A document as [`Session::kept`] left it, and whether it had a new password, which has to be given again.
    pub fn restore(desk: &Desk, mut sources: Vec<Arc<Source>>, kept: &str) -> Result<(Session, bool)> {
        let bad = |why: &str| Error::Damaged(format!("the recovery copy: {why}"));
        let kept: Kept = serde_json::from_str(kept).map_err(|e| bad(&e.to_string()))?;
        if sources.is_empty() || kept.sheets.is_empty() {
            return Err(bad("nothing in it"));
        }
        for (source, lost) in sources.iter_mut().zip(kept.lost).filter(|(_, lost)| !lost.is_empty()) {
            Arc::get_mut(source).ok_or_else(|| bad("a file that is in use"))?.lost = lost;
        }
        if sources.len() <= kept.base || kept.sheets.iter().any(|s| sources.get(s.source).is_none_or(|f| s.page >= f.pages())) {
            return Err(bad("pages that its files do not have"));
        }
        let mut session = Session::of(desk, sources);
        session.ids = kept.next;
        session.now.plan = Plan {
            sheets: Arc::new(kept.sheets),
            values: Arc::new(kept.values.into_iter().map(|v| ((v.source, v.copy, v.name), v.value)).collect()),
            notes: Arc::new(kept.notes),
            gone: Arc::new(kept.gone),
            size: kept.size,
            lock: if kept.unlocked { Lock::Off } else { Lock::Keep },
            base: kept.base,
        };
        session.saved = None;
        Ok((session, kept.locked))
    }
}

fn values(plan: &Plan) -> Vec<Value> {
    plan.values.iter().map(|((source, copy, name), value)| Value { source: *source, copy: *copy, name: name.clone(), value: value.clone() }).collect()
}

/// A plan and its files, to make the result.
#[derive(Clone)]
pub struct Job {
    desk: Desk,
    sources: Vec<Arc<Source>>,
    plan: Plan,
    pub revision: u64,
}

impl Job {
    /// The same with another size, to see it before choosing.
    pub fn sized(mut self, size: Option<Size>) -> Job {
        self.plan.size = size;
        self
    }

    pub fn size(&self) -> Option<Size> {
        self.plan.size
    }

    /// The password that opens the result.
    pub fn password(&self) -> Option<String> {
        self.order().1.result_password().map(str::to_owned)
    }

    /// Nothing to do: the result is the file as it was opened.
    pub fn untouched(&self) -> bool {
        let p = &self.plan;
        p.values.is_empty() && p.notes.is_empty() && p.gone.is_empty() && p.size.is_none() && p.lock == Lock::Keep && Session::untouched(p, &self.sources)
    }

    /// Only the files that are used, the first one first if it is, because the result is that one with changes.
    fn order(&self) -> (Vec<&Arc<Source>>, Order) {
        let mut used: Vec<usize> = Vec::new();
        for sheet in self.plan.sheets.iter() {
            if !used.contains(&sheet.source) {
                used.push(sheet.source);
            }
        }
        let base = self.plan.base;
        if let Some(at) = used.iter().position(|s| *s == base) {
            used.remove(at);
            used.insert(0, base);
        }
        let place = |source: usize| used.iter().position(|s| *s == source);
        let plan = &self.plan;
        let pages: HashSet<(usize, usize)> = plan.sheets.iter().map(|s| (s.source, s.page)).collect();
        // The file that was opened gives the password, also when none of its pages is left.
        let joined = used.first().is_some_and(|s| *s != base);
        let lock = match (&plan.lock, &self.sources[0].password) {
            (Lock::Keep, Some(own)) if joined => Lock::Put(own.clone()),
            (lock, _) => lock.clone(),
        };
        let order = Order {
            joined,
            passwords: used.iter().map(|s| self.sources[*s].password.clone()).collect(),
            picks: plan.sheets.iter().filter_map(|s| Some(Pick { source: place(s.source)?, page: s.page, turn: s.turn })).collect(),
            values: plan.values.iter().filter(|(k, _)| k.1 == 0).filter_map(|((source, _, name), v)| Some((place(*source)?, name.clone(), v.clone()))).collect(),
            copies: plan.sheets.iter().filter(|s| place(s.source).is_some()).map(|s| s.copy).collect(),
            apart: plan
                .values
                .iter()
                .filter(|(k, _)| k.1 != 0)
                .filter_map(|((source, copy, name), v)| Some((place(*source)?, *copy, name.clone(), v.clone())))
                .collect(),
            gone: plan
                .gone
                .iter()
                .filter(|g| pages.contains(&(g.source, g.page)))
                .filter_map(|g| Some(Gone { source: place(g.source)?, ..*g }))
                .collect(),
            notes: plan
                .notes
                .iter()
                .filter_map(|n| Some(Note { page: plan.sheets.iter().position(|s| s.id == n.sheet)?, ..n.note.clone() }))
                .collect(),
            size: plan.size,
            lock,
        };
        (used.iter().map(|s| &self.sources[*s]).collect(), order)
    }

    /// Makes the file. The only way out of the app: saving, printing, pictures and previews come here.
    pub fn run(&self) -> Result<Outcome> {
        if self.untouched() {
            let base = &self.sources[self.plan.base];
            return Ok(Outcome { bytes: base.bytes.clone(), lost: base.lost.clone() });
        }
        let (sources, order) = self.order();
        let text = serde_json::to_string(&order).map_err(|e| Error::Engine(e.to_string()))?;
        let work = Work {
            words: vec!["plan".into(), text],
            files: sources.iter().map(|s| s.bytes.clone()).collect(),
            password: None,
            pdfium: &self.desk.pdfium,
        };
        let mut done = None;
        child::write(&self.desk.program, work, |outcome| {
            done = Some(outcome);
            Ok(())
        })?;
        let mut done = done.ok_or_else(|| Error::Engine("there is no result".into()))?;
        // The files with recognised text come with what they had already lost.
        for line in sources.iter().flat_map(|s| &s.lost) {
            if !done.lost.contains(line) {
                done.lost.push(line.clone());
            }
        }
        Ok(done)
    }
}
