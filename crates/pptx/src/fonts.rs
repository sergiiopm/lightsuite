//! Fonts of this PC: those Windows has, those Office keeps for itself, and what PowerPoint draws instead of one
//! that is nowhere. Office's are read where they are. Their license allows no copy, so they are never written
//! anywhere.

use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const TRUETYPE: [&[u8]; 3] = [&[0, 1, 0, 0], b"OTTO", b"true"];
/// Of the tables read here. Real ones are far smaller.
const LONGEST_TABLE: u32 = 1 << 20;
/// The largest ones, of Chinese or Japanese, take about 20 MB.
const LARGEST_FONT: u64 = 64 << 20;
/// Bytes of a family name. Many records can share the same text, so a damaged font could ask for gigabytes.
const LONGEST_NAME: u16 = 256;

struct Face {
    /// For the address of the font. It says nothing about the disk.
    id: String,
    path: PathBuf,
    revision: u32,
    bold: bool,
    italic: bool,
}

#[derive(Default)]
struct Fonts {
    /// In lower case.
    installed: HashSet<String>,
    office: HashMap<String, Vec<Face>>,
}

fn here() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(|| Fonts::new(system::families(), &system::office_folders()))
}

pub fn is_here(name: &str) -> bool {
    here().has(&name.to_lowercase())
}

/// The font PowerPoint draws instead of `name` when this PC does not have it. `embedded`: the deck says it carries it,
/// and PowerPoint does not read it. None if it is here.
pub fn stand_in(name: &str, embedded: bool) -> Option<&'static str> {
    let fonts = here();
    // Where the fonts of the system are not known, nothing is said about them.
    if fonts.installed.is_empty() || fonts.has(&name.to_lowercase()) {
        return None;
    }
    Some(instead_of(name, embedded))
}

/// `@font-face` rules for the fonts of Office, which the page loads as it needs them. `address` is given the id and the file.
pub fn office_faces(address: impl Fn(&str, &Path) -> String) -> String {
    let mut all: Vec<_> = here().office.iter().collect();
    all.sort_by(|a, b| a.0.cmp(b.0));
    let rule = |name: &str, f: &Face| {
        format!(
            "@font-face{{font-family:'{}';src:url(\"{}\");font-weight:{};font-style:{}}}",
            name.replace(['\'', '"', '<', '\\'], ""),
            address(&f.id, &f.path),
            if f.bold { 700 } else { 400 },
            if f.italic { "italic" } else { "normal" }
        )
    };
    all.into_iter().flat_map(|(name, faces)| faces.iter().map(move |f| rule(name, f))).collect()
}

/// The bytes of one of Office's. Only those that were found have an id, so no other file can be asked for.
pub fn office_font(id: &str) -> Option<Vec<u8>> {
    let face = here().office.values().flatten().find(|f| f.id == id)?;
    face.read()
}

impl Face {
    fn read(&self) -> Option<Vec<u8>> {
        // Something else may be there since the folder was looked at, or a link to another place.
        if self.path.canonicalize().ok()? != self.path {
            return None;
        }
        let mut file = File::open(&self.path).ok()?;
        read_font(&mut file)?;
        let mut bytes = Vec::new();
        file.rewind().and_then(|()| file.take(LARGEST_FONT).read_to_end(&mut bytes)).ok()?;
        Some(bytes)
    }
}

impl Fonts {
    fn new(installed: HashSet<String>, folders: &[PathBuf]) -> Fonts {
        let mut fonts = Fonts { installed, office: HashMap::new() };
        for root in folders.iter().filter_map(|f| f.canonicalize().ok()) {
            fonts.scan(&root, &root, 1);
        }
        fonts
    }

    fn has(&self, name: &str) -> bool {
        self.installed.contains(name) || self.office.contains_key(name)
    }

    /// `deeper`: folders below this one. Office keeps each family of its cloud in a folder of its own.
    fn scan(&mut self, root: &Path, folder: &Path, deeper: usize) {
        for path in std::fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path()) {
            // Resolved, so that a link cannot lead out of the folder.
            let Some(path) = path.canonicalize().ok().filter(|p| p.starts_with(root)) else { continue };
            if path.is_dir() {
                if deeper > 0 {
                    self.scan(root, &path, deeper - 1);
                }
                continue;
            }
            let Some((families, revision, bold, italic)) = File::open(&path).ok().and_then(|mut f| read_font(&mut f)) else { continue };
            // The same every time, for the pages that ask later.
            let mut hash = DefaultHasher::new();
            path.hash(&mut hash);
            let id = format!("{:x}", hash.finish());
            for name in families.iter().map(|n| n.to_lowercase()).collect::<HashSet<_>>() {
                if self.installed.contains(&name) {
                    continue;
                }
                let face = Face { id: id.clone(), path: path.clone(), revision, bold, italic };
                let faces = self.office.entry(name).or_default();
                // Old versions stay next to the new ones.
                match faces.iter_mut().find(|f| (f.bold, f.italic) == (bold, italic)) {
                    Some(other) if other.revision < revision => *other = face,
                    Some(_) => {}
                    None => faces.push(face),
                }
            }
        }
    }
}

