//! What a person does with the shapes of a slide: placing, stacking, grouping, adding and removing.
//! Every edit is a patch of the slide, and of the few parts that repeat what it says.

use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

use serde::{Deserialize, Serialize};

use crate::clip::{looks, renumbered};
use crate::deck::{a_prefix, child, parse, path, qualified, Deck};
use crate::error::{Error, Result};
use crate::geometry;
use crate::ns::{rel_kind, Ns};
use crate::package::rels_path;
use crate::shapes::{self, flag, pair, Local, Place, Shape, ShapeKey, Space};
use crate::xml::{escape_attr, Doc, Id, Patch};

/// How far the upright box of a shape goes, in EMU of the slide, and what it turns, in degrees.
/// Distances and not places, so that two in a row add up whoever arrives first.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shift {
    pub id: u32,
    pub nth: usize,
    pub dx: i64,
    pub dy: i64,
    pub dw: i64,
    pub dh: i64,
    pub turn: f64,
    pub flip_h: Option<bool>,
    pub flip_v: Option<bool>,
}

impl Shift {
    pub fn key(&self) -> ShapeKey {
        ShapeKey { id: self.id, nth: self.nth }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Stack {
    Front,
    Back,
    Forward,
    Backward,
}

/// The shapes that can be drawn, by their preset, and how they are called in the file.
const GALLERY: &[(&str, [&str; 2])] = &[
    ("rect", ["Rectángulo", "Rectangle"]),
    ("roundRect", ["Rectángulo redondeado", "Rounded rectangle"]),
    ("snip1Rect", ["Rectángulo con esquina cortada", "Snipped rectangle"]),
    ("round2SameRect", ["Rectángulo redondeado arriba", "Rectangle with round top"]),
    ("ellipse", ["Elipse", "Ellipse"]),
    ("triangle", ["Triángulo", "Triangle"]),
    ("rtTriangle", ["Triángulo rectángulo", "Right triangle"]),
    ("parallelogram", ["Paralelogramo", "Parallelogram"]),
    ("trapezoid", ["Trapecio", "Trapezoid"]),
    ("diamond", ["Rombo", "Diamond"]),
    ("pentagon", ["Pentágono", "Pentagon"]),
    ("hexagon", ["Hexágono", "Hexagon"]),
    ("octagon", ["Octágono", "Octagon"]),
    ("plus", ["Cruz", "Cross"]),
    ("donut", ["Anillo", "Ring"]),
    ("can", ["Cilindro", "Cylinder"]),
    ("cube", ["Cubo", "Cube"]),
    ("cloud", ["Nube", "Cloud"]),
    ("heart", ["Corazón", "Heart"]),
    ("rightArrow", ["Flecha derecha", "Right arrow"]),
    ("leftArrow", ["Flecha izquierda", "Left arrow"]),
    ("upArrow", ["Flecha arriba", "Up arrow"]),
    ("downArrow", ["Flecha abajo", "Down arrow"]),
    ("leftRightArrow", ["Flecha doble horizontal", "Left-right arrow"]),
    ("upDownArrow", ["Flecha doble vertical", "Up-down arrow"]),
    ("homePlate", ["Flecha de bloque", "Arrow block"]),
    ("chevron", ["Cheurón", "Chevron"]),
    ("flowChartProcess", ["Proceso", "Process"]),
    ("flowChartDecision", ["Decisión", "Decision"]),
    ("flowChartTerminator", ["Inicio o fin", "Start or end"]),
    ("flowChartInputOutput", ["Datos", "Data"]),
    ("flowChartDocument", ["Documento", "Document"]),
    ("flowChartMagneticDisk", ["Base de datos", "Database"]),
    ("wedgeRectCallout", ["Bocadillo rectangular", "Rectangular callout"]),
    ("wedgeRoundRectCallout", ["Bocadillo redondeado", "Rounded callout"]),
    ("wedgeEllipseCallout", ["Bocadillo ovalado", "Oval callout"]),
    ("cloudCallout", ["Bocadillo de pensamiento", "Thought bubble"]),
    ("star4", ["Estrella de 4 puntas", "4-point star"]),
    ("star5", ["Estrella de 5 puntas", "5-point star"]),
    ("star8", ["Estrella de 8 puntas", "8-point star"]),
    ("irregularSeal1", ["Explosión", "Explosion"]),
];
pub fn gallery() -> impl Iterator<Item = &'static str> {
    GALLERY.iter().map(|g| g.0)
}

/// How a shape of the gallery is drawn at a size, for its button.
pub fn outline(name: &str, w: f64, h: f64) -> Option<Vec<geometry::Piece>> {
    GALLERY.iter().find(|g| g.0 == name)?;
    Some(geometry::preset(name, w, h, None)?.pieces)
}

/// The way of a line from an end to the other.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Route {
    #[default]
    Straight,
    Elbow,
    Curve,
}

/// A shape, and the number of the place of its outline where a connector joins it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct To {
    pub id: u32,
    pub nth: usize,
    pub site: usize,
}

/// An end of a line: a point of the slide, in EMU, and what it is joined to.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct End {
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub to: Option<To>,
}

/// A shape as the canvas needs it. Numbers in EMU of the slide.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeView {
    pub id: u32,
    pub nth: usize,
    pub name: String,
    pub kind: String,
    pub depth: usize,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub rot: f64,
    pub flip_h: bool,
    pub flip_v: bool,
    pub placeholder: Option<String>,
    /// A placeholder waiting for its text, and what its layout asks for when it says something.
    pub empty: Option<String>,
    /// Two ends and nothing in between.
    pub line: bool,
    pub resizes: bool,
    pub turns: bool,
    pub groups: bool,
    pub copies: bool,
    pub writes: bool,
    /// Where a connector can join it.
    pub sites: Vec<[f64; 2]>,
    /// What the ends of a connector are joined to.
    pub joins: [Option<To>; 2],
}

fn invalid<T>(why: &str) -> Result<T> {
    Err(Error::Invalid(why.into()))
}

/// The text of a slide is in these, and the script when it has one.
pub(crate) fn holds_script(shape: &Shape) -> bool {
    let text = |k: &str| matches!(k, "title" | "ctrTitle" | "subTitle" | "body" | "obj");
    shape.depth == 0 && shape.placeholder.as_ref().is_some_and(|p| text(&p.0))
}

/// An empty place for a picture.
fn waits_picture(shape: &Shape) -> bool {
    shape.depth == 0 && shape.placeholder.as_ref().is_some_and(|p| matches!(p.0.as_str(), "pic" | "clipArt"))
}

fn round(v: f64) -> i64 {
    v.round() as i64
}

fn slot(doc: &Doc, n: Id) -> bool {
    shapes::is_shape(doc, n) || doc.is(n, Ns::Mc, "AlternateContent")
}

/// The element that takes the place of a shape among its siblings: itself, or the choice it is in.
pub(crate) fn outer(doc: &Doc, node: Id) -> Id {
    let mut at = node;
    loop {
        let up = doc.parent(at);
        let choice = ["Choice", "Fallback", "AlternateContent"].iter().any(|n| doc.is(up, Ns::Mc, n));
        if !choice {
            return at;
        }
        at = up;
    }
}

