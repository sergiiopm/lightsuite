//! Joins, splits, orders and deletes: all of them write a file with the pages picked from one or
//! more others. Pages are the easy part. Bookmarks, links, form fields, tags, layers, attachments
//! and page labels live outside the pages, and each has to follow the ones that stay.

use crate::object::{array, claims, dict, dict_mut, get, inherited, is_name, key, label_tree, name_tree, root, sub, text, tree, write};
use crate::{limits, Error, Outcome, Result};
use lopdf::{Dictionary, Document, Object, ObjectId};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// One page of the result: which file, which page from zero, and degrees to turn it.
#[derive(Clone, Copy, Debug)]
pub struct Pick {
    pub source: usize,
    pub page: usize,
    pub turn: i64,
}

impl Pick {
    pub fn all(source: usize, pages: usize) -> impl Iterator<Item = Pick> {
        (0..pages).map(move |page| Pick { source, page, turn: 0 })
    }
}

struct Bookmark {
    /// Title, color and flags, with its destination or action.
    entry: Dictionary,
    open: bool,
    kids: Vec<Bookmark>,
}

type Names = BTreeMap<Vec<u8>, Object>;

/// A file once its removed pages, and what only they used, are out.
struct Part {
    doc: Document,
    pages: Vec<ObjectId>,
    kept: HashSet<ObjectId>,
    notes: HashSet<ObjectId>,
    dests: Names,
    old_dests: Names,
    bookmarks: Vec<Bookmark>,
    labels: Option<Vec<(Dictionary, i64)>>,
}

struct Report {
    lost: Vec<String>,
    many: bool,
}

impl Report {
    fn add(&mut self, source: usize, what: impl std::fmt::Display) {
        let line = if self.many { format!("file {}: {what}", source + 1) } else { what.to_string() };
        if !self.lost.contains(&line) {
            self.lost.push(line);
        }
    }
}

pub fn compose(sources: Vec<Document>, picks: &[Pick]) -> Result<Outcome> {
    if picks.is_empty() {
        return Err(Error::Refused("a file needs at least one page".into()));
    }
    let many = sources.len() > 1;
    let mut report = Report { lost: Vec::new(), many };
    let mut parts = Vec::new();
    let mut offset = 0;
    for (index, doc) in sources.into_iter().enumerate() {
        let picked: BTreeSet<usize> = picks.iter().filter(|p| p.source == index).map(|p| p.page).collect();
        let next = offset + doc.max_id;
        parts.push(prepare(doc, offset, &picked, index, &mut report)?);
        offset = next;
    }
    if let Some(bad) = picks.iter().find(|p| parts.get(p.source).is_none_or(|part| p.page >= part.pages.len())) {
        return Err(Error::Refused(format!("there is no page {} in file {}", bad.page + 1, bad.source + 1)));
    }

    let labels = page_labels(&parts, picks);
    let ids: Vec<Vec<ObjectId>> = parts.iter().map(|p| p.pages.clone()).collect();
    let mut parts = parts.into_iter();
    let mut base = parts.next().ok_or_else(|| Error::Refused("no files".into()))?;
    base.doc.max_id = offset;
    for (index, part) in parts.enumerate() {
        merge(&mut base, part, index + 1, &mut report)?;
    }

    let Part { mut doc, dests, old_dests, bookmarks, .. } = base;
    let catalog = root(&doc).ok_or_else(|| Error::Damaged("no catalog".into()))?;
    build_pages(&mut doc, catalog, picks, &ids, &mut report)?;
    write_names(&mut doc, catalog, dests, old_dests);
    write_bookmarks(&mut doc, catalog, bookmarks);
    let node = doc.catalog_mut()?;
    match labels {
        Some(labels) => node.set("PageLabels", labels),
        None => drop(node.remove(b"PageLabels")),
    }
    if many {
        drop_claims(&mut doc, &mut report);
    }
    doc.prune_objects();
    Ok(Outcome { bytes: write(&mut doc)?, lost: report.lost })
}

// ---------------------------------------------------------------- one file

fn shift(object: &mut Object, by: u32) {
    match object {
        Object::Reference(id) => id.0 += by,
        Object::Array(items) => items.iter_mut().for_each(|o| shift(o, by)),
        Object::Dictionary(d) => d.iter_mut().for_each(|(_, o)| shift(o, by)),
        Object::Stream(s) => s.dict.iter_mut().for_each(|(_, o)| shift(o, by)),
        _ => {}
    }
}

