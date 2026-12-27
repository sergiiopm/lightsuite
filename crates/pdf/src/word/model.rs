//! What is understood of a PDF, before it is written as a Word document. Lengths are in points.

use super::read::Area;
use std::collections::HashMap;

pub type Color = [u8; 3];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Raised {
    #[default]
    No,
    Up,
    Down,
}

/// How a letter looks.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct Format {
    pub font: String,
    /// In halves of a point.
    pub size: i64,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub color: Color,
    pub behind: Option<Color>,
    pub raised: Raised,
    /// An address, or `#` and the name of a place in the document.
    pub link: Option<String>,
}

/// Every format of the document, once.
#[derive(Default)]
pub struct Formats {
    all: Vec<Format>,
    known: HashMap<Format, u32>,
}

impl Formats {
    pub fn put(&mut self, format: Format) -> u32 {
        if let Some(n) = self.known.get(&format) {
            return *n;
        }
        let n = self.all.len() as u32;
        self.known.insert(format.clone(), n);
        self.all.push(format);
        n
    }

    pub fn get(&self, n: u32) -> &Format {
        &self.all[n as usize]
    }

    /// The same one with a change.
    pub fn with(&mut self, n: u32, change: impl FnOnce(&mut Format)) -> u32 {
        let mut format = self.get(n).clone();
        change(&mut format);
        self.put(format)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Counter {
    Page,
    Pages,
}

/// Part of a page that goes as a picture.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Image {
    pub page: usize,
    pub area: Area,
    /// None: the whole page.
    pub objects: Option<Vec<u32>>,
    /// Pixels for each point.
    pub scale: f32,
    pub original: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Inline {
    Text(String, u32),
    Tab(u32),
    Break,
    Count(Counter, String, u32),
    Image(Image),
    /// A note at the foot of the page, by its place in [`Written::notes`].
    Note(usize, u32),
    /// A place where links of the document lead.
    Place(String),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
    Justify,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tab {
    pub at: f32,
    pub align: Align,
    /// What fills it: points or hyphens.
    pub dots: Option<char>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Edge {
    pub thick: f32,
    pub color: Color,
}

/// Top, right, bottom, left.
pub type Edges = [Option<Edge>; 4];

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Label {
    /// OOXML name of the kind of number, or `bullet`.
    pub kind: &'static str,
    /// What goes around the number, or the bullet itself.
    pub before: String,
    pub after: String,
    /// The numbers of the upper levels and its own, as in 1.2.
    pub path: Vec<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Item {
    pub list: usize,
    pub level: usize,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Paragraph {
    pub inlines: Vec<Inline>,
    pub align: Align,
    pub left: f32,
    pub right: f32,
    pub first: f32,
    pub before: f32,
    pub after: f32,
    /// From one line to the next. 0 when it has only one.
    pub lead: f32,
    pub heading: Option<u8>,
    pub item: Option<Item>,
    /// What it had at the start, if it looks like a list. Its text is not in `inlines`.
    pub label: Option<(Label, u32)>,
    /// The label of an item as the PDF shows it.
    pub number: Option<Label>,
    pub tabs: Vec<Tab>,
    pub edges: Edges,
    pub behind: Option<Color>,
    pub new_page: bool,
    pub place: Place,
}

/// Where it was, to join what a page cut and to measure the gaps.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Place {
    pub page: usize,
    pub area: Area,
    /// Lines it takes on the page.
    pub lines: usize,
    /// The size of its letters.
    pub size: f32,
    /// The first and the last line, where they stand.
    pub bases: [f32; 2],
    /// Its last line has no room for one more word.
    pub full: bool,
    /// The width of its first word, and what was left at the end of its last line.
    pub word: f32,
    pub room: f32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cell {
    pub blocks: Vec<Block>,
    pub span: usize,
    pub down: usize,
    pub edges: Edges,
    pub behind: Option<Color>,
    /// 0 at the top, 1 in the middle, 2 at the bottom.
    pub low: u8,
    /// Where its column starts.
    pub column: usize,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Row {
    pub cells: Vec<Cell>,
    pub height: f32,
    pub header: bool,
    /// Times that the PDF has it again, at the top of the next pages.
    pub again: usize,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Table {
    pub widths: Vec<f32>,
    pub rows: Vec<Row>,
    /// From the left margin.
    pub left: f32,
    /// Between the sides of a cell and its text, at the left and at the right.
    pub pads: [f32; 2],
    pub place: Place,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Block {
    Paragraph(Paragraph),
    Table(Table),
    /// Text in columns, each with its width and the gap after it.
    Columns(Vec<(f32, f32)>, Vec<Vec<Block>>),
}

impl Block {
    pub fn place(&self) -> Option<&Place> {
        match self {
            Block::Paragraph(p) => Some(&p.place),
            Block::Table(t) => Some(&t.place),
            Block::Columns(..) => None,
        }
    }
}

/// Headers or footers: the common one, that of the first page and that of even pages.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Edging {
    pub common: Vec<Block>,
    pub first: Option<Vec<Block>>,
    pub even: Option<Vec<Block>>,
    /// From the edge of the paper.
    pub gap: f32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Section {
    pub width: f32,
    pub height: f32,
    /// Top, right, bottom, left.
    pub margins: [f32; 4],
    pub blocks: Vec<Block>,
    pub header: Edging,
    pub footer: Edging,
    /// The number its first page shows, when it is not the one that follows.
    pub number: Option<i64>,
}

#[derive(Default)]
pub struct Written {
    pub formats: Formats,
    pub sections: Vec<Section>,
    /// The notes at the foot of the pages.
    pub notes: Vec<Vec<Block>>,
    /// The kind of each level of each list, as they were seen: its left and its first line.
    pub lists: Vec<Vec<Level>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Level {
    pub label: Label,
    pub left: f32,
    pub hanging: f32,
    pub look: u32,
}

pub struct Family {
    pub name: String,
    pub bold: bool,
    pub italic: bool,
}

/// The name that Word knows a font by, from the one in the PDF: `ABCDEF+TimesNewRomanPS-BoldMT` is Times New Roman, bold.
pub fn family(raw: &str) -> Family {
    let raw = match raw.split_once('+') {
        Some((mark, rest)) if mark.len() == 6 && mark.bytes().all(|b| b.is_ascii_uppercase()) => rest,
        _ => raw,
    };
    let (mut stem, mut style) = match raw.split_once([',', '-']) {
        Some((stem, style)) => (stem.to_owned(), style.to_lowercase()),
        None => (raw.to_owned(), String::new()),
    };
    let low = raw.to_lowercase();
    // Names that carry the style without a sign before it.
    if style.is_empty() {
        for word in [" Bold Italic", " Bold", " Italic", "BoldItalic", "BoldMT", "Bold", "ItalicMT"] {
            if stem.len() > word.len() + 2 && stem.ends_with(word) {
                stem.truncate(stem.len() - word.len());
                style = word.to_lowercase();
                break;
            }
        }
    }
    let bold = ["bold", "black", "heavy", "demi"].iter().any(|w| style.contains(w));
    let italic = ["italic", "oblique"].iter().any(|w| style.contains(w));
    let bare: String = stem.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let bare = bare.strip_suffix("psmt").or(bare.strip_suffix("mt")).or(bare.strip_suffix("ps")).unwrap_or(&bare).to_owned();
    let known = match bare.as_str() {
        "timesnewroman" | "times" | "timesroman" | "nimbusromno9l" | "nimbusroman" | "tinos" => "Times New Roman",
        "arial" | "helvetica" | "helveticaneue" | "nimbussanl" | "nimbussans" | "arimo" => "Arial",
        "arialnarrow" | "helveticanarrow" | "nimbussansnarrow" => "Arial Narrow",
        "arialblack" => "Arial Black",
        "couriernew" | "courier" | "nimbusmonl" | "nimbusmono" | "cousine" => "Courier New",
        "calibri" => "Calibri",
        "calibrilight" => "Calibri Light",
        "cambria" => "Cambria",
        "cambriamath" => "Cambria Math",
        "georgia" => "Georgia",
        "verdana" => "Verdana",
        "tahoma" => "Tahoma",
        "trebuchet" => "Trebuchet MS",
        "segoeui" if style.contains("semibold") => "Segoe UI Semibold",
        "segoeui" if style.contains("light") => "Segoe UI Light",
        "segoeui" => "Segoe UI",
        "segoeuisymbol" => "Segoe UI Symbol",
        "segoeuiemoji" => "Segoe UI Emoji",
        "comicsans" => "Comic Sans MS",
        "bookantiqua" => "Book Antiqua",
        "bookmanoldstyle" => "Bookman Old Style",
        "centurygothic" => "Century Gothic",
        "franklingothicbook" => "Franklin Gothic Book",
        "palatinolinotype" | "palatino" => "Palatino Linotype",
        "garamond" => "Garamond",
        "aptos" => "Aptos",
        "aptosdisplay" => "Aptos Display",
        "aptosnarrow" => "Aptos Narrow",
        "msgothic" => "MS Gothic",
        "symbol" => "Symbol",
        "wingdings" | "wingdingsregular" => "Wingdings",
        "liberationsans" => "Liberation Sans",
        "liberationserif" => "Liberation Serif",
        "liberationmono" => "Liberation Mono",
        _ => "",
    };
    let name = if !known.is_empty() {
        known.to_owned()
    } else if stem.contains(' ') || stem.len() < 3 {
        stem.trim().to_owned()
    } else {
        spaced(stem.strip_suffix("PSMT").or(stem.strip_suffix("MT")).unwrap_or(&stem))
    };
    let own = known == "Arial Black" || known == "Segoe UI Semibold";
    Family { name, bold: bold && !own || low.contains("-bold"), italic }
}

/// `OpenSans` is Open Sans.
fn spaced(name: &str) -> String {
    let mut out = String::new();
    let mut last = ' ';
    for c in name.chars() {
        if c.is_uppercase() && last.is_lowercase() {
            out.push(' ');
        }
        out.push(c);
        last = c;
    }
    out
}

/// How tall a line of a font is, for each point of its size, when Word sets it with one line of space.
pub fn natural(font: &str) -> f32 {
    match font {
        "Calibri" | "Calibri Light" => 1.2207,
        "Cambria" => 1.1724,
        "Arial" | "Times New Roman" | "Liberation Sans" | "Liberation Serif" | "Arial Narrow" => 1.1499,
        "Courier New" => 1.1328,
        "Verdana" => 1.2153,
        "Georgia" => 1.1362,
        "Segoe UI" | "Segoe UI Semibold" | "Segoe UI Light" => 1.3301,
        "Tahoma" => 1.2070,
        "Trebuchet MS" => 1.1611,
        "Garamond" => 1.1245,
        "Aptos" | "Aptos Display" | "Aptos Narrow" => 1.2822,
        "Consolas" => 1.1709,
        "Century Gothic" => 1.2256,
        "Palatino Linotype" => 1.3491,
        "Book Antiqua" => 1.2500,
        _ => 1.18,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fonts_have_the_name_that_word_knows() {
        let of = |raw: &str| {
            let f = family(raw);
            (f.name, f.bold, f.italic)
        };
        assert_eq!(of("ABCDEF+TimesNewRomanPSMT"), ("Times New Roman".into(), false, false));
        assert_eq!(of("BCDEEE+TimesNewRomanPS-BoldItalicMT"), ("Times New Roman".into(), true, true));
        assert_eq!(of("Helvetica"), ("Arial".into(), false, false));
        assert_eq!(of("BCDFEE+Calibri-Bold"), ("Calibri".into(), true, false));
        assert_eq!(of("Calibri,BoldItalic"), ("Calibri".into(), true, true));
        assert_eq!(of("AAAAAA+OpenSans-Regular"), ("Open Sans".into(), false, false));
        assert_eq!(of("Arial-BoldMT"), ("Arial".into(), true, false));
    }
}
