//! The open documents and their files. No Tauri here, so tests can use all of it.
//!
//! After Slidelight's. What is different: a document is a plan over files that do not change, the result is made by another
//! process, and a file may ask for a password.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use pdf::facts::{May, Shot};
use pdf::order::Size;
use pdf::pdfium::Bitmap;
use pdf::pictures;
use pdf::session::{Desk, Edit, Job, Session, Source, View};
use serde::{Deserialize, Serialize};

use crate::disk::{self, Access, Stamp};
use crate::error::{Code, Error, Result};
use crate::jobs::{Progress, Slot, Step};
use crate::recognise;

fn extension(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}

pub fn name(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// Mirrors `Opened` in `backend.ts`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub id: String,
    pub path: Option<PathBuf>,
    pub name: String,
    pub access: Access,
    pub recovered: bool,
    /// It had a new password, which was not kept.
    pub relock: bool,
    pub may: May,
    pub view: View,
}

#[derive(Debug, Serialize)]
pub struct Added {
    pub source: usize,
    pub view: View,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Saved {
    pub path: PathBuf,
    pub name: String,
    pub revision: u64,
    pub bytes: usize,
    pub lost: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Outcome {
    pub revision: u64,
    pub bytes: usize,
    pub lost: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Proof {
    pub token: u64,
    pub revision: u64,
    pub bytes: usize,
    pub lost: Vec<String>,
}

/// What recognising did, by the pages of the plan. Mirrors `Recognised` in `backend.ts`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Recognised {
    /// Pages that were only a picture. Without any, nothing was done.
    pub scans: usize,
    /// How many of them were not read, because it was stopped.
    pub left: usize,
    /// Those that have text now, once it is put.
    pub done: Vec<u32>,
    pub empty: Vec<u32>,
    pub failed: Vec<u32>,
    /// The language of the text, when Windows does not have it here.
    pub missing: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    pub id: String,
    pub kind: ChangeKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Changed,
    Removed,
}

/// Mirrors `Recovery` in `backend.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    pub key: String,
    pub path: Option<PathBuf>,
    pub name: String,
    pub saved_at: u64,
}

/// What a recovery copy keeps, in `<key>.json`. The files of the plan are beside it, in `<key>-<n>.bin`.
#[derive(Debug, Serialize, Deserialize)]
struct SnapshotInfo {
    path: Option<PathBuf>,
    title: String,
    saved_at: u64,
    /// Of the file on disk, to notice later that it changed meanwhile.
    stamp: Option<Stamp>,
    /// The names of the files that were joined.
    sources: Vec<String>,
    plan: String,
}

#[derive(Default)]
struct State {
    path: Option<PathBuf>,
    /// `disk::identity` of the path.
    identity: String,
    /// The file as the document knows it.
    stamp: Option<Stamp>,
    /// The last change of the file already told to the interface.
    told: Option<Told>,
    closed: bool,
    /// Grows with each save, so that a copy asked for before is dropped.
    saves: u64,
    /// Name while it has no file.
    title: String,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Told {
    Changed(Stamp),
    Missing { times: u32 },
}

/// A result that is already made, for the revision it was made of.
struct Made {
    revision: u64,
    size: Option<Size>,
    token: u64,
    outcome: Arc<pdf::Outcome>,
    password: Option<String>,
    /// Open only if its pages were asked for.
    source: Option<Arc<Source>>,
}

struct Document {
    id: String,
    session: Mutex<Session>,
    /// Name of its recovery copy. A recovered document keeps the one it came from.
    snapshot: String,
    /// How many of its files are already in the recovery copy.
    copied: Mutex<usize>,
    state: Mutex<State>,
    /// Held while writing the file or the copy.
    writing: Mutex<()>,
    /// The last results, one for each size.
    made: Mutex<Vec<Made>>,
    /// Held while a result is made, so that nobody makes it twice and those that there are can be seen meanwhile.
    making: Mutex<()>,
    long: Slot,
    /// Its files with the text recognised, by the number of the one that each stands for, until the window takes them.
    recognised: Mutex<Vec<(usize, Arc<Source>)>>,
}

pub struct Store {
    desk: Desk,
    documents: Mutex<HashMap<String, Arc<Document>>>,
    /// Files being written, so that two documents never go to the same one at once.
    taken: Mutex<HashSet<String>>,
    recovery: PathBuf,
    run: String,
    next: AtomicU64,
}

/// A change that panics never reached the plan, so the data stays usable.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Some files have a few bytes of something else before.
fn looks_like_pdf(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(4096)].windows(5).any(|w| w == b"%PDF-")
}

impl Store {
    pub fn new(desk: Desk, recovery: PathBuf) -> Store {
        // Never repeats, so that copies and addresses of two runs don't mix.
        let run = format!("{:x}", disk::now());
        disk::clean_own(&recovery);
        Store { desk, documents: Mutex::default(), taken: Mutex::default(), recovery, run, next: AtomicU64::new(1) }
    }