fn prepare(mut doc: Document, offset: u32, picked: &BTreeSet<usize>, index: usize, report: &mut Report) -> Result<Part> {
    if offset > 0 {
        let objects = std::mem::take(&mut doc.objects);
        doc.objects = objects
            .into_iter()
            .map(|((id, generation), mut object)| {
                shift(&mut object, offset);
                ((id + offset, generation), object)
            })
            .collect();
        doc.trailer.iter_mut().for_each(|(_, o)| shift(o, offset));
        doc.max_id += offset;
    }
    if doc.encryption_state.is_some() {
        report.add(index, "password protection: the result has none");
    }
    let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let kept: HashSet<ObjectId> = picked.iter().filter_map(|&p| pages.get(p).copied()).collect();
    let gone: HashSet<ObjectId> = pages.iter().copied().filter(|p| !kept.contains(p)).collect();

    for &page in &kept {
        for name in ["Resources", "MediaBox", "CropBox", "Rotate"] {
            if let (Some(value), Some(d)) = (inherited(&doc, page, name.as_bytes()), dict_mut(&mut doc, page)) {
                d.set(name, value);
            }
        }
        if dict_mut(&mut doc, page).is_some_and(|d| d.remove(b"B").is_some()) {
            report.add(index, "article threads");
        }
    }
    let labels = read_labels(&doc, pages.len());
    let catalog = doc.catalog()?.clone();
    if let Some(d) = doc.catalog_mut().ok() {
        d.remove(b"Threads");
    }

    let notes = own_notes(&mut doc, &kept);
    let mut dests = Names::new();
    for (name, value) in tree(&doc, sub(&doc, &catalog, b"Names").and_then(|n| sub(&doc, n, b"Dests")), b"Names") {
        if let Ok(name) = name.as_str() {
            dests.insert(name.to_vec(), value);
        }
    }
    let mut old_dests: Names =
        sub(&doc, &catalog, b"Dests").map_or_else(Names::new, |d| d.iter().map(|(k, v)| (k.clone(), v.clone())).collect());
    let bookmarks = {
        let look = Look { doc: &doc, pages: &pages, gone: &gone, dests: &dests, old_dests: &old_dests };
        let mut dropped = 0;
        let first = sub(&doc, &catalog, b"Outlines").and_then(|o| o.get(b"First").ok());
        let marks = first.map_or_else(Vec::new, |f| look.bookmarks(f, 0, &mut HashSet::new(), &mut dropped));
        if dropped > 0 {
            report.add(index, format!("{dropped} bookmarks that led to pages left out"));
        }
        marks
    };
    let dead: Vec<ObjectId> = {
        let look = Look { doc: &doc, pages: &pages, gone: &gone, dests: &dests, old_dests: &old_dests };
        notes.iter().copied().filter(|&n| doc.get_dictionary(n).is_ok_and(|d| look.leads_out(d))).collect()
    };
    if !dead.is_empty() {
        report.add(index, format!("{} links that led to pages left out", dead.len()));
        for id in dead {
            if let Some(d) = dict_mut(&mut doc, id) {
                d.remove(b"Dest");
                d.remove(b"A");
                d.remove(b"PA");
            }
        }
    }
    let opens_out = {
        let look = Look { doc: &doc, pages: &pages, gone: &gone, dests: &dests, old_dests: &old_dests };
        let live = |value: &Object| !matches!(look.target(value, 0), Target::Gone);
        let keep_new: HashSet<Vec<u8>> = dests.iter().filter(|(_, v)| live(v)).map(|(k, _)| k.clone()).collect();
        let keep_old: HashSet<Vec<u8>> = old_dests.iter().filter(|(_, v)| live(v)).map(|(k, _)| k.clone()).collect();
        let opens = match key(&doc, &catalog, b"OpenAction") {
            Object::Dictionary(action) => look.action_leads_out(action),
            Object::Null => false,
            place => matches!(look.target(place, 0), Target::Gone),
        };
        dests.retain(|k, _| keep_new.contains(k));
        old_dests.retain(|k, _| keep_old.contains(k));
        opens
    };
    if opens_out {
        doc.catalog_mut()?.remove(b"OpenAction");
    }

    let whole = gone.is_empty() && !report.many;
    prune_form(&mut doc, &notes, whole, index, report);
    prune_tags(&mut doc, &pages, &gone, &notes);

    // What a removed page had must not stay hidden in the file, whoever still points to it.
    for page in &gone {
        let annots: Vec<ObjectId> = doc
            .get_dictionary(*page)
            .map_or_else(|_| Vec::new(), |d| array(&doc, d, b"Annots").iter().filter_map(|a| a.as_reference().ok()).collect());
        annots.iter().filter(|a| !notes.contains(a)).for_each(|a| drop(doc.objects.remove(a)));
        doc.objects.remove(page);
    }
    Ok(Part { doc, pages, kept, notes, dests, old_dests, bookmarks, labels })
}

/// Gives each kept page its own list of notes, each one an object, and returns them all.
fn own_notes(doc: &mut Document, kept: &HashSet<ObjectId>) -> HashSet<ObjectId> {
    let mut all = HashSet::new();
    for &page in kept {
        let Ok(d) = doc.get_dictionary(page) else { continue };
        let list = array(doc, d, b"Annots").to_vec();
        if list.is_empty() {
            continue;
        }
        let ids: Vec<ObjectId> = list
            .into_iter()
            .filter_map(|note| match note {
                Object::Reference(id) if doc.get_dictionary(id).is_ok() => Some(id),
                Object::Dictionary(d) => Some(doc.add_object(d)),
                _ => None,
            })
            .collect();
        all.extend(ids.iter().copied());
        if let Some(d) = dict_mut(doc, page) {
            d.set("Annots", ids.into_iter().map(Object::Reference).collect::<Vec<_>>());
        }
    }
    all
}

enum Target {
    Kept,
    Gone,
    /// Not a page of this file, or nothing.
    None,
}

struct Look<'a> {
    doc: &'a Document,
    pages: &'a [ObjectId],
    gone: &'a HashSet<ObjectId>,
    dests: &'a Names,
    old_dests: &'a Names,
}

