//! The installers that Lightsuite carries, in the folder `apps` beside its exe, with the list that `apps.mjs` writes.

use std::fs::{File, OpenOptions};
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::installed::Id;
use crate::place::Place;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Entry {
    pub id: Id,
    pub version: String,
    file: String,
    size: u64,
    sha256: String,
}

#[derive(Debug, Default)]
pub struct Carried {
    pub folder: PathBuf,
    list: Vec<Entry>,
}

/// An installer that is what it was when it was packed. While it is held, nobody can change it.
pub struct Sound {
    pub path: PathBuf,
    _held: File,
}

impl Carried {
    /// Those that are beside the exe. A test brings its own, and without them it sees the real ones.
    pub fn of(place: &Place) -> Carried {
        let own = Some(place.local.join("apps")).filter(|folder| place.test && folder.is_dir());
        let beside = || std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.join("apps"))).unwrap_or_default();
        Carried::read(own.unwrap_or_else(beside))
    }

    /// With no list, or one that cannot be read, nothing can be installed and the window says why when it is asked to.
    pub fn read(folder: PathBuf) -> Carried {
        let list = std::fs::read(folder.join("apps.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Carried { folder, list }
    }

    pub fn get(&self, id: Id) -> Option<&Entry> {
        self.list.iter().find(|entry| entry.id == id)
    }

    pub fn check(&self, entry: &Entry) -> Option<Sound> {
        // Only a name: the list cannot point out of its folder.
        let name = Path::new(&entry.file).file_name().filter(|name| *name == entry.file.as_str())?;
        sound(&self.folder.join(name), entry.size, &entry.sha256)
    }

    /// The four are here, as they were packed. An installer of Lightsuite that is cut leaves its exe without them.
    pub fn is_whole(&self) -> bool {
        Id::ALL.iter().all(|id| self.get(*id).is_some_and(|entry| self.check(entry).is_some()))
    }
}

/// The file, if it has that size and that sum.
pub fn sound(path: &Path, size: u64, sha256: &str) -> Option<Sound> {
    const SHARE_READ: u32 = 1;
    let mut file = OpenOptions::new().read(true).share_mode(SHARE_READ).open(path).ok()?;
    (file.metadata().ok()?.len() == size).then_some(())?;
    let mut hasher = Sha256::new();
    let mut piece = vec![0; 1 << 16];
    loop {
        match file.read(&mut piece).ok()? {
            0 => break,
            size => hasher.update(&piece[..size]),
        }
    }
    let seen: String = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
    seen.eq_ignore_ascii_case(sha256).then_some(Sound { path: path.into(), _held: file })
}

/// Whether what Lightsuite carries is newer. A version that is not understood is left as it is.
pub fn newer(offered: &str, installed: &str) -> bool {
    matches!((Version::parse(offered), Version::parse(installed)), (Ok(offered), Ok(installed)) if offered.cmp_precedence(&installed).is_gt())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    /// Four very small ones with their list, as `apps.mjs` leaves the real ones.
    pub fn pack(folder: &Path) {
        std::fs::create_dir_all(folder).unwrap();
        let list = ["doclight", "sheetlight", "slidelight", "prooflight"].map(|id| {
            std::fs::write(folder.join(id), b"abc").unwrap();
            format!(r#"{{"id":"{id}","version":"1.0.0","file":"{id}","size":3,"sha256":"{ABC}"}}"#)
        });
        std::fs::write(folder.join("apps.json"), format!("[{}]", list.join(","))).unwrap();
    }

    #[test]
    fn the_order_of_the_versions() {
        let order = ["0.2.6", "1.0.0-beta.2", "1.0.0-beta.4", "1.0.0-beta.10", "1.0.0", "1.0.1-beta.1", "1.1.0"];
        for (i, one) in order.iter().enumerate() {
            for (j, other) in order.iter().enumerate() {
                assert_eq!(newer(one, other), i > j, "{one} after {other}");
            }
        }
        for odd in ["", "1", "beta", "1.0.0.0"] {
            assert!(!newer("1.0.0", odd) && !newer(odd, "1.0.0"), "{odd}");
        }
    }

    /// SHA-256 of "abc", from FIPS 180.
    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    #[test]
    fn a_damaged_installer_is_noticed() {
        let folder = Folder::new();
        let list = |file: &str| format!(r#"[{{"id":"doclight","version":"1.0.0","file":{file:?},"size":3,"sha256":"{ABC}"}}]"#);
        folder.file("apps.json", list("setup.exe").as_bytes());
        let file = folder.file("setup.exe", b"abc");
        let carried = Carried::read(folder.0.clone());
        let entry = carried.get(Id::Doclight).unwrap();
        assert!(carried.get(Id::Prooflight).is_none());
        let sound = carried.check(entry).unwrap();
        assert!(std::fs::write(&file, b"abd").is_err(), "it changed while it was held");
        drop(sound);
        for bad in [&b"abd"[..], b"ab", b"abcd", b""] {
            std::fs::write(&file, bad).unwrap();
            assert!(carried.check(entry).is_none(), "{bad:?}");
        }
        std::fs::remove_file(&file).unwrap();
        assert!(carried.check(entry).is_none());
        // Out of its folder, even if it is sound.
        folder.file("abc.exe", b"abc");
        std::fs::create_dir(folder.0.join("apps")).unwrap();
        std::fs::write(folder.0.join("apps/apps.json"), list("..\\abc.exe")).unwrap();
        let carried = Carried::read(folder.0.join("apps"));
        assert!(carried.check(carried.get(Id::Doclight).unwrap()).is_none());
    }

    #[test]
    fn a_damaged_list_carries_nothing() {
        let folder = Folder::new();
        assert!(Carried::read(folder.0.clone()).list.is_empty());
        folder.file("apps.json", b"[{\"id\":\"doclight\"");
        assert!(Carried::read(folder.0.clone()).list.is_empty());
    }

    #[test]
    fn whole_with_the_four_of_them() {
        let folder = Folder::new();
        let is_whole = || Carried::read(folder.0.clone()).is_whole();
        assert!(!is_whole());
        pack(&folder.0);
        assert!(is_whole());
        folder.file("prooflight", b"ab");
        assert!(!is_whole());
        pack(&folder.0);
        let three = format!(r#"[{{"id":"doclight","version":"1.0.0","file":"doclight","size":3,"sha256":"{ABC}"}}]"#);
        folder.file("apps.json", three.as_bytes());
        assert!(!is_whole());
    }
}