    fn get(&self, id: &str) -> Result<Arc<Document>> {
        lock(&self.documents).get(id).cloned().ok_or_else(|| Code::Closed.into())
    }

    fn all(&self) -> Vec<Arc<Document>> {
        lock(&self.documents).values().cloned().collect()
    }

    /// The open document that has this file, other than `except`.
    fn owner(&self, identity: &str, except: &str) -> Option<String> {
        let has = |d: &&Arc<Document>| d.id != except && !identity.is_empty() && lock(&d.state).identity == identity;
        lock(&self.documents).values().find(has).map(|d| d.id.clone())
    }

    fn read(&self, path: &Path, password: Option<String>) -> Result<(Source, Stamp)> {
        let (bytes, stamp) = disk::read(path)?;
        if !looks_like_pdf(&bytes) {
            return Err(Error::new(Code::NotPdf, extension(path)));
        }
        Ok((Source::open(&self.desk, &name(path), bytes, password)?, stamp))
    }

    pub fn open(&self, path: &Path, password: Option<String>) -> Result<Opened> {
        let identity = disk::identity(path);
        if let Some(id) = self.owner(&identity, "") {
            return Err(Error::already_open(&id));
        }
        let (source, stamp) = self.read(path, password)?;
        let state = State { path: Some(path.to_path_buf()), identity, stamp: Some(stamp), ..State::default() };
        self.register(Session::with(&self.desk, source), state, None, false)
    }

    /// Reads the file again, as another document so that its addresses don't repeat.
    /// The old one closes only if that worked.
    pub fn reload(&self, id: &str, password: Option<String>) -> Result<Opened> {
        let document = self.get(id)?;
        let (path, identity) = {
            let state = lock(&document.state);
            (state.path.clone().ok_or(Code::NotFound)?, state.identity.clone())
        };
        let password = password.or_else(|| lock(&document.session).sources()[0].password.clone());
        let (source, stamp) = self.read(&path, password)?;
        let state = State { path: Some(path), identity, stamp: Some(stamp), ..State::default() };
        let opened = self.register(Session::with(&self.desk, source), state, None, false)?;
        self.close(id);
        Ok(opened)
    }

    fn register(&self, mut session: Session, state: State, snapshot: Option<String>, relock: bool) -> Result<Opened> {
        let id = format!("{}-{}", self.run, self.next.fetch_add(1, Ordering::Relaxed));
        let path = state.path.clone();
        let opened = Opened {
            id: id.clone(),
            name: path.as_deref().map_or_else(|| state.title.clone(), name),
            access: path.as_deref().filter(|p| p.exists()).map_or(Access::Write, disk::access),
            path,
            recovered: snapshot.is_some(),
            relock,
            may: session.sources()[0].info.may,
            view: session.everything(),
        };
        let document = Document {
            copied: Mutex::new(if snapshot.is_some() { session.sources().len() } else { 0 }),
            snapshot: snapshot.unwrap_or_else(|| id.clone()),
            id: id.clone(),
            session: Mutex::new(session),
            state: Mutex::new(state),
            writing: Mutex::new(()),
            made: Mutex::default(),
            making: Mutex::default(),
            long: Slot::default(),
            recognised: Mutex::default(),
        };
        lock(&self.documents).insert(id, Arc::new(document));
        Ok(opened)
    }

    // The document itself.

    pub fn edit(&self, id: &str, edit: Edit, merge: bool) -> Result<View> {
        let document = self.get(id)?;
        let mut session = lock(&document.session);
        session.edit(edit, merge)?;
        Ok(session.view())
    }

    pub fn undo(&self, id: &str) -> Result<View> {
        let document = self.get(id)?;
        let mut session = lock(&document.session);
        session.undo();
        Ok(session.view())
    }

    pub fn redo(&self, id: &str) -> Result<View> {
        let document = self.get(id)?;
        let mut session = lock(&document.session);
        session.redo();
        Ok(session.view())
    }

    /// A file to join. The pages of whoever does not allow copying cannot go into another file, and the engine says so on saving.
    pub fn add(&self, id: &str, path: &Path, password: Option<String>) -> Result<Added> {
        let document = self.get(id)?;
        let source = match self.read(path, password) {
            Err(e) if e.code == Code::NotPdf => match disk::read(path)?.0 {
                bytes if pictures::is_picture(&bytes) => Source::open(&self.desk, &name(path), pictures::to_pdf([(&*name(path), &bytes[..])])?, None)?,
                _ => return Err(e),
            },
            read => read?.0,
        };
        self.added(&document, Arc::new(source))
    }

