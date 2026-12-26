//! Reading and writing files without ever leaving one half written.

use std::hash::{DefaultHasher, Hasher};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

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

/// Replaces a document with `bytes`: they go to a temporary file in the same folder,
/// reach the disk, and only then take the place of the old file, which has another name
/// meanwhile. If anything fails the old file is as it was, or the error (`CopyKept`)
/// says where the new one is. There is always a whole copy on the disk.
pub fn write(path: &Path, bytes: &[u8]) -> Result<Stamp> {
    write_with(path, bytes, swap, |from, to| std::fs::rename(from, to))
}

/// The same for a file that is written a piece at a time, because it can be too big for the memory.
pub fn write_pieces(path: &Path, fill: impl FnOnce(&mut std::fs::File) -> Result<()>) -> Result<()> {
    write_filled(path, fill, |temp, copy| std::fs::copy(temp, copy).map(drop), swap, |from, to| std::fs::rename(from, to)).map(drop)
}

/// The same for a file of Doclight itself. A plain rename loses permissions and streams,
/// but it is a single step even if the process dies in the middle.
pub fn write_own(path: &Path, bytes: &[u8]) -> Result<Stamp> {
    let no_swap = |_: &Path, _: &Path, _: &Path| Err(std::io::ErrorKind::Unsupported.into());
    write_with(path, bytes, no_swap, |from, to| std::fs::rename(from, to))
}

/// `swap(new, target, old)` and `rename(from, to)` are apart so that tests can make them fail.
fn write_with(
    path: &Path,
    bytes: &[u8],
    swap: impl Fn(&Path, &Path, &Path) -> std::io::Result<()>,
    rename: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<Stamp> {
    let fill = |file: &mut std::fs::File| file.write_all(bytes).map_err(|e| Error::io(&e, path));
    let again = |_: &Path, copy: &Path| {
        std::fs::OpenOptions::new().write(true).create_new(true).open(copy).and_then(|mut file| {
            file.write_all(bytes)?;
            file.sync_all()
        })
    };
    let meta = write_filled(path, fill, again, swap, rename)?;
    Ok(Stamp::new(&meta, bytes))
}

/// `again(temp, copy)` writes the content once more, if the temporary file cannot be moved.
fn write_filled(
    path: &Path,
    fill: impl FnOnce(&mut std::fs::File) -> Result<()>,
    again: impl Fn(&Path, &Path) -> std::io::Result<()>,
    swap: impl Fn(&Path, &Path, &Path) -> std::io::Result<()>,
    rename: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<std::fs::Metadata> {
    // Saving through a symbolic link keeps the link.
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let existed = match std::fs::metadata(&real) {
        Ok(m) if m.is_dir() => return Err(Code::AccessDenied.into()),
        Ok(_) => true,
        Err(_) => false,
    };
    if existed {
        // Find out now that Word has it open, before writing anything.
        std::fs::OpenOptions::new().append(true).open(&real).map_err(|e| Error::io(&e, &real))?;
    }
    let temp = temporary(&real);
    let created = std::fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|e| Error::io(&e, &real));
    let written = created.and_then(|mut file| {
        fill(&mut file)?;
        file.sync_all().map_err(|e| Error::io(&e, &real))
    });
    if let Err(e) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(e);
    }
    if let Err(e) = replace(&temp, &real, existed, swap, &rename) {
        return Err(match real.try_exists() {
            Ok(false) if existed => match keep(&temp, &real, again, rename) {
                Some(copy) => Error::new(Code::CopyKept, copy.display()),
                None => Error::io(&e, &real),
            },
            // The drive does not answer: the temporary file may be the only copy.
            Err(_) if existed => Error::io(&e, &real),
            _ => {
                let _ = std::fs::remove_file(&temp);
                Error::io(&e, &real)
            }
        });
    }
    if existed {
        clean(&real);
    }
    std::fs::metadata(&real).map_err(|e| Error::io(&e, &real))
}

/// `~doclight-<document>-<process>-<number>.tmp`
fn temporary(target: &Path) -> PathBuf {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    target.with_file_name(format!("{}{}-{n}{TEMPORARY}", mark(target), std::process::id()))
}