/// Shapes directly inside, in every branch.
fn inside(doc: &Doc, parent: Id) -> Vec<Id> {
    let mut out = Vec::new();
    for n in doc.elements(parent) {
        if shapes::is_shape(doc, n) {
            out.push(n);
        } else if ["AlternateContent", "Choice", "Fallback"].iter().any(|c| doc.is(n, Ns::Mc, c)) {
            out.extend(inside(doc, n));
        }
    }
    out
}

fn tree_of(doc: &Doc) -> Result<Id> {
    doc.root().and_then(|r| path(doc, r, &["cSld", "spTree"])).ok_or_else(|| Error::Invalid("a slide without shapes".into()))
}

fn p_prefix(doc: &Doc) -> String {
    qualified(doc, doc.root().unwrap_or(0)).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"))
}

/// The declaration a new element needs when the part does not make it at its root.
fn decl(doc: &Doc) -> &'static str {
    if doc.root_decls().iter().any(|(_, u)| crate::ns::classify(u) == Ns::A) {
        ""
    } else {
        " xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\""
    }
}

fn next_id(doc: &Doc) -> u32 {
    let ids = doc.descendants(0).filter(|&n| doc.is_element(n) && doc.local(n) == "cNvPr").filter_map(|n| doc.plain(n, "id")?.parse::<u32>().ok());
    ids.max().unwrap_or(1).saturating_add(1)
}

/// Where the value of an attribute is in the source.
pub(crate) fn value_at(doc: &Doc, node: Id, name: &str) -> Option<Range<usize>> {
    let start = doc.span(node).start;
    let tag = &doc.src[start..doc.span(node).end];
    let tag = &tag[..tag.find('>')?];
    let at = [" ", "\n", "\t"].iter().find_map(|gap| tag.find(&format!("{gap}{name}=")))? + name.len() + 2;
    let quote = tag[at..].chars().next()?;
    let end = tag[at + 1..].find(quote)?;
    Some(start + at + 1..start + at + 1 + end)
}

/// A piece of the source with some of its ranges written again.
pub(crate) fn piece(doc: &Doc, range: Range<usize>, mut edits: Vec<(Range<usize>, String)>) -> String {
    edits.sort_by_key(|(r, _)| (r.start, r.end));
    let mut out = String::new();
    let mut at = range.start;
    for (r, with) in edits.iter().filter(|(r, _)| r.start >= range.start && r.end <= range.end) {
        if r.start >= at {
            out.push_str(&doc.src[at..r.start]);
            out.push_str(with);
            at = r.end;
        }
    }
    out.push_str(&doc.src[at..range.end]);
    out
}

pub(crate) fn xfrm_xml(a: &str, l: &Local) -> String {
    let mut attrs = String::new();
    let rot = (l.rot * 60_000.0).round().rem_euclid(21_600_000.0);
    if rot != 0.0 {
        attrs.push_str(&format!(" rot=\"{rot}\""));
    }
    for (on, name) in [(l.flip_h, "flipH"), (l.flip_v, "flipV")] {
        if on {
            attrs.push_str(&format!(" {name}=\"1\""));
        }
    }
    let (x, y, w, h) = (round(l.x), round(l.y), round(l.w), round(l.h));
    format!("<{a}xfrm{attrs}><{a}off x=\"{x}\" y=\"{y}\"/><{a}ext cx=\"{w}\" cy=\"{h}\"/></{a}xfrm>")
}

/// Puts the numbers in an `xfrm`, touching only the ones that change.
fn set_xfrm(doc: &Doc, patch: &mut Patch, xfrm: Id, l: &Local) {
    let mut set = |node: Id, name: &str, new: i64| {
        let old = doc.plain(node, name).and_then(|v| v.parse::<f64>().ok());
        if old.unwrap_or(0.0) != new as f64 {
            patch.set_attr(node, name, &new.to_string());
        }
    };
    set(xfrm, "rot", (l.rot * 60_000.0).round().rem_euclid(21_600_000.0) as i64);
    for (tag, x, y, a, b) in [("off", "x", "y", l.x, l.y), ("ext", "cx", "cy", l.w, l.h)] {
        if let Some(e) = child(doc, xfrm, tag) {
            set(e, x, round(a));
            set(e, y, round(b));
        }
    }
    for (name, on) in [("flipH", l.flip_h), ("flipV", l.flip_v)] {
        if flag(doc, xfrm, name) != on {
            patch.set_attr(xfrm, name, if on { "1" } else { "0" });
        }
    }
}

/// The columns and rows of a table are its size.
fn stretch_table(doc: &Doc, patch: &mut Patch, frame: Id, by: (f64, f64)) {
    let Some(tbl) = path(doc, frame, &["graphic", "graphicData", "tbl"]) else { return };
    let mut scale = |node: Id, name: &str, by: f64| {
        if let Some(v) = doc.plain(node, name).and_then(|v| v.parse::<f64>().ok()) {
            patch.set_attr(node, name, &round(v * by).to_string());
        }
    };
    for c in child(doc, tbl, "tblGrid").into_iter().flat_map(|g| doc.elements(g).collect::<Vec<_>>()) {
        scale(c, "w", by.0);
    }
    for r in doc.elements(tbl).filter(|&r| doc.local(r) == "tr") {
        scale(r, "h", by.1);
    }
}

/// The two ends of a line on the slide, the first one first.
fn ends_of(p: &Place) -> [(f64, f64); 2] {
    let (x, y) = (if p.flip_h { p.w } else { -p.w } / 2.0, if p.flip_v { p.h } else { -p.h } / 2.0);
    [p.turned(x, y), p.turned(-x, -y)]
}

/// The place of a line between two points. Its turn stays, so a bent one bends the same way.
fn between(p: &Place, a: (f64, f64), b: (f64, f64)) -> Place {
    let (cx, cy) = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
    let (sin, cos) = p.rot.to_radians().sin_cos();
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let (ux, uy) = (dx * cos + dy * sin, dy * cos - dx * sin);
    let clean = |v: f64| if v.abs() < 0.5 { 0.0 } else { v };
    let (ux, uy) = (clean(ux), clean(uy));
    let mut out = *p;
    (out.w, out.h) = (ux.abs(), uy.abs());
    (out.x, out.y) = (cx - out.w / 2.0, cy - out.h / 2.0);
    (out.flip_h, out.flip_v) = (ux < 0.0, uy < 0.0);
    out
}

/// Takes the shapes out of the animations, and the ones that are left with nothing.
fn forget_timing(doc: &Doc, patch: &mut Patch, ids: &BTreeSet<String>) {
    forget_targets(doc, patch, |t| doc.plain(t, "spid").is_some_and(|v| ids.contains(v.as_ref())), ids);
}

