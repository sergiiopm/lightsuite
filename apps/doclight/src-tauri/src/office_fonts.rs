//! Fonts that Office keeps for itself. Windows does not know them, Aptos among them, so Doclight
//! reads them where Office keeps them. Their license allows no copy: they are never written anywhere,
//! and the page gets the bytes of one only through `media.rs`.

use std::collections::HashMap;
use std::fs::File;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use crate::error::{Code, Error, Result};
use crate::system::{Known, Named};

const TRUETYPE: [&[u8]; 3] = [&[0, 1, 0, 0], b"OTTO", b"true"];
/// Of the tables read here. Real ones are far smaller.
const LONGEST_TABLE: u32 = 1 << 20;
/// The largest ones, of Chinese or Japanese, take about 20 MB.
const LARGEST_FONT: u64 = 64 << 20;
/// Bytes of a family name. Many records can share the same text, so a damaged font could ask for gigabytes.
const LONGEST_NAME: u16 = 256;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Face {
    /// For the address of the font. It says nothing about the disk.
    id: String,
    bold: bool,
    italic: bool,
    /// Height of a line as a multiple of the size of the font.
    line: f64,
}

#[derive(Debug, serde::Serialize)]
pub struct Found {
    name: String,
    installed: bool,
    /// Those of Office when Windows does not have the font.
    faces: Vec<Face>,
    /// Those of Windows that the page has to be told, because the document says more than the family. Neither these nor
    /// the ones of Office: it is not on this PC.
    local: Vec<Local>,
}

/// One font of Windows, by its whole name.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Local {
    name: String,
    family: String,
    bold: bool,
    italic: bool,
    /// It is drawn as it is, also for bold and italic text.
    alone: bool,
}

impl Local {
    fn new(font: Named, alone: bool) -> Local {
        Local { name: font.name, family: font.family, bold: font.bold, italic: font.italic, alone }
    }
}

struct Font {
    families: Vec<String>,
    revision: u32,
    face: Face,
}

pub struct OfficeFonts {
    folders: Vec<PathBuf>,
    files: Mutex<HashMap<String, PathBuf>>,
}

impl OfficeFonts {
    pub fn new(folders: Vec<PathBuf>) -> Self {
        OfficeFonts { folders, files: Mutex::default() }
    }

    /// Those it downloads, and those it brings without giving them to Windows.
    pub fn default_folders() -> Vec<PathBuf> {
        let from = |name: &str, rest: &str| Some(PathBuf::from(std::env::var_os(name)?).join(rest));
        const OWN: &str = r"Microsoft Office\root\VFS\Fonts\private";
        [from("LOCALAPPDATA", r"Microsoft\FontCache\4\CloudFonts"), from("ProgramFiles", OWN), from("ProgramFiles(x86)", OWN)].into_iter().flatten().collect()
    }

    /// Where each font of a document is. The folders are only looked at if Windows lacks one.
    pub fn find(&self, names: Vec<String>, windows: impl Fn(&str) -> Known) -> Vec<Found> {
        let known: Vec<Known> = names.iter().map(|name| windows(name)).collect();
        let fonts = if known.contains(&Known::No) { self.scan() } else { Vec::new() };
        let missing = |name: &str| {
            let own = faces_of(name, &fonts);
            let Some(family) = family_in(name).filter(|_| own.is_empty()) else { return (own, Vec::new()) };
            match windows(family) {
                Known::Family(all) => (Vec::new(), all.into_iter().map(|font| Local::new(font, false)).collect()),
                _ => (faces_of(family, &fonts), Vec::new()),
            }
        };
        let find = |(name, known): (String, Known)| {
            let installed = matches!(known, Known::Family(_));
            let (faces, local) = match known {
                Known::Family(_) => (Vec::new(), Vec::new()),
                Known::One(font) => (Vec::new(), vec![Local::new(font, true)]),
                Known::No => missing(&name),
            };
            Found { name, installed, faces, local }
        };
        names.into_iter().zip(known).map(find).collect()
    }

