//! Shapes of a slide with their text and resolved position.

use serde::{Deserialize, Serialize};

use crate::deck::{child, path};
use crate::ns::Ns;
use crate::text;
use crate::xml::{Doc, Id};

/// Where a shape is on the slide: an upright box in EMU, turned around its centre.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Degrees, clockwise.
    pub rot: f64,
    pub flip_h: bool,
    pub flip_v: bool,
    space: Space,
}

/// Slide coordinates of the space a shape is written in. Groups scale, turn
/// and mirror what they hold; the matrix is `[a c e; b d f]`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Space {
    m: [f64; 6],
    rot: f64,
    flip_h: bool,
    flip_v: bool,
    sx: f64,
    sy: f64,
}

impl Space {
    /// The space where what is at `from` ends up at `to`.
    pub(crate) fn between(from: &Place, to: &Place) -> Option<Space> {
        if from.w <= 0.0 || from.h <= 0.0 {
            return None;
        }
        let (sx, sy) = (to.w / from.w, to.h / from.h);
        Some(Space { m: [sx, 0.0, 0.0, sy, to.x - from.x * sx, to.y - from.y * sy], sx, sy, ..Space::SLIDE })
    }

    pub const SLIDE: Space = Space { m: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], rot: 0.0, flip_h: false, flip_v: false, sx: 1.0, sy: 1.0 };

    pub(crate) fn apply(&self, x: f64, y: f64) -> (f64, f64) {
        let [a, b, c, d, e, f] = self.m;
        (a * x + c * y + e, b * x + d * y + f)
    }
}

/// For a shape that nobody places: the whole slide.
pub(crate) fn placeless(w: f64, h: f64) -> Option<Place> {
    Some(Place { x: 0.0, y: 0.0, w, h, rot: 0.0, flip_h: false, flip_v: false, space: Space::SLIDE })
}

/// The numbers of an `xfrm`, in the space it is written in.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Local {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub rot: f64,
    pub flip_h: bool,
    pub flip_v: bool,
}

impl Place {
    /// The space it is written in.
    pub(crate) fn space(&self) -> Space {
        self.space
    }

    pub fn centre(&self) -> (f64, f64) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }

    /// A point given from the centre of the upright box, turned with it.
    pub fn turned(&self, x: f64, y: f64) -> (f64, f64) {
        let (sin, cos) = self.rot.to_radians().sin_cos();
        let (cx, cy) = self.centre();
        (cx + x * cos - y * sin, cy + x * sin + y * cos)
    }

    /// Left, top, right and bottom of what it covers once turned.
    pub fn bounds(&self) -> [f64; 4] {
        let (sin, cos) = self.rot.to_radians().sin_cos();
        let (cx, cy) = self.centre();
        let w = (self.w * cos.abs() + self.h * sin.abs()) / 2.0;
        let h = (self.w * sin.abs() + self.h * cos.abs()) / 2.0;
        [cx - w, cy - h, cx + w, cy + h]
    }

    /// What has to be written for the shape to be here: the way back of [`read_place`].
    pub(crate) fn local(&self) -> Local {
        let s = &self.space;
        let [a, b, c, d, e, f] = s.m;
        let det = a * d - b * c;
        let (cx, cy) = self.centre();
        let (dx, dy) = (cx - e, cy - f);
        let (cx, cy) = if det == 0.0 { (cx, cy) } else { ((d * dx - c * dy) / det, (a * dy - b * dx) / det) };
        let mut rot = self.rot - s.rot;
        if s.flip_h != s.flip_v {
            rot = -rot;
        }
        let rot = rot.rem_euclid(360.0);
        let side = (45.0..135.0).contains(&rot.rem_euclid(180.0));
        let (sx, sy) = if side { (s.sy, s.sx) } else { (s.sx, s.sy) };
        let over = |v: f64, k: f64| if k == 0.0 { v } else { v / k };
        let (w, h) = (over(self.w, sx), over(self.h, sy));
        Local { x: cx - w / 2.0, y: cy - h / 2.0, w, h, rot, flip_h: self.flip_h != s.flip_h, flip_v: self.flip_v != s.flip_v }
    }
}

