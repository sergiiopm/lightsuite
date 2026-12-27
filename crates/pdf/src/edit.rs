//! Changes that are appended as an incremental update: turn a page, fill in a form, highlight,
//! comment and draw a signature. The original bytes stay at the start of the file, untouched.

use crate::object::{array, claims, dict, get, inherited, is_name, key, one, open, root, said, sub, text, text_string, unclaim, Append, File, Right};
use crate::pdfium::Rect;
use crate::unpack::{unpack, whole};
use crate::{limits, Error, Outcome, Result};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};
use std::collections::{BTreeSet, HashMap, HashSet};

pub(crate) struct Editing {
    pub(crate) file: Append,
    pages: Vec<ObjectId>,
    lost: Vec<String>,
}

/// What a signature of the file says about later changes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Signed {
    No,
    /// Signed without a rule. The signed version stays valid, and viewers show that it changed later.
    Approval,
    /// Certified: 1 nothing may change, 2 forms and signatures, 3 also comments.
    Certified(i64),
}

pub fn signed(doc: &Document) -> Signed {
    let certified = doc.catalog().ok().and_then(|c| sub(doc, sub(doc, c, b"Perms")?, b"DocMDP")).and_then(|sig| {
        array(doc, sig, b"Reference")
            .iter()
            .filter_map(|r| dict(doc, r))
            .find(|r| is_name(doc, r, b"TransformMethod", b"DocMDP"))
            .map(|r| sub(doc, r, b"TransformParams").and_then(|p| key(doc, p, b"P").as_i64().ok()).unwrap_or(2))
    });
    match certified {
        Some(level) => Signed::Certified(level),
        None if crate::object::signatures(doc) > 0 => Signed::Approval,
        None => Signed::No,
    }
}

/// Fields that a signature closed, and the least level of change that any of them allows.
struct Closed {
    all: bool,
    but: Vec<String>,
}

impl Closed {
    fn has(&self, field: &str) -> bool {
        let named = self.but.iter().any(|n| field == n || field.strip_prefix(n.as_str()).is_some_and(|rest| rest.starts_with('.')));
        self.all != named
    }
}

/// What the signatures of the file close: the rule inside each one (`FieldMDP`), or the one its field announced (`Lock`).
fn closed(doc: &Document) -> (Vec<Closed>, Option<i64>) {
    let (mut out, mut level) = (Vec::new(), None);
    for field in fields(doc).into_iter().filter(|f| f.kind == Kind::Signature) {
        let Ok(d) = doc.get_dictionary(field.id) else { continue };
        let Some(signature) = sub(doc, d, b"V") else { continue };
        let rules = array(doc, signature, b"Reference")
            .iter()
            .filter_map(|r| dict(doc, r))
            .filter(|r| is_name(doc, r, b"TransformMethod", b"FieldMDP"))
            .filter_map(|r| sub(doc, r, b"TransformParams"));
        for rule in rules.chain(sub(doc, d, b"Lock")) {
            let but: Vec<String> = array(doc, rule, b"Fields").iter().filter_map(|n| get(doc, n).as_str().ok()).map(said).collect();
            match key(doc, rule, b"Action").as_name() {
                Ok(b"All") => out.push(Closed { all: true, but: Vec::new() }),
                Ok(b"Exclude") => out.push(Closed { all: true, but }),
                Ok(b"Include") => out.push(Closed { all: false, but }),
                _ => {}
            }
            level = level.into_iter().chain(key(doc, rule, b"P").as_i64().ok()).min();
        }
    }
    (out, level)
}

impl Editing {
    /// `needs` is the least level of a certified file that allows the change.
    pub(crate) fn start(bytes: &[u8], password: Option<&str>, right: Right, needs: i64) -> Result<Self> {
        let doc = open(bytes, password)?;
        doc.allows(right)?;
        let mut lost = Vec::new();
        let refused = |who: &str, level: i64| {
            Err(Error::Refused(format!("{who} and does not allow this change (level {level}); save a copy without the signature")))
        };
        match (signed(&doc), closed(&doc).1) {
            (Signed::Certified(level), _) if level < needs => return refused("the author certified the file", level),
            (_, Some(level)) if level < needs => return refused("a signature closed the file", level),
            (Signed::Approval, _) => {
                lost.push("the file was signed: the signature covers the version before this change, and viewers will say so".into())
            }
            _ => {}
        }
        Self::of(bytes, doc, lost)
    }

    /// For a copy that only this program reads and that nobody keeps. What the author or a signature say of changing the file
    /// is not asked, because the file does not change.
    pub(crate) fn aside(bytes: &[u8], password: Option<&str>) -> Result<Self> {
        Self::of(bytes, open(bytes, password)?, Vec::new())
    }

    fn of(bytes: &[u8], doc: File, mut lost: Vec<String>) -> Result<Self> {
        let pages = doc.get_pages().into_values().collect();
        let file = Append::new(bytes, doc)?;
        if file.rewrites() {
            lost.push("the damaged file as it was: it is written again whole, repaired".into());
        }
        Ok(Editing { file, pages, lost })
    }

    fn page(&self, page: usize) -> Result<ObjectId> {
        self.pages.get(page).copied().ok_or_else(|| Error::Refused(format!("there is no page {}", page + 1)))
    }

    /// The page, to be changed. Some files show one page in several places. The one that is touched becomes a page of its own,
    /// or all of them would change.
    pub(crate) fn own_page(&mut self, index: usize) -> Result<ObjectId> {
        let page = self.page(index)?;
        if self.pages.iter().filter(|p| **p == page).count() == 1 {
            return Ok(page);
        }
        let (way, times) = self
            .way_to(index)
            .filter(|(way, _)| way.last().is_some_and(|w| w.1 == page))
            .ok_or_else(|| Error::Damaged("the same page is in several places and cannot be told apart".into()))?;
        let kept: Vec<(&[u8], Object)> = [&b"Resources"[..], b"MediaBox", b"CropBox", b"Rotate"]
            .into_iter()
            .filter_map(|name| Some((name, inherited(self.file.before(), page, name)?)))
            .collect();
        let mut above = root(self.file.before()).and_then(|r| self.file.now(r).ok()?.get(b"Pages").ok()?.as_reference().ok());
        let mut shared = false;
        for (place, id) in way {
            let parent = above.ok_or_else(|| Error::Damaged("no tree of pages".into()))?;
            shared |= times[&id] > 1;
            let mut here = id;
            if shared {
                let mut copy = self.file.now(id)?.clone();
                copy.set("Parent", parent);
                if id == page {
                    kept.iter().for_each(|(name, value)| copy.set(name.to_vec(), value.clone()));
                    // The tags speak of the other one.
                    copy.remove(b"StructParents");
                    let notes = self.notes_of(page)?;
                    copy.set("Annots", notes);
                }
                here = self.file.add(copy);
                let mut kids = self.kids(parent);
                kids[place] = here.into();
                self.file.edit(parent)?.set("Kids", kids);
            }
            above = Some(here);
        }
        let own = above.unwrap_or(page);
        self.pages[index] = own;
        Ok(own)
    }

