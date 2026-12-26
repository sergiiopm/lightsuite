//! The drawings that Word wrote before 2010, in VML: pictures of embedded objects, text boxes, shapes and WordArt. Each
//! shape brings its geometry in its `shapetype`.

use std::collections::HashMap;

use super::Page;
use crate::canvas::{Canvas, Src};
use crate::color::Color;
use crate::dom::child;
use crate::geometry::{self, Outline, Piece};
use crate::ns::Ns;
use crate::paint::{px, Fill, Head, HeadKind, Line, Way, PX};
use crate::place::{self, Place, Space};
use crate::warp::{self, Letters, Step};
use crate::xml::{Doc, Id};

/// EMU in a point.
const POINT: f64 = 12_700.0;
/// Units of an angle in a degree, and of a fraction in one.
const FD: f64 = 65_536.0;

/// What a shape and its type say. The shape comes first.
struct Shape<'s, 'd> {
    s: Src<'s>,
    n: Id,
    kind: Option<(&'d Doc<'d>, Id)>,
    style: HashMap<String, String>,
}

impl Shape<'_, '_> {
    fn attr(&self, name: &str) -> Option<String> {
        let own = self.s.doc.plain(self.n, name).map(|v| v.into_owned());
        own.or_else(|| self.kind.and_then(|(d, k)| d.plain(k, name).map(|v| v.into_owned())))
    }

    /// An attribute of an element inside, such as `fill`.
    fn of(&self, element: &str, name: &str) -> Option<String> {
        let own = child(self.s.doc, self.n, element).and_then(|e| self.s.doc.plain(e, name)).map(|v| v.into_owned());
        own.or_else(|| self.kind.and_then(|(d, k)| d.plain(child(d, k, element)?, name).map(|v| v.into_owned())))
    }

    fn says(&self, element: &str, name: &str) -> Option<bool> {
        self.of(element, name).map(|v| yes(&v))
    }

    fn pair(&self, name: &str, usual: f64) -> (f64, f64) {
        let all = self.attr(name).unwrap_or_default();
        let mut each = all.split(',').map(|v| v.trim().parse::<f64>().ok());
        (each.next().flatten().unwrap_or(usual), each.next().flatten().unwrap_or(usual))
    }

    /// The number of its kind.
    fn number(&self) -> Option<u32> {
        let own = |d: &Doc, n: Id| d.attr(n, Ns::O, "spt").and_then(|v| v.parse::<f64>().ok());
        let named = || self.attr("type").and_then(|t| t.rsplit("_t").next()?.parse().ok());
        self.kind.and_then(|(d, k)| own(d, k)).or_else(|| own(self.s.doc, self.n)).map(|v| v as u32).or_else(named)
    }
}

/// The content of a `w:pict` or `w:object`.
pub(super) fn drawn<'a>(page: &Page, canvas: &Canvas<'a>, s: Src<'a>, holder: Id) -> Option<(String, f64, f64)> {
    let d = s.doc;
    let is_shape = |n: &Id| matches!(d.local(*n), "shape" | "rect" | "roundrect" | "oval" | "line" | "polyline" | "arc" | "curve" | "image" | "group");
    let n = d.elements(holder).find(is_shape)?;
    if d.attr(n, Ns::O, "hr").is_some_and(|v| yes(&v)) {
        return None;
    }
    let lost = lost_types(page, d, holder);
    let vml = Vml { page, canvas, lost: &lost };
    let shape = vml.shape(s, n);
    let mut place = vml.place(&shape, None)?;
    let (w, h) = (place.w, place.h);
    (place.x, place.y) = (0.0, 0.0);
    let mut html = String::new();
    vml.figure(&shape, &place, 0, &mut html);
    (!html.is_empty()).then_some((html, w, h))
}

/// The types that are with another object, the first one that used them.
fn lost_types<'p>(page: &Page<'p>, d: &Doc, holder: Id) -> Vec<Doc<'p>> {
    let mut ids: Vec<String> = d.descendants(holder).filter_map(|n| d.plain(n, "type")).filter_map(|t| t.strip_prefix('#').map(Into::into)).collect();
    ids.sort();
    ids.dedup();
    ids.retain(|id| type_in(d, id).is_none());
    ids.iter().filter_map(|id| Doc::fragment(find_type((page.types)(), id)?).ok()).collect()
}

fn type_in(d: &Doc, id: &str) -> Option<Id> {
    d.descendants(0).find(|&e| d.local(e) == "shapetype" && d.plain(e, "id").as_deref() == Some(id))
}

struct Vml<'c, 'p, 'a> {
    page: &'c Page<'p>,
    canvas: &'c Canvas<'a>,
    lost: &'c [Doc<'c>],
}

