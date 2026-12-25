//! Errors as the interface receives them: a code to act on and a technical
//! detail. The texts for the user are in `src/app/backend.ts`.

use std::path::Path;

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Code {
    NotFound,
    InUse,
    ReadOnly,
    AccessDenied,
    DiskFull,
    /// The old file is gone and the new one could not take its place: `detail` is where it is.
    CopyKept,
    ChangedOnDisk,
    /// The disk took the file and does not give it back the same.
    NotWritten,
    /// Windows did not show the dialog. Not the same as cancelling it.
    NoDialog,
    AlreadyOpen,
    PasswordProtected,
    LegacyFormat,
    NotPptx,
    /// It is a presentation, and a part it needs is not in the file.
    MissingPart,
    Damaged,
    TooLarge,
    UnsupportedFormat,
    MissingImage,
    Closed,
    /// A link of a kind that could run something.
    BlockedLink,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Error {
    pub code: Code,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_id: Option<String>,
}

pub type Result<T> = std::result::Result<T, Error>;

impl From<Code> for Error {
    fn from(code: Code) -> Self {
        Error { code, detail: String::new(), document_id: None }
    }
}

impl Error {
    pub fn new(code: Code, detail: impl ToString) -> Self {
        Error { code, detail: detail.to_string(), document_id: None }
    }

    pub fn unknown(detail: impl ToString) -> Self {
        Error::new(Code::Unknown, detail)
    }

    pub fn already_open(id: &str) -> Self {
        Error { code: Code::AlreadyOpen, detail: String::new(), document_id: Some(id.to_string()) }
    }

    /// An I/O error while reading or writing `path`.
    pub fn io(error: &std::io::Error, path: &Path) -> Self {
        const ACCESS_DENIED: i32 = 5;
        const WRITE_PROTECT: i32 = 19;
        const SHARING_VIOLATION: i32 = 32;
        const LOCK_VIOLATION: i32 = 33;
        const HANDLE_DISK_FULL: i32 = 39;
        const DISK_FULL: i32 = 112;
        const DISK_QUOTA: i32 = 1295;
        const USER_MAPPED_FILE: i32 = 1224;
        let code = match error.raw_os_error() {
            Some(SHARING_VIOLATION | LOCK_VIOLATION | USER_MAPPED_FILE) => Code::InUse,
            Some(DISK_FULL | HANDLE_DISK_FULL | DISK_QUOTA) => Code::DiskFull,
            Some(WRITE_PROTECT) => Code::ReadOnly,
            Some(ACCESS_DENIED) if is_read_only(path) => Code::ReadOnly,
            _ => match error.kind() {
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory => Code::NotFound,
                std::io::ErrorKind::PermissionDenied => Code::AccessDenied,
                _ => Code::Unknown,
            },
        };
        Error::new(code, error)
    }
}

pub fn is_read_only(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().readonly())
}

impl From<pptx::Error> for Error {
    fn from(error: pptx::Error) -> Self {
        let code = match error {
            pptx::Error::MissingPart(part) => return Error::new(Code::MissingPart, part),
            pptx::Error::Encrypted => Code::PasswordProtected,
            pptx::Error::Legacy => Code::LegacyFormat,
            pptx::Error::NotDocx => Code::NotPptx,
            pptx::Error::TooLarge => Code::TooLarge,
            pptx::Error::Xml { .. } => Code::Damaged,
            pptx::Error::MissingMedia(_) => Code::MissingImage,
            pptx::Error::Invalid(_) => Code::Unknown,
        };
        Error::new(code, error)
    }
}