/// Found by asking PowerPoint for fonts that do not exist: neither the kind of font that the deck describes nor the
/// theme changes anything, only how the name begins.
fn instead_of(name: &str, embedded: bool) -> &'static str {
    const BY_NAME: [(&str, &str); 7] = [
        ("segoe", "Segoe UI"),
        ("arial", "Arial"),
        ("helvetica", "Arial"),
        ("times", "Times New Roman"),
        ("courier", "Courier New"),
        ("roboto", "Roboto"),
        ("bahnschrift", "Bahnschrift"),
    ];
    if embedded {
        return "Arial";
    }
    let name = name.to_lowercase();
    BY_NAME.iter().find(|(start, _)| name.starts_with(start)).map_or("Calibri", |(_, font)| font)
}

/// Families, revision, bold and italic. None if it is not a font, or if a part is missing, as in a download that was cut.
fn read_font(file: &mut (impl Read + Seek)) -> Option<(Vec<String>, u32, bool, bool)> {
    let size = file.seek(SeekFrom::End(0)).ok().filter(|size| *size <= LARGEST_FONT)?;
    file.rewind().ok()?;
    let mut start = [0; 12];
    file.read_exact(&mut start).ok()?;
    if !TRUETYPE.contains(&&start[..4]) {
        return None;
    }
    let mut list = vec![0; usize::from(short(&start, 4)?) * 16];
    file.read_exact(&mut list).ok()?;
    if list.chunks(16).any(|e| long(e, 8).zip(long(e, 12)).is_none_or(|(at, length)| u64::from(at) + u64::from(length) > size)) {
        return None;
    }
    let mut table = |name: &[u8]| -> Option<Vec<u8>> {
        let entry = list.chunks(16).find(|e| &e[..4] == name)?;
        let (offset, length) = (long(entry, 8)?, long(entry, 12)?);
        let mut bytes = vec![0; (length <= LONGEST_TABLE).then_some(length as usize)?];
        file.seek(SeekFrom::Start(offset.into())).ok()?;
        file.read_exact(&mut bytes).ok()?;
        Some(bytes)
    };
    let (names, head, os2) = (table(b"name")?, table(b"head")?, table(b"OS/2")?);
    let style = short(&os2, 62)?;
    let families = families(&names);
    (!families.is_empty()).then_some((families, long(&head, 4)?, style & 0x20 != 0, style & 1 != 0))
}

/// Family names as Office lists them, in every language.
fn families(names: &[u8]) -> Vec<String> {
    const WINDOWS: u16 = 3;
    const FAMILY: u16 = 1;
    let (count, texts) = (short(names, 2).unwrap_or(0), usize::from(short(names, 4).unwrap_or(0)));
    let read = |at: usize| {
        if short(names, at)? != WINDOWS || short(names, at + 6)? != FAMILY {
            return None;
        }
        let from = texts + usize::from(short(names, at + 10)?);
        let length = short(names, at + 8).filter(|length| *length <= LONGEST_NAME)?;
        let bytes = names.get(from..from + usize::from(length))?;
        Some(String::from_utf16_lossy(&bytes.chunks_exact(2).map(|b| u16::from_be_bytes([b[0], b[1]])).collect::<Vec<_>>()))
    };
    let mut all: Vec<String> = (0..usize::from(count)).filter_map(|i| read(6 + 12 * i)).collect();
    all.dedup();
    all
}

