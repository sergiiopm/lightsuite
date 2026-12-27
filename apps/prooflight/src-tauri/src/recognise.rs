//! Recognises the text of scanned pages with the reader of pictures that Windows has, on this PC, and puts it over them as text
//! that is not seen. The reader only gets pixels that the process apart has already drawn, never the PDF.
//!
//! [`whole`] does it with a file that no window has open.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use pdf::facts::Shot;
use pdf::layer::Layer;
use pdf::scan::{self, Read, Spot, Taken};
use pdf::session::{Desk, Source};
use pdf::work::Work;
use pdf::{child, Error, Outcome, Result};
use windows::core::HSTRING;
use windows::Globalization::Language;
use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;

/// Points for each inch at which a page is read, as a good scanner makes it.
const DPI: f64 = 300.0;
/// What the process that reads can draw at once.
const PIXELS: f64 = 16e6;
const PATIENCE: Duration = Duration::from_secs(40);
/// Pages that are read at once. More of them do not go faster, because the reader already uses several cores.
const HANDS: usize = 3;
/// Words that tell which language a file is written in.
const ENOUGH: usize = 40;

/// What a page says, and how its picture was taken.
type Seen = Result<(Read, Taken)>;

/// Hears how many pages are ready and of how many, and answers whether to go on.
pub type At<'a> = &'a (dyn Fn(usize, usize) -> bool + Sync);

fn os(error: windows::core::Error) -> Error {
    Error::Engine(format!("the reader of Windows: {error}"))
}

/// One reader for each language that this PC has.
struct Readers {
    each: Vec<(String, OcrEngine)>,
    /// The longest side of a picture. It is not the same on every PC.
    most: f64,
}

impl Readers {
    fn new() -> Result<Readers> {
        let mut each: Vec<(String, OcrEngine)> = Vec::new();
        for language in OcrEngine::AvailableRecognizerLanguages().map_err(os)? {
            let tag = language.LanguageTag().map_err(os)?.to_string();
            // Of two kinds of the same language, one is enough.
            if each.iter().any(|(known, _)| primary(known) == primary(&tag)) {
                continue;
            }
            let language = Language::CreateLanguage(&HSTRING::from(&tag)).map_err(os)?;
            if let Ok(reader) = OcrEngine::TryCreateFromLanguage(&language) {
                each.push((tag, reader));
            }
        }
        Ok(Readers { each, most: f64::from(OcrEngine::MaxImageDimension().map_err(os)?) })
    }

