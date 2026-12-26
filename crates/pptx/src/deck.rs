//! The package as a deck, and the edits. Every edit patches the text of the
//! parts it needs; the rest is copied from the original when saving.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

pub(crate) use drawing::dom::{child, parse, path};

use crate::arrange::Shift;
use crate::error::{Error, Result};
use crate::ns::{rel_kind, Ns};
use crate::package::{parse_rels, relative_target, rels_path, resolve_target, Changes, ContentTypes, Package, Rel, CONTENT_TYPES};
use crate::shapes::{self, Shape, ShapeKey};
use crate::template;
use crate::text;
use crate::xml::{escape_attr, Doc, Id, Patch};

/// The type of every `.rels`.
const RELS_TYPE: &str = "application/vnd.openxmlformats-package.relationships+xml";

/// Relationships a duplicated slide shares with the original. Any other part,
/// known or not, is copied, so no two slides ever edit the same one. PowerPoint
/// does the same with notes, charts, their workbooks and comments of both kinds.
const SHARED: &[&str] = &[
    "slideLayout",
    "slideMaster",
    "notesMaster",
    "theme",
    "image",
    "media",
    "video",
    "audio",
    "slide",
    "hyperlink",
    "font",
    "tableStyles",
];

/// Slide ids go from 256 to below 2147483648 (ECMA-376 Part 1, 19.7.13).
const SLIDE_IDS: std::ops::RangeInclusive<u32> = 256..=2_147_483_647;

#[derive(Clone)]
pub struct Deck {
    package: Package,
    /// The file as it came, for what is read from it by pieces.
    pub(crate) file: Arc<[u8]>,
    /// New or changed parts. `None` is a removed part.
    edits: BTreeMap<String, Option<Arc<[u8]>>>,
    pub(crate) main: String,
    /// Names given to pictures. An undone one is not used again, because the page may still have the old picture.
    pictures: BTreeSet<String>,
    /// Whether the parts slides inherit from can be read, as they came in the file.
    sound: RefCell<BTreeMap<String, bool>>,
    /// Year, month and day, for the dates that are always the ones of the day.
    pub(crate) today: Option<[u16; 3]>,
    /// The order of the slides, with the two parts it was read from.
    known_order: RefCell<Option<KnownOrder>>,
}

/// What a part has in the edits: nothing, that it was removed, or its bytes.
type Edited = Option<Option<Arc<[u8]>>>;
type KnownOrder = ([Edited; 2], Arc<Vec<(u32, String)>>);

impl Deck {
    pub fn open(bytes: Vec<u8>) -> Result<Deck> {
        let file: Arc<[u8]> = bytes.into();
        let package = Package::read(file.clone())?;
        let main = package
            .rels("")
            .iter()
            .find(|r| rel_kind(&r.rel_type) == "officeDocument" && !r.external)
            .map(|r| resolve_target("", &r.target))
            .ok_or(Error::NotDocx)?;
        let deck = Deck { package, file, edits: BTreeMap::new(), main, pictures: BTreeSet::new(), sound: RefCell::default(), today: None, known_order: RefCell::new(None) };
        let text = deck.text(&deck.main)?;
        if parse(&deck.main, &text)?.root().is_none_or(|r| doc_local(&text, r) != "presentation") {
            return Err(Error::Invalid("not a presentation".into()));
        }
        Ok(deck)
    }

    pub fn save(&self) -> Result<Vec<u8>> {
        let mut changes = Changes::default();
        for (name, data) in &self.edits {
            match data {
                Some(d) => changes.set(name, d.to_vec()),
                None => drop(changes.removed.insert(name.clone())),
            }
        }
        self.package.write(&changes)
    }

    // Parts, seen through the pending edits.

    pub(crate) fn bytes(&self, part: &str) -> Result<Option<Vec<u8>>> {
        match self.edits.get(part) {
            Some(data) => Ok(data.as_ref().map(|d| d.to_vec())),
            None => match self.package.stored_name(part) {
                Some(name) => self.package.get(name),
                None => Ok(None),
            },
        }
    }

    /// The bytes of a part without a copy when they are already apart.
    pub(crate) fn shared(&self, part: &str) -> Result<Option<Arc<[u8]>>> {
        match self.edits.get(part) {
            Some(data) => Ok(data.clone()),
            None => Ok(self.bytes(part)?.map(Into::into)),
        }
    }

    pub(crate) fn text(&self, part: &str) -> Result<String> {
        let bytes = self.bytes(part)?.ok_or_else(|| Error::MissingPart(part.into()))?;
        crate::package::decode_xml(bytes, part)
    }

    /// A text part as it came in the file.
    pub(crate) fn original(&self, part: &str) -> Option<String> {
        self.package.text(self.package.stored_name(part)?).ok().flatten()
    }

    pub(crate) fn exists(&self, part: &str) -> bool {
        self.edits.get(part).map_or_else(|| self.package.stored_name(part).is_some(), Option::is_some)
    }

    pub(crate) fn rels(&self, part: &str) -> Vec<Rel> {
        self.text(&rels_path(part)).map(|t| parse_rels(&t)).unwrap_or_default()
    }