#[derive(Debug, Clone)]
pub struct Shape {
    pub id: u32,
    /// Shapes before it with the same id.
    pub nth: usize,
    pub name: String,
    /// Element name, or what a graphic frame holds.
    pub kind: String,
    /// Placeholder type and index.
    pub placeholder: Option<(String, u32)>,
    pub place: Option<Place>,
    /// Part the position comes from: 0 slide, 1 layout, 2 master.
    pub place_from: usize,
    pub text: Option<String>,
    /// Groups around it.
    pub depth: usize,
}

impl Shape {
    pub fn key(&self) -> ShapeKey {
        ShapeKey { id: self.id, nth: self.nth }
    }
}

pub(crate) fn is_shape(doc: &Doc, id: Id) -> bool {
    matches!(doc.local(id), "sp" | "pic" | "cxnSp" | "grpSp" | "graphicFrame" | "contentPart")
}

fn nv(doc: &Doc, id: Id) -> Option<Id> {
    doc.elements(id).find(|&c| doc.local(c).starts_with("nv"))
}

pub(crate) fn shape_id(doc: &Doc, id: Id) -> Option<u32> {
    doc.plain(child(doc, nv(doc, id)?, "cNvPr")?, "id")?.parse().ok()
}

/// A shape of a slide. PowerPoint accepts several with the same id, so the id
/// alone does not name one: `nth` counts, from 0, those before it that share it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ShapeKey {
    pub id: u32,
    pub nth: usize,
}

impl From<u32> for ShapeKey {
    fn from(id: u32) -> Self {
        ShapeKey { id, nth: 0 }
    }
}

/// The shape and its twins. `mc:AlternateContent` holds one copy per branch,
/// all with the same id. Another shape that repeats the id is not a twin.
pub(crate) fn copies(doc: &Doc, key: ShapeKey) -> Vec<Id> {
    let mut out = Vec::new();
    let tree = doc.root().and_then(|r| path(doc, r, &["cSld", "spTree"]));
    if let Some(tree) = tree {
        if let Some(&node) = with_id(doc, tree, key.id).get(key.nth) {
            twins(doc, node, tree, key.id, &mut out);
        }
    }
    out
}

/// Shapes with an id in the order of `list`, which follows one branch.
fn with_id(doc: &Doc, parent: Id, id: u32) -> Vec<Id> {
    let mut out = Vec::new();
    for n in doc.elements(parent) {
        if doc.is(n, Ns::Mc, "AlternateContent") {
            out.extend(alternate(doc, n, false).map(|c| with_id(doc, c, id)).unwrap_or_default());
        } else if is_shape(doc, n) {
            if shape_id(doc, n).unwrap_or(0) == id {
                out.push(n);
            }
            if doc.local(n) == "grpSp" {
                out.extend(with_id(doc, n, id));
            }
        }
    }
    out
}

/// Climbs from a shape to `top`; at each choice, takes from the other branches
/// the shape that holds the same place among those with the id.
fn twins(doc: &Doc, node: Id, top: Id, id: u32, out: &mut Vec<Id>) {
    out.push(node);
    let mut branch = node;
    while branch != top {
        let parent = doc.parent(branch);
        if doc.is(parent, Ns::Mc, "AlternateContent") {
            let nth = with_id(doc, branch, id).iter().position(|&n| n == node);
            for other in doc.elements(parent).filter(|&o| o != branch) {
                if let Some(twin) = nth.and_then(|n| with_id(doc, other, id).get(n).copied()) {
                    twins(doc, twin, other, id, out);
                }
            }
        }
        branch = parent;
    }
}

pub(crate) fn placeholder(doc: &Doc, id: Id) -> Option<(String, u32)> {
    let ph = path(doc, nv(doc, id)?, &["nvPr", "ph"])?;
    let kind = doc.plain(ph, "type").map_or_else(|| "obj".into(), |t| t.into_owned());
    Some((kind, doc.plain(ph, "idx").and_then(|v| v.parse().ok()).unwrap_or(0)))
}

/// Element that holds the `xfrm`, or could.
pub(crate) fn xfrm_holder(doc: &Doc, id: Id) -> Option<Id> {
    child(doc, id, "spPr").or_else(|| child(doc, id, "grpSpPr"))
}

pub(crate) fn xfrm(doc: &Doc, id: Id) -> Option<Id> {
    child(doc, id, "xfrm").or_else(|| child(doc, xfrm_holder(doc, id)?, "xfrm")).filter(|&x| child(doc, x, "off").is_some())
}