impl<'c, 'a> Vml<'c, '_, 'a> {
    fn shape<'s>(&self, s: Src<'s>, n: Id) -> Shape<'s, 's>
    where
        'c: 's,
    {
        let d = s.doc;
        let id = d.plain(n, "type").map(|t| t.trim_start_matches('#').to_string());
        let kind = id.and_then(|id| std::iter::once(d).chain(self.lost).find_map(|d| Some((d, type_in(d, &id)?))));
        Shape { s, n, kind, style: styles(&d.plain(n, "style").unwrap_or_default()) }
    }

    /// Where a shape is. In a group its numbers are those of the group.
    fn place(&self, shape: &Shape, group: Option<Space>) -> Option<Place> {
        let unit = |v: &str| if group.is_some() { v.trim().parse().ok().or_else(|| length(v)) } else { length(v) };
        let get = |n: &str| shape.style.get(n).and_then(|v| unit(v));
        let mut flips = shape.style.get("flip").map_or([false; 2], |f| [f.contains('x'), f.contains('y')]);
        let mirrored = flips[0] != flips[1];
        let square = if shape.s.doc.local(shape.n) == "line" {
            let end = |n: &str| {
                let v = shape.attr(n).unwrap_or_else(|| "0,0".into());
                let (x, y) = v.split_once(',')?;
                Some((unit(x)?, unit(y)?))
            };
            let (a, b) = (end("from")?, end("to")?);
            flips = [flips[0] != (b.0 < a.0), flips[1] != (b.1 < a.1)];
            [a.0.min(b.0), a.1.min(b.1), (a.0 - b.0).abs(), (a.1 - b.1).abs()]
        } else {
            [get("left").unwrap_or(0.0), get("top").unwrap_or(0.0), get("width")?, get("height")?]
        };
        let turn = shape.style.get("rotation").and_then(|v| v.strip_suffix("fd").map_or_else(|| v.parse::<f64>().ok(), |v| Some(v.parse::<f64>().ok()? / FD))).unwrap_or(0.0);
        // Mirrored in one axis, it turns the other way.
        let turn = if mirrored { -turn } else { turn };
        Some(place::put(square, turn, flips, group.unwrap_or(Space::PAGE)))
    }

    fn figure(&self, shape: &Shape, p: &Place, depth: usize, out: &mut String) {
        const DEEPEST: usize = 12;
        if shape.style.get("visibility").is_some_and(|v| v == "hidden") || depth > DEEPEST {
            return;
        }
        let d = shape.s.doc;
        if d.local(shape.n) == "group" {
            let (x, y) = shape.pair("coordorigin", 0.0);
            let (w, h) = shape.pair("coordsize", 1000.0);
            let space = place::inside(p, [x, y, w, h]);
            for c in d.elements(shape.n) {
                if matches!(d.local(c), "shape" | "rect" | "roundrect" | "oval" | "line" | "polyline" | "arc" | "curve" | "image" | "group") {
                    let inner = self.shape(shape.s, c);
                    if let Some(p) = self.place(&inner, Some(space)) {
                        self.figure(&inner, &p, depth + 1, out);
                    }
                }
            }
            return;
        }
        let inner = self.paint(shape, p);
        if !inner.is_empty() {
            let turn = if p.rot == 0.0 { String::new() } else { format!(";transform:rotate({:.3}deg)", p.rot) };
            out.push_str(&format!("\n<div class=\"s\" style=\"left:{}px;top:{}px;width:{}px;height:{}px{turn}\">{inner}</div>", px(p.x), px(p.y), px(p.w), px(p.h)));
        }
    }

    fn paint(&self, shape: &Shape, p: &Place) -> String {
        let d = shape.s.doc;
        let picture = child(d, shape.n, "imagedata").and_then(|e| {
            let id = d.attr(e, Ns::R, "id").or_else(|| d.attr(e, Ns::O, "relid")).or_else(|| d.attr(e, Ns::R, "pict"))?;
            let href = self.canvas.image(shape.s, &id)?;
            let crop = ["cropleft", "croptop", "cropright", "cropbottom"].map(|n| d.plain(e, n).and_then(|v| fraction(&v)).unwrap_or(0.0));
            Some(Fill::Image { href, crop, into: [0.0; 4], alpha: 1.0, effect: String::new() })
        });
        let (mut outline, steps) = self.outline(shape, p, picture.is_some());
        let mut fill = if picture.is_some() { Fill::None } else { self.fill(shape) };
        let stroke = self.stroke(shape, picture.is_some() && shape.attr("type").is_none());
        let words = shape.of("textpath", "string").filter(|_| shape.says("textpath", "on") != Some(false));
        if let Some(words) = &words {
            let css = shape.of("textpath", "style").map(|s| styles(&s)).unwrap_or_default();
            let family = self.canvas.family(css.get("font-family").map_or("Times New Roman", |f| f.trim_matches(['"', '\'', ' '])));
            family.used.set(true);
            let on = |n: &str| css.get(n).is_some_and(|v| yes(v));
            let look = Letters {
                font: family.name.clone(),
                bold: family.bold || css.get("font-weight").is_some_and(|v| v == "bold" || v.parse::<f64>().is_ok_and(|v| v >= 600.0)),
                italic: family.italic || css.get("font-style").is_some_and(|v| v == "italic" || v == "oblique"),
                upright: on("v-rotate-letters"),
                tall: on("v-same-letter-heights"),
                loose: shape.says("textpath", "trim") != Some(true),
                kern: on("v-text-kern"),
                spacing: css.get("v-text-spacing").and_then(|v| fraction(v)).filter(|v| *v > 0.0).unwrap_or(1.0),
            };
            let words = words.replace("\\n", "\n");
            let lines: Vec<&str> = words.lines().collect();
            let Some(drawn) = warp::text(&lines, &look, &steps) else { return self.canvas.missing("wordart") };
            outline.pieces = vec![Piece { d: warp::data(&drawn), fill: "norm".into(), stroke: true }];
        }
        let flip = match (p.flip_h, p.flip_v) {
            (false, false) => "",
            (true, false) => "transform:scaleX(-1);",
            (false, true) => "transform:scaleY(-1);",
            _ => "transform:scale(-1);",
        };
        let mut out = String::new();
        if shape.says("shadow", "on") == Some(true) && (!matches!(fill, Fill::None) || stroke.fill.is_some()) {
            out.push_str(&self.shadow(shape, &outline, &fill, &stroke, p));
        }
        if let Some(picture) = picture {
            fill = picture;
        }
        out.push_str(&self.canvas.draw(&outline, &fill, &stroke, p.w, p.h, flip));
        if let Some(name) = words {
            // The letters are drawn, and this is for whoever cannot see them.
            out = out.replacen("<svg ", &format!("<svg role=\"img\" aria-label=\"{}\" ", crate::xml::escape_attr(&name)), 1);
        }
        out + &self.text(shape, &outline, &fill, &stroke, p)
    }

    fn text(&self, shape: &Shape, outline: &Outline, fill: &Fill, stroke: &Line, p: &Place) -> String {
        let d = shape.s.doc;
        let Some(holder) = child(d, shape.n, "textbox") else { return String::new() };
        let Some(body) = child(d, holder, "txbxContent") else { return String::new() };
        let css = styles(&d.plain(holder, "style").unwrap_or_default());
        let inset = d.plain(holder, "inset").unwrap_or_default().into_owned();
        let insets: Vec<Option<f64>> = inset.split(',').map(length).collect();
        let side = |i: usize| insets.get(i).copied().flatten().map(|v| format!("{v:.0}"));
        let get = |n: &str| match n {
            "lIns" => side(0),
            "tIns" => side(1),
            "rIns" => side(2),
            "bIns" => side(3),
            "anchor" => shape.style.get("v-text-anchor").map(|a| if a.starts_with("middle") { "ctr" } else if a.starts_with("bottom") { "b" } else { "t" }.to_string()),
            "vert" => css.get("layout-flow").filter(|v| v.starts_with("vertical")).map(|_| if css.get("mso-layout-flow-alt").is_some_and(|v| v == "bottom-to-top") { "vert270" } else { "vert" }.to_string()),
            "wrap" => shape.style.get("mso-wrap-style").filter(|v| *v == "none").cloned(),
            _ => None,
        };
        let grows = css.get("mso-fit-shape-to-text").is_some_and(|v| yes(v));
        let ground = match fill {
            Fill::Solid(c) => Some(*c),
            _ => None,
        };
        let mut upright = *p;
        (upright.flip_h, upright.flip_v) = (false, false);
        // The margins begin where the line ends, and half of it is inside.
        let line = stroke.fill.as_ref().and(stroke.width).unwrap_or(0.0) / 2.0;
        let [left, top, right, bottom] = outline.text;
        let html = self.page.write(self.canvas, shape.s, body, &get, grows, [left + line, top + line, right - line, bottom - line], &upright, [None, ground]);
        // The shape turns and its text stays as it was.
        if p.rot == 0.0 || html.is_empty() || css.get("mso-rotate-with-shape").is_some_and(|v| yes(v)) {
            return html;
        }
        format!("<div class=\"s\" style=\"left:0;top:0;width:100%;height:100%;transform:rotate({:.3}deg)\">{html}</div>", -p.rot)
    }

    // Paint.

    fn color(&self, text: &str, own: Option<Color>) -> Option<Color> {
        // Behind it there can be its place in the palette, as in `#4f81bd [3204]`.
        let text = text.trim();
        if let Some((change, by)) = text.strip_prefix("fill ").and_then(|t| t.trim_end_matches(')').split_once('(')) {
            let by = by.parse::<f64>().ok()? / 255.0;
            let mut color = own?;
            color.rgb = color.rgb.map(|c| if change == "darken" { c * by } else { c * by + 1.0 - by });
            return Some(color);
        }
        let name = text.split(' ').next()?;
        match name.strip_prefix('#') {
            Some(hex) if hex.len() == 3 => Color::hex(&hex.chars().flat_map(|c| [c, c]).collect::<String>()),
            Some(hex) => Color::hex(hex),
            None => named(name),
        }
    }

    fn clear(&self, shape: &Shape, element: &str, name: &str, color: Color) -> Color {
        Color { a: shape.of(element, name).and_then(|v| fraction(&v)).unwrap_or(1.0), ..color }
    }

    fn fill(&self, shape: &Shape) -> Fill {
        let not = shape.says("fill", "on").or_else(|| shape.attr("filled").map(|v| yes(&v))) == Some(false);
        if not || shape.s.doc.local(shape.n) == "line" {
            return Fill::None;
        }
        let first = shape.of("fill", "color").or_else(|| shape.attr("fillcolor")).and_then(|c| self.color(&c, None)).unwrap_or(Color::WHITE);
        let first = self.clear(shape, "fill", "opacity", first);
        let solid = Fill::Solid(first);
        let kind = shape.of("fill", "type").unwrap_or_default();
        match kind.as_str() {
            "gradient" | "gradientRadial" | "gradientradial" | "gradientUnscaled" => {
                let second = shape.of("fill", "color2").and_then(|c| self.color(&c, Some(first))).unwrap_or(Color::WHITE);
                let clear = child(shape.s.doc, shape.n, "fill").and_then(|e| fraction(&shape.s.doc.attr(e, Ns::O, "opacity2")?)).unwrap_or(first.a);
                let second = Color { a: clear, ..second };
                let mut stops: Vec<(f64, Color)> = shape
                    .of("fill", "colors")
                    .map(|all| all.split(';').filter_map(|c| c.trim().split_once(' ')).filter_map(|(at, c)| Some((fraction(at)?, Color { a: first.a, ..self.color(c, Some(first))? }))).collect())
                    .unwrap_or_default();
                if stops.len() < 2 {
                    stops = vec![(0.0, first), (1.0, second)];
                }
                let focus = shape.of("fill", "focus").and_then(|f| fraction(&f)).unwrap_or(0.0);
                if focus < 0.0 {
                    stops = stops.into_iter().rev().map(|(at, c)| (1.0 - at, c)).collect();
                }
                let focus = focus.abs().min(1.0);
                // They go to the focus, and from there back.
                let mut all: Vec<(f64, Color)> = stops.iter().filter(|_| focus > 0.0).map(|(at, c)| (at * focus, *c)).collect();
                if focus < 1.0 {
                    all.extend(stops.iter().rev().map(|(at, c)| (1.0 - at * (1.0 - focus), *c)));
                }
                let way = if kind == "gradient" || kind == "gradientUnscaled" {
                    let angle = shape.of("fill", "angle").and_then(|a| a.parse::<f64>().ok()).unwrap_or(0.0);
                    Way::Line { angle: Some((90.0 + angle).rem_euclid(360.0)), scaled: true }
                } else {
                    let at = shape.of("fill", "focusposition").unwrap_or_default();
                    let at: Vec<f64> = at.split(',').map(|v| fraction(v).unwrap_or(0.0)).collect();
                    let (x, y) = (at.first().copied().unwrap_or(0.0), at.get(1).copied().unwrap_or(0.0));
                    let from = [x, y, 1.0 - x, 1.0 - y];
                    // An ellipse is the circle around a square that leaves this at each side.
                    const AROUND: f64 = 0.146_446_6;
                    if shape.s.doc.local(shape.n) == "oval" || shape.number() == Some(3) { Way::Circle(from, [AROUND; 4]) } else { Way::Rect(from) }
                };
                Fill::Gradient { stops: all, way, over: None }
            }
            "frame" => {
                let d = shape.s.doc;
                let href = child(d, shape.n, "fill").and_then(|e| d.attr(e, Ns::R, "id")).and_then(|id| self.canvas.image(shape.s, &id));
                href.map_or(solid, |href| Fill::Image { href, crop: [0.0; 4], into: [0.0; 4], alpha: first.a, effect: String::new() })
            }
            // Halfway between the drawing and what is under it.
            "pattern" => match shape.of("fill", "color2").and_then(|c| self.color(&c, Some(first))) {
                Some(other) => Fill::Solid(Color { rgb: [0, 1, 2].map(|i| (first.rgb[i] + other.rgb[i]) / 2.0), a: first.a }),
                None => solid,
            },
            _ => solid,
        }
    }

    /// `quiet`: it only has a line when it says so.
    fn stroke(&self, shape: &Shape, quiet: bool) -> Line {
        const USUAL: f64 = 0.75 * POINT;
        let on = shape.says("stroke", "on").or_else(|| shape.attr("stroked").map(|v| yes(&v)));
        // What stands out of the page has no line. It is drawn flat.
        let solid = child(shape.s.doc, shape.n, "extrusion").is_some_and(|e| shape.s.doc.plain(e, "on").is_some_and(|v| yes(&v)));
        if !on.unwrap_or(!quiet) || solid {
            return Line::default();
        }
        let color = shape.of("stroke", "color").or_else(|| shape.attr("strokecolor")).and_then(|c| self.color(&c, None)).unwrap_or(Color::BLACK);
        let weight = shape.of("stroke", "weight").or_else(|| shape.attr("strokeweight"));
        let width = weight.and_then(|w| w.trim().parse().ok().or_else(|| length(&w))).unwrap_or(USUAL);
        let dash = match shape.of("stroke", "dashstyle").unwrap_or_default().to_lowercase().as_str() {
            "" | "solid" => Vec::new(),
            "shortdash" => vec![3.0, 1.0],
            "shortdot" | "1 1" => vec![1.0, 1.0],
            "shortdashdot" => vec![3.0, 1.0, 1.0, 1.0],
            "shortdashdotdot" => vec![3.0, 1.0, 1.0, 1.0, 1.0, 1.0],
            "dot" => vec![1.0, 3.0],
            "dash" => vec![4.0, 3.0],
            "longdash" => vec![8.0, 3.0],
            "dashdot" => vec![4.0, 3.0, 1.0, 3.0],
            "longdashdot" => vec![8.0, 3.0, 1.0, 3.0],
            "longdashdotdot" => vec![8.0, 3.0, 1.0, 3.0, 1.0, 3.0],
            own => own.split(' ').filter_map(|v| v.parse().ok()).collect(),
        };
        let head = |side: &str| {
            let kind = match shape.of("stroke", &format!("{side}arrow"))?.as_str() {
                "block" => HeadKind::Triangle,
                "classic" => HeadKind::Stealth,
                "oval" => HeadKind::Oval,
                "diamond" => HeadKind::Diamond,
                "open" => HeadKind::Arrow,
                _ => return None,
            };
            let size = |what: &str| match shape.of("stroke", &format!("{side}arrow{what}")).as_deref() {
                Some("narrow" | "short") => 2.0,
                Some("wide" | "long") => 5.0,
                _ => 3.0,
            };
            Some(Head { kind, width: size("width"), length: size("length") })
        };
        let join = match shape.of("stroke", "joinstyle").as_deref() {
            Some("miter") => Some("miter"),
            Some("bevel") => Some("bevel"),
            None if matches!(shape.s.doc.local(shape.n), "rect" | "image") => Some("miter"),
            _ => None,
        };
        Line {
            fill: Some(Fill::Solid(self.clear(shape, "stroke", "opacity", color))),
            width: Some(width),
            dash,
            round: shape.of("stroke", "endcap").as_deref() == Some("round"),
            join,
            head: head("start"),
            tail: head("end"),
            ..Line::default()
        }
    }

    /// The same shape in one color, moved and bent as it says.
    fn shadow(&self, shape: &Shape, outline: &Outline, fill: &Fill, stroke: &Line, p: &Place) -> String {
        const AWAY: f64 = 2.0 * POINT;
        const GREY: Color = Color { rgb: [0.5; 3], a: 1.0 };
        let color = shape.of("shadow", "color").and_then(|c| self.color(&c, None)).unwrap_or(GREY);
        let color = Fill::Solid(self.clear(shape, "shadow", "opacity", color));
        let list = |name: &str| shape.of("shadow", name).unwrap_or_default().split(',').map(|v| v.trim().to_string()).collect::<Vec<_>>();
        let of = |list: &[String], i: usize, usual: f64, read: fn(&str) -> Option<f64>| list.get(i).filter(|v| !v.is_empty()).and_then(|v| read(v)).unwrap_or(usual);
        let (away, matrix, origin) = (list("offset"), list("matrix"), list("origin"));
        let bent = matrix.len() > 1;
        let usual = if bent { 0.0 } else { AWAY };
        let (x, y) = (of(&away, 0, usual, length), of(&away, 1, usual, length));
        let m = [of(&matrix, 0, 1.0, fraction), of(&matrix, 2, 0.0, fraction), of(&matrix, 1, 0.0, fraction), of(&matrix, 3, 1.0, fraction)];
        let (ox, oy) = (of(&origin, 0, 0.0, fraction), of(&origin, 1, 0.0, fraction));
        let mut css = format!(
            "transform-origin:{:.2}% {:.2}%;transform:matrix({:.4},{:.4},{:.4},{:.4},{},{})",
            (0.5 + ox) * 100.0, (0.5 + oy) * 100.0, m[0], m[1], m[2], m[3], px(x), px(y)
        );
        if p.flip_h || p.flip_v {
            css.push_str(&format!(" scale({},{})", if p.flip_h { -1 } else { 1 }, if p.flip_v { -1 } else { 1 }));
        }
        let line = Line { fill: stroke.fill.as_ref().map(|_| color.clone()), ..stroke.clone() };
        self.canvas.draw(outline, if matches!(fill, Fill::None) { &Fill::None } else { &color }, &line, p.w, p.h, &(css + ";"))
    }

    // Geometry.

    fn outline(&self, shape: &Shape, p: &Place, picture: bool) -> (Outline, Vec<Step>) {
        let (w, h) = (p.w, p.h);
        let d = shape.s.doc;
        let known = |name: &str| geometry::preset(name, w, h, None).unwrap_or(Outline { pieces: Vec::new(), text: [0.0, 0.0, w, h] });
        match d.local(shape.n) {
            "rect" | "image" => return (known("rect"), Vec::new()),
            "oval" => return (known("ellipse"), Vec::new()),
            "line" => return (known("line"), Vec::new()),
            // Nobody writes them any more.
            "polyline" | "arc" | "curve" => return (Outline { pieces: Vec::new(), text: [0.0, 0.0, w, h] }, Vec::new()),
            "roundrect" => {
                let round = shape.attr("arcsize").and_then(|v| fraction(&v)).unwrap_or(0.2).clamp(0.0, 0.5);
                let list = format!("<avLst><gd name=\"adj\" fmla=\"val {:.0}\"/></avLst>", round * 100_000.0);
                let adjusted = Doc::fragment(&list).ok().and_then(|l| geometry::preset("roundRect", w, h, Some((&l, l.root()?))));
                return (adjusted.unwrap_or_else(|| known("rect")), Vec::new());
            }
            _ => {}
        }
        let own = shape.attr("path").filter(|p| !p.trim().is_empty());
        let path = match own {
            Some(path) => path,
            None if picture => return (known("rect"), Vec::new()),
            None => {
                let name = shape.number().and_then(preset_of).unwrap_or("rect");
                return (known(name), if name == "rect" { plain(w, h) } else { Vec::new() });
            }
        };
        let kind = shape.kind;
        let size = |n: &str, usual: f64| {
            let v = shape.attr(n).or_else(|| kind.and_then(|(d, k)| d.plain(k, n).map(|v| v.into_owned()))).unwrap_or_default();
            let mut each = v.split(',').map(|v| v.trim().parse::<f64>().ok());
            (each.next().flatten().unwrap_or(usual), each.next().flatten().unwrap_or(usual))
        };
        let ((x, y), (mut cw, mut ch)) = (size("coordorigin", 0.0), size("coordsize", 1000.0));
        let adjusts = |v: Option<String>| v.unwrap_or_default().split(',').map(|v| v.trim().parse::<f64>().ok()).collect::<Vec<_>>();
        let mut adjust = adjusts(kind.and_then(|(d, k)| d.plain(k, "adj").map(|v| v.into_owned())));
        for (i, v) in adjusts(d.plain(shape.n, "adj").map(|v| v.into_owned())).into_iter().enumerate() {
            if i >= adjust.len() {
                adjust.push(v);
            } else if v.is_some() {
                adjust[i] = v;
            }
        }
        // Some shapes keep their proportions, and what is longer is only stretched at one point.
        let limit = child(d, shape.n, "path").and_then(|e| d.plain(e, "limo")).or_else(|| kind.and_then(|(d, k)| d.plain(child(d, k, "path")?, "limo")));
        let limit = limit.and_then(|v| v.split_once(',').and_then(|(a, b)| Some((a.trim().parse::<f64>().ok()?, b.trim().parse::<f64>().ok()?))));
        let (mut sx, mut sy) = (if cw == 0.0 { 1.0 } else { w / cw }, if ch == 0.0 { 1.0 } else { h / ch });
        let (limit, own) = (limit.filter(|_| sx > 0.0 && sy > 0.0), (cw, ch));
        if limit.is_some() {
            sx = sx.min(sy);
            sy = sx;
            (cw, ch) = (w / sx, h / sy);
        }
        let longer = |i: usize, v: f64| match limit {
            Some((lx, _)) if i.is_multiple_of(2) && v > lx => v + cw - own.0,
            Some((_, ly)) if !i.is_multiple_of(2) && v > ly => v + ch - own.1,
            _ => v,
        };
        let mut guides = Vec::new();
        let list = child(d, shape.n, "formulas").filter(|&f| d.elements(f).next().is_some()).map(|f| (d, f)).or_else(|| kind.and_then(|(d, k)| Some((d, child(d, k, "formulas")?))));
        for (d, f) in list.iter().flat_map(|(d, l)| d.elements(*l).map(move |f| (d, f))) {
            let v = formula(&d.plain(f, "eqn").unwrap_or_default(), &adjust, &guides, (cw, ch), p);
            guides.push(v);
        }
        let to = |(a, b): (f64, f64)| ((a - x) * sx, (b - y) * sy);
        // The faces of these two have shades that their path does not say. DrawingML has the same shapes with them.
        let shaded = match shape.number() {
            Some(16) => Some("cube"),
            Some(84) => Some("bevel"),
            _ => None,
        };
        if let (Some(name), Some(Some(first))) = (shaded, adjust.first()) {
            let list = format!("<avLst><gd name=\"adj\" fmla=\"val {:.0}\"/></avLst>", first / own.0 * 100_000.0);
            if let Some(found) = Doc::fragment(&list).ok().and_then(|l| geometry::preset(name, w, h, Some((&l, l.root()?)))) {
                return (found, Vec::new());
            }
        }
        let mut pieces = Vec::new();
        let mut all = Vec::new();
        for (steps, fill, stroke) in read_path(&path, &guides, &longer) {
            let steps = warp::moved(&steps, to);
            pieces.push(Piece { d: warp::data(&steps), fill: if fill { "norm" } else { "none" }.into(), stroke });
            all.extend(steps);
        }
        let room = child(d, shape.n, "path").and_then(|e| d.plain(e, "textboxrect")).map(|v| v.into_owned()).or_else(|| kind.and_then(|(d, k)| d.plain(child(d, k, "path")?, "textboxrect").map(|v| v.into_owned())));
        let room: Vec<f64> = room.iter().flat_map(|r| numbers(r.split(';').next().unwrap_or_default(), &guides, &longer)).collect();
        let text = match room[..] {
            [l, t, r, b] => {
                let ((l, t), (r, b)) = (to((l, t)), to((r, b)));
                [l, t, r, b]
            }
            _ => [0.0, 0.0, w, h],
        };
        (Outline { pieces, text }, all)
    }
}

