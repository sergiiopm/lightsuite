//! Objects of Word documents. Word keeps them inside its paragraphs, writes their text as its own, and draws them with
//! the colors of `settings.xml` and the styles of `styles.xml`.

mod text;
mod vml;

use std::cell::OnceCell;

use crate::canvas::{num, Canvas, Host, Lacks, Src};
use crate::color::{Color, Palette};
use crate::dom::{child, parse, path};
use crate::error::Result;
use crate::geometry;
use crate::ns::{rel_kind, Ns};
use crate::package::{resolve_target, Rel};
use crate::paint::{px, Fill, Line, PX};
use crate::place::{self, Place, Space};
use crate::xml::{Doc, Id};

/// An object as HTML, for a box of its size with a position of its own.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Object {
    pub html: String,
    /// In CSS pixels. Shadows, thick lines and turned shapes go out of it.
    pub width: f64,
    pub height: f64,
    pub lacks: Lacks,
}

/// What all the objects of a document share. Making one reads little; the styles wait until some text needs them.
pub struct Document {
    main: String,
    theme_part: String,
    theme: String,
    map: String,
    /// EMU between the stops that no paragraph says.
    tab: f64,
    /// Up to Word 2010 the text of a table is in line with that around it, and since then its edge is.
    outdent: bool,
    /// Of the program, for the titles that Office writes on its own.
    pub language: String,
    whole: OnceCell<String>,
    styles: OnceCell<String>,
    numbering: OnceCell<String>,
}

impl Document {
    /// `main`: the part of the document, usually `word/document.xml`.
    pub fn new(host: &dyn Host, main: &str) -> Document {
        let related = |kind: &str| related(host, main, kind);
        let (theme_part, theme) = related("theme").unwrap_or_else(|| (String::new(), "<theme/>".into()));
        let settings = related("settings").map(|s| s.1).unwrap_or_default();
        Document {
            main: main.into(),
            theme_part,
            theme,
            map: color_map(&settings),
            tab: tab_stop(&settings),
            outdent: mode(&settings) < 15,
            language: "en".into(),
            whole: OnceCell::new(),
            styles: OnceCell::new(),
            numbering: OnceCell::new(),
        }
    }

    fn part<'a>(&self, host: &dyn Host, cell: &'a OnceCell<String>, kind: &str) -> &'a str {
        cell.get_or_init(|| related(host, &self.main, kind).map_or_else(|| "<none/>".into(), |s| s.1))
    }

    /// Draws a `w:drawing`, `w:pict`, `w:object` or `mc:AlternateContent`. `part`: the one it is in; `prefix`: letters
    /// and numbers that no other object of the page has. None when it is of a kind that is not drawn.
    pub fn object(&self, host: &dyn Host, part: &str, xml: &str, prefix: &str) -> Option<Object> {
        let doc = Doc::fragment(xml).ok()?;
        let theme = parse(&self.theme_part, &self.theme).ok()?;
        let map = parse("", &self.map).ok()?;
        let read = |text| parse("", text).or_else(|_| parse("", "<none/>")).ok();
        let (styles, numbering) = (OnceCell::new(), OnceCell::new());
        let page = Page {
            host,
            tab: self.tab,
            outdent: self.outdent,
            language: &self.language,
            types: &|| self.whole.get_or_init(|| host.text(&self.main).unwrap_or_default()),
            styles: &|| styles.get_or_init(|| read(self.part(host, &self.styles, "styles"))).as_ref(),
            numbering: &|| numbering.get_or_init(|| read(self.part(host, &self.numbering, "numbering"))).as_ref(),
        };
        let maps = [(&map, map.root()?)];
        let canvas = Canvas::new(&page, Src { doc: &theme, part: &self.theme_part }, Palette::new(&theme, &maps), prefix.into());
        let (html, w, h) = drawn(&page, &canvas, Src { doc: &doc, part }, doc.elements(0).next()?)?;
        canvas.look_over(Src { doc: &doc, part }, 0);
        let lacks = canvas.lacks();
        Some(Object { html, width: w / PX, height: h / PX, lacks })
    }
}

fn related(host: &dyn Host, part: &str, kind: &str) -> Option<(String, String)> {
    let rel = host.rels(part).into_iter().find(|r| !r.external && rel_kind(&r.rel_type) == kind)?;
    let part = resolve_target(part, &rel.target);
    let text = host.text(&part).ok()?;
    Some((part, text))
}

