//! Text that is not seen, over the picture of a scanned page, so that it can be searched, selected and copied. It is appended,
//! and the page is drawn as before.
//!
//! It goes before what the page already draws, where the state of the page is still the first one. What the page leaves open at
//! its end, such as a `q` without its `Q`, cannot move it.

use crate::edit::Editing;
use crate::object::{dict, get, inherited, sub, Right};
use crate::{Outcome, Result};
use lopdf::{dictionary, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One word at its place, in points of the page before any turn.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Word {
    pub text: String,
    /// Where it starts and ends, on the line it is written on.
    pub from: [f64; 2],
    pub to: [f64; 2],
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Line {
    /// From the lowest of its letters to the highest.
    pub tall: f64,
    pub words: Vec<Word>,
}

/// The lines of a page, in the order in which they are read.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub page: usize,
    pub lines: Vec<Line>,
}

impl Layer {
    pub fn letters(&self) -> impl Iterator<Item = char> + '_ {
        self.lines.iter().flat_map(|l| &l.words).flat_map(|w| w.text.chars())
    }
}

/// The name of its font, by which it is known (see `word::scanned`).
pub(crate) const FONT: &str = "LightsuiteUnseen";
/// Parts of the height of a line that are over and under where it is written.
const OVER: i64 = 800;
const UNDER: i64 = 200;

/// Thousandths of the height that a letter usually takes. With them each letter of a word falls near its own picture.
fn wide(c: char) -> i64 {
    match c {
        'i' | 'l' | 'j' | '.' | ',' | ':' | ';' | '\'' | '|' | '!' | 'í' | 'ì' | 'I' | '·' => 250,
        'f' | 't' | 'r' | '(' | ')' | '[' | ']' | '-' | '/' | ' ' | '"' => 320,
        'm' | 'w' | 'M' | 'W' | '%' | '@' | '—' | '…' => 800,
        c if c.is_uppercase() => 660,
        c if (c as u32) >= 0x2E80 => 1000,
        _ => 500,
    }
}

