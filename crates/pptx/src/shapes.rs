//! Shapes of a slide with their text and resolved position.

use serde::{Deserialize, Serialize};

use crate::deck::{child, path};
use crate::ns::Ns;
use crate::text;
use crate::xml::{Doc, Id};

pub use drawing::place::Place;
pub(crate) use drawing::place::{alternate, flag, frame_kind, group_space, is_shape, nv, pair, placeless, read_place, shape_id, xfrm, xfrm_holder, Local, Space};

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

pub fn list(docs: &[&Doc]) -> Vec<Shape> {
    let mut out = Vec::new();
    let tree = docs.first().and_then(|d| path(d, d.root()?, &["cSld", "spTree"]));
    if let Some(tree) = tree {
        walk(docs, tree, Space::PAGE, 0, &mut out);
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
                place = read_place(docs[i], x, if i == 0 { space } else { Space::PAGE });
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