fn short(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(bytes.get(at..at + 2)?.try_into().ok()?))
}
fn long(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

#[cfg(windows)]
mod system {
    use std::collections::HashSet;
    use std::ffi::c_void;
    use std::path::PathBuf;

    #[repr(C)]
    struct LogFont {
        numbers: [i32; 5],
        italic: u8,
        underline: u8,
        strike: u8,
        charset: u8,
        rest: [u8; 4],
        name: [u16; 32],
    }
    type Each = unsafe extern "system" fn(*const LogFont, *const c_void, u32, isize) -> i32;
    #[link(name = "gdi32")]
    extern "system" {
        fn EnumFontFamiliesExW(dc: *mut c_void, wanted: *const LogFont, each: Each, given: isize, flags: u32) -> i32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetDC(window: *mut c_void) -> *mut c_void;
        fn ReleaseDC(window: *mut c_void, dc: *mut c_void) -> i32;
    }

    /// Families as Windows tells old programs, and Office, about them. In lower case.
    pub fn families() -> HashSet<String> {
        unsafe extern "system" fn each(font: *const LogFont, _: *const c_void, _: u32, given: isize) -> i32 {
            // SAFETY: Windows gives a whole LOGFONTW, and `given` is the set below, alive during the call.
            let (font, all) = unsafe { (&*font, &mut *(given as *mut HashSet<String>)) };
            let end = font.name.iter().position(|&c| c == 0).unwrap_or(font.name.len());
            all.insert(String::from_utf16_lossy(&font.name[..end]).to_lowercase());
            1
        }
        const ANY_CHARSET: u8 = 1;
        let wanted = LogFont { numbers: [0; 5], italic: 0, underline: 0, strike: 0, charset: ANY_CHARSET, rest: [0; 4], name: [0; 32] };
        let mut all = HashSet::new();
        // SAFETY: the structures are those Windows documents, and nothing is kept after the call.
        unsafe {
            let dc = GetDC(std::ptr::null_mut());
            EnumFontFamiliesExW(dc, &wanted, each, &raw mut all as isize, 0);
            ReleaseDC(std::ptr::null_mut(), dc);
        }
        all
    }

    /// Those it downloads, and those it brings but does not install.
    pub fn office_folders() -> Vec<PathBuf> {
        let from = |name: &str, rest: &str| Some(PathBuf::from(std::env::var_os(name)?).join(rest));
        [
            from("LOCALAPPDATA", r"Microsoft\FontCache\4\CloudFonts"),
            from("ProgramFiles", r"Microsoft Office\root\VFS\Fonts\private"),
            from("ProgramFiles(x86)", r"Microsoft Office\root\VFS\Fonts\private"),
        ]
        .into_iter()
        .flatten()
        .collect()
    }
}

#[cfg(not(windows))]
mod system {
    pub fn families() -> std::collections::HashSet<String> {
        Default::default()
    }
    pub fn office_folders() -> Vec<std::path::PathBuf> {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The tables that are read, and nothing to draw.
    fn font(family: &str, revision: u32, style: u16) -> Vec<u8> {
        let text: Vec<u8> = family.encode_utf16().flat_map(u16::to_be_bytes).collect();
        let mut name = [0u16, 1, 18, 3, 1, 0x409, 1, text.len() as u16, 0].map(u16::to_be_bytes).concat();
        name.extend(text);
        let mut head = vec![0; 54];
        head[4..8].copy_from_slice(&revision.to_be_bytes());
        let mut os2 = vec![0; 78];
        os2[62..64].copy_from_slice(&style.to_be_bytes());
        let tables = [(b"name", name), (b"head", head), (b"OS/2", os2)];
        let mut bytes = vec![0, 1, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0];
        let mut at = 12 + 16 * tables.len();
        for (tag, table) in &tables {
            bytes.extend([tag.as_slice(), &[0; 4], &(at as u32).to_be_bytes(), &(table.len() as u32).to_be_bytes()].concat());
            at += table.len();
        }
        tables.into_iter().for_each(|(_, table)| bytes.extend(table));
        bytes
    }

    #[test]
    fn finds_the_newest_file_of_each_face() {
        let dir = std::env::temp_dir().join(format!("pptx-fonts-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("Aptos")).unwrap();
        for (file, bytes) in [
            ("1.ttf", font("Aptos", 1, 0x40)),
            ("2.ttf", font("Aptos", 2, 0x40)),
            ("3.ttf", font("Aptos", 1, 0x21)),
            ("4.ttf", font("Aptos", 9, 0x21)[..100].to_vec()),
            ("5.ttf", font("Arial", 9, 0x40)),
            ("notes.txt", b"not a font at all".to_vec()),
        ] {
            std::fs::write(dir.join("Aptos").join(file), bytes).unwrap();
        }
        let fonts = Fonts::new(HashSet::from(["arial".to_string()]), std::slice::from_ref(&dir));
        assert!(fonts.has("aptos") && fonts.has("arial") && !fonts.has("nowhere"));
        assert_eq!(fonts.office.len(), 1, "what Windows has is not taken from Office");
        let mut faces: Vec<_> = fonts.office["aptos"].iter().map(|f| (f.revision, f.bold, f.italic)).collect();
        faces.sort();
        assert_eq!(faces, [(1, true, true), (2, false, false)]);
        let regular = fonts.office["aptos"].iter().find(|f| !f.bold).unwrap();
        assert_eq!(regular.read().unwrap(), font("Aptos", 2, 0x40));
        // Something else takes its place.
        std::fs::write(&regular.path, b"private notes").unwrap();
        assert!(regular.read().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_font_is_left_out() {
        let good = font("Aptos", 1, 0x40);
        let read = |bytes: &[u8]| read_font(&mut std::io::Cursor::new(bytes));
        assert!(read(&good).is_some());
        assert!((0..good.len()).all(|n| read(&good[..n]).is_none()));
        for at in 0..good.len() {
            for value in [0, 1, 0x7f, 0x80, 0xff] {
                let mut bytes = good.clone();
                let end = (at + 4).min(bytes.len());
                bytes[at..end].fill(value);
                read(&bytes);
            }
        }
    }

    #[test]
    fn stands_in_as_powerpoint_does() {
        for (name, font) in [("Segoe Nowhere", "Segoe UI"), ("HelveticaNeue", "Arial"), ("Times", "Times New Roman"), ("Open Sauce", "Calibri")] {
            assert_eq!(instead_of(name, false), font);
        }
        assert_eq!(instead_of("Segoe UI Bold", true), "Arial");
    }

    #[cfg(windows)]
    #[test]
    fn knows_the_fonts_of_windows() {
        assert!(["Arial", "times new roman", "Segoe UI"].iter().all(|n| stand_in(n, false).is_none()));
        assert_eq!(stand_in("No Such Font", false), Some("Calibri"));
    }
}
