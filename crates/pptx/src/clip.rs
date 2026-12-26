//! Shapes and pictures away from their slide, with everything they need to go to another one, also of another deck.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

use crate::arrange::{doc_ph, outer, piece, value_at, xfrm_xml};
use crate::deck::{a_prefix, child, parse, path, Deck};
use crate::error::{Error, Result};
use crate::media::{Link, Pic};
use crate::ns::{self, rel_kind, Ns};
use crate::package::{parse_rels, relative_target, rels_path, resolve_target, ContentTypes, RelTable, CONTENT_TYPES};
use crate::shapes::{self, Local, Place, ShapeKey};
use crate::xml::{escape_attr, Doc, Id, Patch};

/// Parts that belong to the deck and not to a shape. A shape can only point to them.
const OF_THE_DECK: &[&str] = &["slide", "slideLayout", "slideMaster", "notesSlide", "notesMaster", "theme", "presentation"];
/// How far a copy goes when its place is taken: 20 pixels.
const STEP: f64 = 190_500.0;

#[derive(Debug, Clone)]
struct Part {
    data: Arc<[u8]>,
    kind: String,
    links: Vec<Link>,
}

/// What is on the clipboard.
#[derive(Debug, Clone, Default)]
pub struct Clip {
    /// The session it comes from, where what it points to is.
    pub(crate) from: u64,
    raw: Vec<String>,
    keys: Vec<u32>,
    links: Vec<Link>,
    parts: BTreeMap<String, Part>,
    /// Styles that its tables name.
    styles: Vec<(String, String)>,
    /// Pictures of lines of a script, by their line.
    pub(crate) pictures: HashMap<u32, Pic>,
    strict: bool,
}

impl Clip {
    pub fn is_empty(&self) -> bool {
        self.raw.is_empty() && self.pictures.is_empty()
    }
}

/// The source of an element with every prefix it uses.
pub(crate) fn alone(doc: &Doc, node: Id) -> String {
    let raw = &doc.src[doc.span(node)];
    let name = crate::deck::qualified(doc, node);
    let head = &raw[..raw.find('>').unwrap_or(raw.len())];
    let mut decls = String::new();
    let mut seen = BTreeSet::new();
    for (prefix, uri) in doc.root_decls() {
        let used = if prefix.is_empty() {
            doc.descendants(node).chain([node]).any(|n| doc.is_element(n) && !crate::deck::qualified(doc, n).contains(':'))
        } else {
            raw.contains(&format!("<{prefix}:")) || raw.contains(&format!(" {prefix}:")) || raw.split("Requires=\"").skip(1).any(|r| r.split('"').next().is_some_and(|v| v.split(' ').any(|p| p == prefix)))
        };
        let attr = if prefix.is_empty() { "xmlns=".to_string() } else { format!("xmlns:{prefix}=") };
        // The nearest declaration comes first.
        if used && seen.insert(prefix) && !head.contains(&attr) {
            decls += &format!(" {attr}\"{}\"", escape_attr(uri));
        }
    }
    let at = 1 + name.len();
    format!("{}{decls}{}", &raw[..at], &raw[at..])
}

/// Attributes that name a relationship.
pub(crate) fn rel_values<'d>(doc: &'d Doc, node: Id) -> impl Iterator<Item = (Id, String, String)> + 'd {
    std::iter::once(node).chain(doc.descendants(node)).filter(|&n| doc.is_element(n)).flat_map(move |n| {
        let named = doc.attrs(n).iter().filter(|a| a.ns == Ns::R).map(move |a| (n, a.name.to_string(), doc.attr_value(a).into_owned()));
        // A diagram says in its own part which relationship of the slide has its drawing.
        let drawing = doc.attrs(n).iter().filter(move |a| a.name == "relId" && doc.local(n) == "dataModelExt").map(move |a| (n, a.name.to_string(), doc.attr_value(a).into_owned()));
        named.chain(drawing)
    })
}
/// Writes the new names of the relationships. Links to what did not come go away.
pub(crate) fn relinked(xml: &str, names: &BTreeMap<String, Option<String>>) -> Result<String> {
    let doc = Doc::fragment(xml).map_err(|e| Error::Invalid(e.message.into()))?;
    let mut patch = Patch::new(&doc);
    let mut gone = BTreeSet::new();
    for root in doc.elements(0) {
        for (n, attr, id) in rel_values(&doc, root) {
            match names.get(&id) {
                Some(Some(new)) if *new != id && !gone.contains(&n) => patch.set_attr(n, &attr, new),
                Some(None) if doc.local(n).starts_with("hlink") => {
                    if gone.insert(n) {
                        patch.remove(n);
                    }
                }
                _ => {}
            }
        }
    }
    Ok(patch.finish())
}

