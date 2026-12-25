//! Videos and sounds of the decks. They can weigh more than all the rest, so they are given by pieces: from the file when they
//! are in it as they are, and otherwise from a copy unpacked little by little, which Windows deletes when nobody has it open.
//!
//! One that is outside of the deck is only touched when it is on a disk of this PC. The address of another one comes in the
//! file, from whoever made it, and only asking for it already tells them something.

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::ops::Range;
use std::os::windows::fs::{FileExt, OpenOptionsExt};
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::{Arc, Condvar, Mutex, PoisonError, Weak};
use std::time::Duration;

use pptx::{Packed, Stream};
use windows::core::HSTRING;
use windows::Win32::Storage::FileSystem::{GetDriveTypeW, FILE_ATTRIBUTE_TEMPORARY, FILE_FLAG_DELETE_ON_CLOSE};

/// The most that goes in an answer. The page asks for what follows.
pub const PIECE: u64 = 1 << 20;
/// A disk that gives nothing for this long will not.
const PATIENCE: Duration = Duration::from_secs(30);

/// The types that WebView2 can play, if it also knows what is inside.
pub fn mime(name: &str) -> Option<&'static str> {
    let (_, extension) = name.rsplit_once('.')?;
    Some(match extension.to_lowercase().as_str() {
        // What is in a MOV is the same as in an MP4, and by its own name it is refused.
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        _ => return None,
    })
}

/// Where a linked file is.
#[derive(Debug, PartialEq)]
pub enum Place {
    Here(PathBuf),
    Missing,
    /// In the network or in the internet. It was not looked at.
    Away,
}

/// `target`: as the deck says it. `beside`: the folder of the deck.
pub fn locate(target: &str, beside: Option<&Path>) -> Place {
    let lower = target.to_lowercase();
    let path = match lower.strip_prefix("file:") {
        Some(_) => {
            let rest = crate::media::percent_decode(&target["file:".len()..]);
            // Three bars and a drive, or two and the name of another PC.
            let bare = rest.trim_start_matches(['/', '\\']);
            if is_drive(bare) { bare.to_string() } else { return Place::Away }
        }
        None if is_drive(target) => target.to_string(),
        // Any other kind of address. One letter is a drive.
        None if lower.split_once(':').is_some() || target.starts_with(['/', '\\']) => return Place::Away,
        None => crate::media::percent_decode(target),
    };
    let path = PathBuf::from(path.replace('/', "\\"));
    let path = match (path.is_absolute(), beside) {
        (true, _) => path,
        (false, Some(folder)) => folder.join(path),
        (false, None) => return Place::Missing,
    };
    let Some(Component::Prefix(prefix)) = path.components().next() else { return Place::Away };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else { return Place::Away };
    const REMOTE: u32 = 4;
    if unsafe { GetDriveTypeW(&HSTRING::from(format!("{}:\\", letter as char))) } == REMOTE {
        return Place::Away;
    }
    // Never something that is not a video or a sound, whatever the deck says.
    if path.is_file() { Place::Here(path) } else { Place::Missing }
}

fn is_drive(path: &str) -> bool {
    let b = path.as_bytes();
    b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'/' | b'\\')
}

#[derive(Clone)]
pub enum Reel {
    Here(Arc<[u8]>, Range<usize>),
    File(Arc<File>, u64),
    Unpacked(Arc<Unpacked>),
}

impl Reel {
    pub fn open(path: &Path) -> io::Result<Reel> {
        let file = File::open(path)?;
        let size = file.metadata()?.len();
        Ok(Reel::File(Arc::new(file), size))
    }

    /// `folder`: for the copy of a packed one.
    pub fn of(stream: Stream, folder: &Path) -> io::Result<Reel> {
        Ok(match stream {
            Stream::Here(all, at) => Reel::Here(all, at),
            Stream::Packed(packed) => Reel::Unpacked(Unpacked::start(packed, folder)?),
        })
    }

    pub fn size(&self) -> u64 {
        match self {
            Reel::Here(_, at) => at.len() as u64,
            Reel::File(_, size) => *size,
            Reel::Unpacked(copy) => copy.size,
        }
    }

    pub fn read(&self, at: Range<u64>) -> io::Result<Vec<u8>> {
        let size = (at.end - at.start) as usize;
        match self {
            Reel::Here(all, place) => {
                let start = place.start + at.start as usize;
                all.get(start..start + size).map(<[u8]>::to_vec).ok_or_else(|| io::ErrorKind::UnexpectedEof.into())
            }
            Reel::File(file, _) => piece(file, at.start, size),
            Reel::Unpacked(copy) => {
                copy.wait(at.end)?;
                piece(&copy.file, at.start, size)
            }
        }
    }
}

fn piece(file: &File, mut at: u64, size: usize) -> io::Result<Vec<u8>> {
    let mut out = vec![0; size];
    let mut done = 0;
    while done < size {
        match file.seek_read(&mut out[done..], at)? {
            0 => return Err(io::ErrorKind::UnexpectedEof.into()),
            n => {
                done += n;
                at += n as u64;
            }
        }
    }
    Ok(out)
}

/// A copy on its way to the disk, that can be read as far as it goes.
pub struct Unpacked {
    file: File,
    size: u64,
    /// How much is written, or that no more will be.
    done: Mutex<Option<u64>>,
    more: Condvar,
}

