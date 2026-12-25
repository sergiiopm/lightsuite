use std::fmt;

/// Why a document could not be opened or saved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// Not a zip package, or the package is damaged.
    NotDocx,
    /// Protected with a password: an encrypted package inside an OLE container.
    Encrypted,
    /// Any other OLE container, usually a Word 97-2003 `.doc`.
    Legacy,
    /// Over the size limits that guard against zip bombs.
    TooLarge,
    /// A required part is missing.
    MissingPart(String),
    /// A part is not well-formed XML.
    Xml { part: String, message: String },
    /// The edited document shows an image that the package does not have.
    MissingMedia(String),
    /// The edited document cannot be represented.
    Invalid(String),
}

pub type Result<T> = std::result::Result<T, Error>;

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::NotDocx => write!(f, "not a valid .docx package"),
            Error::Encrypted => write!(f, "password-protected document"),
            Error::Legacy => write!(f, "legacy .doc document"),
            Error::TooLarge => write!(f, "document exceeds the size limits"),
            Error::MissingPart(part) => write!(f, "missing part {part}"),
            Error::Xml { part, message } => write!(f, "invalid XML in {part}: {message}"),
            Error::MissingMedia(id) => write!(f, "missing image {id}"),
            Error::Invalid(message) => write!(f, "invalid document: {message}"),
        }
    }
}

impl std::error::Error for Error {}