    /// A new document with a page for each picture.
    pub fn open_pictures(&self, paths: &[PathBuf], title: &str) -> Result<Opened> {
        let mut files = Vec::new();
        for path in paths {
            let (bytes, _) = disk::read(path)?;
            if !pictures::is_picture(&bytes) {
                return Err(Error::new(Code::NotPicture, name(path)));
            }
            files.push((name(path), bytes));
        }
        let made = pictures::to_pdf(files.iter().map(|(name, bytes)| (name.as_str(), bytes.as_slice())))?;
        let mut session = Session::open(&self.desk, title, made, None)?;
        session.mark_unsaved();
        self.register(session, State { title: title.into(), ..State::default() }, None, false)
    }

    /// Pages as pictures, as they would be saved. One goes to `path`, and of several each has its number behind the name.
    /// Those never go over a file that was there.
    pub fn save_pictures(&self, id: &str, sheets: &[u32], path: &Path) -> Result<Vec<PathBuf>> {
        /// Letters are read well, and an A4 is 4 million pixels.
        const DPI: f64 = 200.0;
        const MOST: f64 = 40e6;
        let kind = extension(path);
        if !matches!(kind.as_str(), "png" | "jpg" | "jpeg") {
            return Err(Error::new(Code::UnsupportedFormat, kind));
        }
        let pages = self.pages_of(id, sheets)?;
        let file = self.printable(id)?;
        let mut written = Vec::new();
        for &page in &pages {
            let [w, h] = file.info.sizes[page].map(f64::from);
            let scale = (DPI / 72.0).min((MOST / (w * h).max(1.0)).sqrt());
            let bitmap = file.shoot(&Shot { page, width: (w * scale).round().max(1.0) as usize, ..Shot::default() })?;
            let bytes = if kind == "png" { pictures::to_png(&bitmap, scale * 72.0)? } else { pictures::to_jpeg(&bitmap, scale * 72.0)? };
            let to = if pages.len() == 1 {
                path.to_path_buf()
            } else {
                let stem = path.file_stem().unwrap_or_default().to_string_lossy();
                let named = |again: usize| {
                    let more = if again > 1 { format!(" ({again})") } else { String::new() };
                    path.with_file_name(format!("{stem} {}{more}.{kind}", page + 1))
                };
                (1..).map(named).find(|p| !p.exists()).expect("there is always one")
            };
            crate::trouble::slow_disk();
            disk::write(&to, &bytes)?;
            written.push(to);
        }
        Ok(written)
    }

    /// Another open document as it is now, which may not be as it is on disk.
    pub fn add_open(&self, id: &str, other: &str) -> Result<Added> {
        let document = self.get(id)?;
        let from = self.get(other)?;
        let job = lock(&from.session).job();
        let source = if job.untouched() {
            lock(&from.session).base().clone()
        } else {
            let (outcome, password) = self.make(&from, job, None)?;
            let title = self.name_of(other)?;
            Arc::new(Source::open(&self.desk, &title, outcome.bytes.clone(), password)?)
        };
        self.added(&document, source)
    }

    fn added(&self, document: &Document, source: Arc<Source>) -> Result<Added> {
        let mut session = lock(&document.session);
        let source = session.add(source);
        Ok(Added { source, view: session.view() })
    }

    pub fn take_out(&self, id: &str, sheets: &[u32], title: &str) -> Result<Opened> {
        let session = lock(&self.get(id)?.session).take(sheets)?;
        self.register(session, State { title: title.into(), ..State::default() }, None, false)
    }

    pub fn source(&self, id: &str, source: usize) -> Result<Arc<Source>> {
        let document = self.get(id)?;
        let session = lock(&document.session);
        session.sources().get(source).cloned().ok_or_else(|| Code::NotFound.into())
    }

    /// The picture of a sheet, with its turn and without the notes that were taken away.
    pub fn shoot(&self, id: &str, sheet: u32, shot: Shot) -> Result<Bitmap> {
        let (source, shot) = {
            let document = self.get(id)?;
            let session = lock(&document.session);
            let (source, sheet) = session.sheet(sheet).ok_or(Code::NotFound)?;
            (source, Shot { page: sheet.page, turn: sheet.turn, hidden: session.hidden(sheet.source, sheet.page), ..shot })
        };
        Ok(source.shoot(&shot)?)
    }

    pub fn name_of(&self, id: &str) -> Result<String> {
        let document = self.get(id)?;
        let state = lock(&document.state);
        Ok(state.path.as_deref().map_or_else(|| state.title.clone(), name))
    }

    // Text of scans.