impl Unpacked {
    fn start(packed: Packed, folder: &Path) -> io::Result<Arc<Unpacked>> {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(1);
        std::fs::create_dir_all(folder)?;
        let name = format!("{}-{}.reel", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(true).share_mode(0);
        // It goes away with the app, also when it is killed.
        options.custom_flags(FILE_FLAG_DELETE_ON_CLOSE.0).attributes(FILE_ATTRIBUTE_TEMPORARY.0);
        let file = options.open(folder.join(name))?;
        let copy = Arc::new(Unpacked { file, size: packed.size, done: Mutex::new(Some(0)), more: Condvar::new() });
        let mut out = Out { to: Arc::downgrade(&copy), at: 0 };
        std::thread::spawn(move || {
            if packed.unpack(&mut out).is_err() {
                if let Some(copy) = out.to.upgrade() {
                    copy.tell(None);
                }
            }
        });
        Ok(copy)
    }

    fn tell(&self, done: Option<u64>) {
        *self.done.lock().unwrap_or_else(PoisonError::into_inner) = done;
        self.more.notify_all();
    }

    fn wait(&self, until: u64) -> io::Result<()> {
        let mut done = self.done.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            let before = done.ok_or(io::ErrorKind::InvalidData)?;
            if before >= until {
                return Ok(());
            }
            let (now, slow) = self.more.wait_timeout(done, PATIENCE).unwrap_or_else(PoisonError::into_inner);
            done = now;
            if slow.timed_out() && *done == Some(before) {
                return Err(io::ErrorKind::TimedOut.into());
            }
        }
    }
}

/// Stops when the deck is closed.
struct Out {
    to: Weak<Unpacked>,
    at: u64,
}

impl Write for Out {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let copy = self.to.upgrade().ok_or(io::ErrorKind::BrokenPipe)?;
        let n = copy.file.seek_write(data, self.at)?;
        self.at += n as u64;
        copy.tell(Some(self.at));
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// The bytes that a `Range` asks for, never more than a piece. None: there are no such ones.
pub fn range(asked: Option<&str>, size: u64) -> Option<Range<u64>> {
    let one = asked.and_then(|a| a.trim().strip_prefix("bytes=")).and_then(|a| a.split(',').next()).unwrap_or("0-");
    let (from, to) = one.trim().split_once('-')?;
    let (start, end) = match (from.parse::<u64>(), to.parse::<u64>()) {
        (Ok(start), Ok(last)) => (start, last.checked_add(1)?.min(size)),
        (Ok(start), Err(_)) => (start, size),
        // The last ones.
        (Err(_), Ok(last)) => (size.saturating_sub(last), size),
        _ => return None,
    };
    (start < end).then(|| start..end.min(start + PIECE))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    #[test]
    fn a_packed_one_is_read_from_any_place_and_leaves_nothing() {
        let dir = Folder::new();
        let deck = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../crates/pptx/tests/fixtures/06-media.pptx")).unwrap();
        let deck = pptx::Deck::open(deck).unwrap();
        let whole = deck.media("ppt/media/media1.mp4").map(|m| m.0);
        assert!(whole.is_none(), "only pictures are given whole");
        let reel = Reel::of(deck.stream("ppt/media/media1.mp4").unwrap(), &dir.0).unwrap();
        assert!(matches!(reel, Reel::Unpacked(_)));
        let all = reel.read(0..reel.size()).unwrap();
        assert_eq!(&all[4..8], b"ftyp");
        assert_eq!(reel.read(1000..1010).unwrap(), all[1000..1010]);
        assert_eq!(dir.names().len(), 1);
        drop(reel);
        assert!(dir.names().is_empty(), "{:?}", dir.names());
    }

    #[test]
    fn a_range_is_a_piece() {
        assert_eq!(range(None, 10), Some(0..10));
        assert_eq!(range(Some("bytes=0-"), 5 * PIECE), Some(0..PIECE));
        assert_eq!(range(Some("bytes=5-7"), 10), Some(5..8));
        assert_eq!(range(Some("bytes=5-70"), 10), Some(5..10));
        assert_eq!(range(Some("bytes=-3"), 10), Some(7..10));
        for none in ["bytes=10-", "bytes=7-5", "bytes=a-b", "bytes=5"] {
            assert_eq!(range(Some(none), 10), None, "{none}");
        }
        assert_eq!(range(None, 0), None);
    }

    #[test]
    fn nothing_out_of_this_pc_is_looked_at() {
        let dir = Folder::new();
        let file = dir.file("un vídeo.mp4", b"x");
        let here = Place::Here(file.clone());
        let full = file.to_string_lossy().into_owned();
        assert_eq!(locate(&full, None), here);
        assert_eq!(locate(&format!("file:///{}", full.replace('\\', "/").replace(' ', "%20")), None), here);
        assert_eq!(locate("un%20vídeo.mp4", Some(&dir.0)), here);
        assert_eq!(locate("other.mp4", Some(&dir.0)), Place::Missing);
        assert_eq!(locate("other.mp4", None), Place::Missing);
        for away in [r"\\server\share\a.mp4", "//server/a.mp4", "file://server/a.mp4", r"file:\\server\a.mp4", "file:////server/a.mp4", "http://a.example/b.mp4", r"\\?\UNC\server\a.mp4", r"\\.\pipe\a", "/a.mp4", "smb://a/b.mp4"] {
            assert_eq!(locate(away, Some(&dir.0)), Place::Away, "{away}");
        }
        // A deck that is itself in the network.
        assert_eq!(locate("a.mp4", Some(Path::new(r"\\server\share"))), Place::Away);
    }
}