/// The top and the bottom of a box, for WordArt whose type is lost.
fn plain(w: f64, h: f64) -> Vec<Step> {
    vec![Step::Move((0.0, 0.0)), Step::Line((w, 0.0)), Step::Move((0.0, h)), Step::Line((w, h))]
}

fn find_type<'t>(text: &'t str, id: &str) -> Option<&'t str> {
    if id.is_empty() {
        return None;
    }
    let at = text.match_indices("<v:shapetype ").find(|(i, _)| text[*i..].split('>').next().is_some_and(|tag| tag.contains(&format!("id=\"{id}\""))))?.0;
    Some(&text[at..at + text[at..].find("</v:shapetype>")? + "</v:shapetype>".len()])
}

/// The kinds that every program knows by their number, for the files that do not say what they are.
fn preset_of(number: u32) -> Option<&'static str> {
    Some(match number {
        1 | 75 | 136 | 202 => "rect",
        2 => "roundRect",
        3 => "ellipse",
        4 => "diamond",
        5 => "triangle",
        6 => "rtTriangle",
        7 => "parallelogram",
        9 => "hexagon",
        10 => "octagon",
        11 => "plus",
        12 => "star5",
        13 => "rightArrow",
        15 => "homePlate",
        16 => "cube",
        20 | 32 => "line",
        22 => "can",
        23 => "donut",
        33 => "bentConnector2",
        34 => "bentConnector3",
        38 => "curvedConnector3",
        55 => "chevron",
        56 => "pentagon",
        61 => "wedgeRectCallout",
        62 => "wedgeRoundRectCallout",
        63 => "wedgeEllipseCallout",
        66 => "leftArrow",
        67 => "downArrow",
        68 => "upArrow",
        69 => "leftRightArrow",
        70 => "upDownArrow",
        74 => "heart",
        87 => "leftBrace",
        88 => "rightBrace",
        109 => "flowChartProcess",
        110 => "flowChartDecision",
        114 => "flowChartDocument",
        116 => "flowChartTerminator",
        _ => return None,
    })
}