impl Look<'_> {
    fn target(&self, place: &Object, depth: usize) -> Target {
        let of = |id: ObjectId| if self.gone.contains(&id) { Target::Gone } else { Target::Kept };
        match get(self.doc, place) {
            _ if depth > 4 => Target::None,
            Object::Array(a) => match a.first() {
                Some(Object::Reference(id)) => of(*id),
                Some(Object::Integer(n)) => self.pages.get(*n as usize).map_or(Target::None, |&id| of(id)),
                _ => Target::None,
            },
            Object::String(name, _) => {
                self.dests.get(name).or(self.old_dests.get(name)).map_or(Target::None, |d| self.target(d, depth + 1))
            }
            Object::Name(name) => self.old_dests.get(name).or(self.dests.get(name)).map_or(Target::None, |d| self.target(d, depth + 1)),
            Object::Dictionary(d) => d.get(b"D").map_or(Target::None, |d| self.target(d, depth + 1)),
            _ => Target::None,
        }
    }

    fn action_leads_out(&self, action: &Dictionary) -> bool {
        is_name(self.doc, action, b"S", b"GoTo") && action.get(b"D").is_ok_and(|d| matches!(self.target(d, 0), Target::Gone))
    }

    fn leads_out(&self, entry: &Dictionary) -> bool {
        entry.get(b"Dest").is_ok_and(|d| matches!(self.target(d, 0), Target::Gone))
            || sub(self.doc, entry, b"A").is_some_and(|a| self.action_leads_out(a))
    }

    fn bookmarks(&self, first: &Object, depth: usize, seen: &mut HashSet<ObjectId>, dropped: &mut usize) -> Vec<Bookmark> {
        let mut out = Vec::new();
        let mut next = first.as_reference().ok();
        while let Some(id) = next {
            if depth > limits::DEPTH || !seen.insert(id) {
                break;
            }
            let Ok(item) = self.doc.get_dictionary(id) else { break };
            let kids = item.get(b"First").map_or_else(|_| Vec::new(), |f| self.bookmarks(f, depth + 1, seen, dropped));
            let dead = self.leads_out(item);
            if dead && kids.is_empty() {
                *dropped += 1;
            } else {
                let mut entry = Dictionary::new();
                for name in ["Title", "Dest", "A", "C", "F"] {
                    if let (Ok(value), false) = (item.get(name.as_bytes()), dead && matches!(name, "Dest" | "A")) {
                        entry.set(name, value.clone());
                    }
                }
                let open = key(self.doc, item, b"Count").as_i64().is_ok_and(|c| c > 0);
                out.push(Bookmark { entry, open, kids });
            }
            next = item.get(b"Next").ok().and_then(|n| n.as_reference().ok());
        }
        out
    }
}

/// Takes out fields whose boxes are gone, signatures (no longer true) and the second form of XFA.
fn prune_form(doc: &mut Document, notes: &HashSet<ObjectId>, whole: bool, index: usize, report: &mut Report) {
    fn keep(
        doc: &mut Document,
        id: ObjectId,
        sig: bool,
        notes: &HashSet<ObjectId>,
        seen: &mut HashSet<ObjectId>,
        signed: &mut Vec<ObjectId>,
    ) -> bool {
        let Ok(field) = doc.get_dictionary(id).cloned() else { return false };
        if !seen.insert(id) || seen.len() > 1_000_000 {
            return false;
        }
        let sig = if field.has(b"FT") { is_name(doc, &field, b"FT", b"Sig") } else { sig };
        let kids: Vec<ObjectId> = array(doc, &field, b"Kids").iter().filter_map(|k| k.as_reference().ok()).collect();
        if kids.is_empty() {
            if sig {
                signed.push(id);
                return false;
            }
            return !is_name(doc, &field, b"Subtype", b"Widget") || notes.contains(&id);
        }
        let left: Vec<Object> = kids.into_iter().filter(|&k| keep(doc, k, sig, notes, seen, signed)).map(Object::Reference).collect();
        let any = !left.is_empty();
        if let Some(d) = dict_mut(doc, id) {
            d.set("Kids", left);
        }
        any
    }

    let Ok(catalog) = doc.catalog().cloned() else { return };
    if let Ok(d) = doc.catalog_mut() {
        if d.remove(b"Perms").is_some() {
            report.add(index, "permissions tied to a signature (Perms)");
        }
    }
    let Some(form) = sub(doc, &catalog, b"AcroForm").cloned() else { return };
    let fields = array(doc, &form, b"Fields").to_vec();
    let (mut seen, mut signed) = (HashSet::new(), Vec::new());
    let left: Vec<Object> =
        fields.into_iter().filter(|f| f.as_reference().is_ok_and(|id| keep(doc, id, false, notes, &mut seen, &mut signed))).collect();
    let mut form = form;
    if !signed.is_empty() {
        let real = signed.iter().filter(|&&id| doc.get_dictionary(id).is_ok_and(|d| d.has(b"V"))).count();
        if real > 0 {
            report.add(index, format!("{real} digital signatures, with their visible mark: a changed file is no longer signed"));
        }
        let dead: HashSet<ObjectId> = signed.into_iter().collect();
        for page in notes_pages(doc) {
            if let Some(Ok(list)) = dict_mut(doc, page).map(|d| d.get_mut(b"Annots").and_then(|a| a.as_array_mut())) {
                list.retain(|a| a.as_reference().map_or(true, |id| !dead.contains(&id)));
            }
        }
        dead.iter().for_each(|id| drop(doc.objects.remove(id)));
    }
    if form.has(b"XFA") && !whole {
        form.remove(b"XFA");
        report.add(index, "XFA version of the form: only the normal fields stay");
    }
    form.remove(b"SigFlags");
    let calculated: Vec<Object> = array(doc, &form, b"CO")
        .iter()
        .filter(|c| c.as_reference().is_ok_and(|id| doc.has_object(id) && seen.contains(&id)))
        .cloned()
        .collect();
    form.remove(b"CO");
    if !calculated.is_empty() {
        form.set("CO", calculated);
    }
    let empty = left.is_empty();
    form.set("Fields", left);
    if let Ok(d) = doc.catalog_mut() {
        if empty && !form.has(b"XFA") {
            d.remove(b"AcroForm");
        } else {
            d.set("AcroForm", form);
        }
    }
}