    /// Whether a page is only a picture.
    pub fn is_scan(&self, id: &str, sheet: u32) -> Result<bool> {
        let document = self.get(id)?;
        let (source, sheet) = lock(&document.session).sheet(sheet).ok_or(Code::NotFound)?;
        Ok(source.paper(sheet.page)?.is_scan())
    }

    /// Recognises the text of the pages that are only a picture. What was ready when it is stopped counts. It changes nothing
    /// until [`Store::put_recognised`], so that one can go on working meanwhile.
    pub fn recognise(&self, id: &str, progress: &Progress) -> Result<Recognised> {
        let document = self.get(id)?;
        lock(&document.recognised).clear();
        let (sheets, sources) = {
            let session = lock(&document.session);
            (session.sheets().to_vec(), session.sources().to_vec())
        };
        let mut work = Vec::new();
        let used: std::collections::BTreeSet<usize> = sheets.iter().map(|s| s.source).collect();
        for at in used {
            let pages: std::collections::BTreeSet<usize> = sheets.iter().filter(|s| s.source == at).map(|s| s.page).collect();
            let scans = recognise::scans(&sources[at], pages, &|| !progress.stopped());
            if !scans.is_empty() {
                work.push((at, scans));
            }
        }
        if progress.stopped() {
            return Err(Code::Stopped.into());
        }
        let total = work.iter().map(|(_, scans)| scans.len()).sum();
        let mut out = Recognised { scans: total, left: total, ..Recognised::default() };
        if total == 0 {
            return Ok(out);
        }
        // Whether the file lets it be done is known before starting, and not after all its pages.
        for (at, _) in &work {
            recognise::write(&self.desk, &sources[*at], &[])?;
        }
        if !recognise::ready() {
            return Err(Code::NoReader.into());
        }
        let (mut before, mut ready) = (0, Vec::new());
        for (at, scans) in work {
            if progress.stopped() {
                break;
            }
            // With readers of its own, so that the window does not wait for them.
            let from = &sources[at];
            let own = Source::open(&self.desk, &from.name, from.bytes.clone(), from.password.clone())?;
            let found = recognise::pages(&own, &scans, &|done, _| progress.at(before + done, total))?;
            drop(own);
            before += scans.len();
            out.left -= found.layers.len() + found.empty.len() + found.failed.len();
            let sheets_of = |pages: &mut dyn Iterator<Item = usize>| -> Vec<u32> {
                let pages: HashSet<usize> = pages.collect();
                sheets.iter().filter(|s| s.source == at && pages.contains(&s.page)).map(|s| s.id).collect()
            };
            out.done.extend(sheets_of(&mut found.layers.iter().map(|l| l.page)));
            out.empty.extend(sheets_of(&mut found.empty.iter().copied()));
            out.failed.extend(sheets_of(&mut found.failed.iter().copied()));
            out.missing = out.missing.or(found.missing);
            if !found.layers.is_empty() {
                let made = recognise::write(&self.desk, from, &found.layers)?;
                let lost = from.lost().iter().cloned().chain(made.lost).collect();
                ready.push((at, Arc::new(Source::open(&self.desk, &from.name, made.bytes, from.password.clone())?.made(lost))));
            }
        }
        if progress.stopped() && out.done.is_empty() {
            return Err(Code::Stopped.into());
        }
        *lock(&document.recognised) = ready;
        Ok(out)
    }

    /// Puts what was recognised, as one step.
    pub fn put_recognised(&self, id: &str) -> Result<View> {
        let document = self.get(id)?;
        let ready = std::mem::take(&mut *lock(&document.recognised));
        let mut session = lock(&document.session);
        session.stand(ready)?;
        Ok(session.view())
    }

    // The result.

    /// The result of a plan, made once for each revision and size.
    fn make(&self, document: &Document, job: Job, size: Option<Option<Size>>) -> Result<(Arc<pdf::Outcome>, Option<String>)> {
        let (made, at) = self.making(document, job, size)?;
        Ok((made[at].outcome.clone(), made[at].password.clone()))
    }

    fn making<'a>(&self, document: &'a Document, job: Job, size: Option<Option<Size>>) -> Result<(MutexGuard<'a, Vec<Made>>, usize)> {
        let job = match size {
            Some(size) => job.sized(size),
            None => job,
        };
        let size = job.size();
        let _making = lock(&document.making);
        {
            let mut made = lock(&document.made);
            made.retain(|m| m.revision == job.revision);
            if let Some(at) = made.iter().position(|m| m.size == size) {
                return Ok((made, at));
            }
        }
        let outcome = Arc::new(job.run()?);
        let token = self.next.fetch_add(1, Ordering::Relaxed);
        let mut made = lock(&document.made);
        made.push(Made { revision: job.revision, size, token, outcome, password: job.password(), source: None });
        let at = made.len() - 1;
        Ok((made, at))
    }

