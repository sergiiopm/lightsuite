//! Whole slides on their way to another deck, or to another place of theirs, with everything that hangs from them.
//!
//! The clipboard keeps the deck as it was when they were copied, which shares its bytes, so nothing is read until they
//! are put somewhere. They take the look of the deck they come to, as in PowerPoint, or keep the one they had.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{Mutex, PoisonError};

use serde::Serialize;

use crate::clip::{alone, rel_values, relinked};
use crate::deck::{a_prefix, child, parse, path, qualified, Deck};
use crate::error::{Error, Result};
use crate::lines::Compositions;
use crate::ns::{self, rel_kind, Ns};
use crate::package::{parse_rels, relative_target, rels_path, resolve_target, ContentTypes, RelTable, CONTENT_TYPES};
use crate::shapes::{self, placeholder, ShapeKey};
use crate::xml::{escape_attr, Doc, Id, Patch};

/// Parts that a slide shares with others. They come only when somebody decides that they do.
const OF_THE_DECK: [&str; 6] = ["slide", "slideLayout", "slideMaster", "notesMaster", "theme", "presentation"];
const FOOTERS: [&str; 4] = ["dt", "ftr", "sldNum", "hdr"];
/// Masters and layouts are numbered from here, all in one list.
const FIRST_ID: u32 = 2_147_483_648;

/// Slides on the clipboard.
pub struct Carried {
    /// Behind a lock because it remembers what it reads, and any deck may ask for it.
    deck: Mutex<Deck>,
    /// Their places in that deck.
    slides: Vec<usize>,
    pub(crate) from: u64,
    known: Compositions,
}

/// What became of the slides that came in.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Arrived {
    /// They do not look as where they come from.
    pub other_look: bool,
    /// The shapes whose link went to a slide that did not come.
    pub links: Vec<String>,
    /// Parts that were not in the file they come from.
    pub missing: Vec<String>,
    /// The two files are written in dialects that cannot be mixed, so nothing came.
    pub refused: bool,
}

/// How a slide of another size goes on this one: `k` and the margins are for what is loose, and the sides for what a layout places.
struct Fit {
    k: f64,
    dx: f64,
    dy: f64,
    sides: [f64; 2],
}

impl Fit {
    /// None when both are the same size.
    fn between(from: (i64, i64), to: (i64, i64)) -> Option<Fit> {
        if from == to {
            return None;
        }
        let [w, h, to_w, to_h] = [from.0, from.1, to.0, to.1].map(|v| v.max(1) as f64);
        let sides = [to_w / w, to_h / h];
        let k = sides[0].min(sides[1]);
        Some(Fit { k, dx: (to_w - w * k) / 2.0, dy: (to_h - h * k) / 2.0, sides })
    }

    fn letters(&self, size: &str) -> Option<String> {
        Some((size.parse::<f64>().ok()? * self.k).round().clamp(100.0, 400_000.0).to_string())
    }
}

fn number(doc: &Doc, n: Id, name: &str) -> f64 {
    doc.plain(n, name).and_then(|v| v.parse().ok()).unwrap_or(0.0)
}

/// The shapes that are not in a group, in every branch of what has alternatives.
fn tops(doc: &Doc, of: Id, out: &mut Vec<Id>) {
    for n in doc.elements(of) {
        if shapes::is_shape(doc, n) {
            out.push(n);
        } else if doc.is(n, Ns::Mc, "AlternateContent") {
            doc.elements(n).for_each(|branch| tops(doc, branch, out));
        }
    }
}

fn place_tops(doc: &Doc, patch: &mut Patch, off: impl Fn(f64, f64) -> [f64; 2], ext: impl Fn(f64, f64) -> [f64; 2]) {
    let mut all = Vec::new();
    if let Some(tree) = doc.root().and_then(|r| path(doc, r, &["cSld", "spTree"])) {
        tops(doc, tree, &mut all);
    }
    for x in all.into_iter().filter_map(|n| shapes::xfrm(doc, n)) {
        if let Some(o) = child(doc, x, "off") {
            let [a, b] = off(number(doc, o, "x"), number(doc, o, "y"));
            patch.set_attr(o, "x", &a.round().to_string());
            patch.set_attr(o, "y", &b.round().to_string());
        }
        if let Some(e) = child(doc, x, "ext") {
            let [a, b] = ext(number(doc, e, "cx"), number(doc, e, "cy"));
            patch.set_attr(e, "cx", &a.round().to_string());
            patch.set_attr(e, "cy", &b.round().to_string());
        }
    }
}