    /// First internal target of a kind of relationship.
    pub(crate) fn related(&self, part: &str, kind: &str) -> Option<String> {
        self.rels(part).iter().find(|r| !r.external && rel_kind(&r.rel_type) == kind).map(|r| resolve_target(part, &r.target))
    }

    /// Stores a patched XML part, once it parses.
    pub(crate) fn put(&mut self, part: &str, text: String) -> Result<()> {
        parse(part, &text)?;
        if part.ends_with(".rels") {
            self.type_rels(part)?;
        }
        self.edits.insert(part.to_string(), Some(text.into_bytes().into()));
        Ok(())
    }

    /// Some writers, as LibreOffice 5, give each `.rels` a type of its own and no default for the rest.
    /// PowerPoint refuses the whole file for one that has none.
    fn type_rels(&mut self, part: &str) -> Result<()> {
        let text = self.text(CONTENT_TYPES)?;
        // Nearly every deck has it, and these are written once for each slide that is pasted.
        if text.contains("Extension=\"rels\"") || ContentTypes::parse(text.clone())?.of(part).is_some() {
            return Ok(());
        }
        let doc = parse(CONTENT_TYPES, &text)?;
        let root = doc.root().unwrap_or(0);
        let name = doc.src[doc.span(root)][1..].split(|c: char| c.is_whitespace() || c == '/' || c == '>').next().unwrap_or_default();
        let prefix = name.split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let mut patch = Patch::new(&doc);
        patch.append(root, &format!("<{prefix}Default Extension=\"rels\" ContentType=\"{RELS_TYPE}\"/>"));
        let out = patch.finish();
        self.put(CONTENT_TYPES, out)
    }

    /// Stores a part that is not XML.
    pub(crate) fn put_bytes(&mut self, part: &str, data: Arc<[u8]>) {
        self.edits.insert(part.to_string(), Some(data));
    }

    /// A free name for a picture, with the extension of `like`.
    pub(crate) fn free_media(&mut self, like: &str) -> String {
        let ext = like.rsplit_once('.').map_or("png", |(_, e)| e);
        let name = (1..)
            .map(|i| format!("ppt/media/image{i}.{ext}"))
            .find(|n| !self.pictures.contains(n) && !self.edits.contains_key(n) && !self.package.contains(n))
            .unwrap_or_default();
        self.pictures.insert(name.clone());
        name
    }

    /// Takes a part out of the package, with its relations and its type.
    pub(crate) fn drop_part(&mut self, part: &str) -> Result<()> {
        for name in [part.to_string(), rels_path(part)] {
            if self.exists(&name) {
                let stored = self.package.stored_name(&name).unwrap_or(&name).to_string();
                self.edits.insert(stored, None);
            }
        }
        let mut types = ContentTypes::parse(self.text(CONTENT_TYPES)?)?;
        types.remove(part);
        if types.changed() {
            self.put(CONTENT_TYPES, types.write())?;
        }
        Ok(())
    }

    /// Slide parts in presentation order.
    pub fn slides(&self) -> Result<Vec<String>> {
        Ok(self.slide_ids()?.into_iter().map(|(_, p)| p).collect())
    }

    /// Slide id and part, in order.
    pub(crate) fn slide_ids(&self) -> Result<Vec<(u32, String)>> {
        self.order().map(|o| o.to_vec())
    }

    /// The same, read again only when the parts that say it changed: a letter asks for it many times.
    pub(crate) fn order(&self) -> Result<Arc<Vec<(u32, String)>>> {
        let from = [self.edits.get(&self.main).cloned(), self.edits.get(&rels_path(&self.main)).cloned()];
        let same = |a: &Edited, b: &Edited| match (a, b) {
            (Some(Some(a)), Some(Some(b))) => Arc::ptr_eq(a, b),
            (a, b) => a.is_none() && b.is_none(),
        };
        if let Some((of, order)) = self.known_order.borrow().as_ref() {
            if of.iter().zip(&from).all(|(a, b)| same(a, b)) {
                return Ok(order.clone());
            }
        }
        let order = Arc::new(self.read_order()?);
        *self.known_order.borrow_mut() = Some((from, order.clone()));
        Ok(order)
    }

    fn read_order(&self) -> Result<Vec<(u32, String)>> {
        let text = self.text(&self.main)?;
        let doc = parse(&self.main, &text)?;
        let rels = self.rels(&self.main);
        let rels: BTreeMap<&str, &Rel> = rels.iter().rev().map(|r| (r.id.as_str(), r)).collect();
        let Some(list) = child(&doc, doc.root().unwrap_or(0), "sldIdLst") else { return Ok(Vec::new()) };
        let mut out = Vec::new();
        for s in doc.elements(list) {
            let id = doc.plain(s, "id").and_then(|v| v.parse().ok());
            let rel = doc.attr(s, Ns::R, "id").and_then(|r| rels.get(r.as_ref()));
            // One without a part is in the list too, so that nobody takes the deck for a shorter one.
            if let Some(id) = id {
                let part = rel.filter(|r| !r.external).map(|r| resolve_target(&self.main, &r.target));
                out.push((id, part.unwrap_or_else(|| format!("ppt/slides/missing{id}.xml"))));
            }
        }
        Ok(out)
    }

