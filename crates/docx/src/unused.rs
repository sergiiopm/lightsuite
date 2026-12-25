//! What a save leaves without use. The picture, chart or address of something the user
//! deleted must not travel inside the file.

use std::collections::{BTreeSet, HashSet};

use crate::copies;
use crate::error::Result;
use crate::ns::rel_kind;
use crate::package::{parse_rels, rels_path, resolve_target, Changes, ContentTypes, Package, Rel, RelTable};
use crate::xml::Doc;

/// Every attribute value: whatever its name, a relationship is used through one.
fn values(doc: &Doc) -> HashSet<String> {
    let all = doc.descendants(0).filter(|&e| doc.is_element(e));
    all.flat_map(|e| doc.attrs(e)).map(|a| doc.attr_value(a).into_owned()).collect()
}

/// Drops the relationships that the original text of a story used and `text`, the new
/// one, does not. Those nobody ever used, as the one of the styles, are left alone.
pub fn drop_relationships(package: &Package, old: &Doc, text: &str, rels: &mut RelTable) -> Result<()> {
    let Ok(new) = Doc::parse(text) else { return Ok(()) };
    let (before, after) = (values(old), values(&new));
    let mut gone: Vec<Rel> = rels.rels.iter().filter(|r| before.contains(&r.id) && !after.contains(&r.id)).cloned().collect();
    // The data of a diagram is what names its drawing.
    for data in gone.clone().iter().filter(|r| rel_kind(&r.rel_type) == copies::DATA && !r.external) {
        gone.extend(copies::drawn(package, &resolve_target(&rels.part, &data.target), rels)?.map(|(rel, _)| rel));
    }
    rels.remove(&gone);
    Ok(())
}

/// What a relationship made in this save has to be named for in the text of its story. The
/// others hang from the document itself.
const NAMED: &[&str] = &[
    "image",
    "hyperlink",
    "chart",
    "chartEx",
    copies::DATA,
    "diagramLayout",
    "diagramQuickStyle",
    "diagramColors",
    "package",
    "oleObject",
];

/// Drops the relationships made in this save for something that was then replaced or given
/// a part of its own.
pub fn drop_added(text: &str, rels: &mut RelTable) {
    let Ok(doc) = Doc::parse(text) else { return };
    let used = values(&doc);
    rels.forget(|r| NAMED.contains(&rel_kind(&r.rel_type)) && !used.contains(&r.id));
}

/// The parts that could be reached from the start of the package and now cannot, once
/// `written` are the relationships of their stories. Removes them.
pub fn remove_parts(package: &Package, written: &[RelTable], changes: &mut Changes, types: &mut ContentTypes) -> Result<()> {
    if !written.iter().any(RelTable::has_removed) {
        return Ok(());
    }
    let before = reach(|part| package.rels(part));
    let after = reach(|part| {
        if let Some(table) = written.iter().find(|t| t.part.eq_ignore_ascii_case(part)) {
            return table.rels.clone();
        }
        let new = changes.get(&rels_path(part)).map(|text| parse_rels(&String::from_utf8_lossy(text)));
        new.unwrap_or_else(|| package.rels(part))
    });
    for part in before.difference(&after) {
        let Some(part) = package.stored_name(part) else { continue };
        let rels = rels_path(part);
        changes.removed.extend(package.stored_name(&rels).map(str::to_string));
        changes.removed.insert(part.to_string());
        types.remove(part);
    }
    Ok(())
}

/// Lowercase names of the parts that relationships lead to.
fn reach(rels: impl Fn(&str) -> Vec<Rel>) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut pending = vec![String::new()];
    while let Some(part) = pending.pop() {
        for rel in rels(&part).iter().filter(|r| !r.external) {
            let target = resolve_target(&part, &rel.target).to_lowercase();
            if found.insert(target.clone()) {
                pending.push(target);
            }
        }
    }
    found
}
