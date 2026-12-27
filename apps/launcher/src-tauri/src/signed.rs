//! Whether a text is of who says to have written it: ECDSA on P-256 with SHA-256, which Windows checks.

use sha2::{Digest, Sha256};
use windows::Win32::Security::Cryptography::{
    BCryptDestroyKey, BCryptImportKeyPair, BCryptVerifySignature, BCRYPT_ECCPUBLIC_BLOB, BCRYPT_ECDSA_P256_ALG_HANDLE,
    BCRYPT_ECDSA_PUBLIC_P256_MAGIC, BCRYPT_FLAGS, BCRYPT_KEY_HANDLE,
};

/// `signer` is the public key, its two numbers of 32 bytes one after the other, and the signature is two more.
pub fn is_by(signer: &[u8], text: &[u8], signature: &[u8]) -> bool {
    if signer.len() != 64 || signature.len() != 64 {
        return false;
    }
    let blob = [&BCRYPT_ECDSA_PUBLIC_P256_MAGIC.to_le_bytes(), &32u32.to_le_bytes()[..], signer].concat();
    let mut key = BCRYPT_KEY_HANDLE::default();
    unsafe {
        if BCryptImportKeyPair(BCRYPT_ECDSA_P256_ALG_HANDLE, None, BCRYPT_ECCPUBLIC_BLOB, &mut key, &blob, 0).is_err() {
            return false;
        }
        let fine = BCryptVerifySignature(key, None, &Sha256::digest(text), signature, BCRYPT_FLAGS::default()).is_ok();
        let _ = BCryptDestroyKey(key);
        fine
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use windows::Win32::Security::Cryptography::{BCryptExportKey, BCryptFinalizeKeyPair, BCryptGenerateKeyPair, BCryptSignHash};

    /// A key of a test, to sign with.
    pub struct Key(BCRYPT_KEY_HANDLE);
    // Windows lets any thread use it.
    unsafe impl Send for Key {}
    impl Key {
        pub fn new() -> Key {
            let mut key = BCRYPT_KEY_HANDLE::default();
            unsafe {
                BCryptGenerateKeyPair(BCRYPT_ECDSA_P256_ALG_HANDLE, &mut key, 256, 0).ok().unwrap();
                BCryptFinalizeKeyPair(key, 0).ok().unwrap();
            }
            Key(key)
        }
        pub fn signer(&self) -> Vec<u8> {
            let (mut blob, mut size) = ([0; 72], 0);
            unsafe { BCryptExportKey(self.0, None, BCRYPT_ECCPUBLIC_BLOB, Some(&mut blob), &mut size, 0) }.ok().unwrap();
            blob[8..].to_vec()
        }
        pub fn sign(&self, text: &[u8]) -> Vec<u8> {
            let (mut signature, mut size) = (vec![0; 64], 0);
            let hash = Sha256::digest(text);
            unsafe { BCryptSignHash(self.0, None, &hash, Some(&mut signature), &mut size, BCRYPT_FLAGS::default()) }.ok().unwrap();
            signature
        }
    }
    impl Drop for Key {
        fn drop(&mut self) {
            let _ = unsafe { BCryptDestroyKey(self.0) };
        }
    }

    fn bytes(hex: &str) -> Vec<u8> {
        (0..hex.len()).step_by(2).map(|at| u8::from_str_radix(&hex[at..at + 2], 16).unwrap()).collect()
    }

    /// The example of RFC 6979, A.2.5.
    #[test]
    fn only_what_was_signed_with_that_key() {
        let signer = bytes(concat!(
            "60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6",
            "7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299"
        ));
        let signature = bytes(concat!(
            "EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716",
            "F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8"
        ));
        assert!(is_by(&signer, b"sample", &signature));
        assert!(!is_by(&signer, b"Sample", &signature));
        for at in [0, 63] {
            let (mut other, mut wrong) = (signer.clone(), signature.clone());
            other[at] ^= 1;
            wrong[at] ^= 1;
            assert!(!is_by(&other, b"sample", &signature) && !is_by(&signer, b"sample", &wrong));
        }
        assert!(!is_by(&signer, b"sample", &signature[..63]) && !is_by(&signer, b"sample", &[0; 64]) && !is_by(&[], b"sample", &[]));
    }
}