/// A slide on paper of another size. What takes its place from a layout has nothing to change. `sizes`: of loose letters, by level.
fn fit_slide(text: &str, fit: &Fit, sizes: &[u32]) -> Result<String> {
    let doc = parse("", text)?;
    let mut patch = Patch::new(&doc);
    place_tops(&doc, &mut patch, |x, y| [x * fit.k + fit.dx, y * fit.k + fit.dy], |w, h| [w * fit.k, h * fit.k]);
    if (fit.k - 1.0).abs() < 1e-6 {
        return Ok(patch.finish());
    }
    let a = a_prefix(&doc);
    for n in doc.descendants(0).filter(|&n| doc.is_element(n)) {
        match doc.local(n) {
            "gridCol" => patch.set_attr(n, "w", &(number(&doc, n, "w") * fit.k).round().to_string()),
            "tr" if doc.plain(n, "h").is_some() => patch.set_attr(n, "h", &(number(&doc, n, "h") * fit.k).round().to_string()),
            "rPr" | "endParaRPr" | "defRPr" => {
                if let Some(size) = doc.plain(n, "sz").and_then(|s| fit.letters(&s)) {
                    patch.set_attr(n, "sz", &size);
                }
            }
            "txBody" => {
                // What a place of the layout says is already of this size.
                let mut owner = doc.parent(n);
                while owner != 0 && !shapes::is_shape(&doc, owner) {
                    owner = doc.parent(owner);
                }
                if placeholder(&doc, owner).is_some() && doc.local(owner) == "sp" {
                    continue;
                }
                for p in doc.elements(n).filter(|&p| doc.local(p) == "p") {
                    let level = child(&doc, p, "pPr").map_or(0, |q| number(&doc, q, "lvl") as usize).min(8);
                    let own = path(&doc, n, &["lstStyle", &format!("lvl{}pPr", level + 1), "defRPr"]);
                    if own.is_some_and(|d| doc.plain(d, "sz").is_some()) {
                        continue;
                    }
                    let size = fit.letters(&sizes.get(level).unwrap_or(&1800).to_string()).unwrap_or_default();
                    for r in doc.elements(p) {
                        match doc.local(r) {
                            "endParaRPr" if doc.plain(r, "sz").is_none() => patch.set_attr(r, "sz", &size),
                            "r" | "br" | "fld" => match child(&doc, r, "rPr") {
                                Some(q) if doc.plain(q, "sz").is_none() => patch.set_attr(q, "sz", &size),
                                Some(_) => {}
                                None if doc.self_closed(r) => patch.set_inner(r, &format!("<{a}rPr sz=\"{size}\"/>")),
                                None => patch.replace(doc.inner(r).start..doc.inner(r).start, format!("<{a}rPr sz=\"{size}\"/>")),
                            },
                            _ => {}
                        }
                    }
                }
            }
            _ => {}
        }
    }
    Ok(patch.finish())
}

/// A layout or a master, whose places follow each side.
fn fit_model(text: &str, fit: &Fit) -> Result<String> {
    let doc = parse("", text)?;
    let mut patch = Patch::new(&doc);
    let [rx, ry] = fit.sides;
    place_tops(&doc, &mut patch, |x, y| [x * rx, y * ry], |w, h| [w * rx, h * ry]);
    for n in doc.descendants(0).filter(|&n| doc.is_element(n) && matches!(doc.local(n), "rPr" | "endParaRPr" | "defRPr")) {
        if let Some(size) = doc.plain(n, "sz").and_then(|s| fit.letters(&s)) {
            patch.set_attr(n, "sz", &size);
        }
    }
    Ok(patch.finish())
}

/// The bytes of a part, in a number.
fn print_of(deck: &Deck, part: &str) -> u64 {
    let mut hash = DefaultHasher::new();
    deck.shared(part).ok().flatten().hash(&mut hash);
    hash.finish()
}

/// What makes a layout, a master or a theme look as it does: its text without what is only of its deck, and its pictures.
fn face(deck: &Deck, part: &str, text: &str) -> Result<String> {
    let doc = parse(part, text)?;
    let root = doc.root().unwrap_or(0);
    let mut patch = Patch::new(&doc);
    match doc.local(root) {
        "sldMaster" => child(&doc, root, "sldLayoutIdLst").into_iter().for_each(|l| patch.remove(l)),
        "theme" => patch.set_attr(root, "name", ""),
        _ => {}
    }
    let mut out = patch.finish();
    for r in deck.rels(part).iter().filter(|r| !matches!(rel_kind(&r.rel_type), "slideLayout" | "slideMaster" | "theme")) {
        out += &if r.external { format!("\n{} {}", r.id, r.target) } else { format!("\n{} {:x}", r.id, print_of(deck, &resolve_target(part, &r.target))) };
    }
    Ok(out)
}

/// The type of a layout, unless it is one of nobody else, and its name.
fn names_of(deck: &Deck, layout: &str) -> (Option<String>, String) {
    let read = || {
        let text = deck.text(layout).ok()?;
        let doc = parse(layout, &text).ok()?;
        let root = doc.root()?;
        let kind = doc.plain(root, "type").filter(|t| t != "cust").map(|t| t.into_owned());
        Some((kind, doc.plain(child(&doc, root, "cSld")?, "name").unwrap_or_default().into_owned()))
    };
    read().unwrap_or_default()
}

impl Deck {
    /// Slides to put elsewhere. Those that cannot be read stay.
    pub(crate) fn carry(&self, slides: Vec<usize>, from: u64, scripted: bool) -> Carried {
        Carried { deck: Mutex::new(self.clone()), slides, from, known: if scripted { self.compositions() } else { Vec::new() } }
    }

