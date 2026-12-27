//! The whole way from a PDF to a `.docx`.

use super::model::{Block, Image};
use super::read::{Page, Portrait};
use super::understand::{say, understand, Lost, Losses};
use super::{scanned, write};
use crate::child::Child;
use crate::pdfium::Bitmap;
use crate::{Error, Result};
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// What did not go as editable text, and in which pages, from 0.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Loss {
    pub what: Lost,
    pub pages: Vec<usize>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    /// The page that is being read, from 0, and how many there are.
    Page(usize, usize),
    Writing,
}

pub struct Converted {
    pub bytes: Vec<u8>,
    pub lost: Vec<Loss>,
}

/// `go`: told at each step; when it answers false the work stops and there is no result.
pub fn convert(program: &Path, dll: &Path, file: &[u8], password: Option<&str>, go: &mut dyn FnMut(Stage) -> bool) -> Result<Option<Converted>> {
    let start = || Child::viewer(program, dll, file, password);
    let mut child = start()?;
    if !child.info()?.may.copy {
        return Err(Error::Limits("copying its text".into()));
    }
    let total = child.pages;
    let mut pages: Vec<Option<Page>> = Vec::with_capacity(total);
    for n in 0..total {
        if !go(Stage::Page(n, total)) {
            return Ok(None);
        }
        pages.push(match child.sheet(n) {
            Ok(page) => Some(page),
            // A page that breaks the reader only loses itself.
            Err(Error::Engine(_)) => {
                child = start()?;
                None
            }
            Err(_) => None,
        });
    }
    if !go(Stage::Writing) {
        return Ok(None);
    }
    scanned::even(&mut pages);
    let understood = understand(&pages);
    drop(pages);
    let mut losses = understood.losses;
    let mut stopped = false;
    let mut missing: Vec<usize> = Vec::new();
    let mut picture = |image: &Image| {
        if stopped || !go(Stage::Writing) {
            stopped = true;
            return Err(Error::Refused("stopped".into()));
        }
        let taken = take(&mut child, image).or_else(|e| {
            if matches!(e, Error::Engine(_)) {
                child = start()?;
            }
            Err(e)
        });
        taken.or_else(|_: Error| {
            // An empty place where it was, and it is said.
            missing.push(image.page);
            Bitmap { width: 1, height: 1, pixels: vec![255; 4] }.png()
        })
    };
    let bytes = match write::write(&understood.written, &mut picture) {
        Err(_) if stopped => return Ok(None),
        other => other?,
    };
    missing.into_iter().for_each(|p| say(&mut losses, Lost::Cut, p));
    compare(&bytes, &understood.written, &understood.letters, &mut losses)?;
    let lost = losses.into_iter().map(|(what, pages)| Loss { what, pages }).collect();
    Ok(Some(Converted { bytes, lost }))
}

fn take(child: &mut Child, image: &Image) -> Result<Vec<u8>> {
    let what = Portrait { page: image.page, objects: image.objects.clone(), area: image.area, scale: image.scale, original: image.original };
    let bitmap = match child.portrait(&what)? {
        Err(jpeg) if docx::image_type(&jpeg) == Some("image/jpeg") => return Ok(jpeg),
        Err(_) => match child.portrait(&Portrait { original: false, ..what })? {
            Ok(bitmap) => bitmap,
            Err(_) => return Err(Error::Engine("the reading process gave a false picture".into())),
        },
        Ok(bitmap) => bitmap,
    };
    encode(&bitmap)
}

/// A PNG, with what is transparent if there is any. A large photograph goes as JPEG.
fn encode(bitmap: &Bitmap) -> Result<Vec<u8>> {
    let clear = bitmap.pixels.as_chunks::<4>().0.iter().any(|p| p[3] < 255);
    if !clear {
        let png = crate::pictures::to_png(bitmap, 96.0)?;
        if png.len() < 1 << 20 {
            return Ok(png);
        }
        let jpeg = crate::pictures::to_jpeg(bitmap, 96.0)?;
        return Ok(if jpeg.len() * 2 < png.len() { jpeg } else { png });
    }
    let mut out = Vec::new();
    let failed = |e: png::EncodingError| Error::Engine(e.to_string());
    let mut encoder = png::Encoder::new(&mut out, bitmap.width as u32, bitmap.height as u32);
    encoder.set_color(png::ColorType::Rgba);
    let rgba: Vec<u8> = bitmap.pixels.as_chunks::<4>().0.iter().flat_map(|p| [p[2], p[1], p[0], p[3]]).collect();
    encoder.write_header().map_err(failed)?.write_image_data(&rgba).map_err(failed)?;
    Ok(out)
}

fn count(text: &str) -> HashMap<char, i64> {
    let mut out = HashMap::new();
    for c in text.chars().filter(|c| c.is_alphanumeric()) {
        *out.entry(c).or_insert(0) += 1;
    }
    out
}

/// Opens the result as Doclight would and looks for every letter of the PDF in it.
fn compare(bytes: &[u8], written: &super::model::Written, pages: &[String], losses: &mut Losses) -> Result<()> {
    let (_, opened) = docx::open(bytes.to_vec()).map_err(|e| Error::Engine(format!("the Word document cannot be read back: {e}")))?;
    let mut text = opened.body.plain_text();
    for (n, note) in opened.parts.footnotes.values().enumerate() {
        text += &format!("{}{}{} ", note.plain_text(), n + 1, n + 1);
    }
    // The labels of the lists are drawn by Word, and what repeats on each page is there once.
    let mut labels = String::new();
    let mut state: HashMap<usize, Vec<i64>> = HashMap::new();
    for section in &written.sections {
        super::understand::each(&section.blocks, &mut |p| {
            let Some(item) = p.item else { return };
            let levels = &written.lists[item.list];
            let now = state.entry(item.list).or_default();
            now.truncate(item.level + 1);
            if now.len() == item.level + 1 {
                now[item.level] += 1;
            } else {
                while now.len() <= item.level {
                    now.push(levels[now.len()].label.path.last().copied().unwrap_or(1));
                }
            }
            let mut label = levels[item.level].label.clone();
            let deep = label.path.len().min(item.level + 1);
            label.path = now[item.level + 1 - deep..].to_vec();
            labels += &super::understand::shown(&label);
            labels.push(' ');
        });
        for block in &section.blocks {
            let Block::Table(table) = block else { continue };
            for row in table.rows.iter().filter(|r| r.again > 0) {
                let text: String = row.cells.iter().flat_map(|c| &c.blocks).map(super::understand::plain).collect();
                (0..row.again).for_each(|_| labels += &text);
            }
        }
    }
    text += &labels;
    let (have, want) = (count(&text), count(&pages.concat()));
    if want.iter().all(|(c, n)| have.get(c).copied().unwrap_or(0) >= *n) {
        return Ok(());
    }
    // Something is missing: in the pages that have a word that is not in the document.
    let bare = |t: &str| t.chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let all = bare(&text);
    let known: HashSet<String> = opened.body.plain_text().split_whitespace().map(bare).collect();
    let mut some = false;
    for (n, page) in pages.iter().enumerate() {
        let lost = page.split('\u{1}').map(bare).any(|w| !w.is_empty() && !known.contains(&w) && !all.contains(&w));
        if lost {
            some = true;
            say(losses, Lost::Letters, n);
        }
    }
    if !some {
        say(losses, Lost::Letters, 0);
    }
    Ok(())
}