    /// The file as it would be saved, with its password, for work that starts from it.
    pub fn result(&self, id: &str) -> Result<(Arc<pdf::Outcome>, Option<String>)> {
        let document = self.get(id)?;
        let job = lock(&document.session).job();
        self.make(&document, job, None)
    }

    pub fn desk(&self) -> &Desk {
        &self.desk
    }

    pub fn outcome(&self, id: &str) -> Result<Outcome> {
        let document = self.get(id)?;
        let job = lock(&document.session).job();
        let revision = job.revision;
        let (outcome, _) = self.make(&document, job, None)?;
        Ok(Outcome { revision, bytes: outcome.bytes.len(), lost: outcome.lost.clone() })
    }

    pub fn prove(&self, id: &str, size: Option<Size>) -> Result<Proof> {
        let document = self.get(id)?;
        let job = lock(&document.session).job();
        let revision = job.revision;
        let (mut made, at) = self.making(&document, job, Some(size))?;
        let one = &mut made[at];
        if one.source.is_none() {
            one.source = Some(Arc::new(Source::open(&self.desk, "", one.outcome.bytes.clone(), one.password.clone())?));
        }
        Ok(Proof { token: one.token, revision, bytes: one.outcome.bytes.len(), lost: one.outcome.lost.clone() })
    }

    pub fn proof(&self, id: &str, token: u64) -> Result<Arc<Source>> {
        let document = self.get(id)?;
        let made = lock(&document.made);
        made.iter().find(|m| m.token == token).and_then(|m| m.source.clone()).ok_or_else(|| Code::NotFound.into())
    }

    /// Where some sheets are now, in order.
    pub fn pages_of(&self, id: &str, sheets: &[u32]) -> Result<Vec<usize>> {
        let document = self.get(id)?;
        let order = lock(&document.session).order();
        Ok(order.iter().enumerate().filter(|(_, sheet)| sheets.contains(sheet)).map(|(at, _)| at).collect())
    }

    /// What goes to paper or to pictures: the same file that would be saved.
    pub fn printable(&self, id: &str) -> Result<Arc<Source>> {
        let document = self.get(id)?;
        let job = lock(&document.session).job();
        if job.untouched() {
            return Ok(lock(&document.session).base().clone());
        }
        let (mut made, at) = self.making(&document, job, None)?;
        let one = &mut made[at];
        if one.source.is_none() {
            one.source = Some(Arc::new(Source::open(&self.desk, "", one.outcome.bytes.clone(), one.password.clone())?));
        }
        Ok(one.source.clone().expect("just opened"))
    }

    // Its file.

    pub fn save(&self, id: &str, path: &Path, overwrite: bool) -> Result<Saved> {
        let document = self.get(id)?;
        if extension(path) != "pdf" {
            return Err(Error::new(Code::UnsupportedFormat, extension(path)));
        }
        let _writing = lock(&document.writing);
        let identity = disk::identity(path);
        // First taken and then asked, so that of two that arrive together one sees the other.
        let _taken = Taken::new(&self.taken, &identity).ok_or(Code::InUse)?;
        if let Some(other) = self.owner(&identity, &document.id) {
            return Err(Error::already_open(&other));
        }
        let known = {
            let state = lock(&document.state);
            if state.closed {
                return Err(Code::Closed.into());
            }
            state.stamp.filter(|_| state.identity == identity)
        };
        if let Some(known) = known.filter(|_| !overwrite) {
            let same = match std::fs::metadata(path) {
                Ok(meta) if known.looks_like(&meta) => true,
                Ok(_) => disk::read(path)?.1.same_content(&known),
                // Deleted meanwhile: saving brings it back.
                Err(_) => true,
            };
            if !same {
                return Err(Code::ChangedOnDisk.into());
            }
        }
        let job = lock(&document.session).job();
        let revision = job.revision;
        let (outcome, _) = self.make(&document, job, None)?;
        crate::trouble::slow_disk();
        let stamp = disk::write(path, &outcome.bytes)?;
        // Only what can be read back is saved.
        if !disk::read(path).is_ok_and(|(_, found)| found.same_content(&stamp)) {
            return Err(Code::NotWritten.into());
        }
        lock(&document.session).mark_saved(revision);
        {
            let mut state = lock(&document.state);
            // The file exists now, so its identity may be spelled in full.
            state.identity = disk::identity(path);
            state.path = Some(path.to_path_buf());
            state.stamp = Some(stamp);
            state.told = None;
            state.saves += 1;
        }
        self.remove_snapshot(&document);
        Ok(Saved { path: path.to_path_buf(), name: name(path), revision, bytes: outcome.bytes.len(), lost: outcome.lost.clone() })
    }