/// The version of Word whose ways the document keeps. 12 is what those that do not say it have.
fn mode(settings: &str) -> u32 {
    let tag = settings.find("\"compatibilityMode\"").and_then(|i| Some(&settings[settings[..i].rfind('<')?..i + settings[i..].find('>')?]));
    tag.and_then(|t| t.split(":val=").nth(1)?.trim_matches(['"', '\'', '/', ' ']).split(['"', '\'']).next()?.parse().ok()).unwrap_or(12)
}

fn tab_stop(settings: &str) -> f64 {
    let found = settings.find(":defaultTabStop ").and_then(|i| settings[i..].split('>').next()?.split("val=").nth(1)?.trim_matches(['"', '\'', '/', ' ']).parse::<f64>().ok());
    found.filter(|v| *v > 0.0).unwrap_or(720.0) * text::TWIP
}

/// The map of the settings, with the names a presentation gives to it.
fn color_map(settings: &str) -> String {
    let mut out = String::from("<clrMap");
    let found = settings.find(":clrSchemeMapping").and_then(|i| settings[i..].split('>').next());
    for piece in found.unwrap_or_default().split_whitespace().skip(1) {
        let Some((name, value)) = piece.trim_end_matches('/').split_once('=') else { continue };
        let name = match name.rsplit(':').next().unwrap_or(name) {
            "t1" => "tx1",
            "t2" => "tx2",
            "hyperlink" => "hlink",
            "followedHyperlink" => "folHlink",
            n => n,
        };
        let value = match value.trim_matches(['"', '\'']) {
            "dark1" => "dk1",
            "light1" => "lt1",
            "dark2" => "dk2",
            "light2" => "lt2",
            "hyperlink" => "hlink",
            "followedHyperlink" => "folHlink",
            v => v,
        };
        if name.chars().chain(value.chars()).all(|c| c.is_ascii_alphanumeric()) {
            out.push_str(&format!(" {name}=\"{value}\""));
        }
    }
    out + "/>"
}

/// The parts that Word adds to every shape.
struct Page<'a> {
    host: &'a dyn Host,
    tab: f64,
    outdent: bool,
    language: &'a str,
    /// The text of the document, read only when an object needs something of another.
    types: &'a dyn Fn() -> &'a str,
    styles: &'a dyn Fn() -> Option<&'a Doc<'a>>,
    numbering: &'a dyn Fn() -> Option<&'a Doc<'a>>,
}

/// What this module draws, of what a choice can ask for.
const KNOWN: [&str; 6] = ["wps", "wpg", "wpc", "wp14", "a14", "c14"];

impl Host for Page<'_> {
    fn text(&self, part: &str) -> Result<String> {
        self.host.text(part)
    }
    fn rels(&self, part: &str) -> Vec<Rel> {
        self.host.rels(part)
    }
    fn picture(&self, part: &str) -> Option<String> {
        self.host.picture(part)
    }
    fn diagram(&self, data: &str) -> Option<String> {
        self.host.diagram(data)
    }
    fn link(&self, part: &str, rel: &str, action: Option<&str>) -> Option<String> {
        self.host.link(part, rel, action)
    }
    fn language(&self) -> &str {
        self.language
    }
    fn framed(&self) -> bool {
        true
    }
    fn known(&self) -> &[&str] {
        &KNOWN
    }
    fn words(&self, canvas: &Canvas, s: Src, shape: Id, rect: [f64; 4], p: &Place, [base, ground]: [Option<Color>; 2]) -> String {
        let Some(body) = path(s.doc, shape, &["txbx", "txbxContent"]) else { return String::new() };
        // Upside down, Word turns the whole room and not only the letters.
        let rect = if p.flip_v { [p.w - rect[2], rect[1], p.w - rect[0], rect[3]] } else { rect };
        let props = child(s.doc, shape, "bodyPr");
        let get = |n: &str| props.and_then(|b| s.doc.plain(b, n)).map(|v| v.into_owned());
        let grows = props.is_some_and(|b| child(s.doc, b, "spAutoFit").is_some());
        self.write(canvas, s, body, &get, grows, rect, p, [base, ground])
    }
}

