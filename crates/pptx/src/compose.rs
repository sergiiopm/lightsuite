//! Layouts and looks: adding ours to a deck, using the ones it brings, and the colors and fonts of its theme.

use serde::{Deserialize, Serialize};

use crate::deck::{a_prefix, child, parse, path, qualified, Deck};
use crate::error::{Error, Result};
use crate::ns::{classify, rel_kind, Ns};
use crate::package::{parse_rels, rels_path, resolve_target, RelTable};
use crate::shapes::{self, placeholder, Place};
use crate::template::{self, Composition};
use crate::xml::{escape_attr, Id, Patch};

/// The colors of a theme, in the order of the format.
pub const SLOTS: [&str; 12] = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

/// Colors and fonts that go together. What each color is for:
/// `dk1` text, `lt1` paper, `dk2` titles and the dark slides, `lt2` the tinted ones, `accent2` the
/// slide of a figure, `accent3` what is written on the dark ones, and the rest for charts.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Look {
    pub id: &'static str,
    pub colors: [&'static str; 12],
    /// Titles and text. All of them come with Windows.
    pub fonts: [&'static str; 2],
}

pub const LOOKS: [Look; 4] = [
    Look {
        id: "market",
        colors: ["12201C", "FFFFFF", "0F3D33", "DCEBE2", "0F3D33", "B3123F", "F4C7C1", "3F7D69", "E3A9A2", "5D6B66", "B3123F", "5D6B66"],
        fonts: ["Franklin Gothic Medium", "Arial"],
    },
    // Signs of a workshop: black, white and one yellow.
    Look {
        id: "workshop",
        colors: ["1A1A1A", "FFFFFF", "161616", "EBEBE8", "161616", "3D3D3B", "FFD21F", "8A8A84", "C79A00", "62625E", "1A1A1A", "62625E"],
        fonts: ["Bahnschrift", "Segoe UI"],
    },
    // A printed page: ink blue, a pale blue sheet and vermilion.
    Look {
        id: "notebook",
        colors: ["1C2233", "FFFFFF", "1E2F5C", "DFE8F2", "1E2F5C", "B8321A", "FBE3C2", "5B7DB1", "D98E5F", "5A6478", "B8321A", "5A6478"],
        fonts: ["Georgia", "Calibri"],
    },
    // A poster on a wall: red, and heavy letters.
    Look {
        id: "poster",
        colors: ["221515", "FFFFFF", "A51220", "F0E6DF", "A51220", "2B2527", "FFE9B8", "D4604A", "8C6A5D", "6E5C58", "A51220", "6E5C58"],
        fonts: ["Segoe UI Black", "Segoe UI"],
    },
];

/// The theme of a deck as it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Theme {
    /// Twelve, as `RRGGBB`.
    pub colors: Vec<String>,
    pub fonts: [String; 2],
}

/// A layout one can choose.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LayoutView {
    pub part: String,
    pub name: String,
}

const FOOTERS: [&str; 4] = ["dt", "ftr", "sldNum", "hdr"];

struct Hole {
    kind: String,
    idx: u32,
    /// `ph` and the name, to make one on the slide.
    ph: String,
    name: String,
    at: Option<Place>,
}

impl Deck {
    /// Adds one of our compositions to the first master.
    pub(crate) fn add_layout(&mut self, c: Composition, boxes: usize, lang: &str) -> Result<String> {
        let (xml, kind) = template::layout_part(c, boxes, lang).ok_or_else(|| Error::Invalid("no such composition".into()))?;
        let main = self.main.clone();
        let master = self.related(&main, "slideMaster").ok_or_else(|| Error::Invalid("no master".into()))?;
        let part = self.free_name("ppt/slideLayouts/slideLayout1.xml");
        self.add_part(&part, xml, &kind, &[("slideMaster", &master)])?;
        self.list_layout(&master, &part)?;
        if c == Composition::Table {
            self.add_table_style()?;
        }
        Ok(part)
    }