/// The nodes again with numbers of their own, from `first` on, and which number each one got.
pub(crate) fn renumbered(doc: &Doc, nodes: &[Id], first: u32) -> (String, BTreeMap<String, u32>) {
    let mut next = first;
    let mut renamed: BTreeMap<String, u32> = BTreeMap::new();
    let all = |t: Id| doc.descendants(t).chain(std::iter::once(t)).filter(|&n| doc.is_element(n)).collect::<Vec<_>>();
    for n in nodes.iter().flat_map(|&t| all(t)).filter(|&n| doc.local(n) == "cNvPr") {
        renamed.entry(doc.plain(n, "id").unwrap_or_default().into_owned()).or_insert_with(|| {
            next += 1;
            next - 1
        });
    }
    let mut out = String::new();
    for &t in nodes {
        let mut edits = Vec::new();
        for n in all(t) {
            let value = |name: &str| value_at(doc, n, name);
            match doc.local(n) {
                "cNvPr" | "stCxn" | "endCxn" => match (value("id"), doc.plain(n, "id").and_then(|i| renamed.get(i.as_ref()))) {
                    (Some(at), Some(new)) => edits.push((at, new.to_string())),
                    _ if doc.local(n) != "cNvPr" => edits.push((doc.span(n), String::new())),
                    _ => {}
                },
                // Two shapes must not share the number co-authoring knows them by.
                "creationId" => {
                    if let Some(at) = value("id").filter(|r| r.len() == 38) {
                        let old = &doc.src[at.clone()];
                        edits.push((at.clone(), format!("{{{:08X}{}", first.wrapping_mul(2_654_435_761), &old[9..])));
                    }
                }
                _ => {}
            }
        }
        out.push_str(&piece(doc, doc.span(t), edits));
    }
    (out, renamed)
}

impl Deck {
    /// Takes shapes of a slide, which stays as it is.
    pub fn take(&mut self, index: usize, keys: &[ShapeKey]) -> Result<Clip> {
        let before = self.edits().clone();
        let clip = self.take_copies(index, keys);
        self.set_edits(before);
        clip
    }

