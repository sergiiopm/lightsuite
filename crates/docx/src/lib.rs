//! Native `.docx` engine for Doclight.
//!
//! [`open`] turns a package into the document model of
//! `apps/doclight/src/model/document.ts`; [`Session::save`] applies the edited
//! model to the original package. What did not change is copied from it: parts
//! byte for byte, and inside an edited part every block that stayed the same.

mod blank;
mod copies;
mod drawing;
mod elem;
mod error;
mod hash;
mod ids;
mod media;
pub mod model;
mod ns;
mod objects;
mod package;
mod parts;
mod props;
mod read;
mod session;
mod theme;
mod transfer;
mod unused;
mod write;
mod xml;

pub use ::drawing::word::Object;
pub use error::{Error, Result};
pub use objects::Objects;
pub use session::{new_blank, open, Format, SaveOptions, Session};
pub use transfer::Bundle;

/// MIME type of an image a document can hold, from its first bytes.
pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    media::sniff(bytes).map(|(mime, _)| mime)
}
