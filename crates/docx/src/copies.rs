//! Charts and diagrams used more than once. Word refuses a file where two drawings
//! share one, so each drawing after the first gets its own copy of the part and of
//! everything below it.

use std::collections::{HashMap, HashSet};

use crate::error::Result;
use crate::ns::{rel_kind, Ns};
use crate::package::{relative_target, rels_path, resolve_target, Changes, Package, Rel, RelTable};
use crate::transfer::Parts;
use crate::xml::{Doc, Id, Patch};

pub const DATA: &str = "diagramData";
pub const DRAWING_TYPE: &str = "http://schemas.microsoft.com/office/2007/relationships/diagramDrawing";
const OWNED: &[&str] = &["chart", "chartEx", DATA, "diagramLayout", "diagramQuickStyle", "diagramColors"];
/// What the copies of a part can go on sharing.
const SHARED: &[&str] = &["image", "hyperlink"];
const DEPTH: usize = 8;

pub fn owns_any(rels: &RelTable) -> bool {
    rels.rels.iter().any(|r| !r.external && OWNED.contains(&rel_kind(&r.rel_type)))
}

/// A drawing that uses a part.
struct Use {
    drawing: Id,
    element: Id,
    attr: String,
    rel: Rel,
    part: String,
}

fn uses(doc: &Doc, rels: &RelTable) -> Vec<Use> {
    let mut out = Vec::new();
    for element in doc.descendants(0).filter(|&e| doc.is_element(e)) {
        for a in doc.attrs(element).iter().filter(|a| a.ns == Ns::R) {
            let id = doc.attr_value(a);
            let Some(rel) = rels.get(&id).filter(|r| OWNED.contains(&rel_kind(&r.rel_type))) else { continue };
            let Some(part) = rels.target(&id) else { continue };
            // The two versions of an alternative are one drawing.
            let mut drawing = element;
            let mut up = element;
            while up != 0 {
                up = doc.parent(up);
                if doc.w(up) == Some("drawing") || doc.is(up, Ns::Mc, "AlternateContent") {
                    drawing = up;
                }
            }
            out.push(Use { drawing, element, attr: a.name.to_string(), rel: rel.clone(), part });
        }
    }
    out
}

/// The drawing Word keeps ready for a diagram. Its data names it by a relationship of
/// the story, not of its own: `(relationship, part)`.
pub fn drawn(package: &Package, data: &str, home: &RelTable) -> Result<Option<(Rel, String)>> {
    let Some(text) = package.text(data)? else { return Ok(None) };
    let Ok(doc) = Doc::parse(&text) else { return Ok(None) };
    let id = doc.descendants(0).filter(|&e| doc.is_element(e) && doc.local(e) == "dataModelExt").find_map(|e| doc.plain(e, "relId"));
    Ok(id.and_then(|id| Some((home.get(&id)?.clone(), home.target(&id)?))).filter(|(r, _)| rel_kind(&r.rel_type) == "diagramDrawing"))
}

/// `word/charts/chart1.xml` with a number nobody has.
pub fn free_name(part: &str, taken: impl Fn(&str) -> bool) -> String {
    let (stem, ext) = part.rsplit_once('.').unwrap_or((part, "xml"));
    let stem = stem.trim_end_matches(|c: char| c.is_ascii_digit());
    (1..).map(|n| format!("{stem}{n}.{ext}")).find(|n| !taken(n)).unwrap_or_default()
}

/// The shape an embedded object or a control says it is drawn with, and the frame of both.
fn drawn_with(doc: &Doc, element: Id) -> Option<(&'static str, String, Id)> {
    let (name, shape) = if doc.is(element, Ns::O, "OLEObject") {
        ("ShapeID", doc.plain(element, "ShapeID")?)
    } else if doc.w(element) == Some("control") {
        ("w:shapeid", doc.wattr(element, "shapeid")?)
    } else {
        return None;
    };
    Some((name, shape.into_owned(), doc.parent(element)))
}

/// Gives their own shape to the objects whose shape has the name of an earlier one: Word finds
/// it by that name, and leaves only the picture of the second object. `kept` are the stories
/// that are not written again, and `written` the names of the others.
pub fn separate_objects<'a>(changes: &mut Changes, kept: impl Iterator<Item = &'a Doc<'a>>, written: &[&str]) {
    let texts: Vec<(&str, String)> =
        written.iter().filter_map(|name| Some((*name, String::from_utf8_lossy(changes.get(name)?).into_owned()))).collect();
    if !texts.iter().any(|(_, text)| text.contains("ShapeID=") || text.contains("shapeid=")) {
        return;
    }
    let docs: Vec<(&str, Doc)> = texts.iter().filter_map(|(name, text)| Some((*name, Doc::parse(text).ok()?))).collect();
    let shapes = |doc: &Doc, from: Id| -> Vec<(Id, String)> {
        let named = doc.descendants(from).filter(|&e| doc.is_element(e) && doc.ns(e) == Ns::V);
        named.filter_map(|e| Some((e, doc.plain(e, "id")?.into_owned()))).collect()
    };
    let mut used: HashSet<String> = kept.flat_map(|doc| shapes(doc, 0)).map(|(_, id)| id).collect();
    let mut taken = used.clone();
    taken.extend(docs.iter().flat_map(|(_, doc)| shapes(doc, 0)).map(|(_, id)| id));
    let mut next = 1025..;
    for (name, doc) in &docs {
        let mut patch = Patch::new(doc);
        for element in doc.descendants(0).filter(|&e| doc.is_element(e)) {
            let Some((attr, shape, frame)) = drawn_with(doc, element) else { continue };
            if used.insert(shape.clone()) {
                continue;
            }
            let Some(own) = next.by_ref().map(|n: u32| format!("_x0000_i{n}")).find(|id| !taken.contains(id)) else { return };
            patch.set_attr(element, attr, &own);
            shapes(doc, frame).iter().filter(|(_, id)| *id == shape).for_each(|(e, _)| patch.set_attr(*e, "id", &own));
        }
        if !patch.is_empty() {
            changes.set(name, patch.finish().into_bytes());
        }
    }
}

