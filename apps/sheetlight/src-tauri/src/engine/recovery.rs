//! Copies of the unsaved documents, for when the app ends without closing them.
//!
//! The engine makes them itself when nobody asks it for anything: a document that has not changed
//! since its last copy costs nothing, and one that takes long waits for a longer pause.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

use super::actor::{file_stem, Backend, Document, EngineState};
use super::types::*;
use crate::files::{atomic_write, same_file, OnDisk};

/// The engine rests this long before a copy.
const IDLE: Duration = Duration::from_secs(3);
/// Somebody who does not stop also gets a copy, if it is a quick one.
const LONGEST: Duration = Duration::from_secs(30);
const QUICK: Duration = Duration::from_millis(100);
/// While a document changes, its copies take at most one part of the time in this many.
const SHARE: u32 = 30;

/// Mirrors `Recovery` in `contract.ts`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    pub key: String,
    /// `None` for a workbook that was never saved.
    pub path: Option<String>,
    /// Milliseconds since 1970.
    pub saved_at: u64,
}

/// What a copy keeps next to the content, in `<key>.json`.
#[derive(Debug, Serialize, Deserialize)]
struct CopyInfo {
    format: SaveFormat,
    path: Option<String>,
    saved_at: u64,
    /// The file as the document knows it, to notice later that it changed meanwhile.
    disk: Option<OnDisk>,
    csv: Option<CsvOptions>,
    incomplete: bool,
}

/// The state of the copies of a document.
#[derive(Debug, Default)]
pub struct Copies {
    /// Name of its files. A recovered document keeps the ones it came from.
    key: Option<String>,
    /// When it first changed after the last copy.
    changed: Option<Instant>,
    last: Option<Instant>,
    cost: Duration,
}

impl Copies {
    pub fn changed(&mut self) {
        self.changed.get_or_insert_with(Instant::now);
    }

    fn due(&self, rest: Instant) -> Option<Instant> {
        let changed = self.changed?;
        let mut due = rest + IDLE.max(self.cost * 3);
        if self.last.is_some() && self.cost < QUICK {
            due = due.min(changed + LONGEST);
        }
        Some(self.last.map_or(due, |last| due.max(last + self.cost * SHARE)))
    }
}

/// Where the copies are, for the engine.
#[derive(Debug)]
pub struct Recoveries {
    folder: PathBuf,
    /// Never repeats, so that the copies of two runs do not mix.
    run: u64,
    /// When the engine finished the last thing it was asked for.
    rest: Instant,
}

fn now() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl Recoveries {
    pub fn new(folder: PathBuf) -> Self {
        Self { folder, run: now(), rest: Instant::now() }
    }

    fn file(&self, key: &str, extension: &str) -> PathBuf {
        self.folder.join(format!("{key}.{extension}"))
    }

    /// The description goes first: content without one is never offered.
    fn remove(&self, key: &str) {
        let _ = std::fs::remove_file(self.file(key, "json"));
        let _ = std::fs::remove_file(self.file(key, "bin"));
    }

    fn info(&self, key: &str) -> Option<CopyInfo> {
        serde_json::from_slice(&std::fs::read(self.file(key, "json")).ok()?).ok()
    }
}

/// Names are made here: anything else is not one.
fn known(key: &str) -> EngineResult<&str> {
    if !key.is_empty() && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
        return Ok(key);
    }
    Err(EngineError::not_found("No se encontró el archivo."))
}

