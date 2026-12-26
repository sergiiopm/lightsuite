//! Notes that the person adds and takes away. Everything is appended, as in [`crate::edit`].

use crate::edit::{bounds, drawing, note, Editing};
use crate::object::{key, one, text_string, Right};
use crate::order::{Gone, Kind, Note};
use crate::pdfium::Rect;
use crate::{Error, Outcome, Result};
use lopdf::{Dictionary, Object, ObjectId};
use std::collections::{BTreeMap, HashSet};

/// Points that a note may have. More is not a note.
const POINTS: usize = 200_000;

/// Adds notes, each to its page of the file.
pub fn add(bytes: &[u8], password: Option<&str>, notes: &[Note]) -> Result<Outcome> {
    let mut edit = Editing::start(bytes, password, Right::Note, 3)?;
    let (mut transparent, mut any) = (false, false);
    for one in notes {
        let empty = match one.kind {
            Kind::Ink => one.ink.iter().all(Vec::is_empty),
            _ => one.rects.is_empty(),
        };
        let fine = one.rects.iter().flatten().all(|n| n.is_finite()) && one.ink.iter().flatten().flatten().all(|n| n.is_finite());
        if !fine || one.ink.iter().map(Vec::len).sum::<usize>() + one.rects.len() > POINTS {
            return Err(Error::Refused("a note that cannot be drawn".into()));
        }
        if empty {
            continue;
        }
        let page = edit.own_page(one.page)?;
        let made = draw(&mut edit, page, one);
        edit.annotate(page, made)?;
        transparent |= one.kind == Kind::Highlight;
        any = true;
    }
    if any {
        edit.breaks_by_note(transparent)?;
    }
    edit.finish()
}

fn draw(edit: &mut Editing, page: ObjectId, from: &Note) -> Dictionary {
    let color = from.color.map(|c| f64::from(c.clamp(0.0, 1.0)));
    let [r, g, b] = color;
    let rects = || from.rects.iter();
    let corners = || rects().flat_map(|r| [(f64::from(r[0]), f64::from(r[1])), (f64::from(r[2]), f64::from(r[3]))]);
    let (name, area, content, extra) = match from.kind {
        Kind::Highlight => {
            let boxes: String = rects().map(|q| format!("{:.2} {:.2} {:.2} {:.2} re\n", q[0], q[1], q[2] - q[0], q[3] - q[1])).collect();
            let multiply = Dictionary::from_iter([("Type", Object::from("ExtGState")), ("BM", "Multiply".into())]);
            ("Highlight", bounds(corners(), 0.0), format!("/G0 gs {r} {g} {b} rg\n{boxes}f\n"), one("ExtGState", one("G0", multiply)))
        }
        Kind::Underline | Kind::Strike => {
            let line = |q: &Rect| {
                let (thick, up) = self::line(from.kind, q);
                format!("{thick:.2} w {:.2} {up:.2} m {:.2} {up:.2} l S\n", q[0], q[2])
            };
            let lines: String = rects().map(line).collect();
            let name = if from.kind == Kind::Underline { "Underline" } else { "StrikeOut" };
            (name, bounds(corners(), 1.0), format!("{r} {g} {b} RG\n{lines}"), Dictionary::new())
        }
        Kind::Comment => {
            let [l, _, _, t] = from.rects[0].map(f64::from);
            let area = [l, t - SIGN, l + SIGN, t];
            let content = format!(
                "{r} {g} {b} rg 0.15 0.16 0.18 RG 0.9 w 1 j\n{:.2} {:.2} m {:.2} {:.2} l {:.2} {:.2} l {:.2} {:.2} l {:.2} {:.2} l {:.2} {:.2} l {:.2} {:.2} l b\n",
                l + 1.0, t - 1.0, l + SIGN - 1.0, t - 1.0, l + SIGN - 1.0, t - 12.0, l + 9.0, t - 12.0, l + 5.0, t - SIGN + 1.0, l + 5.0, t - 12.0, l + 1.0, t - 12.0
            );
            ("Text", area, content, Dictionary::new())
        }
        Kind::Ink => {
            let mut content = format!("{r} {g} {b} RG 1 J 1 j\n");
            for stroke in from.ink.iter().filter(|s| !s.is_empty()) {
                let mut last = stroke[0];
                if stroke.len() == 1 {
                    content += &format!("{:.2} w {:.2} {:.2} m {:.2} {:.2} l S\n", last[2], last[0], last[1], last[0], last[1]);
                }
                for &point in &stroke[1..] {
                    content += &format!("{:.2} w {:.2} {:.2} m {:.2} {:.2} l S\n", (last[2] + point[2]) / 2.0, last[0], last[1], point[0], point[1]);
                    last = point;
                }
            }
            let thick = from.ink.iter().flatten().map(|p| p[2]).fold(0.0, f64::max);
            ("Ink", bounds(from.ink.iter().flatten().map(|p| (p[0], p[1])), thick / 2.0 + 0.5), content, Dictionary::new())
        }
    };
    let mut look = drawing(area, content, extra);
    if from.kind == Kind::Highlight {
        look.dict.set("Group", Dictionary::from_iter([("S", Object::from("Transparency"))]));
    }
    let look = edit.file.add(look);
    let mut d = note(name, page, area, color);
    match from.kind {
        Kind::Ink => {
            let list = |s: &Vec<[f64; 3]>| Object::Array(s.iter().flat_map(|p| [p[0], p[1]]).map(Object::from).collect());
            let points = from.ink.iter().flatten();
            let middle = points.clone().map(|p| p[2]).sum::<f64>() / points.count().max(1) as f64;
            d.set("InkList", from.ink.iter().filter(|s| !s.is_empty()).map(list).collect::<Vec<_>>());
            d.set("BS", Dictionary::from_iter([("W", Object::from(middle))]));
        }
        Kind::Comment => {
            d.set("Name", "Comment");
            // It keeps its size and stays up whatever the zoom and the turn of the page.
            d.set("F", 4 | 8 | 16);
        }
        // Upper left, upper right, lower left, lower right: the order viewers use, not the one in the standard.
        _ => d.set("QuadPoints", rects().flat_map(|&[l, b, r, t]| [l, t, r, t, l, b, r, b]).map(Object::from).collect::<Vec<_>>()),
    }
    if !from.text.is_empty() {
        d.set("Contents", text_string(&from.text));
    }
    if !from.author.is_empty() {
        d.set("T", text_string(&from.author));
    }
    if from.at.starts_with("D:") && from.at.is_ascii() {
        d.set("M", Object::string_literal(from.at.as_str()));
        d.set("CreationDate", Object::string_literal(from.at.as_str()));
    }
    d.set("AP", one("N", look));
    d
}

