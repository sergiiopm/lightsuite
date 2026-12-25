//! Native `.docx` engine for Doclight.
//!
//! [`open`] turns a package into the document model of
//! `apps/doclight/src/model/document.ts`; [`Session::save`] applies the edited
//! model to the original package. What did not change is copied from it: parts
//! byte for byte, and inside an edited part every block that stayed the same.

mod blank;
mod drawing;
mod elem;
mod error;
mod hash;
mod ids;
mod media;
pub mod model;
mod ns;
mod package;
mod parts;
mod props;
mod read;
mod session;
mod theme;
mod write;
mod xml;

pub use error::{Error, Result};
pub use session::{new_blank, open, Format, SaveOptions, Session};
