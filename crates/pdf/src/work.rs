//! The operations that change a file, said with words. That way the same ones run here or in a process apart with a limit
//! of memory, which is where the app has to run them: see [`crate::child::write`].

use crate::compose::{compose, Pick};
use crate::layer::{self, Layer};
use crate::object::{self, File};
use crate::order::Order;
use crate::pdfium::Engine;
use crate::{edit, protect, reduce, Error, Outcome, Result};
use std::collections::HashSet;
use std::path::Path;

/// What may be asked, as `pdf-spike help` lists it, without the names of the files.
pub struct Work<'a> {
    pub words: Vec<String>,
    pub files: Vec<Vec<u8>>,
    pub password: Option<String>,
    pub pdfium: &'a Path,
}

/// Pages from zero, from a list such as `1-3,7`. `z` is the last one.
pub fn pages(text: &str, count: usize) -> Result<Vec<usize>> {
    let bad = || Error::Refused(format!("\"{text}\" is not a list of pages of a file with {count}"));
    let mut out = Vec::new();
    for part in text.split(',') {
        let (from, to) = part.split_once('-').unwrap_or((part, part));
        let number = |n: &str| if n == "z" { Ok(count) } else { n.parse::<usize>().map_err(|_| bad()) };
        let (from, to) = (number(from)?, number(to)?);
        if from == 0 || to > count || from > to {
            return Err(bad());
        }
        out.extend(from - 1..to);
    }
    Ok(out)
}

fn picks(pages: Vec<usize>) -> Vec<Pick> {
    pages.into_iter().map(|page| Pick { source: 0, page, turn: 0 }).collect()
}

/// The pages of each result, from the pages that each file has.
pub fn plan(words: &[impl AsRef<str>], counts: &[usize]) -> Result<Vec<Vec<Pick>>> {
    let words: Vec<&str> = words.iter().map(AsRef::as_ref).collect();
    let count = counts.first().copied().unwrap_or(0);
    Ok(match words[..] {
        ["join"] => vec![counts.iter().enumerate().flat_map(|(source, &pages)| Pick::all(source, pages)).collect()],
        ["split", ref groups @ ..] => groups.iter().map(|g| Ok(picks(pages(g, count)?))).collect::<Result<_>>()?,
        ["delete", list] => {
            let out: HashSet<usize> = pages(list, count)?.into_iter().collect();
            vec![picks((0..count).filter(|p| !out.contains(p)).collect())]
        }
        ["order", list] => vec![picks(pages(list, count)?)],
        ["plan", order] => vec![Order::read(order)?.picks],
        _ => vec![picks((0..count).collect())],
    })
}

/// Opens a file with the first password that fits. One too damaged for lopdf goes first through PDFium, which repairs more.
pub fn load(bytes: Vec<u8>, tries: &[Option<&str>], pdfium: &Path, notes: &mut Vec<String>) -> Result<(Vec<u8>, File)> {
    let mut last = Error::Password;
    for &password in tries {
        match object::open(&bytes, password) {
            Ok(file) => return Ok((bytes, file)),
            Err(Error::Damaged(why)) => {
                let rescued = Engine::load(pdfium)?.open(bytes.clone(), password)?.rescue()?;
                let file = object::open(&rescued, password)?;
                notes.push(format!("the damaged file as it was: PDFium repaired it first ({why})"));
                // PDFium follows the last index only, and what an older one said of the file does not come. The place where it
                // was may still be named, with nothing there.
                let says = file.trailer.get(b"Info").ok().and_then(|info| object::dict(&file, info)).is_some_and(|info| !info.is_empty());
                if !says && bytes.windows(6).any(|w| w == b"/Info ") {
                    notes.push("the title, the author and what else the damaged file said of itself".into());
                }
                return Ok((rescued, file));
            }
            Err(error) => last = error,
        }
    }
    Err(last)
}

