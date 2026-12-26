//! Trouble on request, for the tests of the app: a slow disk, one that
//! keeps something else, a dialog that Windows does not
//! show, a change that the engine refuses, a print dialog that nobody would answer.
//! Only in debug builds, and only with a file `trouble` in the data folder of the test. Links are never
//! opened there, and no word is learned: the browser and the dictionary belong to who uses the PC.

use std::time::Duration;

use crate::error::{Code, Error, Result};

/// The number after a word of the file, as in `write 3000`.
fn asked(word: &str) -> Option<u64> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let file = std::path::PathBuf::from(std::env::var_os(crate::DATA_FOLDER)?).join("trouble");
    let text = std::fs::read_to_string(file).ok()?;
    text.lines().find_map(|line| line.strip_prefix(word)?.trim().parse().ok())
}

/// With a data folder of a test, what would go out of the app is written down in a file there, and goes nowhere.
pub fn keeps(file: &str, what: &str) -> bool {
    let Some(folder) = std::env::var_os(crate::DATA_FOLDER).filter(|_| cfg!(debug_assertions)) else { return false };
    let file = std::path::PathBuf::from(folder).join(file);
    let before = std::fs::read_to_string(&file).unwrap_or_default();
    let _ = std::fs::write(file, format!("{before}{what}\n"));
    true
}

/// Before the bytes go to the disk.
pub fn slow_disk() {
    if let Some(ms) = asked("write ") {
        std::thread::sleep(Duration::from_millis(ms));
    }
}

/// The disk gives back something else than what it took.
pub fn bad_disk(path: &std::path::Path) {
    if asked("spoil ").is_some() {
        let _ = std::fs::write(path, b"not what was written");
    }
}

/// The engine is slow with a change.
pub fn slow_edit() {
    if let Some(ms) = asked("edit ") {
        std::thread::sleep(Duration::from_millis(ms));
    }
}

/// The engine does not take a change.
pub fn refuse() -> Result<()> {
    asked("refuse ").map_or(Ok(()), |_| Err(Error::unknown("on request")))
}

/// Screens that are not there, as the list that `look` would answer, in a file `screens`.
pub fn screens() -> Option<Vec<crate::screens::Screen>> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let file = std::path::PathBuf::from(std::env::var_os(crate::DATA_FOLDER)?).join("screens");
    serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()
}

/// Printing stops before the dialog of Windows, with the pages ready.
pub fn no_print_dialog() -> bool {
    asked("paper ").is_some()
}

/// After that time, the dialog does not come up.
pub fn no_dialog() -> Result<()> {
    asked("dialog ").map_or(Ok(()), |ms| {
        std::thread::sleep(Duration::from_millis(ms));
        Err(Error::new(Code::NoDialog, "0x80004005"))
    })
}