    pub(crate) fn slide(&self, index: usize) -> Result<(u32, String)> {
        self.order()?.get(index).cloned().ok_or_else(|| Error::Invalid(format!("no slide {}", index + 1)))
    }

    pub(crate) fn set_hidden(&mut self, slide: &str, on: bool) -> Result<()> {
        let text = self.text(slide)?;
        let doc = parse(slide, &text)?;
        let root = doc.root().unwrap_or(0);
        if doc.plain(root, "show").is_some_and(|v| v == "0" || v == "false") == on {
            return Ok(());
        }
        let mut patch = Patch::new(&doc);
        patch.set_attr(root, "show", if on { "0" } else { "1" });
        let out = patch.finish();
        self.put(slide, out)
    }

    /// Slide size in EMU.
    pub fn size(&self) -> Result<(i64, i64)> {
        let text = self.text(&self.main)?;
        let doc = parse(&self.main, &text)?;
        let size = child(&doc, doc.root().unwrap_or(0), "sldSz");
        let get = |n: &str| size.and_then(|s| doc.plain(s, n)).and_then(|v| v.parse().ok());
        Ok((get("cx").unwrap_or(9_144_000), get("cy").unwrap_or(6_858_000)))
    }

    /// Whether a part is there and can be read. What is written here always can.
    pub(crate) fn sound(&self, part: &str) -> bool {
        if let Some(edit) = self.edits.get(part) {
            return edit.is_some();
        }
        if let Some(known) = self.sound.borrow().get(part) {
            return *known;
        }
        let is = self.text(part).is_ok_and(|t| parse(part, &t).is_ok_and(|d| d.root().is_some()));
        self.sound.borrow_mut().insert(part.into(), is);
        is
    }

    /// The parts a slide inherits from, the slide first. When its master is not there, the first one of the deck takes its place.
    pub(crate) fn chain(&self, slide: &str) -> Vec<String> {
        let layout = self.related(slide, "slideLayout").unwrap_or_default();
        let own = self.related(&layout, "slideMaster").filter(|m| self.sound(m));
        let master = own.or_else(|| self.related(&self.main, "slideMaster").filter(|m| self.sound(m)));
        vec![slide.to_string(), layout, master.unwrap_or_default()]
    }

    /// Their texts. A layout that is not there has nothing, a master is a plain one, and only a slide can fail.
    pub(crate) fn chain_texts(&self, chain: &[String]) -> Result<Vec<String>> {
        let text = |(i, part): (usize, &String)| match i {
            0 => self.text(part),
            _ if self.sound(part) => self.text(part),
            2 => Ok(template::master()),
            _ => Ok("<none/>".into()),
        };
        chain.iter().enumerate().map(text).collect()
    }

    pub fn shapes(&self, index: usize) -> Result<Vec<Shape>> {
        let (_, part) = self.slide(index)?;
        let texts = self.chain_texts(&self.chain(&part))?;
        let docs = texts.iter().map(|t| parse(&part, t)).collect::<Result<Vec<_>>>()?;
        Ok(shapes::list(&docs.iter().collect::<Vec<_>>()))
    }

    // Edits. Each one happens whole or not at all.

    /// Runs an edit of several steps and undoes them if one fails.
    pub(crate) fn whole<T>(&mut self, edit: impl FnOnce(&mut Deck) -> Result<T>) -> Result<T> {
        let before = self.edits.clone();
        let done = edit(self);
        if done.is_err() {
            self.edits = before;
        }
        done
    }

    /// Replaces the text of a shape. Lines are paragraphs, `\u{b}` a line break.
    /// Only what differs is rewritten, so formatting around the change stays.
    pub fn set_text(&mut self, index: usize, shape: impl Into<ShapeKey>, new: &str) -> Result<()> {
        self.write_text(index, shape.into(), None, new, None)
    }

    /// Moves a shape by a distance measured on the slide, in EMU.
    pub fn move_shape(&mut self, index: usize, shape: impl Into<ShapeKey>, dx: i64, dy: i64) -> Result<()> {
        let shape = shape.into();
        self.arrange(index, &[Shift { id: shape.id, nth: shape.nth, dx, dy, ..Shift::default() }])
    }

