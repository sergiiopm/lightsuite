//! Joins, splits, orders and deletes: all of them write a file with the pages picked from one or
//! more others. Pages are the easy part. Bookmarks, links, form fields, tags, layers, attachments
//! and page labels live outside the pages, and each has to follow the ones that stay.

use crate::object::{
    array, claims, dict, dict_mut, drop_claims, get, inherited, is_name, key, label_tree, name_tree, root, sub, text, text_string, tree,
    write, File, Right,
};
use crate::{limits, Error, Outcome, Result};
use lopdf::{Dictionary, Document, Object, ObjectId};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// One page of the result: which file, which page from zero, and degrees to turn it.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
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
    /// It still leaves the drawing of its fields to each viewer.
    asks: bool,
    /// The notes that each page had when the file came in, to compare them with those of the result.
    traces: Vec<Vec<String>>,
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

/// The result has the protection of the first file, the one that is being worked on. The content of the others loses
/// theirs, so whoever cannot take it off cannot add them.
pub fn compose(sources: Vec<File>, picks: &[Pick]) -> Result<Outcome> {
    if picks.is_empty() {
        return Err(Error::Refused("a file needs at least one page".into()));
    }
    for (index, file) in sources.iter().enumerate() {
        file.allows(if index == 0 { Right::Pages } else { Right::All })?;
    }
    let many = sources.len() > 1;
    let mut report = Report { lost: Vec::new(), many };
    let mut parts = Vec::new();
    let mut offset = 0;
    for (index, File { doc, .. }) in sources.into_iter().enumerate() {
        let picked: BTreeSet<usize> = picks.iter().filter(|p| p.source == index).map(|p| p.page).collect();
        if doc.max_id.checked_add(offset).is_none_or(|last| last > limits::OBJECTS) {
            return Err(Error::Refused("the files together have too many objects".into()));
        }
        let part = prepare(doc, offset, &picked, index, &mut report)?;
        // Preparing a file adds objects to it, so the next one starts after those too.
        offset = part.doc.max_id;
        parts.push(part);
    }
    if let Some(bad) = picks.iter().find(|p| parts.get(p.source).is_none_or(|part| p.page >= part.pages.len())) {
        return Err(Error::Refused(format!("there is no page {} in file {}", bad.page + 1, bad.source + 1)));
    }

    let mut before = [0; 4];
    for part in &parts {
        tally(&part.doc)?.into_iter().zip(&mut before).for_each(|(n, sum)| *sum += n);
    }
    let labels = page_labels(&parts, picks);
    let ids: Vec<Vec<ObjectId>> = parts.iter().map(|p| p.pages.clone()).collect();
    let notes = expected_notes(&parts, picks);
    let asks = parts.iter().any(|p| p.asks);
    let mut parts = parts.into_iter();
    let mut base = parts.next().ok_or_else(|| Error::Refused("no files".into()))?;
    base.doc.max_id = offset;
    for (index, part) in parts.enumerate() {
        merge(&mut base, part, index + 1, &mut report)?;
    }

    let Part { mut doc, dests, old_dests, bookmarks, .. } = base;
    let catalog = root(&doc).ok_or_else(|| Error::Damaged("no catalog".into()))?;
    build_pages(&mut doc, catalog, picks, &ids, &mut report)?;
    if let (true, Some(mut form)) = (asks, sub(&doc, doc.catalog()?, b"AcroForm").cloned()) {
        form.set("NeedAppearances", true);
        doc.catalog_mut()?.set("AcroForm", form);
    }
    write_names(&mut doc, catalog, dests, old_dests);
    write_bookmarks(&mut doc, catalog, bookmarks);
    let node = doc.catalog_mut()?;
    match labels {
        Some(labels) => node.set("PageLabels", labels),
        None => drop(node.remove(b"PageLabels")),
    }
    if many {
        let claimed = claims(&doc);
        if !claimed.is_empty() {
            drop_claims(&mut doc, "pdfaid");
            drop_claims(&mut doc, "pdfuaid");
            report.lost.push(format!("the claim to be {}: a joined file has to be converted again", claimed.join(" and ")));
        }
    }
    crate::object::branch_trees(&mut doc);
    doc.prune_objects();
    if many && tally(&doc)?.iter().zip(&before).any(|(now, before)| now < before) {
        return Err(Error::Engine("an attachment or a field would be lost on joining".into()));
    }
    let there = doc.get_pages().into_values().collect::<Vec<_>>();
    let now = traces(&doc, &there, &there.iter().copied().collect());
    if !now.into_iter().map(|page| page.into_iter().map(|(_, t)| t)).map(sorted).eq(notes) {
        return Err(Error::Engine("a note or a link would be lost, or lead to another place".into()));
    }
    Ok(Outcome { bytes: write(&mut doc)?, lost: report.lost })
}