fn notes_pages(doc: &Document) -> Vec<ObjectId> {
    doc.get_pages().into_values().collect()
}

#[derive(PartialEq)]
enum Content {
    Has,
    Empty,
    Gone,
}

fn prune_tags(doc: &mut Document, pages: &[ObjectId], gone: &HashSet<ObjectId>, notes: &HashSet<ObjectId>) {
    struct Walk<'a> {
        gone: &'a HashSet<ObjectId>,
        dead_notes: HashSet<ObjectId>,
        seen: HashSet<ObjectId>,
    }
    impl Walk<'_> {
        /// The kid without what belonged to removed pages.
        fn kid(&mut self, doc: &mut Document, kid: Object, page: Option<ObjectId>, depth: usize) -> (Content, Object) {
            if depth > limits::DEPTH {
                return (Content::Has, kid);
            }
            match kid {
                Object::Reference(id) => {
                    if !self.seen.insert(id) {
                        return (Content::Has, kid);
                    }
                    let Ok(d) = doc.get_dictionary(id).cloned() else { return (Content::Gone, Object::Null) };
                    let (content, d) = self.node(doc, d, page, depth);
                    match content {
                        Content::Gone => drop(doc.objects.remove(&id)),
                        _ => drop(doc.objects.insert(id, d.into())),
                    }
                    (content, kid)
                }
                Object::Dictionary(d) => {
                    let (content, d) = self.node(doc, d, page, depth);
                    (content, d.into())
                }
                Object::Integer(_) => (if page.is_some_and(|p| self.gone.contains(&p)) { Content::Gone } else { Content::Has }, kid),
                _ => (Content::Empty, kid),
            }
        }

        fn node(&mut self, doc: &mut Document, mut d: Dictionary, page: Option<ObjectId>, depth: usize) -> (Content, Dictionary) {
            let page = d.get(b"Pg").ok().and_then(|p| p.as_reference().ok()).or(page);
            if is_name(doc, &d, b"Type", b"MCR") || is_name(doc, &d, b"Type", b"OBJR") {
                let dead = d.get(b"Obj").ok().and_then(|o| o.as_reference().ok()).is_some_and(|o| self.dead_notes.contains(&o));
                let out = dead || page.is_some_and(|p| self.gone.contains(&p));
                return (if out { Content::Gone } else { Content::Has }, d);
            }
            let kids = match d.get(b"K") {
                Ok(Object::Reference(id)) if doc.get_object(*id).is_ok_and(|o| o.as_array().is_ok()) => array(doc, &d, b"K").to_vec(),
                Ok(Object::Array(a)) => a.clone(),
                Ok(one) => vec![one.clone()],
                Err(_) => return (Content::Empty, d),
            };
            let (mut left, mut has, mut lost) = (Vec::with_capacity(kids.len()), false, false);
            for kid in kids {
                let (content, kid) = self.kid(doc, kid, page, depth + 1);
                has |= content == Content::Has;
                lost |= content == Content::Gone;
                if content != Content::Gone {
                    left.push(kid);
                }
            }
            if lost && !has {
                return (Content::Gone, d);
            }
            if lost {
                d.set("K", left);
                if d.get(b"Pg").and_then(Object::as_reference).is_ok_and(|p| self.gone.contains(&p)) {
                    d.remove(b"Pg");
                }
            }
            (if has { Content::Has } else { Content::Empty }, d)
        }
    }

    let Some(tags) = doc.catalog().ok().and_then(|c| c.get(b"StructTreeRoot").ok()?.as_reference().ok()) else { return };
    if gone.is_empty() {
        return;
    }
    let (mut dead_notes, mut dead_keys) = (HashSet::new(), HashSet::new());
    for page in pages.iter().filter(|p| gone.contains(p)) {
        let Ok(d) = doc.get_dictionary(*page) else { continue };
        dead_keys.extend(key(doc, d, b"StructParents").as_i64().ok());
        for note in array(doc, d, b"Annots") {
            if note.as_reference().is_ok_and(|id| notes.contains(&id)) {
                continue;
            }
            dead_notes.extend(note.as_reference().ok());
            dead_keys.extend(dict(doc, note).and_then(|n| key(doc, n, b"StructParent").as_i64().ok()));
        }
    }
    let Ok(node) = doc.get_dictionary(tags).cloned() else { return };
    let parents: Vec<Object> = tree(doc, sub(doc, &node, b"ParentTree"), b"Nums")
        .into_iter()
        .filter(|(k, _)| k.as_i64().is_ok_and(|k| !dead_keys.contains(&k)))
        .flat_map(|(k, v)| [k, v])
        .collect();
    let mut walk = Walk { gone, dead_notes, seen: HashSet::from([tags]) };
    let (content, mut node) = walk.node(doc, node, None, 0);
    if content == Content::Gone {
        node.set("K", Vec::<Object>::new());
    }
    node.set("ParentTree", Dictionary::from_iter([("Nums", Object::Array(parents))]));
    let alive: Names = tree(doc, sub(doc, &node, b"IDTree"), b"Names")
        .into_iter()
        .filter(|(_, v)| v.as_reference().is_ok_and(|id| doc.has_object(id)))
        .filter_map(|(k, v)| Some((k.as_str().ok()?.to_vec(), v)))
        .collect();
    if node.remove(b"IDTree").is_some() && !alive.is_empty() {
        node.set("IDTree", name_tree(alive));
    }
    doc.objects.insert(tags, node.into());
}