/// The side of the sign of a comment.
const SIGN: f64 = 18.0;

/// How thick the line of a mark is, and its height. The window draws the same in `marks.ts`.
fn line(kind: Kind, q: &Rect) -> (f64, f64) {
    let (low, high) = (f64::from(q[1]), f64::from(q[3]));
    let height = high - low;
    ((height * 0.07).clamp(0.6, 2.5), low + height * if kind == Kind::Underline { 0.08 } else { 0.42 })
}

/// Takes notes away by their place in the list of their page, with the window that they open and the answers they have.
pub fn remove(bytes: &[u8], password: Option<&str>, notes: &[Gone]) -> Result<Outcome> {
    let mut edit = Editing::start(bytes, password, Right::Note, 3)?;
    let mut pages: BTreeMap<usize, HashSet<usize>> = BTreeMap::new();
    for gone in notes {
        pages.entry(gone.page).or_default().insert(gone.index);
    }
    for (page, places) in pages {
        let page = edit.own_page(page)?;
        let list = edit.notes_of(page)?;
        let doc = edit.file.before();
        let kind = |o: &Object| crate::object::dict(doc, o).and_then(|d| key(doc, d, b"Subtype").as_name().ok().map(<[u8]>::to_vec));
        if places.iter().any(|&p| list.get(p).is_none_or(|o| matches!(kind(o).as_deref(), Some(b"Widget" | b"Link")))) {
            return Err(Error::Refused("that is not a note of the page".into()));
        }
        let mut out = places;
        // An answer may have its own.
        loop {
            let ids: HashSet<ObjectId> = out.iter().filter_map(|&p| list[p].as_reference().ok()).collect();
            let of = |o: &Object, name: &[u8]| {
                crate::object::dict(doc, o).and_then(|d| d.get(name).ok()?.as_reference().ok()).is_some_and(|id| ids.contains(&id))
            };
            let more: Vec<usize> = list
                .iter()
                .enumerate()
                .filter(|(at, o)| !out.contains(at) && (of(o, b"IRT") || (kind(o).as_deref() == Some(b"Popup") && of(o, b"Parent"))))
                .map(|(at, _)| at)
                .collect();
            if more.is_empty() {
                break;
            }
            out.extend(more);
        }
        let left = list.into_iter().enumerate().filter(|(at, _)| !out.contains(at)).map(|(_, o)| o).collect();
        edit.set_notes(page, left)?;
    }
    edit.finish()
}
