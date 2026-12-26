//! Where shapes are: the numbers of an `xfrm`, and the spaces of the groups around them.

use crate::dom::{child, path};
use crate::ns::Ns;
use crate::xml::{Doc, Id};

/// Where a shape is on its page: an upright box in EMU, turned around its centre.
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

/// Page coordinates of the space a shape is written in. Groups scale, turn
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
    pub fn between(from: &Place, to: &Place) -> Option<Space> {
        if from.w <= 0.0 || from.h <= 0.0 {
            return None;
        }
        let (sx, sy) = (to.w / from.w, to.h / from.h);
        Some(Space { m: [sx, 0.0, 0.0, sy, to.x - from.x * sx, to.y - from.y * sy], sx, sy, ..Space::PAGE })
    }

    pub const PAGE: Space = Space { m: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], rot: 0.0, flip_h: false, flip_v: false, sx: 1.0, sy: 1.0 };

    pub fn apply(&self, x: f64, y: f64) -> (f64, f64) {
        let [a, b, c, d, e, f] = self.m;
        (a * x + c * y + e, b * x + d * y + f)
    }
}

/// For a shape that nobody places: all there is.
pub fn placeless(w: f64, h: f64) -> Option<Place> {
    Some(Place { x: 0.0, y: 0.0, w, h, rot: 0.0, flip_h: false, flip_v: false, space: Space::PAGE })
}

/// The numbers of an `xfrm`, in the space it is written in.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Local {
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
    pub fn space(&self) -> Space {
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
    pub fn local(&self) -> Local {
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

pub fn is_shape(doc: &Doc, id: Id) -> bool {
    matches!(doc.local(id), "sp" | "wsp" | "pic" | "cxnSp" | "grpSp" | "graphicFrame" | "contentPart")
}

pub fn nv(doc: &Doc, id: Id) -> Option<Id> {
    doc.elements(id).find(|&c| doc.local(c).starts_with("nv"))
}

pub fn shape_id(doc: &Doc, id: Id) -> Option<u32> {
    doc.plain(child(doc, nv(doc, id)?, "cNvPr")?, "id")?.parse().ok()
}

/// Element that holds the `xfrm`, or could.
pub fn xfrm_holder(doc: &Doc, id: Id) -> Option<Id> {
    child(doc, id, "spPr").or_else(|| child(doc, id, "grpSpPr"))
}

pub fn xfrm(doc: &Doc, id: Id) -> Option<Id> {
    child(doc, id, "xfrm").or_else(|| child(doc, xfrm_holder(doc, id)?, "xfrm")).filter(|&x| child(doc, x, "off").is_some())
}

pub fn pair(doc: &Doc, xfrm: Id, name: &str, a: &str, b: &str) -> Option<(f64, f64)> {
    let e = child(doc, xfrm, name)?;
    Some((doc.plain(e, a)?.parse().ok()?, doc.plain(e, b)?.parse().ok()?))
}

pub fn flag(doc: &Doc, id: Id, name: &str) -> bool {
    doc.plain(id, name).is_some_and(|v| v == "1" || v == "true")
}

pub fn read_place(doc: &Doc, xfrm: Id, space: Space) -> Option<Place> {
    let (x, y) = pair(doc, xfrm, "off", "x", "y")?;
    let (w, h) = pair(doc, xfrm, "ext", "cx", "cy")?;
    let rot = doc.plain(xfrm, "rot").and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) / 60_000.0;
    Some(put([x, y, w, h], rot, [flag(doc, xfrm, "flipH"), flag(doc, xfrm, "flipV")], space))
}

/// What is written at `x`, `y` with a size, turned some degrees and mirrored, in a space.
pub fn put([x, y, w, h]: [f64; 4], mut rot: f64, flips: [bool; 2], space: Space) -> Place {
    let (cx, cy) = space.apply(x + w / 2.0, y + h / 2.0);
    // A child lying on its side is stretched along the other axis of the group.
    let side = { (45.0..135.0).contains(&rot.rem_euclid(180.0)) };
    let (sx, sy) = if side { (space.sy, space.sx) } else { (space.sx, space.sy) };
    let (w, h) = (w * sx, h * sy);
    if space.flip_h != space.flip_v {
        rot = -rot;
    }
    Place {
        x: cx - w / 2.0,
        y: cy - h / 2.0,
        w,
        h,
        rot: (rot + space.rot).rem_euclid(360.0),
        flip_h: flips[0] != space.flip_h,
        flip_v: flips[1] != space.flip_v,
        space,
    }
}

/// The space inside a group.
pub fn group_space(doc: &Doc, group: Id, outer: Space) -> Space {
    let Some(x) = xfrm(doc, group) else { return outer };
    let Some(p) = read_place(doc, x, outer) else { return outer };
    let (chx, chy) = pair(doc, x, "chOff", "x", "y").unwrap_or((0.0, 0.0));
    let (chw, chh) = pair(doc, x, "chExt", "cx", "cy").unwrap_or((p.w, p.h));
    inside(&p, [chx, chy, chw, chh])
}

/// The space where the box `x`, `y`, width and height is all of a place.
pub fn inside(p: &Place, [chx, chy, chw, chh]: [f64; 4]) -> Space {
    let sx = if chw == 0.0 { 1.0 } else { p.w / chw };
    let sy = if chh == 0.0 { 1.0 } else { p.h / chh };
    let (fx, fy) = (if p.flip_h { -sx } else { sx }, if p.flip_v { -sy } else { sy });
    let (sin, cos) = p.rot.to_radians().sin_cos();
    let (a, b, c, d) = (cos * fx, sin * fx, -sin * fy, cos * fy);
    let (px, py) = (chx + chw / 2.0, chy + chh / 2.0);
    let (cx, cy) = (p.x + p.w / 2.0, p.y + p.h / 2.0);
    Space { m: [a, b, c, d, cx - a * px - c * py, cy - b * px - d * py], rot: p.rot, flip_h: p.flip_h, flip_v: p.flip_v, sx, sy }
}

/// What stands for an `mc:AlternateContent`. Everything PowerPoint wraps in one
/// (equations, ink, 3D, new charts, zooms) comes with a picture as fallback.
pub fn alternate(doc: &Doc, id: Id, fallback: bool) -> Option<Id> {
    let pick = |n: &str| doc.children(id).find(|&c| doc.is(c, Ns::Mc, n)).filter(|&c| doc.elements(c).next().is_some());
    if fallback {
        pick("Fallback").or_else(|| pick("Choice"))
    } else {
        pick("Choice").or_else(|| pick("Fallback"))
    }
}

/// What stands for an `mc:AlternateContent` when the prefixes in `known` can be drawn: the first choice that asks for
/// no other, or the fallback, or anything.
pub fn choice(doc: &Doc, id: Id, known: &[&str]) -> Option<Id> {
    let ours = |c: &Id| doc.is(*c, Ns::Mc, "Choice") && doc.plain(*c, "Requires").is_some_and(|r| r.split_whitespace().all(|p| known.contains(&p)));
    doc.children(id).find(ours).or_else(|| alternate(doc, id, true))
}

/// `table`, `chart`, `diagram`, `ole`, `chartex`..., from the graphic data URI.
pub fn frame_kind(doc: &Doc, frame: Id) -> String {
    let uri = path(doc, frame, &["graphic", "graphicData"]).and_then(|d| doc.plain(d, "uri")).unwrap_or_default().into_owned();
    uri.rsplit('/').next().unwrap_or_default().to_string()
}
