//! Where things are: the folder of the apps' data and the key of what is installed. A test has its own, and only
//! with both of them, so that half a test never touches the apps of who uses the PC.

use std::ffi::OsString;
use std::path::PathBuf;

/// In place of `%LOCALAPPDATA%`.
const DATA_FOLDER: &str = "LIGHTSUITE_DATA_DIR";
/// The name of a key under `HKCU\Software\LightsuiteTest`, in place of `Uninstall`.
const TEST_KEY: &str = "LIGHTSUITE_TEST_KEY";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    /// Holds the data of each app and, unless the registry says something else, the apps.
    pub local: PathBuf,
    /// Under `HKEY_CURRENT_USER`.
    pub key: String,
    pub test: bool,
}

impl Place {
    pub fn read() -> Option<Place> {
        choose(std::env::var_os(DATA_FOLDER), std::env::var_os(TEST_KEY), std::env::var_os("LOCALAPPDATA"))
    }
}

fn choose(folder: Option<OsString>, key: Option<OsString>, local: Option<OsString>) -> Option<Place> {
    let given = |value: Option<OsString>| value.filter(|v| !v.is_empty());
    if let (Some(folder), Some(key)) = (given(folder), given(key)) {
        let name: String = key.to_string_lossy().chars().filter(char::is_ascii_alphanumeric).collect();
        return Some(Place { local: folder.into(), key: format!("Software\\LightsuiteTest\\{name}"), test: true });
    }
    let key = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall".into();
    given(local).map(|local| Place { local: local.into(), key, test: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_test_needs_both() {
        let choose = |folder: &str, key: &str| choose(Some(folder.into()), Some(key.into()), Some("C:\\local".into())).unwrap();
        let test = choose("C:\\t", "one\\..\\..");
        assert_eq!((test.local, test.key.as_str(), test.test), ("C:\\t".into(), "Software\\LightsuiteTest\\one", true));
        for half in [choose("C:\\t", ""), choose("", "one"), choose("", "")] {
            assert_eq!((half.local, half.test), ("C:\\local".into(), false));
            assert!(half.key.ends_with("\\Uninstall"));
        }
    }
}
