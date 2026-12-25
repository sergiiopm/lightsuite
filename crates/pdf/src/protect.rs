//! Puts a password with AES-256, and takes off one that is known.

use crate::object::{claims, open, write};
use crate::{Error, Outcome, Result};
use lopdf::encryption::crypt_filters::{Aes256CryptFilter, CryptFilter};
use lopdf::{Document, EncryptionState, EncryptionVersion, Permissions};
use std::collections::BTreeMap;
use std::sync::Arc;

/// The password opens the file and also gives every right: one password, no hidden restrictions.
pub fn protect(bytes: &[u8], current: Option<&str>, password: &str) -> Result<Outcome> {
    if password.is_empty() {
        return Err(Error::Refused("an empty password protects nothing".into()));
    }
    let mut doc = open(bytes, current)?;
    let mut lost = signatures(&doc);
    for claim in claims(&doc) {
        lost.push(format!("conformance with {claim}: PDF/A does not allow a password"));
    }
    doc.encryption_state = None;
    let mut key = [0u8; 32];
    getrandom(&mut key)?;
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
    doc.version = "2.0".into();
    doc.encrypt(&state)?;
    Ok(Outcome { bytes: write(&mut doc)?, lost })
}

/// Who only knows the password to read cannot take off restrictions that somebody else set.
pub fn unprotect(bytes: &[u8], password: &str) -> Result<Outcome> {
    let raw = Document::load_mem(bytes)?;
    if !raw.is_encrypted() && raw.encryption_state.is_none() {
        return Ok(Outcome { bytes: bytes.to_vec(), lost: Vec::new() });
    }
    let mut doc = open(bytes, Some(password))?;
    let restricted = doc.encryption_state.as_ref().is_some_and(|s| {
        let all = Permissions::PRINTABLE | Permissions::MODIFIABLE | Permissions::COPYABLE | Permissions::ANNOTABLE;
        !s.permissions().contains(all)
    });
    if restricted && raw.authenticate_owner_password(password).is_err() {
        return Err(Error::Refused("this password opens the file but its owner set limits, and only the owner's password takes them off".into()));
    }
    let lost = signatures(&doc);
    doc.encryption_state = None;
    Ok(Outcome { bytes: write(&mut doc)?, lost })
}

fn signatures(doc: &Document) -> Vec<String> {
    let signed = doc.objects.values().filter(|o| o.as_dict().is_ok_and(|d| d.has(b"ByteRange") && d.has(b"Contents"))).count();
    if signed == 0 { Vec::new() } else { vec![format!("validity of {signed} digital signatures: the whole file is written again")] }
}

fn getrandom(key: &mut [u8]) -> Result<()> {
    getrandom::fill(key).map_err(|e| Error::Engine(e.to_string()))
}