/// Style and prefix of each page, with its number, if the file says them.
fn read_labels(doc: &Document, pages: usize) -> Option<Vec<(Dictionary, i64)>> {
    let mut ranges: Vec<(i64, Dictionary)> = tree(doc, sub(doc, doc.catalog().ok()?, b"PageLabels"), b"Nums")
        .into_iter()
        .filter_map(|(k, v)| Some((k.as_i64().ok()?, dict(doc, &v)?.clone())))
        .collect();
    if ranges.is_empty() {
        return None;
    }
    ranges.sort_by_key(|r| r.0);
    let label = |page: i64| {
        let (from, mut d) = ranges.iter().rev().find(|r| r.0 <= page).cloned().unwrap_or((0, decimal()));
        let start = d.remove(b"St").and_then(|s| s.as_i64().ok()).unwrap_or(1);
        (d, start.saturating_add(page - from))
    };
    Some((0..pages as i64).map(label).collect())
}

fn decimal() -> Dictionary {
    Dictionary::from_iter([("S", Object::Name(b"D".to_vec()))])
}

fn page_labels(parts: &[Part], picks: &[Pick]) -> Option<Dictionary> {
    parts.iter().any(|p| p.labels.is_some()).then(|| {
        let mut nums: Vec<Object> = Vec::new();
        let mut last: Option<(Dictionary, i64)> = None;
        for (at, pick) in picks.iter().enumerate() {
            let (style, number) = match &parts[pick.source].labels {
                Some(labels) => labels[pick.page].clone(),
                None => (decimal(), pick.page as i64 + 1),
            };
            let follows = last.as_ref().is_some_and(|(s, n)| *s == style && (n + 1 == number || !style.has(b"S")));
            if !follows {
                let mut range = style.clone();
                if number != 1 {
                    range.set("St", number);
                }
                nums.extend([Object::Integer(at as i64), range.into()]);
            }
            last = Some((style, number));
        }
        Dictionary::from_iter([("Nums", Object::Array(nums))])
    })
}

// ---------------------------------------------------------------- several files

fn free_name(name: &[u8], taken: impl Fn(&[u8]) -> bool) -> Vec<u8> {
    (2..)
        .map(|n| {
            if name.starts_with(&[0xFE, 0xFF]) {
                [name, &format!("-{n}").encode_utf16().flat_map(u16::to_be_bytes).collect::<Vec<_>>()].concat()
            } else {
                [name, format!("-{n}").as_bytes()].concat()
            }
        })
        .find(|n| !taken(n))
        .expect("numbers do not end")
}

fn merge(base: &mut Part, mut part: Part, index: usize, report: &mut Report) -> Result<()> {
    // Named places: the same name in two files means two places.
    let mut renamed: HashMap<Vec<u8>, Vec<u8>> = HashMap::new();
    for (names, others) in [(&mut base.dests, &mut part.dests), (&mut base.old_dests, &mut part.old_dests)] {
        for (name, place) in std::mem::take(others) {
            let new = if names.contains_key(&name) { free_name(&name, |n| names.contains_key(n)) } else { name.clone() };
            if new != name {
                renamed.insert(name, new.clone());
            }
            names.insert(new, place);
        }
    }
    let rename = |value: &mut Object| {
        if let Object::String(name, _) | Object::Name(name) = value {
            if let Some(new) = renamed.get(name) {
                *name = new.clone();
            }
        }
    };
    let relink = |doc: &mut Document, entry: &mut Dictionary| {
        if let Ok(dest) = entry.get_mut(b"Dest") {
            rename(dest);
        }
        if let Some(mut action) = sub(doc, entry, b"A").cloned() {
            if is_name(doc, &action, b"S", b"GoTo") {
                action.get_mut(b"D").into_iter().for_each(&rename);
                entry.set("A", action);
            }
        }
    };
    if !renamed.is_empty() {
        for &note in &part.notes {
            if let Ok(mut d) = part.doc.get_dictionary(note).cloned() {
                relink(&mut part.doc, &mut d);
                part.doc.objects.insert(note, d.into());
            }
        }
        fn each(marks: &mut [Bookmark], run: &mut impl FnMut(&mut Dictionary)) {
            for mark in marks {
                run(&mut mark.entry);
                each(&mut mark.kids, run);
            }
        }
        each(&mut part.bookmarks, &mut |entry| relink(&mut part.doc, entry));
    }
    base.bookmarks.append(&mut part.bookmarks);

    let theirs = part.doc.catalog()?.clone();
    let their_info = part.doc.trailer.get(b"Info").ok().and_then(|i| dict(&part.doc, i)).cloned();
    let version = part.doc.version.clone();
    base.doc.objects.append(&mut part.doc.objects);
    if version > base.doc.version {
        base.doc.version = version;
    }
    let doc = &mut base.doc;
    let mut ours = doc.catalog()?.clone();

    if their_info.is_some_and(|i| [&b"Title"[..], b"Author", b"Subject", b"Keywords"].iter().any(|k| i.has(k))) || theirs.has(b"Metadata") {
        report.add(index, "title, author and other properties: those of the first file stay");
    }
    if theirs.has(b"OutputIntents") && !ours.has(b"OutputIntents") {
        report.add(index, "color profile for printing (OutputIntents)");
    }
    if theirs.has(b"OpenAction") || theirs.has(b"AA") {
        report.add(index, "what it did when opened");
    }
    merge_names(doc, &mut ours, &theirs, index, report);
    merge_form(doc, &mut ours, &theirs, index, report);
    merge_layers(doc, &mut ours, &theirs);
    merge_tags(doc, &mut ours, &theirs, &part.kept, &part.notes, index, report);
    let extra = array(doc, &theirs, b"AF").to_vec();
    if !extra.is_empty() {
        let mut files = array(doc, &ours, b"AF").to_vec();
        files.extend(extra);
        ours.set("AF", files);
    }
    let id = root(doc).ok_or_else(|| Error::Damaged("no catalog".into()))?;
    doc.objects.insert(id, ours.into());
    base.kept.extend(part.kept);
    base.notes.extend(part.notes);
    Ok(())
}