    /// The highest number of masters and layouts, which share one list for the whole deck.
    pub(crate) fn top_id(&self) -> Result<u32> {
        let main = &self.main;
        let mut top = 2_147_483_648u32;
        let masters: Vec<String> = self.rels(main).iter().filter(|r| rel_kind(&r.rel_type) == "slideMaster").map(|r| resolve_target(main, &r.target)).collect();
        for p in masters.iter().chain([main]).filter(|p| self.exists(p)) {
            let text = self.text(p)?;
            let doc = parse(p, &text)?;
            let ids = doc.descendants(0).filter(|&n| doc.is_element(n) && matches!(doc.local(n), "sldLayoutId" | "sldMasterId"));
            top = ids.filter_map(|n| doc.plain(n, "id")?.parse().ok()).fold(top, u32::max);
        }
        Ok(top)
    }

    /// Puts a layout at the end of the ones of a master.
    pub(crate) fn list_layout(&mut self, master: &str, part: &str) -> Result<()> {
        let name = rels_path(master);
        let old = self.text(&name)?;
        let mut table = RelTable::new(master, parse_rels(&old), false);
        let rel = table.link_part("slideLayout", part);
        self.put(&name, table.write(Some(&old)))?;

        let top = self.top_id()?;
        let text = self.text(master)?;
        let doc = parse(master, &text)?;
        let root = doc.root().unwrap_or(0);
        let p = qualified(&doc, root).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let r = doc.root_decls().into_iter().find(|(_, u)| classify(u) == Ns::R).map_or("r", |(p, _)| p);
        let entry = format!("<{p}sldLayoutId id=\"{}\" {r}:id=\"{}\"/>", top.saturating_add(1), escape_attr(&rel));
        let mut patch = Patch::new(&doc);
        match child(&doc, root, "sldLayoutIdLst") {
            Some(l) => patch.append(l, &entry),
            None => {
                let after = child(&doc, root, "clrMap").ok_or_else(|| Error::Invalid("a master without colors".into()))?;
                patch.replace(doc.span(after).end..doc.span(after).end, format!("<{p}sldLayoutIdLst>{entry}</{p}sldLayoutIdLst>"));
            }
        }
        let out = patch.finish();
        self.put(master, out)
    }

    fn add_table_style(&mut self) -> Result<()> {
        let main = self.main.clone();
        let Some(part) = self.related(&main, "tableStyles") else { return Ok(()) };
        let text = self.text(&part)?;
        if text.contains(template::TABLE_STYLE) {
            return Ok(());
        }
        let doc = parse(&part, &text)?;
        let mut patch = Patch::new(&doc);
        patch.append(doc.root().unwrap_or(0), &template::table_style());
        let out = patch.finish();
        self.put(&part, out)
    }

    /// Every layout of the deck, master after master.
    pub fn layouts(&self) -> Vec<LayoutView> {
        let mut out = Vec::new();
        for m in self.rels(&self.main).iter().filter(|r| !r.external && rel_kind(&r.rel_type) == "slideMaster") {
            let master = resolve_target(&self.main, &m.target);
            let Ok(text) = self.text(&master) else { continue };
            let Ok(doc) = parse(&master, &text) else { continue };
            let rels = self.rels(&master);
            let Some(list) = doc.root().and_then(|r| child(&doc, r, "sldLayoutIdLst")) else { continue };
            for e in doc.elements(list) {
                let rel = doc.attr(e, Ns::R, "id").and_then(|id| rels.iter().find(|r| r.id == id));
                let Some(part) = rel.map(|r| resolve_target(&master, &r.target)) else { continue };
                if !self.sound(&part) {
                    continue;
                }
                let name = self.text(&part).ok().and_then(|t| {
                    let doc = parse(&part, &t).ok()?;
                    let name = doc.plain(child(&doc, doc.root()?, "cSld")?, "name")?.into_owned();
                    Some(name)
                });
                out.push(LayoutView { part, name: name.unwrap_or_default() });
            }
        }
        out
    }

    fn check_layout(&self, layout: &str) -> Result<()> {
        let known = self.layouts().iter().any(|l| l.part == layout);
        known.then_some(()).ok_or_else(|| Error::Invalid("not a layout of this deck".into()))
    }