    fn read(&self, language: usize, picture: &SoftwareBitmap) -> Result<Read> {
        let asked = self.each[language].1.RecognizeAsync(picture).map_err(os)?;
        let began = Instant::now();
        // 0 is under way.
        while asked.Status().map_err(os)?.0 == 0 {
            if began.elapsed() > PATIENCE {
                let _ = asked.Cancel();
                return Err(Error::Engine("the reader of Windows took too long with a page".into()));
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        let result = asked.GetResults().map_err(os)?;
        let mut read = Read { angle: result.TextAngle().and_then(|a| a.Value()).unwrap_or(0.0), ..Read::default() };
        for line in result.Lines().map_err(os)? {
            let mut words = Vec::new();
            for word in line.Words().map_err(os)? {
                let b = word.BoundingRect().map_err(os)?;
                words.push(Spot { text: word.Text().map_err(os)?.to_string(), x: b.X.into(), y: b.Y.into(), w: b.Width.into(), h: b.Height.into() });
            }
            read.lines.push(words);
        }
        Ok(read)
    }
}

fn primary(tag: &str) -> &str {
    tag.split('-').next().unwrap_or(tag)
}

/// The page as it is seen and turned so much more, in grey.
fn picture(source: &Source, page: usize, turn: i64, most: f64) -> Result<(SoftwareBitmap, Taken)> {
    let [mut w, mut h] = source.info.sizes[page].map(f64::from);
    if turn % 180 != 0 {
        std::mem::swap(&mut w, &mut h);
    }
    let scale = (DPI / 72.0).min(most / w.max(h)).min((PIXELS / (w * h).max(1.0)).sqrt());
    let drawn = source.shoot(&Shot { page, turn, width: ((w * scale) as usize).max(1), bare: true, ..Shot::default() })?;
    let grey: Vec<u8> = drawn.pixels.as_chunks::<4>().0.iter().map(|p| ((29 * u32::from(p[0]) + 150 * u32::from(p[1]) + 77 * u32::from(p[2])) >> 8) as u8).collect();
    let writer = DataWriter::new().map_err(os)?;
    writer.WriteBytes(&grey).map_err(os)?;
    let bytes = writer.DetachBuffer().map_err(os)?;
    let made = SoftwareBitmap::CreateCopyFromBuffer(&bytes, BitmapPixelFormat::Gray8, drawn.width as i32, drawn.height as i32).map_err(os)?;
    Ok((made, Taken { area: [0.0; 4], turn, width: drawn.width as f64, height: drawn.height as f64 }))
}

/// Reads a page the right way up. One that makes no sense is tried on its other sides.
fn read(source: &Source, page: usize, readers: &Readers, language: usize, stop: &AtomicBool) -> Seen {
    let tag = &readers.each[language].0;
    let mut best: Option<(f64, Read, Taken)> = None;
    for turn in [0, 180, 90, 270] {
        let (picture, taken) = picture(source, page, turn, readers.most)?;
        let read = readers.read(language, &picture)?;
        let sense = scan::sense(&read, tag);
        let sure = scan::upright(&read, tag);
        if best.as_ref().is_none_or(|(had, _, _)| sense > had.max(0.0) * 1.5 + 3.0) {
            best = Some((sense, read, taken));
        }
        if sure || stop.load(Ordering::Relaxed) {
            break;
        }
    }
    let (_, read, taken) = best.expect("the first one is always kept");
    Ok((read, taken))
}

/// What came out of some pages.
#[derive(Debug, Default)]
pub struct Found {
    pub layers: Vec<Layer>,
    /// Without any text.
    pub empty: Vec<usize>,
    /// The reader could not with them.
    pub failed: Vec<usize>,
    /// Why the last one of those.
    pub why: Option<Error>,
    /// The text seems to be of a language that Windows does not have here, so its accents may be wrong.
    pub missing: Option<&'static str>,
}

/// Whether Windows can read pictures here at all.
pub fn ready() -> bool {
    Readers::new().is_ok_and(|r| !r.each.is_empty())
}

/// Reads those pages. When it is stopped, it gives the ones that were ready.
pub fn pages(source: &Source, scans: &[usize], at: At) -> Result<Found> {
    let readers = Readers::new()?;
    if readers.each.is_empty() {
        return Err(Error::Refused("no language to read pictures".into()));
    }
    let stop = AtomicBool::new(!at(0, scans.len()));
    // The first ones say the language. Windows has its own order, which says nothing of the file.
    let mut ready: BTreeMap<usize, Seen> = BTreeMap::new();
    let mut language = 0;
    if readers.each.len() > 1 {
        let mut each: Vec<Vec<(usize, Seen)>> = readers.each.iter().map(|_| Vec::new()).collect();
        for &page in scans.iter().take(4) {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            std::thread::scope(|s| {
                let (readers, stop) = (&readers, &stop);
                let asked: Vec<_> = (0..readers.each.len()).map(|l| s.spawn(move || read(source, page, readers, l, stop))).collect();
                for (list, one) in each.iter_mut().zip(asked) {
                    list.push((page, one.join().unwrap_or_else(|_| Err(Error::Engine("a page broke the reader".into())))));
                }
            });
            let done = each[0].len();
            if !at(done, scans.len()) {
                stop.store(true, Ordering::Relaxed);
            }
            if each.iter().any(|l| l.iter().filter_map(|(_, r)| r.as_ref().ok()).map(|r| r.0.words().count()).sum::<usize>() >= ENOUGH) {
                break;
            }
        }
        let fits = |l: usize| {
            let words = || each[l].iter().filter_map(|(_, r)| r.as_ref().ok()).flat_map(|r| r.0.words());
            scan::sounds(&readers.each[l].0, words()) * words().count().min(ENOUGH) as f64
        };
        for l in 1..each.len() {
            if fits(l) > fits(language) {
                language = l;
            }
        }
        ready.extend(each.swap_remove(language));
    }
    let rest: Vec<usize> = scans.iter().copied().filter(|p| !ready.contains_key(p)).collect();
    let (next, done, ready) = (AtomicUsize::new(0), AtomicUsize::new(ready.len()), Mutex::new(ready));
    std::thread::scope(|s| {
        for _ in 0..HANDS.min(rest.len()) {
            s.spawn(|| {
                // One of its own. The reader of Windows refuses a second picture while it has one.
                let own = Readers::new();
                let readers = own.as_ref().ok().filter(|r| r.each.len() == readers.each.len()).unwrap_or(&readers);
                while !stop.load(Ordering::Relaxed) {
                    let Some(&page) = rest.get(next.fetch_add(1, Ordering::Relaxed)) else { break };
                    let one = read(source, page, readers, language, &stop);
                    ready.lock().unwrap_or_else(|e| e.into_inner()).insert(page, one);
                    if !at(done.fetch_add(1, Ordering::Relaxed) + 1, scans.len()) {
                        stop.store(true, Ordering::Relaxed);
                    }
                }
            });
        }
    });
    let mut ready = ready.into_inner().unwrap_or_else(|e| e.into_inner());
    // Alone, and with nobody else asking, what went wrong once often goes well.
    for (page, one) in ready.iter_mut().filter(|(_, one)| one.is_err()).take(20) {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        *one = read(source, *page, &readers, language, &stop);
    }
    let mut found = Found::default();
    let own = primary(&readers.each[language].0);
    let words: Vec<&str> = ready.values().filter_map(|r| r.as_ref().ok()).flat_map(|r| r.0.words()).take(4000).collect();
    found.missing = scan::language_of(words.into_iter()).filter(|l| *l != own && !readers.each.iter().any(|(tag, _)| primary(tag) == *l));
    for (page, one) in ready {
        let made = one.and_then(|(read, taken)| {
            let facts = source.facts(page)?;
            let taken = Taken { area: facts.area, turn: taken.turn + i64::from(facts.turn), ..taken };
            Ok(scan::layer(page, read, taken, &facts.boxes))
        });
        match made {
            Ok(layer) if layer.letters().any(char::is_alphanumeric) => found.layers.push(layer),
            Ok(_) => found.empty.push(page),
            Err(error) => {
                found.failed.push(page);
                found.why = Some(error);
            }
        }
    }
    match found.why {
        Some(error) if found.layers.is_empty() && found.empty.is_empty() => Err(error),
        _ => Ok(found),
    }
}

/// The file with that text, compared with the one before (see `pdf::check`). Without any it only says whether it can be done.
pub fn write(desk: &Desk, source: &Source, layers: &[Layer]) -> Result<Outcome> {
    put(desk, source, "layer", layers)
}

fn put(desk: &Desk, source: &Source, how: &str, layers: &[Layer]) -> Result<Outcome> {
    let text = serde_json::to_string(layers).map_err(|e| Error::Engine(e.to_string()))?;
    let work = Work { words: vec![how.into(), text], files: vec![source.bytes.clone()], password: source.password.clone(), pdfium: &desk.pdfium };
    let mut done = None;
    child::write(&desk.program, work, |outcome| {
        done = Some(outcome);
        Ok(())
    })?;
    done.ok_or_else(|| Error::Engine("there is no result".into()))
}

/// Which of those pages are scans.
pub fn scans(source: &Source, pages: impl IntoIterator<Item = usize>, on: &dyn Fn() -> bool) -> Vec<usize> {
    // One that cannot be read is not a page to recognise.
    pages.into_iter().take_while(|_| on()).filter(|p| source.paper(*p).is_ok_and(|p| p.is_scan())).collect()
}

/// A whole file, from its bytes to its bytes with the text of its scanned pages. Those that already have text stay as they are,
/// and without any scan the bytes are the same.
///
/// It is only to read them. The file itself does not change, so one whose author allows no changes is read too.
pub fn whole(desk: &Desk, bytes: Vec<u8>, password: Option<String>, at: At) -> Result<(Outcome, Found)> {
    let source = Source::open(desk, "", bytes, password)?;
    let scans = scans(&source, 0..source.pages(), &|| at(0, 0));
    if scans.is_empty() {
        return Ok((Outcome { bytes: source.bytes, lost: Vec::new() }, Found::default()));
    }
    put(desk, &source, "aside", &[])?;
    let found = pages(&source, &scans, at)?;
    Ok((put(desk, &source, "aside", &found.layers)?, found))
}