    fn kids(&self, node: ObjectId) -> Vec<Object> {
        self.file.now(node).map_or_else(|_| Vec::new(), |d| array(self.file.before(), d, b"Kids").to_vec())
    }

    /// Place and number of each node from the top of the tree to a page, and how many times each node is in the tree.
    #[allow(clippy::type_complexity)]
    fn way_to(&self, index: usize) -> Option<(Vec<(usize, ObjectId)>, HashMap<ObjectId, usize>)> {
        let top = self.file.now(root(self.file.before())?).ok()?.get(b"Pages").ok()?.as_reference().ok()?;
        let (mut way, mut times, mut found, mut pages) = (Vec::new(), HashMap::new(), None, 0);
        let mut open = vec![(self.kids(top), 0)];
        while let Some((kids, next)) = open.last_mut() {
            let place = *next;
            *next += 1;
            let Some(kid) = kids.get(place) else {
                open.pop();
                way.pop();
                continue;
            };
            let Ok(id) = kid.as_reference() else { continue };
            *times.entry(id).or_insert(0) += 1;
            if self.file.now(id).is_ok_and(|d| d.has_type(b"Pages")) {
                if open.len() > limits::DEPTH || pages > limits::PAGES {
                    return None;
                }
                way.push((place, id));
                let inside = self.kids(id);
                open.push((inside, 0));
            } else {
                if pages == index {
                    found = Some(way.iter().copied().chain([(place, id)]).collect());
                }
                pages += 1;
            }
        }
        // Counted another way than lopdf, so it cannot be told which one it is.
        (pages == self.pages.len()).then_some((found?, times))
    }

    /// The notes of a page as it is now.
    pub(crate) fn notes_of(&self, page: ObjectId) -> Result<Vec<Object>> {
        let page = self.file.now(page)?;
        let list = match page.get(b"Annots") {
            Ok(Object::Reference(id)) if self.file.changed(*id).is_some() => self.file.changed(*id),
            Ok(list) => Some(get(self.file.before(), list)),
            Err(_) => return Ok(Vec::new()),
        };
        match list {
            Some(Object::Array(notes)) => Ok(notes.clone()),
            Some(Object::Null) | None => Ok(Vec::new()),
            _ => Err(Error::Damaged("the notes of the page are not a list".into())),
        }
    }

    /// Adds a note to a page, touching only the list of notes when that list is an object of its own.
    pub(crate) fn annotate(&mut self, page: ObjectId, note: Dictionary) -> Result<ObjectId> {
        let id = self.file.add(note);
        let mut notes = self.notes_of(page)?;
        notes.push(id.into());
        self.set_notes(page, notes)?;
        Ok(id)
    }

    pub(crate) fn set_notes(&mut self, page: ObjectId, notes: Vec<Object>) -> Result<()> {
        let list = |p: &ObjectId| self.file.now(*p).ok()?.get(b"Annots").ok()?.as_reference().ok();
        // Two pages can have one list between them, and the note is of one.
        match list(&page).filter(|own| self.pages.iter().filter(|p| list(p) == Some(*own)).count() == 1) {
            Some(own) => *self.file.edit_object(own)? = notes.into(),
            None => self.file.edit(page)?.set("Annots", notes),
        }
        Ok(())
    }

    /// Takes off the claim to be PDF/A or PDF/UA that the change makes false, and says so.
    pub(crate) fn breaks(&mut self, standard: &str, why: &str) -> Result<()> {
        let doc = self.file.before();
        let named = if standard == "pdfaid" { "PDF/A" } else { "PDF/UA" };
        let Some(claim) = claims(doc).into_iter().find(|c| c.starts_with(named)) else { return Ok(()) };
        let Some(id) = doc.catalog()?.get(b"Metadata").ok().and_then(|m| m.as_reference().ok()) else { return Ok(()) };
        if let Object::Stream(xmp) = self.file.edit_object(id)? {
            let plain = whole(xmp, 16 << 20).ok_or_else(|| Error::Damaged("its metadata cannot be read".into()))?;
            xmp.dict.remove(b"Filter");
            xmp.dict.remove(b"DecodeParms");
            xmp.set_content(unclaim(&plain, standard));
        }
        self.lost.push(format!("the claim to be {claim}: {why}"));
        Ok(())
    }

    /// PDF/A only allows plain RGB when the file says which RGB it means.
    pub(crate) fn breaks_by_note(&mut self, transparent: bool) -> Result<()> {
        let doc = self.file.before();
        let catalog = doc.catalog()?;
        let rgb = array(doc, catalog, b"OutputIntents").iter().filter_map(|i| dict(doc, i)).any(
            |i| matches!(key(doc, i, b"DestOutputProfile"), Object::Stream(s) if key(doc, &s.dict, b"N").as_i64().is_ok_and(|n| n == 3)),
        );
        let first = claims(doc).iter().any(|c| c.starts_with("PDF/A-1"));
        if transparent && first {
            self.breaks("pdfaid", "it allows no transparency, and a highlight is transparent")?;
        } else if !rgb {
            self.breaks("pdfaid", "the file does not say which RGB it uses, and the drawing has color")?;
        }
        self.breaks("pdfuaid", "the new note has no tag")
    }

    pub(crate) fn finish(self) -> Result<Outcome> {
        Ok(Outcome { bytes: self.file.finish()?, lost: self.lost })
    }
}

/// Turns pages by a multiple of 90 degrees. Nothing else in the file moves.
pub fn turn(bytes: &[u8], password: Option<&str>, pages: &[usize], degrees: i64) -> Result<Outcome> {
    if degrees % 90 != 0 {
        return Err(Error::Refused("a page turns by 90 degrees at a time".into()));
    }
    if degrees % 360 == 0 || pages.is_empty() {
        return Ok(Outcome { bytes: bytes.to_vec(), lost: Vec::new() });
    }
    let mut edit = Editing::start(bytes, password, Right::Pages, 4)?;
    for &page in pages.iter().collect::<BTreeSet<_>>() {
        let old = edit.page(page)?;
        let now = inherited(edit.file.before(), old, b"Rotate").and_then(|r| get(edit.file.before(), &r).as_i64().ok()).unwrap_or(0);
        let id = edit.own_page(page)?;
        edit.file.edit(id)?.set("Rotate", (now + degrees).rem_euclid(360));
    }
    edit.finish()
}

// ---------------------------------------------------------------- forms

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Text,
    Check,
    Radio,
    Button,
    Choice,
    Signature,
}