    /// Puts slides after another one, with these numbers, and leaves the rest of the deck as it was.
    /// `known`: the compositions of a deck with a script.
    pub(crate) fn put_slides(&mut self, carried: &Carried, same: bool, after: u32, ids: &[u32], keep: bool, known: &Compositions) -> Result<Arrived> {
        if ids.len() != carried.slides.len() || ids.is_empty() {
            return Err(Error::Invalid("each slide needs its number".into()));
        }
        let theirs = &*carried.deck.lock().unwrap_or_else(PoisonError::into_inner);
        let dialect = |d: &Deck| -> Result<bool> { Ok(parse(&d.main, &d.text(&d.main)?)?.root_decls().iter().any(|(_, u)| ns::is_strict(u))) };
        if dialect(self)? != dialect(theirs)? {
            return Ok(Arrived { refused: true, ..Arrived::default() });
        }
        self.whole(|deck| {
            let fit = Fit::between(theirs.size()?, deck.size()?);
            let mut going = Going { from: theirs, same, fit, copies: BTreeMap::new(), missing: BTreeSet::new(), layouts: HashMap::new(), written: Vec::new() };
            going.go(deck, carried, after, ids, keep, known)
        })
    }

    fn masters(&self) -> Vec<String> {
        let all = self.rels(&self.main);
        all.iter().filter(|r| !r.external && rel_kind(&r.rel_type) == "slideMaster").map(|r| resolve_target(&self.main, &r.target)).collect()
    }

    fn layouts_of(&self, master: &str) -> Vec<String> {
        let all = self.rels(master);
        all.iter().filter(|r| !r.external && rel_kind(&r.rel_type) == "slideLayout").map(|r| resolve_target(master, &r.target)).filter(|l| self.exists(l)).collect()
    }

    fn typed(&mut self, part: &str, kind: &str) -> Result<()> {
        let mut types = ContentTypes::parse(self.text(CONTENT_TYPES)?)?;
        types.ensure(part, kind);
        if types.changed() {
            self.put(CONTENT_TYPES, types.write())?;
        }
        Ok(())
    }

    /// Links the presentation to a part. `kind` is the type that the other file gave it.
    fn link_main(&mut self, kind: &str, part: &str) -> Result<String> {
        let main = self.main.clone();
        let name = rels_path(&main);
        let old = self.text(&name)?;
        let mut table = RelTable::new(&main, parse_rels(&old), false);
        let id = table.link_part(kind, part);
        self.put(&name, table.write(Some(&old)))?;
        Ok(id)
    }

    /// Changes a part, when there is something to change.
    fn rewrite_part(&mut self, part: &str, change: impl FnOnce(&Doc, &mut Patch)) -> Result<()> {
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let mut patch = Patch::new(&doc);
        change(&doc, &mut patch);
        if patch.is_empty() {
            return Ok(());
        }
        let out = patch.finish();
        self.put(part, out)
    }
}

/// How a slide goes on its layout.
#[derive(Clone)]
struct Seat {
    layout: String,
    /// It looks as it did.
    same: bool,
}

struct Going<'a> {
    from: &'a Deck,
    /// They are still in the deck they come from.
    same: bool,
    fit: Option<Fit>,
    copies: BTreeMap<String, String>,
    missing: BTreeSet<String>,
    layouts: HashMap<String, Seat>,
    /// Parts that may name a font.
    written: Vec<String>,
}

