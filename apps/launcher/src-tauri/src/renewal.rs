//! A newer Lightsuite, which brings newer apps. It is looked for on GitHub, downloaded, and put in the place of this one when
//! nobody needs it.
//!
//! What GitHub says counts only if it is signed by who publishes Lightsuite, and it says the sum of the installer, which is looked at
//! once more while nobody can change it, just before it runs. Never back to an older one.

use std::io::Write;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use base64::prelude::{Engine, BASE64_STANDARD};
use serde::Deserialize;

use crate::carried::{newer, sound, Sound};
use crate::place::Place;
use crate::{installed, net, signed, version};

/// Of the last one that was published. What `publish.mjs` writes.
const FEED: &str = "https://github.com/sergiiopm/lightsuite/releases/latest/download/lightsuite-beta.json";
/// The public half of the key of who publishes. The other half is in no repository.
const SIGNER: &str = "rlqoO1Syge9FRbDYgY2ejJLVn1XzTozfon2hY5cubSG7yPeo2ulSL+kFqRiMkDYlFHEXCPnzli1CRLjfYm07gA==";
const PRODUCT: &str = "Lightsuite Beta";
/// So that what is signed for one edition is not put in another.
const EDITION: &str = "com.lightsuite.beta";
/// In place of those of above, and only in a test: without them, a test never goes out to the network.
const TEST_FEED: &str = "LIGHTSUITE_TEST_FEED";
const TEST_SIGNER: &str = "LIGHTSUITE_TEST_SIGNER";

/// The version that was put last, in the folder of the downloads.
const TRIED: &str = "tried.txt";
/// One that could not be put is not tried again before this, unless somebody asks for it.
const REST: Duration = Duration::from_secs(20 * 60 * 60);
const FEED_SIZE: usize = 1 << 16;

/// How the new one starts, when its installer is done.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Then {
    /// With its window, because somebody is waiting for it.
    Window,
    Background,
}
impl Then {
    pub fn word(self) -> &'static str {
        match self {
            Then::Window => "--updated",
            Then::Background => "--background",
        }
    }
    pub fn given() -> Option<Then> {
        let word = std::env::args().nth(1)?;
        [Then::Window, Then::Background].into_iter().find(|then| then.word() == word)
    }
}

/// `release` is a text and not an object because the signature is of those very letters.
#[derive(Deserialize)]
struct Feed {
    release: String,
    signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
struct Release {
    edition: String,
    version: String,
    url: String,
    size: u64,
    sha256: String,
}
impl Release {
    /// The name that the installers of the suite have, by which `processes.rs` knows them.
    fn file(&self) -> String {
        format!("{PRODUCT}_{}_x64-setup.exe", self.version)
    }
}

fn read(bytes: &[u8], signer: &[u8]) -> Option<Release> {
    let feed: Feed = serde_json::from_slice(bytes).ok()?;
    let signature = BASE64_STANDARD.decode(feed.signature).ok()?;
    signed::is_by(signer, feed.release.as_bytes(), &signature).then_some(())?;
    serde_json::from_str(&feed.release).ok().filter(|release: &Release| release.edition == EDITION)
}

pub struct Renewal {
    test: bool,
    /// The one that runs.
    version: String,
    folder: PathBuf,
    feed: String,
    signer: Vec<u8>,
    /// It is in the folder, and it was sound.
    ready: Mutex<Option<Release>>,
    /// Its installer has been started, so not once more.
    putting: AtomicBool,
}

impl Renewal {
    /// Only for the one that Windows says that is installed. A copy in another folder stays as it is.
    pub fn new(place: &Place) -> Option<Renewal> {
        let exe = std::env::current_exe().ok()?;
        installed::is_home(place, PRODUCT, exe.parent()?).then_some(())?;
        let given = |name| std::env::var(name).ok().filter(|value| !value.is_empty());
        let (feed, signer) = if place.test { (given(TEST_FEED)?, given(TEST_SIGNER)?) } else { (FEED.into(), SIGNER.into()) };
        Some(Renewal::from(place, version::of(&exe)?, feed, &signer))
    }