    fn holes_of(&self, layout: &str) -> Result<Vec<Hole>> {
        let master = self.related(layout, "slideMaster");
        let texts = std::iter::once(layout.to_string()).chain(master).map(|p| self.text(&p)).collect::<Result<Vec<_>>>()?;
        let docs = texts.iter().map(|t| parse(layout, t)).collect::<Result<Vec<_>>>()?;
        let all = docs.iter().collect::<Vec<_>>();
        let doc = &docs[0];
        let tree = doc.root().and_then(|r| path(doc, r, &["cSld", "spTree"])).unwrap_or(0);
        let mut out = Vec::new();
        for n in doc.elements(tree) {
            let Some((kind, idx)) = placeholder(doc, n).filter(|p| !FOOTERS.contains(&p.0.as_str())) else { continue };
            let nv = doc.elements(n).find(|&c| doc.local(c).starts_with("nv"));
            let Some(ph) = nv.and_then(|v| path(doc, v, &["nvPr", "ph"])) else { continue };
            // The size of a hint says nothing on a slide.
            let attrs: String = doc.attrs(ph).iter().filter(|a| a.name != "hasCustomPrompt").map(|a| format!(" {}=\"{}\"", a.name, escape_attr(&doc.attr_value(a)))).collect();
            let name = nv.and_then(|v| child(doc, v, "cNvPr")).and_then(|c| doc.plain(c, "name")).unwrap_or_default().into_owned();
            let at = shapes::xfrm(doc, n).and_then(|x| shapes::read_place(doc, x, shapes::Space::PAGE)).or_else(|| {
                let m = all.get(1)?;
                let up = shapes::inherited(m, &(kind.clone(), idx), true)?;
                shapes::read_place(m, shapes::xfrm(m, up)?, shapes::Space::PAGE)
            });
            out.push(Hole { kind, idx, ph: attrs, name, at });
        }
        Ok(out)
    }

    /// An empty slide with the places of a layout, after another one.
    pub fn insert_from_layout(&mut self, id: u32, layout: &str, after: u32) -> Result<()> {
        self.check_layout(layout)?;
        self.whole(|deck| {
            deck.insert_slide(id, layout)?;
            let ids = deck.slide_ids()?;
            let part = ids.iter().find(|s| s.0 == id).map(|s| s.1.clone()).ok_or_else(|| Error::Invalid("no slide".into()))?;
            let holes = deck.holes_of(layout)?;
            deck.add_holes(&part, holes.iter())?;
            deck.follow_footers(&part, Some(after))?;
            let to = ids.iter().position(|s| s.0 == after).map_or(ids.len() - 1, |i| i + 1);
            deck.move_slide(ids.len() - 1, to.min(ids.len() - 1))
        })
    }