    /// Embedded objects have a third copy of their place, in the VML drawing of
    /// the slide. When it disagrees PowerPoint shows both, as object and picture.
    pub(crate) fn place_legacy(&mut self, index: usize, shape: ShapeKey, to: [f64; 4]) -> Result<()> {
        let (_, part) = self.slide(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let spid = shapes::copies(&doc, shape).into_iter().find_map(|n| {
            let ole = doc.descendants(n).find(|&o| doc.is_element(o) && doc.local(o) == "oleObj" && doc.plain(o, "spid").is_some())?;
            doc.plain(ole, "spid")
        });
        let (Some(spid), Some(vml_part)) = (spid, self.related(&part, "vmlDrawing")) else { return Ok(()) };
        let vml_text = self.text(&vml_part)?;
        let vml = parse(&vml_part, &vml_text)?;
        let found = vml.descendants(0).find(|&s| {
            vml.is_element(s) && vml.local(s) == "shape" && [vml.plain(s, "id"), vml.attr(s, Ns::O, "spid")].contains(&Some(spid.clone()))
        });
        let Some(node) = found else { return Ok(()) };
        let style = vml.plain(node, "style").unwrap_or_default();
        let new: Vec<String> = style
            .split(';')
            .map(|rule| match rule.split(':').next().map(str::trim) {
                Some("left") => format!("left:{}pt", (to[0] / 12_700.0).floor()),
                Some("top") => format!("top:{}pt", (to[1] / 12_700.0).floor()),
                Some("width") => format!("width:{}pt", (to[2] / 12_700.0).floor()),
                Some("height") => format!("height:{}pt", (to[3] / 12_700.0).floor()),
                _ => rule.to_string(),
            })
            .collect();
        let mut patch = Patch::new(&vml);
        patch.set_attr(node, "style", &new.join(";"));
        let out = patch.finish();
        self.put(&vml_part, out)
    }

    /// Runs an edit on a shape and on its twins, see `shapes::copies`.
    pub(crate) fn edit_shape(&mut self, index: usize, shape: ShapeKey, mut edit: impl FnMut(&Doc, &mut Patch, Id) -> Result<()>) -> Result<()> {
        let (_, part) = self.slide(index)?;
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let nodes = shapes::copies(&doc, shape);
        if nodes.is_empty() {
            return Err(Error::Invalid(format!("no shape {} on slide {}", shape.id, index + 1)));
        }
        let mut patch = Patch::new(&doc);
        for node in nodes {
            edit(&doc, &mut patch, node)?;
        }
        if patch.is_empty() {
            return Ok(());
        }
        let out = patch.finish();
        self.put(&part, out)
    }

    /// Moves a slide to another place. It joins the section it lands in.
    pub fn move_slide(&mut self, from: usize, to: usize) -> Result<()> {
        let mut ids: Vec<u32> = self.slide_ids()?.into_iter().map(|(i, _)| i).collect();
        if from >= ids.len() || to >= ids.len() {
            return Err(Error::Invalid("no such slide".into()));
        }
        if from == to {
            return Ok(());
        }
        if ids.iter().collect::<BTreeSet<_>>().len() != ids.len() {
            return Err(Error::Invalid("two slides with the same number".into()));
        }
        let id = ids.remove(from);
        ids.insert(to, id);
        let text = self.text(&self.main)?;
        let doc = parse(&self.main, &text)?;
        let mut patch = Patch::new(&doc);
        let list = child(&doc, doc.root().unwrap_or(0), "sldIdLst").unwrap_or(0);
        let old: Vec<Id> = doc.elements(list).collect();
        let by_id = |id: u32| old.iter().find(|&&s| doc.plain(s, "id").is_some_and(|v| v == id.to_string()));
        for (slot, id) in old.iter().zip(&ids) {
            if let Some(&s) = by_id(*id) {
                if s != *slot {
                    patch.replace(doc.span(*slot), &doc.src[doc.span(s)]);
                }
            }
        }
        // Sections: next to the slide that is now before it, or after it.
        if let Some(entry) = section_entry(&doc, id) {
            let after = to.checked_sub(1).and_then(|i| section_entry(&doc, ids[i]));
            let before = ids.get(to + 1).and_then(|&i| section_entry(&doc, i));
            let at = after.map(|e| doc.span(e).end).or(before.map(|e| doc.span(e).start));
            if let Some(at) = at {
                patch.remove(entry);
                patch.replace(at..at, &doc.src[doc.span(entry)]);
            }
        }
        let out = patch.finish();
        self.put(&self.main.clone(), out)
    }

    /// Copies a slide after itself, with its own notes, charts and diagrams.
    pub fn duplicate_slide(&mut self, index: usize) -> Result<()> {
        self.duplicate_slide_as(index, None)
    }

    /// The same, with the id the copy gets when it is free.
    pub fn duplicate_slide_as(&mut self, index: usize, id: Option<u32>) -> Result<()> {
        self.whole(|deck| deck.duplicate(index, id))
    }

    fn duplicate(&mut self, index: usize, wanted: Option<u32>) -> Result<()> {
        let (old_id, part) = self.slide(index)?;
        let mut types = ContentTypes::parse(self.text(CONTENT_TYPES)?)?;
        let mut copies = BTreeMap::new();
        let new_part = self.copy_part(&part, &mut copies, &mut types)?;
        if types.changed() {
            self.put(CONTENT_TYPES, types.write())?;
        }
        let new_id = self.free_slide_id(wanted)?;

        self.renew(&new_part, new_id)?;
        self.list_slide(&new_part, new_id, old_id)
    }

    /// Two slides must not share the id co-authoring knows them by. Shapes have
    /// a `creationId` too, inside the tree; those stay, as do the ones of
    /// the notes and the comments: PowerPoint's own duplicate leaves them.
    /// Gives back the old one and the new one.
    pub(crate) fn renew(&mut self, part: &str, new_id: u32) -> Result<Option<(u32, u32)>> {
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let root = doc.root().unwrap_or(0);
        let lists = [path(&doc, root, &["cSld", "extLst"]), child(&doc, root, "extLst")];
        let mut found = lists.into_iter().flatten().flat_map(|l| doc.descendants(l));
        if let Some(c) = found.find(|&d| doc.is_element(d) && doc.local(d) == "creationId") {
            if let Some(v) = doc.plain(c, "val").and_then(|v| v.parse::<u32>().ok()) {
                let mut patch = Patch::new(&doc);
                let new = v ^ new_id.wrapping_mul(2_654_435_761);
                patch.set_attr(c, "val", &new.to_string());
                let out = patch.finish();
                self.put(part, out)?;
                return Ok(Some((v, new)));
            }
        }
        Ok(None)
    }

    /// The name itself when nothing has or had it, and the first free one with a number otherwise.
    pub(crate) fn free_part(&self, part: &str) -> String {
        let taken = self.edits.contains_key(part) || self.package.contains(part);
        if taken { self.free_name(part) } else { part.to_string() }
    }

    /// Links a slide from the presentation, and lists it after another one and in its section.
    pub(crate) fn list_slide(&mut self, new_part: &str, new_id: u32, after: u32) -> Result<()> {
        let main = self.main.clone();
        let rels_name = rels_path(&main);
        let rels_text = self.text(&rels_name)?;
        let known = self.rels(&main);
        let slide_type = known.iter().find(|r| rel_kind(&r.rel_type) == "slide").map(|r| r.rel_type.clone());
        let mut table = crate::package::RelTable::new(&main, known, false);
        let rel = table.link_part(slide_type.as_deref().unwrap_or("slide"), new_part);
        self.put(&rels_name, table.write(Some(&rels_text)))?;

        let text = self.text(&main)?;
        let doc = parse(&main, &text)?;
        let mut patch = Patch::new(&doc);
        let list = child(&doc, doc.root().unwrap_or(0), "sldIdLst").unwrap_or(0);
        let entry = doc.elements(list).find(|&s| doc.plain(s, "id").is_some_and(|v| v == after.to_string()));
        let entry = entry.ok_or_else(|| Error::Invalid("slide missing from the list".into()))?;
        let r = doc.attrs(entry).iter().find(|a| a.ns == Ns::R).map_or("r:id", |a| a.name);
        let name = qualified(&doc, entry);
        let at = doc.span(entry).end;
        patch.replace(at..at, format!("<{name} id=\"{new_id}\" {r}=\"{}\"/>", escape_attr(&rel)));
        if let Some(e) = section_entry(&doc, after) {
            let at = doc.span(e).end;
            patch.replace(at..at, format!("<{} id=\"{new_id}\"/>", qualified(&doc, e)));
        }
        let out = patch.finish();
        self.put(&main, out)
    }

    /// An empty slide at the end, with an id that has to be free.
    pub fn insert_slide(&mut self, id: u32, layout: &str) -> Result<()> {
        if self.free_slide_id(Some(id))? != id {
            return Err(Error::Invalid(format!("slide id {id} is taken or out of range")));
        }
        self.whole(|deck| {
            let last = deck.slide_ids()?.last().cloned().ok_or_else(|| Error::Invalid("a deck without slides".into()))?;
            let part = deck.free_name("ppt/slides/slide1.xml");
            deck.add_part(&part, template::slide(), template::SLIDE_TYPE, &[("slideLayout", layout)])?;
            deck.list_slide(&part, id, last.0)
        })
    }

    /// A new XML part with its type and its relations.
    pub(crate) fn add_part(&mut self, part: &str, xml: String, kind: &str, to: &[(&str, &str)]) -> Result<()> {
        self.put(part, xml)?;
        let mut types = ContentTypes::parse(self.text(CONTENT_TYPES)?)?;
        types.ensure(part, kind);
        if types.changed() {
            self.put(CONTENT_TYPES, types.write())?;
        }
        let mut table = crate::package::RelTable::new(part, Vec::new(), false);
        for (kind, target) in to {
            table.link_part(kind, target);
        }
        self.put(&rels_path(part), table.write(None))
    }

    /// Writes the notes of a slide, which gets a page of notes when it had none.
    pub fn set_notes(&mut self, slide: &str, text: &str) -> Result<()> {
        let text = text.replace('\r', "").chars().filter(|&c| c >= ' ' || matches!(c, '\n' | '\t')).collect::<String>();
        if self.notes(slide)? == text.trim() {
            return Ok(());
        }
        self.whole(|deck| {
            let part = match deck.related(slide, "notesSlide") {
                Some(p) => p,
                None => {
                    let master = deck.notes_master()?;
                    let part = deck.free_name("ppt/notesSlides/notesSlide1.xml");
                    deck.add_part(&part, template::notes_slide(), template::NOTES_TYPE, &[("notesMaster", &master), ("slide", slide)])?;
                    let name = rels_path(slide);
                    let old = deck.text(&name)?;
                    let mut table = crate::package::RelTable::new(slide, parse_rels(&old), false);
                    table.link_part("notesSlide", &part);
                    deck.put(&name, table.write(Some(&old)))?;
                    part
                }
            };
            let old = deck.text(&part)?;
            let doc = parse(&part, &old)?;
            let is_body = |&n: &Id| doc.is_element(n) && doc.local(n) == "sp" && shapes::placeholder(&doc, n).is_some_and(|p| p.0 == "body");
            let body = doc.descendants(0).find(is_body).and_then(|n| child(&doc, n, "txBody"));
            let body = body.ok_or_else(|| Error::Invalid("the page of notes has no text".into()))?;
            let mut patch = Patch::new(&doc);
            text::replace(&doc, &mut patch, body, &text)?;
            let out = patch.finish();
            deck.put(&part, out)
        })
    }

    pub(crate) fn notes_master(&mut self) -> Result<String> {
        let main = self.main.clone();
        if let Some(m) = self.related(&main, "notesMaster") {
            return Ok(m);
        }
        // Its theme starts as the one of the slides.
        let theme = self.related(&main, "slideMaster").and_then(|m| self.related(&m, "theme")).and_then(|t| self.text(&t).ok());
        let [master, theme] = template::notes_master(&theme.unwrap_or_else(template::theme));
        let theme_part = self.free_name("ppt/theme/theme1.xml");
        self.add_part(&theme_part, theme.0, &theme.1, &[])?;
        self.edits.remove(&rels_path(&theme_part));
        let part = self.free_name("ppt/notesMasters/notesMaster1.xml");
        self.add_part(&part, master.0, &master.1, &[("theme", &theme_part)])?;
        let name = rels_path(&main);
        let old = self.text(&name)?;
        let mut table = crate::package::RelTable::new(&main, parse_rels(&old), false);
        let rel = table.link_part("notesMaster", &part);
        self.put(&name, table.write(Some(&old)))?;
        let text = self.text(&main)?;
        let doc = parse(&main, &text)?;
        let masters = child(&doc, doc.root().unwrap_or(0), "sldMasterIdLst").ok_or_else(|| Error::Invalid("no masters".into()))?;
        let p = qualified(&doc, masters).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let r = doc.root_decls().into_iter().find(|(_, u)| crate::ns::classify(u) == Ns::R).map_or("r", |(p, _)| p);
        let mut patch = Patch::new(&doc);
        let at = doc.span(masters).end;
        patch.replace(at..at, format!("<{p}notesMasterIdLst><{p}notesMasterId {r}:id=\"{rel}\"/></{p}notesMasterIdLst>"));
        let out = patch.finish();
        self.put(&main, out)?;
        Ok(part)
    }

    /// Whether a tag of the presentation has this name.
    pub fn has_tag(&self, name: &str) -> bool {
        let tags = self.rels(&self.main).into_iter().filter(|r| rel_kind(&r.rel_type) == "tags" && !r.external);
        tags.map(|r| resolve_target(&self.main, &r.target)).any(|part| {
            let Ok(text) = self.text(&part) else { return false };
            let Ok(doc) = parse(&part, &text) else { return false };
            let found = doc.descendants(0).any(|n| doc.is_element(n) && doc.local(n) == "tag" && doc.plain(n, "name").is_some_and(|v| v == name));
            found
        })
    }

    /// Language of new texts, from the defaults of the presentation.
    pub fn language(&self) -> String {
        let read = || {
            let text = self.text(&self.main).ok()?;
            let doc = parse(&self.main, &text).ok()?;
            let style = child(&doc, doc.root()?, "defaultTextStyle")?;
            let found = doc.descendants(style).filter(|&n| doc.is_element(n)).find_map(|n| doc.plain(n, "lang"));
            found.map(|v| v.into_owned())
        };
        read().filter(|l: &String| l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).unwrap_or_else(|| "en-US".into())
    }

    pub(crate) fn edits(&self) -> &BTreeMap<String, Option<Arc<[u8]>>> {
        &self.edits
    }

    pub(crate) fn set_edits(&mut self, edits: BTreeMap<String, Option<Arc<[u8]>>>) {
        self.edits = edits;
    }

    /// An image of the package, by its part, and nothing else, as the page can draw it.
    pub fn media(&self, part: &str) -> Option<(Vec<u8>, String)> {
        let types = ContentTypes::parse(self.text(CONTENT_TYPES).ok()?).ok()?;
        let kind = types.of(part).filter(|t| t.starts_with("image/"))?.to_string();
        Some(drawing::metafile::drawable(self.bytes(part).ok()??, kind))
    }

    /// The next slide id, or the lowest free one when a slide holds the last.
    /// An id that only a section still names counts as taken.
    pub(crate) fn free_slide_id(&self, wanted: Option<u32>) -> Result<u32> {
        let text = self.text(&self.main)?;
        let doc = parse(&self.main, &text)?;
        let entries = doc.descendants(0).filter(|&e| doc.is_element(e) && doc.local(e) == "sldId");
        let taken: BTreeSet<u32> = entries.filter_map(|e| doc.plain(e, "id")?.parse().ok()).collect();
        let next = taken.last().map_or(*SLIDE_IDS.start(), |m| m.saturating_add(1).max(*SLIDE_IDS.start()));
        wanted
            .into_iter()
            .chain(std::iter::once(next))
            .chain(SLIDE_IDS)
            .find(|i| SLIDE_IDS.contains(i) && !taken.contains(i))
            .ok_or_else(|| Error::Invalid("no slide id left".into()))
    }

    /// Copies a part and, below it, everything that is not shared.
    fn copy_part(&mut self, part: &str, copies: &mut BTreeMap<String, String>, types: &mut ContentTypes) -> Result<String> {
        if let Some(done) = copies.get(part) {
            return Ok(done.clone());
        }
        let new = self.free_name(part);
        copies.insert(part.to_string(), new.clone());
        let data = self.bytes(part)?.ok_or_else(|| Error::MissingPart(part.into()))?;
        self.edits.insert(new.clone(), Some(data.into()));
        if let Some(ct) = types.of(part).map(str::to_string) {
            types.ensure(&new, &ct);
        }
        let rels_name = rels_path(part);
        if !self.exists(&rels_name) {
            return Ok(new);
        }
        let text = self.text(&rels_name)?;
        let doc = parse(&rels_name, &text)?;
        let mut patch = Patch::new(&doc);
        for e in doc.elements(doc.root().unwrap_or(0)) {
            let kind = doc.plain(e, "Type").map(|t| rel_kind(&t).to_string()).unwrap_or_default();
            let target = doc.plain(e, "Target").unwrap_or_default().into_owned();
            if doc.plain(e, "TargetMode").is_some_and(|m| m == "External") {
                continue;
            }
            let old = resolve_target(part, &target);
            // Notes point back to their slide, and a slide may link to itself.
            if let Some(copy) = copies.get(&old) {
                patch.set_attr(e, "Target", &relative_target(&new, copy));
            } else if !SHARED.contains(&kind.as_str()) && self.exists(&old) {
                let copy = self.copy_part(&old, copies, types)?;
                patch.set_attr(e, "Target", &relative_target(&new, &copy));
            }
        }
        let out = patch.finish();
        // Some writers give each .rels a type of its own instead of a default.
        let ct = types.of(&rels_name).unwrap_or(RELS_TYPE).to_string();
        types.ensure(&rels_path(&new), &ct);
        self.put(&rels_path(&new), out)?;
        Ok(new)
    }

    /// `ppt/slides/slide3.xml` to the first free number after the highest.
    pub(crate) fn free_name(&self, part: &str) -> String {
        let (stem, ext) = part.rsplit_once('.').unwrap_or((part, "xml"));
        let stem = stem.trim_end_matches(|c: char| c.is_ascii_digit());
        // A removed part's name is not reused, so nothing old can point to it.
        let taken = |n: &str| self.edits.contains_key(n) || self.package.contains(n);
        (1..).map(|i| format!("{stem}{i}.{ext}")).find(|n| !taken(n)).unwrap_or_default()
    }

    /// Deletes a slide and the parts that only it used.
    pub fn delete_slide(&mut self, index: usize) -> Result<()> {
        self.whole(|deck| deck.delete(index))
    }

    fn delete(&mut self, index: usize) -> Result<()> {
        let (id, part) = self.slide(index)?;
        if self.slide_ids()?.len() == 1 {
            return Err(Error::Invalid("a deck without slides is not supported here".into()));
        }
        let main = self.main.clone();
        let before = self.reachable(None);

        let rels_name = rels_path(&main);
        let text = self.text(&rels_name)?;
        let doc = parse(&rels_name, &text)?;
        let mut patch = Patch::new(&doc);
        let mut gone = Vec::new();
        for e in doc.elements(doc.root().unwrap_or(0)) {
            let target = doc.plain(e, "Target").unwrap_or_default();
            if resolve_target(&main, &target).eq_ignore_ascii_case(&part) {
                gone.push(doc.plain(e, "Id").unwrap_or_default().into_owned());
                patch.remove(e);
            }
        }
        let rels_out = patch.finish();

        // The list, the section, and custom shows, which name it by relationship.
        let text = self.text(&main)?;
        let doc = parse(&main, &text)?;
        let mut patch = Patch::new(&doc);
        for e in doc.descendants(0).filter(|&e| doc.is_element(e)) {
            let by_rel =
                matches!(doc.local(e), "sldId" | "sld") && doc.attr(e, Ns::R, "id").is_some_and(|r| gone.contains(&r.into_owned()));
            let listed = doc.local(e) == "sldId" && doc.attr(e, Ns::R, "id").is_some() && doc.plain(e, "id").is_some_and(|v| v == id.to_string());
            if by_rel || listed || Some(e) == section_entry(&doc, id) {
                patch.remove(e);
            }
        }
        let main_out = patch.finish();
        self.put(&rels_name, rels_out)?;
        self.put(&main, main_out)?;

        // Slides link to slides, but so do notes, layouts, masters and the saved view.
        let after = self.reachable(Some(&part));
        for other in &after {
            self.unlink(other, &part)?;
        }
        let mut dead: BTreeSet<String> = before.difference(&after).cloned().collect();
        dead.insert(part);
        self.bury(dead)
    }

    /// Takes parts out of the package, with their relations and their types.
    pub(crate) fn bury(&mut self, mut dead: BTreeSet<String>) -> Result<()> {
        dead.extend(dead.iter().map(|n| rels_path(n)).collect::<Vec<_>>());
        for n in &dead {
            if self.exists(n) {
                let stored = self.package.stored_name(n).unwrap_or(n).to_string();
                self.edits.insert(stored, None);
            }
        }
        let text = self.text(CONTENT_TYPES)?;
        let doc = parse(CONTENT_TYPES, &text)?;
        let mut patch = Patch::new(&doc);
        for e in doc.elements(doc.root().unwrap_or(0)) {
            let name = doc.plain(e, "PartName").unwrap_or_default();
            if dead.iter().any(|d| d.eq_ignore_ascii_case(name.trim_start_matches('/'))) {
                patch.remove(e);
            }
        }
        let out = patch.finish();
        self.put(CONTENT_TYPES, out)
    }

    /// Drops what a part says about a slide that is going away.
    fn unlink(&mut self, part: &str, gone: &str) -> Result<()> {
        let rels_name = rels_path(part);
        let ids: Vec<String> = self
            .rels(part)
            .into_iter()
            .filter(|r| !r.external && resolve_target(part, &r.target).eq_ignore_ascii_case(gone))
            .map(|r| r.id)
            .collect();
        if ids.is_empty() {
            return Ok(());
        }
        let text = self.text(&rels_name)?;
        let doc = parse(&rels_name, &text)?;
        let mut patch = Patch::new(&doc);
        for e in doc.elements(doc.root().unwrap_or(0)) {
            if doc.plain(e, "Id").is_some_and(|i| ids.contains(&i.into_owned())) {
                patch.remove(e);
            }
        }
        let rels_out = patch.finish();
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let mut patch = Patch::new(&doc);
        for e in doc.descendants(0).filter(|&e| doc.is_element(e)) {
            if doc.attrs(e).iter().any(|a| a.ns == Ns::R && ids.iter().any(|i| *i == doc.attr_value(a))) {
                match doc.local(e) {
                    // `sld` is an entry of the outline in `viewProps.xml`.
                    "hlinkClick" | "hlinkMouseOver" | "hlinkHover" | "sld" => patch.remove(e),
                    other => return Err(Error::Invalid(format!("{other} points to the deleted slide"))),
                }
            }
        }
        let out = patch.finish();
        self.put(part, out)?;
        self.put(&rels_name, rels_out)
    }

    /// Parts reachable from the package, without passing through `without`.
    pub(crate) fn reachable(&self, without: Option<&str>) -> BTreeSet<String> {
        let mut seen = BTreeSet::new();
        let mut todo = vec![String::new()];
        while let Some(part) = todo.pop() {
            for r in self.rels(&part).into_iter().filter(|r| !r.external) {
                let target = resolve_target(&part, &r.target);
                if without.is_some_and(|w| w.eq_ignore_ascii_case(&target)) || !self.exists(&target) {
                    continue;
                }
                if seen.insert(target.clone()) {
                    todo.push(target);
                }
            }
        }
        seen
    }
}

fn section_entry(doc: &Doc, id: u32) -> Option<Id> {
    let id = id.to_string();
    doc.descendants(0).find(|&e| {
        doc.is_element(e) && doc.local(e) == "sldId" && doc.attr(e, Ns::R, "id").is_none() && doc.plain(e, "id").is_some_and(|v| v == id)
    })
}

fn doc_local(text: &str, id: Id) -> String {
    Doc::parse(text).map(|d| d.local(id).to_string()).unwrap_or_default()
}

pub(crate) fn qualified<'a>(doc: &Doc<'a>, id: Id) -> &'a str {
    let s = &doc.src[doc.span(id)][1..];
    &s[..s.find(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>').unwrap_or(s.len())]
}

/// Declares DrawingML on new elements when the root does not: some writers
/// repeat the declaration on every element instead.
pub(crate) fn bind(doc: &Doc, xml: String) -> String {
    if doc.root_decls().iter().any(|(_, u)| crate::ns::classify(u) == Ns::A) {
        return xml;
    }
    let uri = doc.src.split("xmlns:a=\"").nth(1).and_then(|s| s.split('"').next());
    let uri = uri.unwrap_or("http://schemas.openxmlformats.org/drawingml/2006/main");
    ["<a:p>", "<a:r>", "<a:br>", "<a:xfrm"].iter().fold(xml, |xml, tag| {
        let open = tag.trim_end_matches('>');
        let close = &tag[open.len()..];
        xml.replace(tag, &format!("{open} xmlns:a=\"{uri}\"{close}"))
    })
}

/// Prefix, with its colon, that the part binds to DrawingML.
pub(crate) fn a_prefix(doc: &Doc) -> String {
    let found = doc.root_decls().into_iter().find(|(_, u)| crate::ns::classify(u) == Ns::A).map(|(p, _)| p.to_string());
    match found {
        Some(p) if p.is_empty() => p,
        Some(p) => format!("{p}:"),
        None => "a:".into(),
    }
}
