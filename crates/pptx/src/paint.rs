//! The fill and the line of shapes: what they are with all that they inherit, changes to them, and which color a new one needs.

use drawing::canvas::{num, Canvas};
use drawing::color::Color;
use drawing::dom::path;
use drawing::paint::Fill;
use drawing::Src;
use serde::{Deserialize, Serialize};

use crate::deck::{a_prefix, child, Deck};
use crate::error::{Error, Result};
use crate::format::{color_of, color_xml, put};
use crate::para::{attribute, children, set_attribute};
use crate::render::Slide;
use crate::shapes::{self, placeholder, ShapeKey};
use crate::xml::{Doc, Id};

/// What to change. What is not said stays.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Coat {
    /// `none`, or a color as in [`crate::Letters`].
    pub fill: Option<String>,
    pub line: Option<String>,
    /// Points.
    pub width: Option<f64>,
    /// `solid`, `sysDot`, `sysDash`, `dash`, `lgDash` or `dashDot`.
    pub dash: Option<String>,
}

/// How a shape is painted. None is what is not one color, such as a gradient or a picture.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Painted {
    pub id: u32,
    pub nth: usize,
    /// It can be filled: lines and pictures cannot.
    pub fills: bool,
    pub fill: Option<String>,
    pub line: Option<String>,
    pub width: f64,
    pub dash: String,
}