#[derive(Debug, Clone)]
pub struct Field {
    pub name: String,
    pub kind: Kind,
    pub value: String,
    pub read_only: bool,
    /// States of a check or radio button, or what a list offers.
    pub options: Vec<Choice>,
    id: ObjectId,
    boxes: Vec<ObjectId>,
    flags: i64,
    look: String,
    align: i64,
    limit: Option<i64>,
    /// The first line that a list box shows.
    top: usize,
    calculated: bool,
    /// Its format, or what it accepts, is a script.
    checked: bool,
}

/// The file keeps the code, and the page shows the text. Often they are the same.
#[derive(Debug, Clone, PartialEq)]
pub struct Choice {
    pub code: String,
    pub text: String,
}

impl Field {
    fn many(&self) -> bool {
        self.flags & (1 << 21) != 0
    }

    /// A list that shows several lines at once, not one that unfolds.
    fn is_box(&self) -> bool {
        self.kind == Kind::Choice && self.flags & (1 << 17) == 0
    }
}

/// The value that leaves a check box or radio button empty.
pub const OFF: &str = "Off";

pub fn fields(doc: &Document) -> Vec<Field> {
    struct Above {
        name: String,
        kind: Vec<u8>,
        flags: i64,
        value: String,
        look: String,
        align: i64,
    }
    // Of a list, the texts it has. A list inside another says nothing here, and could lead back to itself.
    fn plain(doc: &Document, value: &Object) -> String {
        match value {
            Object::Array(a) => a.iter().map(|v| alone(get(doc, v))).collect::<Vec<_>>().join("\n"),
            one => alone(one),
        }
    }
    fn alone(value: &Object) -> String {
        match value {
            Object::String(s, _) => said(s),
            Object::Name(n) => text(n),
            Object::Stream(s) => unpack(s, 1 << 20).map_or(String::new(), |b| said(&b.bytes)),
            _ => String::new(),
        }
    }
    fn states(doc: &Document, widget: &Dictionary) -> Vec<String> {
        let normal = sub(doc, widget, b"AP").and_then(|ap| sub(doc, ap, b"N"));
        normal.into_iter().flat_map(|n| n.iter()).map(|(k, _)| text(k)).filter(|k| k != OFF).collect()
    }
    fn walk(doc: &Document, id: ObjectId, up: &Above, depth: usize, seen: &mut HashSet<ObjectId>, out: &mut Vec<Field>) {
        let Ok(d) = doc.get_dictionary(id) else { return };
        if depth > limits::DEPTH || out.len() > 200_000 || !seen.insert(id) {
            return;
        }
        let part = key(doc, d, b"T").as_str().map(said).unwrap_or_default();
        let here = Above {
            name: match (up.name.is_empty(), part.is_empty()) {
                (true, _) => part,
                (_, true) => up.name.clone(),
                _ => format!("{}.{part}", up.name),
            },
            kind: key(doc, d, b"FT").as_name().map_or_else(|_| up.kind.clone(), <[u8]>::to_vec),
            flags: key(doc, d, b"Ff").as_i64().unwrap_or(up.flags),
            value: if d.has(b"V") { plain(doc, key(doc, d, b"V")) } else { up.value.clone() },
            look: key(doc, d, b"DA").as_str().map_or_else(|_| up.look.clone(), text),
            align: key(doc, d, b"Q").as_i64().unwrap_or(up.align),
        };
        let kids: Vec<ObjectId> = array(doc, d, b"Kids").iter().filter_map(|k| k.as_reference().ok()).collect();
        let named = |id: &ObjectId| doc.get_dictionary(*id).is_ok_and(|d| d.has(b"T"));
        if kids.iter().any(named) {
            kids.into_iter().for_each(|kid| walk(doc, kid, &here, depth + 1, seen, out));
            return;
        }
        let kind = match (here.kind.as_slice(), here.flags) {
            (b"Tx", _) => Kind::Text,
            (b"Ch", _) => Kind::Choice,
            (b"Sig", _) => Kind::Signature,
            (b"Btn", f) if f & (1 << 16) != 0 => Kind::Button,
            (b"Btn", f) if f & (1 << 15) != 0 => Kind::Radio,
            (b"Btn", _) => Kind::Check,
            _ => return,
        };
        let boxes = if kids.is_empty() { vec![id] } else { kids };
        let same = |code: String| Choice { text: code.clone(), code };
        let options: Vec<Choice> = match kind {
            Kind::Choice => array(doc, d, b"Opt")
                .iter()
                .map(|o| match get(doc, o) {
                    Object::Array(pair) => {
                        let part = |i: usize| pair.get(i).map(|v| plain(doc, get(doc, v)));
                        let code = part(0).unwrap_or_default();
                        Choice { text: part(1).unwrap_or_else(|| code.clone()), code }
                    }
                    one => same(plain(doc, one)),
                })
                .collect(),
            Kind::Check | Kind::Radio => {
                let mut all: Vec<String> = Vec::new();
                for state in boxes.iter().filter_map(|b| doc.get_dictionary(*b).ok()).flat_map(|w| states(doc, w)) {
                    if !all.contains(&state) {
                        all.push(state);
                    }
                }
                all.into_iter().map(same).collect()
            }
            _ => Vec::new(),
        };
        let script = |names: &[&[u8]]| {
            let has = |d: &Dictionary| sub(doc, d, b"AA").is_some_and(|a| names.iter().any(|n| a.has(n)));
            has(d) || boxes.iter().any(|b| doc.get_dictionary(*b).is_ok_and(has))
        };
        out.push(Field {
            name: here.name,
            kind,
            value: here.value,
            read_only: here.flags & 1 != 0,
            options,
            id,
            flags: here.flags,
            look: here.look,
            align: here.align,
            limit: key(doc, d, b"MaxLen").as_i64().ok(),
            top: key(doc, d, b"TI").as_i64().ok().and_then(|t| usize::try_from(t).ok()).unwrap_or(0),
            calculated: script(&[b"C"]),
            checked: script(&[b"F", b"K", b"V"]),
            boxes,
        });
    }
    let (mut seen, mut out) = (HashSet::new(), Vec::new());
    let Some(form) = doc.catalog().ok().and_then(|c| sub(doc, c, b"AcroForm")) else { return out };
    let top = Above {
        name: String::new(),
        kind: Vec::new(),
        flags: 0,
        value: String::new(),
        look: key(doc, form, b"DA").as_str().map(text).unwrap_or_default(),
        align: key(doc, form, b"Q").as_i64().unwrap_or(0),
    };
    for field in array(doc, form, b"Fields") {
        if let Ok(id) = field.as_reference() {
            walk(doc, id, &top, 0, &mut seen, &mut out);
        }
    }
    out
}