fn merge_names(doc: &Document, ours: &mut Dictionary, theirs: &Dictionary, index: usize, report: &mut Report) {
    let Some(other) = sub(doc, theirs, b"Names") else { return };
    let mut names = sub(doc, ours, b"Names").cloned().unwrap_or_default();
    let read = |d: &Dictionary| {
        tree(doc, sub(doc, d, b"EmbeddedFiles"), b"Names").into_iter().filter_map(|(k, v)| Some((k.as_str().ok()?.to_vec(), v)))
    };
    let mut files: Names = read(&names).collect();
    for (name, file) in read(other) {
        let name = if files.contains_key(&name) { free_name(&name, |n| files.contains_key(n)) } else { name };
        files.insert(name, file);
    }
    if !files.is_empty() {
        names.set("EmbeddedFiles", label_tree(files));
    }
    if other.has(b"JavaScript") {
        report.add(index, "scripts of the document");
    }
    ours.set("Names", names);
}

fn merge_form(doc: &mut Document, ours: &mut Dictionary, theirs: &Dictionary, index: usize, report: &mut Report) {
    let Some(other) = sub(doc, theirs, b"AcroForm").cloned() else { return };
    let Some(mut form) = sub(doc, ours, b"AcroForm").cloned() else {
        ours.set("AcroForm", other);
        return;
    };
    let name = |doc: &Document, field: &Object| dict(doc, field).and_then(|d| key(doc, d, b"T").as_str().ok().map(<[u8]>::to_vec));
    let mut fields = array(doc, &form, b"Fields").to_vec();
    let mut taken: HashSet<Vec<u8>> = fields.iter().filter_map(|f| name(doc, f)).collect();
    let default = other.get(b"DA").ok().cloned();
    let mut clashes = 0;
    for field in array(doc, &other, b"Fields").to_vec() {
        let old = name(doc, &field).unwrap_or_default();
        let new = if taken.contains(&old) { free_name(&old, |n| taken.contains(n)) } else { old.clone() };
        clashes += usize::from(new != old);
        if let Some(d) = field.as_reference().ok().and_then(|id| dict_mut(doc, id)) {
            if new != old {
                d.set("T", Object::string_literal(new.clone()));
            }
            if let (Some(default), false) = (&default, d.has(b"DA")) {
                d.set("DA", default.clone());
            }
        }
        taken.insert(new);
        fields.push(field);
    }
    if clashes > 0 {
        report.add(index, format!("the name of {clashes} form fields: another file used it, so they now end in a number"));
    }
    form.set("Fields", fields);
    let order = [array(doc, &form, b"CO"), array(doc, &other, b"CO")].concat();
    if !order.is_empty() {
        form.set("CO", order);
    }
    if key(doc, &other, b"NeedAppearances").as_bool().unwrap_or(false) {
        form.set("NeedAppearances", true);
    }
    let mut resources = sub(doc, &form, b"DR").cloned().unwrap_or_default();
    let mut differ = false;
    for (kind, value) in sub(doc, &other, b"DR").cloned().unwrap_or_default().iter() {
        let mut merged = sub(doc, &resources, kind).cloned().unwrap_or_default();
        for (name, value) in dict(doc, value).into_iter().flat_map(|d| d.iter()) {
            if merged.has(name) {
                let font = |v: &Object| dict(doc, v).map(|d| key(doc, d, b"BaseFont").clone());
                differ |= kind == b"Font" && merged.get(name).ok().and_then(font) != font(value);
            } else {
                merged.set(name.clone(), value.clone());
            }
        }
        if !merged.is_empty() {
            resources.set(kind.clone(), merged);
        }
    }
    if differ {
        report.add(index, "a font of the form: another file uses its name, so what is typed later may look different");
    }
    form.set("DR", resources);
    ours.set("AcroForm", form);
}

fn merge_layers(doc: &Document, ours: &mut Dictionary, theirs: &Dictionary) {
    let Some(other) = sub(doc, theirs, b"OCProperties") else { return };
    let Some(mut layers) = sub(doc, ours, b"OCProperties").cloned() else {
        ours.set("OCProperties", other.clone());
        return;
    };
    let join = |a: &Dictionary, b: &Dictionary, name: &[u8]| [array(doc, a, name), array(doc, b, name)].concat();
    let empty = Dictionary::new();
    let (mut set, theirs) = (sub(doc, &layers, b"D").cloned().unwrap_or_default(), sub(doc, other, b"D").unwrap_or(&empty));
    let groups = array(doc, other, b"OCGs");
    let hidden = |d: &Dictionary| is_name(doc, d, b"BaseState", b"OFF");
    let (mut on, mut off) = (join(&set, theirs, b"ON"), join(&set, theirs, b"OFF"));
    match (hidden(&set), hidden(theirs)) {
        (false, true) => off.extend(groups.iter().filter(|g| !array(doc, theirs, b"ON").contains(g)).cloned()),
        (true, false) => on.extend(groups.iter().filter(|g| !array(doc, theirs, b"OFF").contains(g)).cloned()),
        _ => {}
    }
    let rest = [&b"Order"[..], b"Locked", b"RBGroups", b"AS"].map(|name| (name, join(&set, theirs, name)));
    for (name, value) in rest.into_iter().chain([(&b"ON"[..], on), (b"OFF", off)]) {
        if !value.is_empty() {
            set.set(name, value);
        }
    }
    let all = join(&layers, other, b"OCGs");
    layers.set("OCGs", all);
    layers.set("D", set);
    ours.set("OCProperties", layers);
}

