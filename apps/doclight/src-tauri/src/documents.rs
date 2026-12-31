//! The open documents. No Tauri here, so tests can use all of it.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock};
use std::time::SystemTime;

use docx::model::{DocumentParts, MediaInfo, Node, OpenedDocument, PreservedFeature};
use serde::{Deserialize, Serialize};

use crate::disk::{self, Access, Stamp};
use crate::error::{Code, Error, Result};
use crate::text::Text;

const MAX_TEXT: usize = 64 << 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Docx,
    Md,
    Txt,
}

impl Format {
    pub fn of(path: &Path) -> Result<Format> {
        let extension = extension(path);
        Ok(match extension.as_str() {
            "md" | "markdown" => Format::Md,
            "txt" => Format::Txt,
            "doc" | "dot" => return Err(Code::LegacyFormat.into()),
            e if docx::Format::from_extension(e).is_some() => Format::Docx,
            _ => return Err(Error::new(Code::UnsupportedFormat, extension)),
        })
    }
}

fn extension(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}

pub fn name(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// Mirrors `OpenedFile` in `backend.ts`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub id: String,
    pub path: Option<PathBuf>,
    pub name: String,
    pub access: Access,
    pub recovered: bool,
    pub format: Format,
    #[serde(flatten)]
    pub content: Content,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Content {
    Docx(Box<DocxContent>),
    Text(Text),
}

#[derive(Debug, Serialize)]
pub struct DocxContent {
    pub body: Node,
    pub parts: DocumentParts,
    pub preserved: Vec<PreservedFeature>,
}

/// What the editor sends to save a `.docx`.
#[derive(Debug, Clone, Deserialize)]
pub struct Edited {
    pub body: Node,
    pub parts: DocumentParts,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Saved {
    pub path: PathBuf,
    pub name: String,
}

impl Saved {
    pub fn new(path: &Path) -> Saved {
        Saved { path: path.to_path_buf(), name: name(path) }
    }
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
    pub format: Format,
    pub path: Option<PathBuf>,
    pub name: String,
    pub saved_at: u64,
}

/// What a snapshot keeps next to the content, in `<key>.json`.
#[derive(Debug, Serialize, Deserialize)]
struct SnapshotInfo {
    format: Format,
    path: Option<PathBuf>,
    title: String,
    saved_at: u64,
    /// Of the file on disk, to notice later that it changed meanwhile.
    stamp: Option<Stamp>,
}

enum Kind {
    Docx(Box<RwLock<docx::Session>>),
    Text(Format),
}

#[derive(Default)]
struct State {
    /// The window whose page has the document. None while it goes from one to another.
    home: Option<String>,
    path: Option<PathBuf>,
    /// `disk::identity` of the path.
    identity: String,
    /// The file as the document knows it.
    stamp: Option<Stamp>,
    /// The last change of the file already told to the interface.
    told: Option<Told>,
    closed: bool,
    /// Grows with each save, so that a snapshot asked for before is dropped.
    saves: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Told {
    Changed(Stamp),
    Missing { times: u32 },
}

struct Document {
    id: String,
    kind: Kind,
    /// Name of its snapshot. A recovered document keeps the one it came from.
    snapshot: String,
    state: Mutex<State>,
    /// Held while writing the file or the snapshot.
    writing: Mutex<()>,
}

pub struct Store {
    documents: Mutex<HashMap<String, Arc<Document>>>,
    /// The last one something was copied from. What is in the clipboard can still be pasted once it is closed.
    copied: Mutex<Option<Arc<Document>>>,
    /// Of each window, the one whose pages go to a PDF or to the printer. Its images are still needed if it is closed
    /// meanwhile.
    printed: Mutex<HashMap<String, Arc<Document>>>,
    recovery: PathBuf,
    run: String,
    next: AtomicU64,
}

/// A panic while holding a lock leaves the data usable: each change is one assignment.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Store {
    pub fn new(recovery: PathBuf) -> Store {
        // Never repeats, so that snapshots and image addresses of two runs don't mix.
        let run = format!("{:x}", disk::now());
        disk::clean_own(&recovery);
        Store { documents: Mutex::default(), copied: Mutex::default(), printed: Mutex::default(), recovery, run, next: AtomicU64::new(1) }
    }

    fn get(&self, id: &str) -> Result<Arc<Document>> {
        lock(&self.documents).get(id).cloned().ok_or_else(|| Code::Closed.into())
    }

    fn all(&self) -> Vec<Arc<Document>> {
        lock(&self.documents).values().cloned().collect()
    }

    /// The open document that has this file, other than `except`.
    fn owner(&self, identity: &str, except: &str) -> Option<String> {
        let has = |d: &&Arc<Document>| d.id != except && lock(&d.state).identity == identity;
        lock(&self.documents).values().find(has).map(|d| d.id.clone())
    }

    pub fn open(&self, path: &Path, as_template: bool) -> Result<Opened> {
        let format = Format::of(path)?;
        let identity = disk::identity(path);
        if !as_template {
            if let Some(id) = self.owner(&identity, "") {
                return Err(Error::already_open(&id));
            }
        }
        let (bytes, stamp) = disk::read(path)?;
        if as_template {
            return self.add(format, bytes, State::default(), None);
        }
        let state = State { path: Some(path.to_path_buf()), identity, stamp: Some(stamp), ..State::default() };
        self.add(format, bytes, state, None)
    }

    /// Reads the file again, as another document so that its image addresses don't repeat.
    /// The old one closes only if that worked.
    pub fn reload(&self, id: &str) -> Result<Opened> {
        let (path, identity) = {
            let document = self.get(id)?;
            let state = lock(&document.state);
            (state.path.clone().ok_or(Code::NotFound)?, state.identity.clone())
        };
        let (bytes, stamp) = disk::read(&path)?;
        let state = State { path: Some(path.clone()), identity, stamp: Some(stamp), ..State::default() };
        let opened = self.add(Format::of(&path)?, bytes, state, None)?;
        self.close(id);
        Ok(opened)
    }

    pub fn new_docx(&self) -> Result<Opened> {
        let (session, opened) = docx::new_blank()?;
        Ok(self.register(Format::Docx, Some(session), docx_content(opened), State::default(), None))
    }

    pub fn new_text(&self, format: Format) -> Result<Opened> {
        if format == Format::Docx {
            return self.new_docx();
        }
        Ok(self.register(format, None, Content::Text(Text::empty()), State::default(), None))
    }

    fn add(&self, format: Format, bytes: Vec<u8>, state: State, snapshot: Option<String>) -> Result<Opened> {
        if format != Format::Docx {
            if bytes.len() > MAX_TEXT {
                return Err(Code::TooLarge.into());
            }
            return Ok(self.register(format, None, Content::Text(Text::decode(&bytes)), state, snapshot));
        }
        let packaged = bytes.starts_with(b"PK");
        let (session, opened) = docx::open(bytes).map_err(|e| match e {
            // It starts like a package but cannot be read as one.
            docx::Error::NotDocx if packaged => Error::new(Code::Damaged, e),
            e => e.into(),
        })?;
        Ok(self.register(format, Some(session), docx_content(opened), state, snapshot))
    }

    fn register(&self, format: Format, session: Option<docx::Session>, content: Content, state: State, snapshot: Option<String>) -> Opened {
        let id = format!("{}-{}", self.run, self.next.fetch_add(1, Ordering::Relaxed));
        let path = state.path.clone();
        let opened = Opened {
            id: id.clone(),
            name: path.as_deref().map(name).unwrap_or_default(),
            access: path.as_deref().filter(|p| p.exists()).map_or(Access::Write, disk::access),
            path,
            recovered: snapshot.is_some(),
            format,
            content,
        };
        let kind = session.map_or(Kind::Text(format), |s| Kind::Docx(Box::new(RwLock::new(s))));
        let document = Document {
            snapshot: snapshot.unwrap_or_else(|| id.clone()),
            id: id.clone(),
            kind,
            state: Mutex::new(state),
            writing: Mutex::new(()),
        };
        lock(&self.documents).insert(id, Arc::new(document));
        opened
    }

    pub fn save_docx(&self, id: &str, path: &Path, edited: Edited, overwrite: bool) -> Result<Saved> {
        let document = self.get(id)?;
        let format = docx::Format::from_extension(&extension(path)).ok_or(Code::UnsupportedFormat)?;
        self.save(&document, path, overwrite, || document.docx_bytes(edited, Some(format)))
    }

    pub fn save_text(&self, id: &str, path: &Path, text: &Text, overwrite: bool) -> Result<Saved> {
        let document = self.get(id)?;
        if !matches!(document.kind, Kind::Text(_)) || Format::of(path)? == Format::Docx {
            return Err(Code::UnsupportedFormat.into());
        }
        self.save(&document, path, overwrite, || text.encode())
    }

    fn save(&self, document: &Document, path: &Path, overwrite: bool, bytes: impl FnOnce() -> Result<Vec<u8>>) -> Result<Saved> {
        let _writing = lock(&document.writing);
        let identity = disk::identity(path);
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
        let stamp = disk::write(path, &bytes()?)?;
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
        Ok(Saved::new(path))
    }

    pub fn close(&self, id: &str) {
        let Some(document) = lock(&self.documents).remove(id) else { return };
        lock(&document.state).closed = true;
        let _writing = lock(&document.writing);
        self.remove_snapshot(&document.snapshot);
    }

    /// The document belongs to this window from now on, or to none until it arrives where it goes.
    pub fn settle(&self, id: &str, home: Option<&str>) -> Result<()> {
        lock(&self.get(id)?.state).home = home.map(str::to_string);
        Ok(())
    }

    pub fn home(&self, id: &str) -> Option<String> {
        lock(&self.get(id).ok()?.state).home.clone()
    }

    /// No window has it, and none will. Its snapshot stays.
    pub fn leave(&self, id: &str) {
        if let Some(document) = lock(&self.documents).remove(id) {
            lock(&document.state).closed = true;
        }
    }

    /// The page that had these documents is gone. Their snapshots stay, for the next one to offer them.
    pub fn abandon(&self, home: &str) {
        lock(&self.printed).remove(home);
        lock(&self.documents).retain(|_, document| {
            let mut state = lock(&document.state);
            state.closed = state.home.as_deref() == Some(home);
            !state.closed
        });
    }

    /// Those of a window that closes.
    pub fn close_all(&self, home: &str) {
        self.all().iter().filter(|d| lock(&d.state).home.as_deref() == Some(home)).for_each(|d| self.close(&d.id));
    }

    /// Until it is called again without a document, for each window.
    pub fn hold_printed(&self, home: &str, id: Option<&str>) -> Result<()> {
        let document = id.map(|id| self.get(id)).transpose()?;
        let mut printed = lock(&self.printed);
        printed.remove(home);
        printed.extend(document.map(|d| (home.to_string(), d)));
        Ok(())
    }

    /// An open document, or one that is being printed.
    fn drawn(&self, id: &str) -> Result<Arc<Document>> {
        self.get(id).or_else(|closed| lock(&self.printed).values().find(|d| d.id == id).cloned().ok_or(closed))
    }

    pub fn media(&self, id: &str, media: &str) -> Result<(Vec<u8>, String)> {
        let document = self.drawn(id)?;
        let Kind::Docx(session) = &document.kind else { return Err(Code::NotFound.into()) };
        let session = session.read().unwrap_or_else(PoisonError::into_inner);
        session.media(media)?.ok_or_else(|| Code::NotFound.into())
    }

    pub fn add_media(&self, id: &str, bytes: Vec<u8>) -> Result<MediaInfo> {
        let document = self.get(id)?;
        let Kind::Docx(session) = &document.kind else { return Err(Code::UnsupportedFormat.into()) };
        let mut session = session.write().unwrap_or_else(PoisonError::into_inner);
        session.add_media(bytes).map_err(|e| Error::new(Code::UnsupportedImage, e))
    }

    /// Something about a `.docx`, without changing it.
    pub fn look<T>(&self, id: &str, look: impl FnOnce(&docx::Session) -> T) -> Result<T> {
        let document = self.get(id)?;
        let Kind::Docx(session) = &document.kind else { return Err(Code::UnsupportedFormat.into()) };
        let session = session.read().unwrap_or_else(PoisonError::into_inner);
        Ok(look(&session))
    }

    pub fn hold_copied(&self, id: &str) -> Result<()> {
        *lock(&self.copied) = Some(self.get(id)?);
        Ok(())
    }

    /// Brings images, charts and other objects of a document to another with all their parts, and gives their ids
    /// there. `None` for what cannot come, as when the document they are of is gone.
    pub fn copy_parts(&self, from: &str, to: &str, ids: &[String]) -> Result<Vec<Option<MediaInfo>>> {
        let target = self.get(to)?;
        let Kind::Docx(target) = &target.kind else { return Err(Code::UnsupportedFormat.into()) };
        let source = self.get(from).ok().or_else(|| lock(&self.copied).clone().filter(|d| d.id == from));
        let Some(source) = source else { return Ok(vec![None; ids.len()]) };
        let Kind::Docx(source) = &source.kind else { return Ok(vec![None; ids.len()]) };
        let bundles = source.read().unwrap_or_else(PoisonError::into_inner).export(ids)?;
        let mut target = target.write().unwrap_or_else(PoisonError::into_inner);
        bundles.into_iter().map(|b| b.map(|b| target.import(b)).transpose().map_err(Error::from)).collect()
    }

    /// An image next to a Markdown file. Only relative paths: an address like
    /// `\\server\x.png` would send the user's credentials to that server.
    pub fn near_image(&self, id: &str, source: &str) -> Result<(Vec<u8>, String)> {
        let document = self.drawn(id)?;
        let base = lock(&document.state).path.clone().ok_or(Code::NotFound)?;
        let source = Path::new(source);
        let relative = source.components().all(|c| {
            use std::path::Component::{CurDir, Normal, ParentDir};
            // A colon would name a drive or an alternate stream.
            matches!(c, CurDir | ParentDir) || matches!(c, Normal(n) if !n.to_string_lossy().contains(':'))
        });
        if !relative {
            return Err(Code::BlockedLink.into());
        }
        let bytes = disk::read(&base.with_file_name("").join(source))?.0;
        let mime = docx::image_type(&bytes).ok_or(Code::UnsupportedImage)?;
        Ok((bytes, mime.to_string()))
    }

    /// Call when the request arrives, and pass the result to `snapshot`.
    pub fn saves(&self, id: &str) -> Result<u64> {
        Ok(lock(&self.get(id)?.state).saves)
    }

    pub fn snapshot(&self, id: &str, saves: u64, title: &str, content: Snapshot) -> Result<()> {
        let document = self.get(id)?;
        let bytes = match content {
            Snapshot::Docx(edited) => document.docx_bytes(*edited, None)?,
            // Whatever the user typed, even if their encoding cannot hold it.
            Snapshot::Text(text) => text.encode().or_else(|_| Text { encoding: crate::text::Encoding::Utf8, ..text }.encode())?,
        };
        let _writing = lock(&document.writing);
        let info = {
            let state = lock(&document.state);
            if state.closed || state.saves != saves {
                return Ok(());
            }
            let format = match document.kind {
                Kind::Docx(_) => Format::Docx,
                Kind::Text(format) => format,
            };
            SnapshotInfo { format, path: state.path.clone(), title: title.to_string(), saved_at: disk::now(), stamp: state.stamp }
        };
        std::fs::create_dir_all(&self.recovery).map_err(|e| Error::io(&e, &self.recovery))?;
        disk::write_own(&self.snapshot_file(&document.snapshot, "bin"), &bytes)?;
        disk::write_own(&self.snapshot_file(&document.snapshot, "json"), &serde_json::to_vec(&info).map_err(Error::unknown)?)?;
        Ok(())
    }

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

    /// Snapshots that belong to no open document, the newest first.
    pub fn recoveries(&self) -> Vec<Recovery> {
        let used: HashSet<String> = self.all().iter().map(|d| d.snapshot.clone()).collect();
        let files = std::fs::read_dir(&self.recovery).into_iter().flatten().flatten().map(|e| e.path());
        let keys = files.filter(|p| extension(p) == "json").filter_map(|p| Some(p.file_stem()?.to_string_lossy().into_owned()));
        let mut found: Vec<Recovery> = keys
            .filter(|key| !used.contains(key) && self.snapshot_file(key, "bin").exists())
            .filter_map(|key| {
                let info = self.snapshot_info(&key)?;
                let name = info.path.as_deref().map_or(info.title, name);
                Some(Recovery { key, format: info.format, path: info.path, name, saved_at: info.saved_at })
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
        self.add(info.format, bytes, state, Some(key.to_string()))
    }

    pub fn discard_recovery(&self, key: &str) -> Result<()> {
        self.remove_snapshot(known_key(key)?);
        Ok(())
    }

    /// Files that changed since the last call. Looks at date and size, and reads
    /// a file only when they differ. A disk that does not answer only delays this
    /// call, because no lock is held meanwhile.
    pub fn changes(&self) -> Vec<Change> {
        // Each one is told once, so those on their way to another window wait until it can hear.
        let settled = |d: &&Arc<Document>| lock(&d.state).home.is_some();
        self.all().iter().filter(settled).filter_map(|d| Some(Change { id: d.id.clone(), kind: d.change()? })).collect()
    }
}

/// Keys come from the interface and name files, so only our own are accepted.
fn known_key(key: &str) -> Result<&str> {
    let valid = !key.is_empty() && key.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    valid.then_some(key).ok_or_else(|| Code::NotFound.into())
}

pub enum Snapshot {
    Docx(Box<Edited>),
    Text(Text),
}

fn docx_content(opened: OpenedDocument) -> Content {
    Content::Docx(Box::new(DocxContent { body: opened.body, parts: opened.parts, preserved: opened.preserved }))
}

impl Document {
    fn docx_bytes(&self, edited: Edited, format: Option<docx::Format>) -> Result<Vec<u8>> {
        let Kind::Docx(session) = &self.kind else { return Err(Code::UnsupportedFormat.into()) };
        let options = docx::SaveOptions { format, modified: Some(SystemTime::now()) };
        let session = session.read().unwrap_or_else(PoisonError::into_inner);
        Ok(session.save_as(edited.body, edited.parts, &options)?)
    }

    fn change(&self) -> Option<ChangeKind> {
        // Doclight itself is writing the file.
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
    use crate::disk::tests::{lock as lock_file, Folder};
    use crate::text::{Encoding, Eol};

    fn store(dir: &Folder) -> Store {
        Store::new(dir.0.join("recovery"))
    }

    fn corpus(name: &str) -> Vec<u8> {
        std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/docx-corpus/files").join(name)).unwrap()
    }

    fn edited(opened: &Opened, text: &str) -> Edited {
        let Content::Docx(content) = &opened.content else { panic!("not a docx") };
        let mut body = content.body.clone();
        let mut paragraph = Node::new("paragraph");
        paragraph.content.push(Node::text(text, Vec::new()));
        body.content.push(paragraph);
        Edited { body, parts: content.parts.clone() }
    }

    fn text(value: &str) -> Text {
        Text { text: value.into(), encoding: Encoding::Utf8, eol: Eol::Lf }
    }

    fn contains(bytes: &[u8], text: &str) -> bool {
        let (_, opened) = docx::open(bytes.to_vec()).unwrap();
        serde_json::to_string(&opened).unwrap().contains(text)
    }

    #[test]
    fn a_document_from_open_to_close() {
        let dir = Folder::new();
        let path = dir.file("a.docx", &corpus("51-proposal-en.docx"));
        let store = store(&dir);
        let opened = store.open(&path, false).unwrap();
        assert_eq!((opened.name.as_str(), opened.access, opened.recovered), ("a.docx", Access::Write, false));
        let json = serde_json::to_value(&opened).unwrap();
        assert_eq!((json["format"].as_str(), json["body"]["type"].as_str()), (Some("docx"), Some("doc")));
        let again = store.open(&dir.0.join("A.docx"), false).unwrap_err();
        assert_eq!((again.code, again.document_id), (Code::AlreadyOpen, Some(opened.id.clone())));

        let Content::Docx(content) = &opened.content else { panic!() };
        let image = content.parts.media.keys().next().unwrap();
        assert_eq!(store.media(&opened.id, image).unwrap().1, "image/png");
        let saved = store.save_docx(&opened.id, &path, edited(&opened, "first edit"), false).unwrap();
        assert_eq!(saved, Saved { path: path.clone(), name: "a.docx".into() });
        // The session goes on after its own save.
        store.save_docx(&opened.id, &path, edited(&opened, "second edit"), false).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert!(contains(&bytes, "second edit") && !contains(&bytes, "first edit"));
        assert!(store.changes().is_empty());

        let copy = dir.0.join("copy.docx");
        store.save_docx(&opened.id, &copy, edited(&opened, "copy"), false).unwrap();
        let first = store.open(&path, false).unwrap();
        let taken = store.save_docx(&first.id, &copy, edited(&first, "x"), true).unwrap_err();
        assert_eq!(taken.document_id, Some(opened.id.clone()));
        store.hold_printed("main", Some(&opened.id)).unwrap();
        store.close(&opened.id);
        // What another window prints changes nothing here.
        store.hold_printed("other", None).unwrap();
        assert_eq!(store.media(&opened.id, image).unwrap().1, "image/png");
        assert_eq!(store.hold_printed("main", Some(&opened.id)).unwrap_err().code, Code::Closed);
        store.hold_printed("main", None).unwrap();
        assert_eq!(store.media(&opened.id, image).unwrap_err().code, Code::Closed);
        assert_eq!(store.save_docx(&opened.id, &copy, edited(&first, "x"), false).unwrap_err().code, Code::Closed);
    }

    #[test]
    fn what_was_copied_can_be_pasted_once_its_document_is_closed() {
        let dir = Folder::new();
        let store = store(&dir);
        let mut opened = Vec::new();
        for (name, chart) in [("37-charts-es.docx", "word/charts/chart1.xml"), ("51-proposal-en.docx", "word/charts/chart1.xml")] {
            opened.push((store.open(&dir.file(name, &corpus(name)), false).unwrap().id, chart.to_string()));
        }
        let target = store.new_docx().unwrap().id;
        let bring = |from: &str, id: &str| store.copy_parts(from, &target, &[id.to_string(), "word/none.xml".into()]).unwrap();
        let (charts, chart) = &opened[0];
        store.hold_copied(charts).unwrap();
        store.close(charts);
        let first = bring(charts, chart);
        assert_eq!(first[0].as_ref().unwrap().id, "word/charts/chart1.xml");
        assert_eq!(first[1], None);
        // Another copy takes its place, and what is only open can come too.
        let (proposal, chart) = &opened[1];
        assert_eq!(bring(proposal, chart)[0].as_ref().unwrap().id, "word/charts/chart2.xml");
        store.hold_copied(proposal).unwrap();
        assert_eq!(bring(charts, chart), [None, None]);
        // Within one document nothing moves.
        assert_eq!(store.copy_parts(proposal, proposal, std::slice::from_ref(chart)).unwrap()[0].as_ref().unwrap().id, *chart);
        assert_eq!(bring("other-run-1", chart), [None, None]);
    }

    #[test]
    fn new_documents_and_templates_have_no_file() {
        let dir = Folder::new();
        let store = store(&dir);
        let blank = store.new_docx().unwrap();
        assert_eq!((blank.path.as_ref(), blank.name.as_str()), (None, ""));
        let png = corpus_image();
        let info = store.add_media(&blank.id, png.clone()).unwrap();
        assert_eq!(store.media(&blank.id, &info.id).unwrap(), (png, "image/png".into()));
        assert_eq!(store.add_media(&blank.id, b"text".to_vec()).unwrap_err().code, Code::UnsupportedImage);
        store.save_docx(&blank.id, &dir.0.join("t.dotx"), edited(&blank, "hello"), false).unwrap();
        let copy = store.open(&dir.0.join("t.dotx"), true).unwrap();
        assert_eq!(copy.path, None);
        store.save_docx(&copy.id, &dir.0.join("c.docx"), edited(&copy, "x"), false).unwrap();
        assert_eq!(store.save_docx(&copy.id, &dir.0.join("c.txt"), edited(&copy, "x"), false).unwrap_err().code, Code::UnsupportedFormat);
    }

    fn corpus_image() -> Vec<u8> {
        std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/media/51-proposal-en/image1.png")).unwrap()
    }

    #[test]
    fn what_cannot_be_opened_says_why() {
        let dir = Folder::new();
        let store = store(&dir);
        let mut encrypted = b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1".to_vec();
        let old = encrypted.clone();
        encrypted.extend("EncryptedPackage".encode_utf16().flat_map(u16::to_le_bytes));
        let good = corpus("01-runs-es.docx");
        let cases: [(&str, &[u8], Code); 7] = [
            ("locked.docx", &encrypted, Code::PasswordProtected),
            ("old.docx", &old, Code::LegacyFormat),
            ("old.doc", &old, Code::LegacyFormat),
            ("text.docx", b"hello", Code::NotDocx),
            ("empty.docx", b"", Code::NotDocx),
            ("cut.docx", &good[..good.len() / 2], Code::Damaged),
            ("a.xlsx", b"", Code::UnsupportedFormat),
        ];
        for (name, bytes, code) in cases {
            assert_eq!(store.open(&dir.file(name, bytes), false).unwrap_err().code, code, "{name}");
        }
        assert_eq!(store.open(&dir.0.join("none.docx"), false).unwrap_err().code, Code::NotFound);
        assert!(store.all().is_empty());
    }

    #[test]
    fn a_file_open_in_word_can_be_read_but_not_saved() {
        let dir = Folder::new();
        let path = dir.file("a.docx", &corpus("01-runs-es.docx"));
        let word = lock_file(&path);
        let store = store(&dir);
        let opened = store.open(&path, false).unwrap();
        assert_eq!(opened.access, Access::InUse);
        assert_eq!(store.save_docx(&opened.id, &path, edited(&opened, "x"), false).unwrap_err().code, Code::InUse);
        drop(word);
        store.save_docx(&opened.id, &path, edited(&opened, "x"), false).unwrap();
    }

    #[test]
    fn a_change_on_disk_is_noticed_once_and_not_overwritten() {
        let dir = Folder::new();
        let path = dir.file("a.md", b"one\n");
        let store = store(&dir);
        let id = store.open(&path, false).unwrap().id;
        store.settle(&id, Some("main")).unwrap();
        assert!(store.changes().is_empty());
        // The same content with another date is not a change.
        std::fs::write(&path, b"one\n").unwrap();
        assert!(store.changes().is_empty());
        std::fs::write(&path, b"other\n").unwrap();
        // On its way to another window there is nobody to tell.
        store.settle(&id, None).unwrap();
        assert!(store.changes().is_empty());
        store.settle(&id, Some("w2")).unwrap();
        assert_eq!(store.changes(), [Change { id: id.clone(), kind: ChangeKind::Changed }]);
        assert!(store.changes().is_empty());
        assert_eq!(store.save_text(&id, &path, &text("mine\n"), false).unwrap_err().code, Code::ChangedOnDisk);
        assert_eq!(std::fs::read(&path).unwrap(), b"other\n");
        store.save_text(&id, &path, &text("mine\n"), true).unwrap();
        assert!(store.changes().is_empty());
        std::fs::remove_file(&path).unwrap();
        assert!(store.changes().is_empty());
        assert_eq!(store.changes(), [Change { id: id.clone(), kind: ChangeKind::Removed }]);
        assert!(store.changes().is_empty());
        store.save_text(&id, &path, &text("back\n"), false).unwrap();
        assert!(store.changes().is_empty());
        assert_eq!(std::fs::read(&path).unwrap(), b"back\n");
    }

    #[test]
    fn reloading_keeps_the_document_until_the_file_can_be_read() {
        let dir = Folder::new();
        let path = dir.file("a.docx", &corpus("51-proposal-en.docx"));
        let store = store(&dir);
        let first = store.open(&path, false).unwrap();
        dir.file("a.docx", b"half written");
        assert_eq!(store.reload(&first.id).unwrap_err().code, Code::NotDocx);
        store.saves(&first.id).unwrap();
        dir.file("a.docx", &corpus("01-runs-es.docx"));
        let second = store.reload(&first.id).unwrap();
        assert_eq!(store.saves(&first.id).unwrap_err().code, Code::Closed);
        assert!(store.changes().is_empty());
        store.save_docx(&second.id, &path, edited(&second, "after"), false).unwrap();
        assert_eq!(store.reload(&store.new_docx().unwrap().id).unwrap_err().code, Code::NotFound);
    }

    #[test]
    fn unsaved_work_comes_back_after_a_crash() {
        let dir = Folder::new();
        let path = dir.file("a.docx", &corpus("01-runs-es.docx"));
        let before = store(&dir);
        let opened = before.open(&path, false).unwrap();
        let snapshot = |text: &str| Snapshot::Docx(Box::new(edited(&opened, text)));
        before.snapshot(&opened.id, 0, "a", snapshot("lost work")).unwrap();
        let untitled = before.new_text(Format::Md).unwrap();
        before.snapshot(&untitled.id, 0, "Notes", Snapshot::Text(text("# x"))).unwrap();
        assert!(before.recoveries().is_empty(), "their documents are open");

        let after = Store::new(dir.0.join("recovery"));
        let found = after.recoveries();
        assert_eq!(found.iter().map(|r| r.name.as_str()).collect::<Vec<_>>().len(), 2);
        let key = |name: &str| found.iter().find(|r| r.name == name).unwrap().key.clone();
        let back = after.open_recovery(&key("a.docx")).unwrap();
        assert_eq!((back.recovered, back.path.as_ref()), (true, Some(&path)));
        assert!(serde_json::to_string(&back).unwrap().contains("lost work"));
        assert_eq!(after.recoveries().len(), 1);
        // The snapshot stays until the document is saved.
        assert_eq!(Store::new(dir.0.join("recovery")).recoveries().len(), 2);
        std::fs::write(&path, corpus("02-fonts-en.docx")).unwrap();
        assert_eq!(after.save_docx(&back.id, &path, edited(&back, "y"), false).unwrap_err().code, Code::ChangedOnDisk);
        after.save_docx(&back.id, &path, edited(&back, "y"), true).unwrap();
        let notes = after.open_recovery(&key("Notes")).unwrap();
        assert_eq!((notes.path, notes.format), (None, Format::Md));
        after.close(&notes.id);
        assert!(dir.names().contains(&"recovery".into()) && std::fs::read_dir(dir.0.join("recovery")).unwrap().next().is_none());
        assert_eq!(after.discard_recovery("../a").unwrap_err().code, Code::NotFound);
    }

    #[test]
    fn each_window_has_its_documents() {
        let dir = Folder::new();
        let store = store(&dir);
        let open = |name: &str, home: &str| {
            let opened = store.open(&dir.file(name, &corpus("01-runs-es.docx")), false).unwrap();
            store.settle(&opened.id, Some(home)).unwrap();
            store.snapshot(&opened.id, 0, name, Snapshot::Docx(Box::new(edited(&opened, "lost work")))).unwrap();
            opened.id
        };
        let (one, two, three) = (open("1.docx", "main"), open("2.docx", "w2"), open("3.docx", "w2"));
        // It is on its way to another window while the one that it leaves closes.
        store.settle(&three, None).unwrap();
        store.close_all("w2");
        store.settle(&three, Some("main")).unwrap();
        assert_eq!((store.home(&one), store.home(&two), store.home(&three)), (Some("main".into()), None, Some("main".into())));
        assert_eq!(store.open(&dir.0.join("3.docx"), false).unwrap_err().document_id, Some(three.clone()));
        assert!(store.recoveries().is_empty());
        store.settle(&one, Some("w3")).unwrap();
        // A page that is gone leaves its copies, and its files can be opened again.
        store.abandon("main");
        assert_eq!(store.settle(&three, Some("w3")).unwrap_err().code, Code::Closed);
        assert_eq!(store.recoveries().iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["3.docx"]);
        assert!(store.saves(&one).is_ok() && store.open(&dir.0.join("3.docx"), false).is_ok());
    }

    #[test]
    fn a_late_snapshot_does_not_outlive_a_save() {
        let dir = Folder::new();
        let store = store(&dir);
        let id = store.new_text(Format::Txt).unwrap().id;
        let saves = store.saves(&id).unwrap();
        store.save_text(&id, &dir.0.join("a.txt"), &text("x"), false).unwrap();
        store.snapshot(&id, saves, "a", Snapshot::Text(text("old"))).unwrap();
        assert!(Store::new(dir.0.join("recovery")).recoveries().is_empty());
    }

    #[test]
    fn images_near_a_file_stay_near() {
        let dir = Folder::new();
        dir.file("i.png", &corpus_image());
        dir.file("secret.txt", b"x");
        let store = store(&dir);
        let id = store.open(&dir.file("a.md", b"![](i.png)"), false).unwrap().id;
        assert_eq!(store.near_image(&id, "./i.png").unwrap().1, "image/png");
        assert_eq!(store.near_image(&id, "secret.txt").unwrap_err().code, Code::UnsupportedImage);
        for bad in ["\\\\server\\share\\i.png", "//server/share/i.png", "C:\\i.png", "C:i.png", "/i.png", "i.png:stream"] {
            assert_eq!(store.near_image(&id, bad).unwrap_err().code, Code::BlockedLink, "{bad}");
        }
    }

    /// The largest document of the corpus, as the interface sends it.
    #[test]
    fn a_long_document_travels_as_json() {
        let dir = Folder::new();
        let path = dir.file("a.docx", &corpus("60-300-pages-en.docx"));
        let store = store(&dir);
        let opened = store.open(&path, false).unwrap();
        let json = serde_json::to_vec(&opened).unwrap();
        // On the small stack of a worker thread.
        let edited: Edited = std::thread::spawn(move || serde_json::from_slice(&json).unwrap()).join().unwrap();
        store.save_docx(&opened.id, &path, edited, false).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), corpus("60-300-pages-en.docx"));
    }
}