/// The same for some of the targets. `ids`: shapes that are left without any.
pub(crate) fn forget_targets(doc: &Doc, patch: &mut Patch, of: impl Fn(Id) -> bool, ids: &BTreeSet<String>) {
    let named = |n: Id| doc.plain(n, "spid").is_some_and(|v| ids.contains(v.as_ref()));
    for timing in doc.descendants(0).filter(|&n| doc.is_element(n) && doc.local(n) == "timing") {
        let mut dead: BTreeSet<Id> = BTreeSet::new();
        for t in doc.descendants(timing).filter(|&n| doc.is_element(n) && doc.local(n) == "spTgt" && of(n)) {
            // The effect it is of, or the media it plays, or what its click starts.
            let mut at = doc.parent(t);
            let mut last = None;
            while at != timing {
                let ctn = child(doc, at, "cTn");
                match doc.local(at) {
                    "video" | "audio" => {
                        last = Some(at);
                        break;
                    }
                    "seq" if ctn.is_none_or(|c| doc.plain(c, "nodeType").as_deref() != Some("mainSeq")) => {
                        last = Some(at);
                        break;
                    }
                    "par" => {
                        last = last.or(Some(at));
                        if ctn.is_some_and(|c| doc.plain(c, "presetClass").is_some()) {
                            last = Some(at);
                            break;
                        }
                    }
                    _ => {}
                }
                at = doc.parent(at);
            }
            dead.extend(last);
        }
        if dead.is_empty() {
            continue;
        }
        // Whatever holds nothing else goes with them.
        let mut whole = false;
        loop {
            let empty = dead.iter().map(|&d| doc.parent(d)).find(|&list| {
                doc.local(list) == "childTnLst" && !dead.contains(&doc.parent(doc.parent(list))) && doc.elements(list).all(|c| dead.contains(&c))
            });
            let Some(list) = empty else { break };
            let ctn = doc.parent(list);
            if doc.plain(ctn, "nodeType").as_deref() == Some("tmRoot") {
                whole = true;
                break;
            }
            dead.insert(doc.parent(ctn));
        }
        if whole {
            // Inside of a choice something has to stay.
            if ["Choice", "Fallback"].iter().any(|n| doc.is(doc.parent(timing), Ns::Mc, n)) {
                patch.set_inner(timing, "");
            } else {
                patch.remove(timing);
            }
            continue;
        }
        dead.iter().for_each(|&d| patch.remove(d));
        for list in doc.elements(timing).filter(|&n| doc.local(n) == "bldLst") {
            let gone: Vec<Id> = doc.elements(list).filter(|&b| named(b)).collect();
            if gone.len() == doc.elements(list).count() {
                patch.remove(list);
            } else {
                gone.into_iter().for_each(|b| patch.remove(b));
            }
        }
    }
}

impl Deck {
    pub(crate) fn listed(&self, index: usize, key: ShapeKey) -> Result<Shape> {
        self.shapes(index)?.into_iter().find(|s| s.key() == key).ok_or_else(|| Error::Invalid(format!("no shape {}", key.id)))
    }

    /// The shapes of a slide that are drawn, from back to front.
    pub fn shape_views(&self, index: usize) -> Result<Vec<ShapeView>> {
        let (_, part) = self.slide(index)?;
        let texts = self.chain_texts(&self.chain(&part))?;
        let docs = texts.iter().map(|t| parse(&part, t)).collect::<Result<Vec<_>>>()?;
        let docs: Vec<&Doc> = docs.iter().collect();
        let doc = docs[0];
        let scripted = self.has_tag(crate::template::TAG);
        let mut out = Vec::new();
        for s in shapes::list(&docs) {
            let Some(p) = s.place else { continue };
            let Some(&node) = shapes::copies(doc, s.key()).first() else { continue };
            if doc.elements(node).find(|&c| doc.local(c).starts_with("nv")).and_then(|v| child(doc, v, "cNvPr")).is_some_and(|c| flag(doc, c, "hidden")) {
                continue;
            }
            let line = shapes::lineage(&docs, node);
            let preset = line.iter().find_map(|&(i, m)| {
                let g = path(docs[i], m, &["spPr", "prstGeom"])?;
                Some((docs[i].plain(g, "prst")?.into_owned(), docs[i], child(docs[i], g, "avLst")))
            });
            let name = preset.as_ref().map_or("rect", |g| g.0.as_str());
            let straight = s.kind == "cxnSp" || (s.kind == "sp" && name == "line");
            let written = s.text.as_deref().is_some_and(|t| !t.trim().is_empty());
            let empty = (s.kind == "sp" && (holds_script(&s) || waits_picture(&s)) && !written).then(|| {
                let asks = line.iter().any(|&(i, m)| {
                    let ph = doc_ph(docs[i], m);
                    i < 2 && ph.is_some_and(|ph| flag(docs[i], ph, "hasCustomPrompt"))
                });
                let layout = line.iter().find(|l| l.0 == 1 && asks);
                layout.and_then(|&(i, m)| Some(crate::text::plain(docs[i], child(docs[i], m, "txBody")?))).unwrap_or_default()
            });
            let sites = if straight || s.kind == "grpSp" {
                Vec::new()
            } else {
                let adjust = preset.as_ref().and_then(|g| Some((g.1, g.2?)));
                let all = geometry::sites(name, p.w, p.h, adjust).unwrap_or_default();
                let mirror = |(x, y): (f64, f64)| {
                    let (x, y) = (x - p.w / 2.0, y - p.h / 2.0);
                    let (x, y) = p.turned(if p.flip_h { -x } else { x }, if p.flip_v { -y } else { y });
                    [x, y]
                };
                all.into_iter().map(mirror).collect()
            };
            let frame = doc.local(node) == "graphicFrame";
            // An embedded object is written twice, and one of them is in a part for old programs.
            let owns = doc.descendants(node).any(|n| doc.is_element(n) && matches!(doc.local(n), "oleObj" | "control"));
            out.push(ShapeView {
                id: s.id,
                nth: s.nth,
                name: s.name,
                depth: s.depth,
                x: p.x,
                y: p.y,
                w: p.w,
                h: p.h,
                rot: p.rot,
                flip_h: p.flip_h,
                flip_v: p.flip_v,
                empty,
                line: straight,
                resizes: s.kind != "diagram",
                turns: !frame && s.kind != "contentPart",
                groups: (s.placeholder.is_none() || s.kind == "pic") && s.kind != "table",
                copies: !owns,
                writes: s.kind == "sp" && !straight || s.kind == "table" && !(scripted && crate::lines::is_script_table(doc, node)),
                placeholder: s.placeholder.map(|p| p.0),
                joins: joins(doc, node).map(|j| j.map(|(id, site)| To { id, nth: 0, site })),
                kind: s.kind,
                sites,
            });
        }
        Ok(out)
    }