pub(crate) fn pair(doc: &Doc, xfrm: Id, name: &str, a: &str, b: &str) -> Option<(f64, f64)> {
    let e = child(doc, xfrm, name)?;
    Some((doc.plain(e, a)?.parse().ok()?, doc.plain(e, b)?.parse().ok()?))
}

pub(crate) fn flag(doc: &Doc, id: Id, name: &str) -> bool {
    doc.plain(id, name).is_some_and(|v| v == "1" || v == "true")
}

pub(crate) fn read_place(doc: &Doc, xfrm: Id, space: Space) -> Option<Place> {
    let (x, y) = pair(doc, xfrm, "off", "x", "y")?;
    let (w, h) = pair(doc, xfrm, "ext", "cx", "cy")?;
    let mut rot = doc.plain(xfrm, "rot").and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) / 60_000.0;
    let (cx, cy) = space.apply(x + w / 2.0, y + h / 2.0);
    // A child lying on its side is stretched along the other axis of the group.
    let side = { (45.0..135.0).contains(&rot.rem_euclid(180.0)) };
    let (sx, sy) = if side { (space.sy, space.sx) } else { (space.sx, space.sy) };
    let (w, h) = (w * sx, h * sy);
    if space.flip_h != space.flip_v {
        rot = -rot;
    }
    Some(Place {
        x: cx - w / 2.0,
        y: cy - h / 2.0,
        w,
        h,
        rot: (rot + space.rot).rem_euclid(360.0),
        flip_h: flag(doc, xfrm, "flipH") != space.flip_h,
        flip_v: flag(doc, xfrm, "flipV") != space.flip_v,
        space,
    })
}

/// The space inside a group.
pub(crate) fn group_space(doc: &Doc, group: Id, outer: Space) -> Space {
    let Some(x) = xfrm(doc, group) else { return outer };
    let Some(p) = read_place(doc, x, outer) else { return outer };
    let (chx, chy) = pair(doc, x, "chOff", "x", "y").unwrap_or((0.0, 0.0));
    let (chw, chh) = pair(doc, x, "chExt", "cx", "cy").unwrap_or((p.w, p.h));
    let sx = if chw == 0.0 { 1.0 } else { p.w / chw };
    let sy = if chh == 0.0 { 1.0 } else { p.h / chh };
    let (fx, fy) = (if p.flip_h { -sx } else { sx }, if p.flip_v { -sy } else { sy });
    let (sin, cos) = p.rot.to_radians().sin_cos();
    let (a, b, c, d) = (cos * fx, sin * fx, -sin * fy, cos * fy);
    let (px, py) = (chx + chw / 2.0, chy + chh / 2.0);
    let (cx, cy) = (p.x + p.w / 2.0, p.y + p.h / 2.0);
    Space { m: [a, b, c, d, cx - a * px - c * py, cy - b * px - d * py], rot: p.rot, flip_h: p.flip_h, flip_v: p.flip_v, sx, sy }
}

/// The placeholder of a layout or master that `ph` inherits from.
pub(crate) fn inherited(doc: &Doc, ph: &(String, u32), master: bool) -> Option<Id> {
    let family = |t: &str| -> &'static str {
        match t {
            "title" | "ctrTitle" => "title",
            "dt" => "dt",
            "ftr" => "ftr",
            "sldNum" => "sldNum",
            "hdr" => "hdr",
            _ => "body",
        }
    };
    let want = family(&ph.0);
    let all: Vec<(Id, (String, u32))> =
        doc.descendants(0).filter(|&n| doc.is_element(n) && is_shape(doc, n)).filter_map(|n| Some((n, placeholder(doc, n)?))).collect();
    let same = |p: &&(Id, (String, u32))| family(&p.1 .0) == want;
    if master {
        return all.iter().find(same).map(|p| p.0);
    }
    // Content goes by index. Titles, dates and numbers go by what they are.
    let by_index = all.iter().filter(same).find(|p| p.1 .1 == ph.1);
    by_index.or_else(|| all.iter().filter(|_| want != "body").find(same)).map(|p| p.0)
}

