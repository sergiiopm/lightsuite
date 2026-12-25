//! What happened to whole sheets, rows and columns, done again on the original package: the
//! result is the file as it would be if nothing else had been edited.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use crate::engine::types::Axis;
use crate::xlsx_package::package::{self, ContentTypes, Package, Rel, CONTENT_TYPES};
use crate::xlsx_package::{a1, xml};

use super::refs::{Fate, Fates, Part, Shift};
use super::cells::set_child;
use super::rewrite::{shift_cols, Edits, Rewriter};

const REL_BASE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT_WORKSHEET: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const EMPTY_SHEET: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheetViews><sheetView workbookViewId=\"0\"/></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/><sheetData/><pageMargins left=\"0.7\" right=\"0.7\" top=\"0.75\" bottom=\"0.75\" header=\"0.3\" footer=\"0.3\"/></worksheet>";

/// A sheet of the document being saved, in its final position.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SheetPlan {
    pub name: String,
    /// The one of the document, which `Part::Left` names.
    pub id: u32,
    /// Index of the worksheet of the original it comes from.
    pub source: Option<usize>,
    /// It is a copy of that sheet, not the sheet itself.
    pub copy: bool,
    /// Rows and columns inserted and deleted since then.
    pub log: Vec<Shift>,
}

/// Applies the plan. Returns the part of each sheet, in order, and whether anything changed.
pub fn apply(pkg: &mut Package, plan: &[SheetPlan]) -> (Vec<String>, bool) {
    let originals = pkg.worksheets();
    let same = plan.len() == originals.len()
        && plan.iter().enumerate().all(|(i, s)| s.source == Some(i) && !s.copy && s.log.is_empty() && s.name == originals[i].0);
    if same {
        return (originals.into_iter().map(|(_, path)| path).collect(), false);
    }

    let mut fates = Fates::default();
    for (i, (name, _)) in originals.iter().enumerate() {
        let fate = match plan.iter().find(|s| s.source == Some(i) && !s.copy) {
            Some(s) => Fate { renamed: (s.name != *name).then(|| s.name.clone()), deleted: false, log: s.log.clone() },
            None => Fate { deleted: true, ..Fate::default() },
        };
        fates.insert(name, fate);
    }
    if plan.iter().any(|s| s.log.iter().any(|s| matches!(s.part, Some(Part::Left(..))))) {
        plan.iter().for_each(|s| fates.home(s.id, &s.name, &s.log));
    }

    let mut work = Work { ct: pkg.content_types(), pkg, copies: 0 };
    let workbook = work.pkg.workbook_path();
    let mut wb_rels = work.pkg.rels(&workbook);

    // The copies first, from parts nothing has touched yet.
    let mut paths: Vec<String> = Vec::new();
    let mut copied_tables: HashMap<usize, Vec<(String, String)>> = HashMap::new();
    for (at, sheet) in plan.iter().enumerate() {
        let source = sheet.source.and_then(|i| originals.get(i));
        match source {
            Some((_, path)) if !sheet.copy => paths.push(path.clone()),
            Some((_, path)) => {
                let (new, tables) = work.copy_sheet(path);
                copied_tables.insert(at, tables);
                paths.push(new);
            }
            None => {
                let new = package::free_name("xl/worksheets/sheet1.xml", |p| work.pkg.contains(p));
                work.pkg.set_text(&new, EMPTY_SHEET.to_string());
                work.ct.ensure(&new, CT_WORKSHEET, false);
                paths.push(new);
            }
        }
    }

    // Deleted sheets, with the parts only they used.
    let kept: HashSet<&String> = paths.iter().collect();
    let dead: Vec<String> = originals.iter().map(|(_, p)| p.clone()).filter(|p| !kept.contains(p)).collect();
    let ids = workbook_sheets(work.pkg, &workbook, &wb_rels);
    for path in &dead {
        wb_rels.retain(|r| r.external || package::resolve_target(&workbook, &r.target) != *path);
    }
    for path in &paths {
        if !wb_rels.iter().any(|r| !r.external && package::resolve_target(&workbook, &r.target) == *path) {
            wb_rels.push(Rel {
                id: package::next_rel_id(&wb_rels),
                rel_type: format!("{REL_BASE}/worksheet"),
                target: package::relative_target(&workbook, path),
                external: false,
            });
        }
    }
    work.pkg.set_rels(&workbook, &wb_rels);
    work.drop_unreachable(&dead);
    work.drop_calc_chain(&workbook);

    // Formats and validations of cells that went to another sheet.
    let taken: Vec<(usize, Taken)> = plan
        .iter()
        .enumerate()
        .filter(|(_, s)| s.log.iter().any(|s| matches!(s.part, Some(Part::Left(..)))))
        .flat_map(|(at, s)| {
            let name = s.source.and_then(|i| originals.get(i)).map_or(s.name.as_str(), |o| o.0.as_str());
            work.pkg.text(&paths[at]).map(|text| taken_away(&text, name, s, plan, &fates)).unwrap_or_default()
        })
        .collect();

    // Every sheet with its own parts.
    let mut done: HashSet<String> = HashSet::new();
    for (at, sheet) in plan.iter().enumerate() {
        let Some(source) = sheet.source else { continue };
        let tables = copied_tables.get(&at).cloned().unwrap_or_default();
        let own_fates;
        let fates = if sheet.copy {
            // In a copy, what named the sheet names the copy.
            let mut mine = fates.clone();
            mine.insert(&originals[source].0, Fate { renamed: Some(sheet.name.clone()), deleted: false, log: sheet.log.clone() });
            own_fates = mine;
            &own_fates
        } else {
            &fates
        };
        let rewriter = Rewriter { own: &sheet.log, fates, tables: &tables };
        work.rewrite_sheet(&paths[at], &rewriter, &mut done);
    }
    for (at, taken) in taken {
        if let Some(text) = work.pkg.text(&paths[at]) {
            work.pkg.set_text(&paths[at], receive(&text, &taken));
        }
    }
    // Parts no sheet owns: chart sheets, pivot caches.
    let rest: Vec<String> = work.pkg.names().filter(|n| n.starts_with("xl/") && n.ends_with(".xml") && !done.contains(*n)).map(str::to_string).collect();
    let general = Rewriter { own: &[], fates: &fates, tables: &[] };
    for part in rest {
        if part == workbook || part.starts_with("xl/externalLinks/") || part.starts_with("xl/theme/") || part == "xl/styles.xml" || part == "xl/sharedStrings.xml" {
            continue;
        }
        let Some(text) = work.pkg.text(&part) else { continue };
        let new = if part.starts_with("xl/pivotCache/pivotCacheDefinition") { pivot_source(&text, plan, &originals) } else { general.xml(&text) };
        if let Some(new) = new {
            work.pkg.set_text(&part, new);
        }
    }

    work.write_workbook(&workbook, plan, &originals, &paths, &ids, &fates, &wb_rels);
    work.prune_slicers(&workbook);
    let ct = work.ct.clone();
    let present: HashSet<String> = pkg.names().map(str::to_ascii_lowercase).collect();
    let mut ct = ct;
    ct.overrides.retain(|(part, _)| present.contains(&part.to_ascii_lowercase()));
    pkg.set_text(CONTENT_TYPES, ct.write());
    (paths, true)
}

