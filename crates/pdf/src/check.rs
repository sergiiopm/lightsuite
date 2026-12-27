//! The last word before a file is given. PDFium shares no code with what writes here, and it opens the result in a process
//! apart and compares it with the originals: how many pages, the text of each one, its notes and fields, and the page to
//! which each link leads. If something is not as it had to be, there is no file.
//!
//! It exists because a writer that is wrong is also sure of itself. Reducing once cut the text of nine pages out of ten,
//! and a joined file once had links to the pages of the other one. Both were good files for whoever had written them.

#![cfg(windows)]

use crate::child::{Child, Lock};
use crate::compose::Pick;
use crate::layer::Layer;
use crate::order::Order;
use crate::pdfium::Seen;
use crate::work::plan;
use crate::{limits, Error, Outcome, Result};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

/// Up to this many pages of a result are all compared. Of a longer one, as many as this spread over it, with the first,
/// the last and those that the operation touches.
pub const ALL: usize = 1500;
/// Pages for which another process is worth its start.
const SHARE: usize = 150;
const PROCESSES: usize = 4;

const HIGHLIGHT: i64 = 9;
const INK: i64 = 15;
const POPUP: i64 = 16;
const WIDGET: i64 = 20;

/// A page as PDFium sees it, or none when it cannot read it.
type Pages = HashMap<usize, Option<Seen>>;

struct Opened<'a> {
    program: &'a Path,
    pdfium: &'a Path,
    bytes: &'a [u8],
    password: Option<&'a str>,
    first: Child,
}

impl<'a> Opened<'a> {
    fn new(program: &'a Path, pdfium: &'a Path, bytes: &'a [u8], password: Option<&'a str>) -> Result<Self> {
        let first = Child::reader(program, pdfium, bytes, password, Lock::Low, limits::MEMORY)?;
        Ok(Opened { program, pdfium, bytes, password, first })
    }

    /// Reads those pages, in several processes when there are many.
    fn read(self, pages: &BTreeSet<usize>, stop: &AtomicBool) -> Result<Pages> {
        let Opened { program, pdfium, bytes, password, first } = self;
        let pages: Vec<usize> = pages.iter().copied().collect();
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get() / 2);
        let count = pages.len().div_ceil(SHARE).min(PROCESSES).min(cores).max(1);
        let work = |mut child: Child, part: &[usize]| -> Result<Vec<(usize, Option<Seen>)>> {
            let mut out = Vec::new();
            for &page in part {
                if stop.load(Ordering::Relaxed) {
                    break;
                }
                out.push((
                    page,
                    match child.seen(page) {
                        Ok(seen) => Some(seen),
                        Err(Error::Damaged(_)) => None,
                        Err(error) => return Err(error),
                    },
                ));
            }
            Ok(out)
        };
        let mut parts = pages.chunks(pages.len().div_ceil(count).max(1));
        let own = parts.next().unwrap_or_default();
        std::thread::scope(|s| {
            let others: Vec<_> = parts
                .map(|part| s.spawn(move || work(Child::reader(program, pdfium, bytes, password, Lock::Low, limits::MEMORY)?, part)))
                .collect();
            let mut all: Pages = work(first, own)?.into_iter().collect();
            for other in others {
                all.extend(other.join().map_err(|_| Error::Engine("a check broke".into()))??);
            }
            Ok(all)
        })
    }
}

/// What an operation may change of the notes of the pages it touches.
#[derive(Default)]
struct Notes {
    /// For each page of the result and kind, how many are added.
    added: HashMap<(usize, i64), u64>,
    /// For each source, page and kind, how many go.
    gone: HashMap<(usize, usize, i64), u64>,
    /// Pages of the result that turn.
    turned: HashSet<usize>,
}

/// The originals as PDFium sees them, and which of their pages each result must have.
pub struct Originals<'a> {
    program: &'a Path,
    pdfium: &'a Path,
    words: &'a [String],
    files: &'a [Vec<u8>],
    /// The password of the result: the one of the first file, or a new one.
    password: Option<String>,
    /// Pages of each original.
    counts: Vec<usize>,
    results: Vec<Vec<Pick>>,
    notes: Notes,
    pages: Vec<Pages>,
    /// For each page, the first one that is like it. Some files show one page in several places, and a link may lead to any.
    like: Vec<HashMap<usize, usize>>,
}