pub fn fill(bytes: &[u8], password: Option<&str>, values: &[(String, String)]) -> Result<Outcome> {
    if values.is_empty() {
        return Ok(Outcome { bytes: bytes.to_vec(), lost: Vec::new() });
    }
    let mut edit = Editing::start(bytes, password, Right::Fill, 2)?;
    // Several fields with the same whole name are one for whoever fills in the form, and all of them take the value.
    let mut known: HashMap<String, Vec<Field>> = HashMap::new();
    for field in fields(edit.file.before()) {
        known.entry(field.name.clone()).or_default().push(field);
    }
    let calculated = known.values().flatten().filter(|f| f.calculated).count();
    if calculated > 0 {
        edit.lost.push(format!("{calculated} fields that the form calculates with a script: they keep their old value"));
    }
    let locks = closed(edit.file.before()).0;
    let (mut undrawn, mut foreign, mut unformatted) = (false, false, Vec::new());
    for (name, value) in values {
        let same = known.get(name).ok_or_else(|| Error::Refused(format!("there is no field \"{name}\"")))?;
        if same.iter().all(|f| f.read_only) {
            return Err(Error::Refused(format!("the field \"{name}\" is read only")));
        }
        if locks.iter().any(|l| l.has(name)) {
            return Err(Error::Refused(format!("a signature of the file closed the field \"{name}\"; save a copy without the signature")));
        }
        if same.iter().any(|f| f.checked) && !value.is_empty() {
            unformatted.push(format!("\"{name}\""));
        }
        let states: Vec<&str> =
            same.iter().filter(|f| matches!(f.kind, Kind::Check | Kind::Radio)).flat_map(|f| &f.options).map(|o| o.code.as_str()).collect();
        for field in same {
            match field.kind {
                Kind::Text | Kind::Choice => {
                    undrawn |= !set_text(&mut edit, field, value)?;
                    foreign |= !field.boxes.iter().all(|&b| has_font(edit.file.before(), b, field) && !matches!(appearance(edit.file.before(), b, field, value, &[]), Some((_, false))));
                }
                Kind::Check | Kind::Radio => set_state(&mut edit, field, value, &states)?,
                Kind::Button | Kind::Signature => return Err(Error::Refused(format!("the field \"{name}\" does not take a value"))),
            }
        }
    }
    if !unformatted.is_empty() {
        edit.lost.push(format!(
            "the scripts that give form to {} and check it: it stays as it was typed, whether the form would accept it or not",
            unformatted.join(", ")
        ));
    }
    let catalog = root(edit.file.before()).ok_or_else(|| Error::Damaged("no catalog".into()))?;
    let before = edit.file.before().catalog()?;
    let form = sub(edit.file.before(), before, b"AcroForm").cloned().unwrap_or_default();
    let rights = sub(edit.file.before(), before, b"Perms").is_some_and(|p| p.has(b"UR3") || p.has(b"UR"));
    if form.has(b"XFA") {
        edit.file.edit_sub(catalog, b"AcroForm")?.remove(b"XFA");
        edit.lost.push("XFA version of the form, which would show the old values: the normal fields stay".into());
    }
    if undrawn {
        edit.file.edit_sub(catalog, b"AcroForm")?.set("NeedAppearances", true);
        edit.lost.push("letters the font of the form does not have: the value is saved, and each viewer draws it in its own way".into());
    }
    if undrawn || foreign {
        for standard in ["pdfaid", "pdfuaid"] {
            edit.breaks(standard, "the file does not carry the font of the form")?;
        }
    }
    if rights {
        edit.file.edit(catalog)?.remove(b"Perms");
        edit.lost.push("special rights for Adobe Reader, which end when the file changes".into());
    }
    edit.finish()
}

/// What each box to mark is called when it is marked, and whether it is, by its page and its place among the notes of it.
/// PDFium says neither of them well: it does not find the name.
pub(crate) fn marks(doc: &Document) -> HashMap<(usize, usize), (String, bool)> {
    let mut out = HashMap::new();
    for (page, id) in doc.get_pages().into_values().enumerate() {
        let Ok(page_dict) = doc.get_dictionary(id) else { continue };
        for (index, note) in array(doc, page_dict, b"Annots").iter().enumerate() {
            let Some(widget) = dict(doc, note).filter(|d| is_name(doc, d, b"Subtype", b"Widget")) else { continue };
            let Some(normal) = sub(doc, widget, b"AP").and_then(|ap| ap.get(b"N").ok()) else { continue };
            // A field to write in has its drawing there, and not a list of them.
            let Object::Dictionary(states) = get(doc, normal) else { continue };
            if let Some(on) = states.iter().map(|(k, _)| text(k)).find(|k| k != OFF) {
                let now = key(doc, widget, b"AS").as_name().is_ok_and(|name| text(name) == on);
                out.insert((page, index), (on, now));
            }
        }
    }
    out
}

fn set_state(edit: &mut Editing, field: &Field, value: &str, states: &[&str]) -> Result<()> {
    if value != OFF && !states.contains(&value) {
        return Err(Error::Refused(format!("\"{value}\" is not a state of \"{}\": {}", field.name, states.join(", "))));
    }
    let name = |v: &str| Object::Name(v.chars().map(|c| c as u8).collect());
    edit.file.edit(field.id)?.set("V", name(value));
    for &widget in &field.boxes {
        let doc = edit.file.before();
        let has = doc
            .get_dictionary(widget)
            .ok()
            .and_then(|w| sub(doc, sub(doc, w, b"AP")?, b"N"))
            .is_some_and(|n| n.iter().any(|(k, _)| text(k) == value));
        edit.file.edit(widget)?.set("AS", name(if has { value } else { OFF }));
    }
    Ok(())
}

/// Sets the value and draws it. False as in [`draw`].
fn set_text(edit: &mut Editing, field: &Field, value: &str) -> Result<bool> {
    if field.limit.is_some_and(|max| value.chars().count() as i64 > max) {
        return Err(Error::Refused(format!("\"{}\" takes {} letters at most", field.name, field.limit.unwrap_or(0))));
    }
    if field.kind == Kind::Choice {
        return set_choice(edit, field, value);
    }
    let target = edit.file.edit(field.id)?;
    target.set("V", text_string(value));
    target.remove(b"RV");
    draw(edit, field, value, &[])
}