    fn from(place: &Place, version: String, feed: String, signer: &str) -> Renewal {
        Renewal {
            test: place.test,
            version,
            folder: place.local.join(EDITION).join("update"),
            feed,
            signer: BASE64_STANDARD.decode(signer).unwrap_or_default(),
            ready: Mutex::default(),
            putting: AtomicBool::new(false),
        }
    }

    /// The version that waits to be put.
    pub fn ready(&self) -> Option<String> {
        self.ready.lock().unwrap_or_else(PoisonError::into_inner).as_ref().map(|release| release.version.clone())
    }

    /// Looks for a newer one, and leaves it ready if there is. It takes what the network takes. `None` if it could not know.
    pub fn look(&self) -> Option<()> {
        self.tidy();
        let mut bytes = Vec::new();
        net::get(&self.feed, self.test, |piece| {
            bytes.extend(piece);
            bytes.len() <= FEED_SIZE
        })?;
        let release = read(&bytes, &self.signer)?;
        if !newer(&release.version, &self.ready().unwrap_or_else(|| self.version.clone())) {
            return Some(());
        }
        if self.check(&release).is_none() {
            self.download(&release)?;
        }
        *self.ready.lock().unwrap_or_else(PoisonError::into_inner) = Some(release);
        Some(())
    }

    fn check(&self, release: &Release) -> Option<Sound> {
        sound(&self.folder.join(release.file()), release.size, &release.sha256)
    }

    fn download(&self, release: &Release) -> Option<()> {
        std::fs::create_dir_all(&self.folder).ok()?;
        // With a window and without it, two can be at it. Each one writes its own, and nobody else can take it away meanwhile.
        let part = self.folder.join(format!("{}.part", std::process::id()));
        let mut file = std::fs::OpenOptions::new().write(true).create(true).truncate(true).share_mode(0).open(&part).ok()?;
        let mut left = release.size;
        let whole = net::get(&release.url, self.test, |piece| match left.checked_sub(piece.len() as u64) {
            Some(rest) => {
                left = rest;
                file.write_all(piece).is_ok()
            }
            None => false,
        });
        drop(file);
        if whole.and_then(|()| sound(&part, release.size, &release.sha256)).is_some() {
            // If the other one was first and has it in its hands, what it left is as good.
            let _ = std::fs::rename(&part, self.folder.join(release.file()));
        }
        let _ = std::fs::remove_file(&part);
        self.check(release).map(drop)
    }

