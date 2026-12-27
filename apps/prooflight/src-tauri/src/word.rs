//! What is on screen as a Word document. The work is `pdf::word`, and here are its file and its progress.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use pdf::word::{Lost, Stage};
use serde::Serialize;
use tauri::ipc::Channel;

use crate::commands::{work, Documents, Permits, Recents};
use crate::documents::{name, Store};
use crate::error::{Code, Error, Result};
use crate::jobs::{Progress, Step};
use crate::{disk, recognise, system};

#[derive(Debug, Serialize)]
pub struct Loss {
    pub what: &'static str,
    /// From 1.
    pub pages: Vec<usize>,
}

#[derive(Debug, Serialize)]
pub struct Word {
    pub path: PathBuf,
    pub name: String,
    pub bytes: usize,
    pub lost: Vec<Loss>,
    /// The language of a scan that Windows cannot read well on this PC.
    pub missing: Option<&'static str>,
    /// Why nobody read the scans, if it can be put right.
    pub unread: Option<Code>,
}

/// As the window calls them, see `WordLoss` in `backend.ts`.
fn called(lost: Lost) -> &'static str {
    match lost {
        Lost::Unread => "unread",
        Lost::Scan => "scan",
        Lost::Drawing => "drawing",
        Lost::Turned => "turned",
        Lost::Hidden => "hidden",
        Lost::Background => "background",
        Lost::Equation => "equation",
        Lost::Notes => "notes",
        Lost::Cut => "cut",
        Lost::LineNumbers => "lineNumbers",
        Lost::Letters => "letters",
        Lost::Recognised => "recognised",
    }
}

/// Whether the file can be written now, asked before the long work. One that is open in Word cannot.
fn free(path: &Path) -> Result<()> {
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("docx")) {
        return Err(Error::new(Code::UnsupportedFormat, path.display()));
    }
    match std::fs::OpenOptions::new().write(true).open(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(Error::io(&e, path)),
        _ => Ok(()),
    }
}

fn make(store: &Store, id: &str, path: &Path, progress: &Progress) -> Result<Word> {
    free(path)?;
    let (file, password) = store.result(id)?;
    let desk = store.desk();
    // First the text of the pages that are only a picture. Those that cannot be read go as a picture, which is said, as they all
    // do when Windows has no reader.
    let read = recognise::whole(desk, file.bytes.clone(), password.clone(), &|done, total| if total == 0 { progress.at(0, 0) } else { progress.reading(done, total) });
    if progress.stopped() {
        return Err(Code::Stopped.into());
    }
    let unread = read.is_err().then(|| (!recognise::ready()).then_some(Code::NoReader)).flatten();
    let (bytes, missing) = read.map_or((None, None), |(outcome, found)| (Some(outcome.bytes), found.missing));
    let bytes = bytes.as_deref().unwrap_or(&file.bytes);
    let mut pages = 0;
    let made = pdf::word::convert(&desk.program, &desk.pdfium, bytes, password.as_deref(), &mut |stage| match stage {
        Stage::Page(at, total) => {
            pages = total;
            progress.at(at, total)
        }
        Stage::Writing => progress.at(pages, pages),
    })?;
    // Stopped, also between the last page and the disk.
    let made = made.filter(|_| !progress.stopped()).ok_or(Code::Stopped)?;
    crate::trouble::slow_disk();
    let stamp = disk::write(path, &made.bytes)?;
    if !disk::read(path).is_ok_and(|(_, found)| found.same_content(&stamp)) {
        return Err(Code::NotWritten.into());
    }
    let lost = made.lost.into_iter().map(|l| Loss { what: called(l.what), pages: l.pages.into_iter().map(|p| p + 1).collect() }).collect();
    Ok(Word { path: path.to_path_buf(), name: name(path), bytes: made.bytes.len(), lost, missing, unread })
}

#[tauri::command]
pub async fn to_word(id: String, path: PathBuf, job: u64, steps: Channel<Step>, store: Documents<'_>, recent: Recents<'_>, allowed: Permits<'_>) -> Result<Word> {
    let (store, recent, allowed): (Arc<Store>, _, _) = (store.inner().clone(), recent.inner().clone(), allowed.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
        let tell = move |step| {
            let _ = steps.send(step);
        };
        store.long(&id, job, tell, |progress| make(&store, &id, &path, progress))
    })
    .await
}

#[tauri::command]
pub async fn open_word(path: PathBuf, recent: Recents<'_>, allowed: Permits<'_>) -> Result<()> {
    let (recent, allowed) = (recent.inner().clone(), allowed.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
        system::open_word(&path)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    #[test]
    fn a_file_in_use_is_said_before_the_work() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = Folder::new();
        let path = dir.0.join("a.docx");
        assert!(free(&path).is_ok(), "one that is not there yet");
        assert_eq!(free(&dir.0.join("a.pdf")).unwrap_err().code, Code::UnsupportedFormat);
        std::fs::write(&path, "x").unwrap();
        assert!(free(&path).is_ok());
        // As Word has it, others may only read.
        let _word = std::fs::OpenOptions::new().read(true).write(true).share_mode(1).open(&path).unwrap();
        assert_eq!(free(&path).unwrap_err().code, Code::InUse);
    }
}
