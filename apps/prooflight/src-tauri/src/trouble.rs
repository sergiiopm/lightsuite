//! Trouble on request, for the tests of the app: a slow disk, a dialog that Windows does not
//! show, a change that the engine refuses, a print dialog that nobody would answer.
//! Only with a file `trouble` in the data folder of the test, and only in debug builds. But with such a folder, in any build,
//! links are not opened and nothing reaches a printer: the browser and the printer belong to who uses the PC.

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
    let Some(folder) = std::env::var_os(crate::DATA_FOLDER) else { return false };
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

/// The engine does not take a change.
pub fn refuse() -> Result<()> {
    asked("refuse ").map_or(Ok(()), |_| Err(Error::unknown("on request")))
}

/// With a data folder of a test there is no dialog, in any build: what is printed goes to a file `paper.pdf` in it, by the
/// printer of Windows that makes them.
pub fn paper() -> Option<std::path::PathBuf> {
    std::env::var_os(crate::DATA_FOLDER).map(|folder| std::path::PathBuf::from(folder).join("paper.pdf"))
}

/// After that time, the dialog does not come up.
pub fn no_dialog() -> Result<()> {
    asked("dialog ").map_or(Ok(()), |ms| {
        std::thread::sleep(Duration::from_millis(ms));
        Err(Error::new(Code::NoDialog, "0x80004005"))
    })
}