impl Page<'_> {
    /// The text of a shape in its room. `get`: attributes of `bodyPr`; `grows`: the shape is as tall as its text.
    #[allow(clippy::too_many_arguments)]
    fn write(&self, canvas: &Canvas, s: Src, body: Id, get: &dyn Fn(&str) -> Option<String>, grows: bool, rect: [f64; 4], p: &Place, [base, ground]: [Option<Color>; 2]) -> String {
        // Where nothing makes the lines break, letters a bit wider than those of Word must not do it.
        let slack = if get("wrap").as_deref() == Some("none") { p.w.max(p.h) * 0.03 } else { 0.0 };
        let html = text::Words { page: self, canvas, base, ground, slack }.story(s, body);
        if html.is_empty() {
            return html;
        }
        // Text that does not fit begins at the top, wherever it is anchored, and is cut where the margin begins.
        let mut css = match get("anchor").as_deref() {
            Some("ctr") => ";justify-content:safe center".to_string(),
            Some("b") => ";justify-content:safe flex-end".into(),
            _ => String::new(),
        };
        // Unless the shape is as tall as its text, or the letters are others and take more room than they should.
        if !grows && !canvas.makes_do() {
            let side = match get("vert").as_deref() {
                Some("vert" | "eaVert") => "lIns",
                Some("vert270") => "rIns",
                _ => "bIns",
            };
            let usual = if side == "bIns" { 45_720.0 } else { 91_440.0 };
            let under = get(side).and_then(|v| v.parse().ok()).unwrap_or(usual);
            css.push_str(&format!(";clip-path:inset(-999px -999px {}px -999px)", px(under)));
        }
        crate::text::text_area(html, get, true, ("none", &css), rect, p)
    }
}

/// The HTML of an object, and its size.
fn drawn<'a>(page: &Page, canvas: &Canvas<'a>, s: Src<'a>, n: Id) -> Option<(String, f64, f64)> {
    let d = s.doc;
    if d.is(n, Ns::Mc, "AlternateContent") {
        return drawn(page, canvas, s, d.elements(place::choice(d, n, &KNOWN)?).next()?);
    }
    match d.local(n) {
        "r" => d.elements(n).find_map(|c| drawn(page, canvas, s, c)),
        "pict" | "object" => match d.elements(n).find(|&c| d.local(c) == "drawing") {
            Some(drawing) => drawn(page, canvas, s, drawing),
            None => vml::drawn(page, canvas, s, n),
        },
        "drawing" => frame(canvas, s, d.elements(n).find(|&c| matches!(d.local(c), "inline" | "anchor"))?),
        _ => None,
    }
}

fn frame<'a>(canvas: &Canvas<'a>, s: Src<'a>, n: Id) -> Option<(String, f64, f64)> {
    let d = s.doc;
    let extent = child(d, n, "extent")?;
    let (w, h) = (num(s, extent, "cx")?, num(s, extent, "cy")?);
    let whole = place::placeless(w, h)?;
    let data = path(d, n, &["graphic", "graphicData"])?;
    let object = d.elements(data).next()?;
    let mut html = String::new();
    match d.local(object) {
        "wsp" | "pic" => {
            let own = place::xfrm(d, object).and_then(|x| place::read_place(d, x, Space::PAGE));
            let space = own.and_then(|own| Space::between(&own, &whole)).unwrap_or(Space::PAGE);
            canvas.tree(s, data, space, &None, &mut html);
        }
        "wgp" => {
            let props = child(d, object, "grpSpPr")?;
            // A group begins wherever it was drawn, and here only its size counts.
            let own = place::xfrm(d, object).and_then(|x| place::read_place(d, x, Space::PAGE));
            let space = own.and_then(|own| Space::between(&own, &whole)).unwrap_or(Space::PAGE);
            let fill = canvas.fill(s, props, None, &None);
            canvas.tree(s, object, place::group_space(d, object, space), &fill, &mut html);
        }
        "wpc" => {
            let fill = child(d, object, "bg").and_then(|b| canvas.fill(s, b, None, &None)).unwrap_or(Fill::None);
            let mut line = Line::default();
            if let Some(ln) = path(d, object, &["whole", "ln"]) {
                canvas.line(s, ln, None, &mut line);
            }
            let outline = geometry::preset("rect", w, h, None)?;
            html = canvas.draw(&outline, &fill, &line, w, h, "");
            canvas.tree(s, object, Space::PAGE, &None, &mut html);
        }
        _ => {
            let inner = canvas.frame(&[(s, n)], &whole, &mut html)?;
            if !inner.is_empty() {
                html.push_str(&format!("<div class=\"s\" style=\"left:0;top:0;width:{}px;height:{}px\">{inner}</div>", px(w), px(h)));
            }
        }
    }
    Some((html, w, h))
}
