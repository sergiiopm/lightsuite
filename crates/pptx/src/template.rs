//! The deck Slidelight starts from, and its compositions: real layouts with real
//! placeholders, so PowerPoint edits them as its own.

use crate::error::Result;
use crate::xml::escape_attr;

/// How a slide arranges its text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Composition {
    Cover,
    Text,
    Columns,
    Figure,
    Quote,
    /// Text on the left and one to four pictures on the right.
    Picture,
    /// One picture, with its title below.
    Photo,
    Table,
}

impl Composition {
    pub const ALL: [Composition; 8] = [
        Composition::Cover,
        Composition::Text,
        Composition::Columns,
        Composition::Figure,
        Composition::Quote,
        Composition::Picture,
        Composition::Photo,
        Composition::Table,
    ];
}

/// A box of a layout. Numbers in pixels of a slide of 1280 × 720.
struct Hole {
    /// `None` is the title.
    idx: Option<u32>,
    kind: &'static str,
    at: [i64; 4],
    /// Points.
    size: u32,
    color: &'static str,
    anchor: &'static str,
    /// Percent.
    spacing: u32,
    /// Points between paragraphs.
    before: u32,
}

/// Placeholder numbers, which PowerPoint keeps: they tell a composition from another.
pub const COLUMN: u32 = 21;
pub const FIGURE: u32 = 31;
pub const REST: u32 = 32;
/// The text next to pictures, and the first of them.
pub const BESIDE: u32 = 40;
pub const PICTURE: u32 = 41;
pub const PHOTO: u32 = 46;
pub const CAPTION: u32 = 47;
pub const AUTHOR: u32 = 51;
pub const LEAD: u32 = 60;
pub const TABLE: u32 = 61;
pub const BELOW: u32 = 62;

