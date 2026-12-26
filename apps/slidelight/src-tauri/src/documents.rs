//! The open decks and their files. No Tauri here, so tests can use all of it.
//!
//! After Doclight's `documents.rs`. The difference is that a deck lives here whole, so
//! saving and the recovery copy need nothing from the page: both call `Session::bytes`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use pptx::{Carried, Changed, Clip, Composition, Edit, Fitted, LayoutView, Media, Session, ShapeKey, ShapeView, Theme};
use serde::{Deserialize, Serialize};

use crate::disk::{self, Access, Stamp};
use crate::error::{Code, Error, Result};
use crate::reels::{self, Place, Reel};

const TYPES: [&str; 4] = ["pptx", "pptm", "ppsx", "potx"];

fn extension(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}

/// The type of a file, when it is one of ours.
fn kind_of(path: &Path) -> Result<String> {
    let extension = extension(path);
    match extension.as_str() {
        "ppt" | "pps" | "pot" => Err(Code::LegacyFormat.into()),
        e if TYPES.contains(&e) => Ok(extension),
        _ => Err(Error::new(Code::UnsupportedFormat, extension)),
    }
}

pub fn name(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

#[derive(Debug, Default, Serialize)]
pub struct Lacks {
    pub fonts: Vec<String>,
    /// Slides with something that is not drawn, and its kinds. `slide` is one that cannot be drawn at all.
    pub objects: Vec<(u32, Vec<String>)>,
    /// Slides with something that is drawn simpler than PowerPoint does, and its kinds.
    pub simpler: Vec<(u32, Vec<String>)>,
}

/// Mirrors `ReelAt` in `backend.ts`.
#[derive(Debug, PartialEq, Serialize)]
pub struct ReelAt {
    pub slide: u32,
    pub id: u32,
    pub nth: usize,
    pub video: bool,
    pub state: ReelState,
    /// Where the page asks for it.
    pub url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReelState {
    /// It is there. Whether it can be played, only the page knows.
    There,
    /// Of a type that is not played.
    Type,
    Missing,
    /// Linked from the network or from the internet, and not looked at.
    Away,
}

/// Before the address of a linked one, which no part can have in its name.
const LINKED: &str = ":";

/// Mirrors `Opened` in `backend.ts`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub id: String,
    pub path: Option<PathBuf>,
    pub name: String,
    /// Extension it can be saved with.
    pub kind: String,
    pub access: Access,
    pub recovered: bool,
    /// Written here, so it has a script.
    pub scripted: bool,
    /// Of new texts, for their spelling.
    pub language: String,
    /// Slide size in pixels.
    pub size: (f64, f64),
    pub deck: Changed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Saved {
    pub path: PathBuf,
    pub name: String,
    pub revision: u64,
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

/// What a recovery copy keeps next to the deck, in `<key>.json`.
#[derive(Debug, Serialize, Deserialize)]
struct SnapshotInfo {
    kind: String,
    path: Option<PathBuf>,
    title: String,
    saved_at: u64,
    /// Of the file on disk, to notice later that it changed meanwhile.
    stamp: Option<Stamp>,
}

#[derive(Default)]
struct State {
    path: Option<PathBuf>,
    /// `disk::identity` of the path.
    identity: String,
    /// The file as the deck knows it.
    stamp: Option<Stamp>,
    /// The last change of the file already told to the interface.
    told: Option<Told>,
    closed: bool,
    /// Grows with each save, so that a copy asked for before is dropped.
    saves: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Told {
    Changed(Stamp),
    Missing { times: u32 },
}

struct Document {
    id: String,
    kind: String,
    session: Mutex<Session>,
    /// Name of its recovery copy. A recovered deck keeps the one it came from.
    snapshot: String,
    state: Mutex<State>,
    /// Held while writing the file or the copy.
    writing: Mutex<()>,
    /// The linked videos and sounds that were found, which are the only files that the page can ask for.
    linked: Mutex<HashMap<String, PathBuf>>,
    /// Those that are open, by their part or their link.
    playing: Mutex<HashMap<String, Reel>>,
}

pub struct Store {
    documents: Mutex<HashMap<String, Arc<Document>>>,
    /// Files being written, so that two decks never go to the same one at once.
    taken: Mutex<HashSet<String>>,
    recovery: PathBuf,
    run: String,
    next: AtomicU64,
    /// The last thing copied in any deck, by the key that it has on the clipboard of Windows.
    clip: Mutex<Option<(String, Arc<Clip>)>>,
    /// The same for whole slides. Apart, because words of a script are copied with their pictures and with their slides.
    slides: Mutex<Option<(String, Arc<Carried>)>>,
}

/// A change that panics is undone by the session or never reached it, so the data stays usable.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Address of the pictures of a deck.
/// The layouts of a deck drawn, and the one a slide has.
pub type Layouts = (Vec<(LayoutView, String)>, Option<String>);

fn base(id: &str) -> String {
    format!("http://{}.localhost/{id}/", crate::media::SCHEME)
}

impl Store {
    pub fn new(recovery: PathBuf) -> Store {
        // Never repeats, so that copies and addresses of two runs don't mix.
        let run = format!("{:x}", disk::now());
        disk::clean_own(&recovery);
        Store { documents: Mutex::default(), taken: Mutex::default(), recovery, run, next: AtomicU64::new(1), clip: Mutex::default(), slides: Mutex::default() }
    }

    fn get(&self, id: &str) -> Result<Arc<Document>> {
        lock(&self.documents).get(id).cloned().ok_or_else(|| Code::Closed.into())
    }

    fn all(&self) -> Vec<Arc<Document>> {
        lock(&self.documents).values().cloned().collect()
    }

    /// The open deck that has this file, other than `except`.
    fn owner(&self, identity: &str, except: &str) -> Option<String> {
        let has = |d: &&Arc<Document>| d.id != except && lock(&d.state).identity == identity;
        lock(&self.documents).values().find(has).map(|d| d.id.clone())
    }

    pub fn new_deck(&self, language: &str) -> Result<Opened> {
        self.register("pptx".into(), Session::new(language)?, State::default(), None)
    }

    pub fn open(&self, path: &Path) -> Result<Opened> {
        let kind = kind_of(path)?;
        let identity = disk::identity(path);
        if let Some(id) = self.owner(&identity, "") {
            return Err(Error::already_open(&id));
        }
        let (bytes, stamp) = disk::read(path)?;
        let state = State { path: Some(path.to_path_buf()), identity, stamp: Some(stamp), ..State::default() };
        self.register(kind, session(bytes)?, state, None)
    }

    /// Reads the file again, as another deck so that its addresses don't repeat.
    /// The old one closes only if that worked.
    pub fn reload(&self, id: &str) -> Result<Opened> {
        let (path, identity) = {
            let document = self.get(id)?;
            let state = lock(&document.state);
            (state.path.clone().ok_or(Code::NotFound)?, state.identity.clone())
        };
        let (bytes, stamp) = disk::read(&path)?;
        let state = State { path: Some(path.clone()), identity, stamp: Some(stamp), ..State::default() };
        let opened = self.register(kind_of(&path)?, session(bytes)?, state, None)?;
        self.close(id);
        Ok(opened)
    }

    fn register(&self, kind: String, mut session: Session, state: State, snapshot: Option<String>) -> Result<Opened> {
        let id = format!("{}-{}", self.run, self.next.fetch_add(1, Ordering::Relaxed));
        let path = state.path.clone();
        let deck = session.everything()?;
        let (w, h) = session.deck().size()?;
        let opened = Opened {
            id: id.clone(),
            name: path.as_deref().map(name).unwrap_or_default(),
            kind: kind.clone(),
            access: path.as_deref().filter(|p| p.exists()).map_or(Access::Write, disk::access),
            path,
            recovered: snapshot.is_some(),
            scripted: session.scripted(),
            language: session.deck().language(),
            size: (w as f64 / 9525.0, h as f64 / 9525.0),
            deck,
        };
        let document = Document {
            snapshot: snapshot.unwrap_or_else(|| id.clone()),
            id: id.clone(),
            kind,
            session: Mutex::new(session),
            state: Mutex::new(state),
            writing: Mutex::new(()),
            linked: Mutex::default(),
            playing: Mutex::default(),
        };
        lock(&self.documents).insert(id, Arc::new(document));
        Ok(opened)
    }

    // The deck itself.

    pub fn edit(&self, id: &str, edit: Edit, merge: bool, before: Option<String>, after: Option<String>) -> Result<Changed> {
        let document = self.get(id)?;
        let mut session = lock(&document.session);
        if let Edit::Paste { clip, .. } = &edit {
            if let Some(held) = self.held(clip) {
                session.offer(clip, held, &[]);
            }
        }
        if let Edit::PasteSlides { clip, .. } = &edit {
            let held = lock(&self.slides).as_ref().filter(|c| c.0 == *clip).map(|c| c.1.clone());
            if let Some(held) = held {
                session.offer_slides(clip, held);
            }
        }
        Ok(session.apply(edit, merge, before, after)?)
    }

    fn held(&self, key: &str) -> Option<Arc<Clip>> {
        lock(&self.clip).as_ref().filter(|c| c.0 == key).map(|c| c.1.clone())
    }

    /// Shapes of a slide, or pictures of the script by their lines.
    pub fn copy(&self, id: &str, key: String, slide: Option<u32>, shapes: &[ShapeKey], lines: &[u32]) -> Result<()> {
        let document = self.get(id)?;
        let mut session = lock(&document.session);
        let clip = match slide {
            Some(slide) => session.take(slide, shapes)?,
            None => session.take_lines(lines)?,
        };
        *lock(&self.clip) = Some((key, Arc::new(clip)));
        Ok(())
    }

    /// Whole slides, for this deck or another.
    pub fn carry(&self, id: &str, key: String, slides: &[u32]) -> Result<()> {
        let carried = lock(&self.get(id)?.session).carry(slides)?;
        *lock(&self.slides) = Some((key, Arc::new(carried)));
        Ok(())
    }

    /// Pictures copied in another script, for lines that this one is about to have. Answers the ones there are.
    pub fn adopt(&self, id: &str, key: &str, lines: &[(u32, u32)]) -> Result<Vec<u32>> {
        let document = self.get(id)?;
        let Some(clip) = self.held(key) else { return Ok(Vec::new()) };
        let here = lock(&document.session).offer(key, clip, lines);
        Ok(here)
    }

    pub fn undo(&self, id: &str) -> Result<Option<Changed>> {
        Ok(lock(&self.get(id)?.session).undo()?)
    }

    pub fn redo(&self, id: &str) -> Result<Option<Changed>> {
        Ok(lock(&self.get(id)?.session).redo()?)
    }

    pub fn fit(&self, id: &str, slide: u32, rev: u64, texts: &[Fitted]) -> Result<bool> {
        Ok(lock(&self.get(id)?.session).fit(slide, rev, texts)?)
    }

    pub fn render(&self, id: &str, slides: &[u32]) -> Result<Vec<String>> {
        let document = self.get(id)?;
        let session = lock(&document.session);
        slides.iter().map(|&s| Ok(session.render(s, &base(id))?)).collect()
    }

    pub fn previews(&self, id: &str, slide: u32) -> Result<Vec<(Composition, String)>> {
        Ok(lock(&self.get(id)?.session).previews(slide, &base(id))?)
    }

    pub fn stash(&self, id: &str, media: Media) -> Result<u64> {
        Ok(lock(&self.get(id)?.session).stash(media))
    }

    pub fn theme(&self, id: &str) -> Result<Theme> {
        Ok(lock(&self.get(id)?.session).theme()?)
    }

    pub fn looks(&self, id: &str, slide: u32) -> Result<Vec<(&'static str, Theme, String)>> {
        Ok(lock(&self.get(id)?.session).looks(slide, &base(id))?)
    }

    pub fn layouts(&self, id: &str, slide: u32, with: bool) -> Result<Layouts> {
        Ok(lock(&self.get(id)?.session).layouts(slide, with, &base(id))?)
    }

    pub fn shapes(&self, id: &str, slide: u32) -> Result<Vec<ShapeView>> {
        Ok(lock(&self.get(id)?.session).shapes(slide)?)
    }

    pub fn texts(&self, id: &str, slides: &[u32]) -> Result<Vec<Vec<pptx::TextAt>>> {
        let deck = self.get(id)?;
        let session = lock(&deck.session);
        slides.iter().map(|&slide| Ok(session.texts(slide)?)).collect()
    }

    pub fn styles(&self, id: &str, slides: &[u32]) -> Result<Vec<pptx::Styles>> {
        let deck = self.get(id)?;
        let session = lock(&deck.session);
        slides.iter().map(|&slide| Ok(session.styles(slide)?)).collect()
    }

    pub fn read(&self, id: &str, slides: &[u32]) -> Result<Vec<pptx::Read>> {
        let deck = self.get(id)?;
        let session = lock(&deck.session);
        slides.iter().map(|&slide| Ok(session.read(slide)?)).collect()
    }

    pub fn preview(&self, id: &str, slide: u32, edit: Edit) -> Result<String> {
        Ok(lock(&self.get(id)?.session).preview(slide, edit, &base(id))?)
    }

    /// Slide by slide, so that nobody waits for all of them.
    pub fn lacks(&self, id: &str) -> Result<Lacks> {
        let mut all = Lacks::default();
        for index in 0.. {
            let document = self.get(id)?;
            let (slide, found) = {
                let session = lock(&document.session);
                let Some(slide) = session.slide_at(index)? else { break };
                (slide, session.deck().lacks(index).unwrap_or_else(|_| pptx::Lacks { objects: vec!["slide".into()], ..Default::default() }))
            };
            if !found.objects.is_empty() {
                all.objects.push((slide, found.objects));
            }
            if !found.simpler.is_empty() {
                all.simpler.push((slide, found.simpler));
            }
            all.fonts.extend(found.fonts);
        }
        all.fonts.sort();
        all.fonts.dedup();
        Ok(all)
    }

    pub fn media(&self, id: &str, part: &str) -> Option<(Vec<u8>, String)> {
        lock(&self.get(id).ok()?.session).deck().media(part)
    }

    pub fn remarks(&self, id: &str) -> Result<Vec<(u32, Vec<pptx::Remark>)>> {
        Ok(lock(&self.get(id)?.session).deck().remarks()?)
    }

    /// Slide by slide, as `lacks`.
    pub fn reels(&self, id: &str) -> Result<Vec<ReelAt>> {
        let mut all = Vec::new();
        for index in 0.. {
            let document = self.get(id)?;
            let (slide, found, there) = {
                let session = lock(&document.session);
                let Some(slide) = session.slide_at(index)? else { break };
                let found = session.deck().reels(index).unwrap_or_default();
                let there: Vec<bool> = found.iter().map(|r| r.part.as_deref().is_some_and(|p| session.deck().stream(p).is_ok())).collect();
                (slide, found, there)
            };
            let beside = lock(&document.state).path.as_deref().and_then(Path::parent).map(Path::to_path_buf);
            for (reel, there) in found.into_iter().zip(there) {
                let key = match (&reel.part, &reel.link) {
                    (Some(part), _) => part.clone(),
                    (None, Some(link)) => format!("{LINKED}{link}"),
                    (None, None) => String::new(),
                };
                let place = reel.link.as_deref().filter(|_| reel.part.is_none()).map(|link| reels::locate(link, beside.as_deref()));
                let state = match place {
                    Some(Place::Away) => ReelState::Away,
                    Some(Place::Missing) => ReelState::Missing,
                    None if !there => ReelState::Missing,
                    _ if reels::mime(&key).is_none() => ReelState::Type,
                    Some(Place::Here(path)) => {
                        lock(&document.linked).insert(key.clone(), path);
                        ReelState::There
                    }
                    None => ReelState::There,
                };
                let url = (state == ReelState::There).then(|| format!("{}{}", base(id), crate::media::percent_encode(&key)));
                all.push(ReelAt { slide, id: reel.id, nth: reel.nth, video: reel.video, state, url });
            }
        }
        Ok(all)
    }

    /// A video or a sound, to be read by pieces.
    pub fn reel(&self, id: &str, key: &str) -> Option<Reel> {
        let document = self.get(id).ok()?;
        if let Some(reel) = lock(&document.playing).get(key) {
            return Some(reel.clone());
        }
        let reel = if key.starts_with(LINKED) {
            Reel::open(lock(&document.linked).get(key)?).ok()?
        } else {
            let stream = lock(&document.session).deck().stream(key).ok()?;
            Reel::of(stream, &self.recovery.with_file_name("playing")).ok()?
        };
        // Two may have come at once, and one copy is enough.
        let mut playing = lock(&document.playing);
        Some(playing.entry(key.to_string()).or_insert(reel).clone())
    }

    // Its file.

    pub fn save(&self, id: &str, path: &Path, overwrite: bool) -> Result<Saved> {
        let document = self.get(id)?;
        if kind_of(path)? != document.kind {
            // The type is also written inside, and PowerPoint refuses a file that disagrees.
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
        let (bytes, revision) = {
            let session = lock(&document.session);
            (session.bytes()?, session.revision())
        };
        crate::trouble::slow_disk();
        let stamp = disk::write(path, &bytes)?;
        crate::trouble::bad_disk(path);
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
        self.remove_snapshot(&document.snapshot);
        Ok(Saved { path: path.to_path_buf(), name: name(path), revision })
    }

    pub fn close(&self, id: &str) {
        let Some(document) = lock(&self.documents).remove(id) else { return };
        lock(&document.state).closed = true;
        let _writing = lock(&document.writing);
        self.remove_snapshot(&document.snapshot);
    }

    /// The page that had the decks is gone. Their copies stay, for the next one to offer them.
    pub fn abandon(&self) {
        for document in std::mem::take(&mut *lock(&self.documents)).into_values() {
            lock(&document.state).closed = true;
        }
    }

    pub fn close_all(&self) {
        self.all().iter().for_each(|d| self.close(&d.id));
    }

    /// Call when the request arrives, and pass the result to `snapshot`.
    pub fn saves(&self, id: &str) -> Result<u64> {
        Ok(lock(&self.get(id)?.state).saves)
    }

    pub fn snapshot(&self, id: &str, saves: u64, title: &str) -> Result<()> {
        let document = self.get(id)?;
        let bytes = lock(&document.session).bytes()?;
        let _writing = lock(&document.writing);
        let info = {
            let state = lock(&document.state);
            if state.closed || state.saves != saves {
                return Ok(());
            }
            SnapshotInfo { kind: document.kind.clone(), path: state.path.clone(), title: title.to_string(), saved_at: disk::now(), stamp: state.stamp }
        };
        std::fs::create_dir_all(&self.recovery).map_err(|e| Error::io(&e, &self.recovery))?;
        disk::write_own(&self.snapshot_file(&document.snapshot, "bin"), &bytes)?;
        disk::write_own(&self.snapshot_file(&document.snapshot, "json"), &serde_json::to_vec(&info).map_err(Error::unknown)?)?;
        Ok(())
    }

    /// For a deck that went back to what is on disk.
    pub fn discard_snapshot(&self, id: &str) -> Result<()> {
        let document = self.get(id)?;
        let _writing = lock(&document.writing);
        lock(&document.state).saves += 1;
        self.remove_snapshot(&document.snapshot);
        Ok(())
    }

    fn snapshot_file(&self, key: &str, extension: &str) -> PathBuf {
        self.recovery.join(format!("{key}.{extension}"))
    }

    /// The description goes first: content without one is never offered.
    fn remove_snapshot(&self, key: &str) {
        let _ = std::fs::remove_file(self.snapshot_file(key, "json"));
        let _ = std::fs::remove_file(self.snapshot_file(key, "bin"));
    }

    fn snapshot_info(&self, key: &str) -> Option<SnapshotInfo> {
        serde_json::from_slice(&std::fs::read(self.snapshot_file(key, "json")).ok()?).ok()
    }

    /// Copies that belong to no open deck, the newest first.
    pub fn recoveries(&self) -> Vec<Recovery> {
        let used: HashSet<String> = self.all().iter().map(|d| d.snapshot.clone()).collect();
        let files = std::fs::read_dir(&self.recovery).into_iter().flatten().flatten().map(|e| e.path());
        let keys = files.filter(|p| extension(p) == "json").filter_map(|p| Some(p.file_stem()?.to_string_lossy().into_owned()));
        let mut found: Vec<Recovery> = keys
            .filter(|key| !used.contains(key) && self.snapshot_file(key, "bin").exists())
            .filter_map(|key| {
                let info = self.snapshot_info(&key)?;
                let name = info.path.as_deref().map_or(info.title, name);
                Some(Recovery { key, path: info.path, name, saved_at: info.saved_at })
            })
            .collect();
        found.sort_by_key(|r| std::cmp::Reverse(r.saved_at));
        found
    }

    pub fn open_recovery(&self, key: &str) -> Result<Opened> {
        let key = known_key(key)?;
        if let Some(open) = self.all().iter().find(|d| d.snapshot == key) {
            return Err(Error::already_open(&open.id));
        }
        let info = self.snapshot_info(key).ok_or(Code::NotFound)?;
        let (bytes, _) = disk::read(&self.snapshot_file(key, "bin"))?;
        // If the file is already open in another tab, this becomes a separate copy.
        let path = info.path.map(|p| (disk::identity(&p), p)).filter(|(identity, _)| self.owner(identity, "").is_none());
        let state = match path {
            Some((identity, path)) => State { path: Some(path), identity, stamp: info.stamp, ..State::default() },
            None => State::default(),
        };
        let mut session = session(bytes)?;
        session.mark_unsaved();
        self.register(info.kind, session, state, Some(key.to_string()))
    }

    pub fn discard_recovery(&self, key: &str) -> Result<()> {
        self.remove_snapshot(known_key(key)?);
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

fn session(bytes: Vec<u8>) -> Result<Session> {
    let packaged = bytes.starts_with(b"PK");
    let mut session = Session::open(bytes).map_err(|e| match e {
        // It starts like a package but cannot be read as one.
        pptx::Error::NotDocx if packaged => Error::new(Code::Damaged, e),
        // A package of something else, as a document of Word.
        pptx::Error::Invalid(_) => Error::new(Code::NotPptx, e),
        e => e.into(),
    })?;
    let now = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    session.set_today([now.wYear, now.wMonth, now.wDay]);
    Ok(session)
}

/// Keys come from the interface and name files, so only our own are accepted.
fn known_key(key: &str) -> Result<&str> {
    let valid = !key.is_empty() && key.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    valid.then_some(key).ok_or_else(|| Code::NotFound.into())
}

impl Document {
    fn change(&self) -> Option<ChangeKind> {
        // Slidelight itself is writing the file.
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

    fn title(slide: u32, text: &str) -> Edit {
        let json = serde_json::json!({ "type": "script", "slides": [{ "id": slide, "title": [{ "text": text }], "lines": [], "notes": "" }] });
        serde_json::from_value(json).unwrap()
    }

    fn imported() -> Vec<u8> {
        std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../crates/pptx/tests/fixtures/06-media.pptx")).unwrap()
    }

    #[test]
    fn a_new_deck_is_saved_opened_and_watched() {
        let dir = Folder::new();
        let store = Store::new(dir.0.join("recovery"));
        let deck = store.new_deck("es-ES").unwrap();
        assert!(deck.scripted && !deck.deck.dirty && deck.size == (1280.0, 720.0));
        let changed = store.edit(&deck.id, title(256, "Hola"), false, None, None).unwrap();
        assert!(changed.dirty);
        let path = dir.0.join("a.pptx");
        let saved = store.save(&deck.id, &path, false).unwrap();
        assert_eq!(saved.revision, changed.revision);
        assert_eq!(store.save(&deck.id, &dir.0.join("a.pptm"), false).unwrap_err().code, Code::UnsupportedFormat);
        assert_eq!(store.open(&path).unwrap_err().code, Code::AlreadyOpen);
        assert!(store.changes().is_empty());
        std::fs::write(&path, imported()).unwrap();
        assert_eq!(store.changes(), [Change { id: deck.id.clone(), kind: ChangeKind::Changed }]);
        assert_eq!(store.save(&deck.id, &path, false).unwrap_err().code, Code::ChangedOnDisk);
        let again = store.reload(&deck.id).unwrap();
        assert!(!again.scripted);
        assert_eq!(store.save(&deck.id, &path, true).unwrap_err().code, Code::Closed);
    }

    #[test]
    fn two_decks_saved_at_once_never_share_a_file() {
        let dir = Folder::new();
        let store = Store::new(dir.0.join("recovery"));
        let path = dir.0.join("same.pptx");
        for _ in 0..20 {
            let _ = std::fs::remove_file(&path);
            let ids = ["Uno", "Dos"].map(|text| {
                let id = store.new_deck("es-ES").unwrap().id;
                store.edit(&id, title(256, text), false, None, None).unwrap();
                id
            });
            let done = std::thread::scope(|s| ids.each_ref().map(|id| s.spawn(|| store.save(id, &path, false).is_ok())).map(|t| t.join().unwrap()));
            assert_eq!(done.iter().filter(|&&ok| ok).count(), 1, "{done:?}");
            ids.iter().for_each(|id| store.close(id));
        }
        assert_eq!(dir.names(), ["same.pptx"]);
    }

    #[test]
    fn a_locked_file_is_not_saved_and_stays_dirty() {
        let dir = Folder::new();
        let store = Store::new(dir.0.join("recovery"));
        let path = dir.file("b.pptx", &imported());
        let id = store.open(&path).unwrap().id;
        let edit = serde_json::from_value(serde_json::json!({ "type": "notes", "slide": 256, "text": "Nota" })).unwrap();
        store.edit(&id, edit, false, None, None).unwrap();
        let held = crate::disk::tests::lock(&path);
        assert_eq!(store.save(&id, &path, false).unwrap_err().code, Code::InUse);
        drop(held);
        assert_eq!(std::fs::read(&path).unwrap(), imported());
        assert!(lock(&store.get(&id).unwrap().session).everything().unwrap().dirty);
        store.save(&id, &path, false).unwrap();
        assert_eq!(dir.names(), ["b.pptx"]);
    }

    #[test]
    fn an_untouched_file_is_saved_as_it_was() {
        let dir = Folder::new();
        let store = Store::new(dir.0.join("recovery"));
        let bytes = imported();
        let id = store.open(&dir.file("b.pptx", &bytes)).unwrap().id;
        store.save(&id, &dir.0.join("c.pptx"), false).unwrap();
        assert_eq!(std::fs::read(dir.0.join("c.pptx")).unwrap(), pptx::Session::open(bytes).unwrap().bytes().unwrap());
        assert!(store.media(&id, "ppt/slides/slide1.xml").is_none());
        assert!(store.media(&id, "ppt/media/none.png").is_none());
    }

    #[test]
    fn a_copy_brings_back_what_was_not_saved() {
        let dir = Folder::new();
        let recovery = dir.0.join("recovery");
        let store = Store::new(recovery.clone());
        let id = store.new_deck("es-ES").unwrap().id;
        store.edit(&id, title(256, "Sin guardar"), false, None, None).unwrap();
        store.snapshot(&id, store.saves(&id).unwrap(), "Sin guardar").unwrap();
        assert!(store.recoveries().is_empty());
        let next = Store::new(recovery);
        let [found] = &next.recoveries()[..] else { panic!("no copy") };
        assert_eq!(found.name, "Sin guardar");
        let back = next.open_recovery(&found.key).unwrap();
        assert!(back.recovered && back.scripted && back.deck.dirty);
        assert_eq!(back.deck.slides[0].reading.title[0].text, "Sin guardar");
        next.save(&back.id, &dir.0.join("d.pptx"), false).unwrap();
        next.close(&back.id);
        assert!(next.recoveries().is_empty());
        assert_eq!(next.open_recovery("../x").unwrap_err().code, Code::NotFound);
    }

    #[test]
    fn what_is_not_a_deck_says_why() {
        let dir = Folder::new();
        let store = Store::new(dir.0.join("recovery"));
        for (name, bytes, code) in [
            ("a.ppt", &b"x"[..], Code::LegacyFormat),
            ("a.docx", b"x", Code::UnsupportedFormat),
            ("a.pptx", b"x", Code::NotPptx),
            ("b.pptx", b"PK\x03\x04", Code::Damaged),
        ] {
            assert_eq!(store.open(&dir.file(name, bytes)).unwrap_err().code, code, "{name}");
        }
        assert_eq!(store.open(&dir.0.join("none.pptx")).unwrap_err().code, Code::NotFound);
    }
}