const FILLS: &[&str] = &["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];
const DASHES: &[&str] = &["prstDash", "custDash"];
const SHAPE_ORDER: &[&[&str]] = &[&["xfrm"], &["custGeom", "prstGeom"], FILLS, &["ln"], &["effectLst", "effectDag"], &["scene3d"], &["sp3d"], &["extLst"]];
const LINE_ORDER: &[&[&str]] = &[FILLS, DASHES, &["round", "bevel", "miter"], &["headEnd"], &["tailEnd"], &["extLst"]];
const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NAMES: [&str; 7] = ["solid", "sysDot", "sysDash", "dash", "lgDash", "dashDot", "lgDashDot"];

fn raw(doc: &Doc, id: Id) -> String {
    doc.src[doc.span(id)].to_string()
}
/// What the filling among some children says.
fn said(children: &[(String, String)]) -> Option<Option<String>> {
    let (kind, xml) = children.iter().find(|c| FILLS.contains(&c.0.as_str()))?;
    Some(match kind.as_str() {
        "noFill" => Some("none".into()),
        "solidFill" => color_of(xml),
        _ => None,
    })
}

impl Coat {
    fn fill_xml(value: &str, a: &str) -> Result<String> {
        match value {
            "none" => Ok(format!("<{a}noFill/>")),
            color => Ok(format!("<{a}solidFill>{}</{a}solidFill>", color_xml(color, a).ok_or_else(|| Error::Invalid("not a color".into()))?)),
        }
    }

    /// `spPr` after the change. `bare`: no line is seen now.
    fn on(&self, props: &str, a: &str, fills: bool, bare: bool) -> Result<String> {
        let mut out = props.to_string();
        if let (Some(fill), true) = (&self.fill, fills) {
            out = put(&out, SHAPE_ORDER, FILLS, &Coat::fill_xml(fill, a)?);
        }
        if self.line.is_none() && self.width.is_none() && self.dash.is_none() {
            return Ok(out);
        }
        let old = children(&out).into_iter().find(|c| c.0 == "ln").map(|c| c.1);
        let mut line = old.unwrap_or_else(|| format!("<{a}ln/>"));
        // A line that is given a thickness is to be seen.
        let color = self.line.as_deref().or((bare && self.line.is_none()).then_some("tx1"));
        if let Some(color) = color {
            line = put(&line, LINE_ORDER, FILLS, &Coat::fill_xml(color, a)?);
        }
        if let Some(width) = self.width {
            line = set_attribute(&line, "w", Some(&((width.clamp(0.0, 1584.0) * 12_700.0).round() as i64).to_string()), a);
        }
        if let Some(dash) = &self.dash {
            let dash = NAMES.iter().find(|n| *n == dash).ok_or_else(|| Error::Invalid("not a dash".into()))?;
            line = put(&line, LINE_ORDER, DASHES, &format!("<{a}prstDash val=\"{dash}\"/>"));
        }
        Ok(put(&out, SHAPE_ORDER, &["ln"], &line))
    }
}

impl Slide<'_> {
    fn painted(&self, key: ShapeKey, node: Id) -> Painted {
        let line = self.line_of(node);
        let (s, n) = line[0];
        let kind = s.doc.local(n);
        let style = |name: &str| child(s.doc, n, "style").and_then(|st| child(s.doc, st, name));
        let props: Vec<(Src, Vec<(String, String)>)> = line.iter().filter_map(|(s, m)| Some((*s, children(&raw(s.doc, child(s.doc, *m, "spPr")?))))).collect();
        // The color of a reference is the one of the shape when the filling of the theme is only that color.
        let named = |r: Option<Id>, list: &str| -> Option<String> {
            let Some(r) = r else { return Some("none".into()) };
            let t = self.theme;
            let Some(at) = num(s, r, "idx").and_then(|i| (i as usize).checked_sub(1)) else { return Some("none".into()) };
            let list = path(t.doc, t.doc.root()?, &["themeElements", "fmtScheme", list])?;
            let own = t.doc.elements(list).nth(at)?;
            let fill = if t.doc.local(own) == "ln" { children(&raw(t.doc, own)).into_iter().find(|c| FILLS.contains(&c.0.as_str()))?.1 } else { raw(t.doc, own) };
            let (_, color) = children(&fill).into_iter().next().filter(|_| fill.contains("solidFill"))?;
            if attribute(&color, "val") == Some("phClr") { color_of(&raw(s.doc, r)) } else { color_of(&fill) }
        };
        let lines: Vec<String> = props.iter().filter_map(|(_, c)| c.iter().find(|c| c.0 == "ln").map(|c| c.1.clone())).collect();
        let of_theme = style("lnRef").and_then(|r| {
            let t = self.theme;
            let list = path(t.doc, t.doc.root()?, &["themeElements", "fmtScheme", "lnStyleLst"])?;
            Some(raw(t.doc, t.doc.elements(list).nth((num(s, r, "idx")? as usize).checked_sub(1)?)?))
        });
        let all = || lines.iter().chain(&of_theme);
        Painted {
            id: key.id,
            nth: key.nth,
            fills: kind == "sp",
            fill: if kind == "sp" { props.iter().find_map(|(_, c)| said(c)).unwrap_or_else(|| named(style("fillRef"), "fillStyleLst")) } else { Some("none".into()) },
            line: lines.iter().find_map(|l| said(&children(l))).unwrap_or_else(|| named(style("lnRef"), "lnStyleLst")),
            width: all().find_map(|l| attribute(l, "w")?.parse::<f64>().ok()).unwrap_or(9525.0) / 12_700.0,
            dash: all().find_map(|l| children(l).iter().find(|c| DASHES.contains(&c.0.as_str())).map(|c| attribute(&c.1, "val").unwrap_or("custom").to_string())).unwrap_or_else(|| "solid".into()),
        }
    }

    /// Everything that can be painted.
    pub(crate) fn all_painted(&self) -> Vec<Painted> {
        let doc = self.srcs[0].doc;
        shapes::list(&[doc]).iter().filter(|s| matches!(s.kind.as_str(), "sp" | "cxnSp" | "pic"))
            .filter_map(|s| Some(self.painted(s.key(), *shapes::copies(doc, s.key()).first()?))).collect()
    }

    /// The color that is seen at a place of the slide, before something is put there. None is a picture.
    fn under(&self, canvas: &Canvas, x: f64, y: f64) -> Option<Color> {
        let flat = |fill: Fill| match fill {
            Fill::Solid(c) if c.a > 0.5 => Some(Some(c)),
            Fill::Gradient { stops, .. } => Some(stops.get(stops.len() / 2).map(|s| s.1)),
            Fill::Image { .. } => Some(None),
            _ => None,
        };
        // From the front to the back: the slide, its layout and its master.
        for (i, s) in self.srcs.iter().enumerate() {
            let docs: Vec<&Doc> = if i == 0 { self.srcs.iter().map(|s| s.doc).collect() } else { vec![s.doc] };
            for shape in shapes::list(&docs).iter().rev() {
                let Some(place) = shape.place else { continue };
                let [left, top, right, bottom] = place.bounds();
                if !(left..=right).contains(&x) || !(top..=bottom).contains(&y) || !matches!(shape.kind.as_str(), "sp" | "pic") {
                    continue;
                }
                let Some(&node) = shapes::copies(s.doc, shape.key()).first() else { continue };
                // The places of a layout are not on the slide.
                if i > 0 && placeholder(s.doc, node).is_some() {
                    continue;
                }
                if shape.kind == "pic" {
                    return None;
                }
                let line = if i == 0 { self.line_of(node) } else { vec![(*s, node)] };
                let own = line.iter().find_map(|(s, m)| canvas.fill(*s, child(s.doc, *m, "spPr")?, None, &None));
                let fill = own.or_else(|| canvas.theme_fill(*s, child(s.doc, child(s.doc, node, "style")?, "fillRef")?));
                if let Some(color) = fill.and_then(flat) {
                    return color;
                }
            }
        }
        flat(self.background(canvas)).unwrap_or(Some(Color::WHITE))
    }
}

