//! The engine of Prooflight. PDFium draws, finds and reads text; `lopdf` holds the objects of
//! the file, and everything that changes it is written here. See `docs/pdf/PDF.md`,
//! and `docs/pdf/ARCHITECTURE.md` for what the window uses, which is [`session`].
//!
//! Rules every operation follows:
//! - without a change the file is returned with the same bytes;
//! - what fits as an incremental update is appended and the rest of the file is not touched;
//! - what cannot be kept is returned in [`Outcome::lost`], never left out in silence.

pub mod check;
pub mod child;
pub mod compose;
pub mod edit;
pub mod facts;
pub mod jbig2;
pub mod layer;
pub mod notes;
pub mod object;
pub mod order;
pub mod pdfium;
pub mod pictures;
pub mod protect;
pub mod reduce;
pub mod scan;
pub mod session;
pub mod unpack;
pub mod word;
pub mod work;

use std::fmt;

/// Limits against hostile files. A page over them is refused or drawn smaller, never tried.
pub mod limits {
    /// Bytes one stream may inflate to.
    pub const STREAM: usize = 256 << 20;
    /// The same for one pack of objects or one index, and for all the packs of a file together.
    pub const PACK: usize = 64 << 20;
    pub const PACKS: usize = 256 << 20;
    /// Pixels of one drawn page.
    pub const PIXELS: u64 = 100_000_000;
    /// Pixels of one picture inside the file that reducing decodes.
    pub const PICTURE: u64 = 200_000_000;
    /// Bytes that all the pictures being decoded at once may take.
    pub const PICTURES: usize = 768 << 20;
    pub const PAGES: usize = 100_000;
    /// Notes of one page that are compared.
    pub const NOTES: i32 = 100_000;
    /// Levels of any tree in the file: bookmarks, fields, tags, forms inside forms.
    pub const DEPTH: usize = 256;
    /// The highest number of an object, with those of every file that is joined.
    pub const OBJECTS: u32 = 1 << 30;
    /// Memory of the process that reads.
    pub const MEMORY: usize = 1536 << 20;

    /// Memory of the process that writes, for the bytes of all its files. A large file needs several times its size, and
    /// a small one has no reason to ask for more than this.
    pub const fn writing(bytes: usize) -> usize {
        MEMORY + bytes.saturating_mul(6)
    }
}

#[derive(Debug)]
pub enum Error {
    Io(std::io::Error),
    /// The file is protected and the password is missing or wrong.
    Password,
    /// The operation is not allowed for this file, and why.
    Refused(String),
    /// Whoever protected the file forbids it. The password of permissions is needed, and nothing else opens the way.
    Limits(String),
    Damaged(String),
    Engine(String),
}

pub type Result<T> = std::result::Result<T, Error>;

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Io(e) => write!(f, "{e}"),
            Error::Password => write!(f, "password missing or wrong"),
            Error::Refused(why) => write!(f, "refused: {why}"),
            Error::Limits(what) => write!(f, "whoever protected the file does not allow {what}: it takes the password of permissions"),
            Error::Damaged(why) => write!(f, "damaged file: {why}"),
            Error::Engine(why) => write!(f, "engine: {why}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e)
    }
}

impl From<lopdf::Error> for Error {
    fn from(e: lopdf::Error) -> Self {
        match e {
            lopdf::Error::InvalidPassword | lopdf::Error::Decryption(_) => Error::Password,
            other => Error::Damaged(other.to_string()),
        }
    }
}

/// A saved file and what it no longer has.
pub struct Outcome {
    pub bytes: Vec<u8>,
    pub lost: Vec<String>,
}
