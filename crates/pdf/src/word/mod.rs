//! A PDF as a Word document that one can go on writing in.
//!
//! - [`read`] takes from a page what is on it, in the process that reads, with PDFium.
//! - [`scanned`] makes even the text that was recognised in a picture.
//! - [`understand`] makes paragraphs, lists, tables and pictures of it. No PDFium, only numbers.
//! - [`write`] puts them in a `.docx` with the crate `docx`, the one of Doclight.
//!
//! [`convert`] does it all and compares the letters of both before giving the result.

pub mod convert;
pub mod grid;
pub mod model;
pub mod paragraphs;
pub mod read;
pub mod scanned;
pub mod understand;
pub mod write;

pub use convert::{convert, Converted, Loss, Stage};
pub use understand::Lost;
