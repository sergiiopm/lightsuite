//! Fonts of this PC: those Windows has, those Office keeps for itself, and what PowerPoint draws instead of one
//! that is nowhere. Office's are read where they are. Their license allows no copy, so they are never written
//! anywhere.

use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

const TRUETYPE: [&[u8]; 3] = [&[0, 1, 0, 0], b"OTTO", b"true"];
/// Of the tables read here. Real ones are far smaller.
const LONGEST_TABLE: u32 = 1 << 20;
/// The largest ones, of Chinese or Japanese, take about 20 MB.
const LARGEST_FONT: u64 = 64 << 20;
/// Bytes of a family name. Many records can share the same text, so a damaged font could ask for gigabytes.
const LONGEST_NAME: u16 = 256;

/// Of a font, as parts of the size of its letters.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Metrics {
    pub ascent: f64,
    pub descent: f64,
    /// What Word leaves between two lines besides them.
    pub gap: f64,
    /// Width of a usual letter.
    pub average: f64,
}

/// Those of Arial, for when nothing is known.
const USUAL: Metrics = Metrics { ascent: 0.905, descent: 0.212, gap: 0.033, average: 0.441 };

struct Face {
    /// For the address of the font. It says nothing about the disk.
    id: String,
    path: PathBuf,
    revision: u32,
    bold: bool,
    italic: bool,
    metrics: Metrics,
}

#[derive(Default)]
struct Fonts {
    /// In lower case.
    installed: HashMap<String, Metrics>,
    office: HashMap<String, Vec<Face>>,
}

fn here() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(|| Fonts::new(system::families(), &system::office_folders()))
}

pub fn metrics(name: &str) -> Metrics {
    let (fonts, name) = (here(), name.to_lowercase());
    let office = || fonts.office.get(&name).and_then(|faces| faces.iter().min_by_key(|f| (f.bold, f.italic))).map(|f| f.metrics);
    fonts.installed.get(&name).copied().or_else(office).unwrap_or(USUAL)
}

/// The outline of a letter, in parts of its size, with its base at zero and down as more. None without Windows.
pub(crate) fn letter(c: char, name: &str, bold: bool, italic: bool) -> Option<Vec<crate::warp::Step>> {
    let office = here().office.get(&name.to_lowercase()).and_then(|f| f.iter().find(|f| (f.bold, f.italic) == (bold, italic)).or(f.first()));
    system::letter(c, name, bold, italic, office.map(|f| f.path.as_path()))
}

/// How much some pairs of letters move, in parts of their size.
pub(crate) fn kerning(name: &str, bold: bool, italic: bool) -> HashMap<(char, char), f64> {
    system::kerning(name, bold, italic)
}

/// How wide a text is, in parts of the size of its letters. The page knows better, but this says which tab stop comes next.
pub fn width(text: &str, name: &str, bold: bool, italic: bool) -> f64 {
    /// Of each letter that was measured, by font. Asking Windows takes longer than drawing all the rest of a chart.
    type Known = HashMap<(String, bool, bool), HashMap<char, f64>>;
    static KNOWN: Mutex<Option<Known>> = Mutex::new(None);
    let name = name.to_lowercase();
    let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
    let letters = known.get_or_insert_with(HashMap::new).entry((name.clone(), bold, italic)).or_default();
    let ask = |c: char| {
        let office = here().office.get(&name).and_then(|f| f.iter().find(|f| (f.bold, f.italic) == (bold, italic)).or(f.first()));
        let text = c.to_string();
        system::width(&text, &name, bold, italic, office.map(|f| f.path.as_path())).unwrap_or_else(|| about(&text, metrics(&name)))
    };
    text.chars().map(|c| *letters.entry(c).or_insert_with(|| ask(c))).sum()
}

fn about(text: &str, metrics: Metrics) -> f64 {
    // Thousandths of Arial, from the space to the tilde.
    const ARIAL: [u16; 95] = [
        278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
        1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
        333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
    ];
    let of = |c: char| (c as usize).checked_sub(32).and_then(|i| ARIAL.get(i)).map_or(0.556, |w| f64::from(*w) / 1000.0);
    text.chars().map(of).sum::<f64>() * metrics.average / USUAL.average
}