    /// Long work on a document. `tell` hears how far it is, and closing the document stops it.
    pub fn long<T>(&self, id: &str, number: u64, tell: impl Fn(Step) + Send + Sync + 'static, run: impl FnOnce(&Progress) -> Result<T>) -> Result<T> {
        let document = self.get(id)?;
        let (progress, _running) = document.long.start(number, tell)?;
        // It may have closed before there was anything to stop.
        if lock(&document.state).closed {
            return Err(Code::Closed.into());
        }
        run(&progress)
    }

    pub fn stop(&self, id: &str, number: u64) -> Result<()> {
        self.get(id)?.long.stop(Some(number));
        Ok(())
    }

    pub fn close(&self, id: &str) {
        let Some(document) = lock(&self.documents).remove(id) else { return };
        lock(&document.state).closed = true;
        document.long.stop(None);
        let _writing = lock(&document.writing);
        self.remove_snapshot(&document);
    }

    /// The page that had the documents is gone. Their copies stay, for the next one to offer them.
    pub fn abandon(&self) {
        for document in std::mem::take(&mut *lock(&self.documents)).into_values() {
            lock(&document.state).closed = true;
            document.long.stop(None);
        }
    }

    pub fn close_all(&self) {
        self.all().iter().for_each(|d| self.close(&d.id));
    }

    /// Call when the request arrives, and pass the result to `snapshot`.
    pub fn saves(&self, id: &str) -> Result<u64> {
        Ok(lock(&self.get(id)?.state).saves)
    }

    /// The files are copied once, and the plan each time. Passwords are in neither.
    pub fn snapshot(&self, id: &str, saves: u64, title: &str) -> Result<()> {
        let document = self.get(id)?;
        let (sources, plan) = {
            let session = lock(&document.session);
            (session.sources().to_vec(), session.kept())
        };
        let _writing = lock(&document.writing);
        let info = {
            let state = lock(&document.state);
            if state.closed || state.saves != saves {
                return Ok(());
            }
            let names = sources.iter().map(|s| s.name.clone()).collect();
            SnapshotInfo { path: state.path.clone(), title: title.to_string(), saved_at: disk::now(), stamp: state.stamp, sources: names, plan }
        };
        std::fs::create_dir_all(&self.recovery).map_err(|e| Error::io(&e, &self.recovery))?;
        let mut copied = lock(&document.copied);
        for (index, source) in sources.iter().enumerate().skip(*copied) {
            disk::write_own(&self.source_file(&document.snapshot, index), &source.bytes)?;
            *copied = index + 1;
        }
        disk::write_own(&self.snapshot_file(&document.snapshot), &serde_json::to_vec(&info).map_err(Error::unknown)?)?;
        Ok(())
    }

    /// For a document that went back to what is on disk.
    pub fn discard_snapshot(&self, id: &str) -> Result<()> {
        let document = self.get(id)?;
        let _writing = lock(&document.writing);
        lock(&document.state).saves += 1;
        self.remove_snapshot(&document);
        Ok(())
    }

    fn snapshot_file(&self, key: &str) -> PathBuf {
        self.recovery.join(format!("{key}.json"))
    }

    fn source_file(&self, key: &str, index: usize) -> PathBuf {
        self.recovery.join(format!("{key}_{index}.bin"))
    }

    fn remove_snapshot(&self, document: &Document) {
        let mut copied = lock(&document.copied);
        self.remove_copy(&document.snapshot);
        *copied = 0;
    }

    /// The description goes first: content without one is never offered.
    fn remove_copy(&self, key: &str) {
        let _ = std::fs::remove_file(self.snapshot_file(key));
        for index in 0.. {
            if std::fs::remove_file(self.source_file(key, index)).is_err() {
                break;
            }
        }
    }

    fn snapshot_info(&self, key: &str) -> Option<SnapshotInfo> {
        serde_json::from_slice(&std::fs::read(self.snapshot_file(key)).ok()?).ok()
    }

    /// Copies that belong to no open document, the newest first.
    pub fn recoveries(&self) -> Vec<Recovery> {
        let used: HashSet<String> = self.all().iter().map(|d| d.snapshot.clone()).collect();
        let files = std::fs::read_dir(&self.recovery).into_iter().flatten().flatten().map(|e| e.path());
        let keys = files.filter(|p| extension(p) == "json").filter_map(|p| Some(p.file_stem()?.to_string_lossy().into_owned()));
        let mut found: Vec<Recovery> = keys
            .filter(|key| !used.contains(key) && self.source_file(key, 0).exists())
            .filter_map(|key| {
                let info = self.snapshot_info(&key)?;
                let name = info.path.as_deref().map_or(info.title, name);
                Some(Recovery { key, path: info.path, name, saved_at: info.saved_at })
            })
            .collect();
        found.sort_by_key(|r| std::cmp::Reverse(r.saved_at));
        found
    }