/// A conditional format or a validation that some cells took to another sheet.
enum Taken {
    Format(String),
    Validation(String),
}

/// What the cells that left a sheet took with them, by the position of the sheet where they are.
/// `text` is the original, and `name` its name then.
fn taken_away(text: &str, name: &str, sheet: &SheetPlan, plan: &[SheetPlan], fates: &Fates) -> Vec<(usize, Taken)> {
    let mut out = Vec::new();
    let elems = xml::elements(text);
    for e in elems.iter().filter(|e| (e.local() == "conditionalFormatting" && e.depth == 1) || (e.local() == "dataValidation" && e.depth == 2)) {
        let old: Vec<_> = e.attr("sqref").unwrap_or_default().split_ascii_whitespace().filter_map(a1::parse_range).collect();
        let mut settled: BTreeMap<u32, Vec<crate::engine::types::CellRange>> = BTreeMap::new();
        for (to, range) in fates.settled(&old, &sheet.log) {
            settled.entry(to).or_default().push(range);
        }
        for (to, ranges) in settled {
            let Some(at) = plan.iter().position(|s| s.id == to) else { continue };
            let first = (ranges[0].r0, ranges[0].c0);
            let mut edits = Edits::default();
            for inner in elems.iter().filter(|i| e.contains(i)) {
                if matches!(inner.local(), "formula" | "formula1" | "formula2") {
                    let formula = xml::unescape(inner.inner(text));
                    if let Some(new) = fates.taken_relative(&formula, &old, first, &sheet.log, name, (to, &plan[at].name)) {
                        edits.push(inner.open_end, inner.close_start, xml::escape(&new));
                    }
                } else if inner.local() == "extLst" {
                    // It is the other half of something of the sheet.
                    edits.push(inner.start, inner.end, "");
                }
            }
            let cells = ranges.iter().map(|r| a1::format_range(*r)).collect::<Vec<_>>().join(" ");
            let (start, end) = (e.start, e.end);
            edits.push(start, e.open_end, xml::set_attr(&text[start..e.open_end], "sqref", &cells));
            let whole = format!("{}{}", " ".repeat(start), &text[start..end]);
            let piece = edits.apply(&whole)[start..].to_string();
            out.push((at, if e.local() == "dataValidation" { Taken::Validation(piece) } else { Taken::Format(piece) }));
        }
    }
    out
}

/// A sheet with a format or validation that comes from another one.
fn receive(text: &str, taken: &Taken) -> String {
    let elems = xml::elements_upto(text, 2);
    match taken {
        Taken::Validation(piece) => {
            let Some(list) = elems.iter().find(|e| e.local() == "dataValidations") else {
                return set_child(text, "dataValidations", &format!("<dataValidations count=\"1\">{piece}</dataValidations>"));
            };
            let count = xml::children(&elems, list).count() + 1;
            let tag = xml::set_attr(&text[list.start..list.open_end], "count", &count.to_string());
            set_child(text, "dataValidations", &format!("{tag}{}{piece}</{}>", list.inner(text), list.name))
        }
        Taken::Format(piece) => {
            // Each rule of a sheet has its own priority.
            let last = elems.iter().filter(|e| e.local() == "cfRule").filter_map(|e| e.attr("priority")?.parse::<u32>().ok()).max().unwrap_or(0);
            let rules = xml::elements(piece);
            let mut edits = Edits::default();
            for (rule, priority) in rules.iter().filter(|e| e.local() == "cfRule").zip(last + 1..) {
                edits.push(rule.start, rule.open_end, xml::set_attr(&piece[rule.start..rule.open_end], "priority", &priority.to_string()));
            }
            let piece = edits.apply(piece);
            match elems.iter().rfind(|e| e.local() == "conditionalFormatting" && e.depth == 1) {
                Some(other) => format!("{}{piece}{}", &text[..other.end], &text[other.end..]),
                None => set_child(text, "conditionalFormatting", &piece),
            }
        }
    }
}

/// `(part path, sheetId)` of every `<sheet>`, chart sheets included.
fn workbook_sheets(pkg: &Package, workbook: &str, rels: &[Rel]) -> Vec<(String, u32)> {
    let text = pkg.text(workbook).unwrap_or_default();
    xml::elements(&text)
        .iter()
        .filter(|e| e.local() == "sheet" && e.depth == 2)
        .map(|e| {
            let id = e.attr("r:id").unwrap_or_default();
            let path = rels.iter().find(|r| r.id == id).map(|r| package::resolve_target(workbook, &r.target)).unwrap_or_default();
            (path, e.attr("sheetId").and_then(|v| v.parse().ok()).unwrap_or(0))
        })
        .collect()
}