    fn add_holes<'h>(&mut self, part: &str, holes: impl Iterator<Item = &'h Hole>) -> Result<()> {
        let lang = self.language();
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let root = doc.root().unwrap_or(0);
        let tree = path(&doc, root, &["cSld", "spTree"]).ok_or_else(|| Error::Invalid("a slide without shapes".into()))?;
        let a = a_prefix(&doc);
        let p = qualified(&doc, root).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let mut id = doc.descendants(tree).filter(|&n| doc.is_element(n) && doc.local(n) == "cNvPr").filter_map(|n| doc.plain(n, "id")?.parse::<u32>().ok()).max().unwrap_or(1);
        let mut out = String::new();
        for h in holes {
            id += 1;
            // Only what is written has text; a place for a picture or a table waits for it.
            let body = if matches!(h.kind.as_str(), "pic" | "tbl" | "chart" | "dgm" | "media" | "clipArt") {
                String::new()
            } else {
                format!("<{p}txBody><{a}bodyPr/><{a}lstStyle/><{a}p><{a}endParaRPr lang=\"{lang}\"/></{a}p></{p}txBody>")
            };
            out.push_str(&format!(
                "<{p}sp><{p}nvSpPr><{p}cNvPr id=\"{id}\" name=\"{}\"/><{p}cNvSpPr><{a}spLocks noGrp=\"1\"/></{p}cNvSpPr><{p}nvPr><{p}ph{}/></{p}nvPr></{p}nvSpPr><{p}spPr/>{body}</{p}sp>",
                escape_attr(&h.name),
                h.ph
            ));
        }
        if out.is_empty() {
            return Ok(());
        }
        let out = if doc.root_decls().iter().any(|(_, u)| classify(u) == Ns::A) {
            out
        } else {
            out.replace(&format!("<{p}sp>"), &format!("<{p}sp xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">"))
        };
        let mut patch = Patch::new(&doc);
        // After the last shape, before what extends the tree.
        let end = child(&doc, tree, "extLst").map_or(doc.inner(tree).end, |e| doc.span(e).start);
        patch.replace(end..end, out);
        let out = patch.finish();
        self.put(part, out)
    }

    /// Puts a slide on another layout. What has a place there goes to it; the rest stays where it was.
    pub fn change_layout(&mut self, index: usize, layout: &str) -> Result<()> {
        self.check_layout(layout)?;
        self.whole(|deck| deck.relayout(index, layout))
    }

    fn relayout(&mut self, index: usize, layout: &str) -> Result<()> {
        let part = self.slides()?.into_iter().nth(index).ok_or_else(|| Error::Invalid("no such slide".into()))?;
        if self.related(&part, "slideLayout").is_some_and(|l| l.eq_ignore_ascii_case(layout)) {
            return Ok(());
        }
        let holes = self.holes_of(layout)?;
        let places = self.shapes(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let tree = doc.root().and_then(|r| path(&doc, r, &["cSld", "spTree"])).ok_or_else(|| Error::Invalid("a slide without shapes".into()))?;
        let a = a_prefix(&doc);
        let title = |k: &str| matches!(k, "title" | "ctrTitle");
        let words = |k: &str| matches!(k, "body" | "obj" | "subTitle");
        struct Held {
            node: Id,
            kind: String,
            idx: u32,
            empty: bool,
        }
        let held: Vec<Held> = doc
            .elements(tree)
            .filter(|&n| shapes::is_shape(&doc, n))
            .filter_map(|n| {
                let (kind, idx) = placeholder(&doc, n).filter(|p| !FOOTERS.contains(&p.0.as_str()))?;
                let empty = doc.local(n) == "sp" && child(&doc, n, "txBody").is_none_or(|b| crate::text::plain(&doc, b).trim().is_empty());
                Some(Held { node: n, kind, idx, empty })
            })
            .collect();
        // What each place takes: a place of its kind first, then one that holds anything.
        let takes = |h: &Held, to: &Hole, loose: bool| {
            let what = match doc.local(h.node) {
                "pic" => "pic".to_string(),
                "graphicFrame" => match shapes::frame_kind(&doc, h.node).as_str() {
                    "table" => "tbl".into(),
                    "diagram" => "dgm".into(),
                    k => k.to_string(),
                },
                _ => h.kind.clone(),
            };
            if title(&h.kind) || title(&to.kind) {
                return title(&h.kind) && title(&to.kind);
            }
            if !words(&what) {
                return to.kind == what || (loose && to.kind == "obj");
            }
            (to.kind == h.kind && doc.local(h.node) == "sp") || (loose && words(&to.kind))
        };
        let mut goes: Vec<Option<usize>> = vec![None; held.len()];
        for (full, same, loose) in [(true, true, true), (true, false, false), (true, false, true), (false, true, true), (false, false, true)] {
            for (i, h) in held.iter().enumerate().filter(|(_, h)| h.empty != full) {
                if goes[i].is_none() {
                    goes[i] = holes.iter().enumerate().position(|(n, to)| !goes.contains(&Some(n)) && (!same || to.idx == h.idx || title(&h.kind)) && takes(h, to, loose));
                }
            }
        }
        let mut patch = Patch::new(&doc);
        for (h, to) in held.iter().zip(&goes) {
            let nv = doc.elements(h.node).find(|&c| doc.local(c).starts_with("nv"));
            let own = shapes::xfrm(&doc, h.node);
            let holder = if doc.local(h.node) == "graphicFrame" { None } else { child(&doc, h.node, "spPr") };
            let write = |patch: &mut Patch, x: f64, y: f64, w: f64, high: f64, rot: f64| {
                let turn = if rot == 0.0 { String::new() } else { format!(" rot=\"{}\"", (rot * 60_000.0).round()) };
                let inner = format!("<{a}off x=\"{}\" y=\"{}\"/><{a}ext cx=\"{}\" cy=\"{}\"/>", x.round(), y.round(), w.round(), high.round());
                match (own, holder) {
                    (Some(o), _) => patch.set_inner(o, &inner),
                    (None, Some(s)) => {
                        let xml = crate::deck::bind(&doc, format!("<{a}xfrm{turn}>{inner}</{a}xfrm>"));
                        if doc.self_closed(s) {
                            patch.set_inner(s, &xml);
                        } else {
                            patch.replace(doc.inner(s).start..doc.inner(s).start, xml);
                        }
                    }
                    _ => {}
                }
            };
            match to.map(|n| &holes[n]) {
                Some(to) => {
                    if let Some(ph) = nv.and_then(|v| path(&doc, v, &["nvPr", "ph"])) {
                        let name = qualified(&doc, ph);
                        patch.replace(doc.span(ph), format!("<{name}{}/>", to.ph));
                    }
                    match (doc.local(h.node), own, to.at) {
                        ("sp", Some(x), Some(_)) => patch.remove(x),
                        // A picture keeps its shape inside its new place.
                        ("pic" | "graphicFrame", Some(x), Some(at)) => {
                            if let Some(was) = shapes::read_place(&doc, x, shapes::Space::PAGE) {
                                if matches!(doc.local(h.node), "pic") {
                                    let k = (at.w / was.w.max(1.0)).min(at.h / was.h.max(1.0));
                                    let (w, high) = (was.w * k, was.h * k);
                                    write(&mut patch, at.x + (at.w - w) / 2.0, at.y + (at.h - high) / 2.0, w, high, was.rot);
                                } else if shapes::frame_kind(&doc, h.node) == "table" {
                                    write(&mut patch, at.x, at.y, was.w, was.h, 0.0);
                                } else {
                                    write(&mut patch, at.x, at.y, at.w, at.h, 0.0);
                                }
                            }
                        }
                        _ => {}
                    }
                }
                None if h.empty => patch.remove(h.node),
                None if own.is_none() => {
                    let id = shapes::shape_id(&doc, h.node).unwrap_or(0);
                    let mine = places.iter().filter(|s| s.id == id).find(|s| shapes::copies(&doc, s.key()).first() == Some(&h.node));
                    if let Some(at) = mine.and_then(|s| s.place) {
                        write(&mut patch, at.x, at.y, at.w, at.h, at.rot);
                    }
                }
                None => {}
            }
        }
        if !patch.is_empty() {
            let out = patch.finish();
            self.put(&part, out)?;
        }
        self.add_holes(&part, holes.iter().enumerate().filter(|(n, _)| !goes.contains(&Some(*n))).map(|(_, h)| h))?;
        self.set_layout(&part, layout)
    }

    fn themes(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for m in self.rels(&self.main).iter().filter(|r| !r.external && rel_kind(&r.rel_type) == "slideMaster") {
            let theme = self.related(&resolve_target(&self.main, &m.target), "theme");
            out.extend(theme.filter(|t| !out.contains(t)));
        }
        out
    }

    /// Colors and fonts of the first theme.
    pub fn theme(&self) -> Result<Theme> {
        let part = self.themes().into_iter().next().ok_or_else(|| Error::Invalid("no theme".into()))?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let root = doc.root().unwrap_or(0);
        let scheme = path(&doc, root, &["themeElements", "clrScheme"]);
        let color = |slot: &str| {
            let c = doc.elements(child(&doc, scheme?, slot)?).next()?;
            doc.plain(c, "lastClr").or_else(|| doc.plain(c, "val")).map(|v| v.to_uppercase())
        };
        let font = |list: &str| {
            let latin = path(&doc, root, &["themeElements", "fontScheme", list, "latin"])?;
            doc.plain(latin, "typeface").map(|v| v.into_owned())
        };
        Ok(Theme {
            colors: SLOTS.iter().map(|s| color(s).filter(|c| is_hex(c)).unwrap_or_else(|| "000000".into())).collect(),
            fonts: [font("majorFont").unwrap_or_default(), font("minorFont").unwrap_or_default()],
        })
    }

    /// Writes colors and fonts in every theme of the slides, and only what is not as it was.
    pub fn set_theme(&mut self, new: &Theme) -> Result<()> {
        if new.colors.len() != SLOTS.len() || !new.colors.iter().all(|c| is_hex(c)) {
            return Err(Error::Invalid("not the colors of a theme".into()));
        }
        if new.fonts.iter().any(|f| f.trim().is_empty() || f.len() > 80 || f.chars().any(char::is_control)) {
            return Err(Error::Invalid("not a font".into()));
        }
        for part in self.themes() {
            let text = self.text(&part)?;
            let doc = parse(&part, &text)?;
            let root = doc.root().unwrap_or(0);
            let a = a_prefix(&doc);
            let mut patch = Patch::new(&doc);
            if let Some(scheme) = path(&doc, root, &["themeElements", "clrScheme"]) {
                for (slot, want) in SLOTS.iter().zip(&new.colors) {
                    let Some(node) = child(&doc, scheme, slot) else { continue };
                    let c = doc.elements(node).next();
                    let now = c.and_then(|c| doc.plain(c, "lastClr").or_else(|| doc.plain(c, "val")));
                    if !now.is_some_and(|n| n.eq_ignore_ascii_case(want)) {
                        patch.set_inner(node, &format!("<{a}srgbClr val=\"{}\"/>", want.to_uppercase()));
                    }
                }
            }
            for (list, want) in ["majorFont", "minorFont"].iter().zip(&new.fonts) {
                let Some(latin) = path(&doc, root, &["themeElements", "fontScheme", list, "latin"]) else { continue };
                if doc.plain(latin, "typeface").is_none_or(|t| t != *want) {
                    // Its `panose` was of the other font.
                    patch.replace(doc.span(latin), format!("<{a}latin typeface=\"{}\"/>", escape_attr(want)));
                }
            }
            if !patch.is_empty() {
                let out = patch.finish();
                self.put(&part, out)?;
            }
        }
        Ok(())
    }
}

fn is_hex(c: &str) -> bool {
    c.len() == 6 && c.chars().all(|c| c.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn light(hex: &str) -> f64 {
        let n = u32::from_str_radix(hex, 16).unwrap();
        let part = |s: u32| {
            let c = f64::from(n >> s & 0xFF) / 255.0;
            if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
        };
        0.2126 * part(16) + 0.7152 * part(8) + 0.0722 * part(0)
    }

    /// What the layouts write on what, in every look.
    #[test]
    fn every_look_can_be_read() {
        for look in LOOKS {
            let of = |slot: &str| look.colors[SLOTS.iter().position(|s| *s == slot).unwrap()];
            for (ink, paper, least) in [
                ("dk1", "lt1", 7.0), ("dk1", "lt2", 7.0), ("dk2", "lt1", 7.0), ("dk2", "lt2", 5.5), ("lt1", "dk2", 7.0), ("accent3", "dk2", 5.5),
                ("accent3", "accent2", 4.0), ("lt1", "accent2", 5.5), ("hlink", "lt1", 4.5), ("accent6", "lt2", 4.5),
            ] {
                let (a, b) = (light(of(ink)), light(of(paper)));
                let ratio = (a.max(b) + 0.05) / (a.min(b) + 0.05);
                assert!(ratio >= least, "{} {ink} on {paper}: {ratio:.2}", look.id);
            }
        }
    }
}