    /// What was put already, and what was left halfway. What another one is writing cannot be deleted.
    fn tidy(&self) {
        for entry in std::fs::read_dir(&self.folder).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let version = name.strip_prefix(&format!("{PRODUCT}_")).and_then(|rest| rest.strip_suffix("_x64-setup.exe"));
            let useful = version.is_some_and(|version| newer(version, &self.version)) || (name == TRIED && self.failed());
            if !useful {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }

    /// The last one that was put is newer than this one, so it was not.
    pub fn failed(&self) -> bool {
        std::fs::read_to_string(self.folder.join(TRIED)).is_ok_and(|tried| newer(&tried, &self.version))
    }

    /// Whether it can be put without anybody asking for it.
    fn rested(&self, version: &str) -> bool {
        let tried = self.folder.join(TRIED);
        let since = std::fs::metadata(&tried).and_then(|meta| meta.modified()).ok().and_then(|time| time.elapsed().ok());
        since.is_none_or(|since| since > REST) || std::fs::read_to_string(&tried).is_ok_and(|other| other != version)
    }

    /// Starts the installer of the newer one, if there is one. It ends this program if it is still there when it gets to it.
    /// `asked`: somebody is waiting for it.
    pub fn put(&self, then: Then, asked: bool) -> bool {
        let Some(release) = self.ready.lock().unwrap_or_else(PoisonError::into_inner).clone() else { return false };
        if !asked && !self.rested(&release.version) || self.putting.swap(true, Ordering::SeqCst) {
            return false;
        }
        let started = self.check(&release).is_some_and(|installer| {
            std::fs::write(self.folder.join(TRIED), &release.version).is_ok() && start(&installer.path, then).is_ok()
        });
        self.putting.store(started, Ordering::SeqCst);
        started
    }
}

fn start(installer: &Path, then: Then) -> std::io::Result<()> {
    // In silence, without touching the shortcuts. What goes after `/ARGS` is for the new one, so it is the last.
    let given = ["/S", "/UPDATE", "/R", "/ARGS", then.word()];
    let quiet = || Stdio::null();
    Command::new(installer).args(given).current_dir(std::env::temp_dir()).stdin(quiet()).stdout(quiet()).stderr(quiet()).spawn().map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;
    use crate::net::tests::{fine, Server};
    use crate::signed::tests::Key;
    use sha2::{Digest, Sha256};
    use std::time::SystemTime;

    /// A program of Windows that does nothing with what an installer is given.
    const HARMLESS: &str = "C:\\Windows\\System32\\where.exe";

    struct Published {
        key: Key,
        version: &'static str,
        edition: &'static str,
        installer: Vec<u8>,
        /// The signature that is given, if it is not its own.
        signature: Option<Vec<u8>>,
        /// What the server gives in place of the installer.
        given: Option<Vec<u8>>,
    }
    impl Published {
        fn new(version: &'static str) -> Published {
            let installer = std::fs::read(HARMLESS).unwrap();
            Published { key: Key::new(), version, edition: EDITION, installer, signature: None, given: None }
        }
        /// The server, and a Lightsuite of that version that looks there.
        fn seen_by(self, folder: &Folder, version: &str) -> (Server, Renewal) {
            let signer = BASE64_STANDARD.encode(self.key.signer());
            let sum: String = Sha256::digest(&self.installer).iter().map(|byte| format!("{byte:02x}")).collect();
            let (sign, size) = (self.key, self.installer.len());
            let at = std::sync::Arc::new(Mutex::new(String::new()));
            let own = at.clone();
            let server = Server::new(move |path| match path {
                "/feed" => {
                    let url = format!("{}/setup", own.lock().unwrap());
                    let release =
                        serde_json::json!({ "edition": self.edition, "version": self.version, "url": url, "size": size, "sha256": sum });
                    let release = release.to_string();
                    let signature = self.signature.clone().unwrap_or_else(|| sign.sign(release.as_bytes()));
                    fine(serde_json::json!({ "release": release, "signature": BASE64_STANDARD.encode(signature) }).to_string().as_bytes())
                }
                "/setup" => fine(self.given.as_ref().unwrap_or(&self.installer)),
                _ => fine(&vec![b' '; FEED_SIZE + 1]),
            });
            *at.lock().unwrap() = server.at.clone();
            let place = Place { local: folder.0.clone(), key: String::new(), test: true };
            let renewal = Renewal::from(&place, version.into(), format!("{}/feed", server.at), &signer);
            (server, renewal)
        }
    }
    fn left(renewal: &Renewal) -> Vec<String> {
        let mut names: Vec<_> =
            std::fs::read_dir(&renewal.folder).into_iter().flatten().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    #[test]
    fn a_newer_one_is_left_ready() {
        let folder = Folder::new();
        let (server, renewal) = Published::new("1.0.0-beta.10").seen_by(&folder, "1.0.0-beta.9");
        assert_eq!(renewal.ready(), None);
        assert!(!renewal.put(Then::Window, true), "there was nothing to put");
        assert!(renewal.look().is_some() && renewal.look().is_some());
        assert_eq!(renewal.ready().as_deref(), Some("1.0.0-beta.10"));
        assert_eq!(left(&renewal), ["Lightsuite Beta_1.0.0-beta.10_x64-setup.exe"]);
        // Once, also for the one that comes later and finds it there.
        let later = Renewal { ready: Mutex::default(), ..Published::new("1.0.0").seen_by(&folder, "1.0.0-beta.9").1 };
        let later = Renewal { feed: renewal.feed.clone(), signer: renewal.signer.clone(), ..later };
        assert!(later.look().is_some() && later.ready().is_some());
        assert_eq!(*server.asked.lock().unwrap(), ["/feed", "/setup", "/feed", "/feed"]);
    }

    #[test]
    fn nothing_else_is_brought() {
        let new = || Published::new("1.0.0-beta.10");
        let altered = |mut bytes: Vec<u8>| {
            *bytes.last_mut().unwrap() ^= 1;
            Some(bytes)
        };
        let bytes = new().installer;
        // What is published, whether it could be known, and what was asked for.
        let cases = [
            ("the same", Published::new("1.0.0-beta.9"), true, 1),
            ("older", Published::new("1.0.0-beta.8"), true, 1),
            ("not a version", Published::new("newest"), true, 1),
            ("signed by somebody else", Published { signature: Some(Key::new().sign(b"release")), ..new() }, false, 1),
            ("not signed", Published { signature: Some(Vec::new()), ..new() }, false, 1),
            ("of another edition", Published { edition: "com.lightsuite.app", ..new() }, false, 1),
            ("altered", Published { given: altered(bytes.clone()), ..new() }, false, 2),
            ("cut", Published { given: Some(bytes[..bytes.len() - 1].to_vec()), ..new() }, false, 2),
            ("longer", Published { given: Some([&bytes[..], b"more"].concat()), ..new() }, false, 2),
        ];
        for (what, published, known, asked) in cases {
            let folder = Folder::new();
            let (server, renewal) = published.seen_by(&folder, "1.0.0-beta.9");
            assert_eq!(renewal.look().is_some(), known, "{what}");
            assert_eq!((renewal.ready(), left(&renewal)), (None, Vec::new()), "{what}");
            assert_eq!(server.asked.lock().unwrap().len(), asked, "{what}");
        }
        let folder = Folder::new();
        let (server, renewal) = new().seen_by(&folder, "1.0.0-beta.9");
        assert!(Renewal { feed: format!("{}/endless", server.at), ..renewal }.look().is_none());
    }

    #[test]
    fn what_was_put_goes_away() {
        let folder = Folder::new();
        let (_, renewal) = Published::new("1.0.0-beta.9").seen_by(&folder, "1.0.0-beta.9");
        std::fs::create_dir_all(&renewal.folder).unwrap();
        let put = |name: &str, text: &str| std::fs::write(renewal.folder.join(name), text).unwrap();
        for version in ["1.0.0-beta.8", "1.0.0-beta.9", "1.0.0-beta.10"] {
            put(&format!("Lightsuite Beta_{version}_x64-setup.exe"), "");
        }
        put("123.part", "");
        put(TRIED, "1.0.0-beta.9");
        assert!(!renewal.failed());
        renewal.look().unwrap();
        assert_eq!(left(&renewal), ["Lightsuite Beta_1.0.0-beta.10_x64-setup.exe"]);
        // The one that could not be put is remembered.
        put(TRIED, "1.0.0-beta.10");
        assert!(renewal.failed());
        renewal.look().unwrap();
        assert_eq!(left(&renewal), ["Lightsuite Beta_1.0.0-beta.10_x64-setup.exe", TRIED]);
    }

    #[test]
    fn one_that_fails_is_not_tried_again_and_again() {
        let folder = Folder::new();
        let (_server, renewal) = Published::new("1.0.0-beta.10").seen_by(&folder, "1.0.0-beta.9");
        let again = || {
            renewal.putting.store(false, Ordering::SeqCst);
            renewal.look().unwrap();
        };
        again();
        assert!(renewal.put(Then::Background, false));
        assert!(!renewal.put(Then::Background, false) && !renewal.put(Then::Window, true), "twice at once");
        again();
        assert!(renewal.failed() && !renewal.put(Then::Background, false), "again so soon");
        assert!(renewal.put(Then::Window, true), "it was asked for");
        again();
        let tried = std::fs::File::options().write(true).open(renewal.folder.join(TRIED)).unwrap();
        tried.set_modified(SystemTime::now() - REST - Duration::from_secs(60)).unwrap();
        drop(tried);
        assert!(renewal.put(Then::Background, false), "a day later");
        // The next one is another matter.
        again();
        std::fs::write(renewal.folder.join(TRIED), "1.0.0-beta.9.1").unwrap();
        assert!(renewal.put(Then::Background, false));
        // Changed on the disk after it was looked at.
        again();
        let installer = renewal.folder.join("Lightsuite Beta_1.0.0-beta.10_x64-setup.exe");
        let mut bytes = std::fs::read(&installer).unwrap();
        bytes[1000] ^= 1;
        // The ones that were started may still be there.
        while std::fs::write(&installer, &bytes).is_err() {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(!renewal.put(Then::Window, true));
    }
}
