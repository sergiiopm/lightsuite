//! Reading and writing files without ever leaving one half written.

use std::hash::{DefaultHasher, Hasher};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::error::{is_read_only, Code, Error, Result};

/// Larger files are refused before reading them.
const MAX_FILE: u64 = 1 << 30;

/// What a file was like when Doclight last read or wrote it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stamp {
    modified: u64,
    length: u64,
    /// Of the content, so that a backup tool touching the date is not a change.
    hash: u64,
}

impl Stamp {
    fn new(meta: &std::fs::Metadata, bytes: &[u8]) -> Stamp {
        Stamp { modified: modified(meta), length: meta.len(), hash: hash(bytes) }
    }

    /// Whether date and size are still the same, without reading the file.
    pub fn looks_like(&self, meta: &std::fs::Metadata) -> bool {
        self.modified == modified(meta) && self.length == meta.len()
    }

    pub fn same_content(&self, other: &Stamp) -> bool {
        self.length == other.length && self.hash == other.hash
    }
}

fn modified(meta: &std::fs::Metadata) -> u64 {
    let time = meta.modified().unwrap_or(UNIX_EPOCH);
    time.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64)
}

fn hash(bytes: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    hasher.write(bytes);
    hasher.finish()
}

/// Milliseconds since 1970.
pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub fn read(path: &Path) -> Result<(Vec<u8>, Stamp)> {
    let run = || -> std::io::Result<Option<(Vec<u8>, Stamp)>> {
        let mut file = std::fs::File::open(path)?;
        let meta = file.metadata()?;
        if meta.len() > MAX_FILE {
            return Ok(None);
        }
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        file.read_to_end(&mut bytes)?;
        let stamp = Stamp::new(&meta, &bytes);
        Ok(Some((bytes, stamp)))
    };
    run().map_err(|e| Error::io(&e, path))?.ok_or_else(|| Code::TooLarge.into())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    Write,
    ReadOnly,
    InUse,
}

/// Whether the file could be saved now. It is not modified.
pub fn access(path: &Path) -> Access {
    if is_read_only(path) {
        return Access::ReadOnly;
    }
    match std::fs::OpenOptions::new().append(true).open(path) {
        Ok(_) => Access::Write,
        Err(e) if Error::io(&e, path).code == Code::InUse => Access::InUse,
        Err(_) => Access::ReadOnly,
    }
}

/// Replaces `path` with `bytes` in one step: they go to a temporary file in the
/// same folder, reach the disk, and only then take the place of the old file.
/// If anything fails the old file is as it was.
pub fn write(path: &Path, bytes: &[u8]) -> Result<Stamp> {
    // Saving through a symbolic link keeps the link.
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let exists = match std::fs::metadata(&real) {
        Ok(m) if m.is_dir() => return Err(Code::AccessDenied.into()),
        Ok(_) => true,
        Err(_) => false,
    };
    if exists {
        // Find out now that Word has it open, before writing anything.
        std::fs::OpenOptions::new().append(true).open(&real).map_err(|e| Error::io(&e, &real))?;
    }
    let temp = temporary(&real);
    let result = (|| {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        replace(&temp, &real, exists)?;
        std::fs::metadata(&real)
    })();
    match result {
        Ok(meta) => Ok(Stamp::new(&meta, bytes)),
        Err(e) => {
            let _ = std::fs::remove_file(&temp);
            Err(Error::io(&e, &real))
        }
    }
}

fn temporary(target: &Path) -> PathBuf {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    target.with_file_name(format!("~doclight-{}-{n}.tmp", std::process::id()))
}

fn replace(temp: &Path, target: &Path, exists: bool) -> std::io::Result<()> {
    #[cfg(windows)]
    if exists {
        use windows::core::HSTRING;
        use windows::Win32::Storage::FileSystem::{ReplaceFileW, REPLACEFILE_IGNORE_MERGE_ERRORS};
        // Unlike a rename it keeps permissions, creation date and alternate
        // streams. Some network drives don't support it.
        let (to, from) = (HSTRING::from(target), HSTRING::from(temp));
        if unsafe { ReplaceFileW(&to, &from, None, REPLACEFILE_IGNORE_MERGE_ERRORS, None, None) }.is_ok() {
            return Ok(());
        }
    }
    let _ = exists;
    std::fs::rename(temp, target)
}

/// For comparing paths written in different ways.
pub fn identity(path: &Path) -> String {
    let full = std::fs::canonicalize(path).or_else(|_| {
        // Not created yet: the folder still tells two spellings apart.
        let folder = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
        std::fs::canonicalize(folder).map(|f| f.join(path.file_name().unwrap_or_default()))
    });
    full.unwrap_or_else(|_| path.to_path_buf()).to_string_lossy().to_lowercase()
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub struct Folder(pub PathBuf);
    impl Folder {
        pub fn new() -> Folder {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("doclight-test-{}-{n}", std::process::id()));
            std::fs::create_dir_all(&path).unwrap();
            Folder(path)
        }
        pub fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        }
        pub fn names(&self) -> Vec<String> {
            let mut names: Vec<String> =
                std::fs::read_dir(&self.0).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            names.sort();
            names
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// As Word opens a document: others may read it but not write it.
    pub fn lock(path: &Path) -> std::fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new().read(true).write(true).share_mode(1).open(path).unwrap()
    }

    #[test]
    fn replaces_in_one_step() {
        let dir = Folder::new();
        let path = dir.file("Año 1.docx", b"one");
        let stamp = write(&path, b"two").unwrap();
        assert_eq!(read(&path).unwrap(), (b"two".to_vec(), stamp));
        write(&dir.0.join("new.docx"), b"x").unwrap();
        assert_eq!(dir.names(), ["Año 1.docx", "new.docx"]);
    }

    #[test]
    fn a_failed_save_leaves_everything_as_it_was() {
        let dir = Folder::new();
        let path = dir.file("a.docx", b"original");
        let word = lock(&path);
        assert_eq!(access(&path), Access::InUse);
        assert_eq!(read(&path).unwrap().0, b"original");
        assert_eq!(write(&path, b"new").unwrap_err().code, Code::InUse);
        drop(word);
        let mut permissions = std::fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&path, permissions.clone()).unwrap();
        assert_eq!(access(&path), Access::ReadOnly);
        assert_eq!(write(&path, b"new").unwrap_err().code, Code::ReadOnly);
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        std::fs::set_permissions(&path, permissions).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        assert_eq!(dir.names(), ["a.docx"]);
        assert_eq!(write(&dir.0.join("missing/a.docx"), b"x").unwrap_err().code, Code::NotFound);
        assert_eq!(write(&dir.0, b"x").unwrap_err().code, Code::AccessDenied);
        assert_eq!(access(&path), Access::Write);
    }

    #[test]
    fn a_reader_does_not_block_a_save() {
        let dir = Folder::new();
        let path = dir.file("a.docx", b"original");
        let reader = std::fs::File::open(&path).unwrap();
        write(&path, b"new").unwrap();
        drop(reader);
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
    }

    #[test]
    fn one_file_has_one_identity() {
        let dir = Folder::new();
        let path = dir.file("a.docx", b"");
        assert_eq!(identity(&path), identity(&dir.0.join("sub/..").join("A.DOCX")));
        assert_eq!(identity(&dir.0.join("new.txt")), identity(&dir.0.join("NEW.txt")));
    }
}