/// The range a pivot cache was made from.
fn pivot_source(text: &str, plan: &[SheetPlan], originals: &[(String, String)]) -> Option<String> {
    let elems = xml::elements_upto(text, 3);
    let source = elems.iter().find(|e| e.local() == "worksheetSource")?;
    let name = source.attr("sheet")?;
    let index = originals.iter().position(|(n, _)| n.to_lowercase() == name.to_lowercase())?;
    let sheet = plan.iter().find(|s| s.source == Some(index) && !s.copy)?;
    let mut tag = xml::set_attr(&text[source.start..source.open_end], "sheet", &sheet.name);
    if let Some(moved) = source.attr("ref").and_then(|r| super::refs::shift_range(a1::parse_range(&r)?, &sheet.log)).map(a1::format_range) {
        tag = xml::set_attr(&tag, "ref", &moved);
    }
    let new = format!("{}{tag}{}", &text[..source.start], &text[source.open_end..]);
    (new != text).then_some(new)
}

struct Work<'a> {
    pkg: &'a mut Package,
    ct: ContentTypes,
    copies: u32,
}

/// Relationship types that lead to parts of the whole workbook: a copy of a sheet points to
/// the same one.
fn shared_part(rel_type: &str) -> bool {
    ["/pivotCacheDefinition", "/image", "/person", "/oleObject", "/package", "/theme", "/slicerCache", "/externalLink", "/connections"]
        .iter()
        .any(|end| rel_type.ends_with(end))
}

fn of_slicer(rel_type: &str) -> bool {
    rel_type.ends_with("/slicer") || rel_type.ends_with("/timeline")
}