    /// Only the fonts found in the folder have an address, so no other file can be asked for.
    pub fn read(&self, id: &str) -> Result<(Vec<u8>, String)> {
        let path = self.files.lock().unwrap_or_else(PoisonError::into_inner).get(id).cloned().ok_or(Code::NotFound)?;
        // Something else may be there since the folder was looked at, or a link to another place.
        if path.canonicalize().map_err(|e| Error::new(Code::NotFound, e))? != path {
            return Err(Code::NotFound.into());
        }
        let mut file = File::open(path).map_err(|e| Error::new(Code::NotFound, e))?;
        read_font(&mut file, id).ok_or(Code::NotFound)?;
        let mut bytes = Vec::new();
        file.rewind().and_then(|()| file.take(LARGEST_FONT).read_to_end(&mut bytes)).map_err(|e| Error::new(Code::NotFound, e))?;
        Ok((bytes, "font/ttf".into()))
    }

    fn scan(&self) -> Vec<Font> {
        let inside = |folder: &Path| std::fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path()).collect::<Vec<_>>();
        // Resolved, so that a link inside a folder cannot lead out of it. Each family of the downloaded ones has a folder.
        let paths = self.folders.iter().filter_map(|folder| folder.canonicalize().ok()).flat_map(|root| {
            let all = inside(&root).into_iter().flat_map(|path| if path.is_dir() { inside(&path) } else { vec![path] });
            all.filter_map(|path| path.canonicalize().ok()).filter(|path| path.starts_with(&root) && path.is_file()).collect::<Vec<_>>()
        });
        let mut files = HashMap::new();
        let mut fonts = Vec::new();
        for path in paths {
            // The same every time, for the fonts that a page has not asked for yet.
            let mut hash = DefaultHasher::new();
            path.hash(&mut hash);
            let id = format!("{:x}", hash.finish());
            if let Some(font) = File::open(&path).ok().and_then(|mut file| read_font(&mut file, &id)) {
                files.insert(id, path);
                fonts.push(font);
            }
        }
        *self.files.lock().unwrap_or_else(PoisonError::into_inner) = files;
        fonts
    }
}

/// The family in a name that says more, as "Arial Bold". Where Windows does not know the whole name, because it has it in
/// another language, Word draws the usual font of the family, and not the bold one.
fn family_in(name: &str) -> Option<&str> {
    let without = |end: &str| {
        let at = name.len().checked_sub(end.len())?;
        name.get(at..).is_some_and(|rest| rest.eq_ignore_ascii_case(end)).then(|| &name[..at])
    };
    [" Bold Italic", " Bold", " Italic"].into_iter().find_map(without).or_else(|| name.split_once('-').map(|(family, _)| family)).filter(|family| !family.is_empty())
}

/// Office keeps old versions next to the new ones.
fn faces_of(name: &str, fonts: &[Font]) -> Vec<Face> {
    let mut best: Vec<&Font> = Vec::new();
    for font in fonts.iter().filter(|font| font.families.iter().any(|family| family.to_lowercase() == name.to_lowercase())) {
        match best.iter_mut().find(|other| (other.face.bold, other.face.italic) == (font.face.bold, font.face.italic)) {
            Some(other) if other.revision < font.revision => *other = font,
            Some(_) => {}
            None => best.push(font),
        }
    }
    best.into_iter().map(|font| font.face.clone()).collect()
}