pub struct Copier<'a> {
    pub parts: Parts<'a>,
    pub strict: bool,
    pub changes: &'a mut Changes,
    /// Content types of the new parts.
    pub new_types: &'a mut Vec<(String, String)>,
    /// The first drawing of each part, as the story and the place in it.
    pub owners: HashMap<String, (String, Id)>,
}

impl Copier<'_> {
    /// Takes note of the drawings of a story that is not written again.
    pub fn keep(&mut self, doc: &Doc, rels: &RelTable) {
        for u in uses(doc, rels) {
            self.owners.entry(u.part).or_insert((rels.part.clone(), u.drawing));
        }
    }

    /// Gives their own parts to the repeated drawings of a written story. `homes` are
    /// the relationships of the original stories.
    pub fn separate(&mut self, rels: &mut RelTable, homes: &[&RelTable]) -> Result<()> {
        let Some(text) = self.changes.get(&rels.part).map(|d| String::from_utf8_lossy(d).into_owned()) else { return Ok(()) };
        let Ok(doc) = Doc::parse(&text) else { return Ok(()) };
        let mut patch = Patch::new(&doc);
        let mut copied: HashMap<(Id, String), String> = HashMap::new();
        for u in uses(&doc, rels) {
            let kind = rel_kind(&u.rel.rel_type);
            let me = (rels.part.clone(), u.drawing);
            let mine = *self.owners.entry(u.part.clone()).or_insert_with(|| me.clone()) == me;
            let home = homes.iter().find(|h| kind == DATA && h.rels.iter().any(|r| h.target(&r.id).as_deref() == Some(&u.part)));
            // The data of a diagram only works in the story its relationship is in.
            let moved = home.is_some_and(|h| h.part != rels.part);
            let added = self.parts.added.get(&u.part);
            if mine && !moved {
                // What came from another document finds its drawing from here on.
                if let Some((data, drawing)) = added.and_then(|a| Some((a.data.clone(), a.drawing.as_deref()?))) {
                    self.changes.set(&u.part, data);
                    let id = rels.link_part(DRAWING_TYPE, drawing);
                    self.point_to(&u.part, &id);
                }
                continue;
            }
            let id = match copied.get(&(u.drawing, u.part.clone())) {
                Some(id) => id.clone(),
                None => {
                    let copy = self.copy(&u.part, 0)?;
                    let ready = match added {
                        Some(added) => added.drawing.clone(),
                        None => home.map(|h| drawn(self.parts.package, &u.part, h)).transpose()?.flatten().map(|(_, part)| part),
                    };
                    if let Some(part) = ready {
                        let part = self.copy(&part, 0)?;
                        let id = rels.link_part(DRAWING_TYPE, &part);
                        self.point_to(&copy, &id);
                    }
                    let id = rels.link_part(&u.rel.rel_type, &copy);
                    copied.insert((u.drawing, u.part.clone()), id.clone());
                    id
                }
            };
            patch.set_attr(u.element, &u.attr, &id);
        }
        if !patch.is_empty() {
            let xml = patch.finish();
            self.changes.set(&rels.part, xml.into_bytes());
        }
        Ok(())
    }

    fn point_to(&mut self, data: &str, id: &str) {
        let Some(text) = self.changes.get(data).map(|d| String::from_utf8_lossy(d).into_owned()) else { return };
        let Ok(doc) = Doc::parse(&text) else { return };
        let mut patch = Patch::new(&doc);
        for e in doc.descendants(0).filter(|&e| doc.is_element(e) && doc.local(e) == "dataModelExt") {
            patch.set_attr(e, "relId", id);
        }
        let xml = patch.finish();
        self.changes.set(data, xml.into_bytes());
    }

    fn copy(&mut self, part: &str, depth: usize) -> Result<String> {
        let Some(part) = self.parts.stored_name(part) else { return Ok(part.to_string()) };
        let Some(data) = self.parts.data(&part)?.filter(|_| depth < DEPTH) else { return Ok(part) };
        let name = free_name(&part, |n| self.parts.contains(n) || self.changes.get(n).is_some());
        self.changes.set(&name, data);
        self.new_types.extend(self.parts.content_type(&part).map(|t| (name.clone(), t)));
        let mut rels = RelTable::new(&name, Vec::new(), self.strict);
        for mut rel in self.parts.rels(&part) {
            if !rel.external {
                let target = resolve_target(&part, &rel.target);
                let target = if SHARED.contains(&rel_kind(&rel.rel_type)) { target } else { self.copy(&target, depth + 1)? };
                rel.target = relative_target(&name, &target);
            }
            rels.rels.push(rel);
        }
        if rels.changed() {
            self.changes.set(&rels_path(&name), rels.write(None).into_bytes());
        }
        Ok(name)
    }
}