impl Work<'_> {
    /// Copies a sheet and its parts. Returns the new part and the new names of its tables.
    fn copy_sheet(&mut self, path: &str) -> (String, Vec<(String, String)>) {
        self.copies += 1;
        let mut tables = Vec::new();
        let blocks_before = self.shape_blocks(|_| true);
        let mut copied = HashMap::new();
        let new = self.copy_part(path, &mut copied, &mut tables);
        if let Some(text) = self.pkg.text(&new) {
            self.pkg.set_text(&new, clean_copy(&text));
        }
        // Shapes of the old kind have numbers unique in the workbook, in blocks of 1024.
        let copied: Vec<String> = copied.into_values().collect();
        let next = blocks_before.last().map_or(1, |b| b + 1);
        let blocks: HashMap<u32, u32> = self.shape_blocks(|n| copied.iter().any(|c| c == n)).into_iter().zip(next..).collect();
        if !blocks.is_empty() {
            for part in copied.iter().filter(|p| **p == new || p.starts_with("xl/drawings/")) {
                let Some(text) = self.pkg.text(part) else { continue };
                let numbered = with_shape_numbers(&text, &blocks);
                if numbered != text {
                    self.pkg.set_text(part, numbered);
                }
            }
        }
        (new, tables)
    }

    /// The blocks of numbers that the VML drawings chosen use.
    fn shape_blocks(&self, choose: impl Fn(&str) -> bool) -> BTreeSet<u32> {
        let mut blocks = BTreeSet::new();
        for part in self.pkg.names().filter(|n| n.ends_with(".vml") && choose(n)) {
            let text = self.pkg.text(part).unwrap_or_default();
            for map in xml::elements(&text).iter().filter(|e| e.local() == "idmap") {
                blocks.extend(map.attr("data").unwrap_or_default().split(',').filter_map(|b| b.trim().parse::<u32>().ok()));
            }
        }
        blocks
    }

    fn copy_part(&mut self, path: &str, memo: &mut HashMap<String, String>, tables: &mut Vec<(String, String)>) -> String {
        if let Some(done) = memo.get(path) {
            return done.clone();
        }
        let new = package::free_name(path, |p| self.pkg.contains(p));
        memo.insert(path.to_string(), new.clone());
        let data = self.pkg.get(path).map(<[u8]>::to_vec).unwrap_or_default();
        self.pkg.set(&new, data);
        if let Some(content_type) = self.ct.of(path).map(str::to_string) {
            let via_default = self.ct.is_default_for(path);
            self.ct.ensure(&new, &content_type, via_default);
        }
        let mut rels = Vec::new();
        for rel in self.pkg.rels(path) {
            // Excel gives the copy no slicers of its own that would work alone.
            if of_slicer(&rel.rel_type) {
                continue;
            }
            let target = package::resolve_target(path, &rel.target);
            if rel.external || !self.pkg.contains(&target) {
                rels.push(rel);
                continue;
            }
            let target = if shared_part(&rel.rel_type) { target } else { self.copy_part(&target, memo, tables) };
            rels.push(Rel { target: package::relative_target(&new, &target), ..rel });
        }
        self.pkg.set_rels(&new, &rels);
        let content_type = self.ct.of(&new).unwrap_or_default().to_string();
        let Some(text) = content_type.ends_with("xml").then(|| self.pkg.text(&new)).flatten() else { return new };
        if content_type.ends_with(".table+xml") {
            if let Some((text, old, name)) = self.rename_table(&text, &new) {
                self.pkg.set_text(&new, text);
                tables.push((old, name));
            }
        } else if content_type.ends_with(".comments+xml") || content_type.ends_with(".threadedcomments+xml") {
            // The notes of a conversation are found by identifiers unique in the workbook.
            self.pkg.set_text(&new, other_ids(&text, self.copies));
        } else if content_type.ends_with(".drawing+xml") {
            self.pkg.set_text(&new, without_slicers(&text));
        }
        new
    }

    /// A free name and id for a copied table.
    fn rename_table(&self, text: &str, path: &str) -> Option<(String, String, String)> {
        let elems = xml::elements_upto(text, 0);
        let root = xml::root(&elems)?;
        let old = root.attr("displayName").or_else(|| root.attr("name"))?.into_owned();
        let mut names: HashSet<String> = HashSet::new();
        let mut last_id = 0;
        for part in self.pkg.names().filter(|n| *n != path && n.starts_with("xl/tables/")) {
            let text = self.pkg.text(part).unwrap_or_default();
            let elems = xml::elements_upto(&text, 0);
            let Some(table) = xml::root(&elems) else { continue };
            names.extend(table.attr("displayName").map(|n| n.to_lowercase()));
            last_id = last_id.max(table.attr("id").and_then(|v| v.parse::<u32>().ok()).unwrap_or(0));
        }
        let workbook = self.pkg.text(&self.pkg.workbook_path()).unwrap_or_default();
        names.extend(xml::elements(&workbook).iter().filter(|e| e.local() == "definedName").filter_map(|e| e.attr("name")).map(|n| n.to_lowercase()));
        let new = (2..).map(|n| format!("{old}_{n}")).find(|n| !names.contains(&n.to_lowercase()))?;
        let mut tag = text[root.start..root.open_end].to_string();
        for (name, value) in [("id", (last_id + 1).to_string()), ("name", new.clone()), ("displayName", new.clone())] {
            tag = xml::set_attr(&tag, name, &value);
        }
        // What it was made from (a query) stays with the original.
        tag = xml::remove_attr(&tag, "tableType");
        Some((format!("{}{tag}{}", &text[..root.start], &text[root.open_end..]), old, new))
    }

    /// Removes what only the `dead` parts led to.
    fn drop_unreachable(&mut self, dead: &[String]) {
        if dead.is_empty() {
            return;
        }
        let reach = |pkg: &Package, from: Vec<String>| {
            let mut seen: BTreeSet<String> = BTreeSet::new();
            let mut stack = from;
            while let Some(part) = stack.pop() {
                if !part.is_empty() && !seen.insert(part.clone()) {
                    continue;
                }
                stack.extend(pkg.rels(&part).iter().filter(|r| !r.external).map(|r| package::resolve_target(&part, &r.target)));
            }
            seen
        };
        let alive = reach(self.pkg, vec![String::new()]);
        for part in reach(self.pkg, dead.to_vec()) {
            if !alive.contains(&part) {
                self.remove_part(&part);
            }
        }
    }

    fn remove_part(&mut self, part: &str) {
        self.pkg.remove(part);
        self.pkg.remove(&package::rels_path(part));
        self.ct.overrides.retain(|(p, _)| !p.eq_ignore_ascii_case(part));
    }

    fn drop_calc_chain(&mut self, workbook: &str) {
        drop_calc_chain(self.pkg, &mut self.ct, workbook);
    }

    /// The sheet and the parts it leads to.
    fn rewrite_sheet(&mut self, path: &str, rewriter: &Rewriter<'_>, done: &mut HashSet<String>) {
        let mut dead_tables: Vec<String> = Vec::new();
        let mut stack = vec![path.to_string()];
        while let Some(part) = stack.pop() {
            if part != path && !done.insert(part.clone()) {
                continue;
            }
            done.insert(part.clone());
            for rel in self.pkg.rels(&part) {
                if !rel.external && !shared_part(&rel.rel_type) && !of_slicer(&rel.rel_type) {
                    stack.push(package::resolve_target(&part, &rel.target));
                }
            }
            let content_type = self.ct.of(&part).unwrap_or_default().to_string();
            let readable = content_type.ends_with("xml") || content_type.ends_with("vmlDrawing") || part.ends_with(".vml");
            let Some(text) = readable.then(|| self.pkg.text(&part)).flatten() else { continue };
            let new = if part == path {
                sheet(&text, rewriter)
            } else if content_type.ends_with(".table+xml") {
                match table(&text, rewriter) {
                    Some(new) => Some(new),
                    None => {
                        dead_tables.push(part.clone());
                        None
                    }
                }
            } else {
                rewriter.xml(&text)
            };
            if let Some(new) = new.filter(|n| *n != text) {
                self.pkg.set_text(&part, new);
            }
        }
        if !dead_tables.is_empty() {
            self.drop_tables(path, &dead_tables);
        }
    }

    fn drop_tables(&mut self, sheet: &str, tables: &[String]) {
        let (gone, rels): (Vec<Rel>, Vec<Rel>) =
            self.pkg.rels(sheet).into_iter().partition(|r| !r.external && tables.contains(&package::resolve_target(sheet, &r.target)));
        self.pkg.set_rels(sheet, &rels);
        for table in tables {
            self.remove_part(table);
        }
        let Some(text) = self.pkg.text(sheet) else { return };
        let elems = xml::elements_upto(&text, 2);
        let mut edits = Edits::default();
        for list in elems.iter().filter(|e| e.local() == "tableParts") {
            let parts: Vec<_> = xml::children(&elems, list).collect();
            let kept: String = parts.iter().filter(|p| !p.attr("r:id").is_some_and(|id| gone.iter().any(|r| r.id == id))).map(|p| p.text(&text)).collect();
            let count = kept.matches("<").count();
            let new = if kept.is_empty() { String::new() } else { format!("{}{kept}</{}>", xml::set_attr(&text[list.start..list.open_end], "count", &count.to_string()), list.name) };
            edits.push(list.start, list.end, new);
        }
        self.pkg.set_text(sheet, edits.apply(&text));
    }

    #[allow(clippy::too_many_arguments)]
    fn write_workbook(&mut self, path: &str, plan: &[SheetPlan], originals: &[(String, String)], paths: &[String], before: &[(String, u32)], fates: &Fates, rels: &[Rel]) {
        let Some(text) = self.pkg.text(path) else { return };
        let elems = xml::elements(&text);
        let mut edits = Edits::default();

        // The sheets, with the ones Sheetlight does not show after the sheet they followed.
        let Some(list) = elems.iter().find(|e| e.local() == "sheets" && e.depth == 1) else { return };
        let old: Vec<&xml::Elem<'_>> = xml::children(&elems, list).collect();
        let mut hidden_after: BTreeMap<Option<usize>, Vec<usize>> = BTreeMap::new();
        let mut previous = None;
        for (i, (part, _)) in before.iter().enumerate() {
            match originals.iter().position(|(_, p)| p == part) {
                Some(sheet) => previous = Some(sheet),
                None => hidden_after.entry(previous).or_default().push(i),
            }
        }
        // Each entry: the position it had, if any, and its XML.
        let mut entries: Vec<(Option<usize>, String)> = Vec::new();
        let keep = |entries: &mut Vec<(Option<usize>, String)>, at: Option<usize>| {
            for i in hidden_after.get(&at).into_iter().flatten() {
                entries.push((Some(*i), old[*i].text(&text).to_string()));
            }
        };
        keep(&mut entries, None);
        let mut next_id = before.iter().map(|b| b.1).max().unwrap_or(0) + 1;
        let prefix = list.prefix().map(|p| format!("{p}:")).unwrap_or_default();
        let rel_attr = xml::attr_iter(old.first().map_or("", |e| e.attrs)).map(|(k, _)| k).find(|k| k.ends_with(":id")).unwrap_or("r:id").to_string();
        let mut placed: HashSet<usize> = HashSet::new();
        for (sheet, part) in plan.iter().zip(paths) {
            if let (Some(source), false) = (sheet.source, sheet.copy) {
                if let Some(i) = before.iter().position(|(p, _)| p == part) {
                    let e = old[i];
                    let tag = xml::set_attr(&text[e.start..e.open_end], "name", &sheet.name);
                    entries.push((Some(i), format!("{tag}{}", &text[e.open_end..e.end])));
                    keep(&mut entries, Some(source));
                    placed.insert(source);
                    continue;
                }
            }
            let id = rels.iter().find(|r| !r.external && package::resolve_target(path, &r.target) == *part).map(|r| r.id.clone()).unwrap_or_default();
            entries.push((None, format!(r#"<{prefix}sheet name="{}" sheetId="{next_id}" {rel_attr}="{id}"/>"#, xml::escape(&sheet.name))));
            next_id += 1;
        }
        for sheet in (0..originals.len()).filter(|s| !placed.contains(s)) {
            keep(&mut entries, Some(sheet));
        }
        edits.push(list.open_end, list.close_start, entries.iter().map(|e| e.1.as_str()).collect::<String>());
        let now = |old: usize| entries.iter().position(|(i, _)| *i == Some(old));
        // Of a sheet that was not in the file.
        let place = |part: &str| {
            let rel = rels.iter().find(|r| !r.external && package::resolve_target(path, &r.target) == *part)?;
            let quoted = format!("\"{}\"", rel.id);
            entries.iter().position(|(old, x)| old.is_none() && x.contains(&quoted))
        };

        for view in elems.iter().filter(|e| e.local() == "workbookView") {
            let mut tag = text[view.start..view.open_end].to_string();
            for name in ["activeTab", "firstSheet"] {
                if let Some(at) = view.attr(name).and_then(|v| v.parse::<usize>().ok()) {
                    tag = xml::set_attr(&tag, name, &now(at).unwrap_or(0).to_string());
                }
            }
            edits.push(view.start, view.open_end, tag);
        }

        // Names: those of a sheet go with it, and a copy gets its own.
        if let Some(names) = elems.iter().find(|e| e.local() == "definedNames") {
            let mut kept = String::new();
            let list: Vec<&xml::Elem<'_>> = xml::children(&elems, names).collect();
            for e in &list {
                let local = e.attr("localSheetId").and_then(|v| v.parse::<usize>().ok());
                let source = local.and_then(|l| before.get(l)).and_then(|(p, _)| originals.iter().position(|(_, o)| o == p));
                let own: &[Shift] = source.and_then(|s| plan.iter().find(|p| p.source == Some(s) && !p.copy)).map_or(&[], |p| &p.log);
                let write = |fates: &Fates, own: &[Shift], at: Option<usize>, out: &mut String| {
                    let rewriter = Rewriter { own, fates, tables: &[] };
                    let body = rewriter.escaped_formula(e.inner(&text)).unwrap_or_else(|| e.inner(&text).to_string());
                    let name = e.attr("name").unwrap_or_default();
                    // A print area or a filter over nothing is not one.
                    if name.starts_with("_xlnm.") && body.contains("#REF!") {
                        return;
                    }
                    let mut tag = text[e.start..e.open_end].to_string();
                    if let Some(at) = at {
                        tag = xml::set_attr(&tag, "localSheetId", &at.to_string());
                    }
                    out.push_str(&format!("{tag}{body}</{}>", e.name));
                };
                match local {
                    // The copy of a sheet gets its own one of what names that sheet.
                    None => {
                        write(fates, own, None, &mut kept);
                        let formula = xml::unescape(e.inner(&text));
                        for (sheet, part) in plan.iter().zip(paths).filter(|(s, _)| s.copy) {
                            let Some((name, home)) = sheet.source.and_then(|s| originals.get(s)) else { continue };
                            let mut only = Fates::default();
                            only.insert(name, Fate { renamed: Some(sheet.name.clone()), ..Fate::default() });
                            let l = before.iter().position(|(p, _)| p == home).map(|l| l.to_string());
                            let has_one = |o: &&xml::Elem<'_>| o.attr("localSheetId").as_deref() == l.as_deref() && o.attr("name").is_some_and(|n| e.attr("name").is_some_and(|m| m.eq_ignore_ascii_case(&n)));
                            if only.rewrite(&formula, &[]).is_none() || list.iter().any(has_one) {
                                continue;
                            }
                            let Some(at) = place(part) else { continue };
                            let mut mine = fates.clone();
                            mine.insert(name, Fate { renamed: Some(sheet.name.clone()), deleted: false, log: sheet.log.clone() });
                            write(&mine, &[], Some(at), &mut kept);
                        }
                    }
                    Some(l) => {
                        if let Some(at) = now(l) {
                            write(fates, own, Some(at), &mut kept);
                        }
                        for (sheet, part) in plan.iter().zip(paths).filter(|(s, _)| s.copy && s.source.is_some() && s.source == source) {
                            let Some(at) = place(part) else { continue };
                            let mut mine = fates.clone();
                            mine.insert(&originals[source.unwrap_or(0)].0, Fate { renamed: Some(sheet.name.clone()), deleted: false, log: sheet.log.clone() });
                            write(&mine, &sheet.log, Some(at), &mut kept);
                        }
                    }
                }
            }
            if kept.is_empty() {
                edits.push(names.start, names.end, "");
            } else {
                edits.push(names.open_end, names.close_start, kept);
            }
        }
        self.pkg.set_text(path, edits.apply(&text));

        // The list of sheets in the document properties would be out of date.
        if let Some(app) = self.pkg.text("docProps/app.xml") {
            let elems = xml::elements_upto(&app, 1);
            let mut edits = Edits::default();
            for e in elems.iter().filter(|e| matches!(e.local(), "HeadingPairs" | "TitlesOfParts")) {
                edits.push(e.start, e.end, "");
            }
            self.pkg.set_text("docProps/app.xml", edits.apply(&app));
        }
    }

    /// Slicers of tables and pivot tables that are gone: Excel repairs a file that has them.
    fn prune_slicers(&mut self, workbook: &str) {
        let parts: Vec<String> = self.pkg.names().filter(|n| n.starts_with("xl/slicerCaches/") || n.starts_with("xl/timelineCaches/")).filter(|n| n.ends_with(".xml")).map(str::to_string).collect();
        if parts.is_empty() {
            return;
        }
        let rels = self.pkg.rels(workbook);
        let sheet_ids: HashSet<u32> = workbook_sheets(self.pkg, workbook, &rels).into_iter().map(|s| s.1).collect();
        let tables: HashSet<String> = self
            .pkg
            .names()
            .filter(|n| n.starts_with("xl/tables/"))
            .filter_map(|n| {
                let text = self.pkg.text(n)?;
                let elems = xml::elements_upto(&text, 0);
                xml::root(&elems)?.attr("id").map(|id| id.into_owned())
            })
            .collect();
        let used: HashSet<String> = self
            .pkg
            .names()
            .filter(|n| n.starts_with("xl/slicers/") || n.starts_with("xl/timelines/"))
            .filter_map(|n| self.pkg.text(n))
            .flat_map(|t| xml::elements(&t).iter().filter_map(|e| e.attr("cache").map(|c| c.into_owned())).collect::<Vec<_>>())
            .collect();
        let mut gone: HashSet<String> = HashSet::new();
        for part in parts {
            let text = self.pkg.text(&part).unwrap_or_default();
            let elems = xml::elements(&text);
            let Some(root) = xml::root(&elems) else { continue };
            let name = root.attr("name").unwrap_or_default().into_owned();
            let table = elems.iter().find(|e| e.local() == "tableSlicerCache").and_then(|e| e.attr("tableId"));
            let pivots: Vec<Option<u32>> = elems.iter().filter(|e| e.local() == "pivotTable").map(|e| e.attr("tabId").and_then(|v| v.parse().ok())).collect();
            let alive = used.contains(&name)
                && table.is_none_or(|id| tables.contains(id.as_ref()))
                && (pivots.is_empty() || pivots.iter().any(|id| id.is_some_and(|id| sheet_ids.contains(&id))));
            if !alive {
                self.remove_part(&part);
                gone.insert(name);
            }
        }
        if gone.is_empty() {
            return;
        }
        let rels: Vec<Rel> = rels.into_iter().filter(|r| r.external || self.pkg.contains(&package::resolve_target(workbook, &r.target))).collect();
        self.pkg.set_rels(workbook, &rels);
        if let Some(text) = self.pkg.text(workbook) {
            self.pkg.set_text(workbook, without(&text, |e| {
                // Each one has also a name, with an error as its value.
                (matches!(e.local(), "slicerCache" | "timelineCacheRef") && e.attr("r:id").is_some_and(|id| !rels.iter().any(|r| r.id == id)))
                    || (e.local() == "definedName" && e.attr("name").is_some_and(|n| gone.contains(n.as_ref())))
            }));
        }
        // The slicers themselves, and the boxes that show them.
        let views: Vec<String> = self.pkg.names().filter(|n| n.starts_with("xl/slicers/") || n.starts_with("xl/timelines/")).filter(|n| n.ends_with(".xml")).map(str::to_string).collect();
        let mut names: HashSet<String> = HashSet::new();
        let mut empty: Vec<String> = Vec::new();
        for part in views {
            let text = self.pkg.text(&part).unwrap_or_default();
            let of_gone = |e: &xml::Elem<'_>| e.attr("cache").is_some_and(|c| gone.contains(c.as_ref()));
            names.extend(xml::elements(&text).iter().filter(|e| of_gone(e)).filter_map(|e| e.attr("name")).map(|n| n.into_owned()));
            let left = without(&text, of_gone);
            if xml::elements(&left).len() <= 1 {
                empty.push(part);
            } else {
                self.pkg.set_text(&part, left);
            }
        }
        let drawings: Vec<String> = self.pkg.names().filter(|n| n.starts_with("xl/drawings/") && n.ends_with(".xml")).map(str::to_string).collect();
        for part in drawings {
            let text = self.pkg.text(&part).unwrap_or_default();
            let new = without_objects(&text, |e| matches!(e.local(), "slicer" | "timeslicer") && e.attr("name").is_some_and(|n| names.contains(n.as_ref())));
            if new != text {
                self.pkg.set_text(&part, new);
            }
        }
        for part in &empty {
            self.remove_part(part);
        }
        for (_, sheet) in self.pkg.worksheets() {
            let (gone, kept): (Vec<Rel>, Vec<Rel>) = self.pkg.rels(&sheet).into_iter().partition(|r| !r.external && empty.contains(&package::resolve_target(&sheet, &r.target)));
            if gone.is_empty() {
                continue;
            }
            self.pkg.set_rels(&sheet, &kept);
            if let Some(text) = self.pkg.text(&sheet) {
                self.pkg.set_text(&sheet, without(&text, |e| matches!(e.local(), "slicer" | "timelineRef") && e.attr("r:id").is_some_and(|id| gone.iter().any(|r| r.id == id))));
            }
        }
    }
}

/// Excel makes it again; one that does not match the formulas is an error.
pub fn drop_calc_chain(pkg: &mut Package, ct: &mut ContentTypes, workbook: &str) {
    let (chain, rels): (Vec<Rel>, Vec<Rel>) = pkg.rels(workbook).into_iter().partition(|r| r.rel_type.ends_with("/calcChain"));
    if chain.is_empty() {
        return;
    }
    pkg.set_rels(workbook, &rels);
    for rel in chain {
        let part = package::resolve_target(workbook, &rel.target);
        pkg.remove(&part);
        ct.overrides.retain(|(p, _)| !p.eq_ignore_ascii_case(&part));
    }
}

/// `text` without the elements chosen, nor the lists and extensions that end up empty.
fn without(text: &str, choose: impl Fn(&xml::Elem<'_>) -> bool) -> String {
    let mut text = text.to_string();
    let mut first = true;
    loop {
        let elems = xml::elements(&text);
        let mut edits = Edits::default();
        for (i, e) in elems.iter().enumerate() {
            let list = matches!(e.local(), "definedNames" | "slicerCaches" | "timelineCacheRefs" | "slicerList" | "timelineRefs" | "ext" | "extLst");
            let empty = list && elems.get(i + 1).is_none_or(|n| n.depth <= e.depth) && e.inner(&text).trim().is_empty();
            if (first && choose(e)) || empty {
                edits.push(e.start, e.end, "");
            }
        }
        first = false;
        if edits.is_empty() {
            return text;
        }
        text = edits.apply(&text);
    }
}

/// A drawing without the anchors that hold an element chosen.
fn without_objects(text: &str, choose: impl Fn(&xml::Elem<'_>) -> bool) -> String {
    let elems = xml::elements(text);
    let mut edits = Edits::default();
    for anchor in elems.iter().filter(|e| e.depth == 1) {
        if elems.iter().any(|e| anchor.contains(e) && choose(e)) {
            edits.push(anchor.start, anchor.end, "");
        }
    }
    edits.apply(text)
}

fn without_slicers(text: &str) -> String {
    without_objects(text, |e| matches!(e.local(), "slicer" | "timeslicer"))
}

/// What a copy of a sheet does not take from the original.
fn clean_copy(text: &str) -> String {
    let elems = xml::elements_upto(text, 2);
    let mut edits = Edits::default();
    for e in &elems {
        let name = match e.local() {
            "sheetView" => "tabSelected",
            "sheetPr" => "codeName",
            _ => continue,
        };
        if e.attr(name).is_some() {
            edits.push(e.start, e.open_end, xml::remove_attr(&text[e.start..e.open_end], name));
        }
    }
    without(&edits.apply(text), |e| matches!(e.local(), "slicerList" | "timelineRefs"))
}

/// A sheet, drawing or VML part with its shapes in other blocks of numbers.
fn with_shape_numbers(text: &str, blocks: &HashMap<u32, u32>) -> String {
    let number = |id: u32| blocks.get(&(id / 1024)).map(|block| block * 1024 + id % 1024);
    let mut edits = Edits::default();
    for e in xml::elements(text) {
        let mut tag = text[e.start..e.open_end].to_string();
        for (name, value) in xml::attr_iter(e.attrs) {
            let new = if let Some(id) = value.strip_prefix("_x0000_s") {
                id.parse().ok().and_then(number).map(|id| format!("_x0000_s{id}"))
            } else if name == "shapeId" || (name == "id" && e.local() == "cNvPr") {
                value.parse().ok().and_then(number).map(|id| id.to_string())
            } else if name == "data" && e.local() == "idmap" {
                Some(value.split(',').filter_map(|b| blocks.get(&b.trim().parse().ok()?)).map(u32::to_string).collect::<Vec<_>>().join(","))
            } else {
                None
            };
            if let Some(new) = new {
                tag = xml::set_attr(&tag, name, &new);
            }
        }
        if tag != text[e.start..e.open_end] {
            edits.push(e.start, e.open_end, tag);
        }
    }
    edits.apply(text)
}

/// The same text with other GUIDs, the same ones for the same copy.
fn other_ids(text: &str, copy: u32) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('{') {
        let guid = rest.get(at..at + 38).filter(|g| g.ends_with('}') && g[1..37].chars().all(|c| c.is_ascii_hexdigit() || c == '-'));
        // People are the same ones.
        let person = rest[..at].ends_with("personId=\"") || rest[..at].ends_with("mentionpersonId=\"");
        match guid {
            Some(guid) if !person => {
                let head = u32::from_str_radix(&guid[1..9], 16).unwrap_or(0) ^ copy.wrapping_mul(0x9E37_79B1);
                out.push_str(&rest[..at]);
                out.push_str(&format!("{{{head:08X}{}", &guid[9..]));
                rest = &rest[at + 38..];
            }
            _ => {
                out.push_str(&rest[..at + 1]);
                rest = &rest[at + 1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// A worksheet part.
fn sheet(text: &str, rewriter: &Rewriter<'_>) -> Option<String> {
    let elems = xml::elements_upto(text, 1);
    let data = elems.iter().find(|e| e.local() == "sheetData")?;
    // The cells apart: everything else is small.
    let marker = "<sheetData/>";
    let around = format!("{}{marker}{}", &text[..data.start], &text[data.end..]);
    let mut new = rewriter.xml(&around);
    if rewriter.own.iter().any(|s| s.axis == Axis::Col) {
        let current = new.as_deref().unwrap_or(&around);
        let elems = xml::elements_upto(current, 1);
        if let Some(cols) = elems.iter().find(|e| e.local() == "cols") {
            if let Some(moved) = shift_cols(cols.text(current), rewriter.own) {
                new = Some(format!("{}{moved}{}", &current[..cols.start], &current[cols.end..]));
            }
        }
    }
    let cells = rewriter.sheet_data(data.inner(text));
    if new.is_none() && cells.is_none() {
        return None;
    }
    let around = new.unwrap_or(around);
    let at = around.find(marker)?;
    let mut out = String::with_capacity(text.len() + text.len() / 8);
    out.push_str(&around[..at]);
    match cells {
        Some(cells) if data.close_start != data.end => {
            out.push_str(&text[data.start..data.open_end]);
            out.push_str(&cells);
            out.push_str(&text[data.close_start..data.end]);
        }
        _ => out.push_str(data.text(text)),
    }
    out.push_str(&around[at + marker.len()..]);
    Some(out)
}

/// Where a table is after inserting and deleting.
pub struct TableShape {
    pub range: crate::engine::types::CellRange,
    pub header: bool,
    pub totals: bool,
    /// Which of the old columns stay, and where there are new ones.
    pub columns: Vec<Option<usize>>,
}

pub fn table_shape(range: crate::engine::types::CellRange, header: bool, totals: bool, log: &[Shift]) -> Option<TableShape> {
    let columns = (0..(range.c1 - range.c0 + 1) as usize).map(Some).collect();
    log.iter().try_fold(TableShape { range, header, totals, columns }, |shape, shift| shape.after(shift))
}

impl TableShape {
    fn after(mut self, shift: &Shift) -> Option<TableShape> {
        let old = self.range;
        match shift.part {
            Some(Part::Grown { table, rows, cols, .. }) if table == old => {
                self.range.r1 += rows;
                self.range.c1 += cols;
                self.columns.extend((0..cols).map(|_| None));
                return Some(self);
            }
            // Cells that move on their own do not take the table with them.
            Some(_) => return Some(self),
            None => {}
        }
        let log = std::slice::from_ref(shift);
        self.range = super::refs::shift_range(old, log)?;
        if shift.axis == Axis::Row {
            let kept = |row: u32| super::refs::shift_cell(row, 0, log).is_some();
            self.header &= kept(old.r0);
            self.totals &= kept(old.r1);
            // A table has at least one row of data.
            self.range.r1 = self.range.r1.max(self.range.r0 + u32::from(self.header) + u32::from(self.totals));
        } else if !shift.insert {
            let mut position = old.c0;
            self.columns.retain(|_| {
                let gone = position >= shift.index && position < shift.index + shift.count;
                position += 1;
                !gone
            });
        } else if shift.index > old.c0 && shift.index <= old.c1 {
            let at = (shift.index - old.c0) as usize;
            self.columns.splice(at..at, (0..shift.count).map(|_| None));
        }
        Some(self)
    }
}

/// A table part, or `None` when none of its cells is left.
fn table(text: &str, rewriter: &Rewriter<'_>) -> Option<String> {
    let elems = xml::elements(text);
    let root = xml::root(&elems)?;
    let range = root.attr("ref").and_then(|r| a1::parse_range(&r))?;
    let number = |name: &str, default: u32| root.attr(name).and_then(|v| v.parse::<u32>().ok()).unwrap_or(default);
    let (header, totals) = (number("headerRowCount", 1), number("totalsRowCount", 0));
    let TableShape { range: now, header: has_header, totals: has_totals, columns } = table_shape(range, header > 0, totals > 0, rewriter.own)?;
    let (new_header, new_totals) = (u32::from(has_header), u32::from(has_totals));

    let mut new = rewriter.xml(text).unwrap_or_else(|| text.to_string());
    let calculated = |elems: &[xml::Elem<'_>]| elems.iter().filter(|e| e.local() == "calculatedColumnFormula").map(|e| (e.open_end, e.close_start)).collect::<Vec<_>>();
    let (was, is) = (calculated(&elems), calculated(&xml::elements(&new)));
    if !rewriter.own.is_empty() && was.len() == is.len() {
        let before = (range.r0 + header, range.r1.saturating_sub(totals));
        let mut formulas = Edits::default();
        for ((from, to), (start, end)) in was.into_iter().zip(is) {
            let formula = super::refs::move_calculated(&xml::unescape(&text[from..to]), before, now.r0 + new_header, rewriter.own, |f| rewriter.formula(f));
            formulas.push(start, end, xml::escape(&formula).into_owned());
        }
        new = formulas.apply(&new);
    }
    let elems = xml::elements(&new);
    let root = xml::root(&elems)?;
    let mut edits = Edits::default();
    let mut tag = xml::set_attr(&new[root.start..root.open_end], "ref", &a1::format_range(now));
    if new_header != header {
        tag = xml::set_attr(&tag, "headerRowCount", "0");
    }
    if new_totals != totals {
        tag = xml::remove_attr(&tag, "totalsRowCount");
    }
    if tag != new[root.start..root.open_end] {
        edits.push(root.start, root.open_end, tag);
    }
    if let Some(filter) = elems.iter().find(|e| e.local() == "autoFilter" && e.depth == 1) {
        if new_header == 0 {
            edits.push(filter.start, filter.end, "");
        } else {
            let area = crate::engine::types::CellRange { r1: now.r1 - new_totals, ..now };
            edits.push(filter.start, filter.open_end, xml::set_attr(&new[filter.start..filter.open_end], "ref", &a1::format_range(area)));
        }
    }
    let list = elems.iter().find(|e| e.local() == "tableColumns")?;
    let old: Vec<&xml::Elem<'_>> = xml::children(&elems, list).collect();
    let unchanged = columns.len() == old.len() && columns.iter().enumerate().all(|(i, c)| *c == Some(i));
    if !unchanged {
        let mut names: HashSet<String> = old.iter().filter_map(|c| c.attr("name")).map(|n| n.to_lowercase()).collect();
        let mut id = old.iter().filter_map(|c| c.attr("id")?.parse::<u32>().ok()).max().unwrap_or(0);
        let mut inner = String::new();
        for column in &columns {
            match column.and_then(|i| old.get(i)) {
                Some(e) => inner.push_str(e.text(&new)),
                None => {
                    id += 1;
                    let name = (1..).map(|n| format!("Columna{n}")).find(|n| !names.contains(&n.to_lowercase())).unwrap_or_default();
                    names.insert(name.to_lowercase());
                    let prefix = list.prefix().map(|p| format!("{p}:")).unwrap_or_default();
                    inner.push_str(&format!(r#"<{prefix}tableColumn id="{id}" name="{name}"/>"#));
                }
            }
        }
        let tag = xml::set_attr(&new[list.start..list.open_end], "count", &columns.len().to_string());
        edits.push(list.start, list.end, format!("{tag}{inner}</{}>", list.name));
    }
    Some(edits.apply(&new))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_of_a_copy_have_their_own_numbers() {
        let blocks = HashMap::from([(1, 4)]);
        assert_eq!(
            with_shape_numbers(r##"<xml><o:idmap v:ext="edit" data="1"/><v:shape id="_x0000_s1025" type="#_x0000_t201"/></xml>"##, &blocks),
            r##"<xml><o:idmap v:ext="edit" data="4"/><v:shape id="_x0000_s4097" type="#_x0000_t201"/></xml>"##
        );
        assert_eq!(with_shape_numbers(r#"<control shapeId="1026" r:id="rId1"/>"#, &blocks), r#"<control shapeId="4098" r:id="rId1"/>"#);
        let drawing = r#"<d><xdr:cNvPr id="2" name="a"/><xdr:cNvPr id="1025" name="b"><a14:compatExt spid="_x0000_s1025"/></xdr:cNvPr></d>"#;
        assert_eq!(with_shape_numbers(drawing, &blocks), drawing.replace("1025", "4097"));
    }
}