impl Going<'_> {
    fn go(&mut self, deck: &mut Deck, carried: &Carried, after: u32, ids: &[u32], keep: bool, known: &Compositions) -> Result<Arrived> {
        let mut arrived = Arrived::default();
        let slides: Vec<String> = carried.slides.iter().map(|&i| Ok(self.from.slide(i)?.1)).collect::<Result<_>>()?;
        let near = deck.order()?.iter().find(|s| s.0 == after).cloned().ok_or_else(|| Error::Invalid(format!("no slide {after}")))?.1;
        let seats: Vec<Seat> = slides.iter().map(|s| self.seat(deck, &near, s, keep, carried, known)).collect::<Result<_>>()?;
        // All of them have a name before any is linked, because one may lead to another.
        for part in &slides {
            self.name(deck, part)?;
        }
        let mut before = after;
        for (((part, seat), &id), &index) in slides.iter().zip(&seats).zip(ids).zip(&carried.slides) {
            let new = self.copies[part].clone();
            if deck.free_slide_id(Some(id))? != id {
                return Err(Error::Invalid(format!("slide id {id} is taken or out of range")));
            }
            let layout = self.from.related(part, "slideLayout");
            if let Some(l) = &layout {
                self.copies.insert(l.clone(), seat.layout.clone());
            }
            let gone = self.link(deck, part, &new)?;
            self.styles(deck, part)?;
            if !gone.is_empty() {
                let text = deck.text(&new)?;
                arrived.links.extend(linked_from(&text, &gone)?.into_iter().filter(|n| !arrived.links.contains(n)).collect::<Vec<_>>());
                let names = gone.into_iter().map(|id| (id, None)).collect();
                deck.put(&new, relinked(&text, &names)?)?;
            }
            if !seat.same {
                self.take_places(deck, index, &new, &seat.layout)?;
            }
            if !seat.same {
                arrived.other_look = true;
                deck.rewrite_part(&new, |doc, patch| {
                    let root = doc.root().unwrap_or(0);
                    path(doc, root, &["cSld", "bg"]).into_iter().for_each(|b| patch.remove(b));
                    if let Some(map) = child(doc, root, "clrMapOvr").filter(|&m| child(doc, m, "overrideClrMapping").is_some()) {
                        patch.set_inner(map, &format!("<{}masterClrMapping/>", a_prefix(doc)));
                    }
                })?;
                deck.prune(&new)?;
            }
            if let Some(fit) = &self.fit {
                let text = deck.text(&new)?;
                deck.put(&new, fit_slide(&text, fit, &self.loose_sizes())?)?;
            }
            let numbers = deck.renew(&new, id)?;
            if let Some(comments) = deck.related(&new, "comments") {
                self.authors(deck, &comments, id, numbers)?;
            }
            deck.list_slide(&new, id, before)?;
            before = id;
            self.written.push(new);
        }
        self.fonts(deck)?;
        arrived.missing = self.missing.iter().map(|m| m.rsplit('/').next().unwrap_or(m).to_string()).collect();
        Ok(arrived)
    }

    /// The size of loose letters in the deck they come from, by level.
    fn loose_sizes(&self) -> Vec<u32> {
        let read = || {
            let text = self.from.text(&self.from.main).ok()?;
            let doc = parse("", &text).ok()?;
            let style = child(&doc, doc.root()?, "defaultTextStyle")?;
            Some((1..10).map(|n| path(&doc, style, &[&format!("lvl{n}pPr"), "defRPr"]).and_then(|d| doc.plain(d, "sz")?.parse().ok()).unwrap_or(1800)).collect())
        };
        read().unwrap_or_else(|| vec![1800; 9])
    }

    // Parts.

    /// Gives a part a place in the deck, still as it was.
    fn name(&mut self, deck: &mut Deck, part: &str) -> Result<String> {
        let data = self.from.shared(part)?.ok_or_else(|| Error::MissingPart(part.into()))?;
        let kind = self.from.kind_of(part).unwrap_or_default();
        let new = deck.free_name(part);
        deck.put_bytes(&new, data);
        deck.typed(&new, &kind)?;
        self.copies.insert(part.into(), new.clone());
        Ok(new)
    }

    /// The relationships of a part that has just come, with the parts they lead to. Gives back the ones that lead nowhere.
    fn link(&mut self, deck: &mut Deck, part: &str, new: &str) -> Result<Vec<String>> {
        let name = rels_path(part);
        if !self.from.exists(&name) {
            return Ok(Vec::new());
        }
        let text = self.from.text(&name)?;
        let doc = parse(&name, &text)?;
        let mut patch = Patch::new(&doc);
        let mut gone = Vec::new();
        for e in doc.elements(doc.root().unwrap_or(0)) {
            if doc.plain(e, "TargetMode").is_some_and(|m| m == "External") {
                continue;
            }
            let kind = doc.plain(e, "Type").map(|t| rel_kind(&t).to_string()).unwrap_or_default();
            let old = resolve_target(part, &doc.plain(e, "Target").unwrap_or_default());
            let there = if let Some(copy) = self.copies.get(&old) {
                Some(copy.clone())
            } else if kind == "notesMaster" {
                Some(if self.same && deck.exists(&old) { old } else { deck.notes_master()? })
            } else if OF_THE_DECK.contains(&kind.as_str()) {
                (self.same && deck.exists(&old)).then_some(old)
            } else {
                Some(self.bring(deck, &old, &kind)?)
            };
            match there {
                Some(to) => patch.set_attr(e, "Target", &relative_target(new, &to)),
                None => {
                    gone.push(doc.plain(e, "Id").unwrap_or_default().into_owned());
                    patch.remove(e);
                }
            }
        }
        let out = patch.finish();
        deck.put(&rels_path(new), out)?;
        Ok(gone)
    }

    fn bring(&mut self, deck: &mut Deck, part: &str, kind: &str) -> Result<String> {
        let Some(data) = self.from.shared(part)? else {
            // It was missing there too. Its name must not be the one of something that is here.
            self.missing.insert(part.into());
            let new = deck.free_name(part);
            self.copies.insert(part.into(), new.clone());
            return Ok(new);
        };
        if matches!(kind, "image" | "media" | "video" | "audio") {
            let have = deck.exists(part) && deck.shared(part)?.is_some_and(|d| d == data);
            let new = if have { part.to_string() } else { deck.add_media(part, data, &self.from.kind_of(part).unwrap_or_default())? };
            self.copies.insert(part.into(), new.clone());
            return Ok(new);
        }
        let new = self.name(deck, part)?;
        let gone = self.link(deck, part, &new)?;
        if !gone.is_empty() {
            let text = deck.text(&new)?;
            deck.put(&new, relinked(&text, &gone.into_iter().map(|id| (id, None)).collect())?)?;
        }
        Ok(new)
    }

    fn styles(&self, deck: &mut Deck, slide: &str) -> Result<()> {
        let text = self.from.text(slide)?;
        if !text.contains("tableStyleId") {
            return Ok(());
        }
        let Some(part) = self.from.related(&self.from.main, "tableStyles") else { return Ok(()) };
        let doc = parse(slide, &text)?;
        let table = self.from.text(&part)?;
        let styles = parse(&part, &table)?;
        let used: BTreeSet<String> = doc.descendants(0).filter(|&n| doc.is_element(n) && doc.local(n) == "tableStyleId").map(|n| doc.text_of(n).trim().to_string()).collect();
        for s in styles.elements(styles.root().unwrap_or(0)) {
            if let Some(id) = styles.plain(s, "styleId").filter(|i| used.contains(i.as_ref())) {
                deck.put_style(&id, &alone(&styles, s))?;
            }
        }
        Ok(())
    }

    // The look.

    fn seat(&mut self, deck: &mut Deck, near: &str, slide: &str, keep: bool, carried: &Carried, known: &Compositions) -> Result<Seat> {
        let chain = self.from.chain(slide);
        let (layout, master) = (&chain[1], &chain[2]);
        if let Some(done) = self.layouts.get(layout) {
            return Ok(done.clone());
        }
        let here = deck.chain(near)[2].clone();
        let seat = if !self.from.sound(layout) || !self.from.sound(master) {
            // There is no look to keep. It goes on the one of its neighbour.
            let any = deck.related(near, "slideLayout").ok_or_else(|| Error::Invalid("no layout".into()))?;
            Seat { layout: any, same: true }
        } else if self.same && deck.exists(layout) {
            Seat { layout: layout.clone(), same: true }
        } else if let Some(twin) = self.twin(deck, master, if keep { None } else { Some(&here) })? {
            Seat { layout: self.layout_in(deck, layout, &twin)?, same: true }
        } else if keep {
            self.bring_master(deck, master)?;
            Seat { layout: self.copies.get(layout).cloned().ok_or_else(|| Error::Invalid("a layout of no master".into()))?, same: true }
        } else if let Some(there) = self.like(deck, layout, &here, carried, known) {
            Seat { layout: there, same: false }
        } else {
            Seat { layout: self.layout_in(deck, layout, &here)?, same: false }
        };
        self.layouts.insert(layout.clone(), seat.clone());
        Ok(seat)
    }

    /// The layout of this deck that does the same: the same composition, then of the same type, then with the same name.
    fn like(&self, deck: &Deck, layout: &str, master: &str, carried: &Carried, known: &Compositions) -> Option<String> {
        if let Some((c, boxes, _)) = carried.known.iter().find(|k| k.2 == layout) {
            if let Some(k) = known.iter().find(|k| (k.0, k.1) == (*c, *boxes)) {
                return Some(k.2.clone());
            }
        }
        let (kind, name) = names_of(self.from, layout);
        let all: Vec<(String, (Option<String>, String))> = deck.layouts_of(master).into_iter().map(|l| { let n = names_of(deck, &l); (l, n) }).collect();
        let of_kind = || all.iter().filter(|(_, n)| kind.is_some() && n.0 == kind);
        let found = of_kind().find(|(_, n)| n.1 == name).or_else(|| of_kind().next()).or_else(|| all.iter().find(|(_, n)| !name.is_empty() && n.1 == name));
        found.map(|(l, _)| l.clone())
    }

    fn model(&self, part: &str) -> Result<String> {
        let text = self.from.text(part)?;
        self.fit.as_ref().map_or(Ok(text.clone()), |f| fit_model(&text, f))
    }

    /// The master of this deck that is the same one. `only`: whether it is that one.
    fn twin(&self, deck: &Deck, master: &str, only: Option<&str>) -> Result<Option<String>> {
        let theme_of = |d: &Deck, m: &str| -> Result<String> {
            let Some(theme) = d.related(m, "theme").filter(|t| d.sound(t)) else { return Ok(String::new()) };
            face(d, &theme, &d.text(&theme)?)
        };
        let own = (face(self.from, master, &self.model(master)?)?, theme_of(self.from, master)?);
        for m in deck.masters().into_iter().filter(|m| only.is_none_or(|o| o == m) && deck.sound(m)) {
            if face(deck, &m, &deck.text(&m)?)? == own.0 && theme_of(deck, &m)? == own.1 {
                return Ok(Some(m));
            }
        }
        Ok(None)
    }

    /// The same layout under a master of this deck, which gets it when it does not have it.
    fn layout_in(&mut self, deck: &mut Deck, layout: &str, master: &str) -> Result<String> {
        let text = self.model(layout)?;
        let own = face(self.from, layout, &text)?;
        for l in deck.layouts_of(master).into_iter().filter(|l| deck.sound(l)) {
            if face(deck, &l, &deck.text(&l)?)? == own {
                return Ok(l);
            }
        }
        if let Some(m) = self.from.related(layout, "slideMaster") {
            self.copies.insert(m, master.into());
        }
        let new = self.name(deck, layout)?;
        self.link(deck, layout, &new)?;
        deck.put(&new, text)?;
        deck.list_layout(master, &new)?;
        self.written.push(new.clone());
        Ok(new)
    }

    /// A master with its theme and all its layouts.
    fn bring_master(&mut self, deck: &mut Deck, master: &str) -> Result<()> {
        let layouts = self.from.layouts_of(master);
        let theme = self.from.related(master, "theme").filter(|t| self.from.exists(t));
        let all: Vec<String> = std::iter::once(master.to_string()).chain(layouts.iter().cloned()).chain(theme.clone()).collect();
        // Before its own is here, so that it is not one of them.
        let taken: BTreeSet<String> = deck.masters().iter().filter_map(|m| deck.related(m, "theme")).filter_map(|t| theme_name(deck, &t)).collect();
        for part in &all {
            self.name(deck, part)?;
        }
        for part in &all {
            let new = self.copies[part].clone();
            self.link(deck, part, &new)?;
            if Some(part) != theme.as_ref() {
                let text = self.model(part)?;
                deck.put(&new, text)?;
            }
            self.written.push(new);
        }
        if let Some(new) = theme.map(|t| self.copies[&t].clone()) {
            let name = theme_name(deck, &new).unwrap_or_default();
            if taken.contains(&name) {
                let free = (1..).map(|n| format!("{n}_{name}")).find(|n| !taken.contains(n)).unwrap_or_default();
                deck.rewrite_part(&new, |doc, patch| patch.set_attr(doc.root().unwrap_or(0), "name", &free))?;
            }
        }
        let new = self.copies[master].clone();
        let kind = self.from.rels(&self.from.main).into_iter().find(|r| rel_kind(&r.rel_type) == "slideMaster").map_or("slideMaster".into(), |r| r.rel_type);
        let rel = deck.link_main(&kind, &new)?;
        // Masters and layouts share their numbers in the whole deck.
        let mut next = deck.top_id()?;
        let mut number = || -> Result<u32> {
            next = next.max(FIRST_ID - 1).checked_add(1).ok_or_else(|| Error::Invalid("no number left for a layout".into()))?;
            Ok(next)
        };
        let id = number()?;
        let mut numbers = Vec::new();
        for _ in 0..=layouts.len() + 64 {
            numbers.push(number()?);
        }
        let own = deck.rels(&new);
        deck.rewrite_part(&new, |doc, patch| {
            let Some(list) = child(doc, doc.root().unwrap_or(0), "sldLayoutIdLst") else { return };
            for (e, n) in doc.elements(list).zip(&numbers) {
                let there = doc.attr(e, Ns::R, "id").is_some_and(|r| own.iter().any(|o| o.id == r));
                if there { patch.set_attr(e, "id", &n.to_string()) } else { patch.remove(e) }
            }
        })?;
        let main = deck.main.clone();
        deck.rewrite_part(&main, |doc, patch| {
            let Some(list) = child(doc, doc.root().unwrap_or(0), "sldMasterIdLst") else { return };
            let p = qualified(doc, list).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
            patch.append(list, &format!("<{p}sldMasterId id=\"{id}\" {}:id=\"{}\"/>", r_prefix(doc), escape_attr(&rel)));
        })
    }

    /// Takes the places of the layout that is here. One that has none for a text or a picture leaves it where it was.
    fn take_places(&self, deck: &mut Deck, index: usize, slide: &str, layout: &str) -> Result<()> {
        let places = self.from.shapes(index)?;
        let model = deck.text(layout)?;
        let model = parse(layout, &model)?;
        let master = deck.related(layout, "slideMaster").and_then(|m| deck.text(&m).ok()).unwrap_or_else(|| "<none/>".into());
        let master = parse(layout, &master)?;
        let holes: Vec<(Id, (String, u32))> = {
            let mut all = Vec::new();
            model.root().and_then(|r| path(&model, r, &["cSld", "spTree"])).into_iter().for_each(|t| tops(&model, t, &mut all));
            all.into_iter().filter_map(|n| Some((n, placeholder(&model, n)?))).collect()
        };
        let above: Vec<String> = {
            let mut all = Vec::new();
            master.root().and_then(|r| path(&master, r, &["cSld", "spTree"])).into_iter().for_each(|t| tops(&master, t, &mut all));
            all.into_iter().filter_map(|n| Some(placeholder(&master, n)?.0)).collect()
        };
        let text = deck.text(slide)?;
        let doc = parse(slide, &text)?;
        let a = a_prefix(&doc);
        let mut patch = Patch::new(&doc);
        let mut used: Vec<Id> = Vec::new();
        let mut homeless = Vec::new();
        let family = |kind: &str| match kind {
            "title" | "ctrTitle" => 0,
            "body" | "subTitle" => 1,
            "obj" => 2,
            _ => 3,
        };
        for s in &places {
            let Some(own) = &s.placeholder else { continue };
            if FOOTERS.contains(&own.0.as_str()) {
                // They go where the layout or its master puts their kind, and stay where they were when neither has one.
                if !holes.iter().any(|h| h.1 .0 == own.0 && shapes::xfrm(&model, h.0).is_some()) && !above.contains(&own.0) {
                    homeless.push((s, own));
                }
                continue;
            }
            let by_number = holes.iter().find(|h| !used.contains(&h.0) && h.1 .1 == own.1 && (family(&h.1 .0) == 0) == (family(&own.0) == 0));
            // A title is a title whatever its number.
            let by_title = holes.iter().find(|h| family(&own.0) == 0 && family(&h.1 .0) == 0 && !used.contains(&h.0));
            match by_number.or(by_title) {
                Some(h) => used.push(h.0),
                None => homeless.push((s, own)),
            }
        }
        for (s, own) in homeless {
            let free = |test: &dyn Fn(&str) -> bool| holes.iter().find(|h| !used.contains(&h.0) && !FOOTERS.contains(&h.1 .0.as_str()) && test(&h.1 .0));
            let text = |k: &str| matches!(family(k), 1 | 2);
            let there = free(&|k| k == own.0).or_else(|| free(&|k| text(k) && text(&own.0)));
            for node in shapes::copies(&doc, s.key()) {
                let ph = shapes::nv(&doc, node).and_then(|v| path(&doc, v, &["nvPr", "ph"]));
                match (there, ph) {
                    (Some(h), Some(ph)) => {
                        let hole = shapes::nv(&model, h.0).and_then(|v| path(&model, v, &["nvPr", "ph"]));
                        let attrs: String = hole.map_or(&[][..], |p| model.attrs(p)).iter().filter(|a| a.name != "hasCustomPrompt").map(|a| format!(" {}=\"{}\"", a.name, escape_attr(&model.attr_value(a)))).collect();
                        patch.replace(doc.span(ph), format!("<{}{attrs}/>", qualified(&doc, ph)));
                    }
                    (None, Some(_)) if shapes::xfrm(&doc, node).is_none() && doc.local(node) != "graphicFrame" => {
                        if let (Some(p), Some(spr)) = (s.place, child(&doc, node, "spPr")) {
                            let xml = crate::arrange::xfrm_xml(&a, &shapes::Local { x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot, flip_h: p.flip_h, flip_v: p.flip_v });
                            let xml = crate::deck::bind(&doc, xml);
                            if doc.self_closed(spr) {
                                patch.set_inner(spr, &xml);
                            } else {
                                patch.replace(doc.inner(spr).start..doc.inner(spr).start, xml);
                            }
                        }
                    }
                    _ => {}
                }
            }
            used.extend(there.map(|h| h.0));
        }
        if patch.is_empty() {
            return Ok(());
        }
        let out = patch.finish();
        deck.put(slide, out)
    }

    // What the presentation keeps for its slides.

    /// The comments name who writes by a number of the deck. `numbers`: how the slide was and is known for them.
    fn authors(&mut self, deck: &mut Deck, comments: &str, slide: u32, numbers: Option<(u32, u32)>) -> Result<()> {
        let text = deck.text(comments)?;
        let doc = parse(comments, &text)?;
        let all: Vec<Id> = doc.descendants(0).filter(|&n| doc.is_element(n) && doc.plain(n, "authorId").is_some()).collect();
        let modern = doc.elements(doc.root().unwrap_or(0)).any(|n| doc.plain(n, "created").is_some());
        let kind = if modern { "authors" } else { "commentAuthors" };
        let Some(theirs) = self.from.related(&self.from.main, kind) else { return Ok(()) };
        let list = self.from.text(&theirs)?;
        let list = parse(&theirs, &list)?;
        let said = |d: &Doc, n: Id, name: &str| d.plain(n, name).unwrap_or_default().into_owned();
        let part = match deck.related(&deck.main, kind) {
            Some(p) => p,
            None => {
                // The same list with nobody in it.
                let root = list.root().unwrap_or(0);
                let mut patch = Patch::new(&list);
                list.elements(root).for_each(|a| patch.remove(a));
                let empty = patch.finish();
                let new = deck.free_part(&theirs);
                deck.put(&new, empty)?;
                deck.typed(&new, &self.from.kind_of(&theirs).unwrap_or_default())?;
                let rel = self.from.rels(&self.from.main).into_iter().find(|r| rel_kind(&r.rel_type) == kind).map(|r| r.rel_type).unwrap_or_default();
                deck.link_main(&rel, &new)?;
                new
            }
        };
        let have = deck.text(&part)?;
        let have = parse(&part, &have)?;
        let root = have.root().unwrap_or(0);
        let mut patch = Patch::new(&doc);
        let mut more = Patch::new(&have);
        if modern {
            let mut known: BTreeSet<String> = have.elements(root).map(|a| said(&have, a, "id").to_lowercase()).collect();
            for id in all.iter().map(|&n| said(&doc, n, "authorId")) {
                if known.insert(id.to_lowercase()) {
                    let author = list.elements(list.root().unwrap_or(0)).find(|&a| said(&list, a, "id").eq_ignore_ascii_case(&id));
                    author.into_iter().for_each(|a| more.append(root, &alone(&list, a)));
                }
            }
            for n in doc.descendants(0).filter(|&n| doc.is_element(n) && doc.local(n) == "sldMk") {
                patch.set_attr(n, "sldId", &slide.to_string());
                if let Some((_, new)) = numbers.filter(|v| doc.plain(n, "cId").is_some_and(|c| c == v.0.to_string())) {
                    patch.set_attr(n, "cId", &new.to_string());
                }
            }
        } else {
            let mut top = have.elements(root).filter_map(|a| said(&have, a, "id").parse::<u32>().ok()).max();
            let mut colors = have.elements(root).count();
            // Each author counts their comments in the whole deck.
            let mut people: BTreeMap<String, (String, u32)> = BTreeMap::new();
            let mut names: BTreeMap<(String, String), (String, String)> = BTreeMap::new();
            let mut writers: Vec<(Option<Id>, String, String)> = Vec::new();
            for &n in all.iter().filter(|&&n| doc.local(n) == "cm") {
                let (id, idx) = (said(&doc, n, "authorId"), said(&doc, n, "idx"));
                if !people.contains_key(&id) {
                    let author = list.elements(list.root().unwrap_or(0)).find(|&a| said(&list, a, "id") == id);
                    let Some(author) = author else { continue };
                    let who = |d: &Doc, a: Id| (said(d, a, "name"), said(d, a, "initials"));
                    let there = have.elements(root).find(|&a| who(&have, a) == who(&list, author));
                    let new = match there {
                        Some(a) => (said(&have, a, "id"), said(&have, a, "lastIdx").parse().unwrap_or(0)),
                        None => {
                            top = Some(top.map_or(0, |t| t.saturating_add(1)));
                            (top.unwrap_or(0).to_string(), 0)
                        }
                    };
                    writers.push((there, id.clone(), if there.is_none() { alone(&list, author) } else { String::new() }));
                    people.insert(id.clone(), new);
                }
                if let Some((new, last)) = people.get_mut(&id) {
                    *last += 1;
                    names.insert((id, idx), (new.clone(), last.to_string()));
                }
            }
            for &n in &all {
                if let Some((id, idx)) = names.get(&(said(&doc, n, "authorId"), said(&doc, n, "idx"))) {
                    patch.set_attr(n, "authorId", id);
                    patch.set_attr(n, "idx", idx);
                }
            }
            for (there, id, raw) in writers {
                let Some((new, last)) = people.get(&id) else { continue };
                match there {
                    Some(a) => more.set_attr(a, "lastIdx", &last.to_string()),
                    None => {
                        let one = Doc::fragment(&raw).map_err(|e| Error::Invalid(e.message.into()))?;
                        let mut own = Patch::new(&one);
                        for a in one.elements(0).take(1) {
                            own.set_attr(a, "id", new);
                            own.set_attr(a, "lastIdx", &last.to_string());
                            own.set_attr(a, "clrIdx", &colors.to_string());
                        }
                        colors += 1;
                        more.append(root, &own.finish());
                    }
                }
            }
        }
        let (own, others) = ((!patch.is_empty()).then(|| patch.finish()), (!more.is_empty()).then(|| more.finish()));
        if let Some(text) = own {
            deck.put(comments, text)?;
        }
        if let Some(text) = others {
            deck.put(&part, text)?;
        }
        Ok(())
    }

    /// Fonts that the other file carries inside and what came is written with.
    fn fonts(&mut self, deck: &mut Deck) -> Result<()> {
        let text = self.from.text(&self.from.main)?;
        if self.same || !text.contains("embeddedFontLst") {
            return Ok(());
        }
        let doc = parse(&self.from.main, &text)?;
        let Some(list) = child(&doc, doc.root().unwrap_or(0), "embeddedFontLst") else { return Ok(()) };
        let mut names = BTreeSet::new();
        for part in &self.written {
            let text = deck.text(part)?;
            names.extend(text.split("typeface=\"").skip(1).filter_map(|t| Some(t.split_once('"')?.0.to_lowercase())));
        }
        let rels = self.from.rels(&self.from.main);
        for font in doc.elements(list) {
            let Some(face) = child(&doc, font, "font").and_then(|f| doc.plain(f, "typeface")) else { continue };
            let main = deck.main.clone();
            let own = format!("<p:font typeface=\"{}\"", escape_attr(&face));
            if !names.contains(&face.to_lowercase()) || deck.text(&main)?.contains(&own) {
                continue;
            }
            let mut to = BTreeMap::new();
            for (_, _, id) in rel_values(&doc, font) {
                let Some(r) = rels.iter().find(|r| r.id == id && !r.external) else { continue };
                let new = self.bring(deck, &resolve_target(&self.from.main, &r.target), "font")?;
                to.insert(id, Some(deck.link_main(&r.rel_type, &new)?));
            }
            let xml = relinked(&alone(&doc, font), &to)?;
            deck.rewrite_part(&main, |doc, patch| {
                let root = doc.root().unwrap_or(0);
                if let Some(l) = child(doc, root, "embeddedFontLst") {
                    return patch.append(l, &xml);
                }
                if let Some(after) = child(doc, root, "smartTags").or_else(|| child(doc, root, "notesSz")) {
                    let p = qualified(doc, after).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
                    patch.replace(doc.span(after).end..doc.span(after).end, format!("<{p}embeddedFontLst>{xml}</{p}embeddedFontLst>"));
                }
            })?;
        }
        Ok(())
    }
}