fn merge_tags(
    doc: &mut Document,
    ours: &mut Dictionary,
    theirs: &Dictionary,
    kept: &HashSet<ObjectId>,
    notes: &HashSet<ObjectId>,
    index: usize,
    report: &mut Report,
) {
    let tags = |c: &Dictionary| c.get(b"StructTreeRoot").ok().and_then(|t| t.as_reference().ok());
    let (mine, other) = (tags(ours), tags(theirs));
    if mine.is_some() != other.is_some() {
        report.add(index, "full tagging: only part of the result has tags for screen readers");
    }
    let Some(other) = other else { return };
    let Some(mine) = mine else {
        ours.set("StructTreeRoot", other);
        ours.set("MarkInfo", theirs.get(b"MarkInfo").cloned().unwrap_or(Object::Null));
        return;
    };
    let (Ok(mut to), Ok(from)) = (doc.get_dictionary(mine).cloned(), doc.get_dictionary(other).cloned()) else { return };
    let kids = |doc: &Document, d: &Dictionary| match key(doc, d, b"K") {
        Object::Array(a) => a.clone(),
        Object::Null => Vec::new(),
        _ => d.get(b"K").cloned().into_iter().collect(),
    };
    let added = kids(doc, &from);
    for kid in &added {
        if let Some(d) = kid.as_reference().ok().and_then(|id| dict_mut(doc, id)) {
            d.set("P", mine);
        }
    }
    let mut all = kids(doc, &to);
    all.extend(added);
    to.set("K", all);

    let mut parents = tree(doc, sub(doc, &to, b"ParentTree"), b"Nums");
    let highest = |p: &[(Object, Object)]| p.iter().filter_map(|(k, _)| k.as_i64().ok()).max().map_or(0, |k| k + 1);
    let by = highest(&parents).max(key(doc, &to, b"ParentTreeNextKey").as_i64().unwrap_or(0));
    let theirs = tree(doc, sub(doc, &from, b"ParentTree"), b"Nums");
    let next = by + highest(&theirs);
    parents.extend(theirs.into_iter().filter_map(|(k, v)| Some((Object::Integer(k.as_i64().ok()? + by), v))));
    to.set("ParentTree", Dictionary::from_iter([("Nums", Object::Array(parents.into_iter().flat_map(|(k, v)| [k, v]).collect()))]));
    to.set("ParentTreeNextKey", next);
    // Pages, notes and drawings say their place in that tree by number.
    let forms: Vec<ObjectId> = reachable_streams(doc, kept);
    for id in kept.iter().chain(notes).copied().chain(forms) {
        for name in ["StructParents", "StructParent"] {
            let value = doc
                .get_dictionary(id)
                .or_else(|_| doc.get_object(id).and_then(|o| o.as_stream()).map(|s| &s.dict))
                .ok()
                .and_then(|d| key(doc, d, name.as_bytes()).as_i64().ok());
            if let (Some(value), Some(d)) = (value, dict_mut(doc, id)) {
                d.set(name, value + by);
            }
        }
    }
    for name in [&b"RoleMap"[..], b"ClassMap"] {
        let mut map = sub(doc, &to, name).cloned().unwrap_or_default();
        for (role, value) in sub(doc, &from, name).into_iter().flat_map(|d| d.iter()) {
            match map.get(role) {
                Ok(known) if known != value => {
                    report.add(index, format!("meaning of the tag \"{}\", which the first file defines another way", text(role)))
                }
                Ok(_) => {}
                Err(_) => map.set(role.clone(), value.clone()),
            }
        }
        if !map.is_empty() {
            to.set(name, map);
        }
    }
    let names: Names = [&to, &from]
        .into_iter()
        .flat_map(|d| tree(doc, sub(doc, d, b"IDTree"), b"Names"))
        .filter_map(|(k, v)| Some((k.as_str().ok()?.to_vec(), v)))
        .collect();
    if !names.is_empty() {
        to.set("IDTree", name_tree(names));
    }
    doc.objects.insert(mine, to.into());
}

/// Forms and pictures drawn by the pages, at any depth.
fn reachable_streams(doc: &Document, pages: &HashSet<ObjectId>) -> Vec<ObjectId> {
    let (mut seen, mut out) = (HashSet::new(), Vec::new());
    let mut wait: Vec<&Dictionary> = pages.iter().filter_map(|&p| doc.get_dictionary(p).ok()).collect();
    while let Some(owner) = wait.pop() {
        let drawn = sub(doc, owner, b"Resources").and_then(|r| sub(doc, r, b"XObject"));
        for id in drawn.into_iter().flat_map(|d| d.iter()).filter_map(|(_, v)| v.as_reference().ok()) {
            if let (true, Ok(stream)) = (seen.insert(id), doc.get_object(id).and_then(|o| o.as_stream())) {
                out.push(id);
                wait.push(&stream.dict);
            }
        }
    }
    out
}

// ---------------------------------------------------------------- writing