/// The shape and what it inherits from, as `(document, node)`.
pub(crate) fn lineage(docs: &[&Doc], node: Id) -> Vec<(usize, Id)> {
    let mut out = vec![(0, node)];
    let Some(ph) = placeholder(docs[0], node) else { return out };
    let layout = docs.get(1).and_then(|d| inherited(d, &ph, false));
    out.extend(layout.map(|n| (1, n)));
    // The layout says what the placeholder really is.
    let ph = layout.and_then(|n| placeholder(docs[1], n)).unwrap_or(ph);
    out.extend(docs.get(2).and_then(|d| inherited(d, &ph, true)).map(|n| (2, n)));
    out
}

/// What stands for an `mc:AlternateContent`. Everything PowerPoint wraps in one
/// (equations, ink, 3D, new charts, zooms) comes with a picture as fallback.
pub(crate) fn alternate(doc: &Doc, id: Id, fallback: bool) -> Option<Id> {
    let pick = |n: &str| doc.children(id).find(|&c| doc.is(c, Ns::Mc, n)).filter(|&c| doc.elements(c).next().is_some());
    if fallback {
        pick("Fallback").or_else(|| pick("Choice"))
    } else {
        pick("Choice").or_else(|| pick("Fallback"))
    }
}

pub fn list(docs: &[&Doc]) -> Vec<Shape> {
    let mut out = Vec::new();
    let tree = docs.first().and_then(|d| path(d, d.root()?, &["cSld", "spTree"]));
    if let Some(tree) = tree {
        walk(docs, tree, Space::SLIDE, 0, &mut out);
    }
    out
}

fn walk(docs: &[&Doc], parent: Id, space: Space, depth: usize, out: &mut Vec<Shape>) {
    let doc = docs[0];
    for n in doc.elements(parent) {
        if doc.is(n, Ns::Mc, "AlternateContent") {
            if let Some(c) = alternate(doc, n, false) {
                walk(docs, c, space, depth, out);
            }
            continue;
        }
        if !is_shape(doc, n) {
            continue;
        }
        let c = nv(doc, n).and_then(|v| child(doc, v, "cNvPr"));
        let mut place = None;
        let mut place_from = 0;
        for (i, m) in lineage(docs, n) {
            if let Some(x) = xfrm(docs[i], m) {
                place = read_place(docs[i], x, if i == 0 { space } else { Space::SLIDE });
                place_from = i;
                break;
            }
        }
        let kind = match doc.local(n) {
            "graphicFrame" => frame_kind(doc, n),
            k => k.to_string(),
        };
        if let (Some(p), true) = (&mut place, kind == "table") {
            // A table is as wide as its columns and at least as tall as its rows, whatever its frame says.
            if let Some(tbl) = path(doc, n, &["graphic", "graphicData", "tbl"]) {
                let sum = |parent: Id, tag: &str, name: &str| doc.elements(parent).filter(|&e| doc.local(e) == tag).filter_map(|e| doc.plain(e, name)?.parse::<f64>().ok()).sum::<f64>();
                p.w = child(doc, tbl, "tblGrid").map(|g| sum(g, "gridCol", "w")).filter(|w| *w > 0.0).unwrap_or(p.w);
                p.h = Some(sum(tbl, "tr", "h")).filter(|h| *h > 0.0).unwrap_or(p.h);
            }
        }
        let id = shape_id(doc, n).unwrap_or(0);
        out.push(Shape {
            id,
            nth: out.iter().filter(|s| s.id == id).count(),
            name: c.and_then(|c| doc.plain(c, "name")).unwrap_or_default().into_owned(),
            kind,
            placeholder: placeholder(doc, n),
            place,
            place_from,
            text: child(doc, n, "txBody").map(|b| text::plain(doc, b)),
            depth,
        });
        if doc.local(n) == "grpSp" {
            walk(docs, n, group_space(doc, n, space), depth + 1, out);
        }
    }
}

/// `table`, `chart`, `diagram`, `ole`, `chartex`..., from the graphic data URI.
pub(crate) fn frame_kind(doc: &Doc, frame: Id) -> String {
    let uri = path(doc, frame, &["graphic", "graphicData"]).and_then(|d| doc.plain(d, "uri")).unwrap_or_default().into_owned();
    uri.rsplit('/').next().unwrap_or_default().to_string()
}