fn r_prefix<'a>(doc: &Doc<'a>) -> &'a str {
    doc.root_decls().into_iter().find(|(_, u)| ns::classify(u) == Ns::R).map_or("r", |(p, _)| p)
}

fn theme_name(deck: &Deck, part: &str) -> Option<String> {
    let text = deck.text(part).ok()?;
    let doc = parse(part, &text).ok()?;
    doc.plain(doc.root()?, "name").map(|n| n.into_owned())
}

/// The names of the shapes with one of these relationships.
fn linked_from(text: &str, gone: &[String]) -> Result<Vec<String>> {
    let doc = parse("", text)?;
    let mut out: Vec<String> = Vec::new();
    for (n, _, id) in rel_values(&doc, 0) {
        if !gone.contains(&id) || !doc.local(n).starts_with("hlink") {
            continue;
        }
        let mut owner = n;
        while owner != 0 && !shapes::is_shape(&doc, owner) {
            owner = doc.parent(owner);
        }
        let name = shapes::nv(&doc, owner).and_then(|v| child(&doc, v, "cNvPr")).and_then(|c| doc.plain(c, "name")).unwrap_or_default().into_owned();
        if !out.contains(&name) {
            out.push(name);
        }
    }
    Ok(out)
}

/// The texts of a slide, to be measured with other letters.
pub(crate) fn texts_of(deck: &Deck, index: usize) -> Result<Vec<ShapeKey>> {
    Ok(deck.shapes(index)?.iter().filter(|s| s.kind == "sp" && s.text.as_ref().is_some_and(|t| !t.is_empty())).map(|s| s.key()).collect())
}