    /// Pictures that fill a place of the layout become loose ones, and look the same where they are.
    /// A place holds one picture, and none of it can be in a group.
    fn free_pictures(&mut self, index: usize, keys: &[ShapeKey]) -> Result<()> {
        let (_, part) = self.slide(index)?;
        let texts = self.chain_texts(&self.chain(&part))?;
        let docs = texts.iter().map(|t| parse(&part, t)).collect::<Result<Vec<_>>>()?;
        let docs: Vec<&Doc> = docs.iter().collect();
        let doc = docs[0];
        let mut patch = Patch::new(doc);
        for s in shapes::list(&docs).into_iter().filter(|s| keys.contains(&s.key()) && s.kind == "pic" && s.placeholder.is_some()) {
            let Some(p) = s.place else { continue };
            for node in shapes::copies(doc, s.key()) {
                let (Some(ph), Some(own)) = (doc_ph(doc, node), child(doc, node, "spPr")) else { continue };
                patch.remove(ph);
                if let Some(locks) = path(doc, node, &["nvPicPr", "cNvPicPr", "picLocks"]) {
                    patch.set_attr(locks, "noGrp", "0");
                }
                patch.set_inner(own, &looks(&docs, &shapes::lineage(&docs, node), own, &p));
            }
        }
        if patch.is_empty() {
            return Ok(());
        }
        let out = patch.finish();
        self.put(&part, out)
    }