pub struct Layout {
    pub composition: Composition,
    /// Boxes for lines, or for pictures in those that have them: it tells layouts of one composition apart.
    pub boxes: usize,
    names: [&'static str; 2],
    background: &'static str,
    holes: Vec<Hole>,
    /// Lines drawn by the layout: place and colour.
    rules: Vec<([i64; 4], &'static str)>,
}

fn title(at: [i64; 4], size: u32, color: &'static str, anchor: &'static str) -> Hole {
    Hole { idx: None, kind: "title", at, size, color, anchor, spacing: 90, before: 0 }
}

fn columns(n: i64, names: [&'static str; 2], size: u32) -> Layout {
    let gap = 32;
    let w = (1152 - gap * (n - 1)) / n;
    let x = |i: i64| 64 + i * (w + gap);
    let hole = |i: i64| Hole {
        idx: Some(COLUMN + i as u32),
        kind: "body",
        at: [x(i), 340, w, 316],
        size,
        color: "tx1",
        anchor: "t",
        spacing: 100,
        before: 6,
    };
    Layout {
        composition: Composition::Columns,
        boxes: n as usize,
        names,
        background: "bg2",
        holes: std::iter::once(title([64, 60, 1152, 200], 54, "tx2", "t")).chain((0..n).map(hole)).collect(),
        rules: (0..n).map(|i| ([x(i), 316, w, 6], "tx2")).collect(),
    }
}

fn picture(idx: u32, at: [i64; 4]) -> Hole {
    Hole { idx: Some(idx), kind: "pic", at, size: 16, color: "accent6", anchor: "t", spacing: 100, before: 0 }
}

/// The right half, whole or shared with a thin gap.
fn pictures(n: usize, names: [&'static str; 2]) -> Layout {
    let at: &[[i64; 4]] = match n {
        1 => &[[640, 0, 640, 720]],
        2 => &[[640, 0, 640, 356], [640, 364, 640, 356]],
        3 => &[[640, 0, 640, 356], [640, 364, 316, 356], [964, 364, 316, 356]],
        _ => &[[640, 0, 316, 356], [964, 0, 316, 356], [640, 364, 316, 356], [964, 364, 316, 356]],
    };
    let text = Hole { idx: Some(BESIDE), kind: "body", at: [64, 430, 512, 226], size: 22, color: "tx1", anchor: "t", spacing: 100, before: 8 };
    Layout {
        composition: Composition::Picture,
        boxes: n,
        names,
        background: "bg1",
        holes: [title([64, 60, 512, 344], 48, "tx2", "t"), text].into_iter().chain((PICTURE..).zip(at).map(|(i, r)| picture(i, *r))).collect(),
        rules: vec![],
    }
}

pub fn layouts() -> Vec<Layout> {
    let body = |idx, kind, at, size, color, before| Hole { idx: Some(idx), kind, at, size, color, anchor: "t", spacing: 100, before };
    vec![
        Layout {
            composition: Composition::Cover,
            boxes: 1,
            names: ["Title", "Título"],
            background: "tx2",
            holes: vec![title([64, 96, 1120, 460], 88, "accent3", "b"), body(1, "subTitle", [64, 580, 1120, 90], 22, "bg1", 4)],
            rules: vec![],
        },
        Layout {
            composition: Composition::Text,
            boxes: 1,
            names: ["Title and text", "Título y texto"],
            background: "bg1",
            holes: vec![title([64, 60, 500, 596], 54, "tx2", "t"), body(1, "body", [628, 84, 588, 572], 24, "tx1", 14)],
            rules: vec![([628, 64, 588, 4], "accent2")],
        },
        columns(2, ["2 columns", "2 columnas"], 30),
        columns(3, ["3 columns", "3 columnas"], 26),
        columns(4, ["4 columns", "4 columnas"], 22),
        Layout {
            composition: Composition::Figure,
            boxes: 2,
            names: ["Figure", "Dato"],
            background: "accent2",
            holes: vec![
                title([64, 56, 1152, 100], 36, "bg1", "t"),
                body(FIGURE, "body", [64, 164, 1152, 380], 32, "accent3", 0),
                body(REST, "body", [64, 564, 1152, 96], 20, "bg1", 4),
            ],
            rules: vec![],
        },
        Layout {
            composition: Composition::Quote,
            boxes: 1,
            names: ["Quote", "Cita"],
            background: "tx2",
            holes: vec![title([64, 72, 1120, 460], 60, "accent3", "b"), body(AUTHOR, "body", [64, 572, 1120, 88], 22, "bg1", 2)],
            rules: vec![],
        },
        pictures(1, ["With picture", "Con imagen"]),
        pictures(2, ["2 pictures", "2 imágenes"]),
        pictures(3, ["3 pictures", "3 imágenes"]),
        pictures(4, ["4 pictures", "4 imágenes"]),
        Layout {
            composition: Composition::Photo,
            boxes: 1,
            names: ["Large picture", "Imagen grande"],
            background: "bg1",
            holes: vec![
                title([64, 588, 740, 92], 32, "tx2", "ctr"),
                Hole { anchor: "ctr", ..body(CAPTION, "body", [836, 588, 380, 92], 16, "tx1", 2) },
                picture(PHOTO, [0, 0, 1280, 556]),
            ],
            rules: vec![],
        },
        Layout {
            composition: Composition::Table,
            boxes: 1,
            names: ["Table", "Tabla"],
            background: "bg2",
            holes: vec![
                title([64, 56, 1152, 104], 40, "tx2", "t"),
                body(LEAD, "body", [64, 168, 1152, 44], 20, "tx1", 0),
                Hole { idx: Some(TABLE), kind: "tbl", at: [64, 226, 1152, 400], size: 24, color: "tx1", anchor: "t", spacing: 100, before: 0 },
                body(BELOW, "body", [64, 642, 1152, 40], 16, "tx1", 2),
            ],
            rules: vec![],
        },
    ]
}

/// Placeholder numbers for the lines of a layout, in reading order.
pub fn numbers(layout: &Layout) -> Vec<(u32, &'static str)> {
    layout.holes.iter().filter(|h| h.kind != "pic").filter_map(|h| Some((h.idx?, h.kind))).collect()
}

/// Number and place, in pixels, of what is not text.
pub fn holes(composition: Composition, boxes: usize, kind: &str) -> Vec<(u32, [i64; 4])> {
    let all = layouts();
    let Some(l) = all.iter().find(|l| l.composition == composition && l.boxes == boxes) else { return Vec::new() };
    l.holes.iter().filter(|h| h.kind == kind).filter_map(|h| Some((h.idx?, h.at))).collect()
}

/// Where a picture goes in a composition without a place for it: on what is left free, `nth` after the ones before.
pub fn spare_place(composition: Option<Composition>, nth: usize) -> [i64; 4] {
    let by = 24 * nth as i64;
    let [x, y, w, h] = match composition {
        Some(Composition::Text) => [64, 330, 500, 326],
        Some(Composition::Cover | Composition::Quote) => [848, 56, 368, 240],
        Some(_) => [896, 40, 320, 180],
        None => [320, 160, 640, 400],
    };
    [x - by, y + by, w, h]
}

/// Which composition the placeholders of a layout make, and how many boxes for lines.
pub fn recognise(numbers: &[u32]) -> Option<(Composition, usize)> {
    layouts()
        .iter()
        .rev()
        .find(|l| {
            let own: Vec<(u32, &str)> = l.holes.iter().filter_map(|h| Some((h.idx?, h.kind))).collect();
            own.len() == numbers.len() && own.iter().all(|(n, _)| numbers.contains(n))
        })
        .map(|l| (l.composition, l.boxes))
}

/// Points of the big number that opens a line, by its box and its length.
pub fn figure_size(composition: Composition, boxes: usize, letters: usize) -> u32 {
    let (max, width) = match (composition, boxes) {
        (Composition::Figure, _) => (166, 1152.0),
        (Composition::Columns, 2) => (120, 545.0),
        (Composition::Columns, 3) => (96, 350.0),
        _ => (72, 250.0),
    };
    // Digits of the widest font of the looks take 0.62 of their size.
    let fits = (width * 0.75 / (0.63 * letters.max(1) as f64)) as u32;
    (fits.min(max) / 4 * 4).max(20)
}

const NS: &str = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"";
const DECL: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PRES: &str = "application/vnd.openxmlformats-officedocument.presentationml";
pub const TREE: &str = "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>";

fn xfrm([x, y, w, h]: [i64; 4]) -> String {
    let e = |v: i64| v * 9525;
    format!("<a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm>", e(x), e(y), e(w), e(h))
}

fn fill(color: &str) -> String {
    format!("<a:solidFill><a:schemeClr val=\"{color}\"/></a:solidFill>")
}

fn background(color: &str) -> String {
    format!("<p:bg><p:bgPr>{}<a:effectLst/></p:bgPr></p:bg>", fill(color))
}

/// Five levels: text without bullets, each level a little further in and smaller.
fn levels(h: &Hole, font: &str) -> String {
    (0..5u32)
        .map(|l| {
            let n = l + 1;
            let size = h.size.saturating_sub(l * 2).max(h.size.min(14)) * 100;
            let before = if l == 0 { h.before } else { h.before / 2 };
            format!(
                "<a:lvl{n}pPr marL=\"{}\" indent=\"0\" algn=\"l\"><a:lnSpc><a:spcPct val=\"{}000\"/></a:lnSpc><a:spcBef><a:spcPts val=\"{before}00\"/></a:spcBef><a:buNone/><a:defRPr sz=\"{size}\" b=\"0\">{}<a:latin typeface=\"{font}\"/></a:defRPr></a:lvl{n}pPr>",
                l * 285_750,
                h.spacing,
                fill(h.color)
            )
        })
        .collect()
}

const PROMPTS: [[&str; 2]; 2] = [["Title", "Text"], ["Título", "Texto"]];

fn layout_xml(l: &Layout, es: usize) -> String {
    let mut shapes = String::new();
    let mut id = 2;
    for (at, color) in &l.rules {
        shapes.push_str(&format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{} {id}\"/><p:cNvSpPr/><p:nvPr userDrawn=\"1\"/></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>{}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr/></a:p></p:txBody></p:sp>",
            ["Rule", "Filete"][es],
            xfrm(*at),
            fill(color)
        ));
        id += 1;
    }
    for h in &l.holes {
        let ph = match h.idx {
            None => "<p:ph type=\"title\"/>".to_string(),
            Some(i) => format!("<p:ph type=\"{}\" idx=\"{i}\"/>", h.kind),
        };
        let word = match h.kind {
            "title" => PROMPTS[es][0],
            "pic" => ["Picture", "Imagen"][es],
            "tbl" => ["Table", "Tabla"][es],
            _ => PROMPTS[es][1],
        };
        // Air around a picture that is shown whole.
        let panel = if h.kind == "pic" { fill("bg2") } else { String::new() };
        let font = if h.idx.is_none() { "+mj-lt" } else { "+mn-lt" };
        shapes.push_str(&format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{word} {id}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr>{}{panel}</p:spPr><p:txBody><a:bodyPr vert=\"horz\" wrap=\"square\" lIns=\"0\" tIns=\"0\" rIns=\"0\" bIns=\"0\" anchor=\"{}\"><a:normAutofit/></a:bodyPr><a:lstStyle>{}</a:lstStyle><a:p><a:pPr lvl=\"0\"/><a:r><a:rPr/><a:t>{word}</a:t></a:r></a:p></p:txBody></p:sp>",
            xfrm(h.at),
            h.anchor,
            levels(h, font)
        ));
        id += 1;
    }
    format!(
        "{DECL}<p:sldLayout {NS} preserve=\"1\" userDrawn=\"1\"><p:cSld name=\"{}\">{}<p:spTree>{TREE}{shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>",
        l.names[es],
        background(l.background)
    )
}

fn master_xml(count: usize) -> String {
    let ids: String = (0..count).map(|i| format!("<p:sldLayoutId id=\"{}\" r:id=\"rId{}\"/>", 2_147_483_649u32 + i as u32, i + 1)).collect();
    let head = title([64, 60, 1152, 200], 54, "tx2", "t");
    let body = Hole { idx: Some(1), kind: "body", at: [64, 300, 1152, 356], size: 24, color: "tx1", anchor: "t", spacing: 100, before: 10 };
    let sp = |id: u32, name: &str, ph: &str, h: &Hole| {
        format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{name}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert=\"horz\" wrap=\"square\" lIns=\"0\" tIns=\"0\" rIns=\"0\" bIns=\"0\" rtlCol=\"0\" anchor=\"t\"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr/><a:t>{name}</a:t></a:r></a:p></p:txBody></p:sp>",
            xfrm(h.at)
        )
    };
    format!(
        "{DECL}<p:sldMaster {NS}><p:cSld>{}<p:spTree>{TREE}{}{}</p:spTree></p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:sldLayoutIdLst>{ids}</p:sldLayoutIdLst><p:txStyles><p:titleStyle>{}</p:titleStyle><p:bodyStyle>{}</p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz=\"1800\">{}<a:latin typeface=\"+mn-lt\"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>",
        background("bg1"),
        sp(2, "Title", "<p:ph type=\"title\"/>", &head),
        sp(3, "Text", "<p:ph type=\"body\" idx=\"1\"/>", &body),
        levels(&head, "+mj-lt"),
        levels(&body, "+mn-lt"),
        fill("tx1")
    )
}

fn theme_xml() -> String {
    let look = &crate::compose::LOOKS[0];
    let colors: String =
        crate::compose::SLOTS.iter().zip(look.colors).map(|(n, c)| format!("<a:{n}><a:srgbClr val=\"{c}\"/></a:{n}>")).collect();
    let ph = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill>";
    let line = |w: u32| format!("<a:ln w=\"{w}\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\">{ph}<a:prstDash val=\"solid\"/></a:ln>");
    let font = |tag: &str, name: &str| format!("<a:{tag}><a:latin typeface=\"{name}\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:{tag}>");
    format!(
        "{DECL}<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" name=\"Slidelight\"><a:themeElements><a:clrScheme name=\"Slidelight\">{colors}</a:clrScheme><a:fontScheme name=\"Slidelight\">{}{}</a:fontScheme><a:fmtScheme name=\"Slidelight\"><a:fillStyleLst>{ph}{ph}{ph}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>{ph}{ph}{ph}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>",
        font("majorFont", look.fonts[0]),
        font("minorFont", look.fonts[1]),
        line(6350),
        line(12700),
        line(19050)
    )
}

fn rels(list: &[(&str, &str)]) -> String {
    let all: String = list
        .iter()
        .enumerate()
        .map(|(i, (kind, target))| format!("<Relationship Id=\"rId{}\" Type=\"{REL}/{kind}\" Target=\"{}\"/>", i + 1, escape_attr(target)))
        .collect();
    format!("{DECL}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{all}</Relationships>")
}

/// The notes master and its theme, for decks that come without one: part, content and type.
pub fn notes_master(theme: &str) -> [(String, String); 2] {
    let ph = |id: u32, name: &str, ph: &str, at: [i64; 4], text: &str| {
        format!("<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{name}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"{}/></p:cNvSpPr><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr>{text}</p:sp>",
            if id == 2 { " noRot=\"1\" noChangeAspect=\"1\"" } else { "" }, xfrm(at))
    };
    let xml = format!(
        "{DECL}<p:notesMaster {NS}><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg><p:spTree>{TREE}{}{}</p:spTree></p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:notesStyle><a:lvl1pPr marL=\"0\" algn=\"l\"><a:defRPr sz=\"1200\">{}<a:latin typeface=\"+mn-lt\"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>",
        ph(2, "Slide", "<p:ph type=\"sldImg\" idx=\"2\"/>", [72, 120, 576, 324], ""),
        ph(3, "Notes", "<p:ph type=\"body\" sz=\"quarter\" idx=\"3\"/>", [72, 462, 576, 378], "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr/><a:t>Notes</a:t></a:r></a:p></p:txBody>"),
        fill("tx1")
    );
    [(xml, format!("{PRES}.notesMaster+xml")), (theme.to_string(), "application/vnd.openxmlformats-officedocument.theme+xml".into())]
}

pub const NOTES_TYPE: &str = "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml";
pub const SLIDE_TYPE: &str = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";

pub fn notes_slide() -> String {
    format!("{DECL}<p:notes {NS}><p:cSld><p:spTree>{TREE}<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Slide 1\"/><p:cNvSpPr><a:spLocks noGrp=\"1\" noRot=\"1\" noChangeAspect=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"sldImg\"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Notes 2\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"body\" idx=\"1\"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>")
}

/// An empty slide, before its composition.
pub fn slide() -> String {
    format!("{DECL}<p:sld {NS}><p:cSld><p:spTree>{TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>")
}

pub fn theme() -> String {
    theme_xml()
}

/// A new deck with one empty slide. `lang` is a language tag such as `es-ES`.
pub fn new_deck(lang: &str) -> Result<Vec<u8>> {
    let es = usize::from(lang.to_ascii_lowercase().starts_with("es"));
    let layouts = layouts();
    let mut parts: Vec<(String, String)> = Vec::new();
    let mut types = vec![
        ("ppt/presentation.xml".to_string(), format!("{PRES}.presentation.main+xml")),
        ("ppt/slideMasters/slideMaster1.xml".into(), format!("{PRES}.slideMaster+xml")),
        ("ppt/slides/slide1.xml".into(), SLIDE_TYPE.into()),
        ("ppt/theme/theme1.xml".into(), "application/vnd.openxmlformats-officedocument.theme+xml".into()),
        ("ppt/presProps.xml".into(), format!("{PRES}.presProps+xml")),
        ("ppt/viewProps.xml".into(), format!("{PRES}.viewProps+xml")),
        ("ppt/tableStyles.xml".into(), format!("{PRES}.tableStyles+xml")),
        ("ppt/tags/tag1.xml".into(), format!("{PRES}.tags+xml")),
        ("docProps/core.xml".into(), "application/vnd.openxmlformats-package.core-properties+xml".into()),
        ("docProps/app.xml".into(), "application/vnd.openxmlformats-officedocument.extended-properties+xml".into()),
    ];
    let mut master_rels = Vec::new();
    for (i, l) in layouts.iter().enumerate() {
        let name = format!("ppt/slideLayouts/slideLayout{}.xml", i + 1);
        types.push((name.clone(), format!("{PRES}.slideLayout+xml")));
        parts.push((format!("ppt/slideLayouts/_rels/slideLayout{}.xml.rels", i + 1), rels(&[("slideMaster", "../slideMasters/slideMaster1.xml")])));
        parts.push((name, layout_xml(l, es)));
        master_rels.push(format!("../slideLayouts/slideLayout{}.xml", i + 1));
    }
    let mut to: Vec<(&str, &str)> = master_rels.iter().map(|t| ("slideLayout", t.as_str())).collect();
    to.push(("theme", "../theme/theme1.xml"));
    parts.push(("ppt/slideMasters/_rels/slideMaster1.xml.rels".into(), rels(&to)));
    parts.push(("ppt/slideMasters/slideMaster1.xml".into(), master_xml(layouts.len())));
    parts.push(("ppt/theme/theme1.xml".into(), theme_xml()));
    parts.push(("ppt/slides/slide1.xml".into(), slide()));
    parts.push(("ppt/slides/_rels/slide1.xml.rels".into(), rels(&[("slideLayout", "../slideLayouts/slideLayout1.xml")])));
    parts.push((
        "ppt/presentation.xml".into(),
        format!("{DECL}<p:presentation {NS} saveSubsetFonts=\"1\"><p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id=\"256\" r:id=\"rId2\"/></p:sldIdLst><p:sldSz cx=\"12192000\" cy=\"6858000\"/><p:notesSz cx=\"6858000\" cy=\"9144000\"/><p:custDataLst><p:tags r:id=\"rId7\"/></p:custDataLst><p:defaultTextStyle><a:defPPr><a:defRPr lang=\"{0}\"/></a:defPPr><a:lvl1pPr marL=\"0\" algn=\"l\"><a:defRPr lang=\"{0}\" sz=\"1800\">{1}<a:latin typeface=\"+mn-lt\"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>", escape_attr(lang), fill("tx1")),
    ));
    parts.push((
        "ppt/_rels/presentation.xml.rels".into(),
        rels(&[
            ("slideMaster", "slideMasters/slideMaster1.xml"),
            ("slide", "slides/slide1.xml"),
            ("presProps", "presProps.xml"),
            ("viewProps", "viewProps.xml"),
            ("theme", "theme/theme1.xml"),
            ("tableStyles", "tableStyles.xml"),
            ("tags", "tags/tag1.xml"),
        ]),
    ));
    parts.push(("ppt/presProps.xml".into(), format!("{DECL}<p:presentationPr {NS}/>")));
    parts.push(("ppt/viewProps.xml".into(), format!("{DECL}<p:viewPr {NS}/>")));
    parts.push(("ppt/tableStyles.xml".into(), format!("{DECL}<a:tblStyleLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" def=\"{TABLE_STYLE}\">{}</a:tblStyleLst>", table_style())));
    parts.push(("ppt/tags/tag1.xml".into(), format!("{DECL}<p:tagLst {NS}><p:tag name=\"{TAG}\" val=\"1\"/></p:tagLst>")));
    parts.push(("docProps/core.xml".into(), format!("{DECL}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:title></dc:title></cp:coreProperties>")));
    parts.push(("docProps/app.xml".into(), format!("{DECL}<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\"><Application>Slidelight</Application></Properties>")));
    parts.push((
        "_rels/.rels".into(),
        format!("{DECL}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{REL}/officeDocument\" Target=\"ppt/presentation.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/><Relationship Id=\"rId3\" Type=\"{REL}/extended-properties\" Target=\"docProps/app.xml\"/></Relationships>"),
    ));
    let overrides: String = types.iter().map(|(n, t)| format!("<Override PartName=\"/{n}\" ContentType=\"{t}\"/>")).collect();
    let all = format!("{DECL}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>{overrides}</Types>");
    let mut list: Vec<(&str, &str)> = vec![(crate::package::CONTENT_TYPES, &all)];
    list.extend(parts.iter().map(|(n, x)| (n.as_str(), x.as_str())));
    crate::package::build(&list)
}

/// The look of our tables: rules and no boxes, in the colors of the theme.
pub const TABLE_STYLE: &str = "{7C1D5E0A-93B4-4F62-8A0B-6E2F9D3C5A18}";
pub fn table_style() -> String {
    let none = |side: &str| format!("<a:{side}><a:ln><a:noFill/></a:ln></a:{side}>");
    let rule = |side: &str, w: u32, alpha: &str| format!("<a:{side}><a:ln w=\"{w}\" cmpd=\"sng\"><a:solidFill><a:schemeClr val=\"tx2\">{alpha}</a:schemeClr></a:solidFill></a:ln></a:{side}>");
    let soft = "<a:alpha val=\"30000\"/>";
    let font = "<a:fontRef idx=\"minor\"><a:prstClr val=\"black\"/></a:fontRef>";
    format!(
        "<a:tblStyle styleId=\"{TABLE_STYLE}\" styleName=\"Slidelight\"><a:wholeTbl><a:tcTxStyle>{font}<a:schemeClr val=\"tx1\"/></a:tcTxStyle><a:tcStyle><a:tcBdr>{}{}{}{}{}{}</a:tcBdr><a:fill><a:noFill/></a:fill></a:tcStyle></a:wholeTbl><a:lastRow><a:tcTxStyle b=\"on\">{font}<a:schemeClr val=\"tx1\"/></a:tcTxStyle><a:tcStyle><a:tcBdr>{}</a:tcBdr></a:tcStyle></a:lastRow><a:firstRow><a:tcTxStyle b=\"on\">{font}<a:schemeClr val=\"tx2\"/></a:tcTxStyle><a:tcStyle><a:tcBdr>{}</a:tcBdr></a:tcStyle></a:firstRow></a:tblStyle>",
        none("left"),
        none("right"),
        none("top"),
        rule("bottom", 19_050, soft),
        rule("insideH", 19_050, soft),
        none("insideV"),
        rule("top", 38_100, ""),
        rule("bottom", 38_100, "")
    )
}

/// The layout of a composition as a part, for decks that were written before it.
pub fn layout_part(composition: Composition, boxes: usize, lang: &str) -> Option<(String, String)> {
    let es = usize::from(lang.to_ascii_lowercase().starts_with("es"));
    let all = layouts();
    let l = all.iter().find(|l| l.composition == composition && l.boxes == boxes)?;
    Some((layout_xml(l, es), format!("{PRES}.slideLayout+xml")))
}

/// Tag that says a deck was written here, so it has a script. PowerPoint keeps tags.
pub const TAG: &str = "SLIDELIGHT";