/// Several values of a list go one in each line. A value is a code; a text of the list is taken for its code.
fn set_choice(edit: &mut Editing, field: &Field, value: &str) -> Result<bool> {
    let place = |v: &str| field.options.iter().position(|o| o.code == v).or_else(|| field.options.iter().position(|o| o.text == v));
    let wanted: Vec<&str> = if field.many() { value.lines().collect() } else { vec![value] };
    let mut chosen: Vec<usize> = Vec::new();
    let free = field.flags & (1 << 18) != 0 && !field.is_box();
    for one in wanted.iter().filter(|v| !v.is_empty() || place(v).is_some()) {
        match place(one) {
            Some(at) => chosen.push(at),
            None if free => {}
            None => return Err(Error::Refused(format!("\"{one}\" is not in the list of \"{}\"", field.name))),
        }
    }
    chosen.sort_unstable();
    chosen.dedup();
    let codes: Vec<Object> = chosen.iter().map(|&i| text_string(&field.options[i].code)).collect();
    let target = edit.file.edit(field.id)?;
    match codes.len() {
        0 => target.set("V", text_string(value)),
        1 => target.set("V", codes[0].clone()),
        _ => target.set("V", codes),
    }
    target.remove(b"RV");
    target.remove(b"I");
    if field.is_box() && !chosen.is_empty() {
        target.set("I", chosen.iter().map(|&i| Object::from(i as i64)).collect::<Vec<_>>());
    }
    let shown = chosen.first().map_or(value, |&i| &field.options[i].text);
    draw(edit, field, shown, &chosen)
}

/// Draws the value in every box of the field. False when the font cannot, and the viewer has to.
fn draw(edit: &mut Editing, field: &Field, value: &str, chosen: &[usize]) -> Result<bool> {
    let mut drawn = true;
    for &widget in &field.boxes {
        match appearance(edit.file.before(), widget, field, value, chosen) {
            Some((look, _)) => {
                let look = edit.file.add(look);
                edit.file.edit(widget)?.set("AP", one("N", look));
            }
            None => {
                edit.file.edit(widget)?.remove(b"AP");
                drawn = false;
            }
        }
    }
    Ok(drawn)
}

/// Draws the value of every field to write in or to choose from, for a file that leaves it to each viewer. Says how many
/// boxes are left without a drawing that shows all of it.
pub(crate) fn draw_all(doc: &mut Document) -> usize {
    let mut blind = 0;
    for field in fields(doc) {
        if matches!(field.kind, Kind::Signature) {
            continue;
        }
        let chosen: Vec<usize> = match field.kind {
            Kind::Choice => {
                let has = |v: &str| field.options.iter().position(|o| o.code == v).or_else(|| field.options.iter().position(|o| o.text == v));
                let mut chosen: Vec<usize> = field.value.lines().filter_map(has).collect();
                chosen.sort_unstable();
                chosen.dedup();
                chosen
            }
            _ => Vec::new(),
        };
        let shown = chosen.first().map_or(field.value.as_str(), |&i| &field.options[i].text);
        for &widget in &field.boxes {
            let Ok(d) = doc.get_dictionary(widget) else { continue };
            if !matches!(field.kind, Kind::Text | Kind::Choice) {
                let has = sub(doc, d, b"AP").is_some_and(|ap| *key(doc, ap, b"N") != Object::Null);
                blind += usize::from(!has && seen(doc, d, &field));
                continue;
            }
            // Text with its own form, and bar codes, are drawn by who made them, if they are.
            let own = [d, doc.get_dictionary(field.id).unwrap_or(d)];
            let code = own.iter().any(|d| d.has(b"PMD"));
            if (code || own.iter().any(|d| d.has(b"RV"))) && (shown.trim().is_empty() || shows(doc, d)) {
                continue;
            }
            match (!code).then(|| appearance(doc, widget, &field, shown, &chosen)).flatten() {
                Some((look, _)) => {
                    let look = doc.add_object(look);
                    if let Some(d) = crate::object::dict_mut(doc, widget) {
                        d.set("AP", one("N", look));
                    }
                }
                None => blind += 1,
            }
        }
    }
    blind
}

/// Whether a box without a drawing would show something if a viewer made it.
fn seen(doc: &Document, widget: &Dictionary, field: &Field) -> bool {
    let style = sub(doc, widget, b"MK").is_some_and(|s| [&b"BG"[..], b"BC", b"CA", b"I"].iter().any(|k| s.has(k)));
    let on = matches!(field.kind, Kind::Check | Kind::Radio) && !matches!(field.value.as_str(), "" | OFF);
    style || on
}

/// Whether the drawing of a box writes or paints something, and is not the empty one that some programs leave.
fn shows(doc: &Document, widget: &Dictionary) -> bool {
    let Some(Object::Stream(look)) = sub(doc, widget, b"AP").map(|ap| key(doc, ap, b"N")) else { return false };
    let Some(content) = whole(look, 16 << 20) else { return true };
    let paints = |op: &[u8]| matches!(op, b"Tj" | b"TJ" | b"'" | b"\"" | b"Do" | b"f" | b"F" | b"f*" | b"S" | b"s" | b"B" | b"b" | b"sh" | b"BI");
    content.split(|c| c.is_ascii_whitespace() || matches!(c, b')' | b']' | b'>')).any(paints)
}

/// Whether the file carries the font that draws the value, as PDF/A and PDF/UA ask.
fn has_font(doc: &Document, widget: ObjectId, field: &Field) -> bool {
    let own = doc.get_dictionary(widget).ok().and_then(|d| key(doc, d, b"DA").as_str().ok()).map(text);
    let look = own.unwrap_or_else(|| field.look.clone());
    let name = look.split_whitespace().find_map(|p| p.strip_prefix('/')).unwrap_or_default().to_owned();
    let font = || {
        let form = sub(doc, doc.catalog().ok()?, b"AcroForm")?;
        let font = sub(doc, sub(doc, sub(doc, form, b"DR")?, b"Font")?, name.as_bytes())?;
        sub(doc, font, b"FontDescriptor")
    };
    font().is_some_and(|f| [&b"FontFile"[..], b"FontFile2", b"FontFile3"].iter().any(|k| f.has(k)))
}

/// Widths of Helvetica from the space to the tilde, in thousandths.
#[rustfmt::skip]
const HELVETICA: [u16; 95] = [
    278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,
    1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,
    333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,
];

/// The letters of WinAnsi from 128 on. Those that are controls do not exist.
const HIGH: &str = "€\u{81}‚ƒ„…†‡ˆ‰Š‹Œ\u{8d}Ž\u{8f}\u{90}‘’“”•–—˜™š›œ\u{9d}žŸ";

fn win_ansi(c: char) -> Option<u8> {
    match c as u32 {
        32..=126 | 160..=255 => Some(c as u8),
        _ => HIGH.chars().position(|h| h == c).map(|i| 128 + i as u8),
    }
}

