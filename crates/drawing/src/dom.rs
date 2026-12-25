//! Ways around a part, by local names: structure tells the prefixes apart.

use crate::error::{Error, Result};
use crate::xml::{Doc, Id};

pub fn parse<'a>(part: &str, text: &'a str) -> Result<Doc<'a>> {
    Doc::parse(text).map_err(|e| Error::Xml { part: part.into(), message: format!("{} at {}", e.message, e.offset) })
}

/// Child by local name.
pub fn child(doc: &Doc, id: Id, local: &str) -> Option<Id> {
    doc.elements(id).find(|&c| doc.local(c) == local)
}

/// Follows child names.
pub fn path(doc: &Doc, id: Id, names: &[&str]) -> Option<Id> {
    names.iter().try_fold(id, |at, n| child(doc, at, n))
}