const TEMPORARY: &str = ".tmp";

fn mark(target: &Path) -> String {
    let name = target.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    format!("~doclight-{:016x}-", hash(name.as_bytes()))
}

/// Removes what a Doclight that was killed while saving this same document left beside it. Only
/// after saving over the document: if it was missing, they may be the only copy of it.
fn clean(target: &Path) {
    let mark = mark(target);
    let Some(Ok(entries)) = target.parent().map(std::fs::read_dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let ours = name.to_str().is_some_and(|n| n.starts_with(&mark) && n.ends_with(TEMPORARY));
        // A recent one may be of another PC that is saving in the same network folder.
        let old = || entry.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age > ABANDONED));
        if ours && old() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Everything a killed Doclight was writing in a folder of its own.
pub fn clean_own(folder: &Path) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        if entry.file_name().to_str().is_some_and(|n| n.starts_with("~doclight-") && n.ends_with(TEMPORARY)) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

const ABANDONED: Duration = Duration::from_secs(600);

/// Puts the new file in place of the target, by any means.
fn replace(
    temp: &Path,
    target: &Path,
    existed: bool,
    swap: impl Fn(&Path, &Path, &Path) -> std::io::Result<()>,
    rename: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> std::io::Result<()> {
    if !existed {
        return rename(temp, target);
    }
    let old = temporary(target);
    let mut result = swap(temp, target, &old).or_else(|_| rename(temp, target));
    // It failed half way: the target has already changed its name. An antivirus or a
    // sync client usually lets go of the new file soon.
    let start = Instant::now();
    let mut tries = 0;
    while result.is_err() && matches!(target.try_exists(), Ok(false)) && (tries < LEAST_TRIES || start.elapsed() < PATIENCE) {
        tries += 1;
        std::thread::sleep(Duration::from_millis(50));
        result = rename(temp, target);
    }
    if result.is_ok() {
        let _ = std::fs::remove_file(&old);
    } else if matches!(target.try_exists(), Ok(false)) {
        let _ = rename(&old, target);
    }
    result
}

const PATIENCE: Duration = Duration::from_secs(1);
/// On a busy PC that time may be over before the first one.
const LEAST_TRIES: u32 = 3;

/// `ReplaceFileW`, which unlike a rename keeps permissions, creation date and alternate
/// streams. Some network drives don't support it. Without a name for the old file, its
/// error 1176 would mean that the old file is gone.
fn swap(new: &Path, target: &Path, old: &Path) -> std::io::Result<()> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::{ReplaceFileW, REPLACEFILE_IGNORE_MERGE_ERRORS};
    let (target, new, old) = (HSTRING::from(target), HSTRING::from(new), HSTRING::from(old));
    Ok(unsafe { ReplaceFileW(&target, &new, &old, REPLACEFILE_IGNORE_MERGE_ERRORS, None, None) }?)
}