/// The letter that a name of a font stands for, of those that WinAnsi and the usual fonts have.
fn letter(name: &[u8]) -> Option<char> {
    const LOW: &str = "space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash \
        zero one two three four five six seven eight nine colon semicolon less equal greater question at \
        A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave \
        a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde";
    const LATIN: &str = "nbspace exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot \
        sfthyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior \
        ordmasculine guillemotright onequarter onehalf threequarters questiondown \
        Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis \
        Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls \
        agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis \
        eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis";
    const OTHERS: &str = "Euro € quotesinglbase ‚ florin ƒ quotedblbase „ ellipsis … dagger † daggerdbl ‡ circumflex ˆ perthousand ‰ Scaron Š \
        guilsinglleft ‹ OE Œ Zcaron Ž quoteleft ‘ quoteright ’ quotedblleft “ quotedblright ” bullet • endash – emdash — tilde ˜ trademark ™ \
        scaron š guilsinglright › oe œ zcaron ž Ydieresis Ÿ Lslash Ł lslash ł dotlessi ı fi ﬁ fl ﬂ minus − fraction ⁄ breve ˘ dotaccent ˙ \
        hungarumlaut ˝ ogonek ˛ caron ˇ middot ·";
    let name = std::str::from_utf8(name).ok()?;
    let place = |all: &str, from: u32| all.split_whitespace().position(|n| n == name).and_then(|at| char::from_u32(from + at as u32));
    let mut others = OTHERS.split_whitespace();
    place(LOW, 32).or_else(|| place(LATIN, 160)).or_else(|| others.find(|n| *n == name).and_then(|_| others.next()?.chars().next())).or_else(|| {
        let code = name.strip_prefix("uni").filter(|n| n.len() == 4)?;
        char::from_u32(u32::from_str_radix(code, 16).ok()?)
    })
}

/// The only letter of a text, if it has one.
fn alone(text: Option<String>) -> Option<char> {
    let text = text?;
    let mut all = text.chars();
    all.next().filter(|_| all.next().is_none())
}

/// The code of each letter in a font of the form, or nothing for a font whose letters cannot be told apart from here. A
/// letter that is not in it would be drawn as another one, or as nothing.
fn letters(doc: &Document, font: &Dictionary) -> Option<HashMap<char, u8>> {
    let kind = key(doc, font, b"Subtype").as_name().ok()?;
    if !matches!(kind, b"Type1" | b"MMType1" | b"TrueType") {
        return None;
    }
    let base = key(doc, font, b"BaseFont").as_name().map(text).unwrap_or_default();
    let detail = sub(doc, font, b"FontDescriptor");
    let carried = detail.is_some_and(|f| [&b"FontFile"[..], b"FontFile2", b"FontFile3"].iter().any(|k| f.has(k)));
    let symbols = detail.is_some_and(|f| key(doc, f, b"Flags").as_i64().unwrap_or(0) & 4 != 0);
    if base.contains("Symbol") || base.contains("Dingbats") || symbols && !font.has(b"Encoding") {
        return None;
    }
    // What the font says of its codes. `lopdf` is not asked for the differences: with one name that it does not know it
    // leaves all of them out, and says nothing.
    let coding = key(doc, font, b"Encoding");
    let own = dict(doc, coding);
    let named = own.map_or(coding, |d| key(doc, d, b"BaseEncoding")).as_name().ok();
    let mut codes = [None; 256];
    match named {
        Some(b"WinAnsiEncoding") => {
            for c in (32..=255).filter_map(char::from_u32).chain(HIGH.chars().filter(|c| !c.is_control())) {
                if let Some(code) = win_ansi(c) {
                    codes[code as usize] = Some(c);
                }
            }
        }
        // The coding of a font that comes in the file, when it is not said here, is inside of it.
        None if carried => {}
        None | Some(b"StandardEncoding" | b"MacRomanEncoding") => {
            let mut plain = Dictionary::new();
            plain.set("Type", Object::Name(b"Font".to_vec()));
            plain.set("Subtype", Object::Name(b"Type1".to_vec()));
            plain.set("Encoding", Object::Name(named.unwrap_or(b"StandardEncoding").to_vec()));
            let base = plain.get_font_encoding_with_limit(doc, 1 << 20).ok()?;
            for code in 32..=255u8 {
                codes[code as usize] = alone(base.bytes_to_string(&[code]).ok());
            }
        }
        Some(_) => return None,
    }
    let mut at = 0;
    for part in own.map_or(&[][..], |d| array(doc, d, b"Differences")) {
        match get(doc, part) {
            Object::Integer(n) => at = usize::try_from(*n).unwrap_or(256),
            Object::Name(name) => {
                if let Some(code) = codes.get_mut(at) {
                    *code = letter(name);
                }
                at = at.saturating_add(1);
            }
            _ => return None,
        }
    }
    // What the font says when its text is copied. It has to say the same, and is all there is when it says nothing else.
    if font.has(b"ToUnicode") {
        let copied = font.get_font_encoding_with_limit(doc, 1 << 20).ok()?;
        for code in 32..=255u8 {
            let c = alone(copied.bytes_to_string(&[code]).ok());
            let known = &mut codes[code as usize];
            *known = if carried && named.is_none() && own.is_none() { c } else { known.filter(|k| Some(*k) == c) };
        }
    }
    let first = key(doc, font, b"FirstChar").as_i64().unwrap_or(0);
    let widths = array(doc, font, b"Widths");
    let mut out = HashMap::new();
    for code in 32..=255u8 {
        let Some(c) = codes[code as usize] else { continue };
        let there = if carried {
            let place = usize::try_from(i64::from(code) - first).ok();
            place.and_then(|p| widths.get(p)).and_then(|w| get(doc, w).as_float().ok()).is_some_and(|w| w > 0.0)
        } else {
            // Those that every viewer has for a font that does not come in the file.
            win_ansi(c).is_some() || "ŁłıﬁﬂŽž−⁄˘˙˝˛ˇ".contains(c)
        };
        if there {
            out.entry(c).or_insert(code);
        }
    }
    Some(out)
}

