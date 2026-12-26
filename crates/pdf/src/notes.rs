//! Notes that the person adds and takes away. Everything is appended, as in [`crate::edit`].

use crate::order::{Gone, Kind, Note};
use crate::{edit, Error, Outcome, Result};

/// Adds notes, each to its page of the file.
pub fn add(bytes: &[u8], password: Option<&str>, notes: &[Note]) -> Result<Outcome> {
    let mut done = Outcome { bytes: bytes.to_vec(), lost: Vec::new() };
    for note in notes {
        let color = note.color.map(f64::from);
        let comment = (!note.text.is_empty()).then_some(note.text.as_str());
        let next = match note.kind {
            Kind::Highlight => edit::highlight(&done.bytes, password, &[(note.page, note.rects.clone())], color, comment)?,
            Kind::Ink => edit::ink(&done.bytes, password, note.page, &note.ink, 0.6)?,
            _ => return Err(Error::Refused("that kind of note is not made yet".into())),
        };
        done.bytes = next.bytes;
        done.lost.extend(next.lost.into_iter().filter(|l| !done.lost.contains(l)).collect::<Vec<_>>());
    }
    Ok(done)
}

/// Takes notes away by their place in the list of their page.
pub fn remove(_bytes: &[u8], _password: Option<&str>, _notes: &[Gone]) -> Result<Outcome> {
    Err(Error::Refused("notes of the file cannot be taken away yet".into()))
}
