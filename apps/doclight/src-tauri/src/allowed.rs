//! The files the user has pointed at. The page may read or write other files than its
//! documents only if they are here, so a script that got into it could not reach the rest.

use std::collections::HashSet;
use std::path::{Component, Path};
use std::sync::{Mutex, PoisonError};

use crate::error::{Code, Error, Result};
use crate::recent::RecentFiles;

#[derive(Default)]
pub struct Allowed(Mutex<HashSet<String>>);

/// Compared as text, because the page gives back what it received. Asking the disk about
/// a path like `\\server\x` would already send the user's credentials there.
fn key(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

impl Allowed {
    /// A file, or a folder with the files right inside.
    pub fn add<P: AsRef<Path>>(&self, paths: impl IntoIterator<Item = P>) {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.extend(paths.into_iter().map(|p| key(p.as_ref())));
    }

    pub fn check(&self, path: &Path, recent: &RecentFiles) -> Result<()> {
        let plain = path.is_absolute() && !path.components().any(|c| c == Component::ParentDir);
        let known = || {
            let all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            all.contains(&key(path)) || path.parent().is_some_and(|folder| all.contains(&key(folder)))
        };
        if plain && (known() || recent.has(path)) {
            return Ok(());
        }
        Err(Error::new(Code::AccessDenied, "not chosen by the user"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    #[test]
    fn only_what_the_user_pointed_at() {
        let dir = Folder::new();
        let recent = RecentFiles::new(dir.0.join("recent.json"));
        let allowed = Allowed::default();
        let may = |path: &str| allowed.check(Path::new(path), &recent).is_ok();
        assert!(!may("C:\\d\\a.png"));
        allowed.add(["C:\\d\\a.png", "C:\\letters"]);
        recent.add(Path::new("C:\\r\\b.docx"));
        for path in ["C:\\d\\a.png", "c:\\D\\A.PNG", "C:\\letters\\Ana.docx", "C:\\r\\b.docx"] {
            assert!(may(path), "{path}");
        }
        let no = ["C:\\d\\b.png", "C:\\r\\c.docx", "C:\\letters\\sub\\x", "C:\\letters\\..\\secret.txt", "a.png", "", "\\\\server\\a.png"];
        for path in no {
            assert!(!may(path), "{path}");
        }
    }
}