/// Weight from which a face is the bold one of its family.
const BOLD: i32 = 600;

/// `@font-face` rules for the families of Windows whose name says a weight or a width. Chromium takes them for the
/// family without it, and draws another weight or no such font at all.
pub fn local_faces() -> String {
    const PARTS: [&str; 17] = ["extralight", "semicondensed", "wide", "light", "semilight", "semibold", "bold", "demi", "medium", "black", "heavy", "thin", "extrabold", "ultra", "condensed", "cond", "book"];
    // Windows cuts the names of families, and then only it knows them.
    const LONGEST: usize = 31;
    let cut = |name: &str| name.chars().count() == LONGEST;
    let named = |name: &&String| !name.starts_with('@') && name.contains(' ') && (cut(name) || name.split(' ').next_back().is_some_and(|w| PARTS.contains(&w)));
    let mut names: Vec<&String> = here().installed.keys().filter(named).collect();
    names.sort();
    let mut out = String::new();
    for name in names {
        let faces = system::faces(name);
        let two = |italic: bool| faces.iter().filter(|f| f.2 == italic).count() > 1;
        for (at, (full, weight, italic)) in faces.iter().enumerate() {
            // The only weight there is serves for all. Windows, and the browser when told, thicken a light one for bold.
            const THICKENED_UNDER: i32 = 550;
            let weight = match (two(*italic), *weight) {
                (false, w) if w < THICKENED_UNDER => "1 500",
                (false, _) => "1 1000",
                (true, w) if w < BOLD => "400",
                (true, _) => "700",
            };
            let style = if *italic { "italic" } else { "normal" };
            let (source, axes) = match instance(full) {
                Some((font, width)) => (font, format!(";font-variation-settings:'wght' {},'wdth' {width}", faces[at].1)),
                None => (full.clone(), String::new()),
            };
            out.push_str(&format!("@font-face{{font-family:'{}';src:local('{}');font-weight:{weight};font-style:{style}{axes}}}", clean(name), clean(&source)));
        }
    }
    out
}

/// The fonts of Windows that are one file for every weight and width. The browser finds the file by the name of one of
/// them and draws the usual one, so it is told which: the font and its width.
fn instance(full: &str) -> Option<(String, f64)> {
    const LONG: &str = "Segoe UI Variable ";
    if let Some(rest) = full.strip_prefix(LONG) {
        let (size, weight) = rest.split_once(' ')?;
        return (!weight.is_empty()).then(|| (format!("{LONG}{size}"), 100.0));
    }
    let look = full.strip_prefix("Bahnschrift ")?;
    let width = if look.ends_with("SemiCondensed") { 87.5 } else if look.ends_with("Condensed") { 75.0 } else { 100.0 };
    Some(("Bahnschrift".into(), width))
}

fn clean(name: &str) -> String {
    name.replace(['\'', '"', '<', '\\'], "")
}

pub fn is_here(name: &str) -> bool {
    here().has(&name.to_lowercase())
}

/// The family, and whether it is bold and italic, of a name that says more than its family, as "Cambria Bold".
/// Windows finds a font by its whole name, which it has in its own language: elsewhere "Arial Bold" is "Arial Negrita",
/// and PowerPoint then draws the usual Arial. `embedded`, as in `stand_in`.
pub fn face(name: &str, embedded: bool) -> Option<(String, bool, bool)> {
    let fonts = here();
    if fonts.has(&name.to_lowercase()) {
        return None;
    }
    let shorter = |end: &str| name.len().checked_sub(end.len()).filter(|&at| name.get(at..).is_some_and(|e| e.eq_ignore_ascii_case(end))).map(|at| &name[..at]);
    let family = [" Bold Italic", " Bold", " Italic"].into_iter().find_map(shorter).or_else(|| name.split_once('-').map(|n| n.0))?;
    let known = system::faces(name);
    if embedded && known.is_empty() {
        return None;
    }
    let (bold, italic) = known.first().map_or((false, false), |f| (f.1 >= BOLD, f.2));
    fonts.has(&family.to_lowercase()).then(|| (family.to_string(), bold, italic))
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
            clean(name),
            address(&f.id, &f.path),
            if f.bold { 700 } else { 400 },
            if f.italic { "italic" } else { "normal" }
        )
    };
    all.into_iter().flat_map(|(name, faces)| faces.iter().map(move |f| rule(name, f))).collect()
}