// ---------------------------------------------------------------- what the notes say, before and after

/// For each page, its notes: the kind of each and where it leads. Whatever leads to a page that is not in `kept` leads nowhere.
/// The number of the note goes with it, 0 if it is written inside the page.
fn traces(doc: &Document, pages: &[ObjectId], kept: &HashSet<ObjectId>) -> Vec<Vec<(ObjectId, String)>> {
    let empty = Dictionary::new();
    let catalog = doc.catalog().unwrap_or(&empty);
    let named: HashMap<Vec<u8>, Object> = tree(doc, sub(doc, catalog, b"Names").and_then(|n| sub(doc, n, b"Dests")), b"Names")
        .into_iter()
        .filter_map(|(name, place)| Some((name.as_str().ok()?.to_vec(), place)))
        .collect();
    let old = sub(doc, catalog, b"Dests").unwrap_or(&empty);
    let page_of = |place: &Object| -> Option<ObjectId> {
        let mut place = place;
        for _ in 0..5 {
            place = match get(doc, place) {
                Object::String(name, _) => named.get(name).or(old.get(name).ok())?,
                Object::Name(name) => old.get(name).ok().or(named.get(name))?,
                Object::Dictionary(d) => d.get(b"D").ok()?,
                Object::Array(a) => {
                    return match (a.first()?, get(doc, a.first()?)) {
                        (_, Object::Integer(n)) => pages.get(usize::try_from(*n).ok()?).copied(),
                        (Object::Reference(id), _) => Some(*id),
                        _ => None,
                    }
                }
                _ => return None,
            };
        }
        None
    };
    let trace = |note: &Dictionary| {
        let kind = key(doc, note, b"Subtype").as_name().map(text).unwrap_or_default();
        let action = sub(doc, note, b"A");
        let place = match (note.get(b"Dest"), action) {
            (Ok(place), _) => Some(place),
            (_, Some(action)) if is_name(doc, action, b"S", b"GoTo") => action.get(b"D").ok(),
            (_, Some(action)) => {
                let does = key(doc, action, b"S").as_name().map(text).unwrap_or_default();
                return format!("{kind} {does} {}", key(doc, action, b"URI").as_str().map(text).unwrap_or_default());
            }
            _ => None,
        };
        match place.and_then(page_of).filter(|id| kept.contains(id)) {
            Some(id) => format!("{kind} page {}", id.0),
            None => kind,
        }
    };
    let of_page = |&page: &ObjectId| {
        let list = doc.get_dictionary(page).map_or(&[][..], |d| array(doc, d, b"Annots"));
        list.iter()
            .filter_map(|note| match note {
                Object::Reference(id) => Some((*id, trace(doc.get_dictionary(*id).ok()?))),
                Object::Dictionary(d) => Some(((0, 0), trace(d))),
                _ => None,
            })
            .collect()
    };
    pages.iter().map(of_page).collect()
}

fn sorted(notes: impl Iterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = notes.collect();
    out.sort_unstable();
    out
}