    /// Without the password of one of its files it says which file asks for it.
    pub fn open_recovery(&self, key: &str, passwords: &[String]) -> Result<Opened> {
        let key = known_key(key)?;
        if let Some(open) = self.all().iter().find(|d| d.snapshot == key) {
            return Err(Error::already_open(&open.id));
        }
        let info = self.snapshot_info(key).ok_or(Code::NotFound)?;
        let mut sources = Vec::new();
        for (index, title) in info.sources.iter().enumerate() {
            let (bytes, _) = disk::read(&self.source_file(key, index))?;
            let tries = std::iter::once(None).chain(passwords.iter().map(|p| Some(p.clone())));
            let mut opened = Err(Error::new(Code::PasswordProtected, title));
            for password in tries {
                match Source::open(&self.desk, title, bytes.clone(), password) {
                    Err(pdf::Error::Password) => {}
                    other => {
                        opened = other.map_err(Error::from);
                        break;
                    }
                }
            }
            sources.push(Arc::new(opened?));
        }
        // If the file is already open in another tab, this becomes a separate copy.
        let path = info.path.map(|p| (disk::identity(&p), p)).filter(|(identity, _)| self.owner(identity, "").is_none());
        let state = match path {
            Some((identity, path)) => State { path: Some(path), identity, stamp: info.stamp, ..State::default() },
            None => State { title: info.title, ..State::default() },
        };
        let (session, relock) = Session::restore(&self.desk, sources, &info.plan)?;
        self.register(session, state, Some(key.to_string()), relock)
    }

    pub fn discard_recovery(&self, key: &str) -> Result<()> {
        self.remove_copy(known_key(key)?);
        Ok(())
    }

    /// Files that changed since the last call. Looks at date and size, and reads
    /// a file only when they differ. No lock is held while the disk answers.
    pub fn changes(&self) -> Vec<Change> {
        self.all().iter().filter_map(|d| Some(Change { id: d.id.clone(), kind: d.change()? })).collect()
    }
}

struct Taken<'a>(&'a Mutex<HashSet<String>>, String);

impl<'a> Taken<'a> {
    fn new(all: &'a Mutex<HashSet<String>>, identity: &str) -> Option<Self> {
        lock(all).insert(identity.to_string()).then(|| Taken(all, identity.to_string()))
    }
}

impl Drop for Taken<'_> {
    fn drop(&mut self) {
        lock(self.0).remove(&self.1);
    }
}

/// Keys come from the interface and name files, so only our own are accepted.
fn known_key(key: &str) -> Result<&str> {
    let valid = !key.is_empty() && key.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    valid.then_some(key).ok_or_else(|| Code::NotFound.into())
}

impl Document {
    fn change(&self) -> Option<ChangeKind> {
        // Prooflight itself is writing the file.
        let writing = self.writing.try_lock().ok()?;
        let (path, stamp, told, saves) = {
            let state = lock(&self.state);
            (state.path.clone()?, state.stamp?, state.told, state.saves)
        };
        drop(writing);
        let (now, kind) = match std::fs::metadata(&path) {
            Ok(meta) if stamp.looks_like(&meta) => (None, None),
            Ok(meta) if matches!(told, Some(Told::Changed(s)) if s.looks_like(&meta)) => return None,
            Ok(_) => {
                // Busy: the other program is still writing. Look again later.
                let (_, current) = disk::read(&path).ok()?;
                if current.same_content(&stamp) {
                    let mut state = lock(&self.state);
                    if state.saves == saves {
                        state.stamp = Some(current);
                        state.told = None;
                    }
                    return None;
                }
                (Some(Told::Changed(current)), Some(ChangeKind::Changed))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Many programs delete and create when saving, so it has to be missing twice.
                let times = if let Some(Told::Missing { times }) = told { times + 1 } else { 1 };
                (Some(Told::Missing { times }), (times == 2).then_some(ChangeKind::Removed))
            }
            Err(_) => return None,
        };
        let mut state = lock(&self.state);
        if state.saves != saves {
            return None;
        }
        state.told = now;
        kind
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    /// The processes that read and write are the app, because a test is not. `PROOFLIGHT_EXE` is another build of it.
    fn store(folder: &Folder) -> Option<Store> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let given = std::env::var_os("PROOFLIGHT_EXE").map(PathBuf::from);
        let must = given.is_some();
        let desk = Desk { program: given.unwrap_or_else(|| root.join("target/debug/prooflight.exe")), pdfium: root.join("pdfium/pdfium.dll") };
        if !desk.program.exists() {
            assert!(!must, "PROOFLIGHT_EXE is not there");
            println!("not proved: build the app first");
            return None;
        }
        Some(Store::new(desk, folder.0.join("recovery")))
    }