/// A file of this PC, for a page that is a file too.
pub fn file_address(file: &Path) -> String {
    let text = file.to_string_lossy();
    format!("file:///{}", text.trim_start_matches(r"\\?\").replace('\\', "/").replace('#', "%23"))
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
    fn new(installed: HashMap<String, Metrics>, folders: &[PathBuf]) -> Fonts {
        let mut fonts = Fonts { installed, office: HashMap::new() };
        for root in folders.iter().filter_map(|f| f.canonicalize().ok()) {
            fonts.scan(&root, &root, 1);
        }
        fonts
    }

    fn has(&self, name: &str) -> bool {
        self.installed.contains_key(name) || self.office.contains_key(name)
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
            let Some((families, revision, bold, italic, metrics)) = File::open(&path).ok().and_then(|mut f| read_font(&mut f)) else { continue };
            // The same every time, for the pages that ask later.
            let mut hash = DefaultHasher::new();
            path.hash(&mut hash);
            let id = format!("{:x}", hash.finish());
            for name in families.iter().map(|n| n.to_lowercase()).collect::<HashSet<_>>() {
                if self.installed.contains_key(&name) {
                    continue;
                }
                let face = Face { id: id.clone(), path: path.clone(), revision, bold, italic, metrics };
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
    const BY_NAME: [(&str, &str); 10] = [
        ("segoe", "Segoe UI"),
        ("arial", "Arial"),
        ("helvetica", "Arial"),
        ("times", "Times New Roman"),
        ("courier", "Courier New"),
        ("roboto", "Roboto"),
        ("bahnschrift", "Bahnschrift"),
        ("open sans", "Segoe UI"),
        ("lato", "Segoe UI"),
        ("palatino", "Palatino Linotype"),
    ];
    if embedded {
        return "Arial";
    }
    let name = name.to_lowercase();
    BY_NAME.iter().find(|(start, _)| name.starts_with(start)).map_or("Calibri", |(_, font)| font)
}

/// Families, revision, bold, italic and measures. None if it is not a font, or if a part is missing, as in a download that was cut.
fn read_font(file: &mut (impl Read + Seek)) -> Option<(Vec<String>, u32, bool, bool, Metrics)> {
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
    // Some fonts ask for the measures of typographers instead of those of Windows.
    let (up, down) = if style & 0x80 != 0 { (68, 70) } else { (74, 76) };
    let em = f64::from(short(&head, 18)?);
    let part = |at: usize| short(&os2, at).map(|v| f64::from(v as i16).abs() / em);
    let (ascent, descent) = (part(up)?, part(down)?);
    // As Windows gives it: what the letters of `hhea` leave, once those of Windows are taken away.
    let hhea = table(b"hhea").unwrap_or_default();
    let own = |at: usize| short(&hhea, at).map_or(0.0, |v| f64::from(v as i16) / em);
    let gap = (own(8) - (ascent + descent - own(4) + own(6))).max(0.0);
    let metrics = Metrics { ascent, descent, gap, average: part(2)? };
    let good = !families.is_empty() && metrics.ascent + metrics.descent > 0.0 && em > 0.0;
    good.then_some((families, long(&head, 4)?, style & 0x20 != 0, style & 1 != 0, metrics))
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
    use super::Metrics;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::path::PathBuf;

    use crate::warp::Step;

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
    type Each = unsafe extern "system" fn(*const LogFont, *const [i32; 7], u32, isize) -> i32;
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateFontIndirectW(font: *const LogFont) -> *mut c_void;
        fn SelectObject(dc: *mut c_void, object: *mut c_void) -> *mut c_void;
        fn DeleteObject(object: *mut c_void) -> i32;
        fn GetKerningPairsW(dc: *mut c_void, many: u32, pairs: *mut Pair) -> u32;
        fn SetBkMode(dc: *mut c_void, mode: i32) -> i32;
        fn SetTextAlign(dc: *mut c_void, how: u32) -> u32;
        fn BeginPath(dc: *mut c_void) -> i32;
        fn EndPath(dc: *mut c_void) -> i32;
        fn TextOutW(dc: *mut c_void, x: i32, y: i32, text: *const u16, length: i32) -> i32;
        fn GetPath(dc: *mut c_void, points: *mut [i32; 2], kinds: *mut u8, room: i32) -> i32;
        fn CreateCompatibleDC(dc: *mut c_void) -> *mut c_void;
        fn DeleteDC(dc: *mut c_void) -> i32;
        fn GetTextExtentPoint32W(dc: *mut c_void, text: *const u16, length: i32, size: *mut [i32; 2]) -> i32;
        fn AddFontResourceExW(file: *const u16, how: u32, reserved: *mut c_void) -> i32;
        fn EnumFontFamiliesExW(dc: *mut c_void, wanted: *const LogFont, each: Each, given: isize, flags: u32) -> i32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetDC(window: *mut c_void) -> *mut c_void;
        fn ReleaseDC(window: *mut c_void, dc: *mut c_void) -> i32;
    }

    /// Families as Windows tells old programs, and Office, about them. In lower case.
    pub fn families() -> HashMap<String, Metrics> {
        unsafe extern "system" fn each(font: *const LogFont, measures: *const [i32; 7], _: u32, given: isize) -> i32 {
            // SAFETY: Windows gives a whole LOGFONTW and a whole TEXTMETRICW, and `given` is the map below, alive during the call.
            let (font, measures, all) = unsafe { (&*font, &*measures, &mut *(given as *mut HashMap<String, Metrics>)) };
            let end = font.name.iter().position(|&c| c == 0).unwrap_or(font.name.len());
            // Height, ascent, descent, what of the height is not letters, and the width of a usual letter.
            let [height, up, down, inside, gap, average, _] = measures.map(f64::from);
            let em = (height - inside).max(1.0);
            all.entry(String::from_utf16_lossy(&font.name[..end]).to_lowercase()).or_insert(Metrics { ascent: up / em, descent: down / em, gap: gap / em, average: average / em });
            1
        }
        const ANY_CHARSET: u8 = 1;
        let wanted = LogFont { numbers: [0; 5], italic: 0, underline: 0, strike: 0, charset: ANY_CHARSET, rest: [0; 4], name: [0; 32] };
        let mut all = HashMap::new();
        // SAFETY: the structures are those Windows documents, and nothing is kept after the call.
        unsafe {
            let dc = GetDC(std::ptr::null_mut());
            EnumFontFamiliesExW(dc, &wanted, each, &raw mut all as isize, 0);
            ReleaseDC(std::ptr::null_mut(), dc);
        }
        all
    }

    fn named(name: &str) -> LogFont {
        let mut font = LogFont { numbers: [0; 5], italic: 0, underline: 0, strike: 0, charset: 1, rest: [0; 4], name: [0; 32] };
        // Windows cuts longer names, and always leaves a zero at the end.
        font.name.iter_mut().zip(name.encode_utf16().take(31)).for_each(|(to, from)| *to = from);
        font
    }

    /// Full name, weight and whether it is italic, of each face of a family.
    pub fn faces(name: &str) -> Vec<(String, i32, bool)> {
        unsafe extern "system" fn each(font: *const LogFont, _: *const [i32; 7], _: u32, given: isize) -> i32 {
            // SAFETY: with these calls Windows gives a whole ENUMLOGFONTEXW, where the full name comes after the font.
            let (font, full, all) = unsafe { (&*font, &*font.add(1).cast::<[u16; 64]>(), &mut *(given as *mut Vec<(String, i32, bool)>)) };
            let end = full.iter().position(|&c| c == 0).unwrap_or(full.len());
            let face = (String::from_utf16_lossy(&full[..end]), font.numbers[4], font.italic != 0);
            if !all.iter().any(|f| (f.1 >= super::BOLD, f.2) == (face.1 >= super::BOLD, face.2)) {
                all.push(face);
            }
            1
        }
        let mut all = Vec::new();
        // SAFETY: as in `families`.
        unsafe {
            let dc = GetDC(std::ptr::null_mut());
            EnumFontFamiliesExW(dc, &named(name), each, &raw mut all as isize, 0);
            ReleaseDC(std::ptr::null_mut(), dc);
        }
        all
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Pair {
        first: u16,
        second: u16,
        by: i32,
    }

    pub fn kerning(name: &str, bold: bool, italic: bool) -> HashMap<(char, char), f64> {
        const EM: i32 = 1000;
        let font = sized(name, EM, bold, italic);
        let mut pairs = Vec::new();
        // SAFETY: what is made here is given back here, and the list has the room that Windows is told.
        unsafe {
            let dc = CreateCompatibleDC(std::ptr::null_mut());
            let made = CreateFontIndirectW(&font);
            let before = SelectObject(dc, made);
            let many = GetKerningPairsW(dc, 0, std::ptr::null_mut());
            pairs.resize(many as usize, Pair { first: 0, second: 0, by: 0 });
            GetKerningPairsW(dc, many, pairs.as_mut_ptr());
            SelectObject(dc, before);
            DeleteObject(made);
            DeleteDC(dc);
        }
        let letter = |c: u16| char::from_u32(u32::from(c));
        pairs.iter().filter_map(|p| Some(((letter(p.first)?, letter(p.second)?), f64::from(p.by) / f64::from(EM)))).collect()
    }

    /// Lends Windows, only for this process, a font that is in a file.
    fn bring(file: &std::path::Path) -> Option<()> {
        use std::os::windows::ffi::OsStrExt;
        const ONLY_HERE: u32 = 0x10;
        static KNOWN: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());
        let mut known = KNOWN.lock().ok()?;
        if !known.iter().any(|f| f == file) {
            let path: Vec<u16> = file.as_os_str().encode_wide().chain([0]).collect();
            // SAFETY: the path ends in a zero. The font is for this process, and goes with it.
            unsafe { AddFontResourceExW(path.as_ptr(), ONLY_HERE, std::ptr::null_mut()) };
            known.push(file.to_path_buf());
        }
        Some(())
    }

    fn sized(name: &str, em: i32, bold: bool, italic: bool) -> LogFont {
        let mut font = named(name);
        font.numbers[0] = -em;
        font.numbers[4] = if bold { 700 } else { 400 };
        font.italic = u8::from(italic);
        font
    }

    pub fn letter(c: char, name: &str, bold: bool, italic: bool, file: Option<&std::path::Path>) -> Option<Vec<Step>> {
        const EM: i32 = 4096;
        const TRANSPARENT: i32 = 1;
        const AT_BASE: u32 = 24;
        if let Some(file) = file {
            bring(file)?;
        }
        let font = sized(name, EM, bold, italic);
        let mut room = [0u16; 2];
        let text = c.encode_utf16(&mut room);
        let (mut points, mut kinds) = (Vec::new(), Vec::new());
        // SAFETY: what is made here is given back here, and the lists have the room that Windows is told.
        unsafe {
            let dc = CreateCompatibleDC(std::ptr::null_mut());
            let made = CreateFontIndirectW(&font);
            let before = SelectObject(dc, made);
            SetBkMode(dc, TRANSPARENT);
            SetTextAlign(dc, AT_BASE);
            BeginPath(dc);
            TextOutW(dc, 0, 0, text.as_ptr(), text.len() as i32);
            EndPath(dc);
            let many = GetPath(dc, std::ptr::null_mut(), std::ptr::null_mut(), 0).max(0);
            if many > 0 {
                points.resize(many as usize, [0; 2]);
                kinds.resize(many as usize, 0u8);
                GetPath(dc, points.as_mut_ptr(), kinds.as_mut_ptr(), many);
            }
            SelectObject(dc, before);
            DeleteObject(made);
            DeleteDC(dc);
        }
        const CLOSES: u8 = 1;
        const LINE: u8 = 2;
        const CURVE: u8 = 4;
        const MOVE: u8 = 6;
        let at = |i: usize| points.get(i).map_or((0.0, 0.0), |p| (f64::from(p[0]) / f64::from(EM), f64::from(p[1]) / f64::from(EM)));
        let mut out = Vec::new();
        let mut i = 0;
        while let Some(&kind) = kinds.get(i) {
            let mut last = kind;
            match kind & !CLOSES {
                MOVE => out.push(Step::Move(at(i))),
                LINE => out.push(Step::Line(at(i))),
                CURVE => {
                    out.push(Step::Curve(at(i), at(i + 1), at(i + 2)));
                    i += 2;
                    last = kinds.get(i).copied().unwrap_or(CLOSES);
                }
                _ => {}
            }
            if last & CLOSES != 0 {
                out.push(Step::Close);
            }
            i += 1;
        }
        Some(out)
    }

    /// `file`: where the font is, when Windows does not have it.
    pub fn width(text: &str, name: &str, bold: bool, italic: bool, file: Option<&std::path::Path>) -> Option<f64> {
        const EM: i32 = 1000;
        if let Some(file) = file {
            bring(file)?;
        }
        let font = sized(name, EM, bold, italic);
        let text: Vec<u16> = text.encode_utf16().collect();
        let mut size = [0, 0];
        // SAFETY: what is made here is given back here.
        let done = unsafe {
            let dc = GetDC(std::ptr::null_mut());
            let made = CreateFontIndirectW(&font);
            let before = SelectObject(dc, made);
            let done = GetTextExtentPoint32W(dc, text.as_ptr(), i32::try_from(text.len()).ok()?, &mut size);
            SelectObject(dc, before);
            DeleteObject(made);
            ReleaseDC(std::ptr::null_mut(), dc);
            done
        };
        (done != 0).then(|| f64::from(size[0]) / f64::from(EM))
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
    pub fn families() -> std::collections::HashMap<String, super::Metrics> {
        Default::default()
    }
    pub fn faces(_: &str) -> Vec<(String, i32, bool)> {
        Vec::new()
    }
    pub fn kerning(_: &str, _: bool, _: bool) -> std::collections::HashMap<(char, char), f64> {
        Default::default()
    }
    pub fn letter(_: char, _: &str, _: bool, _: bool, _: Option<&std::path::Path>) -> Option<Vec<crate::warp::Step>> {
        None
    }
    pub fn width(_: &str, _: &str, _: bool, _: bool, _: Option<&std::path::Path>) -> Option<f64> {
        None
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
        head[18..20].copy_from_slice(&1000u16.to_be_bytes());
        head[4..8].copy_from_slice(&revision.to_be_bytes());
        let mut os2 = vec![1; 78];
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
    fn knows_the_fonts_of_every_weight() {
        assert_eq!(instance("Bahnschrift SemiLight SemiCondensed"), Some(("Bahnschrift".into(), 87.5)));
        assert_eq!(instance("Bahnschrift Light Condensed"), Some(("Bahnschrift".into(), 75.0)));
        assert_eq!(instance("Segoe UI Variable Display Semibold"), Some(("Segoe UI Variable Display".into(), 100.0)));
        assert_eq!(instance("Segoe UI Variable Text"), None);
        assert_eq!(instance("Segoe UI Semibold"), None);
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
        let fonts = Fonts::new(HashMap::from([("arial".to_string(), USUAL)]), std::slice::from_ref(&dir));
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
        let arial = metrics("Arial");
        assert!((arial.ascent - USUAL.ascent).abs() < 0.01 && (arial.descent - USUAL.descent).abs() < 0.01 && (arial.average - USUAL.average).abs() < 0.01, "{arial:?}");
        let text = "Ten letters";
        assert!((width(text, "Arial", false, false) - about(text, USUAL)).abs() < 0.02);
        assert!(local_faces().contains("font-family:'segoe ui semibold';src:local('Segoe UI Semibold')"));
    }
}
