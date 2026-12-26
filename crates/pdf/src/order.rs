//! What a file has to become, said once for the window and for whoever checks the result. [`Order::run`] is the only place
//! where the operations are put together.

use crate::compose::{compose, Pick};
use crate::object::{array, dict, dict_mut, is_name, key, said, sub, Right};
use crate::pdfium::Rect;
use crate::{edit, notes, protect, reduce, work, Error, Outcome, Result};
use serde::{Deserialize, Serialize};
use lopdf::{Dictionary, Document, ObjectId};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Order {
    /// The first source was joined, not opened: the file that was opened has no pages left. Its password does not come.
    pub joined: bool,
    /// The password of each source.
    pub passwords: Vec<Option<String>>,
    /// The pages of the result.
    pub picks: Vec<Pick>,
    /// Source, name of the field and value.
    pub values: Vec<(usize, String, String)>,
    /// Which copy of its page each pick is, and 0 for the page that came in the file. A copy fills in apart.
    pub copies: Vec<u32>,
    /// Source, copy, name of the field in the page that came, and value.
    pub apart: Vec<(usize, u32, String, String)>,
    /// Notes of the sources that go.
    pub gone: Vec<Gone>,
    /// Notes that come, by the pages of the result.
    pub notes: Vec<Note>,
    pub size: Option<Size>,
    pub lock: Lock,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Gone {
    pub source: usize,
    pub page: usize,
    /// Its place in the list of the page.
    pub index: usize,
    /// The number of its kind for PDFium.
    pub kind: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Highlight,
    Underline,
    Strike,
    /// Text at a point of the page.
    Comment,
    Ink,
}

impl Kind {
    /// Its number for PDFium.
    pub fn number(self) -> i64 {
        match self {
            Kind::Comment => 1,
            Kind::Highlight => 9,
            Kind::Underline => 10,
            Kind::Strike => 12,
            Kind::Ink => 15,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Note {
    /// Page of the result, from zero.
    #[serde(default)]
    pub page: usize,
    pub kind: Kind,
    /// Of a mark, one for each line. Of a comment, where its sign goes.
    #[serde(default)]
    pub rects: Vec<Rect>,
    #[serde(default)]
    pub color: [f32; 3],
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub author: String,
    /// When, as `D:20261226120000`.
    #[serde(default)]
    pub at: String,
    /// The points of each stroke, with how thick it is there.
    #[serde(default)]
    pub ink: Vec<Vec<[f64; 3]>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Size {
    Light,
    Medium,
    Strong,
    /// Under so many bytes.
    Under(usize),
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lock {
    /// The one of the file that was opened, if it has any.
    #[default]
    Keep,
    Put(String),
    Off,
}

/// The whole names of the fields of a page, one for each box, in the order of the page.
fn boxes(doc: &Document, page: usize) -> Vec<String> {
    fn above<'a>(doc: &'a Document, d: &'a Dictionary) -> Option<&'a Dictionary> {
        sub(doc, d, b"Parent")
    }
    let Some(page) = doc.get_pages().into_values().nth(page).and_then(|id| doc.get_dictionary(id).ok()) else { return Vec::new() };
    let whole = |widget: &Dictionary| {
        let (mut d, mut parts) = (widget, Vec::new());
        for _ in 0..crate::limits::DEPTH {
            parts.extend(key(doc, d, b"T").as_str().ok().map(said).filter(|t| !t.is_empty()));
            let Some(up) = above(doc, d) else { break };
            d = up;
        }
        parts.reverse();
        parts.join(".")
    };
    array(doc, page, b"Annots").iter().filter_map(|n| dict(doc, n)).filter(|d| is_name(doc, d, b"Subtype", b"Widget")).map(whole).collect()
}

/// Two pages change places, with all that they have, and what leads to one leads to the other. Their tags stay where they
/// were, because both say the same.
fn swap(doc: &mut Document, one: usize, two: usize) {
    let ids: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let (one, two) = (ids[one], ids[two]);
    let (Ok(mut a), Ok(mut b)) = (doc.get_dictionary(one).cloned(), doc.get_dictionary(two).cloned()) else { return };
    for name in [&b"StructParents"[..], b"Parent"] {
        let (from_a, from_b) = (a.remove(name), b.remove(name));
        from_b.map(|v| a.set(name, v));
        from_a.map(|v| b.set(name, v));
    }
    for (page, id) in [(&b, one), (&a, two)] {
        let notes: Vec<ObjectId> = array(doc, page, b"Annots").iter().filter_map(|n| n.as_reference().ok()).collect();
        for note in notes {
            if let Some(d) = dict_mut(doc, note).filter(|d| d.has(b"P")) {
                d.set("P", id);
            }
        }
    }
    doc.objects.insert(one, b.into());
    doc.objects.insert(two, a.into());
}

impl Order {
    pub fn read(text: &str) -> Result<Order> {
        serde_json::from_str(text).map_err(|e| Error::Refused(format!("a plan that is not one: {e}")))
    }

    pub fn password(&self, source: usize) -> Option<&str> {
        self.passwords.get(source)?.as_deref()
    }

    /// The one that opens the result.
    pub fn result_password(&self) -> Option<&str> {
        match &self.lock {
            Lock::Keep => self.password(0).filter(|_| !self.joined),
            Lock::Put(new) => Some(new),
            Lock::Off => None,
        }
    }

    pub fn run(&self, files: Vec<Vec<u8>>, pdfium: &Path) -> Result<Outcome> {
        let mut lost: Vec<String> = Vec::new();
        let many = files.len() > 1;
        let mut picks = self.picks.clone();
        let mut sources = Vec::new();
        for (index, bytes) in files.into_iter().enumerate() {
            let mut said = Vec::new();
            let password = self.password(index);
            let (mut bytes, file) = work::load(bytes, &[password], pdfium, &mut said)?;
            let pages = file.get_pages().len();
            let mut same = true;
            let mut take = |outcome: Outcome, said: &mut Vec<String>| {
                same = false;
                said.extend(outcome.lost);
                outcome.bytes
            };
            let gone: Vec<Gone> = self.gone.iter().filter(|g| g.source == index).copied().collect();
            if !gone.is_empty() {
                bytes = take(notes::remove(&bytes, password, &gone)?, &mut said);
            }
            let mut values: Vec<(String, String)> = self.values.iter().filter(|v| v.0 == index).map(|v| (v.1.clone(), v.2.clone())).collect();
            // The copies become pages of the file before anything is written in it, each one with fields of its own. From
            // there on they are pages like the others.
            let copied: Vec<usize> = (0..picks.len()).filter(|&n| picks[n].source == index && self.copies.get(n).is_some_and(|c| *c != 0)).collect();
            if !copied.is_empty() {
                let now = crate::object::open(&bytes, password)?;
                let copied: Vec<usize> = copied.into_iter().filter(|&n| !boxes(&now.doc, picks[n].page).is_empty()).collect();
                if !copied.is_empty() {
                    let extra = copied.iter().map(|&n| Pick { source: 0, page: picks[n].page, turn: 0 });
                    let all: Vec<Pick> = Pick::all(0, pages).chain(extra).collect();
                    bytes = take(compose(vec![now], &all)?, &mut said);
                    let mut made = crate::object::open(&bytes, password)?;
                    let (mut moved, mut instead) = (false, HashSet::new());
                    let known: HashSet<String> = edit::fields(&made.doc).into_iter().map(|f| f.name).collect();
                    // Before any page changes its place.
                    let called: Vec<_> = copied.iter().enumerate().map(|(at, &n)| (boxes(&made.doc, picks[n].page), boxes(&made.doc, pages + at))).collect();
                    for ((at, n), (from, to)) in copied.into_iter().enumerate().zip(called) {
                        if from.len() != to.len() {
                            return Err(Error::Engine("a copy of a page does not have its fields".into()));
                        }
                        let names: HashMap<String, String> = from.into_iter().zip(to).collect();
                        for (_, _, name, value) in self.apart.iter().filter(|v| v.0 == index && v.1 == self.copies[n]) {
                            // What was written in other pages before copying this one is not in it.
                            if let Some(new) = names.get(name).filter(|new| known.contains(*new)) {
                                values.push((new.clone(), value.clone()));
                            }
                        }
                        // Without the page that came, what led to it leads to its first copy, which takes its place.
                        let page = picks[n].page;
                        let alone = !(0..picks.len()).any(|other| picks[other].source == index && picks[other].page == page && other != n && (other < n || self.copies.get(other).is_none_or(|c| *c == 0)));
                        if alone && !instead.contains(&page) {
                            swap(&mut made.doc, page, pages + at);
                            instead.insert(page);
                            moved = true;
                        } else {
                            picks[n].page = pages + at;
                        }
                    }
                    if moved {
                        bytes = crate::object::write(&mut made.doc)?;
                    }
                }
            }
            if !values.is_empty() {
                bytes = take(edit::fill(&bytes, password, &values)?, &mut said);
            }
            let file = if same { file } else { crate::object::open(&bytes, password)? };
            lost.extend(said.into_iter().map(|l| if many { format!("file {}: {l}", index + 1) } else { l }));
            sources.push((bytes, file));
        }
        if sources.is_empty() {
            return Err(Error::Refused("no files".into()));
        }
        let mut password = self.password(0);
        let loose = self.joined && sources[0].1.encryption_state.is_some();
        if loose {
            // Of a file that was joined only the pages come, and who cannot take its protection off cannot take them.
            sources[0].1.allows(Right::All)?;
            sources[0].1.doc.encryption_state = None;
            password = None;
            lost.push("password protection: a joined file does not bring its own".into());
        }
        let whole = !loose && !many && picks.len() == sources[0].1.get_pages().len() && picks.iter().enumerate().all(|(n, p)| p.page == n && p.source == 0);
        let mut bytes = Vec::new();
        let mut take = |outcome: Outcome| {
            for line in outcome.lost {
                if !lost.contains(&line) {
                    lost.push(line);
                }
            }
            outcome.bytes
        };
        if whole {
            bytes.append(&mut sources[0].0);
            drop(sources);
            let mut turns: BTreeMap<i64, Vec<usize>> = BTreeMap::new();
            for (page, pick) in picks.iter().enumerate().filter(|(_, p)| p.turn % 360 != 0) {
                turns.entry(pick.turn.rem_euclid(360)).or_default().push(page);
            }
            for (degrees, pages) in turns {
                bytes = take(edit::turn(&bytes, password, &pages, degrees)?);
            }
        } else {
            bytes.extend(take(compose(sources.into_iter().map(|s| s.1).collect(), &picks)?));
        }
        if !self.notes.is_empty() {
            bytes = take(notes::add(&bytes, password, &self.notes)?);
        }
        if let Some(size) = self.size {
            bytes = take(match size {
                Size::Light => reduce::reduce(&bytes, password, reduce::LIGHT)?,
                Size::Medium => reduce::reduce(&bytes, password, reduce::MEDIUM)?,
                Size::Strong => reduce::reduce(&bytes, password, reduce::STRONG)?,
                Size::Under(most) => {
                    let mut made = reduce::reduce_to(&bytes, password, most)?;
                    if !made.reached {
                        made.outcome.lost.push(format!("the size asked for: not even {:?} reaches it", made.level));
                    }
                    made.outcome
                }
            });
        }
        match &self.lock {
            Lock::Keep => {}
            Lock::Put(new) => bytes = take(protect::protect(&bytes, password, new)?),
            Lock::Off if password.is_none() && self.joined => {}
            Lock::Off => bytes = take(protect::unprotect(&bytes, password.unwrap_or(""))?),
        }
        Ok(Outcome { bytes, lost })
    }
}