/// How far apart two colors are for the eyes, from 1 to 21, as the web measures it.
fn contrast(a: Color, b: Color) -> f64 {
    let light = |c: Color| c.rgb.iter().zip([0.2126, 0.7152, 0.0722]).map(|(v, by)| by * if *v <= 0.040_45 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }).sum::<f64>() + 0.05;
    let (a, b) = (light(a), light(b));
    a.max(b) / a.min(b)
}

/// The colors that something new has to have where it falls.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Fresh {
    pub fill: &'static str,
    /// Of the text inside.
    pub text: &'static str,
    /// Of a line, or of text without a shape.
    pub ink: &'static str,
    /// On a picture nobody knows, so it has an outline.
    pub outline: bool,
}

impl Deck {
    pub(crate) fn fresh_colors(&self, index: usize, x: f64, y: f64) -> Result<Fresh> {
        self.with_slide(index, Some(""), |slide, canvas| {
            let palette = canvas.palette();
            let under = slide.under(&canvas, x, y);
            let apart = |name: &str, from: Color| palette.named(name).map_or(0.0, |c| contrast(c, from));
            let pick = |names: &[&'static str], least: f64| {
                let Some(under) = under else { return names[0] };
                names.iter().copied().find(|n| apart(n, under) >= least).unwrap_or_else(|| {
                    names.iter().copied().max_by(|a, b| apart(a, under).total_cmp(&apart(b, under))).unwrap_or(names[0])
                })
            };
            let fill = pick(&["accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "bg1", "tx1"], 1.5);
            let inside = palette.named(fill).unwrap_or(Color::WHITE);
            let text = if apart("lt1", inside) >= 3.0 || apart("lt1", inside) >= apart("dk1", inside) { "lt1" } else { "dk1" };
            Ok(Fresh { fill, text, ink: pick(&["tx1", "bg1"], 3.0), outline: under.is_none() })
        })
    }

    /// Changes how some shapes are painted. A group is all that is in it.
    pub(crate) fn paint(&mut self, index: usize, keys: &[ShapeKey], coat: &Coat) -> Result<()> {
        let now = self.with_slide(index, Some(""), |slide, _| Ok(slide.all_painted()))?;
        let all = self.shapes(index)?;
        let mut wanted = Vec::new();
        for key in keys {
            let at = all.iter().position(|s| s.key() == *key).ok_or_else(|| Error::Invalid("that shape is not there any more".into()))?;
            let inside = all[at + 1..].iter().take_while(|s| s.depth > all[at].depth).count();
            wanted.extend(all[at..=at + inside].iter().map(|s| s.key()));
        }
        for shape in now.iter().filter(|p| wanted.contains(&ShapeKey { id: p.id, nth: p.nth })) {
            let bare = shape.line.as_deref() == Some("none");
            self.edit_shape(index, ShapeKey { id: shape.id, nth: shape.nth }, |doc, patch, node| {
                let Some(props) = child(doc, node, "spPr") else { return Ok(()) };
                let (a, old) = (a_prefix(doc), raw(doc, props));
                let mut new = coat.on(&old, &a, shape.fills, bare)?;
                if new == old {
                    return Ok(());
                }
                if !doc.root_decls().iter().any(|(_, u)| crate::ns::classify(u) == crate::ns::Ns::A) && attribute(&old, "xmlns:a").is_none() {
                    new = set_attribute(&new, "xmlns:a", Some(A), &a);
                }
                patch.replace(doc.span(props), new);
                if coat.fill.is_some() && doc.plain(node, "useBgFill").is_some() {
                    patch.set_attr(node, "useBgFill", "0");
                }
                Ok(())
            })?;
        }
        Ok(())
    }
}