fn build_pages(doc: &mut Document, catalog: ObjectId, picks: &[Pick], ids: &[Vec<ObjectId>], report: &mut Report) -> Result<()> {
    let tree = doc.add_object(Dictionary::new());
    let (mut kids, mut used) = (Vec::with_capacity(picks.len()), HashSet::new());
    for pick in picks {
        let original = ids[pick.source][pick.page];
        let mut page = doc.get_dictionary(original)?.clone();
        let id = if used.insert(original) {
            original
        } else {
            // A page used twice: the copy has the same content, and links of its own.
            page.remove(b"StructParents");
            let mut own = Vec::new();
            for note in array(doc, &page, b"Annots").to_vec() {
                match dict(doc, &note).cloned() {
                    Some(d) if is_name(doc, &d, b"Subtype", b"Widget") => {
                        report.add(pick.source, format!("form fields in the copy of page {}", pick.page + 1))
                    }
                    Some(mut d) => {
                        d.remove(b"StructParent");
                        d.remove(b"Popup");
                        own.push(Object::Reference(doc.add_object(d)));
                    }
                    None => {}
                }
            }
            page.set("Annots", own);
            doc.add_object(Dictionary::new())
        };
        if pick.turn % 360 != 0 {
            let now = key(doc, &page, b"Rotate").as_i64().unwrap_or(0);
            page.set("Rotate", (now + pick.turn).rem_euclid(360));
        }
        page.set("Parent", tree);
        doc.objects.insert(id, page.into());
        kids.push(Object::Reference(id));
    }
    let count = kids.len() as i64;
    doc.objects.insert(
        tree,
        Dictionary::from_iter([("Type", Object::Name(b"Pages".to_vec())), ("Count", count.into()), ("Kids", kids.into())]).into(),
    );
    if let Some(d) = dict_mut(doc, catalog) {
        d.set("Pages", tree);
    }
    Ok(())
}

fn write_names(doc: &mut Document, catalog: ObjectId, dests: Names, old_dests: Names) {
    let Ok(node) = doc.get_dictionary(catalog) else { return };
    let mut names = sub(doc, node, b"Names").cloned().unwrap_or_default();
    names.remove(b"Dests");
    if !dests.is_empty() {
        names.set("Dests", name_tree(dests));
    }
    let node = dict_mut(doc, catalog).expect("read above");
    node.remove(b"Names");
    if !names.is_empty() {
        node.set("Names", names);
    }
    node.remove(b"Dests");
    if !old_dests.is_empty() {
        node.set("Dests", old_dests.into_iter().collect::<Dictionary>());
    }
}

fn write_bookmarks(doc: &mut Document, catalog: ObjectId, marks: Vec<Bookmark>) {
    /// First, last and how many show.
    fn level(doc: &mut Document, parent: ObjectId, marks: Vec<Bookmark>) -> Option<(ObjectId, ObjectId, i64)> {
        let ids: Vec<ObjectId> = marks.iter().map(|_| doc.add_object(Dictionary::new())).collect();
        let mut shown = ids.len() as i64;
        for (i, mark) in marks.into_iter().enumerate() {
            let mut entry = mark.entry;
            entry.set("Parent", parent);
            if i > 0 {
                entry.set("Prev", ids[i - 1]);
            }
            if let Some(&next) = ids.get(i + 1) {
                entry.set("Next", next);
            }
            if let Some((first, last, inside)) = level(doc, ids[i], mark.kids) {
                entry.set("First", first);
                entry.set("Last", last);
                entry.set("Count", if mark.open { inside } else { -inside });
                shown += if mark.open { inside } else { 0 };
            }
            doc.objects.insert(ids[i], entry.into());
        }
        Some((*ids.first()?, *ids.last()?, shown))
    }
    let outline = doc.add_object(Dictionary::new());
    let made = level(doc, outline, marks);
    let node = dict_mut(doc, catalog).expect("the catalog exists");
    let Some((first, last, shown)) = made else {
        node.remove(b"Outlines");
        if node.get(b"PageMode").and_then(Object::as_name).is_ok_and(|m| m == b"UseOutlines") {
            node.remove(b"PageMode");
        }
        return;
    };
    node.set("Outlines", outline);
    doc.objects.insert(
        outline,
        Dictionary::from_iter([
            ("Type", Object::Name(b"Outlines".to_vec())),
            ("First", first.into()),
            ("Last", last.into()),
            ("Count", shown.into()),
        ])
        .into(),
    );
}

/// A joined file has not been checked against PDF/A or PDF/UA, so it stops saying that it conforms.
fn drop_claims(doc: &mut Document, report: &mut Report) {
    let claimed = claims(doc);
    let Some(id) = doc.catalog().ok().and_then(|c| c.get(b"Metadata").ok()?.as_reference().ok()) else { return };
    let Some(Object::Stream(stream)) = doc.objects.get_mut(&id) else { return };
    let Ok(xmp) = stream.get_plain_content_with_limit(16 << 20) else { return };
    if claimed.is_empty() {
        return;
    }
    let mut xmp = String::from_utf8_lossy(&xmp).into_owned();
    for name in ["pdfaid:part", "pdfaid:conformance", "pdfaid:rev", "pdfaid:amd", "pdfaid:corr", "pdfuaid:part", "pdfuaid:rev"] {
        while let Some(at) = xmp.find(&format!("<{name}>")) {
            let close = format!("</{name}>");
            let Some(end) = xmp[at..].find(&close) else { break };
            xmp.replace_range(at..at + end + close.len(), "");
        }
        for quote in ['"', '\''] {
            while let Some(at) = xmp.find(&format!("{name}={quote}")) {
                let value = at + name.len() + 2;
                let Some(end) = xmp[value..].find(quote) else { break };
                xmp.replace_range(at..value + end + 1, "");
            }
        }
    }
    stream.set_plain_content(xmp.into_bytes());
    report.lost.push(format!("the claim to be {}: a joined file has to be converted again", claimed.join(" and ")));
}