/// The target is gone and nothing could take its place. Leaves the new content beside it with a
/// name that the user can open, and says which.
fn keep(
    temp: &Path,
    target: &Path,
    again: impl Fn(&Path, &Path) -> std::io::Result<()>,
    rename: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Option<PathBuf> {
    let stem = target.file_stem().unwrap_or_default().to_string_lossy();
    let extension = target.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let names = (1..100).map(|n| target.with_file_name(format!("{stem} (Doclight {n}){extension}")));
    let copy = names.into_iter().find(|p| matches!(p.try_exists(), Ok(false)));
    if let Some(copy) = copy {
        if rename(temp, &copy).is_ok() {
            return Some(copy);
        }
        // Whoever holds the temporary file does not hold a new one.
        if again(temp, &copy).is_ok() {
            let _ = std::fs::remove_file(temp);
            return Some(copy);
        }
        let _ = std::fs::remove_file(&copy);
    }
    temp.exists().then(|| temp.to_path_buf())
}

/// Those that exist, as they were given. Only a clear "no" counts as missing.
pub fn existing(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    paths.into_iter().filter(|p| !matches!(p.try_exists(), Ok(false))).collect()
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

    type Step = dyn Fn(&Path, &Path) -> std::io::Result<()>;
    const HELD: i32 = 32;
    fn failed<T>(code: i32) -> std::io::Result<T> {
        Err(std::io::Error::from_raw_os_error(code))
    }
    fn contents(dir: &Folder) -> Vec<(String, Vec<u8>)> {
        dir.names().into_iter().map(|n| (n.clone(), std::fs::read(dir.0.join(n)).unwrap())).collect()
    }

    /// Each documented error of `ReplaceFileW`, and what it leaves, followed by every way
    /// in which the next steps can go.
    #[test]
    fn a_save_never_ends_without_a_copy_on_the_disk() {
        type Swap = fn(&Path, &Path, &Path) -> std::io::Result<()>;
        // ERROR_UNABLE_TO_REMOVE_REPLACED: nothing moved.
        let removed: Swap = |_, _, _| failed(1175);
        // ERROR_UNABLE_TO_MOVE_REPLACEMENT: nothing moved, as we give a name for the old file...
        let moved: Swap = |_, _, _| failed(1176);
        // ...and what it does without one, in case some network drive ignores it.
        let gone: Swap = |_, target, _| std::fs::remove_file(target).and_then(|()| failed(1176));
        // ERROR_UNABLE_TO_MOVE_REPLACEMENT_2: the old file has its other name.
        let half: Swap = |_, target, old| std::fs::rename(target, old).and_then(|()| failed(1177));
        // Not supported there.
        let unsupported: Swap = |_, _, _| failed(50);

        let works: &Step = &|a, b| std::fs::rename(a, b);
        let never: &Step = &|_, _| failed(HELD);
        let is_new = |from: &Path| std::fs::read(from).is_ok_and(|b| b == b"new");
        // Somebody holds the new file, but not the old one.
        let only_old: &Step = &move |a, b| if is_new(a) { failed(HELD) } else { std::fs::rename(a, b) };

        let new = |name: &str| (name.to_string(), b"new".to_vec());
        let old = |name: &str| (name.to_string(), b"old".to_vec());
        for (name, swap) in [("1175", removed), ("1176", moved), ("1176 gone", gone), ("1177", half), ("50", unsupported)] {
            let save = |rename: &Step| {
                let dir = Folder::new();
                let path = dir.file("a.docx", b"old");
                let result = write_with(&path, b"new", swap, rename);
                (result.map(|_| ()), contents(&dir), dir)
            };
            let (result, files, _dir) = save(works);
            assert_eq!((result, files), (Ok(()), vec![new("a.docx")]), "{name}");

            let (result, files, dir) = save(only_old);
            let error = result.unwrap_err();
            if name == "1176 gone" {
                assert_eq!((error.code, files), (Code::CopyKept, vec![new("a (Doclight 1).docx")]));
                assert!(Path::new(&error.detail).ends_with("a (Doclight 1).docx"), "{error:?}");
            } else {
                assert_eq!((error.code, files), (Code::InUse, vec![old("a.docx")]), "{name}");
            }
            drop(dir);

            let (result, files, _dir) = save(never);
            let error = result.unwrap_err();
            match name {
                "1176 gone" => assert_eq!((error.code, files), (Code::CopyKept, vec![new("a (Doclight 1).docx")])),
                // The old one could not come back either: both stay.
                "1177" => {
                    assert_eq!((error.code, files.len()), (Code::CopyKept, 2));
                    assert!(files.contains(&new("a (Doclight 1).docx")) && files.iter().any(|f| f.1 == b"old"));
                }
                _ => assert_eq!((error.code, files), (Code::InUse, vec![old("a.docx")]), "{name}"),
            }
        }
    }

    #[test]
    fn waits_for_who_holds_the_new_file_and_names_it_if_it_cannot_be_copied() {
        let dir = Folder::new();
        let path = dir.file("a.docx", b"old");
        let half = |_: &Path, target: &Path, old: &Path| std::fs::rename(target, old).and_then(|()| failed(1177));
        let tries = std::cell::Cell::new(0);
        let third = |a: &Path, b: &Path| {
            tries.set(tries.get() + 1);
            if tries.get() < 3 {
                failed(HELD)
            } else {
                std::fs::rename(a, b)
            }
        };
        write_with(&path, b"new", half, third).unwrap();
        assert_eq!(contents(&dir), [("a.docx".to_string(), b"new".to_vec())]);
        // With a hundred copies already there, the temporary file itself is the copy.
        (1..100).for_each(|n| _ = dir.file(&format!("a (Doclight {n}).docx"), b"x"));
        let error = write_with(&path, b"newer", half, |_, _| failed(HELD)).unwrap_err();
        assert_eq!((error.code, std::fs::read(&error.detail).unwrap()), (Code::CopyKept, b"newer".to_vec()));
    }

    #[test]
    fn a_file_in_pieces_is_whole_or_is_not_there() {
        let dir = Folder::new();
        let path = dir.file("a.pdf", b"old");
        let two = |file: &mut std::fs::File| {
            file.write_all(b"one ").unwrap();
            file.write_all(b"two").map_err(Error::unknown)
        };
        write_pieces(&path, two).unwrap();
        write_pieces(&dir.0.join("b.pdf"), two).unwrap();
        assert_eq!(contents(&dir), [("a.pdf".to_string(), b"one two".to_vec()), ("b.pdf".to_string(), b"one two".to_vec())]);
        let half = |file: &mut std::fs::File| {
            file.write_all(b"half").unwrap();
            Err(Code::Unknown.into())
        };
        for name in ["a.pdf", "c.pdf"] {
            assert_eq!(write_pieces(&dir.0.join(name), half).unwrap_err().code, Code::Unknown);
        }
        let reader = lock(&path);
        assert_eq!(write_pieces(&path, |_| unreachable!()).unwrap_err().code, Code::InUse);
        drop(reader);
        assert_eq!((dir.names(), std::fs::read(&path).unwrap()), (vec!["a.pdf".to_string(), "b.pdf".into()], b"one two".to_vec()));
    }

    #[test]
    fn removes_what_a_killed_save_left_but_never_the_only_copy() {
        let dir = Folder::new();
        let path = dir.file("a.docx", b"old");
        let long_ago = SystemTime::now() - Duration::from_secs(3600);
        let left = |of: &str, n: u32, time: SystemTime| {
            let name = format!("{}77-{n}.tmp", mark(Path::new(of)));
            let file = std::fs::File::create(dir.0.join(&name)).unwrap();
            file.set_modified(time).unwrap();
            name
        };
        let (_, recent, other) = (left("A.DOCX", 1, long_ago), left("a.docx", 2, SystemTime::now()), left("b.docx", 3, long_ago));
        dir.file("~doclight-notes.tmp", b"of somebody");
        write(&path, b"new").unwrap();
        let mut expected = vec!["a.docx".to_string(), recent, other.clone(), "~doclight-notes.tmp".into()];
        expected.sort();
        assert_eq!(dir.names(), expected);
        let own = Folder::new();
        own.file("~doclight-1-2.tmp", b"");
        own.file("key.json", b"");
        clean_own(&own.0);
        assert_eq!(own.names(), ["key.json"]);
        // b.docx is missing, so its leftover may be all there is.
        write(&dir.0.join("b.docx"), b"new").unwrap();
        assert!(dir.names().contains(&other));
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
    fn says_which_files_exist() {
        let dir = Folder::new();
        let (yes, no) = (dir.file("Ana.docx", b""), dir.0.join("Eva.docx"));
        assert_eq!(existing(vec![no.clone(), dir.0.join("ana.DOCX"), yes.clone(), dir.0.join("no/a.docx")]), [dir.0.join("ana.DOCX"), yes]);
        assert!(existing(vec![no]).is_empty());
    }

    #[test]
    fn one_file_has_one_identity() {
        let dir = Folder::new();
        let path = dir.file("a.docx", b"");
        assert_eq!(identity(&path), identity(&dir.0.join("sub/..").join("A.DOCX")));
        assert_eq!(identity(&dir.0.join("new.txt")), identity(&dir.0.join("NEW.txt")));
    }
}
