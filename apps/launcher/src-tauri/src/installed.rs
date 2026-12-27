//! What Windows says that is installed. An app is installed only if its exe and its uninstaller are there too: without one of
//! them it is offered to be installed, which puts both back.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use windows::core::HSTRING;
use windows::Win32::Foundation::ERROR_SUCCESS;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};

use crate::place::Place;
use crate::{disk, version};

/// The four betas, and nothing else: other editions are other products, which are not shown or touched.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Id {
    Doclight,
    Sheetlight,
    Slidelight,
    Prooflight,
}

impl Id {
    pub const ALL: [Id; 4] = [Id::Doclight, Id::Sheetlight, Id::Slidelight, Id::Prooflight];

    pub fn product(self) -> &'static str {
        match self {
            Id::Doclight => "Doclight Beta",
            Id::Sheetlight => "Sheetlight Beta",
            Id::Slidelight => "Slidelight Beta",
            Id::Prooflight => "Prooflight Beta",
        }
    }
    pub fn exe(self) -> &'static str {
        match self {
            Id::Doclight => "doclight-beta.exe",
            Id::Sheetlight => "sheetlight-beta.exe",
            Id::Slidelight => "slidelight-beta.exe",
            Id::Prooflight => "prooflight-beta.exe",
        }
    }
    /// The folder of its data, inside the local one.
    pub fn data(self) -> &'static str {
        match self {
            Id::Doclight => "com.doclight.beta",
            Id::Sheetlight => "com.sheetlight.beta",
            Id::Slidelight => "com.slidelight.beta",
            Id::Prooflight => "com.prooflight.beta",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Installed {
    pub version: String,
    pub exe: PathBuf,
    pub uninstaller: PathBuf,
}

/// Up to the end of the first pair of quotes, which is how the installer writes a path.
fn unquoted(text: &str) -> &str {
    let text = text.trim();
    text.strip_prefix('"').map_or(text, |rest| rest.split('"').next().unwrap_or_default())
}

fn value(key: &str, name: &str) -> Option<String> {
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    let mut size = 0;
    let read = |data, size: &mut u32| unsafe { RegGetValueW(HKEY_CURRENT_USER, &key, &name, RRF_RT_REG_SZ, None, data, Some(size)) };
    (read(None, &mut size) == ERROR_SUCCESS).then_some(())?;
    // It could grow in between, and then it is read again the next time.
    let mut buffer = vec![0u16; size as usize / 2 + 1];
    size = buffer.len() as u32 * 2;
    (read(Some(buffer.as_mut_ptr().cast()), &mut size) == ERROR_SUCCESS).then_some(())?;
    let end = buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..end]))
}

/// Whether Windows lists it, with or without its exe.
pub fn listed(place: &Place, id: Id) -> bool {
    value(&format!("{}\\{}", place.key, id.product()), "UninstallString").is_some()
}

fn home(place: &Place, product: &str) -> Option<PathBuf> {
    let folder = value(&format!("{}\\{product}", place.key), "InstallLocation")?;
    Some(unquoted(&folder).into())
}

/// Whether that folder is where Windows says that a product is. For Lightsuite itself, which is not one of the four.
pub fn is_home(place: &Place, product: &str, folder: &Path) -> bool {
    home(place, product).is_some_and(|home| disk::identity(&home) == disk::identity(folder))
}

pub fn find(place: &Place, id: Id) -> Option<Installed> {
    let folder = home(place, id.product())?;
    // Whatever Windows says of the uninstaller, only the one beside the exe is run.
    let (exe, uninstaller) = (folder.join(id.exe()), folder.join("uninstall.exe"));
    // Not the version that Windows lists. See `version.rs`.
    let version = version::of(&exe).filter(|_| uninstaller.is_file())?;
    Some(Installed { version, exe, uninstaller })
}