/// The value drawn, and whether it is with the font of the form. If that one does not have all the letters it is Helvetica,
/// and if that one does not either, nothing.
fn appearance(doc: &Document, widget: ObjectId, field: &Field, value: &str, chosen: &[usize]) -> Option<(Stream, bool)> {
    let d = doc.get_dictionary(widget).ok()?;
    let rect: Vec<f64> = array(doc, d, b"Rect").iter().filter_map(|n| get(doc, n).as_float_f64().ok()).collect();
    let [x1, y1, x2, y2] = rect[..] else { return None };
    let (mut w, mut h) = ((x2 - x1).abs(), (y2 - y1).abs());
    let style = sub(doc, d, b"MK");
    let turned = style.map_or(0, |s| key(doc, s, b"R").as_i64().unwrap_or(0)).rem_euclid(360);
    if turned % 180 != 0 {
        (w, h) = (h, w);
    }
    let look = key(doc, d, b"DA").as_str().map_or_else(|_| field.look.clone(), text);
    let parts: Vec<&str> = look.split_whitespace().collect();
    let written = parts.iter().position(|p| *p == "Tf").filter(|at| *at >= 2 && parts[at - 1].parse::<f64>().is_ok());
    let parts = if written.is_some() { parts } else { vec!["/Helv", "0", "Tf", "0", "g"] };
    let at = written.unwrap_or(2);
    let name = parts[at - 2].trim_start_matches('/');
    let wanted: f64 = parts[at - 1].parse().ok()?;
    let color: String = parts.iter().enumerate().filter(|(i, _)| *i > at || *i + 2 < at).map(|(_, p)| format!("{p} ")).collect();

    let form = sub(doc, doc.catalog().ok()?, b"AcroForm")?;
    let fonts = sub(doc, form, b"DR").and_then(|r| sub(doc, r, b"Font"));
    let font = fonts.and_then(|f| f.get(name.as_bytes()).ok());
    // A list box shows all it offers, from the line it was at, or from the one chosen if that would stay out.
    let all: String = if field.is_box() {
        field.options.iter().map(|o| format!("{}\n", o.text.replace(['\r', '\n'], " "))).collect()
    } else {
        value.replace("\r\n", "\n")
    };
    // A hidden value is drawn as stars, whatever it says.
    let hidden = field.flags & (1 << 13) != 0;
    let all = if hidden { "*".repeat(value.chars().count()) } else { all };
    let all = all.replace('\t', " ");
    let coded = |code: &dyn Fn(char) -> Option<u8>| -> Option<Vec<Vec<u8>>> { all.split(['\n', '\r']).map(|l| l.chars().map(code).collect()).collect() };
    let own = font.and_then(|f| dict(doc, f)).and_then(|f| letters(doc, f)).and_then(|own| coded(&|c| own.get(&c).copied()));
    let font = font.filter(|_| own.is_some());
    let detail = font.and_then(|f| dict(doc, f));
    let lines = match own {
        Some(lines) => lines,
        None => coded(&win_ansi)?,
    };
    let first = detail.map_or(0, |f| key(doc, f, b"FirstChar").as_i64().unwrap_or(0));
    let widths = detail.map_or(&[][..], |f| array(doc, f, b"Widths"));
    let advance = |c: u8| {
        let own = widths.get((c as i64 - first).max(0) as usize).and_then(|w| get(doc, w).as_float_f64().ok());
        own.unwrap_or_else(|| HELVETICA.get((c as usize).wrapping_sub(32)).copied().unwrap_or(556) as f64) / 1000.0
    };
    let measure = |line: &[u8]| line.iter().map(|&c| advance(c)).sum::<f64>();

    let multiline = field.kind == Kind::Text && field.flags & (1 << 12) != 0;
    let comb = field.flags & (1 << 24) != 0 && field.limit.is_some_and(|m| m > 0) && !multiline;
    let room = (w - 4.0).max(1.0);
    let wrap = |size: f64| -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        for line in &lines {
            let mut now: Vec<u8> = Vec::new();
            for word in line.split_inclusive(|&c| c == b' ') {
                if !now.is_empty() && (measure(&now) + measure(word)) * size > room {
                    out.push(std::mem::take(&mut now));
                }
                now.extend(word);
            }
            out.push(now);
        }
        out
    };
    let (size, lines) = if field.is_box() {
        (if wanted > 0.0 { wanted } else { 12.0 }, lines)
    } else if multiline {
        let mut size = if wanted > 0.0 { wanted } else { 12.0 };
        while wanted <= 0.0 && size > 4.0 && wrap(size).len() as f64 * size * 1.15 > h - 4.0 {
            size -= 0.5;
        }
        (size, wrap(size))
    } else {
        let line = lines.join(&b' ');
        let fits = (room / measure(&line).max(0.01)).min((h - 2.0) / 1.15).clamp(4.0, 12.0);
        (if wanted > 0.0 { wanted } else { fits }, vec![line])
    };

    let colors = |name: &[u8]| -> Option<String> {
        let c: Vec<String> =
            array(doc, style?, name).iter().filter_map(|n| get(doc, n).as_float_f64().ok()).map(|n| format!("{n} ")).collect();
        (!c.is_empty()).then(|| c.concat())
    };
    let paint = |c: &str, ops: [&str; 3]| {
        format!(
            "{c}{}",
            ops[match c.split_whitespace().count() {
                1 => 0,
                3 => 1,
                _ => 2,
            }]
        )
    };
    let mut out = String::from("q\n");
    if let Some(c) = colors(b"BG") {
        out += &format!("{} 0 0 {w:.2} {h:.2} re f\n", paint(&c, ["g", "rg", "k"]));
    }
    if let Some(c) = colors(b"BC") {
        out += &format!("{} 0.5 0.5 {:.2} {:.2} re S\n", paint(&c, ["G", "RG", "K"]), w - 1.0, h - 1.0);
    }
    out += &format!("Q\n/Tx BMC\nq\n1 1 {:.2} {:.2} re W n\n", (w - 2.0).max(0.0), (h - 2.0).max(0.0));
    let step = size * 1.15;
    let fit = ((h - 2.0) / step).floor().max(1.0) as usize;
    let top = match chosen.first() {
        Some(&first) if first < field.top || first >= field.top + fit => first.min(lines.len().saturating_sub(fit)),
        _ => field.top,
    };
    if field.is_box() {
        for row in chosen.iter().filter(|&&i| i >= top && i - top <= fit).map(|i| i - top) {
            out += &format!("0.6 0.757 0.855 rg 1 {:.2} {:.2} {step:.2} re f\n", h - 1.0 - step * (row + 1) as f64, w - 2.0);
        }
    }
    out += &format!("BT\n{color}/{name} {size:.2} Tf\n");
    let mut content = out.into_bytes();
    let mut show = |x: f64, y: f64, line: &[u8]| {
        content.extend(format!("1 0 0 1 {x:.2} {y:.2} Tm (").bytes());
        for &c in line {
            if matches!(c, b'(' | b')' | b'\\') {
                content.push(b'\\');
            }
            content.push(c);
        }
        content.extend(b") Tj\n");
    };
    let start = |line: &[u8]| match field.align {
        1 => (w - measure(line) * size) / 2.0,
        2 => w - 2.0 - measure(line) * size,
        _ => 2.0,
    };
    let middle = (h - size * 0.72) / 2.0;
    if field.is_box() {
        for (row, line) in lines.iter().skip(top).take(fit + 1).enumerate() {
            show(start(line), h - 1.0 - step * row as f64 - size * 0.9, line);
        }
    } else if comb {
        let cell = w / field.limit.unwrap_or(1) as f64;
        for (i, &c) in lines[0].iter().enumerate() {
            show(cell * i as f64 + (cell - advance(c) * size) / 2.0, middle, &[c]);
        }
    } else if multiline {
        for (i, line) in lines.iter().enumerate() {
            show(start(line), h - 2.0 - size * (0.95 + 1.15 * i as f64), line);
        }
    } else {
        show(start(&lines[0]), middle, &lines[0]);
    }
    content.extend(b"ET\nQ\nEMC\n");

    let mut resource = Dictionary::new();
    let known = font.cloned().unwrap_or_else(|| {
        Dictionary::from_iter(
            [("Type", "Font"), ("Subtype", "Type1"), ("BaseFont", "Helvetica"), ("Encoding", "WinAnsiEncoding")]
                .map(|(k, v)| (k, Object::from(v))),
        )
        .into()
    });
    let ours = font.is_some();
    resource.set("Font", Dictionary::from_iter([(name, known)]));
    let mut dict = Dictionary::from_iter([("Type", Object::from("XObject")), ("Subtype", "Form".into()), ("Resources", resource.into())]);
    dict.set("BBox", [0.0, 0.0, w, h].map(Object::from).to_vec());
    let matrix = match turned {
        90 => Some([0.0, 1.0, -1.0, 0.0, h, 0.0]),
        180 => Some([-1.0, 0.0, 0.0, -1.0, w, h]),
        270 => Some([0.0, -1.0, 1.0, 0.0, 0.0, w]),
        _ => None,
    };
    if let Some(m) = matrix {
        dict.set("Matrix", m.map(Object::from).to_vec());
    }
    Some((Stream::new(dict, content), ours))
}