fn yes(v: &str) -> bool {
    matches!(v, "t" | "true" | "1" | "on")
}

fn styles(text: &str) -> HashMap<String, String> {
    text.split(';').filter_map(|p| p.split_once(':')).map(|(n, v)| (n.trim().to_lowercase(), v.trim().to_string())).collect()
}

/// EMU. Without a unit they are pixels.
fn length(text: &str) -> Option<f64> {
    let text = text.trim();
    let at = text.find(|c: char| c.is_ascii_alphabetic() || c == '%').unwrap_or(text.len());
    let by = match &text[at..] {
        "" | "px" => PX,
        "pt" => POINT,
        "in" => 72.0 * POINT,
        "cm" => 360_000.0,
        "mm" => 36_000.0,
        "pc" | "pi" => 12.0 * POINT,
        "emu" => 1.0,
        _ => return None,
    };
    Some(text[..at].trim().parse::<f64>().ok()? * by)
}

/// `.5`, `50%` or `32768f`.
fn fraction(text: &str) -> Option<f64> {
    let text = text.trim();
    if let Some(v) = text.strip_suffix('f') {
        return Some(v.parse::<f64>().ok()? / FD);
    }
    match text.strip_suffix('%') {
        Some(v) => Some(v.parse::<f64>().ok()? / 100.0),
        None => text.parse().ok(),
    }
}

