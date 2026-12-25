//! Puts a password with AES-256, and takes off one that is known.

use crate::object::{claims, drop_claims, open, write, File, Right};
use crate::{Error, Outcome, Result};
use lopdf::encryption::crypt_filters::{Aes256CryptFilter, CryptFilter};
use lopdf::{Document, EncryptionState, EncryptionVersion, Object, Permissions, StringFormat};
use std::collections::BTreeMap;
use std::sync::Arc;

/// The password opens the file and also gives every right: one password, no hidden restrictions.
pub fn protect(bytes: &[u8], current: Option<&str>, password: &str) -> Result<Outcome> {
    if password.is_empty() {
        return Err(Error::Refused("an empty password protects nothing".into()));
    }
    let file = open(bytes, current)?;
    file.allows(Right::All)?;
    let File { mut doc, .. } = file;
    let mut lost = signatures(&doc);
    // PDF/UA allows a password and PDF/A does not. Both claims share a place, so one that goes is read before.
    if let Some(claim) = claims(&doc).into_iter().find(|c| c.starts_with("PDF/A")) {
        drop_claims(&mut doc, "pdfaid");
        lost.push(format!("the claim to be {claim}: PDF/A does not allow a password"));
    }
    let mut key = [0u8; 32];
    random(&mut key)?;
    let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
    let state = EncryptionState::try_from(EncryptionVersion::V5 {
        encrypt_metadata: true,
        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]),
        file_encryption_key: &key,
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: password,
        user_password: password,
        permissions: Permissions::all(),
    })
    .map_err(|e| Error::Engine(e.to_string()))?;
    if !doc.trailer.has(b"ID") {
        // Every protected file must have one.
        let mut id = [0u8; 16];
        random(&mut id)?;
        doc.trailer.set("ID", vec![Object::String(id.to_vec(), StringFormat::Hexadecimal); 2]);
    }
    doc.version = "2.0".into();
    doc.encryption_state = Some(state);
    Ok(Outcome { bytes: write(&mut doc)?, lost })
}

/// Who only knows the password to read cannot take off restrictions that somebody else set.
pub fn unprotect(bytes: &[u8], password: &str) -> Result<Outcome> {
    let file = open(bytes, Some(password))?;
    file.allows(Right::All)?;
    let File { mut doc, .. } = file;
    if doc.encryption_state.take().is_none() {
        return Ok(Outcome { bytes: bytes.to_vec(), lost: Vec::new() });
    }
    let lost = signatures(&doc);
    Ok(Outcome { bytes: write(&mut doc)?, lost })
}

fn signatures(doc: &Document) -> Vec<String> {
    let signed = crate::object::signatures(doc);
    if signed == 0 {
        Vec::new()
    } else {
        vec![format!("validity of {signed} digital signatures: the whole file is written again")]
    }
}

fn random(key: &mut [u8]) -> Result<()> {
    getrandom::fill(key).map_err(|e| Error::Engine(e.to_string()))
}