// ---------------------------------------------------------------- notes

pub(crate) fn bounds(points: impl Iterator<Item = (f64, f64)>, margin: f64) -> [f64; 4] {
    let start = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    let b = points.fold(start, |b, (x, y)| [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)]);
    [b[0] - margin, b[1] - margin, b[2] + margin, b[3] + margin]
}

pub(crate) fn note(kind: &str, page: ObjectId, rect: [f64; 4], color: [f64; 3]) -> Dictionary {
    let mut d = Dictionary::from_iter([("Type", Object::from("Annot")), ("Subtype", kind.into())]);
    d.set("Rect", rect.map(Object::from).to_vec());
    d.set("P", page);
    d.set("F", 4);
    d.set("C", color.map(Object::from).to_vec());
    d
}

pub(crate) fn drawing(rect: [f64; 4], content: String, extra: Dictionary) -> Stream {
    let mut d = Dictionary::from_iter([("Type", Object::from("XObject")), ("Subtype", "Form".into())]);
    d.set("BBox", rect.map(Object::from).to_vec());
    d.set("Resources", extra);
    Stream::new(d, content.into_bytes())
}

/// Highlights boxes of text, with a comment if there is one. Boxes come from a search or a selection.
pub fn highlight(
    bytes: &[u8],
    password: Option<&str>,
    marks: &[(usize, Vec<Rect>)],
    color: [f64; 3],
    comment: Option<&str>,
) -> Result<Outcome> {
    if marks.iter().all(|m| m.1.is_empty()) {
        return Ok(Outcome { bytes: bytes.to_vec(), lost: Vec::new() });
    }
    let mut edit = Editing::start(bytes, password, Right::Note, 3)?;
    for (page, rects) in marks.iter().filter(|m| !m.1.is_empty()) {
        let page = edit.own_page(*page)?;
        let area = bounds(rects.iter().flat_map(|r| [(r[0], r[1]), (r[2], r[3])]), 0.0);
        let mut d = note("Highlight", page, area, color);
        // Upper left, upper right, lower left, lower right: the order viewers use, not the one in the standard.
        d.set("QuadPoints", rects.iter().flat_map(|&[l, b, r, t]| [l, t, r, t, l, b, r, b]).map(Object::from).collect::<Vec<_>>());
        if let Some(comment) = comment {
            d.set("Contents", text_string(comment));
        }
        let [r, g, b] = color;
        let boxes: String = rects.iter().map(|q| format!("{:.2} {:.2} {:.2} {:.2} re\n", q[0], q[1], q[2] - q[0], q[3] - q[1])).collect();
        let multiply = Dictionary::from_iter([("Type", Object::from("ExtGState")), ("BM", "Multiply".into())]);
        let state = one("ExtGState", one("G0", multiply));
        let mut look = drawing(area, format!("/G0 gs {r} {g} {b} rg\n{boxes}f\n"), state);
        look.dict.set("Group", Dictionary::from_iter([("S", Object::from("Transparency"))]));
        let look = edit.file.add(look);
        d.set("AP", one("N", look));
        edit.annotate(page, d)?;
    }
    edit.breaks_by_note(true)?;
    edit.finish()
}

/// A signature drawn by hand, as vector ink. It proves nothing about who signed: it is a drawing.
pub fn ink(bytes: &[u8], password: Option<&str>, page: usize, strokes: &[Vec<(f64, f64)>], width: f64) -> Result<Outcome> {
    let strokes: Vec<&Vec<(f64, f64)>> = strokes.iter().filter(|s| s.len() > 1).collect();
    if strokes.is_empty() {
        return Ok(Outcome { bytes: bytes.to_vec(), lost: Vec::new() });
    }
    let mut edit = Editing::start(bytes, password, Right::Note, 3)?;
    let page = edit.own_page(page)?;
    let area = bounds(strokes.iter().flat_map(|s| s.iter().copied()), width);
    let mut content = format!("0 0 0.35 RG {width} w 1 J 1 j\n");
    for stroke in &strokes {
        content += &format!("{:.2} {:.2} m\n", stroke[0].0, stroke[0].1);
        // Smooth curve through the points (Catmull-Rom), so that few points are enough.
        for i in 0..stroke.len() - 1 {
            let at = |k: isize| stroke[(i as isize + k).clamp(0, stroke.len() as isize - 1) as usize];
            let (a, b, c, d) = (at(-1), at(0), at(1), at(2));
            content += &format!(
                "{:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c\n",
                b.0 + (c.0 - a.0) / 6.0,
                b.1 + (c.1 - a.1) / 6.0,
                c.0 - (d.0 - b.0) / 6.0,
                c.1 - (d.1 - b.1) / 6.0,
                c.0,
                c.1
            );
        }
        content += "S\n";
    }
    let look = edit.file.add(drawing(area, content, Dictionary::new()));
    let mut d = note("Ink", page, area, [0.0, 0.0, 0.35]);
    d.set(
        "InkList",
        strokes.iter().map(|s| Object::Array(s.iter().flat_map(|&(x, y)| [x, y]).map(Object::from).collect())).collect::<Vec<_>>(),
    );
    d.set("BS", Dictionary::from_iter([("W", Object::from(width))]));
    d.set("AP", one("N", look));
    edit.annotate(page, d)?;
    edit.breaks_by_note(false)?;
    edit.finish()
}