fn extension(path: &str) -> String {
    Path::new(path).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

/// The content of a document, so that opening it gives the same one. A CSV keeps its own texts.
fn content(doc: &Document) -> EngineResult<(SaveFormat, Vec<u8>)> {
    match &doc.backend {
        Backend::Workbook(workbook) => {
            let macros = doc.path.as_deref().is_some_and(|p| extension(p) == "xlsm");
            Ok((SaveFormat::Xlsx, workbook.save_xlsx(doc.original.as_ref(), macros)?.0))
        }
        Backend::Other(store) => {
            let options = CsvOptions { encoding: Some("utf-8-bom".to_string()), ..store.csv_options().unwrap_or_default() };
            let mut bytes = Vec::new();
            store.write_csv(store.active_sheet(), &mut bytes, &options)?;
            Ok((SaveFormat::Csv, bytes))
        }
    }
}

impl EngineState {
    /// The engine has done something: it is not at rest.
    pub(super) fn worked(&mut self) {
        if let Some(recoveries) = &mut self.recoveries {
            recoveries.rest = Instant::now();
        }
    }

    /// How long until a copy is due.
    pub(super) fn until_copy(&self) -> Option<Duration> {
        let rest = self.recoveries.as_ref()?.rest;
        let due = self.docs.values().filter_map(|d| if d.is_loading() { None } else { d.copies.due(rest) }).min()?;
        Some(due.saturating_duration_since(Instant::now()))
    }

    /// Makes the copy that is due.
    pub(super) fn make_copy(&mut self) {
        let Some(rest) = self.recoveries.as_ref().map(|r| r.rest) else { return };
        let due = |d: &Document| if d.is_loading() { None } else { d.copies.due(rest) };
        let Some(id) = self.docs.values().filter_map(|d| Some((due(d)?, d.id))).min().map(|(_, id)| id) else { return };
        let started = Instant::now();
        // Also when it fails, not to try it again until something else changes.
        if let Some(doc) = self.docs.get_mut(&id) {
            doc.copies.changed = None;
            doc.copies.last = Some(started);
        }
        if let Err(error) = self.copy_document(id) {
            eprintln!("[engine] recovery copy: {}", error.message);
        }
        if let Some(doc) = self.docs.get_mut(&id) {
            doc.copies.cost = started.elapsed();
        }
    }

    /// Makes a copy of a document now.
    pub fn copy_document(&mut self, id: DocumentId) -> EngineResult<()> {
        let Some(recoveries) = &self.recoveries else { return Ok(()) };
        let doc = self.doc(id)?;
        let key = doc.copies.key.clone().unwrap_or_else(|| format!("{}-{id}", recoveries.run));
        let (format, bytes) = content(doc)?;
        let info = CopyInfo {
            format,
            path: doc.path.clone(),
            saved_at: now(),
            disk: doc.disk.clone(),
            csv: doc.csv_format(),
            incomplete: doc.partial(),
        };
        std::fs::create_dir_all(&recoveries.folder).map_err(|e| crate::files::io_error(&e))?;
        atomic_write(recoveries.file(&key, "bin"), &bytes)?;
        let info = serde_json::to_vec(&info).map_err(|e| EngineError::internal(e.to_string()))?;
        atomic_write(recoveries.file(&key, "json"), &info)?;
        self.doc_mut(id)?.copies.key = Some(key);
        Ok(())
    }

    /// Copies of everything that has changed since its last one.
    pub(super) fn copy_all(&mut self) {
        let changed: Vec<_> = self.docs.values().filter(|d| d.copies.changed.is_some() && !d.is_loading()).map(|d| d.id).collect();
        for id in changed {
            if let Err(error) = self.copy_document(id) {
                eprintln!("[engine] recovery copy: {}", error.message);
            }
        }
    }

    /// The document is in its file, or nobody wants it.
    pub(super) fn drop_copy(&mut self, id: DocumentId) {
        let Some(doc) = self.docs.get_mut(&id) else { return };
        doc.copies.changed = None;
        if let (Some(key), Some(recoveries)) = (doc.copies.key.take(), &self.recoveries) {
            recoveries.remove(&key);
        }
    }

    /// Copies that belong to no open document, the newest first.
    pub fn recoveries(&self) -> Vec<Recovery> {
        let Some(recoveries) = &self.recoveries else { return Vec::new() };
        let open: Vec<&String> = self.docs.values().filter_map(|d| d.copies.key.as_ref()).collect();
        let files = std::fs::read_dir(&recoveries.folder).into_iter().flatten().flatten().map(|e| e.path());
        let mut found: Vec<Recovery> = files
            .filter(|p| p.extension().is_some_and(|e| e == "json"))
            .filter_map(|p| Some(p.file_stem()?.to_string_lossy().into_owned()))
            .filter(|key| !open.contains(&key) && recoveries.file(key, "bin").exists())
            .filter_map(|key| {
                let info = recoveries.info(&key)?;
                Some(Recovery { key, path: info.path, saved_at: info.saved_at })
            })
            .collect();
        found.sort_by_key(|r| std::cmp::Reverse(r.saved_at));
        found
    }

    /// Opens a copy with its changes still unsaved. It is the document of its file only when saving
    /// it there would leave the same kind of file, and no other tab has it.
    pub fn open_recovery(&mut self, key: &str) -> EngineResult<DocumentInfo> {
        let missing = || EngineError::not_found("No se encontró el archivo.");
        let recoveries = self.recoveries.as_ref().ok_or_else(missing)?;
        let info = recoveries.info(known(key)?).ok_or_else(missing)?;
        let file = recoveries.file(key, "bin");
        if self.docs.values().any(|d| d.copies.key.as_deref() == Some(key)) {
            return Err(missing());
        }
        let name = info.path.as_deref().map_or_else(|| "Libro1".to_string(), file_stem);
        let same_kind = |path: &str| match info.format {
            SaveFormat::Xlsx => matches!(extension(path).as_str(), "xlsx" | "xlsm"),
            SaveFormat::Csv => true,
        };
        let free = |path: &str| !self.docs.values().any(|d| d.path.as_ref().is_some_and(|p| same_file(p, path)));
        let path = info.path.filter(|p| same_kind(p) && free(p));
        let opened = match info.format {
            SaveFormat::Xlsx => {
                let bytes = std::fs::read(&file).map_err(|e| crate::files::io_error(&e))?;
                self.open_xlsx_bytes(&bytes, &name, None)?
            }
            SaveFormat::Csv => {
                let options = CsvOptions { encoding: Some("utf-8-bom".to_string()), ..info.csv.clone().unwrap_or_default() };
                self.open_csv(&file.to_string_lossy(), &options, Some(name))?
            }
        };
        let doc = self.doc_mut(opened.doc)?;
        doc.disk = info.disk.filter(|d| path.as_ref().is_some_and(|p| d.is_at(p)));
        doc.path = path;
        if info.format == SaveFormat::Csv {
            doc.csv = info.csv;
            doc.incomplete = info.incomplete;
        }
        doc.untouched = None;
        doc.dirty = true;
        doc.copies.key = Some(key.to_string());
        Ok(doc.info())
    }

    pub fn discard_recovery(&mut self, key: &str) -> EngineResult<()> {
        if let Some(recoveries) = &self.recoveries {
            recoveries.remove(known(key)?);
        }
        Ok(())
    }
}
