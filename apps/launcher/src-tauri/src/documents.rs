//! What the shared modules of Doclight ask of its documents. The launcher has none.

use std::path::Path;

/// `window.rs` lets go of the documents when the page goes away.
pub struct Store;

impl Store {
    pub fn abandon(&self) {}
    pub fn close_all(&self) {}
}

pub fn name(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}
