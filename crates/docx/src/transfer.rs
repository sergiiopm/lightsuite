//! Objects that go to another document. A chart, a diagram or an embedded file takes with
//! it every part it leads to, under names that are free in the package it goes to.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::copies::{self, DATA};
use crate::error::Result;
use crate::media;
use crate::model::MediaInfo;
use crate::ns::{in_dialect, rel_kind};
use crate::package::{parse_rels, relative_target, rels_path, resolve_target, ContentTypes, Package, Rel, RelTable, CONTENT_TYPES};
use crate::session::Session;

/// A part that is not in the package. A save writes it only if something leads to it.
#[derive(Clone, Default)]
pub struct Added {
    pub data: Vec<u8>,
    pub content_type: Option<String>,
    /// Of the relationship that leads to it.
    pub rel_type: String,
    pub rels: Vec<Rel>,
    /// For the data of a diagram, the part with its drawing.
    pub drawing: Option<String>,
}

impl Added {
    pub fn image(data: Vec<u8>) -> Added {
        Added { data, rel_type: "image".into(), ..Added::default() }
    }

    pub fn mime(&self, part: &str) -> String {
        self.content_type.clone().unwrap_or_else(|| media::info(part, None, &self.data).mime)
    }
}

/// The parts of a package and those added to it.
pub struct Parts<'a> {
    pub package: &'a Package,
    pub types: &'a ContentTypes,
    pub added: &'a BTreeMap<String, Added>,
}

impl Parts<'_> {
    pub fn contains(&self, part: &str) -> bool {
        self.added.contains_key(part) || self.package.contains(part)
    }

    pub fn stored_name(&self, part: &str) -> Option<String> {
        if self.added.contains_key(part) {
            Some(part.to_string())
        } else {
            self.package.stored_name(part).map(str::to_string)
        }
    }

    pub fn data(&self, part: &str) -> Result<Option<Vec<u8>>> {
        self.added.get(part).map_or_else(|| self.package.get(part), |a| Ok(Some(a.data.clone())))
    }

    pub fn rels(&self, part: &str) -> Vec<Rel> {
        self.added.get(part).map_or_else(|| self.package.rels(part), |a| a.rels.clone())
    }

    pub fn content_type(&self, part: &str) -> Option<String> {
        self.added.get(part).map_or_else(|| self.types.of(part).map(str::to_string), |a| Some(a.mime(part)))
    }
}

/// A part on its way, with the places in the list of those it leads to.
struct Piece {
    name: String,
    part: Added,
    leads: Vec<Option<usize>>,
    drawing: Option<usize>,
}

/// An object and everything below it. The object is the first.
pub struct Bundle(Vec<Piece>);

/// The relationship that leads to each part, by its name in lowercase, and the part it is of.
type Leads = HashMap<String, (String, Rel)>;

fn leads(package: &Package) -> Leads {
    let mut out = Leads::new();
    for name in package.names().filter(|n| n.ends_with(".rels")) {
        let source = name.replacen("_rels/", "", 1);
        let source = source.trim_end_matches(".rels");
        let Ok(Some(text)) = package.text(name) else { continue };
        for rel in parse_rels(&text).into_iter().filter(|r| !r.external) {
            out.entry(resolve_target(source, &rel.target).to_lowercase()).or_insert_with(|| (source.to_string(), rel));
        }
    }
    out
}

impl Session {
    /// Copies of the objects with these parts, to put in another document. `None` for those
    /// that are not whole.
    pub fn export(&self, ids: &[String]) -> Result<Vec<Option<Bundle>>> {
        let types = ContentTypes::parse(self.package.text(CONTENT_TYPES)?.unwrap_or_default())?;
        let parts = Parts { package: &self.package, types: &types, added: &self.added };
        let leads = leads(&self.package);
        ids.iter().map(|id| self.bundle(id, &parts, &leads)).collect()
    }

    fn bundle(&self, id: &str, parts: &Parts, leads: &Leads) -> Result<Option<Bundle>> {
        let Some(first) = parts.stored_name(id).filter(|n| *n != self.main) else { return Ok(None) };
        let lead = leads.get(&first.to_lowercase());
        let rel_type = match self.added.get(&first) {
            Some(added) => added.rel_type.clone(),
            None => lead.map_or_else(|| "image".to_string(), |(_, r)| r.rel_type.clone()),
        };
        let mut names = vec![(first, rel_type)];
        let mut out: Vec<Piece> = Vec::new();
        while let Some((name, rel_type)) = names.get(out.len()).cloned() {
            let Some(data) = parts.data(&name)? else { return Ok(None) };
            let mut place = |target: &str, rel_type: &str| -> Option<usize> {
                let target = parts.stored_name(target)?;
                Some(names.iter().position(|(n, _)| *n == target).unwrap_or_else(|| {
                    names.push((target, rel_type.to_string()));
                    names.len() - 1
                }))
            };
            let rels = parts.rels(&name);
            let mut below = Vec::new();
            for rel in &rels {
                let at = if rel.external { None } else { place(&resolve_target(&name, &rel.target), &rel.rel_type) };
                if at.is_none() && !rel.external {
                    return Ok(None);
                }
                below.push(at);
            }
            let drawing = match self.added.get(&name) {
                Some(added) => added.drawing.clone(),
                None if rel_kind(&rel_type) == DATA => match leads.get(&name.to_lowercase()) {
                    Some((home, _)) => {
                        copies::drawn(&self.package, &name, &RelTable::new(home, self.package.rels(home), false))?.map(|(_, part)| part)
                    }
                    None => None,
                },
                None => None,
            };
            let drawing = drawing.and_then(|d| place(&d, copies::DRAWING_TYPE));
            let content_type = parts.content_type(&name);
            out.push(Piece { name, part: Added { data, content_type, rel_type, rels, drawing: None }, leads: below, drawing });
        }
        Ok(Some(Bundle(out)))
    }