    /// Edits the slide with the nodes of some shapes, twins included. Those of a shape come together.
    fn edit_shapes(&mut self, index: usize, keys: &[ShapeKey], edit: impl FnOnce(&Doc, &mut Patch, &[Vec<Id>]) -> Result<()>) -> Result<()> {
        let (_, part) = self.slide(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let nodes: Vec<Vec<Id>> = keys.iter().map(|&k| shapes::copies(&doc, k)).collect();
        if keys.is_empty() || nodes.iter().any(Vec::is_empty) {
            return invalid("that shape is not on the slide");
        }
        let mut patch = Patch::new(&doc);
        edit(&doc, &mut patch, &nodes)?;
        if patch.is_empty() {
            return Ok(());
        }
        let out = patch.finish();
        self.put(&part, out)
    }

    /// Moves, resizes and turns shapes. Groups follow what they hold, and connectors what they join.
    pub fn arrange(&mut self, index: usize, shifts: &[Shift]) -> Result<()> {
        self.whole(|deck| {
            for s in shifts {
                let p = deck.listed(index, s.key())?.place.ok_or_else(|| Error::Invalid("the shape has no position".into()))?;
                let mut to = p;
                to.x += s.dx as f64;
                to.y += s.dy as f64;
                to.w = (p.w + s.dw as f64).max(0.0);
                to.h = (p.h + s.dh as f64).max(0.0);
                to.rot = (p.rot + s.turn).rem_euclid(360.0);
                to.flip_h = s.flip_h.unwrap_or(p.flip_h);
                to.flip_v = s.flip_v.unwrap_or(p.flip_v);
                deck.put_at(index, s.key(), &p, &to)?;
            }
            let moved: Vec<ShapeKey> = shifts.iter().map(Shift::key).collect();
            deck.follow(index, &moved)?;
            deck.fit_groups(index, &moved)
        })
    }

    /// Writes the place of one shape.
    pub(crate) fn put_at(&mut self, index: usize, key: ShapeKey, from: &Place, to: &Place) -> Result<()> {
        if from == to {
            return Ok(());
        }
        let local = to.local();
        self.place_legacy(index, key, [to.x, to.y, to.w, to.h])?;
        self.edit_shape(index, key, |doc, patch, node| {
            let frame = doc.local(node) == "graphicFrame";
            if frame && to.rot != from.rot {
                return invalid("this cannot be turned");
            }
            // An embedded object repeats its place in the picture inside it.
            let inner = doc.descendants(node).filter(|&n| frame && doc.is_element(n) && doc.local(n) == "pic");
            let all: Vec<Id> = std::iter::once(node).chain(inner).filter_map(|n| shapes::xfrm(doc, n)).collect();
            all.iter().for_each(|&x| set_xfrm(doc, patch, x, &local));
            if frame && (from.w != to.w || from.h != to.h) && from.w > 0.0 && from.h > 0.0 {
                stretch_table(doc, patch, node, (to.w / from.w, to.h / from.h));
            }
            if !all.is_empty() {
                return Ok(());
            }
            // An inherited position becomes the shape's own, size included.
            let holder = shapes::xfrm_holder(doc, node).ok_or_else(|| Error::Invalid("the shape cannot be moved".into()))?;
            let xml = crate::deck::bind(doc, xfrm_xml(&a_prefix(doc), &local));
            if doc.self_closed(holder) {
                patch.set_inner(holder, &xml);
            } else {
                let at = doc.inner(holder).start;
                patch.replace(at..at, xml);
            }
            Ok(())
        })
    }

    /// Groups around some shapes take the size of what they hold, from the inside out.
    fn fit_groups(&mut self, index: usize, keys: &[ShapeKey]) -> Result<()> {
        let list = self.shapes(index)?;
        let mut groups: Vec<(usize, ShapeKey)> = Vec::new();
        for (i, s) in list.iter().enumerate().filter(|(_, s)| s.depth > 0 && keys.contains(&s.key())) {
            let mut depth = s.depth;
            for g in list[..i].iter().rev().filter(|g| g.kind == "grpSp") {
                if g.depth < depth {
                    depth = g.depth;
                    if !groups.contains(&(g.depth, g.key())) {
                        groups.push((g.depth, g.key()));
                    }
                }
            }
        }
        groups.sort_by_key(|g| std::cmp::Reverse(g.0));
        groups.into_iter().try_for_each(|(_, key)| self.fit_group(index, key))
    }

    fn fit_group(&mut self, index: usize, key: ShapeKey) -> Result<()> {
        // On the slide and not in the group around it, where a turn and a stretch do not add up.
        let Some(p) = self.listed(index, key)?.place else { return Ok(()) };
        self.edit_shape(index, key, |doc, patch, node| {
            let Some(x) = shapes::xfrm(doc, node) else { return Ok(()) };
            let Some(b) = around(doc, &inside(doc, node)) else { return Ok(()) };
            let (w, h) = (b[2] - b[0], b[3] - b[1]);
            let (chx, chy) = pair(doc, x, "chOff", "x", "y").unwrap_or((0.0, 0.0));
            let (chw, chh) = pair(doc, x, "chExt", "cx", "cy").unwrap_or((w, h));
            if [chx - b[0], chy - b[1], chw - w, chh - h].iter().all(|d| d.abs() < 1.0) {
                return Ok(());
            }
            let over = |a: f64, b: f64| if b == 0.0 { 1.0 } else { a / b };
            let mut to = p;
            (to.w, to.h) = (w * over(p.w, chw), h * over(p.h, chh));
            let (cx, cy) = shapes::group_space(doc, node, p.space()).apply(b[0] + w / 2.0, b[1] + h / 2.0);
            (to.x, to.y) = (cx - to.w / 2.0, cy - to.h / 2.0);
            set_xfrm(doc, patch, x, &to.local());
            for (tag, names, v) in [("chOff", ["x", "y"], [b[0], b[1]]), ("chExt", ["cx", "cy"], [w, h])] {
                if let Some(e) = child(doc, x, tag) {
                    names.iter().zip(v).for_each(|(n, v)| patch.set_attr(e, n, &round(v).to_string()));
                }
            }
            Ok(())
        })
    }

    /// Connectors go where the shapes they join went. One moved by itself lets go of them.
    fn follow(&mut self, index: usize, moved: &[ShapeKey]) -> Result<()> {
        let list = self.shapes(index)?;
        let mut all: Vec<ShapeKey> = Vec::new();
        let mut within = None;
        for s in &list {
            if within.is_some_and(|d| s.depth <= d) {
                within = None;
            }
            if within.is_some() || moved.contains(&s.key()) {
                all.push(s.key());
                if within.is_none() && s.kind == "grpSp" {
                    within = Some(s.depth);
                }
            }
        }
        let (_, part) = self.slide(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        if !text.contains("Cxn ") {
            return Ok(());
        }
        let mut todo = Vec::new();
        for s in list.iter().filter(|s| s.kind == "cxnSp") {
            let (Some(place), Some(&node)) = (s.place, shapes::copies(&doc, s.key()).first()) else { continue };
            let joins = joins(&doc, node);
            if joins.iter().all(Option::is_none) {
                continue;
            }
            let moves = |j: &Option<(u32, usize)>| j.is_some_and(|j| all.iter().any(|k| k.id == j.0));
            let held = joins.iter().any(moves);
            if held {
                todo.push((s.key(), place, joins, joins.each_ref().map(moves)));
            } else if moved.contains(&s.key()) {
                todo.push((s.key(), place, [None; 2], [false; 2]));
            }
        }
        if todo.is_empty() {
            return Ok(());
        }
        let views = self.shape_views(index)?;
        for (key, place, joins, moves) in todo {
            if joins.iter().all(Option::is_none) {
                self.join(index, key, [None; 2])?;
                continue;
            }
            let mut ends = ends_of(&place);
            for i in 0..2 {
                let site = joins[i].filter(|_| moves[i]).and_then(|(id, site)| views.iter().find(|v| v.id == id)?.sites.get(site).copied());
                if let Some([x, y]) = site {
                    ends[i] = (x, y);
                }
            }
            self.put_at(index, key, &place, &between(&place, ends[0], ends[1]))?;
        }
        Ok(())
    }

    /// Says what the ends of a connector are joined to.
    fn join(&mut self, index: usize, key: ShapeKey, to: [Option<To>; 2]) -> Result<()> {
        self.edit_shape(index, key, |doc, patch, node| {
            let Some(props) = path(doc, node, &["nvCxnSpPr", "cNvCxnSpPr"]) else { return Ok(()) };
            let a = a_prefix(doc);
            let old = ["stCxn", "endCxn"].map(|n| child(doc, props, n));
            let new: String = ["stCxn", "endCxn"].iter().zip(to).filter_map(|(n, t)| t.map(|t| format!("<{a}{n} id=\"{}\" idx=\"{}\"/>", t.id, t.site))).collect();
            old.iter().flatten().for_each(|&o| patch.remove(o));
            if new.is_empty() {
                return Ok(());
            }
            // After the locks and before the extensions.
            let at = match child(doc, props, "cxnSpLocks") {
                Some(l) => doc.span(l).end,
                None if doc.self_closed(props) => {
                    patch.set_inner(props, &new);
                    return Ok(());
                }
                None => doc.inner(props).start,
            };
            patch.replace(at..at, new);
            Ok(())
        })
    }

    /// Puts the ends of a line somewhere, joined to shapes or loose.
    pub fn set_ends(&mut self, index: usize, line: ShapeKey, ends: [End; 2]) -> Result<()> {
        self.whole(|deck| {
            let s = deck.listed(index, line)?;
            let place = s.place.ok_or_else(|| Error::Invalid("the shape has no position".into()))?;
            let views = deck.shape_views(index)?;
            // An end that is joined is where the shape says, to the last unit.
            let exact = |e: &End| e.to.and_then(|t| views.iter().find(|v| v.id == t.id && v.nth == t.nth)?.sites.get(t.site).copied()).map_or((e.x, e.y), |[x, y]| (x, y));
            deck.put_at(index, line, &place, &between(&place, exact(&ends[0]), exact(&ends[1])))?;
            if s.kind == "cxnSp" {
                deck.join(index, line, ends.map(|e| e.to))?;
            }
            deck.fit_groups(index, &[line])
        })
    }

    /// Takes shapes out of a slide, with their animations and what only they used.
    pub fn remove_shapes(&mut self, index: usize, keys: &[ShapeKey]) -> Result<()> {
        self.whole(|deck| {
            let (_, part) = deck.slide(index)?;
            let list = deck.shapes(index)?;
            // Everything that goes, and the groups that stay around it.
            let mut gone = vec![false; list.len()];
            let mut groups: Vec<usize> = Vec::new();
            for (i, s) in list.iter().enumerate().filter(|(_, s)| keys.contains(&s.key())) {
                gone[i] = true;
                (i + 1..list.len()).take_while(|&j| list[j].depth > s.depth).for_each(|j| gone[j] = true);
                let mut depth = s.depth;
                for g in (0..i).rev().filter(|&g| list[g].kind == "grpSp") {
                    if list[g].depth < depth {
                        depth = list[g].depth;
                        groups.push(g);
                    }
                }
            }
            for (i, s) in list.iter().enumerate().filter(|(i, _)| gone[*i]) {
                if keys.contains(&list[i].key()) && s.kind == "ole" {
                    deck.drop_legacy(index, s.key())?;
                }
            }
            let left = |id: u32| list.iter().enumerate().any(|(i, s)| s.id == id && !gone[i]);
            let ids: BTreeSet<String> = list.iter().enumerate().filter(|(i, s)| gone[*i] && !left(s.id)).map(|(_, s)| s.id.to_string()).collect();
            let mut rels: BTreeSet<String> = BTreeSet::new();
            deck.edit_shapes(index, keys, |doc, patch, nodes| {
                let used = |n: Id| doc.descendants(n).filter(|&d| doc.is_element(d)).flat_map(|d| doc.attrs(d).iter().filter(|a| a.ns == Ns::R).map(|a| doc.attr_value(a).into_owned())).collect::<Vec<_>>();
                for copies in nodes {
                    let mut choices = BTreeSet::new();
                    for &n in copies {
                        rels.extend(used(n));
                        let top = outer(doc, n);
                        // A choice between copies of one shape goes with it.
                        if top != n && inside(doc, top).iter().all(|s| copies.contains(s)) {
                            choices.insert(top);
                        } else {
                            patch.remove(n);
                        }
                    }
                    choices.into_iter().for_each(|c| patch.remove(c));
                }
                for c in doc.descendants(0).filter(|&c| doc.is_element(c) && matches!(doc.local(c), "stCxn" | "endCxn")) {
                    if doc.plain(c, "id").is_some_and(|v| ids.contains(v.as_ref())) {
                        patch.remove(c);
                    }
                }
                forget_timing(doc, patch, &ids);
                Ok(())
            })?;
            deck.drop_unused(&part, rels)?;
            // A group of one is that one, and a group of none is nothing.
            groups.sort_by_key(|&g| std::cmp::Reverse(list[g].depth));
            groups.dedup();
            let mut dead = gone.clone();
            for g in groups.into_iter().filter(|&g| !gone[g]) {
                let nth = (0..g).filter(|&i| !dead[i] && list[i].id == list[g].id).count();
                let key = ShapeKey { id: list[g].id, nth };
                let left = (g + 1..list.len()).take_while(|&j| list[j].depth > list[g].depth).filter(|&j| !dead[j] && list[j].depth == list[g].depth + 1).count();
                match left {
                    0 => deck.edit_shape(index, key, |_, patch, node| {
                        patch.remove(node);
                        Ok(())
                    })?,
                    1 => {
                        deck.ungroup(index, &[key])?;
                    }
                    _ => {
                        deck.fit_group(index, key)?;
                        continue;
                    }
                }
                dead[g] = true;
            }
            Ok(())
        })
    }

    /// The copy of an embedded object that old versions draw.
    fn drop_legacy(&mut self, index: usize, key: ShapeKey) -> Result<()> {
        let (_, part) = self.slide(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let spid = shapes::copies(&doc, key).into_iter().find_map(|n| {
            doc.descendants(n).filter(|&o| doc.is_element(o) && doc.local(o) == "oleObj").find_map(|o| doc.plain(o, "spid"))
        });
        let (Some(spid), Some(vml_part)) = (spid, self.related(&part, "vmlDrawing")) else { return Ok(()) };
        let text = self.text(&vml_part)?;
        let vml = parse(&vml_part, &text)?;
        let mut patch = Patch::new(&vml);
        for s in vml.descendants(0).filter(|&s| vml.is_element(s) && vml.local(s) == "shape") {
            if [vml.plain(s, "id"), vml.attr(s, Ns::O, "spid")].contains(&Some(spid.clone())) {
                patch.remove(s);
            }
        }
        let out = patch.finish();
        self.put(&vml_part, out)
    }

    /// Drops relationships that nothing on the slide names any more, and the parts only they reached.
    fn drop_unused(&mut self, part: &str, mut rels: BTreeSet<String>) -> Result<()> {
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        for n in doc.descendants(0).filter(|&n| doc.is_element(n)) {
            for a in doc.attrs(n).iter().filter(|a| a.ns == Ns::R) {
                rels.remove(doc.attr_value(a).as_ref());
            }
        }
        if rels.is_empty() {
            return Ok(());
        }
        let all = self.rels(part);
        // The drawing of a SmartArt is named by its data and not by the slide.
        for r in all.iter().filter(|r| rels.contains(&r.id) && rel_kind(&r.rel_type) == "diagramData").cloned().collect::<Vec<_>>() {
            let data = self.text(&crate::package::resolve_target(part, &r.target)).unwrap_or_default();
            let ids = all.iter().filter(|d| rel_kind(&d.rel_type) == "diagramDrawing" && data.contains(&format!("relId=\"{}\"", d.id)));
            rels.extend(ids.map(|d| d.id.clone()));
        }
        let before = self.reachable(None);
        let name = rels_path(part);
        let text = self.text(&name)?;
        let doc = parse(&name, &text)?;
        let mut patch = Patch::new(&doc);
        for e in doc.elements(doc.root().unwrap_or(0)) {
            if doc.plain(e, "Id").is_some_and(|i| rels.contains(i.as_ref())) {
                patch.remove(e);
            }
        }
        let out = patch.finish();
        self.put(&name, out)?;
        let after = self.reachable(None);
        let dead: BTreeSet<String> = before.difference(&after).cloned().collect();
        if dead.is_empty() {
            return Ok(());
        }
        self.bury(dead)
    }

    /// Puts shapes before or behind the others around them.
    pub fn stack(&mut self, index: usize, keys: &[ShapeKey], how: Stack) -> Result<()> {
        self.edit_shapes(index, keys, |doc, patch, nodes| {
            let mut by_parent: BTreeMap<Id, BTreeSet<Id>> = BTreeMap::new();
            for copies in nodes {
                let top = outer(doc, copies[0]);
                by_parent.entry(doc.parent(top)).or_default().insert(top);
            }
            for (parent, chosen) in by_parent {
                let old: Vec<Id> = doc.elements(parent).filter(|&n| slot(doc, n)).collect();
                let mut new = old.clone();
                let on = |n: &Id| chosen.contains(n);
                match how {
                    Stack::Front => new.sort_by_key(on),
                    Stack::Back => new.sort_by_key(|n| !on(n)),
                    Stack::Forward => {
                        for i in (0..new.len().saturating_sub(1)).rev() {
                            if on(&new[i]) && !on(&new[i + 1]) {
                                new.swap(i, i + 1);
                            }
                        }
                    }
                    Stack::Backward => {
                        for i in 1..new.len() {
                            if on(&new[i]) && !on(&new[i - 1]) {
                                new.swap(i, i - 1);
                            }
                        }
                    }
                }
                for (a, b) in old.iter().zip(&new).filter(|(a, b)| a != b) {
                    patch.replace(doc.span(*a), &doc.src[doc.span(*b)]);
                }
            }
            Ok(())
        })
    }

    /// Joins shapes in a group, which takes the place of the one in front.
    pub fn group(&mut self, index: usize, keys: &[ShapeKey], es: bool) -> Result<ShapeKey> {
        let mut made = ShapeKey { id: 0, nth: 0 };
        self.whole(|deck| {
            deck.free_pictures(index, keys)?;
            deck.gather(index, keys, es, &mut made)
        })?;
        Ok(made)
    }

    fn gather(&mut self, index: usize, keys: &[ShapeKey], es: bool, made: &mut ShapeKey) -> Result<()> {
        self.edit_shapes(index, keys, |doc, patch, nodes| {
            let tops: BTreeSet<Id> = nodes.iter().map(|c| outer(doc, c[0])).collect();
            let parents: BTreeSet<Id> = tops.iter().map(|&t| doc.parent(t)).collect();
            if tops.len() < 2 || parents.len() != 1 {
                return invalid("a group needs two shapes side by side");
            }
            let own = |n: &Id| shapes::placeholder(doc, *n).is_none() && !(doc.local(*n) == "graphicFrame" && shapes::frame_kind(doc, *n) == "table");
            let all: Vec<Id> = tops.iter().flat_map(|&t| if shapes::is_shape(doc, t) { vec![t] } else { inside(doc, t) }).collect();
            if !all.iter().all(own) {
                return invalid("this cannot be in a group");
            }
            let b = around(doc, &all).ok_or_else(|| Error::Invalid("the shapes have no position".into()))?;
            let (p, a) = (p_prefix(doc), a_prefix(doc));
            made.id = next_id(doc);
            let at = Local { x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1], rot: 0.0, flip_h: false, flip_v: false };
            let (x, y, w, h) = (round(at.x), round(at.y), round(at.w), round(at.h));
            let close = format!("</{a}xfrm>");
            let xfrm = xfrm_xml(&a, &at).replace(&close, &format!("<{a}chOff x=\"{x}\" y=\"{y}\"/><{a}chExt cx=\"{w}\" cy=\"{h}\"/>{close}"));
            let held: String = tops.iter().map(|&t| &doc.src[doc.span(t)]).collect();
            let xml = format!(
                "<{p}grpSp{}><{p}nvGrpSpPr><{p}cNvPr id=\"{id}\" name=\"{} {id}\"/><{p}cNvGrpSpPr/><{p}nvPr/></{p}nvGrpSpPr><{p}grpSpPr>{xfrm}</{p}grpSpPr>{held}</{p}grpSp>",
                decl(doc),
                if es { "Grupo" } else { "Group" },
                id = made.id
            );
            let last = *tops.iter().next_back().unwrap_or(&0);
            for &t in &tops {
                if t == last {
                    patch.replace(doc.span(t), xml.as_str());
                } else {
                    patch.remove(t);
                }
            }
            // As PowerPoint does: what is in a group is not animated by itself.
            let ids = all.iter().filter_map(|&n| shapes::shape_id(doc, n)).map(|i| i.to_string()).collect();
            forget_timing(doc, patch, &ids);
            Ok(())
        })
    }

    /// Takes groups apart and leaves everything where it was. Gives back what they held.
    pub fn ungroup(&mut self, index: usize, keys: &[ShapeKey]) -> Result<Vec<ShapeKey>> {
        let before = self.shapes(index)?;
        self.edit_shapes(index, keys, |doc, patch, nodes| {
            let mut ids = BTreeSet::new();
            for &g in nodes.iter().flatten() {
                if doc.local(g) != "grpSp" {
                    return invalid("that is not a group");
                }
                ids.extend(shapes::shape_id(doc, g).map(|i| i.to_string()));
                let space = shapes::group_space(doc, g, Space::PAGE);
                let props = child(doc, g, "grpSpPr");
                let fills = ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];
                let fill = props.and_then(|p| doc.elements(p).find(|&f| fills.contains(&doc.local(f)))).map(|f| doc.src[doc.span(f)].to_string());
                for n in inside(doc, g) {
                    if let Some(x) = shapes::xfrm(doc, n) {
                        if let Some(p) = shapes::read_place(doc, x, space) {
                            set_xfrm(doc, patch, x, &Local { x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot, flip_h: p.flip_h, flip_v: p.flip_v });
                        }
                    }
                    if let Some(f) = shapes::xfrm_holder(doc, n).and_then(|h| child(doc, h, "grpFill")) {
                        patch.replace(doc.span(f), fill.clone().unwrap_or_else(|| format!("<{}noFill/>", a_prefix(doc))));
                    }
                }
                let held: Vec<Id> = doc.elements(g).filter(|&n| slot(doc, n)).collect();
                let span = doc.span(g);
                match (held.first(), held.last()) {
                    (Some(&f), Some(&l)) => {
                        patch.replace(span.start..doc.span(f).start, "");
                        patch.replace(doc.span(l).end..span.end, "");
                    }
                    _ => patch.remove(g),
                }
            }
            forget_timing(doc, patch, &ids);
            Ok(())
        })?;
        // The list is the same without the groups.
        let mut held = Vec::new();
        let mut at = 0;
        let mut within = None;
        for s in &before {
            if keys.contains(&s.key()) {
                within = Some(s.depth);
                continue;
            }
            if within.is_some_and(|d| s.depth == d + 1) {
                held.push(at);
            } else if within.is_some_and(|d| s.depth <= d) {
                within = None;
            }
            at += 1;
        }
        let after = self.shapes(index)?;
        Ok(held.into_iter().filter_map(|i| after.get(i).map(Shape::key)).collect())
    }

    /// Puts new XML in front of everything.
    pub(crate) fn on_top(&mut self, index: usize, make: impl FnOnce(&Doc, u32) -> Result<String>) -> Result<u32> {
        let (_, part) = self.slide(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let tree = tree_of(&doc)?;
        let id = next_id(&doc);
        let xml = make(&doc, id)?;
        let last = doc.elements(tree).filter(|&n| slot(&doc, n) || matches!(doc.local(n), "nvGrpSpPr" | "grpSpPr")).last();
        let at = last.map_or(doc.inner(tree).start, |n| doc.span(n).end);
        let mut patch = Patch::new(&doc);
        patch.replace(at..at, xml);
        let out = patch.finish();
        self.put(&part, out)?;
        Ok(id)
    }

    /// A box of text (`text`) or a shape of the gallery, with the colors of the theme.
    pub fn add_shape(&mut self, index: usize, kind: &str, at: [i64; 4], lang: &str) -> Result<ShapeKey> {
        let es = lang.to_ascii_lowercase().starts_with("es");
        let text = kind == "text";
        let &(geometry, names) = if text { &("rect", ["Cuadro de texto", "Text box"]) } else {
            GALLERY.iter().find(|g| g.0 == kind).ok_or_else(|| Error::Invalid(format!("no shape called {kind}")))?
        };
        let name = names[usize::from(!es)];
        let fresh = self.fresh_colors(index, (at[0] + at[2] / 2) as f64, (at[1] + at[3] / 2) as f64)?;
        let id = self.on_top(index, |doc, id| {
            let (p, a) = (p_prefix(doc), a_prefix(doc));
            let [x, y, w, h] = at.map(|v| v as f64);
            let xfrm = xfrm_xml(&a, &Local { x, y, w: w.max(0.0), h: h.max(0.0), rot: 0.0, flip_h: false, flip_v: false });
            let lang = escape_attr(lang);
            let looks = if text { format!("<{a}noFill/>") } else if fresh.outline {
                format!("<{a}ln w=\"12700\"><{a}solidFill><{a}schemeClr val=\"bg1\"/></{a}solidFill></{a}ln>")
            } else {
                format!("<{a}ln><{a}noFill/></{a}ln>")
            };
            let style = if text { String::new() } else { style(&p, &a, ("0", "accent1"), ("1", fresh.fill), fresh.text) };
            // What is typed in a box goes on with the look of its end.
            let ink = if fresh.ink == "tx1" { "/>".into() } else { format!("><{a}solidFill><{a}schemeClr val=\"{}\"/></{a}solidFill></{a}endParaRPr>", fresh.ink) };
            let body = if text {
                format!("<{a}bodyPr wrap=\"square\" rtlCol=\"0\"><{a}spAutoFit/></{a}bodyPr><{a}lstStyle/><{a}p><{a}endParaRPr lang=\"{lang}\"{ink}</{a}p>")
            } else {
                format!("<{a}bodyPr rtlCol=\"0\" anchor=\"ctr\"/><{a}lstStyle/><{a}p><{a}pPr algn=\"ctr\"/><{a}endParaRPr lang=\"{lang}\"/></{a}p>")
            };
            let props = if text { " txBox=\"1\"" } else { "" };
            Ok(format!("<{p}sp{}><{p}nvSpPr><{p}cNvPr id=\"{id}\" name=\"{name} {id}\"/><{p}cNvSpPr{props}/><{p}nvPr/></{p}nvSpPr><{p}spPr>{xfrm}<{a}prstGeom prst=\"{geometry}\"><{a}avLst/></{a}prstGeom>{looks}</{p}spPr>{style}<{p}txBody>{body}</{p}txBody></{p}sp>", decl(doc)))
        })?;
        Ok(ShapeKey { id, nth: 0 })
    }

    /// A line, with an arrow at its start, at its end or at none. Its ends can be joined to shapes.
    pub fn insert_line(&mut self, index: usize, route: Route, arrows: [bool; 2], ends: [End; 2], es: bool) -> Result<ShapeKey> {
        let fresh = self.fresh_colors(index, (ends[0].x + ends[1].x) / 2.0, (ends[0].y + ends[1].y) / 2.0)?;
        self.whole(|deck| {
            let id = deck.on_top(index, |doc, id| {
                let (p, a) = (p_prefix(doc), a_prefix(doc));
                let xfrm = xfrm_xml(&a, &Local { x: ends[0].x, y: ends[0].y, w: 1.0, h: 1.0, rot: 0.0, flip_h: false, flip_v: false });
                let tip = |on: bool, end: &str| if on { format!("<{a}{end} type=\"triangle\"/>") } else { String::new() };
                let tips = tip(arrows[0], "headEnd") + &tip(arrows[1], "tailEnd");
                let geometry = match route {
                    Route::Straight if arrows == [false; 2] => "line",
                    Route::Straight => "straightConnector1",
                    Route::Elbow => "bentConnector3",
                    Route::Curve => "curvedConnector3",
                };
                let name = if es { "Conector" } else { "Connector" };
                Ok(format!("<{p}cxnSp{}><{p}nvCxnSpPr><{p}cNvPr id=\"{id}\" name=\"{name} {id}\"/><{p}cNvCxnSpPr/><{p}nvPr/></{p}nvCxnSpPr><{p}spPr>{xfrm}<{a}prstGeom prst=\"{geometry}\"><{a}avLst/></{a}prstGeom><{a}ln w=\"19050\">{tips}</{a}ln></{p}spPr>{}</{p}cxnSp>", decl(doc), style(&p, &a, ("1", if fresh.ink == "tx1" { "accent1" } else { fresh.fill }), ("0", "accent1"), "tx1")))
            })?;
            let key = ShapeKey { id, nth: 0 };
            deck.set_ends(index, key, ends)?;
            Ok(key)
        })
    }

    /// Copies of shapes in front of everything, a little away. What has parts of its own gets new ones.
    pub fn duplicate_shapes(&mut self, index: usize, keys: &[ShapeKey], dx: i64, dy: i64) -> Result<Vec<ShapeKey>> {
        let clip = self.take(index, keys)?;
        self.whole(|deck| {
            let made = deck.put_as_is(index, &clip, true)?;
            for &key in &made {
                let Some(from) = deck.listed(index, key)?.place else { continue };
                let mut to = from;
                (to.x, to.y) = (from.x + dx as f64, from.y + dy as f64);
                deck.put_at(index, key, &from, &to)?;
            }
            Ok(made)
        })
    }

    /// The copies as XML of the slide. They share the parts that the originals have.
    pub(crate) fn twin_shapes(&mut self, index: usize, keys: &[ShapeKey]) -> Result<Vec<ShapeKey>> {
        let views = self.shape_views(index)?;
        if !keys.iter().all(|k| views.iter().any(|v| v.id == k.id && v.nth == k.nth && v.copies)) {
            return invalid("this cannot be copied");
        }
        let mut made = Vec::new();
        self.whole(|deck| {
            // Copies are made where the originals are, and then they are shapes like any other.
            let places: Vec<Option<Place>> = keys.iter().map(|&k| Ok(deck.listed(index, k)?.place)).collect::<Result<_>>()?;
            deck.on_top(index, |doc, first| {
                let nodes: Vec<Id> = keys.iter().filter_map(|&k| Some(outer(doc, *shapes::copies(doc, k).first()?))).collect();
                let (out, renamed) = renumbered(doc, &nodes, first);
                made = keys.iter().map(|k| ShapeKey { id: renamed.get(&k.id.to_string()).copied().unwrap_or(0), nth: 0 }).collect();
                Ok(out)
            })?;
            for (key, place) in made.iter().zip(places) {
                let (Some(from), Some(now)) = (place, deck.listed(index, *key)?.place) else { continue };
                // Out of its group, a shape is written in another space.
                let mut to = now;
                (to.x, to.y, to.w, to.h, to.rot) = (from.x, from.y, from.w, from.h, from.rot);
                (to.flip_h, to.flip_v) = (from.flip_h, from.flip_v);
                deck.put_at(index, *key, &now, &to)?;
            }
            deck.free_pictures(index, &made)?;
            deck.free_places(index, &made)
        })?;
        Ok(made)
    }

    /// Gives a shape a place for text when it has none.
    pub(crate) fn ensure_text(&mut self, index: usize, key: ShapeKey) -> Result<()> {
        self.edit_shape(index, key, |doc, patch, node| {
            if doc.local(node) != "sp" || child(doc, node, "txBody").is_some() {
                return Ok(());
            }
            let Some(after) = child(doc, node, "style").or_else(|| child(doc, node, "spPr")) else { return Ok(()) };
            let (p, a) = (p_prefix(doc), a_prefix(doc));
            let at = doc.span(after).end;
            patch.replace(at..at, format!("<{p}txBody{}><{a}bodyPr rtlCol=\"0\" anchor=\"ctr\"/><{a}lstStyle/><{a}p><{a}pPr algn=\"ctr\"/></{a}p></{p}txBody>", decl(doc)));
            Ok(())
        })
    }
}

pub(crate) fn doc_ph(doc: &Doc, node: Id) -> Option<Id> {
    let nv = doc.elements(node).find(|&c| doc.local(c).starts_with("nv"))?;
    path(doc, nv, &["nvPr", "ph"])
}

/// The numbers of the line and the fill in the theme, with their colors.
fn style(p: &str, a: &str, line: (&str, &str), fill: (&str, &str), text: &str) -> String {
    let part = |tag: &str, idx: &str, color: &str| format!("<{a}{tag} idx=\"{idx}\"><{a}schemeClr val=\"{color}\"/></{a}{tag}>");
    format!("<{p}style>{}{}{}{}</{p}style>", part("lnRef", line.0, line.1), part("fillRef", fill.0, fill.1), part("effectRef", "0", "accent1"), part("fontRef", "minor", text))
}

/// What shapes cover together, in the space they are written in.
fn around(doc: &Doc, nodes: &[Id]) -> Option<[f64; 4]> {
    let mut out: Option<[f64; 4]> = None;
    for &n in nodes {
        let b = shapes::read_place(doc, shapes::xfrm(doc, n)?, Space::PAGE)?.bounds();
        out = Some(out.map_or(b, |o| [o[0].min(b[0]), o[1].min(b[1]), o[2].max(b[2]), o[3].max(b[3])]));
    }
    out
}

/// What each end of a connector is joined to: shape and number of the place.
fn joins(doc: &Doc, node: Id) -> [Option<(u32, usize)>; 2] {
    let props = path(doc, node, &["nvCxnSpPr", "cNvCxnSpPr"]);
    ["stCxn", "endCxn"].map(|n| {
        let c = child(doc, props?, n)?;
        Some((doc.plain(c, "id")?.parse().ok()?, doc.plain(c, "idx")?.parse().ok()?))
    })
}