/// None if it is not a font, or if a part is missing, as in a download that was cut.
fn read_font(file: &mut (impl Read + Seek), id: &str) -> Option<Font> {
    let size = file.seek(SeekFrom::End(0)).ok().filter(|size| *size <= LARGEST_FONT)?;
    file.rewind().ok()?;
    let mut start = [0; 12];
    file.read_exact(&mut start).ok()?;
    if !TRUETYPE.contains(&&start[..4]) {
        return None;
    }
    let mut list = vec![0; usize::from(short(&start, 4)?) * 16];
    file.read_exact(&mut list).ok()?;
    if list.chunks(16).any(|entry| long(entry, 8).zip(long(entry, 12)).is_none_or(|(at, length)| u64::from(at) + u64::from(length) > size)) {
        return None;
    }
    let mut table = |name: &[u8]| -> Option<Vec<u8>> {
        let entry = list.chunks(16).find(|entry| &entry[..4] == name)?;
        let (offset, length) = (long(entry, 8)?, long(entry, 12)?);
        let mut bytes = vec![0; (length <= LONGEST_TABLE).then_some(length as usize)?];
        file.seek(SeekFrom::Start(offset.into())).ok()?;
        file.read_exact(&mut bytes).ok()?;
        Some(bytes)
    };
    let (names, head, os2, hhea) = (table(b"name")?, table(b"head")?, table(b"OS/2")?, table(b"hhea")?);
    let style = short(&os2, 62)?;
    // Some fonts ask for the measures of `OS/2` instead of the usual ones.
    let (measures, at) = if style & 0x80 != 0 { (&os2, 68) } else { (&hhea, 4) };
    let signed = |at: usize| Some(f64::from(short(measures, at)? as i16));
    let line = (signed(at)? - signed(at + 2)? + signed(at + 4)?) / f64::from(short(&head, 18)?);
    let face = Face { id: id.into(), italic: style & 1 != 0, bold: style & 0x20 != 0, line };
    Some(Font { families: families(&names), revision: long(&head, 4)?, face }).filter(|font| !font.families.is_empty() && line > 0.0 && line.is_finite())
}

/// Family names as Word lists them, in every language.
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
    (0..usize::from(count)).filter_map(|i| read(6 + 12 * i)).collect()
}

