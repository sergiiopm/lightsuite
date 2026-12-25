//! What an app that was killed while saving left beside a deck. A later save of the same deck cleans it
//! too (`disk.rs`), but that may never come, and it can be as big as the deck.

use std::collections::BTreeSet;
use std::hash::{DefaultHasher, Hasher};
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use windows::core::{HSTRING, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_INVALID_PARAMETER};
use windows::Win32::Storage::FileSystem::GetDriveTypeW;
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

/// `DRIVE_REMOVABLE` and `DRIVE_FIXED`. In a folder of the network the file may be of another PC that is saving now,
/// and its process says nothing here.
const OWN_DRIVES: [u32; 2] = [2, 3];

/// Looks in the folders of these files. Takes what the disks take, so it goes in a thread of its own.
pub fn clear(files: impl IntoIterator<Item = PathBuf>) {
    let folders: BTreeSet<PathBuf> = files.into_iter().filter_map(|f| f.parent().map(Path::to_path_buf)).collect();
    folders.iter().filter(|f| is_here(f)).for_each(|f| clear_folder(f));
}

fn is_here(folder: &Path) -> bool {
    let Some(drive) = folder.to_str().and_then(|f| f.get(..3)).filter(|d| d.ends_with(":\\")) else { return false };
    OWN_DRIVES.contains(&unsafe { GetDriveTypeW(&HSTRING::from(drive)) })
}

fn clear_folder(folder: &Path) {
    let names: Vec<String> = std::fs::read_dir(folder).into_iter().flatten().flatten().filter_map(|e| e.file_name().into_string().ok()).collect();
    let left: Vec<(&String, u64, u32)> = names.iter().filter_map(|n| read(n).map(|(of, process)| (n, of, process))).collect();
    if left.is_empty() {
        return;
    }
    let present: BTreeSet<u64> = names.iter().map(|n| hash(n)).collect();
    for (name, of, process) in left {
        // Without its deck, it may be the only copy.
        if present.contains(&of) && !is_saving(process) {
            let path = folder.join(name);
            // Nobody else may have it open, neither to read it.
            if std::fs::OpenOptions::new().write(true).share_mode(0).open(&path).is_ok() {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

/// `~slidelight-<deck>-<process>-<number>.tmp`, as `temporary` of `disk.rs` writes it.
fn read(name: &str) -> Option<(u64, u32)> {
    let mut parts = name.strip_prefix("~slidelight-")?.strip_suffix(".tmp")?.split('-');
    let (of, process, number) = (parts.next()?, parts.next()?, parts.next()?);
    number.parse::<u32>().ok().filter(|_| parts.next().is_none() && of.len() == 16)?;
    Some((u64::from_str_radix(of, 16).ok()?, process.parse().ok()?))
}

/// The one of `disk.rs`, of the name in lower case.
fn hash(name: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    hasher.write(name.to_lowercase().as_bytes());
    hasher.finish()
}

/// Whether that process is a program like this one. In doubt, it is.
fn is_saving(process: u32) -> bool {
    let mut name = [0u16; 1024];
    let mut length = name.len() as u32;
    unsafe {
        let handle = match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process) {
            Ok(handle) => handle,
            Err(e) => return e.code() != ERROR_INVALID_PARAMETER.to_hresult(),
        };
        let known = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut length).is_ok();
        let _ = CloseHandle(handle);
        !known || std::env::current_exe().is_ok_and(|own| {
            let other = String::from_utf16_lossy(&name[..length as usize]);
            Path::new(&other).file_name() == own.file_name()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::{self, tests::Folder};

    /// A process that ended, so its number is of nobody.
    fn gone() -> u32 {
        let mut child = std::process::Command::new("cmd").args(["/c", "exit"]).spawn().unwrap();
        child.wait().unwrap();
        child.id()
    }

    #[test]
    fn reads_the_names_that_saving_writes() {
        let dir = Folder::new();
        let mut seen = Vec::new();
        disk::write_pieces(&dir.0.join("Año.PPTX"), |_| {
            seen = dir.names();
            Ok(())
        })
        .unwrap();
        assert_eq!(read(&seen[0]), Some((hash("año.pptx"), std::process::id())), "{seen:?}");
    }

    #[test]
    fn only_what_nobody_uses_goes() {
        let dir = Folder::new();
        let gone = gone();
        let left = |of: &str, process: u32, n: u32| format!("~slidelight-{:016x}-{process}-{n}.tmp", hash(of));
        let deck = dir.file("Deck.pptx", b"deck");
        dir.file(&left("deck.pptx", gone, 0), b"half");
        let stays = [
            left("deck.pptx", std::process::id(), 1),
            left("other.pptx", gone, 2),
            "~slidelight-notes.tmp".into(),
            left("deck.pptx", gone, 3) + ".bak",
            left("deck.pptx", gone, 4).replace("slidelight", "doclight"),
        ];
        stays.iter().for_each(|n| drop(dir.file(n, b"x")));
        let held = left("deck.pptx", gone, 5);
        let reader = std::fs::File::open(dir.file(&held, b"x")).unwrap();
        clear([deck.clone(), dir.0.join("missing.pptx")]);
        let mut expected: Vec<String> = stays.iter().cloned().chain([held.clone(), "Deck.pptx".into()]).collect();
        expected.sort();
        assert_eq!(dir.names(), expected);
        drop(reader);
        clear([deck]);
        assert!(!dir.names().contains(&held));
    }

    #[test]
    fn folders_of_the_network_are_left() {
        assert!(!is_here(Path::new("\\\\server\\share")) && !is_here(Path::new("relative")) && is_here(&std::env::temp_dir()));
    }
}