    /// Keeps an object of another document for the next saves, and gives the id of its part
    /// here. What is already here, the same down to the last part, is not added again.
    pub fn import(&mut self, bundle: Bundle) -> Result<MediaInfo> {
        let mut pieces = bundle.0;
        let strict = self.is_strict();
        for piece in &mut pieces {
            let part = &mut piece.part;
            part.rel_type = in_dialect(&part.rel_type, strict);
            part.rels.iter_mut().for_each(|r| r.rel_type = in_dialect(&r.rel_type, strict));
            if part.content_type.as_deref().is_some_and(|t| t.ends_with("xml")) {
                if let Ok(text) = std::str::from_utf8(&part.data) {
                    part.data = in_dialect(text, strict).into_bytes();
                }
            }
        }
        let types = ContentTypes::parse(self.package.text(CONTENT_TYPES)?.unwrap_or_default())?;
        let mut names: Vec<(String, bool)> = Vec::new();
        {
            let parts = Parts { package: &self.package, types: &types, added: &self.added };
            let home = leads(&self.package);
            for (at, piece) in pieces.iter().enumerate() {
                let here = std::iter::once(&piece.name).chain(self.added.keys());
                let mut same = None;
                for name in here {
                    if is_same(&pieces, at, name, &parts, &home, &mut HashSet::new())? {
                        same = Some(name.clone());
                        break;
                    }
                }
                names.push(match same {
                    Some(name) => (name, true),
                    None => (copies::free_name(&piece.name, |n| parts.contains(n) || names.iter().any(|(m, _)| m == n)), false),
                });
            }
        }
        for (at, piece) in pieces.into_iter().enumerate().filter(|(at, _)| !names[*at].1) {
            let name = &names[at].0;
            let mut part = piece.part;
            for (rel, to) in part.rels.iter_mut().zip(piece.leads) {
                rel.target = to.map_or_else(|| rel.target.clone(), |to| relative_target(name, &names[to].0));
            }
            part.drawing = piece.drawing.map(|to| names[to].0.clone());
            self.added.insert(name.clone(), part);
        }
        let id = &names[0].0;
        let data = self.added.get(id).map_or_else(|| self.package.get(id), |a| Ok(Some(a.data.clone())))?.unwrap_or_default();
        let content_type = self.added.get(id).map_or_else(|| types.of(id).map(str::to_string), |a| a.content_type.clone());
        Ok(media::info(id, content_type.as_deref(), &data))
    }
}

/// Whether the part `name` of a package is the piece at `at`, with all that is below both.
fn is_same(pieces: &[Piece], at: usize, name: &str, parts: &Parts, home: &Leads, seen: &mut HashSet<(usize, String)>) -> Result<bool> {
    if !seen.insert((at, name.to_string())) {
        return Ok(true);
    }
    let Piece { part, leads, drawing, .. } = &pieces[at];
    let own = parts.added.get(name);
    if own.is_some_and(|a| a.data.len() != part.data.len()) || !parts.contains(name) {
        return Ok(false);
    }
    if !parts.data(name)?.is_some_and(|d| d == part.data) {
        return Ok(false);
    }
    let rels = parts.rels(name);
    let alike = |(a, b): (&Rel, &Rel)| {
        a.id == b.id && a.rel_type == b.rel_type && a.external == b.external && (!a.external || a.target == b.target)
    };
    if rels.len() != part.rels.len() || !rels.iter().zip(&part.rels).all(alike) {
        return Ok(false);
    }
    for (rel, to) in rels.iter().zip(leads) {
        if let Some(to) = to {
            if !is_same(pieces, *to, &resolve_target(name, &rel.target), parts, home, seen)? {
                return Ok(false);
            }
        }
    }
    let ready = match (own, home.get(&name.to_lowercase())) {
        (Some(added), _) => added.drawing.clone(),
        (None, Some((story, rel))) if rel_kind(&rel.rel_type) == DATA => {
            copies::drawn(parts.package, name, &RelTable::new(story, parts.package.rels(story), false))?.map(|(_, part)| part)
        }
        _ => None,
    };
    match (drawing, ready) {
        (None, None) => Ok(true),
        (Some(to), Some(ready)) => is_same(pieces, *to, &ready, parts, home, seen),
        _ => Ok(false),
    }
}

/// The added parts that what is written leads to, with their relationships.
pub fn reached(added: &BTreeMap<String, Added>, written: &[RelTable], rels_of: impl Fn(&str) -> Option<Vec<Rel>>) -> Vec<String> {
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    let mut pending: Vec<(String, Vec<Rel>)> = written.iter().map(|t| (t.part.clone(), t.rels.clone())).collect();
    while let Some((part, rels)) = pending.pop() {
        for rel in rels.iter().filter(|r| !r.external) {
            let target = resolve_target(&part, &rel.target);
            if !seen.insert(target.clone()) {
                continue;
            }
            if let Some(one) = added.get(&target) {
                pending.push((target.clone(), one.rels.clone()));
                found.push(target);
            } else if let Some(rels) = rels_of(&rels_path(&target)) {
                pending.push((target, rels));
            }
        }
    }
    found.sort();
    found
}