    fn take_copies(&mut self, index: usize, keys: &[ShapeKey]) -> Result<Clip> {
        // A copy on the same slide is out of its group and of its place, and says all that it inherited.
        let made = self.twin_shapes(index, keys)?;
        let (_, part) = self.slide(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let nodes: Vec<Id> = made.iter().filter_map(|&k| Some(outer(&doc, *shapes::copies(&doc, k).first()?))).collect();
        let mut clip = Clip { strict: doc.root_decls().iter().any(|(_, u)| ns::is_strict(u)), ..Clip::default() };
        for &n in &nodes {
            clip.raw.push(alone(&doc, n));
            for s in doc.descendants(n).filter(|&s| doc.is_element(s) && doc.local(s) == "tableStyleId") {
                self.take_style(&mut clip, &doc.text_of(s))?;
            }
        }
        clip.keys = made.iter().map(|k| k.id).collect();
        let ids: Vec<String> = nodes.iter().flat_map(|&n| rel_values(&doc, n).map(|r| r.2).collect::<Vec<_>>()).collect();
        clip.links = self.take_links(&mut clip, &part, Some(ids))?;
        // The drawing of a diagram hangs from the slide, and only its data says so.
        let data: Vec<Arc<[u8]>> = clip.links.iter().filter(|l| rel_kind(&l.kind) == "diagramData").filter_map(|l| Some(clip.parts.get(&l.target)?.data.clone())).collect();
        let more: Vec<String> = data.iter().filter_map(|d| std::str::from_utf8(d).ok()).flat_map(|t| Doc::parse(t).map_or(Vec::new(), |d| rel_values(&d, 0).filter(|r| r.1 == "relId").map(|r| r.2).collect())).collect();
        if !more.is_empty() {
            let links = self.take_links(&mut clip, &part, Some(more))?;
            clip.links.extend(links);
        }
        Ok(clip)
    }

    /// The relationships of a part, all or some of them, and in the clip the parts they lead to.
    fn take_links(&self, clip: &mut Clip, part: &str, only: Option<Vec<String>>) -> Result<Vec<Link>> {
        let mut out = Vec::new();
        for r in self.rels(part) {
            if only.as_ref().is_some_and(|ids| !ids.contains(&r.id)) {
                continue;
            }
            let target = if r.external { r.target.clone() } else { resolve_target(part, &r.target) };
            if !r.external && !OF_THE_DECK.contains(&rel_kind(&r.rel_type)) && !clip.parts.contains_key(&target) {
                if let Some(data) = self.shared(&target)? {
                    let kind = self.kind_of(&target).unwrap_or_default();
                    clip.parts.insert(target.clone(), Part { data, kind, links: Vec::new() });
                    let links = self.take_links(clip, &target, None)?;
                    if let Some(p) = clip.parts.get_mut(&target) {
                        p.links = links;
                    }
                }
            }
            out.push(Link { id: r.id, kind: r.rel_type, target, external: r.external, data: None });
        }
        Ok(out)
    }

    fn take_style(&self, clip: &mut Clip, id: &str) -> Result<()> {
        let Some(part) = self.related(&self.main, "tableStyles") else { return Ok(()) };
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let found = doc.elements(doc.root().unwrap_or(0)).find(|&s| doc.plain(s, "styleId").is_some_and(|i| i == id));
        if let Some(s) = found.filter(|_| !clip.styles.iter().any(|s| s.0 == id)) {
            clip.styles.push((id.to_string(), alone(&doc, s)));
        }
        Ok(())
    }

    /// Puts what was taken in front of everything, where it was, or a little away when that place is taken.
    pub fn put_clip(&mut self, index: usize, clip: &Clip, same: bool) -> Result<Vec<ShapeKey>> {
        self.whole(|deck| {
            let made = deck.put_as_is(index, clip, same)?;
            deck.make_room(index, &made)?;
            Ok(made)
        })
    }

    pub(crate) fn put_as_is(&mut self, index: usize, clip: &Clip, same: bool) -> Result<Vec<ShapeKey>> {
        self.whole(|deck| {
            let (_, part) = deck.slide(index)?;
            let strict = {
                let text = deck.text(&part)?;
                parse(&part, &text)?.root_decls().iter().any(|(_, u)| ns::is_strict(u))
            };
            if strict != clip.strict {
                return Err(Error::Invalid("the two decks are written in different ways".into()));
            }
            let mut copies = BTreeMap::new();
            let names = deck.put_links(&part, &clip.links, clip, same, &mut copies)?;
            // What a diagram says of the slide.
            for copy in copies.values() {
                let Ok(text) = deck.text(copy) else { continue };
                if text.contains("dataModelExt") {
                    deck.put(copy, relinked(&text, &names)?)?;
                }
            }
            for (id, style) in &clip.styles {
                deck.put_style(id, style)?;
            }
            let xml = relinked(&clip.raw.concat(), &names)?;
            let mut ids = BTreeMap::new();
            deck.on_top(index, |_, first| {
                let doc = Doc::fragment(&xml).map_err(|e| Error::Invalid(e.message.into()))?;
                let nodes: Vec<Id> = doc.elements(0).collect();
                let (out, renamed) = renumbered(&doc, &nodes, first);
                ids = renamed;
                Ok(out)
            })?;
            Ok(clip.keys.iter().filter_map(|k| Some(ShapeKey { id: *ids.get(&k.to_string())?, nth: 0 })).collect())
        })
    }

    /// Moves what has just arrived until it is on the slide and not exactly over something that was there.
    fn make_room(&mut self, index: usize, made: &[ShapeKey]) -> Result<()> {
        let all = self.shapes(index)?;
        let places: Vec<(ShapeKey, Place)> = all.iter().filter(|s| made.contains(&s.key())).filter_map(|s| Some((s.key(), s.place?))).collect();
        let Some(&(_, one)) = places.first() else { return Ok(()) };
        let near = |a: f64, b: f64| (a - b).abs() < 2.0;
        let taken = |by: f64| {
            let own = |s: &&shapes::Shape| s.depth == 0 && !made.contains(&s.key());
            all.iter().filter(own).filter_map(|s| s.place).any(|p| near(p.x, one.x + by) && near(p.y, one.y + by) && near(p.w, one.w) && near(p.h, one.h))
        };
        let away = (0..40).map(|n| f64::from(n) * STEP).find(|&by| !taken(by)).unwrap_or(0.0);
        let (w, h) = self.size()?;
        let bounds = places.iter().map(|(_, p)| p.bounds()).reduce(|a, b| [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]).unwrap_or_default();
        // What was partly out of its slide on purpose stays so. What nobody would see comes in.
        let inside = |low: f64, high: f64, size: f64| if low + away >= size { size - (high - low).min(size) - low } else if high + away <= 0.0 { -low } else { away };
        let (dx, dy) = (inside(bounds[0], bounds[2], w as f64), inside(bounds[1], bounds[3], h as f64));
        for (key, from) in places {
            let mut to = from;
            (to.x, to.y) = (from.x + dx, from.y + dy);
            self.put_at(index, key, &from, &to)?;
        }
        Ok(())
    }

    /// Links a part to what came with the clip. Gives back the new names, and nothing for what is not here.
    fn put_links(&mut self, part: &str, links: &[Link], clip: &Clip, same: bool, copies: &mut BTreeMap<String, String>) -> Result<BTreeMap<String, Option<String>>> {
        let name = rels_path(part);
        let mut names = BTreeMap::new();
        let mut to = Vec::new();
        for l in links {
            let target = if l.external {
                Some(l.target.clone())
            } else if clip.parts.contains_key(&l.target) {
                Some(self.put_part(&l.target, clip, same, copies)?)
            } else {
                (same && self.exists(&l.target)).then(|| l.target.clone())
            };
            to.push(target);
        }
        let old = if self.exists(&name) { Some(self.text(&name)?) } else { None };
        let mut table = RelTable::new(part, old.as_deref().map(parse_rels).unwrap_or_default(), clip.strict);
        for (l, target) in links.iter().zip(to) {
            let id = target.map(|t| if l.external { table.link_external(&l.kind, &t) } else { table.link_part(&l.kind, &t) });
            names.insert(l.id.clone(), id);
        }
        if table.changed() {
            self.put(&name, table.write(old.as_deref()))?;
        }
        Ok(names)
    }

    fn put_part(&mut self, name: &str, clip: &Clip, same: bool, copies: &mut BTreeMap<String, String>) -> Result<String> {
        if let Some(done) = copies.get(name) {
            return Ok(done.clone());
        }
        let part = clip.parts.get(name).ok_or_else(|| Error::MissingPart(name.into()))?;
        if name.starts_with("ppt/media/") {
            // Bytes are the same whoever shows them.
            let have = self.exists(name) && self.shared(name)?.is_some_and(|d| d == part.data);
            let new = if have { name.to_string() } else { self.add_media(name, part.data.clone(), &part.kind)? };
            copies.insert(name.into(), new.clone());
            return Ok(new);
        }
        let new = self.free_name(name);
        copies.insert(name.into(), new.clone());
        self.put_bytes(&new, part.data.clone());
        let mut types = ContentTypes::parse(self.text(CONTENT_TYPES)?)?;
        types.ensure(&new, &part.kind);
        if types.changed() {
            self.put(CONTENT_TYPES, types.write())?;
        }
        if part.links.is_empty() {
            return Ok(new);
        }
        // Its own names stay, so its text does too.
        let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
        let mut gone = BTreeMap::new();
        for l in &part.links {
            let (target, mode) = if l.external {
                (l.target.clone(), " TargetMode=\"External\"")
            } else if clip.parts.contains_key(&l.target) {
                (relative_target(&new, &self.put_part(&l.target, clip, same, copies)?), "")
            } else if same && self.exists(&l.target) {
                (relative_target(&new, &l.target), "")
            } else {
                gone.insert(l.id.clone(), None);
                continue;
            };
            xml += &format!("<Relationship Id=\"{}\" Type=\"{}\" Target=\"{}\"{mode}/>", escape_attr(&l.id), escape_attr(&l.kind), escape_attr(&target));
        }
        xml += "</Relationships>";
        self.put(&rels_path(&new), xml)?;
        if !gone.is_empty() {
            let text = self.text(&new)?;
            self.put(&new, relinked(&text, &gone)?)?;
        }
        Ok(new)
    }

    pub(crate) fn put_style(&mut self, id: &str, style: &str) -> Result<()> {
        let main = self.main.clone();
        let Some(part) = self.related(&main, "tableStyles") else { return Ok(()) };
        let text = self.text(&part)?;
        if text.contains(id) && parse(&part, &text)?.elements(1).count() > 0 && text.contains(&format!("styleId=\"{id}\"")) {
            return Ok(());
        }
        let doc = parse(&part, &text)?;
        let mut patch = Patch::new(&doc);
        patch.append(doc.root().unwrap_or(0), style);
        let out = patch.finish();
        self.put(&part, out)
    }

    /// Texts and objects that fill a place of the layout become loose ones, and look the same where they are.
    pub(crate) fn free_places(&mut self, index: usize, keys: &[ShapeKey]) -> Result<()> {
        let (_, part) = self.slide(index)?;
        let texts = self.chain_texts(&self.chain(&part))?;
        let docs = texts.iter().map(|t| parse(&part, t)).collect::<Result<Vec<_>>>()?;
        let docs: Vec<&Doc> = docs.iter().collect();
        let doc = docs[0];
        let a = a_prefix(doc);
        let mut patch = Patch::new(doc);
        for s in shapes::list(&docs).into_iter().filter(|s| keys.contains(&s.key()) && s.kind != "pic") {
            let (Some(p), Some((kind, _))) = (s.place, s.placeholder.clone()) else { continue };
            for node in shapes::copies(doc, s.key()) {
                let Some(ph) = doc_ph(doc, node) else { continue };
                patch.remove(ph);
                if doc.local(node) != "sp" {
                    continue;
                }
                if let Some(c) = path(doc, node, &["nvSpPr", "cNvSpPr"]) {
                    patch.set_attr(c, "txBox", "1");
                    if let Some(locks) = child(doc, c, "spLocks") {
                        patch.set_attr(locks, "noGrp", "0");
                    }
                }
                let line = shapes::lineage(&docs, node);
                if let Some(own) = child(doc, node, "spPr") {
                    patch.set_inner(own, &looks(&docs, &line, own, &p));
                }
                let Some(body) = child(doc, node, "txBody") else { continue };
                let all = |name: &str| -> Vec<(&Doc, Id)> {
                    line.iter().filter(|&&(i, _)| a_prefix(docs[i]) == a).filter_map(|&(i, m)| Some((docs[i], path(docs[i], m, &["txBody", name])?))).collect()
                };
                if let Some(own) = child(doc, body, "bodyPr") {
                    patch.replace(doc.span(own), merged(&a, "bodyPr", &all("bodyPr"), BODY));
                }
                let mut lists = all("lstStyle");
                let style = match kind.as_str() {
                    "title" | "ctrTitle" => "titleStyle",
                    "dt" | "ftr" | "sldNum" => "otherStyle",
                    _ => "bodyStyle",
                };
                lists.extend(docs.get(2).filter(|d| a_prefix(d) == a).and_then(|d| Some((*d, path(d, d.root()?, &["txStyles", style])?))));
                let levels: String = (1..10)
                    .map(|n| format!("lvl{n}pPr"))
                    .filter_map(|name| {
                        let found: Vec<(&Doc, Id)> = lists.iter().filter_map(|&(d, l)| Some((d, child(d, l, &name)?))).collect();
                        (!found.is_empty()).then(|| merged(&a, &name, &found, LEVEL))
                    })
                    .collect();
                let new = format!("<{a}lstStyle>{levels}</{a}lstStyle>");
                match (child(doc, body, "lstStyle"), child(doc, body, "bodyPr")) {
                    (Some(old), _) => patch.replace(doc.span(old), new),
                    (None, Some(b)) => patch.replace(doc.span(b).end..doc.span(b).end, new),
                    _ => {}
                }
            }
        }
        if patch.is_empty() {
            return Ok(());
        }
        let out = patch.finish();
        self.put(&part, out)
    }
}

/// Elements of which only one can be, in the order of the schema.
type Kinds = &'static [&'static [&'static str]];
const FILLS: &[&str] = &["noFill", "solidFill", "gradFill", "pattFill"];
const BODY: Kinds = &[&["prstTxWarp"], &["noAutofit", "normAutofit", "spAutoFit"], &["scene3d"], &["sp3d", "flatTx"]];
const LEVEL: Kinds = &[
    &["lnSpc"], &["spcBef"], &["spcAft"], &["buClrTx", "buClr"], &["buSzTx", "buSzPct", "buSzPts"], &["buFontTx", "buFont"],
    &["buNone", "buAutoNum", "buChar"], &["tabLst"], &["defRPr"],
];
const RUN: Kinds = &[
    &["ln"], FILLS, &["effectLst", "effectDag"], &["highlight"], &["uLnTx", "uLn"], &["uFillTx", "uFill"], &["latin"], &["ea"], &["cs"], &["sym"],
];

/// One element that says what several say, the nearest first.
fn merged(a: &str, name: &str, from: &[(&Doc, Id)], kinds: Kinds) -> String {
    let mut attrs: Vec<(&str, String)> = Vec::new();
    for (d, n) in from {
        for at in d.attrs(*n).iter().filter(|x| !x.name.contains(':') && x.name != "xmlns") {
            if !attrs.iter().any(|(have, _)| *have == at.name) {
                attrs.push((at.name, d.attr_value(at).into_owned()));
            }
        }
    }
    let attrs: String = attrs.iter().map(|(n, v)| format!(" {n}=\"{}\"", escape_attr(v))).collect();
    let mut inner = String::new();
    for kind in kinds {
        let mut found = from.iter().filter_map(|&(d, n)| Some((d, d.elements(n).find(|&c| kind.contains(&d.local(c)))?)));
        if *kind == ["defRPr"] {
            let all: Vec<(&Doc, Id)> = found.collect();
            if !all.is_empty() {
                inner += &merged(a, "defRPr", &all, RUN);
            }
        } else if let Some((d, c)) = found.next() {
            inner += &alone(d, c);
        }
    }
    if inner.is_empty() { format!("<{a}{name}{attrs}/>") } else { format!("<{a}{name}{attrs}>{inner}</{a}{name}>") }
}

/// What is inside the properties of a shape once it says by itself what it took from its place.
pub(crate) fn looks(docs: &[&Doc], line: &[(usize, Id)], own: Id, p: &Place) -> String {
    let doc = docs[0];
    let a = a_prefix(doc);
    // From the nearest that says it.
    let from = |names: &[&str]| {
        line.iter().find_map(|&(i, m)| {
            let d = docs[i];
            let found = d.elements(child(d, m, "spPr")?).find(|&c| names.contains(&d.local(c)))?;
            (a_prefix(d) == a).then(|| alone(d, found))
        })
    };
    let mut out = xfrm_xml(&a, &Local { x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot, flip_h: p.flip_h, flip_v: p.flip_v });
    out += &from(&["prstGeom", "custGeom"]).unwrap_or_else(|| format!("<{a}prstGeom prst=\"rect\"><{a}avLst/></{a}prstGeom>"));
    for part in [FILLS, &["ln"], &["effectLst", "effectDag"]] {
        out += &from(part).unwrap_or_default();
    }
    let known = ["xfrm", "prstGeom", "custGeom", "noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill", "ln", "effectLst", "effectDag"];
    // A picture as the fill is of this slide, so only its own can stay.
    let fill = doc.elements(own).find(|&c| matches!(doc.local(c), "blipFill" | "grpFill"));
    if let Some(f) = fill {
        let geometry = from(&["prstGeom", "custGeom"]).unwrap_or_default();
        let at = out.find(&geometry).map_or(out.len(), |i| i + geometry.len());
        let rest: String = [&["ln"][..], &["effectLst", "effectDag"]].iter().filter_map(|n| from(n)).collect();
        out.truncate(at);
        out += &alone(doc, f);
        out += &rest;
    }
    for rest in doc.elements(own).filter(|&c| !known.contains(&doc.local(c))) {
        out += &doc.src[doc.span(rest)];
    }
    out
}