/// The notes that each page of the result has to have.
fn expected_notes(parts: &[Part], picks: &[Pick]) -> Vec<Vec<String>> {
    picks.iter().map(|pick| sorted(parts[pick.source].traces[pick.page].iter().cloned())).collect()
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
    if index > 0 && doc.encryption_state.take().is_some() {
        report.add(index, "password protection: the result has that of the first file, if it had one");
    }
    let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let kept: HashSet<ObjectId> = picked.iter().filter_map(|&p| pages.get(p).copied()).collect();
    let came = traces(&doc, &pages, &kept);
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
    if let Ok(d) = doc.catalog_mut() {
        d.remove(b"Threads");
        if report.many && d.remove(b"Collection").is_some() {
            report.add(index, "the view as a portfolio: the pages show as in any file, and what it carried is among the attachments");
        }
    }
    settle_places(&mut doc, &pages);
    // The rest moves the tree of tags by its number, and some files write it inside the catalog.
    if let Ok(tags @ Object::Dictionary(_)) = catalog.get(b"StructTreeRoot") {
        let id = doc.add_object(tags.clone());
        doc.catalog_mut()?.set("StructTreeRoot", id);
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
    dests.values_mut().chain(old_dests.values_mut()).for_each(|place| settle_place(&doc, place, &pages));
    let bookmarks = {
        let look = Look { doc: &doc, gone: &gone, dests: &dests, old_dests: &old_dests };
        let mut dropped = Dropped::default();
        let first = sub(&doc, &catalog, b"Outlines").and_then(|o| o.get(b"First").ok());
        let marks = first.map_or_else(Vec::new, |f| look.bookmarks(f, 0, &mut HashSet::new(), &mut dropped));
        if dropped.deep {
            report.add(index, format!("bookmarks more than {} levels deep", limits::DEPTH));
        }
        if dropped.dead > 0 {
            report.add(index, format!("{} bookmarks that led to pages left out", dropped.dead));
        }
        marks
    };
    let dead: Vec<ObjectId> = {
        let look = Look { doc: &doc, gone: &gone, dests: &dests, old_dests: &old_dests };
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
        let look = Look { doc: &doc, gone: &gone, dests: &dests, old_dests: &old_dests };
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
    let away: HashSet<ObjectId> = gone
        .iter()
        .filter_map(|page| doc.get_dictionary(*page).ok())
        .flat_map(|page| array(&doc, page, b"Annots"))
        .filter_map(|note| note.as_reference().ok())
        .collect();
    let signed = prune_form(&mut doc, &notes, &away, whole, index, report)?;
    let asks = report.many && own_looks(&mut doc, index, report);
    prune_tags(&mut doc, &pages, &gone, &notes);

    // What a removed page had must not stay hidden in the file, whoever still points to it.
    for page in &gone {
        let annots: Vec<ObjectId> = doc
            .get_dictionary(*page)
            .map_or_else(|_| Vec::new(), |d| array(&doc, d, b"Annots").iter().filter_map(|a| a.as_reference().ok()).collect());
        annots.iter().filter(|a| !notes.contains(a)).for_each(|a| drop(doc.objects.remove(a)));
        doc.objects.remove(page);
    }
    let traces = came.into_iter().map(|page| page.into_iter().filter(|(id, _)| !signed.contains(id)).map(|(_, t)| t).collect()).collect();
    Ok(Part { doc, pages, kept, notes, dests, old_dests, bookmarks, labels, asks, traces })
}

/// Some programs write the number of the page in a place, which the standard keeps for places in other files. Readers follow
/// them, and they would lead to another page as soon as one moves. They become references, or nothing if there is no such page:
/// after joining there could be one, of another file.
fn settle_place(doc: &Document, place: &mut Object, pages: &[ObjectId]) {
    let there = match get(doc, place) {
        Object::Array(a) => a,
        Object::Dictionary(d) => match key(doc, d, b"D") {
            Object::Array(a) => a,
            _ => return,
        },
        _ => return,
    };
    if let Some(&Object::Integer(n)) = there.first().map(|page| get(doc, page)) {
        let mut settled = there.clone();
        settled[0] = usize::try_from(n).ok().and_then(|n| pages.get(n)).map_or(Object::Null, |&page| page.into());
        *place = settled.into();
    }
}

fn settle_places(doc: &mut Document, pages: &[ObjectId]) {
    /// Places in links, bookmarks and what the file does on opening. lopdf reads at most 100 levels.
    fn walk(doc: &Document, object: &mut Object, pages: &[ObjectId], changed: &mut bool) {
        let d = match object {
            Object::Array(items) => return items.iter_mut().for_each(|o| walk(doc, o, pages, changed)),
            Object::Dictionary(d) => d,
            _ => return,
        };
        let goes = is_name(doc, d, b"S", b"GoTo");
        for (name, value) in d.iter_mut() {
            if (name == b"D" && goes) || name == b"Dest" || name == b"OpenAction" {
                let old = value.clone();
                settle_place(doc, value, pages);
                *changed |= old != *value;
            }
            walk(doc, value, pages, changed);
        }
    }
    let mut settled = Vec::new();
    for (&id, object) in doc.objects.iter().filter(|(_, o)| matches!(o, Object::Dictionary(_) | Object::Array(_))) {
        let (mut new, mut changed) = (object.clone(), false);
        walk(doc, &mut new, pages, &mut changed);
        if changed {
            settled.push((id, new));
        }
    }
    doc.objects.extend(settled);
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

#[derive(Default)]
struct Dropped {
    dead: usize,
    deep: bool,
}

struct Look<'a> {
    doc: &'a Document,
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

    fn bookmarks(&self, first: &Object, depth: usize, seen: &mut HashSet<ObjectId>, dropped: &mut Dropped) -> Vec<Bookmark> {
        let mut out = Vec::new();
        let mut next = first.as_reference().ok();
        while let Some(id) = next {
            if !seen.insert(id) {
                break;
            }
            if depth > limits::DEPTH {
                dropped.deep = true;
                break;
            }
            let Ok(item) = self.doc.get_dictionary(id) else { break };
            let kids = item.get(b"First").map_or_else(|_| Vec::new(), |f| self.bookmarks(f, depth + 1, seen, dropped));
            let dead = self.leads_out(item);
            if dead && kids.is_empty() {
                dropped.dead += 1;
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

/// Walks the fields of a form. What each one inherits goes down with it.
struct Fields<'a> {
    notes: &'a HashSet<ObjectId>,
    /// Those of the pages that go. A box that was on no page says nothing of them, and stays.
    gone: &'a HashSet<ObjectId>,
    seen: HashSet<ObjectId>,
    signed: Vec<ObjectId>,
    places: usize,
}

impl Fields<'_> {
    /// Whether something of the field is left. A place that waits for a signature stays: nothing about it is false yet.
    fn keep(&mut self, doc: &mut Document, id: ObjectId, (mut sig, mut value): (bool, bool), depth: usize) -> Result<bool> {
        let Ok(field) = doc.get_dictionary(id).cloned() else { return Ok(false) };
        if depth > limits::DEPTH || self.seen.len() > 1_000_000 {
            return Err(Error::Refused(format!("its form has more than {} levels of fields", limits::DEPTH)));
        }
        if !self.seen.insert(id) {
            return Ok(false);
        }
        if field.has(b"FT") {
            sig = is_name(doc, &field, b"FT", b"Sig");
        }
        value |= *key(doc, &field, b"V") != Object::Null;
        let kids: Vec<ObjectId> = array(doc, &field, b"Kids").iter().filter_map(|k| k.as_reference().ok()).collect();
        if kids.is_empty() {
            if sig && value {
                self.signed.push(id);
                return Ok(false);
            }
            let stays = !is_name(doc, &field, b"Subtype", b"Widget") || self.notes.contains(&id) || !self.gone.contains(&id);
            self.places += usize::from(sig && stays);
            return Ok(stays);
        }
        let mut left: Vec<Object> = Vec::with_capacity(kids.len());
        for &kid in &kids {
            if self.keep(doc, kid, (sig, value), depth + 1)? {
                left.push(kid.into());
            }
        }
        // With the page of its box a field goes, although another box of it was on no page: it would keep what it says and
        // nobody would see it.
        let is_box = |kid: &ObjectId| doc.get_dictionary(*kid).is_ok_and(|d| !d.has(b"T") && !d.has(b"Kids"));
        let went = |kid: &ObjectId| self.gone.contains(kid) && !self.notes.contains(kid);
        let unseen = |kid: &ObjectId| !self.gone.contains(kid) && !self.notes.contains(kid);
        if kids.iter().all(is_box) && kids.iter().any(went) && left.iter().filter_map(|k| k.as_reference().ok()).all(|k| unseen(&k)) {
            left.clear();
        }
        let any = !left.is_empty();
        if let Some(d) = dict_mut(doc, id) {
            d.set("Kids", left);
        }
        Ok(any)
    }
}

/// `NeedAppearances` tells viewers to draw every field again, and in a joined file that would be those of the others too.
/// So the fields that ask for it get their drawing here, and the order goes. It stays if one cannot be drawn with all its
/// letters: better another look, which is said, than a field that seems empty. Says whether it stays.
fn own_looks(doc: &mut Document, index: usize, report: &mut Report) -> bool {
    let form = doc.catalog().ok().and_then(|c| sub(doc, c, b"AcroForm")).cloned();
    let Some(mut form) = form.filter(|f| key(doc, f, b"NeedAppearances").as_bool().unwrap_or(false)) else { return false };
    let blind = crate::edit::draw_all(doc);
    if blind > 0 {
        report.add(index, format!("{blind} boxes without a drawing of all their letters: each viewer draws the fields in its own way"));
    }
    form.remove(b"NeedAppearances");
    if let Ok(d) = doc.catalog_mut() {
        d.set("AcroForm", form);
    }
    blind > 0
}

/// The list with a number for each field, and for those below. Some files write them inside the list, and the rest works by number.
fn own_fields(doc: &mut Document, list: Vec<Object>, parent: Option<ObjectId>, seen: &mut HashSet<ObjectId>, depth: usize) -> Vec<Object> {
    let mut own = Vec::with_capacity(list.len());
    for field in list {
        let id = match field {
            Object::Reference(id) => id,
            Object::Dictionary(mut d) => {
                if let Some(parent) = parent {
                    d.set("Parent", parent);
                }
                doc.add_object(d)
            }
            _ => continue,
        };
        own.push(id.into());
        if depth > limits::DEPTH || !seen.insert(id) {
            continue;
        }
        let kids = doc.get_dictionary(id).map_or_else(|_| Vec::new(), |d| array(doc, d, b"Kids").to_vec());
        if !kids.is_empty() {
            let inside = kids.iter().any(|kid| matches!(kid, Object::Dictionary(_)));
            let kids = own_fields(doc, kids, Some(id), seen, depth + 1);
            if let Some(d) = dict_mut(doc, id).filter(|_| inside) {
                d.set("Kids", kids);
            }
        }
    }
    own
}

/// Takes out fields whose boxes are gone, signatures (no longer true) and the second form of XFA. Returns the signatures.
fn prune_form(
    doc: &mut Document,
    notes: &HashSet<ObjectId>,
    away: &HashSet<ObjectId>,
    whole: bool,
    index: usize,
    report: &mut Report,
) -> Result<HashSet<ObjectId>> {
    let catalog = doc.catalog()?.clone();
    if let Ok(d) = doc.catalog_mut() {
        if d.remove(b"Perms").is_some() {
            report.add(index, "permissions tied to a signature (Perms)");
        }
    }
    let Some(mut form) = sub(doc, &catalog, b"AcroForm").cloned() else { return Ok(HashSet::new()) };
    let mut fields = Fields { notes, gone: away, seen: HashSet::new(), signed: Vec::new(), places: 0 };
    let mut left: Vec<Object> = Vec::new();
    let all = array(doc, &form, b"Fields").to_vec();
    for field in own_fields(doc, all, None, &mut HashSet::new(), 0) {
        if let Ok(id) = field.as_reference() {
            if fields.keep(doc, id, (false, false), 0)? {
                left.push(field);
            }
        }
    }
    let Fields { seen, signed, places, .. } = fields;
    let dead: HashSet<ObjectId> = signed.into_iter().collect();
    if !dead.is_empty() {
        let count = dead.len();
        report.add(index, format!("{count} digital signatures, with their visible mark: a changed file is no longer signed"));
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
    if places > 0 {
        form.set("SigFlags", 1);
    }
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
    Ok(dead)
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
                    // The number of a piece of the page, in an object that several tags can share.
                    if let Object::Integer(n) = *get(doc, &kid) {
                        return self.kid(doc, n.into(), page, depth);
                    }
                    if !self.seen.insert(id) {
                        return (Content::Has, kid);
                    }
                    let d = match get(doc, &kid) {
                        Object::Dictionary(d) => d.clone(),
                        _ => return (Content::Gone, Object::Null),
                    };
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
                Err(_) => Vec::new(),
            };
            if kids.is_empty() {
                // A picture may have no content of its own, and still say in words what a removed page showed.
                let says = [&b"Alt"[..], b"ActualText", b"E"].iter().any(|k| d.has(k));
                let content = match (d.get(b"Pg").and_then(Object::as_reference), page) {
                    (Ok(own), _) if self.gone.contains(&own) => Content::Gone,
                    (_, Some(page)) if says && self.gone.contains(&page) => Content::Gone,
                    (_, Some(_)) if says => Content::Has,
                    _ => Content::Empty,
                };
                return (content, d);
            }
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
        .filter_map(|(k, v)| {
            // Style, prefix and number can be objects of their own, and here they are read out of the file.
            let range = dict(doc, &v)?.iter().map(|(name, value)| (name.clone(), get(doc, value).clone())).collect();
            Some((k.as_i64().ok()?, range))
        })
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

/// Names in use. Remembers the last number given to each, so that thousands of equal names take no longer than others.
#[derive(Default)]
struct Taken {
    names: HashSet<Vec<u8>>,
    last: HashMap<Vec<u8>, usize>,
}

impl Taken {
    /// The name itself, or with a number at the end if another one has it.
    fn give(&mut self, name: &[u8]) -> Vec<u8> {
        if self.names.insert(name.to_vec()) {
            return name.to_vec();
        }
        loop {
            let number = self.last.entry(name.to_vec()).and_modify(|n| *n += 1).or_insert(2);
            let end = format!("-{number}");
            let new = if name.starts_with(&[0xFE, 0xFF]) {
                [name, &end.encode_utf16().flat_map(u16::to_be_bytes).collect::<Vec<_>>()].concat()
            } else {
                [name, end.as_bytes()].concat()
            };
            if self.names.insert(new.clone()) {
                return new;
            }
        }
    }

    /// The same for a name that people read, already decoded.
    fn give_text(&mut self, name: &str) -> String {
        String::from_utf8(self.give(name.as_bytes())).expect("a name with a number at the end")
    }
}

fn attachments(doc: &Document, catalog: &Dictionary) -> Vec<(String, Object)> {
    let files = sub(doc, catalog, b"Names").and_then(|n| sub(doc, n, b"EmbeddedFiles"));
    tree(doc, files, b"Names").into_iter().filter_map(|(k, v)| Some((text(k.as_str().ok()?), v))).collect()
}

/// How many attachments and fields there are, and how many different names. Joining may not lower any of them.
fn tally(doc: &Document) -> Result<[usize; 4]> {
    let catalog = doc.catalog()?;
    let files = attachments(doc, catalog);
    let fields = sub(doc, catalog, b"AcroForm").map_or(&[][..], |f| array(doc, f, b"Fields"));
    let names: HashSet<String> = fields.iter().filter_map(|f| field_name(doc, f)).collect();
    Ok([files.len(), files.iter().map(|f| &f.0).collect::<HashSet<_>>().len(), fields.len(), names.len()])
}

fn field_name(doc: &Document, field: &Object) -> Option<String> {
    key(doc, dict(doc, field)?, b"T").as_str().ok().map(crate::object::said)
}

fn merge(base: &mut Part, mut part: Part, index: usize, report: &mut Report) -> Result<()> {
    // Named places: the same name in two files means two places.
    let mut renamed: HashMap<Vec<u8>, Vec<u8>> = HashMap::new();
    for (names, others) in [(&mut base.dests, &mut part.dests), (&mut base.old_dests, &mut part.old_dests)] {
        let mut taken = Taken { names: names.keys().cloned().collect(), last: HashMap::new() };
        for (name, place) in std::mem::take(others) {
            let new = taken.give(&name);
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
    let (mut files, mut taken) = (Vec::new(), Taken::default());
    for (name, file) in [&*ours, theirs].into_iter().flat_map(|c| attachments(doc, c)) {
        files.push((taken.give_text(&name), file));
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
    let mut fields = array(doc, &form, b"Fields").to_vec();
    let default = other.get(b"DA").ok().cloned();
    if let (None, Some(own)) = (&default, form.get(b"DA").ok().cloned()) {
        form.remove(b"DA");
        // How the fields of the first file are written says nothing of those of a file that is silent about it.
        for field in &fields {
            if let Some(d) = field.as_reference().ok().and_then(|id| dict_mut(doc, id)) {
                if !d.has(b"DA") {
                    d.set("DA", own.clone());
                }
            }
        }
    }
    let mut taken = Taken { names: fields.iter().filter_map(|f| Some(field_name(doc, f)?.into_bytes())).collect(), last: HashMap::new() };
    let mut clashes = 0;
    let mut given: HashMap<String, String> = HashMap::new();
    for field in array(doc, &other, b"Fields").to_vec() {
        let old = field_name(doc, &field);
        // Two with one name in the same file are one field for whoever fills it in, and stay so.
        let new = old.as_ref().map(|old| given.entry(old.clone()).or_insert_with(|| taken.give_text(old)).clone());
        if let Some(d) = field.as_reference().ok().and_then(|id| dict_mut(doc, id)) {
            if let Some(new) = new.filter(|n| Some(n) != old.as_ref()) {
                d.set("T", text_string(&new));
                clashes += 1;
            }
            if let (Some(default), false) = (&default, d.has(b"DA")) {
                d.set("DA", default.clone());
            }
        }
        fields.push(field);
    }
    if clashes > 0 {
        report.add(index, format!("the name of {clashes} form fields: another file used it, so they now end in a number"));
    }
    form.set("Fields", fields);
    if key(doc, &other, b"SigFlags").as_i64().is_ok() {
        form.set("SigFlags", 1);
    }
    let order = [array(doc, &form, b"CO"), array(doc, &other, b"CO")].concat();
    if !order.is_empty() {
        form.set("CO", order);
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
    let spoken = |c: &Dictionary| key(doc, c, b"Lang").as_str().map(text).unwrap_or_default();
    let lang = Some(spoken(theirs)).filter(|l| !l.is_empty() && *l != spoken(ours));
    let kids = |doc: &Document, d: &Dictionary| match key(doc, d, b"K") {
        Object::Array(a) => a.clone(),
        Object::Null => Vec::new(),
        _ => d.get(b"K").cloned().into_iter().collect(),
    };
    if lang.is_some() && other.and_then(|t| doc.get_dictionary(t).ok()).is_none_or(|t| kids(doc, t).is_empty()) {
        report.add(index, "its language: it has no tags that could say it, and the result is read in that of the first file");
    }
    let Some(other) = other else { return };
    if let (Some(lang), Ok(mut from)) = (lang, doc.get_dictionary(other).cloned()) {
        let mut tags = kids(doc, &from);
        for tag in &mut tags {
            let tag = match tag {
                Object::Reference(id) => dict_mut(doc, *id),
                other => other.as_dict_mut().ok(),
            };
            if let Some(tag) = tag.filter(|t| !t.has(b"Lang")) {
                tag.set("Lang", text_string(&lang));
            }
        }
        from.set("K", tags);
        doc.objects.insert(other, from.into());
    }
    let Some(mine) = mine else {
        ours.set("StructTreeRoot", other);
        ours.set("MarkInfo", theirs.get(b"MarkInfo").cloned().unwrap_or(Object::Null));
        return;
    };
    let (Ok(mut to), Ok(from)) = (doc.get_dictionary(mine).cloned(), doc.get_dictionary(other).cloned()) else { return };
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

/// The fields of the pages that are used twice. A copy fills in apart, so it needs fields of its own, with other names.
struct CopiedFields {
    form: Option<Dictionary>,
    /// The fields without another above, of the whole file.
    tops: HashSet<ObjectId>,
    taken: Taken,
    fields: Vec<Object>,
    order: Vec<Object>,
    renamed: usize,
}

impl CopiedFields {
    fn new(doc: &Document) -> CopiedFields {
        let form = doc.catalog().ok().and_then(|c| sub(doc, c, b"AcroForm")).cloned();
        let list = |name: &[u8]| form.as_ref().map_or_else(Vec::new, |f| array(doc, f, name).to_vec());
        let (fields, order) = (list(b"Fields"), list(b"CO"));
        let names = fields.iter().filter_map(|f| Some(field_name(doc, f)?.into_bytes())).collect();
        let tops = fields.iter().filter_map(|f| f.as_reference().ok()).collect();
        CopiedFields { form, tops, taken: Taken { names, last: HashMap::new() }, fields, order, renamed: 0 }
    }

    /// The box for the copy of its page, with the fields above it. `made` has those of this copy, which boxes can share.
    fn copy(&mut self, doc: &mut Document, widget: ObjectId, page: ObjectId, made: &mut HashMap<ObjectId, ObjectId>) -> ObjectId {
        let mut chain = vec![widget];
        while let Some(above) = doc.get_dictionary(chain[chain.len() - 1]).ok().and_then(|d| d.get(b"Parent").ok()?.as_reference().ok()) {
            if chain.len() > limits::DEPTH || chain.contains(&above) || doc.get_dictionary(above).is_err() {
                break;
            }
            chain.push(above);
        }
        let mut parent: Option<ObjectId> = None;
        for old in chain.into_iter().rev() {
            if let Some(&known) = made.get(&old) {
                parent = Some(known);
                continue;
            }
            let Ok(mut d) = doc.get_dictionary(old).cloned() else { continue };
            d.remove(b"Kids");
            d.remove(b"StructParent");
            if old == widget {
                d.set("P", page);
                if let Some(look) = d.get(b"AP").ok().cloned() {
                    d.set("AP", own_look(doc, &look, 0));
                }
            }
            match parent {
                Some(parent) => d.set("Parent", parent),
                None => {
                    d.remove(b"Parent");
                    if let Ok(name) = key(doc, &d, b"T").as_str().map(crate::object::said) {
                        d.set("T", text_string(&self.taken.give_text(&name)));
                        self.renamed += 1;
                    }
                }
            }
            let new = doc.add_object(d);
            made.insert(old, new);
            if let Some(above) = parent.and_then(|p| dict_mut(doc, p)) {
                match above.get_mut(b"Kids").and_then(Object::as_array_mut) {
                    Ok(kids) => kids.push(new.into()),
                    Err(_) => above.set("Kids", vec![new.into()]),
                }
            } else if self.tops.contains(&old) {
                self.fields.push(new.into());
            }
            if self.order.contains(&old.into()) {
                self.order.push(new.into());
            }
            parent = Some(new);
        }
        made[&widget]
    }

    /// Says if the second form of XFA was taken out: it does not know the copies, and a reader that follows it hides them.
    fn finish(self, doc: &mut Document) -> bool {
        let (true, Some(mut form)) = (self.renamed > 0, self.form) else { return false };
        let second = form.remove(b"XFA").is_some();
        form.set("Fields", self.fields);
        if !self.order.is_empty() {
            form.set("CO", self.order);
        }
        if let Ok(d) = doc.catalog_mut() {
            d.set("AcroForm", form);
        }
        second
    }
}

/// The drawings of a box, for a copy of it: a program can change them where they are when it fills one in.
fn own_look(doc: &mut Document, look: &Object, depth: usize) -> Object {
    match get(doc, look).clone() {
        Object::Dictionary(d) if depth < 3 => {
            Object::Dictionary(d.iter().map(|(name, value)| (name.clone(), own_look(doc, value, depth + 1))).collect())
        }
        stream @ Object::Stream(_) => doc.add_object(stream).into(),
        other => other,
    }
}

fn build_pages(doc: &mut Document, catalog: ObjectId, picks: &[Pick], ids: &[Vec<ObjectId>], report: &mut Report) -> Result<()> {
    let tree = doc.add_object(Dictionary::new());
    let (mut kids, mut used) = (Vec::with_capacity(picks.len()), HashSet::new());
    let mut copied = CopiedFields::new(doc);
    // As they came, because each one turns from there.
    let came: HashMap<ObjectId, Dictionary> =
        picks.iter().map(|p| ids[p.source][p.page]).filter_map(|id| Some((id, doc.get_dictionary(id).ok()?.clone()))).collect();
    for pick in picks {
        let original = ids[pick.source][pick.page];
        let mut page = came.get(&original).cloned().ok_or_else(|| Error::Damaged("a page that is not one".into()))?;
        let id = if used.insert(original) {
            original
        } else {
            // A page used twice: the copy has the same content, and links of its own.
            page.remove(b"StructParents");
            let mut own = Vec::new();
            let mut copies: HashMap<ObjectId, ObjectId> = HashMap::new();
            let copy = doc.add_object(Dictionary::new());
            let (mut made, before) = (HashMap::new(), copied.renamed);
            for note in array(doc, &page, b"Annots").to_vec() {
                match (dict(doc, &note).cloned(), &note) {
                    (Some(d), Object::Reference(id)) if is_name(doc, &d, b"Subtype", b"Widget") => {
                        own.push(copied.copy(doc, *id, copy, &mut made).into());
                    }
                    (Some(mut d), _) => {
                        d.remove(b"StructParent");
                        if d.has(b"P") {
                            d.set("P", copy);
                        }
                        let copy = doc.add_object(d);
                        copies.extend(note.as_reference().map(|old| (old, copy)));
                        own.push(Object::Reference(copy));
                    }
                    _ => {}
                }
            }
            if copied.renamed > before {
                let count = copied.renamed - before;
                report.add(pick.source, format!("the name of {count} fields in the copy of page {}: they now end in a number", pick.page + 1));
            }
            // The box of a comment and its replies speak of the copy, not of the note of the first page.
            for &copy in copies.values() {
                let Some(d) = dict_mut(doc, copy) else { continue };
                for name in [&b"Popup"[..], b"Parent", b"IRT"] {
                    match d.get(name).and_then(Object::as_reference).map(|old| copies.get(&old)) {
                        Ok(Some(&new)) => d.set(name, new),
                        Ok(None) => drop(d.remove(name)),
                        Err(_) => {}
                    }
                }
            }
            page.set("Annots", own);
            copy
        };
        if pick.turn % 360 != 0 {
            let now = key(doc, &page, b"Rotate").as_i64().unwrap_or(0);
            page.set("Rotate", (now + pick.turn).rem_euclid(360));
        }
        page.set("Parent", tree);
        doc.objects.insert(id, page.into());
        kids.push(Object::Reference(id));
    }
    if copied.finish(doc) {
        report.add(picks[0].source, "XFA version of the form: only the normal fields stay");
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
