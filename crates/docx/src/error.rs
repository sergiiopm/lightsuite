use std::fmt;

/// Why a document could not be opened or saved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// Not a zip package, or the package is damaged.
    NotDocx,
    /// An OLE container: a legacy `.doc` or a password-protected `.docx`.
    LegacyOrEncrypted,
    /// Over the size limits that guard against zip bombs.
    TooLarge,
    /// A required part is missing.
    MissingPart(String),
    /// A part is not well-formed XML.
    Xml { part: String, message: String },
    /// The edited document cannot be represented.
    Invalid(String),
}

pub type Result<T> = std::result::Result<T, Error>;

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::NotDocx => write!(f, "not a valid .docx package"),
            Error::LegacyOrEncrypted => write!(f, "legacy .doc or password-protected document"),
            Error::TooLarge => write!(f, "document exceeds the size limits"),
            Error::MissingPart(part) => write!(f, "missing part {part}"),
            Error::Xml { part, message } => write!(f, "invalid XML in {part}: {message}"),
            Error::Invalid(message) => write!(f, "invalid document: {message}"),
        }
    }
}

impl std::error::Error for Error {}