    /// Two pages without anything on them.
    fn file() -> Vec<u8> {
        let objects = [
            "<</Type/Catalog/Pages 2 0 R>>",
            "<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]/MediaBox[0 0 300 400]/Resources<<>>>>",
            "<</Type/Page/Parent 2 0 R>>",
            "<</Type/Page/Parent 2 0 R>>",
        ];
        let mut out = "%PDF-1.7\n".to_string();
        let mut table = String::from("0000000000 65535 f \n");
        for (n, object) in objects.iter().enumerate() {
            table += &format!("{:010} 00000 n \n", out.len());
            out += &format!("{} 0 obj\n{object}\nendobj\n", n + 1);
        }
        let start = out.len();
        out += &format!("xref\n0 5\n{table}trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n{start}\n%%EOF\n");
        out.into_bytes()
    }

    fn turn() -> Edit {
        serde_json::from_value(serde_json::json!({ "do": "turn", "sheets": [1], "by": 90 })).unwrap()
    }

    #[test]
    fn a_file_is_opened_changed_saved_and_watched() {
        let dir = Folder::new();
        let Some(store) = store(&dir) else { return };
        let path = dir.file("a.pdf", &file());
        let open = store.open(&path, None).unwrap();
        assert!(!open.view.dirty);
        assert_eq!(store.open(&path, None).unwrap_err().code, Code::AlreadyOpen);
        let copy = dir.0.join("copy.pdf");
        store.save(&open.id, &copy, false).unwrap();
        assert_eq!(std::fs::read(&copy).unwrap(), file(), "without changes it is the same file");
        let view = store.edit(&open.id, turn(), false).unwrap();
        assert!(view.dirty);
        let saved = store.save(&open.id, &copy, false).unwrap();
        assert_eq!(saved.revision, view.revision);
        assert!(std::fs::read(&copy).unwrap().starts_with(&file()), "turning is appended");
        assert!(store.changes().is_empty());
        std::fs::write(&copy, file()).unwrap();
        assert_eq!(store.changes(), [Change { id: open.id.clone(), kind: ChangeKind::Changed }]);
        assert_eq!(store.save(&open.id, &copy, false).unwrap_err().code, Code::ChangedOnDisk);
        assert!(!store.reload(&open.id, None).unwrap().view.dirty);
        assert_eq!(store.save(&open.id, &copy, true).unwrap_err().code, Code::Closed);
        let other = dir.file("no.pdf", b"text");
        assert_eq!(store.open(&other, None).unwrap_err().code, Code::NotPdf);
    }

    #[test]
    fn a_locked_file_is_not_saved_and_stays_dirty() {
        let dir = Folder::new();
        let Some(store) = store(&dir) else { return };
        let path = dir.file("b.pdf", &file());
        let id = store.open(&path, None).unwrap().id;
        store.edit(&id, turn(), false).unwrap();
        let held = crate::disk::tests::lock(&path);
        assert_eq!(store.save(&id, &path, false).unwrap_err().code, Code::InUse);
        drop(held);
        assert_eq!(std::fs::read(&path).unwrap(), file());
        store.save(&id, &path, false).unwrap();
        assert_eq!(dir.names(), ["b.pdf"]);
    }

    #[test]
    fn a_copy_brings_back_what_was_not_saved() {
        let dir = Folder::new();
        let Some(first) = store(&dir) else { return };
        let id = first.open(&dir.file("a.pdf", &file()), None).unwrap().id;
        let added = first.add(&id, &dir.file("other.pdf", &file()), None).unwrap();
        let join = serde_json::json!({ "do": "insert", "source": added.source, "to": 0 });
        let pages = first.edit(&id, serde_json::from_value(join).unwrap(), false).unwrap().sheets.unwrap().len();
        first.snapshot(&id, first.saves(&id).unwrap(), "a").unwrap();
        assert!(first.recoveries().is_empty());
        let next = store(&dir).unwrap();
        let [found] = &next.recoveries()[..] else { panic!("no copy") };
        let back = next.open_recovery(&found.key, &[]).unwrap();
        assert!(back.recovered && back.view.dirty);
        assert_eq!(back.view.sheets.unwrap().len(), pages);
        next.save(&back.id, &dir.0.join("d.pdf"), false).unwrap();
        next.close(&back.id);
        assert!(next.recoveries().is_empty());
        assert_eq!(std::fs::read_dir(dir.0.join("recovery")).unwrap().count(), 0);
        assert_eq!(next.open_recovery("../x", &[]).unwrap_err().code, Code::NotFound);
    }
}