/// Where its exe would be: that of Windows, or else the folder that its installer takes.
pub fn exe(place: &Place, id: Id) -> PathBuf {
    find(place, id).map_or_else(|| place.local.join(id.product()).join(id.exe()), |found| found.exe)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::disk::tests::Folder;
    use windows::Win32::System::Registry::{RegDeleteTreeW, RegSetKeyValueW, REG_SZ};

    /// A folder and a key for one test, which go away with it.
    pub struct Own(#[allow(dead_code)] pub Folder, pub Place);
    impl Own {
        pub fn new() -> Own {
            let folder = Folder::new();
            let name: String = folder.0.file_name().unwrap().to_string_lossy().chars().filter(char::is_ascii_alphanumeric).collect();
            let place = Place { local: folder.0.clone(), key: format!("Software\\LightsuiteTest\\{name}"), test: true };
            Own(folder, place)
        }
        pub fn set(&self, id: Id, values: &[(&str, &str)]) {
            self.set_of(id.product(), values);
        }
        pub fn set_of(&self, product: &str, values: &[(&str, &str)]) {
            let key = HSTRING::from(format!("{}\\{product}", self.1.key));
            for (name, text) in values {
                let text: Vec<u16> = text.encode_utf16().chain([0]).collect();
                let size = text.len() as u32 * 2;
                unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, &HSTRING::from(*name), REG_SZ.0, Some(text.as_ptr().cast()), size) }
                    .ok()
                    .unwrap();
            }
        }
        /// As if its installer had run.
        pub fn install(&self, id: Id, version: &str) -> PathBuf {
            let folder = self.1.local.join(id.product());
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join(id.exe()), version::tests::stamp(version)).unwrap();
            std::fs::write(folder.join("uninstall.exe"), b"exe").unwrap();
            let quoted = |path: &Path| format!("\"{}\"", path.display());
            self.set(
                id,
                &[
                    ("DisplayVersion", version),
                    ("InstallLocation", &quoted(&folder)),
                    ("UninstallString", &quoted(&folder.join("uninstall.exe"))),
                ],
            );
            folder
        }
    }
    impl Drop for Own {
        fn drop(&mut self) {
            let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(&self.1.key)) };
        }
    }

    #[test]
    fn installed_needs_the_key_and_the_exe() {
        let own = Own::new();
        assert_eq!(find(&own.1, Id::Doclight), None);
        let folder = own.install(Id::Doclight, "1.0.0-beta.8");
        let found = find(&own.1, Id::Doclight).unwrap();
        assert_eq!(
            (found.version.as_str(), &found.exe, &found.uninstaller),
            ("1.0.0-beta.8", &folder.join("doclight-beta.exe"), &folder.join("uninstall.exe"))
        );
        assert!(find(&own.1, Id::Sheetlight).is_none());
        std::fs::remove_file(folder.join("doclight-beta.exe")).unwrap();
        assert!(find(&own.1, Id::Doclight).is_none() && listed(&own.1, Id::Doclight));
    }

    #[test]
    fn only_the_uninstaller_beside_the_exe_counts() {
        let own = Own::new();
        let folder = own.install(Id::Doclight, "1.0.0");
        own.set(Id::Doclight, &[("UninstallString", "\"C:\\Windows\\System32\\calc.exe\"")]);
        assert_eq!(find(&own.1, Id::Doclight).unwrap().uninstaller, folder.join("uninstall.exe"));
        std::fs::remove_file(folder.join("uninstall.exe")).unwrap();
        assert_eq!(find(&own.1, Id::Doclight), None);
    }

    #[test]
    fn the_exe_says_its_version_and_not_windows() {
        let own = Own::new();
        let folder = own.install(Id::Doclight, "1.0.0-beta.4");
        own.set(Id::Doclight, &[("DisplayVersion", "1.0.0-beta.8")]);
        assert_eq!(find(&own.1, Id::Doclight).unwrap().version, "1.0.0-beta.4");
        std::fs::write(folder.join(Id::Doclight.exe()), b"not a word").unwrap();
        assert_eq!(find(&own.1, Id::Doclight), None);
    }

    #[test]
    fn the_home_of_a_product() {
        let own = Own::new();
        let folder = own.1.local.join("Lightsuite Beta");
        std::fs::create_dir(&folder).unwrap();
        assert!(!is_home(&own.1, "Lightsuite Beta", &folder));
        own.set_of("Lightsuite Beta", &[("InstallLocation", &format!("\"{}\"", folder.display()).to_uppercase())]);
        assert!(is_home(&own.1, "Lightsuite Beta", &folder) && !is_home(&own.1, "Lightsuite Beta", &own.1.local));
    }

    #[test]
    fn a_key_without_its_values_is_not_an_app() {
        let own = Own::new();
        own.set(Id::Doclight, &[("DisplayVersion", "1.0.0")]);
        assert!(find(&own.1, Id::Doclight).is_none() && !listed(&own.1, Id::Doclight));
    }

    #[test]
    fn paths_with_and_without_quotes() {
        for (text, path) in
            [("\"C:\\a b\\u.exe\"", "C:\\a b\\u.exe"), (" C:\\a b ", "C:\\a b"), ("\"C:\\a\\u.exe\" /x", "C:\\a\\u.exe"), ("\"", "")]
        {
            assert_eq!(unquoted(text), path, "{text}");
        }
    }
}