impl Work<'_> {
    /// Takes one file out, whole and open. One too damaged for lopdf goes first through PDFium, which repairs more.
    fn load(&mut self, index: usize, notes: &mut Vec<String>) -> Result<(Vec<u8>, File)> {
        let bytes = std::mem::take(self.files.get_mut(index).ok_or_else(|| Error::Refused("a file is missing".into()))?);
        // Of several files, some may have the password and others none.
        let given = self.password.as_deref();
        let tries = if self.files.len() > 1 && given.is_some() { vec![given, None] } else { vec![given] };
        load(bytes, &tries, self.pdfium, notes)
    }

    /// Does it, and gives each result as soon as it is ready. Only `split` has more than one.
    pub fn run(mut self, mut ready: impl FnMut(Outcome) -> Result<()>) -> Result<()> {
        let mut notes = Vec::new();
        let words = std::mem::take(&mut self.words);
        let words: Vec<&str> = words.iter().map(String::as_str).collect();
        if let ["plan", order] = words[..] {
            return ready(Order::read(order)?.run(self.files, self.pdfium)?);
        }
        if words == ["join"] {
            let mut sources = Vec::new();
            for index in 0..self.files.len() {
                sources.push(self.load(index, &mut notes)?.1);
            }
            let counts: Vec<usize> = sources.iter().map(|d| d.get_pages().len()).collect();
            return ready(with(notes, compose(sources, &plan(&words, &counts)?[0])?));
        }
        let (bytes, file) = self.load(0, &mut notes)?;
        let (count, password) = (file.get_pages().len(), self.password.as_deref());
        let outcome = match words[..] {
            ["split", ..] => {
                for group in plan(&words, &[count])? {
                    ready(with(notes.clone(), compose(vec![file.clone()], &group)?))?;
                }
                return Ok(());
            }
            ["delete" | "order", _] => compose(vec![file], &plan(&words, &[count])?[0])?,
            ["turn", list, degrees] => edit::turn(&bytes, password, &pages(list, count)?, degrees.parse().unwrap_or(1))?,
            ["fill", ref values @ ..] => {
                let pair = |v: &&str| v.split_once('=').map(|(k, v)| (k.to_owned(), v.to_owned()));
                edit::fill(&bytes, password, &values.iter().filter_map(pair).collect::<Vec<_>>())?
            }
            ["highlight", words, ref comment @ ..] => {
                let engine = Engine::load(self.pdfium)?;
                let reader = engine.open(bytes.clone(), password)?;
                let mut marks = Vec::new();
                for page in 0..reader.pages() {
                    marks.push((page, reader.find(page, words)?.into_iter().flat_map(|h| h.rects).collect()));
                }
                edit::highlight(&bytes, password, &marks, [1.0, 0.86, 0.2], comment.first().copied())?
            }
            ["sign", page, x, y] => {
                let at = |v: &str| v.parse::<f64>().unwrap_or(72.0);
                let (page, x, y) = (pages(page, count)?[0], at(x), at(y));
                let loops: Vec<(f64, f64)> = (0..40)
                    .map(|i| i as f64 / 4.0)
                    .map(|t| (x + t * 9.0 + 6.0 * (t * 2.0).sin(), y + 14.0 * (t * 2.0).cos() * (1.0 - t / 14.0)))
                    .collect();
                edit::ink(&bytes, password, page, &[loops, vec![(x - 4.0, y - 18.0), (x + 50.0, y - 15.0), (x + 98.0, y - 19.0)]], 1.4)?
            }
            ["reduce", level] => match level {
                "lossless" => reduce::reduce(&bytes, password, reduce::LOSSLESS)?,
                "light" => reduce::reduce(&bytes, password, reduce::LIGHT)?,
                "medium" => reduce::reduce(&bytes, password, reduce::MEDIUM)?,
                "strong" => reduce::reduce(&bytes, password, reduce::STRONG)?,
                size => {
                    let target = size.parse::<usize>().map_err(|_| Error::Refused(format!("\"{size}\" is not a level or a size")))? * 1024;
                    let made = reduce::reduce_to(&bytes, password, target)?;
                    if !made.reached {
                        notes.push(format!("the size asked for: not even {:?} reaches it", made.level));
                    }
                    made.outcome
                }
            },
            // Only the app says this, with the words that it has recognised.
            [which @ ("layer" | "aside"), layers] => {
                let layers: Vec<Layer> = serde_json::from_str(layers).map_err(|e| Error::Refused(format!("a text that is not one: {e}")))?;
                if which == "aside" { layer::aside(&bytes, password, &layers)? } else { layer::add(&bytes, password, &layers)? }
            }
            ["protect", new] => protect::protect(&bytes, password, new)?,
            ["unprotect"] => protect::unprotect(&bytes, password.unwrap_or(""))?,
            _ => return Err(Error::Refused("unknown command".into())),
        };
        ready(with(notes, outcome))
    }
}

fn with(mut notes: Vec<String>, outcome: Outcome) -> Outcome {
    notes.extend(outcome.lost);
    Outcome { bytes: outcome.bytes, lost: notes }
}