fn named(name: &str) -> Option<Color> {
    Color::hex(match name.to_lowercase().as_str() {
        "black" | "windowtext" | "buttontext" | "infotext" | "menutext" | "captiontext" => "000000",
        "silver" | "scrollbar" | "inactiveborder" | "activeborder" => "C0C0C0",
        "gray" | "grey" | "graytext" | "buttonshadow" => "808080",
        "white" | "window" | "highlighttext" | "buttonhighlight" => "FFFFFF",
        "maroon" => "800000",
        "red" => "FF0000",
        "purple" => "800080",
        "fuchsia" | "magenta" => "FF00FF",
        "green" => "008000",
        "lime" => "00FF00",
        "olive" => "808000",
        "yellow" => "FFFF00",
        "navy" => "000080",
        "blue" => "0000FF",
        "teal" => "008080",
        "aqua" | "cyan" => "00FFFF",
        "orange" => "FFA500",
        "buttonface" | "threedface" | "menu" => "F0F0F0",
        "infobackground" => "FFFFE1",
        "highlight" => "0078D7",
        _ => return None,
    })
}

fn formula(text: &str, adjust: &[Option<f64>], guides: &[f64], (w, h): (f64, f64), p: &Place) -> f64 {
    let mut words = text.split_ascii_whitespace();
    let op = words.next().unwrap_or_default();
    let mut next = || {
        let Some(v) = words.next() else { return 0.0 };
        if let Some(i) = v.strip_prefix('#') {
            return i.parse::<usize>().ok().and_then(|i| adjust.get(i).copied().flatten()).unwrap_or(0.0);
        }
        if let Some(i) = v.strip_prefix('@') {
            return i.parse::<usize>().ok().and_then(|i| guides.get(i).copied()).unwrap_or(0.0);
        }
        match v {
            "width" => w,
            "height" => h,
            "xcenter" => w / 2.0,
            "ycenter" => h / 2.0,
            "pixelwidth" => p.w / PX,
            "pixelheight" => p.h / PX,
            "emuwidth" => p.w,
            "emuheight" => p.h,
            "emuwidth2" => p.w / 2.0,
            "emuheight2" => p.h / 2.0,
            "hasstroke" | "hasfill" | "lineDrawn" | "pixelLineWidth" | "pixellinewidth" => 1.0,
            _ => v.parse().unwrap_or(0.0),
        }
    };
    let (a, b, c) = (next(), next(), next());
    let turn = |v: f64| (v / FD).to_radians();
    let v = match op {
        "val" => a,
        "sum" => a + b - c,
        "prod" => a * b / if c == 0.0 { 1.0 } else { c },
        "mid" => (a + b) / 2.0,
        "abs" => a.abs(),
        "min" => a.min(b),
        "max" => a.max(b),
        "if" => {
            if a > 0.0 {
                b
            } else {
                c
            }
        }
        "mod" => (a * a + b * b + c * c).sqrt(),
        "atan2" => b.atan2(a).to_degrees() * FD,
        "sin" => a * turn(b).sin(),
        "cos" => a * turn(b).cos(),
        "tan" => a * turn(b).tan(),
        "cosatan2" => a * c.atan2(b).cos(),
        "sinatan2" => a * c.atan2(b).sin(),
        "sqrt" => a.max(0.0).sqrt(),
        "sumangle" => a + b * FD - c * FD,
        "ellipse" => c * (1.0 - (a / if b == 0.0 { 1.0 } else { b }).powi(2)).max(0.0).sqrt(),
        _ => 0.0,
    };
    if v.is_finite() { v } else { 0.0 }
}

