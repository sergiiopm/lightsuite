//! Objects of Word documents. Word keeps them inside its paragraphs, writes their text as its own, and draws them with
//! the colors of `settings.xml` and the styles of `styles.xml`.

mod text;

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
    styles: OnceCell<String>,
    numbering: OnceCell<String>,
}

impl Document {
    /// `main`: the part of the document, usually `word/document.xml`.
    pub fn new(host: &dyn Host, main: &str) -> Document {
        let related = |kind: &str| related(host, main, kind);
        let (theme_part, theme) = related("theme").unwrap_or_else(|| (String::new(), "<theme/>".into()));
        let settings = related("settings").map(|s| s.1).unwrap_or_default();
        Document { main: main.into(), theme_part, theme, map: color_map(&settings), styles: OnceCell::new(), numbering: OnceCell::new() }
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
            styles: &|| styles.get_or_init(|| read(self.part(host, &self.styles, "styles"))).as_ref(),
            numbering: &|| numbering.get_or_init(|| read(self.part(host, &self.numbering, "numbering"))).as_ref(),
        };
        let maps = [(&map, map.root()?)];
        let canvas = Canvas::new(&page, Src { doc: &theme, part: &self.theme_part }, Palette::new(&theme, &maps), prefix.into());
        let (html, w, h) = drawn(&canvas, Src { doc: &doc, part }, doc.elements(0).next()?)?;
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
    fn framed(&self) -> bool {
        true
    }
    fn known(&self) -> &[&str] {
        &KNOWN
    }
    fn words(&self, canvas: &Canvas, s: Src, shape: Id, rect: [f64; 4], p: &Place, base: Option<Color>) -> String {
        let Some(body) = path(s.doc, shape, &["txbx", "txbxContent"]) else { return String::new() };
        let props = child(s.doc, shape, "bodyPr");
        let get = |n: &str| props.and_then(|b| s.doc.plain(b, n)).map(|v| v.into_owned());
        let html = text::Words { page: self, canvas, base }.story(s, body);
        if html.is_empty() { html } else { crate::text::text_area(html, &get, true, ("none", ""), rect, p) }
    }
}

/// The HTML of an object, and its size.
fn drawn<'a>(canvas: &Canvas<'a>, s: Src<'a>, n: Id) -> Option<(String, f64, f64)> {
    let d = s.doc;
    if d.is(n, Ns::Mc, "AlternateContent") {
        return drawn(canvas, s, d.elements(place::choice(d, n, &KNOWN)?).next()?);
    }
    match d.local(n) {
        "r" => d.elements(n).find_map(|c| drawn(canvas, s, c)),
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
