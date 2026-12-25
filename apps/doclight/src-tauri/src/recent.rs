//! The list of recent files, in a small JSON file.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::disk;

const MAX: usize = 30;

/// Mirrors `RecentFile` in `backend.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub path: PathBuf,
    pub name: String,
    pub folder: PathBuf,
    pub opened_at: u64,
}

pub struct RecentFiles {
    file: PathBuf,
    turn: Mutex<()>,
}

impl RecentFiles {
    pub fn new(file: PathBuf) -> Self {
        RecentFiles { file, turn: Mutex::new(()) }
    }

    pub fn list(&self) -> Vec<Recent> {
        std::fs::read(&self.file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    /// The list is a convenience: failing to keep it is not an error for the user.
    fn change(&self, edit: impl FnOnce(&mut Vec<Recent>)) {
        let _turn = self.turn.lock();
        let mut list = self.list();
        edit(&mut list);
        if let Ok(bytes) = serde_json::to_vec(&list) {
            let _ = disk::write_own(&self.file, &bytes);
        }
    }

    pub fn add(&self, path: &Path) {
        self.change(|list| {
            list.retain(|r| !same(&r.path, path));
            let folder = path.parent().unwrap_or(Path::new("")).to_path_buf();
            list.insert(0, Recent { path: path.to_path_buf(), name: crate::documents::name(path), folder, opened_at: disk::now() });
            list.truncate(MAX);
        });
    }

    pub fn has(&self, path: &Path) -> bool {
        self.list().iter().any(|r| same(&r.path, path))
    }

    pub fn forget(&self, path: &Path) {
        self.change(|list| list.retain(|r| !same(&r.path, path)));
    }

    pub fn clear(&self) {
        self.change(Vec::clear);
    }
}

/// Without touching the disk: a recent file may be on a drive that is not connected.
fn same(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    #[test]
    fn newest_first_without_repeats() {
        let dir = Folder::new();
        let recent = RecentFiles::new(dir.0.join("recent.json"));
        assert!(recent.list().is_empty());
        for path in ["C:\\d\\a.docx", "C:\\d\\b.docx", "C:\\D\\A.docx"] {
            recent.add(Path::new(path));
        }
        let names = || recent.list().iter().map(|r| r.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(), ["A.docx", "b.docx"]);
        recent.forget(Path::new("c:\\d\\B.docx"));
        assert_eq!(names(), ["A.docx"]);
        (0..40).for_each(|n| recent.add(Path::new(&format!("C:\\{n}.md"))));
        assert_eq!(recent.list().len(), MAX);
        recent.clear();
        assert!(names().is_empty());
        dir.file("recent.json", b"{broken");
        assert!(recent.list().is_empty());
    }
}