/// The pieces of a path, whether each is filled, and whether it has a line.
fn read_path(text: &str, guides: &[f64], longer: &dyn Fn(usize, f64) -> f64) -> Vec<(Vec<Step>, bool, bool)> {
    let mut out = Vec::new();
    let (mut steps, mut fill, mut stroke) = (Vec::new(), true, true);
    let mut at = (0.0, 0.0);
    let mut begin = at;
    let mut rest = text.trim();
    while let Some(first) = rest.chars().next() {
        if !first.is_ascii_alphabetic() {
            // Something that is not known.
            rest = &rest[first.len_utf8()..];
            continue;
        }
        let two = rest.get(..2).filter(|t| matches!(*t, "nf" | "ns" | "ae" | "al" | "at" | "ar" | "wa" | "wr" | "qx" | "qy" | "qb" | "ha" | "hb" | "hc" | "hd" | "he" | "hf" | "hg" | "hh" | "hi"));
        let name = two.unwrap_or(&rest[..1]);
        rest = &rest[name.len()..];
        let end = rest.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(rest.len());
        // What is written, and not worked out, is where the shape would be without stretching.
        let each: &dyn Fn(usize, f64) -> f64 = if matches!(name, "ae" | "al") { &|_, v| v } else { longer };
        let v = numbers(&rest[..end], guides, each);
        rest = &rest[end..];
        let point = |i: usize| (v.get(i).copied().unwrap_or(0.0), v.get(i + 1).copied().unwrap_or(0.0));
        let from = |a: (f64, f64), b: (f64, f64)| (a.0 + b.0, a.1 + b.1);
        match name {
            "m" | "t" => {
                at = if name == "m" { point(0) } else { from(at, point(0)) };
                begin = at;
                steps.push(Step::Move(at));
            }
            "l" | "r" => {
                for i in (0..v.len().max(1)).step_by(2) {
                    at = if name == "l" { point(i) } else { from(at, point(i)) };
                    steps.push(Step::Line(at));
                }
            }
            "c" | "v" => {
                for i in (0..v.len()).step_by(6) {
                    let near = |p| if name == "c" { p } else { from(at, p) };
                    let (a, b, c) = (near(point(i)), near(point(i + 2)), near(point(i + 4)));
                    steps.push(Step::Curve(a, b, c));
                    at = c;
                }
            }
            "x" => {
                steps.push(Step::Close);
                at = begin;
            }
            "e" => {
                if !steps.is_empty() {
                    out.push((std::mem::take(&mut steps), fill, stroke));
                }
                (fill, stroke) = (true, true);
            }
            "nf" => fill = false,
            "ns" => stroke = false,
            "ae" | "al" => {
                for i in (0..v.len()).step_by(6) {
                    let ((cx, cy), (rx, ry), (start, sweep)) = (point(i), point(i + 2), point(i + 4));
                    // These angles go the other way.
                    at = arc(&mut steps, (cx, cy), (rx, ry), -start / FD, -sweep / FD, i == 0 && name == "al");
                }
            }
            "at" | "ar" | "wa" | "wr" => {
                for i in (0..v.len()).step_by(8) {
                    let ((l, t), (r, b), a, z) = (point(i), point(i + 2), point(i + 4), point(i + 6));
                    let (middle, radius) = (((l + r) / 2.0, (t + b) / 2.0), ((r - l).abs() / 2.0, (b - t).abs() / 2.0));
                    let turn = |p: (f64, f64)| ((p.1 - middle.1) / radius.1.max(1e-9)).atan2((p.0 - middle.0) / radius.0.max(1e-9)).to_degrees();
                    let mut sweep = (turn(z) - turn(a)).rem_euclid(360.0);
                    if name.starts_with('a') {
                        sweep -= 360.0;
                    }
                    if sweep.abs() < 1e-6 || (sweep.abs() - 360.0).abs() < 1e-6 {
                        sweep = if name.starts_with('a') { -360.0 } else { 360.0 };
                    }
                    at = arc(&mut steps, middle, radius, turn(a), sweep, i == 0 && name.ends_with('r'));
                }
            }
            "qx" | "qy" => {
                const K: f64 = 0.552_285;
                for (n, i) in (0..v.len()).step_by(2).enumerate() {
                    let to = point(i);
                    let flat = (name == "qx") == (n % 2 == 0);
                    let (dx, dy) = ((to.0 - at.0) * K, (to.1 - at.1) * K);
                    let (a, b) = if flat { ((at.0 + dx, at.1), (to.0, to.1 - dy)) } else { ((at.0, at.1 + dy), (to.0 - dx, to.1)) };
                    steps.push(Step::Curve(a, b, to));
                    at = to;
                }
            }
            "qb" => {
                // Points that pull, and at the end one where it goes.
                let n = v.len() / 2;
                for i in 0..n.saturating_sub(1) {
                    let pull = point(i * 2);
                    let next = point(i * 2 + 2);
                    let to = if i + 2 == n { next } else { ((pull.0 + next.0) / 2.0, (pull.1 + next.1) / 2.0) };
                    let near = |p: (f64, f64)| (p.0 + (pull.0 - p.0) * 2.0 / 3.0, p.1 + (pull.1 - p.1) * 2.0 / 3.0);
                    steps.push(Step::Curve(near(at), near(to), to));
                    at = to;
                }
            }
            _ => {}
        }
    }
    if !steps.is_empty() {
        out.push((steps, fill, stroke));
    }
    out
}

