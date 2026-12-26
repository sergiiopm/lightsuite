//! The version that an exe says of itself. The one that Windows lists is not enough: an installer in silence skips a file that is
//! in use, and lists the new version all the same.
//!
//! Windows reads it with a mapping of the file, and an installer that came at that moment would skip it. So the file is read
//! here, in a way that lets anybody write it meanwhile.

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::SystemTime;

type Seen = (u64, SystemTime, Option<String>);
/// Reading ten megabytes every two seconds would be a waste, so only when the file is another one.
static SEEN: Mutex<Option<HashMap<PathBuf, Seen>>> = Mutex::new(None);

pub fn of(exe: &Path) -> Option<String> {
    let meta = std::fs::metadata(exe).ok().filter(std::fs::Metadata::is_file)?;
    let (size, time) = (meta.len(), meta.modified().ok()?);
    if let Some((_, _, version)) =
        SEEN.lock().unwrap_or_else(PoisonError::into_inner).get_or_insert_default().get(exe).filter(|seen| (seen.0, seen.1) == (size, time))
    {
        return version.clone();
    }
    let mut bytes = Vec::new();
    // It may be being written. The next look finds another size or another time.
    open(exe).ok()?.read_to_end(&mut bytes).ok()?;
    let version = product_version(&bytes);
    SEEN.lock().unwrap_or_else(PoisonError::into_inner).get_or_insert_default().insert(exe.into(), (size, time, version.clone()));
    version
}

fn open(exe: &Path) -> std::io::Result<File> {
    const SHARE_ALL: u32 = 7;
    OpenOptions::new().read(true).share_mode(SHARE_ALL).open(exe)
}

fn wide(text: &str) -> Vec<u8> {
    text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect()
}

/// `ProductVersion` in the last `VS_VERSIONINFO` of the file: its size, the size of its fixed part, a zero, its name, and that
/// part with its signature. Everything begins on a multiple of four.
fn product_version(bytes: &[u8]) -> Option<String> {
    const FIXED: [u8; 4] = [52, 0, 0, 0];
    const SIGNATURE: [u8; 4] = 0xfeef_04bd_u32.to_le_bytes();
    let name = wide("VS_VERSION_INFO");
    let is_start = |at: &usize| {
        let rest = &bytes[*at..];
        rest.get(2..6) == Some(&FIXED) && rest.get(6..38) == Some(&name) && rest.get(40..44) == Some(&SIGNATURE)
    };
    let start = (0..bytes.len()).step_by(4).rev().find(is_start)?;
    let size = usize::from(u16::from_le_bytes([bytes[start], bytes[start + 1]]));
    let block = bytes.get(start..start + size)?;
    let key = wide("ProductVersion");
    let at = block.windows(key.len()).position(|part| part == key)? + key.len();
    let value = block.get(at.next_multiple_of(4)..)?.as_chunks().0.iter().map(|pair| u16::from_le_bytes(*pair));
    let text = String::from_utf16_lossy(&value.take_while(|c| *c != 0).collect::<Vec<_>>()).trim().to_string();
    (!text.is_empty()).then_some(text)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    /// What an exe has inside to say its version, as `examples/pretend.rs` writes it.
    pub fn stamp(version: &str) -> Vec<u8> {
        let mut block = [&[0, 0, 52, 0, 0, 0], &wide("VS_VERSION_INFO")[..], &[0, 0], &0xfeef_04bd_u32.to_le_bytes(), &[0; 48]].concat();
        // Two sizes and a kind before each name.
        block.extend([&[0; 6], &wide("ProductVersion")[..]].concat());
        block.resize(block.len().next_multiple_of(4), 0);
        block.extend(wide(version));
        let size = block.len() as u16;
        block[..2].copy_from_slice(&size.to_le_bytes());
        block
    }

    #[test]
    fn the_version_that_windows_reads() {
        // Real ones: that of a program of Windows is as its properties say, and a file without it says nothing.
        let version = of(Path::new("C:\\Windows\\System32\\ping.exe")).unwrap();
        assert!(version.starts_with("10.0."), "{version}");
        assert_eq!(of(Path::new("C:\\Windows\\win.ini")), None);
        assert_eq!(of(Path::new("C:\\Windows")), None);
    }

    #[test]
    fn a_file_that_changes_is_read_again() {
        let folder = Folder::new();
        let exe = folder.file("a.exe", &stamp("1.0.0-beta.4"));
        assert_eq!(of(&exe).as_deref(), Some("1.0.0-beta.4"));
        std::fs::write(&exe, [&[0; 64], &stamp("1.0.0-beta.10")[..], &[1; 7]].concat()).unwrap();
        assert_eq!(of(&exe).as_deref(), Some("1.0.0-beta.10"));
        for broken in [&stamp("1.0.0")[..60], b"exe", b""] {
            std::fs::write(&exe, broken).unwrap();
            assert_eq!(of(&exe), None);
        }
    }

    #[test]
    fn looking_never_stops_an_installer() {
        let folder = Folder::new();
        let exe = folder.file("a.exe", &stamp("1.0.0"));
        let _held = open(&exe).unwrap();
        // As NSIS opens what it writes.
        let writer = OpenOptions::new().write(true).create(true).truncate(true).share_mode(1).open(&exe);
        assert!(writer.is_ok());
        assert_eq!(of(&exe), None);
    }
}