/// A font with the widths of its letters and nothing to draw. The shape of each one is a line without thickness from a corner of
/// its box to the other, which has a size and no ink. PDFium leaves out letters without a size when they go up or down the page.
fn font(widths: &[i64]) -> Vec<u8> {
    fn words(out: &mut Vec<u8>, values: &[i64]) {
        values.iter().for_each(|v| out.extend((*v as u16).to_be_bytes()));
    }
    let count = widths.len() as i64;
    let widest = widths.iter().copied().max().unwrap_or(0);
    let mut head = vec![0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0x5F, 0x0F, 0x3C, 0xF5];
    // Flags, units, two dates, the box of all, style, least size, direction, short places, format.
    words(&mut head, &[0, 1000, 0, 0, 0, 0, 0, 0, 0, 0, 0, -UNDER, widest, OVER, 0, 8, 2, 1, 0]);
    let mut hhea = vec![0, 1, 0, 0];
    words(&mut hhea, &[OVER, -UNDER, 0, widest, 0, 0, widest, 1, 0, 0, 0, 0, 0, 0, 0, count]);
    let mut maxp = vec![0, 1, 0, 0];
    words(&mut maxp, &[count, 3, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    let mut hmtx = Vec::new();
    widths.iter().for_each(|w| words(&mut hmtx, &[*w, 0]));
    let (mut glyf, mut loca) = (Vec::new(), vec![0; 4]);
    for w in widths {
        // One outline: box, its last point, no program, and three points on the line, each from the one before.
        words(&mut glyf, &[1, 0, -UNDER, *w, OVER, 2, 0]);
        glyf.extend([1, 1, 1]);
        let (x, y) = (w / 2, (OVER + UNDER) / 2);
        words(&mut glyf, &[0, x, x, -UNDER, y, y]);
        glyf.push(0);
        loca.extend((glyf.len() as u32).to_be_bytes());
    }
    let tables: [(&[u8; 4], Vec<u8>); 7] =
        [(b"glyf", glyf), (b"head", head), (b"hhea", hhea), (b"hmtx", hmtx), (b"loca", loca), (b"maxp", maxp), (b"prep", vec![0xB0, 0])];

    let sum = |bytes: &[u8]| bytes.chunks(4).fold(0u32, |all, c| all.wrapping_add(u32::from_be_bytes([c[0], *c.get(1).unwrap_or(&0), *c.get(2).unwrap_or(&0), *c.get(3).unwrap_or(&0)])));
    let mut out = vec![0, 1, 0, 0];
    words(&mut out, &[7, 64, 2, 48]);
    let mut at = 12 + 16 * tables.len();
    let mut place = 0;
    for (name, table) in &tables {
        out.extend(*name);
        [sum(table), at as u32, table.len() as u32].iter().for_each(|n| out.extend(n.to_be_bytes()));
        if *name == b"head" {
            place = at + 8;
        }
        at += table.len().next_multiple_of(4);
    }
    for (_, table) in &tables {
        out.extend(table);
        out.resize(out.len().next_multiple_of(4), 0);
    }
    let whole = 0xB1B0_AFBAu32.wrapping_sub(sum(&out));
    out[place..place + 4].copy_from_slice(&whole.to_be_bytes());
    out
}

/// What each code of the font is, for whoever copies or searches.
fn meanings(letters: &[char]) -> String {
    let mut out = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo <</Registry (Adobe) /Ordering (UCS) /Supplement 0>> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    for (n, part) in letters.chunks(100).enumerate() {
        out += &format!("{} beginbfchar\n", part.len());
        for (at, c) in part.iter().enumerate() {
            let units: String = c.encode_utf16(&mut [0; 2]).iter().map(|u| format!("{u:04X}")).collect();
            out += &format!("<{:04X}> <{units}>\n", n * 100 + at + 1);
        }
        out += "endbfchar\n";
    }
    out + "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n"
}

fn packed(dict: lopdf::Dictionary, bytes: Vec<u8>) -> Result<Stream> {
    let mut stream = Stream::new(dict, bytes);
    stream.compress()?;
    Ok(stream)
}

fn add_font(edit: &mut Editing, letters: &[char]) -> Result<ObjectId> {
    let widths: Vec<i64> = std::iter::once(500).chain(letters.iter().map(|c| wide(*c))).collect();
    let file = font(&widths);
    let long = file.len() as i64;
    let file = edit.file.add(packed(dictionary! { "Length1" => long }, file)?);
    let name = FONT;
    let about = edit.file.add(dictionary! {
        "Type" => "FontDescriptor", "FontName" => name, "Flags" => 4, "FontBBox" => vec![0.into(), Object::from(-UNDER), 1000.into(), OVER.into()],
        "ItalicAngle" => 0, "Ascent" => OVER, "Descent" => -UNDER, "CapHeight" => 700, "StemV" => 80, "FontFile2" => file,
    });
    let system = dictionary! { "Registry" => Object::string_literal("Adobe"), "Ordering" => Object::string_literal("Identity"), "Supplement" => 0 };
    let below = edit.file.add(dictionary! {
        "Type" => "Font", "Subtype" => "CIDFontType2", "BaseFont" => name, "CIDSystemInfo" => system, "FontDescriptor" => about,
        "CIDToGIDMap" => "Identity", "DW" => 500, "W" => vec![0.into(), Object::Array(widths.into_iter().map(Object::from).collect())],
    });
    let says = edit.file.add(packed(lopdf::Dictionary::new(), meanings(letters).into_bytes())?);
    Ok(edit.file.add(dictionary! {
        "Type" => "Font", "Subtype" => "Type0", "BaseFont" => name, "Encoding" => "Identity-H", "DescendantFonts" => vec![below.into()], "ToUnicode" => says,
    }))
}

/// The letters that a font can say. The rest have no picture either.
fn clean(text: &str) -> impl Iterator<Item = char> + '_ {
    text.chars().filter(|c| !c.is_control() && !c.is_whitespace())
}

/// What draws the lines. Between two words goes a space as wide as the gap, so that a sentence is copied whole.
fn content(layer: &Layer, font: &str, codes: &BTreeMap<char, usize>) -> String {
    let mut out = String::from("/Artifact BMC q BT 3 Tr\n");
    for line in &layer.lines {
        out += &format!("/{font} {:.2} Tf\n", line.tall.max(0.5));
        for (n, word) in line.words.iter().enumerate() {
            let letters: Vec<char> = clean(&word.text).collect();
            let [dx, dy] = [word.to[0] - word.from[0], word.to[1] - word.from[1]];
            let long = dx.hypot(dy);
            if letters.is_empty() || !long.is_finite() || long < 0.01 {
                continue;
            }
            let (cos, sin) = (dx / long, dy / long);
            let usual = |letters: &[char]| letters.iter().map(|c| wide(*c)).sum::<i64>() as f64 / 1000.0 * line.tall.max(0.5);
            let show = |letters: &[char]| letters.iter().map(|c| format!("{:04X}", codes[c])).collect::<String>();
            out += &format!("{:.2} Tz {cos:.5} {sin:.5} {:.5} {cos:.5} {:.2} {:.2} Tm <{}> Tj\n", 100.0 * long / usual(&letters), -sin, word.from[0], word.from[1], show(&letters));
            if let Some(next) = line.words.get(n + 1) {
                let gap = (next.from[0] - word.to[0]) * cos + (next.from[1] - word.to[1]) * sin;
                out += &format!("{:.2} Tz <{}> Tj\n", (100.0 * gap / usual(&[' '])).max(1.0), show(&[' ']));
            }
        }
    }
    out + "ET Q EMC\n"
}

/// Puts the text in its pages. Without any, it only says whether the file lets it be done.
pub fn add(bytes: &[u8], password: Option<&str>, layers: &[Layer]) -> Result<Outcome> {
    put(bytes, Editing::start(bytes, password, Right::Content, 4)?, layers)
}

/// The same in a copy that is only read, to take its words to another document. See [`Editing::aside`].
pub fn aside(bytes: &[u8], password: Option<&str>, layers: &[Layer]) -> Result<Outcome> {
    put(bytes, Editing::aside(bytes, password)?, layers)
}

fn put(bytes: &[u8], mut edit: Editing, layers: &[Layer]) -> Result<Outcome> {
    let layers: Vec<&Layer> = layers.iter().filter(|l| l.letters().any(|c| clean(&c.to_string()).next().is_some())).collect();
    if layers.is_empty() {
        return Ok(Outcome { bytes: bytes.to_vec(), lost: edit.finish()?.lost });
    }
    let mut codes: BTreeMap<char, usize> = layers.iter().flat_map(|l| &l.lines).flat_map(|l| &l.words).flat_map(|w| clean(&w.text)).chain([' ']).map(|c| (c, 0)).collect();
    codes.iter_mut().enumerate().for_each(|(n, (_, code))| *code = n + 1);
    let letters: Vec<char> = codes.keys().copied().collect();
    let font = add_font(&mut edit, &letters)?;
    for layer in layers {
        let page = edit.own_page(layer.page)?;
        let before = edit.file.before();
        let now = edit.file.now(page)?;
        // A list of its own, because the one it has may be of other pages too.
        let own = now.get(b"Resources").ok().cloned().or_else(|| inherited(before, page, b"Resources"));
        let mut resources = own.and_then(|r| dict(before, &r).cloned()).unwrap_or_default();
        let mut fonts = sub(before, &resources, b"Font").cloned().unwrap_or_default();
        let name = (0..).map(|n| format!("Unseen{n}")).find(|n| !fonts.has(n.as_bytes())).expect("there is always one");
        fonts.set(name.as_str(), font);
        resources.set("Font", fonts);
        let old = match now.get(b"Contents") {
            Ok(there) => match get(before, there) {
                Object::Array(parts) => parts.clone(),
                Object::Null => Vec::new(),
                _ => vec![there.clone()],
            },
            Err(_) => Vec::new(),
        };
        let first = edit.file.add(packed(lopdf::Dictionary::new(), content(layer, &name, &codes).into_bytes())?);
        let page = edit.file.edit(page)?;
        page.set("Contents", std::iter::once(first.into()).chain(old).collect::<Vec<Object>>());
        page.set("Resources", resources);
    }
    edit.breaks("pdfuaid", "the recognised text has no tag")?;
    edit.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_font_is_whole() {
        let made = font(&[500, 250, 800]);
        let table = |name: &[u8]| {
            let at = made.windows(4).position(|w| w == name).unwrap();
            let number = |n: usize| u32::from_be_bytes(made[at + n..at + n + 4].try_into().unwrap()) as usize;
            &made[number(8)..number(8) + number(12)]
        };
        assert_eq!((table(b"head").len(), table(b"hhea").len(), table(b"maxp").len()), (54, 36, 32));
        assert_eq!((table(b"hmtx").len(), table(b"loca").len(), table(b"glyf").len()), (12, 16, 90));
        let whole = made.chunks(4).fold(0u32, |all, c| all.wrapping_add(u32::from_be_bytes(c.try_into().unwrap())));
        assert_eq!(whole, 0xB1B0_AFBA);
    }

    #[test]
    fn any_letter_is_told() {
        let told = meanings(&['a', 'ñ', '😀']);
        assert!(told.contains("<0002> <00F1>") && told.contains("<0003> <D83DDE00>"));
    }
}