/// Numbers and guides one after another. What is missing between two commas is a zero.
fn numbers(text: &str, guides: &[f64], longer: &dyn Fn(usize, f64) -> f64) -> Vec<f64> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut empty = true;
    let put = |word: &mut String, out: &mut Vec<f64>| {
        if !word.is_empty() {
            out.push(word.strip_prefix('@').map_or_else(|| longer(out.len(), word.parse().unwrap_or(0.0)), |i| i.parse::<usize>().ok().and_then(|i| guides.get(i).copied()).unwrap_or(0.0)));
            word.clear();
        }
    };
    let text = text.trim();
    for c in text.chars() {
        match c {
            ',' => {
                put(&mut word, &mut out);
                if empty {
                    out.push(0.0);
                }
                empty = true;
            }
            c if c.is_whitespace() => put(&mut word, &mut out),
            c => {
                if c == '@' || c == '-' {
                    put(&mut word, &mut out);
                }
                word.push(c);
                empty = false;
            }
        }
    }
    put(&mut word, &mut out);
    if empty && !text.is_empty() {
        out.push(0.0);
    }
    out
}

/// Degrees, clockwise as it is seen.
fn arc(steps: &mut Vec<Step>, (cx, cy): (f64, f64), (rx, ry): (f64, f64), start: f64, sweep: f64, begins: bool) -> (f64, f64) {
    let at = |a: f64| (cx + rx * a.to_radians().cos(), cy + ry * a.to_radians().sin());
    let first = at(start);
    steps.push(if begins || steps.is_empty() { Step::Move(first) } else { Step::Line(first) });
    let n = (sweep.abs() / 45.0).ceil().clamp(1.0, 64.0);
    let one = sweep / n;
    let k = 4.0 / 3.0 * (one.to_radians() / 4.0).tan();
    for i in 0..n as u32 {
        let (a, b) = (start + one * f64::from(i), start + one * f64::from(i + 1));
        let (p, q) = (at(a), at(b));
        let along = |a: f64| (-rx * a.to_radians().sin() * k, ry * a.to_radians().cos() * k);
        let (u, v) = (along(a), along(b));
        steps.push(Step::Curve((p.0 + u.0, p.1 + u.1), (q.0 - v.0, q.1 - v.1), q));
    }
    at(start + sweep)
}