/// Whether the originals could be read, to compare with them.
pub enum Known<'a> {
    Yes(Originals<'a>),
    /// PDFium does not open an original, and why.
    No(String),
}

/// Those of `count` pages of a result that are looked at.
fn sample(count: usize, touched: &[usize]) -> BTreeSet<usize> {
    if count <= ALL {
        return (0..count).collect();
    }
    (0..ALL).map(|i| i * (count - 1) / (ALL - 1)).chain(touched.iter().copied().filter(|p| *p < count)).collect()
}

impl<'a> Originals<'a> {
    pub fn read(
        program: &'a Path,
        pdfium: &'a Path,
        words: &'a [String],
        files: &'a [Vec<u8>],
        password: Option<&'a str>,
        stop: &AtomicBool,
    ) -> Result<Known<'a>> {
        let order = match words {
            [first, order] if first == "plan" => Some(Order::read(order)?),
            _ => None,
        };
        let mut open = Vec::new();
        for (index, file) in files.iter().enumerate() {
            let password = match &order {
                Some(order) => order.password(index),
                None => password,
            };
            // Of several files, some may have the password and others none.
            let mut tried = Opened::new(program, pdfium, file, password);
            if files.len() > 1 && password.is_some() && matches!(tried, Err(Error::Password)) {
                tried = Opened::new(program, pdfium, file, None);
            }
            match tried {
                Ok(file) => open.push(file),
                Err(why) => return Ok(Known::No(why.to_string())),
            }
        }
        let counts: Vec<usize> = open.iter().map(|o| o.first.pages).collect();
        let results = plan(words, &counts)?;
        let mut notes = Notes::default();
        let touched = match &order {
            Some(order) => {
                for note in &order.notes {
                    *notes.added.entry((note.page, note.kind.number())).or_default() += 1;
                }
                for gone in &order.gone {
                    *notes.gone.entry((gone.source, gone.page, i64::from(gone.kind))).or_default() += 1;
                }
                notes.turned = order.picks.iter().enumerate().filter(|(_, p)| p.turn % 360 != 0).map(|(n, _)| n).collect();
                order.notes.iter().map(|n| n.page).chain(notes.turned.iter().copied()).collect()
            }
            None => touched(words, counts[0]),
        };
        let mut wanted = vec![BTreeSet::new(); files.len()];
        for picks in &results {
            for at in sample(picks.len(), &touched) {
                wanted[picks[at].source].insert(picks[at].page);
            }
        }
        let password = match words.first().map(String::as_str) {
            Some("protect") => words.get(1).cloned(),
            Some("unprotect") => None,
            Some("plan") => order.as_ref().and_then(|o| o.result_password()).map(str::to_owned),
            _ => open[0].password.map(str::to_owned),
        };
        let mut pages = Vec::new();
        for (file, wanted) in open.into_iter().zip(&wanted) {
            match file.read(wanted, stop) {
                Ok(read) => pages.push(read),
                Err(why) => return Ok(Known::No(why.to_string())),
            }
        }
        let like = pages.iter().map(first_like).collect();
        Ok(Known::Yes(Originals { program, pdfium, words, files, password, counts, results, notes, pages, like }))
    }

    /// Compares one result, by its order among those asked for.
    pub fn check(&self, index: usize, outcome: &Outcome) -> Result<()> {
        let wrong = |what: String| {
            let what = format!("the result is not what it had to be, so there is none: {what}");
            // Of a damaged file each engine may have understood something else, and nobody is to blame.
            Err(if outcome.lost.iter().any(|l| l.contains("the damaged file")) { Error::Damaged(what) } else { Error::Engine(what) })
        };
        let picks = self.results.get(index).ok_or_else(|| Error::Engine("one result too many".into()))?;
        // Nothing was gained by changing it, and it comes back as it was.
        if self.files.len() == 1
            && outcome.bytes == self.files[0]
            && picks.len() == self.counts[0]
            && picks.iter().enumerate().all(|(n, p)| p.page == n)
        {
            return Ok(());
        }
        let result = match Opened::new(self.program, self.pdfium, &outcome.bytes, self.password.as_deref()) {
            Ok(result) => result,
            Err(why) => return wrong(format!("PDFium does not open it ({why})")),
        };
        if result.first.pages != picks.len() {
            return wrong(format!("it has {} pages and had to have {}", result.first.pages, picks.len()));
        }
        let word = self.words.first().map_or("", String::as_str);
        let moved = match word {
            "plan" => self.notes.turned.iter().copied().chain(self.notes.added.keys().map(|(page, _)| *page)).collect(),
            _ => touched(self.words, picks.len()),
        };
        let chosen = sample(picks.len(), &moved);
        let there = match result.read(&chosen, &AtomicBool::new(false)) {
            Ok(there) => there,
            Err(why) => return wrong(format!("PDFium does not read it ({why})")),
        };
        let layers: Vec<Layer> = match self.words {
            [first, layers] if first == "layer" || first == "aside" => serde_json::from_str(layers).map_err(|e| Error::Engine(e.to_string()))?,
            _ => Vec::new(),
        };
        if let Some(what) = self.layered(&layers, outcome)? {
            return wrong(what);
        }
        let said: HashSet<usize> = layers.iter().filter(|l| l.letters().next().is_some()).map(|l| l.page).collect();
        let kept: HashSet<(usize, usize)> = picks.iter().map(|p| (p.source, p.page)).collect();
        let signed = outcome.lost.iter().any(|l| l.contains("signature"));
        for page in chosen {
            let pick = picks[page];
            // What could not be read in the original says nothing of the result.
            let Some(Some(was)) = self.pages[pick.source].get(&pick.page) else { continue };
            let named = page + 1;
            let Some(Some(is)) = there.get(&page) else { return wrong(format!("page {named} cannot be read")) };
            let turned = word == "turn" && moved.contains(&page) || self.notes.turned.contains(&page);
            let gone = |kind: i64| self.notes.gone.get(&(pick.source, pick.page, kind)).copied().unwrap_or(0);
            let added = |kind: i64| self.notes.added.get(&(page, kind)).copied().unwrap_or(0);
            // The window of a note goes and comes with it.
            let popups = [self.notes.gone.keys().any(|k| (k.0, k.1) == (pick.source, pick.page)), self.notes.added.keys().any(|k| k.0 == page)];
            // A joined file is read in the direction of the first one, and PDFium orders the same letters by it.
            if !said.contains(&page) && if turned || pick.source > 0 { was.loose != is.loose } else { (was.text, was.letters) != (is.text, is.letters) } {
                return wrong(format!("the text of page {named} had {} letters and has {}", was.letters, is.letters));
            }
            for (&kind, &had) in &was.notes {
                let has = is.notes.get(&kind).copied().unwrap_or(0);
                // The boxes of a signature go, and that is said.
                let fewer = kind == WIDGET && signed;
                if has < (had + added(kind)).saturating_sub(gone(kind)) && !fewer && !(kind == POPUP && popups[0]) {
                    return wrong(format!("page {named} had {had} notes or fields of kind {kind} and has {has}"));
                }
            }
            for (&kind, &has) in &is.notes {
                let had = was.notes.get(&kind).copied().unwrap_or(0);
                let any = matches!((word, kind), ("highlight", HIGHLIGHT) | ("sign", INK)) || kind == POPUP && popups[1];
                if has > (had + added(kind)).saturating_sub(gone(kind)) && !any {
                    return wrong(format!("page {named} has notes or fields of kind {kind} that nobody asked for"));
                }
            }
            // Each link, by the page of the original to which it leads.
            let same = |p: usize| self.like[pick.source].get(&p).copied().unwrap_or(p);
            let before = was.leads.iter().map(|&to| match usize::try_from(to) {
                Ok(to) if kept.contains(&(pick.source, to)) => same(to) as i64,
                Ok(_) => -1,
                Err(_) => to,
            });
            let after = is.leads.iter().map(|&to| match usize::try_from(to).ok().and_then(|to| picks.get(to)) {
                Some(p) if p.source == pick.source => same(p.page) as i64,
                Some(_) => i64::MAX,
                None => to,
            });
            let count = |leads: &mut dyn Iterator<Item = i64>| {
                let mut out = BTreeMap::new();
                leads.for_each(|to| *out.entry(to).or_insert(0) += 1);
                out
            };
            if count(&mut before.into_iter()) != count(&mut after.into_iter()) {
                return wrong(format!("a link of page {named} leads to another place"));
            }
        }
        Ok(())
    }

    /// Pages with recognised text: they are drawn as before, point by point, and have the text they had and the new one. Says
    /// what is wrong.
    fn layered(&self, layers: &[Layer], outcome: &Outcome) -> Result<Option<String>> {
        let layers: Vec<&Layer> = layers.iter().filter(|l| l.letters().next().is_some()).collect();
        if layers.is_empty() {
            return Ok(None);
        }
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get() / 2);
        let count = layers.len().div_ceil(8).min(PROCESSES).min(cores).max(1);
        let one = |part: &[&Layer]| -> Result<Option<String>> {
            let open = |bytes: &[u8]| Child::open(self.program, self.pdfium, bytes, self.password.as_deref(), Lock::Low, limits::MEMORY);
            let (mut old, mut new) = (open(&self.files[0])?, open(&outcome.bytes)?);
            for layer in part {
                let named = layer.page + 1;
                if old.draw(layer.page, 1.0)?.pixels != new.draw(layer.page, 1.0)?.pixels {
                    return Ok(Some(format!("page {named} is not drawn as before")));
                }
                let mut had = bag(old.text(layer.page)?.chars());
                let mut left = bag(new.text(layer.page)?.chars());
                let whole = had.iter().all(|(c, n)| left.get(c).is_some_and(|m| m >= n));
                had.drain().for_each(|(c, n)| {
                    left.entry(c).and_modify(|m| *m = m.saturating_sub(n));
                });
                // PDFium leaves out a letter that falls on another one that is the same, which happens where two words touch.
                let asked = bag(layer.letters());
                let missing: usize = asked.iter().map(|(c, n)| n.saturating_sub(left.get(c).copied().unwrap_or(0))).sum();
                let all: usize = asked.values().sum();
                if !whole || missing > 2 + all / 50 {
                    return Ok(Some(format!("page {named} had to have {all} new letters and misses {missing}")));
                }
            }
            Ok(None)
        };
        std::thread::scope(|s| {
            let parts: Vec<_> = layers.chunks(layers.len().div_ceil(count)).map(|part| s.spawn(|| one(part))).collect();
            let mut bad = None;
            for part in parts {
                bad = part.join().map_err(|_| Error::Engine("a check broke".into()))??.or(bad);
            }
            Ok(bad)
        })
    }
}

/// How many times each letter or number is there, whatever its form.
fn bag(text: impl Iterator<Item = char>) -> HashMap<char, usize> {
    let mut out = HashMap::new();
    text.filter(|c| c.is_alphanumeric()).for_each(|c| *out.entry(c).or_insert(0) += 1);
    out
}

fn first_like(pages: &Pages) -> HashMap<usize, usize> {
    let mut sorted: Vec<_> = pages.iter().filter_map(|(n, p)| Some((*n, p.as_ref()?))).collect();
    sorted.sort_by_key(|(n, _)| *n);
    let mut first = HashMap::new();
    sorted.into_iter().map(|(n, p)| (n, *first.entry((p.text, &p.notes, &p.leads)).or_insert(n))).collect()
}

/// Pages that an operation changes, in the numbers of the result.
fn touched(words: &[String], count: usize) -> Vec<usize> {
    match (words.first().map(String::as_str), words.get(1)) {
        (Some("turn" | "sign"), Some(list)) => crate::work::pages(list, count).unwrap_or_default(),
        _ => Vec::new(),
    }
}