fn short(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(bytes.get(at..at + 2)?.try_into().ok()?))
}
fn long(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    /// The tables that are read, and nothing to draw.
    pub fn font(family: &str, revision: u32, style: u16) -> Vec<u8> {
        let text: Vec<u8> = family.encode_utf16().flat_map(u16::to_be_bytes).collect();
        let mut name = [0u16, 1, 18, 3, 1, 0x409, 1, text.len() as u16, 0].map(u16::to_be_bytes).concat();
        name.extend(text);
        let mut head = vec![0; 54];
        head[4..8].copy_from_slice(&revision.to_be_bytes());
        head[18..20].copy_from_slice(&1000u16.to_be_bytes());
        let mut os2 = vec![0; 78];
        os2[62..64].copy_from_slice(&style.to_be_bytes());
        os2[68..74].copy_from_slice(&[900i16, -300, 80].map(i16::to_be_bytes).concat());
        let mut hhea = vec![0; 36];
        hhea[4..10].copy_from_slice(&[800i16, -200, 0].map(i16::to_be_bytes).concat());
        let tables = [(b"name", name), (b"head", head), (b"OS/2", os2), (b"hhea", hhea)];
        let mut bytes = vec![0, 1, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0];
        let mut at = 12 + 16 * tables.len();
        for (tag, table) in &tables {
            bytes.extend([tag.as_slice(), &[0; 4], &(at as u32).to_be_bytes(), &(table.len() as u32).to_be_bytes()].concat());
            at += table.len();
        }
        tables.into_iter().for_each(|(_, table)| bytes.extend(table));
        bytes
    }

    fn cache() -> Folder {
        let dir = Folder::new();
        for family in ["Aptos", "Catalog"] {
            std::fs::create_dir(dir.0.join(family)).unwrap();
        }
        dir.file(r"Aptos\1.ttf", &font("Aptos", 2 << 16, 0xc0));
        dir.file(r"Aptos\2.ttf", &font("Aptos", (2 << 16) + 9, 0xc0));
        dir.file(r"Aptos\3.ttf", &font("Aptos", 2 << 16, 0x21));
        dir.file(r"Aptos\4.ttf", &font("Aptos", 2 << 16, 0x21)[..100]);
        dir.file(r"Catalog\notes.txt", b"not a font at all");
        dir
    }

    #[test]
    fn finds_the_newest_file_of_each_face() {
        let dir = cache();
        let fonts = OfficeFonts::new(vec![dir.0.clone()]);
        let mut found = fonts.find(vec!["aptos".into(), "Arial".into(), "Nowhere".into()], |name| if name == "Arial" { Known::Family(Vec::new()) } else { Known::No });
        let faces = std::mem::take(&mut found[0].faces);
        assert_eq!(faces.iter().map(|f| (f.bold, f.italic, f.line)).collect::<Vec<_>>(), [(false, false, 1.28), (true, true, 1.0)]);
        assert_eq!(fonts.read(&faces[0].id).unwrap().0, std::fs::read(dir.0.join(r"Aptos\2.ttf")).unwrap());
        assert_eq!(found.iter().map(|f| (f.installed, f.faces.len())).collect::<Vec<_>>(), [(false, 0), (true, 0), (false, 0)]);
    }

    /// What Word 365 does on a Windows in Spanish, seen in its PDF.
    #[test]
    fn a_whole_name_is_found_as_word_does() {
        let named = |family: &str, name: &str, bold| Named { family: family.into(), name: name.into(), bold, italic: false };
        let windows = |name: &str| match name {
            "Arial" => Known::Family(vec![named("Arial", "Arial", false), named("Arial", "Arial Negrita", true)]),
            "Cambria Bold" => Known::One(named("Cambria", "Cambria Bold", true)),
            _ => Known::No,
        };
        let dir = cache();
        let names = ["Cambria Bold", "Arial Bold", "Arial bold ITALIC", "Arial-BoldMT", "Aptos Bold", "Nowhere Bold", " Bold", "-"];
        let found = OfficeFonts::new(vec![dir.0.clone()]).find(names.map(String::from).to_vec(), windows);
        assert_eq!(found[0].local, [Local::new(named("Cambria", "Cambria Bold", true), true)]);
        for usual in &found[1..4] {
            assert_eq!(usual.local.iter().map(|f| (f.name.as_str(), f.bold, f.alone)).collect::<Vec<_>>(), [("Arial", false, false), ("Arial Negrita", true, false)]);
        }
        assert_eq!((found[4].faces.len(), found[4].local.len()), (2, 0));
        assert!(found[5..].iter().all(|f| f.faces.is_empty() && f.local.is_empty()));
        assert!(found.iter().all(|f| !f.installed));
    }

    /// Those of the installation are together in one folder.
    #[test]
    fn looks_in_every_folder() {
        let (dir, own) = (cache(), Folder::new());
        own.file("GARA.TTF", &font("Garamond", 1, 0x40));
        let fonts = OfficeFonts::new(vec![dir.0.clone(), PathBuf::from(r"C:\nowhere"), own.0.clone()]);
        let found = fonts.find(vec!["Aptos".into(), "Garamond".into()], |_| Known::No);
        assert_eq!(found.iter().map(|f| f.faces.len()).collect::<Vec<_>>(), [2, 1]);
        assert!(fonts.read(&found[1].faces[0].id).is_ok());
    }

    /// Every byte with other values, and every length. Nothing panics, asks for too much memory or invents a height.
    #[test]
    fn a_damaged_font_is_left_out() {
        let good = font("Aptos", 1, 0xc0);
        let read = |bytes: &[u8]| read_font(&mut std::io::Cursor::new(bytes), "0");
        assert!(read(&good).is_some());
        assert!((0..good.len()).all(|length| read(&good[..length]).is_none()), "a cut font was taken for a whole one");
        // The end of a download, with a table that is not read here: the outlines, which are the last in real fonts.
        let mut glyphs = good.clone();
        glyphs[5] += 1;
        for entry in glyphs[12..76].chunks_mut(16) {
            let at = long(entry, 8).unwrap() + 16;
            entry[8..12].copy_from_slice(&at.to_be_bytes());
        }
        let end = good.len() as u32 + 16;
        glyphs.splice(76..76, [b"glyf".as_slice(), &[0; 4], &end.to_be_bytes(), &40u32.to_be_bytes()].concat());
        glyphs.extend([0; 40]);
        assert!(read(&glyphs).is_some());
        assert!((end as usize..glyphs.len()).all(|length| read(&glyphs[..length]).is_none()), "a font without all of its outlines");
        for at in 0..good.len() {
            for value in [0, 1, 0x7f, 0x80, 0xff] {
                for length in 1..=4 {
                    let mut bytes = good.clone();
                    bytes[at..(at + length).min(good.len())].fill(value);
                    assert!(read(&bytes).is_none_or(|font| font.face.line.is_finite() && font.face.line > 0.0));
                }
            }
        }
        // As many names as fit, all of them with the same long text.
        let mut names = [0u16, u16::MAX, 0].map(u16::to_be_bytes).concat();
        (0..u16::MAX).for_each(|_| names.extend([3u16, 1, 0x409, 1, u16::MAX, 0].map(u16::to_be_bytes).concat()));
        assert!(families(&names).is_empty());
    }

    #[test]
    fn what_takes_the_place_of_a_font_is_not_given() {
        let dir = cache();
        let fonts = OfficeFonts::new(vec![dir.0.clone()]);
        let id = fonts.find(vec!["Aptos".into()], |_| Known::No)[0].faces[0].id.clone();
        assert!(fonts.read(&id).is_ok());
        dir.file(r"Aptos\2.ttf", b"private notes");
        assert_eq!(fonts.read(&id).unwrap_err().code, Code::NotFound);
        // The folder becomes a link to another place, with a real font.
        let outside = Folder::new();
        outside.file("2.ttf", &font("Aptos", 1, 0xc0));
        std::fs::remove_dir_all(dir.0.join("Aptos")).unwrap();
        junction(&dir.0.join("Aptos"), &outside.0);
        assert_eq!(fonts.read(&id).unwrap_err().code, Code::NotFound);
        std::fs::remove_dir(dir.0.join("Aptos")).unwrap();
    }

    /// A link that needs no permission.
    fn junction(link: &Path, to: &Path) {
        let made = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).args([link, to]).output().unwrap();
        assert!(made.status.success());
    }

    #[test]
    fn a_pc_without_office_has_none() {
        for folders in [Vec::new(), vec![PathBuf::from(r"C:\nowhere\fonts")]] {
            let found = OfficeFonts::new(folders).find(vec!["Aptos".into()], |_| Known::No);
            assert!(!found[0].installed && found[0].faces.is_empty());
        }
    }

    #[test]
    fn nothing_outside_the_folder_has_an_address() {
        let dir = cache();
        let outside = Folder::new();
        std::fs::create_dir(outside.0.join("Aptos")).unwrap();
        outside.file(r"Aptos\9.ttf", &font("Outside", 1, 0x40));
        let link = dir.0.join("Linked");
        junction(&link, &outside.0.join("Aptos"));
        let fonts = OfficeFonts::new(vec![dir.0.clone()]);
        assert!(fonts.read("0").is_err(), "nothing was looked for yet");
        assert!(fonts.find(vec!["Outside".into()], |_| Known::No)[0].faces.is_empty());
        for id in ["9.ttf", "..", "1.ttf", r"..\..\a.ttf", r"C:\Windows\Fonts\arial.ttf", r"Catalog\notes.txt", "-1", "99", ""] {
            assert_eq!(fonts.read(id).unwrap_err().code, Code::NotFound, "{id}");
        }
        std::fs::remove_dir(link).unwrap();
    }
}
