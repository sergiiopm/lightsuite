//! What a file has to become, said once for the window and for whoever checks the result. [`Order::run`] is the only place
//! where the operations are put together.

use crate::compose::{compose, Pick};
use crate::object::Right;
use crate::pdfium::Rect;
use crate::{edit, notes, protect, reduce, work, Error, Outcome, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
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
            let values: Vec<(String, String)> = self.values.iter().filter(|v| v.0 == index).map(|v| (v.1.clone(), v.2.clone())).collect();
            if !values.is_empty() {
                bytes = take(edit::fill(&bytes, password, &values)?, &mut said);
            }
            let file = if same { file } else { crate::object::open(&bytes, password)? };
            lost.extend(said.into_iter().map(|l| if many { format!("file {}: {l}", index + 1) } else { l }));
            sources.push((bytes, file, pages));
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
        let whole = !loose && !many && self.picks.len() == sources[0].2 && self.picks.iter().enumerate().all(|(n, p)| p.page == n && p.source == 0);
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
            for (page, pick) in self.picks.iter().enumerate().filter(|(_, p)| p.turn % 360 != 0) {
                turns.entry(pick.turn.rem_euclid(360)).or_default().push(page);
            }
            for (degrees, pages) in turns {
                bytes = take(edit::turn(&bytes, password, &pages, degrees)?);
            }
        } else {
            bytes.extend(take(compose(sources.into_iter().map(|s| s.1).collect(), &self.picks)?));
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
