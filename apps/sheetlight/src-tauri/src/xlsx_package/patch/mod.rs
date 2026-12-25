//! Saving over the original file.
//!
//! The engine models a part of what a workbook can hold, so writing the workbook from the engine
//! loses the rest. Here the original package is the starting point instead:
//!
//! 1. `structure::apply` repeats on it the changes to whole sheets, rows and columns.
//! 2. The engine loads the result, the *baseline*, exactly as it loaded the file, and compares it
//!    with the document (`engine::workbook::save`). What they have different is what was edited.
//! 3. `write` puts those differences, and nothing else, in the XML.
//!
//! Whatever Sheetlight does not know is in neither side of the comparison, and stays as it was.

pub mod cells;
pub mod copied;
mod grid;
pub(crate) mod refs;
pub mod rewrite;
pub mod sheet;
pub mod structure;
pub mod styles;

use std::collections::{BTreeMap, HashMap, HashSet};

use ironcalc_base::types::{Color, Link};

use crate::engine::types::{CellRange, EngineResult, FidelityFeature};

use super::package::{self, ContentTypes, Package, Rel, CONTENT_TYPES};
use super::{a1, xml};
use cells::{CellChange, CellWriter, ColChange, Content, RowChange};
use rewrite::Edits;
use sheet::{ChartChange, Filter, SheetParts};

pub use refs::Shift;

const REL_BASE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT_STRINGS: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml";
const CT_METADATA: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml";
const METADATA: &str = include_str!("metadata.xml");

/// What is different in a sheet.
#[derive(Debug, Default)]
pub struct SheetChanges {
    pub name: String,
    pub cells: BTreeMap<(u32, u32), CellChange>,
    pub rows: BTreeMap<u32, RowChange>,
    /// `(first, last, change)`.
    pub cols: Vec<(u32, u32, ColChange)>,
    pub merges: Option<Vec<CellRange>>,
    pub frozen: Option<(u32, u32)>,
    pub grid_lines: Option<bool>,
    pub tab_color: Option<Color>,
    /// `visible`, `hidden` or `veryHidden`.
    pub state: Option<String>,
    pub links: Vec<((u32, u32), Option<Link>)>,
    pub notes: Vec<((u32, u32), sheet::NoteChange)>,
    /// `Some(None)` removes the filter.
    pub filter: Option<Option<Filter>>,
    /// The same for its tables, by their part.
    pub table_filters: Vec<(String, Option<Filter>)>,
    pub charts: Vec<ChartChange>,
    pub tables: Vec<TableRename>,
}

impl SheetChanges {
    fn touches_sheet(&self) -> bool {
        !self.cells.is_empty() || !self.rows.is_empty() || !self.cols.is_empty() || self.merges.is_some() || self.frozen.is_some() || self.grid_lines.is_some() || self.tab_color.is_some()
    }
}

#[derive(Debug, Default)]
pub struct WorkbookChanges {
    pub sheets: Vec<SheetChanges>,
    /// The sheet in front, when it is another one.
    pub active: Option<usize>,
    /// Strings that go after the ones the file has.
    pub strings: Vec<String>,
    /// `styles.xml` with new formats.
    pub styles: Option<String>,
    /// Formulas moved, so Excel has to work them out again.
    pub recalculate: bool,
}

/// Header cells and column names of a table, which have to say the same, and its row of totals.
#[derive(Debug, Clone)]
pub struct TableHeader {
    pub part: String,
    pub name: String,
    /// `None` for a table without headers.
    pub row: Option<u32>,
    pub totals: Option<u32>,
    pub first_col: u32,
    pub columns: Vec<String>,
    /// The formulas of the calculated columns.
    pub calculated: Vec<Option<String>>,
}

#[derive(Debug, Clone)]
pub struct TableRename {
    pub part: String,
    pub table: String,
    /// `(old, new)` column names.
    pub columns: Vec<(String, String)>,
    /// What the total of a column says now, by its position.
    pub totals: Vec<(usize, Total)>,
}

/// The total of a column. Excel does not open a file where it is not what the cell holds.
#[derive(Debug, Clone, PartialEq)]
pub enum Total {
    Nothing,
    Label(String),
    /// `sum`, `average`… The formula of the cell is the one Excel would write for it.
    Function(&'static str),
    Formula(String, bool),
}

/// The tables of a sheet.
pub fn table_headers(pkg: &Package, path: &str) -> Vec<TableHeader> {
    let mut out = Vec::new();
    for rel in pkg.rels(path).iter().filter(|r| r.rel_type.ends_with("/table") && !r.external) {
        let part = package::resolve_target(path, &rel.target);
        let Some(text) = pkg.text(&part) else { continue };
        let elems = xml::elements(&text);
        let Some(root) = xml::root(&elems) else { continue };
        let header = root.attr("headerRowCount").as_deref() != Some("0");
        let totals = root.attr("totalsRowCount").is_some_and(|n| n != "0");
        let (Some(range), Some(name)) = (root.attr("ref").and_then(|r| a1::parse_range(&r)), root.attr("displayName")) else { continue };
        let columns = elems.iter().filter(|e| e.local() == "tableColumn").map(|e| unescape_name(&e.attr("name").unwrap_or_default())).collect();
        let calculated = elems.iter().filter(|e| e.local() == "tableColumn").map(|e| {
            let formula = xml::children(&elems, e).find(|c| c.local() == "calculatedColumnFormula")?;
            // A formula of arrays is not the same one in each row.
            formula.attr("array").is_none().then(|| format!("={}", xml::unescape(formula.inner(&text))))
        });
        let calculated = calculated.collect();
        out.push(TableHeader { part, name: name.into_owned(), row: header.then_some(range.r0), totals: totals.then_some(range.r1), first_col: range.c0, columns, calculated });
    }
    out
}

/// Line breaks in the names of columns are written `_x000a_`.
fn unescape_name(name: &str) -> String {
    name.replace("_x000a_", "\n").replace("_x000A_", "\n").replace("_x000d_", "\r").replace("_x000D_", "\r")
}

fn escape_name(name: &str) -> String {
    name.replace('\r', "_x000d_").replace('\n', "_x000a_")
}

/// How many strings the file has, and which of them hold more than text.
pub fn shared_strings(pkg: &Package) -> (usize, HashSet<usize>) {
    let Some(text) = pkg.text("xl/sharedStrings.xml") else { return (0, HashSet::new()) };
    let mut count = 0;
    let mut rich = HashSet::new();
    for e in xml::elements_upto(&text, 1).iter().filter(|e| e.local() == "si") {
        if memchr::memmem::find(e.inner(&text).as_bytes(), b"rPr").is_some() || memchr::memmem::find(e.inner(&text).as_bytes(), b"rPh").is_some() {
            rich.insert(count);
        }
        count += 1;
    }
    (count, rich)
}

/// The formula of every data table (`{=TABLA(…)}`) taken out, for an engine that does not have
/// them: their results stay as values. `None` when there are none.
pub fn without_data_tables(pkg: &Package) -> Option<Package> {
    let mut out: Option<Package> = None;
    for (_, path) in pkg.worksheets() {
        let Some(data) = pkg.get(&path) else { continue };
        if memchr::memmem::find(data, b"dataTable").is_none() {
            continue;
        }
        let text = pkg.text(&path).unwrap_or_default();
        let mut new = String::with_capacity(text.len());
        let mut rest = text.as_str();
        while let Some(at) = rest.find("t=\"dataTable\"") {
            let start = rest[..at].rfind('<').unwrap_or(at);
            let tail = &rest[start..];
            let tag = tail.find('>').map_or(tail.len(), |p| p + 1);
            let end = if tail[..tag].ends_with("/>") { tag } else { tail.find("f>").map_or(tag, |p| p + 2) };
            new.push_str(&rest[..start]);
            rest = &tail[end..];
        }
        new.push_str(rest);
        if new != text {
            out.get_or_insert_with(|| pkg.clone()).set_text(&path, new);
        }
    }
    out
}

/// Whether dates count from 1904.
pub fn dates_from_1904(pkg: &Package) -> bool {
    pkg.text(&pkg.workbook_path())
        .is_some_and(|t| xml::elements_upto(&t, 1).iter().any(|e| e.local() == "workbookPr" && matches!(e.attr("date1904").as_deref(), Some("1" | "true"))))
}

/// Writes the changes. Returns what could not be.
pub fn write(pkg: &mut Package, paths: &[String], changes: &WorkbookChanges) -> EngineResult<Vec<FidelityFeature>> {
    let workbook = pkg.workbook_path();
    let mut ct = pkg.content_types();
    let types_before = ct.write();
    let mut lost = Vec::new();

    let edits_formulas = changes.recalculate || changes.sheets.iter().any(|s| s.cells.values().any(|c| c.remove || c.content.is_some()));
    let dynamic = changes.sheets.iter().any(|s| s.cells.values().any(|c| matches!(&c.content, Some(Content::Formula(f, _)) if f.array.is_some_and(|a| a.1))));
    let dynamic = if dynamic { Some(dynamic_metadata(pkg, &mut ct, &workbook)) } else { None };
    add_strings(pkg, &mut ct, &workbook, &changes.strings);
    if let Some(styles) = &changes.styles {
        pkg.set_text("xl/styles.xml", styles.clone());
    }

    for (at, (path, sheet)) in paths.iter().zip(&changes.sheets).enumerate() {
        let selected = changes.active.map(|active| active == at);
        let other_parts = !sheet.links.is_empty() || !sheet.notes.is_empty() || sheet.filter.is_some() || !sheet.table_filters.is_empty() || !sheet.charts.is_empty();
        if !sheet.touches_sheet() && !other_parts && selected.is_none() {
            continue;
        }
        for (part, filter) in &sheet.table_filters {
            set_table_filter(pkg, part, filter.as_ref());
        }
        let Some(before) = pkg.text(path) else { continue };
        let mut text = if sheet.touches_sheet() { write_cells(&before, sheet, dynamic) } else { before.clone() };
        if sheet.frozen.is_some() || sheet.grid_lines.is_some() || selected.is_some() {
            text = sheet::set_view(&text, sheet.frozen, sheet.grid_lines, selected);
        }
        if let Some(color) = &sheet.tab_color {
            text = sheet::set_tab_color(&text, color);
        }
        if let Some(merges) = &sheet.merges {
            text = sheet::set_merges(&text, merges);
        }
        let mut rels = pkg.rels(path);
        let rels_before = rels.clone();
        if !sheet.links.is_empty() {
            text = sheet::set_links(&text, &mut rels, &sheet.links);
        }
        if let Some(filter) = &sheet.filter {
            text = set_filter(pkg, path, &rels, text, filter.as_ref(), &mut lost);
        }
        let mut parts = SheetParts { pkg, ct: &mut ct, path, rels: &mut rels };
        if !sheet.notes.is_empty() {
            text = parts.set_notes(text, &sheet.notes);
        }
        if !sheet.charts.is_empty() {
            let (new, failed) = parts.set_charts(text, &sheet.name, &sheet.charts)?;
            text = new;
            if failed {
                lost.push(FidelityFeature::Charts);
            }
        }
        if rels != rels_before {
            pkg.set_rels(path, &rels);
        }
        if text != before {
            pkg.set_text(path, text);
        }
    }
    for sheet in &changes.sheets {
        for table in &sheet.tables {
            if !table.totals.is_empty() {
                set_totals(pkg, table);
            }
            if !table.columns.is_empty() {
                rename_columns(pkg, table);
            }
        }
    }
    write_workbook(pkg, &workbook, paths, changes, edits_formulas);
    if edits_formulas {
        structure::drop_calc_chain(pkg, &mut ct, &workbook);
    }
    let types = ct.write();
    if types != types_before {
        pkg.set_text(CONTENT_TYPES, types);
    }
    Ok(lost)
}

/// The sheet with its cells, rows and columns.
fn write_cells(text: &str, sheet: &SheetChanges, dynamic: Option<u32>) -> String {
    let p = sheet::prefix_of(text);
    let elems = xml::elements_upto(text, 1);
    let Some(data) = elems.iter().find(|e| e.local() == "sheetData") else { return text.to_string() };
    let mut out = String::with_capacity(text.len() + sheet.cells.len() * 32);
    let inner = if sheet.cells.is_empty() && sheet.rows.is_empty() {
        data.inner(text).to_string()
    } else {
        CellWriter { changes: &sheet.cells, rows: &sheet.rows, dynamic }.sheet_data(data.inner(text), &p)
    };
    let mut head = text[..data.start].to_string();
    if let Some(dimension) = elems.iter().find(|e| e.local() == "dimension") {
        let used = sheet.cells.iter().filter(|(_, c)| !c.remove).map(|((r, c), _)| CellRange { r0: *r, c0: *c, r1: *r, c1: *c });
        let old = dimension.attr("ref").and_then(|r| a1::parse_range(&r));
        // `A1` alone is also the dimension of an empty sheet.
        let old = old.filter(|r| !data.inner(text).trim().is_empty() || (r.r0, r.c0, r.r1, r.c1) != (0, 0, 0, 0));
        let all = old.into_iter().chain(used).reduce(|a, b| CellRange { r0: a.r0.min(b.r0), c0: a.c0.min(b.c0), r1: a.r1.max(b.r1), c1: a.c1.max(b.c1) });
        if let Some(all) = all.filter(|a| Some(*a) != old) {
            head.replace_range(dimension.start..dimension.open_end, &xml::set_attr(&text[dimension.start..dimension.open_end], "ref", &a1::format_range(all)));
        }
    }
    out.push_str(&head);
    let open = text[data.start..data.open_end].trim_end_matches('>').trim_end_matches('/').trim_end();
    if inner.is_empty() {
        out.push_str(&format!("{open}/>"));
    } else {
        out.push_str(&format!("{open}>{inner}</{}>", data.name));
    }
    out.push_str(&text[data.end..]);
    if !sheet.cols.is_empty() {
        let old = sheet::child(&out, "cols");
        let width = sheet::child(&out, "sheetFormatPr").and_then(|t| xml::elements(&t).first().and_then(|e| e.attr("defaultColWidth")?.parse::<f64>().ok())).unwrap_or(9.140625);
        out = cells::set_child(&out, "cols", &cells::cols(old.as_deref(), &sheet.cols, &p, width));
    }
    out
}

/// Writes the filter of a table, or removes it with its buttons.
fn set_table_filter(pkg: &mut Package, part: &str, filter: Option<&Filter>) {
    let Some(table) = pkg.text(part) else { return };
    let elems = xml::elements_upto(&table, 1);
    let Some(root) = xml::root(&elems) else { return };
    let old = xml::children(&elems, &root).find(|e| e.local() == "autoFilter");
    let new = filter.map_or(String::new(), |f| sheet::filter_xml(old.map(|e| e.text(&table)), f, &sheet::prefix_of(&table)));
    let at = old.map_or((root.open_end, root.open_end), |e| (e.start, e.end));
    let mut edits = Edits::default();
    edits.push(at.0, at.1, new);
    pkg.set_text(part, edits.apply(&table));
}

/// The filter goes in the sheet, or in the table it is over.
fn set_filter(pkg: &mut Package, path: &str, rels: &[Rel], text: String, filter: Option<&Filter>, lost: &mut Vec<FidelityFeature>) -> String {
    let p = sheet::prefix_of(&text);
    let mut on_table = false;
    if let Some(filter) = filter {
        for rel in rels.iter().filter(|r| r.rel_type.ends_with("/table") && !r.external) {
            let part = package::resolve_target(path, &rel.target);
            let Some(table) = pkg.text(&part) else { continue };
            let elems = xml::elements_upto(&table, 1);
            let Some(root) = xml::root(&elems) else { continue };
            let Some(range) = root.attr("ref").and_then(|r| a1::parse_range(&r)) else { continue };
            let f = filter.range;
            if f.r1 < range.r0 || range.r1 < f.r0 || f.c1 < range.c0 || range.c1 < f.c0 {
                continue;
            }
            // Excel repairs a sheet with a filter over a table.
            on_table = true;
            if (f.r0, f.c0, f.c1) != (range.r0, range.c0, range.c1) || root.attr("headerRowCount").as_deref() == Some("0") {
                lost.push(FidelityFeature::AutoFilter);
                continue;
            }
            let totals = root.attr("totalsRowCount").and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
            let area = Filter { range: CellRange { r1: range.r1 - totals, ..range }, columns: filter.columns.clone() };
            set_table_filter(pkg, &part, Some(&area));
        }
    }
    let new = match filter {
        Some(filter) if !on_table => sheet::filter_xml(sheet::child(&text, "autoFilter").as_deref(), filter, &p),
        _ => String::new(),
    };
    cells::set_child(&text, "autoFilter", &new)
}

/// Adds strings after the ones there are.
fn add_strings(pkg: &mut Package, ct: &mut ContentTypes, workbook: &str, strings: &[String]) {
    if strings.is_empty() {
        return;
    }
    const PART: &str = "xl/sharedStrings.xml";
    let text = pkg.text(PART).unwrap_or_else(|| {
        ct.ensure(PART, CT_STRINGS, false);
        let mut rels = pkg.rels(workbook);
        rels.push(Rel { id: package::next_rel_id(&rels), rel_type: format!("{REL_BASE}/sharedStrings"), target: package::relative_target(workbook, PART), external: false });
        pkg.set_rels(workbook, &rels);
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<sst xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"></sst>".to_string()
    });
    let p = sheet::prefix_of(&text);
    let elems = xml::elements_upto(&text, 1);
    let Some(root) = xml::root(&elems) else { return };
    let new: String = strings.iter().map(|s| cells::shared_string(s, &p)).collect();
    let mut tag = text[root.start..root.open_end].to_string();
    for name in ["count", "uniqueCount"] {
        if let Some(count) = root.attr(name).and_then(|v| v.parse::<usize>().ok()) {
            tag = xml::set_attr(&tag, name, &(count + strings.len()).to_string());
        }
    }
    let last = elems.iter().rfind(|e| e.local() == "si").map(|e| e.end);
    let mut edits = Edits::default();
    if root.close_start == root.end {
        edits.push(root.start, root.end, format!("{}>{new}</{}>", tag.trim_end_matches('>').trim_end_matches('/').trim_end(), root.name));
    } else {
        edits.push(root.start, root.open_end, tag);
        let at = last.unwrap_or(root.open_end);
        edits.push(at, at, new);
    }
    pkg.set_text(PART, edits.apply(&text));
}

/// `cm` of a dynamic array: the entry of the metadata that says so, added when it is missing.
fn dynamic_metadata(pkg: &mut Package, ct: &mut ContentTypes, workbook: &str) -> u32 {
    let mut rels = pkg.rels(workbook);
    let part = rels.iter().find(|r| r.rel_type.ends_with("/sheetMetadata")).map(|r| package::resolve_target(workbook, &r.target)).filter(|p| pkg.contains(p));
    let Some(part) = part else {
        const PART: &str = "xl/metadata.xml";
        pkg.set_text(PART, METADATA.to_string());
        ct.ensure(PART, CT_METADATA, false);
        rels.push(Rel { id: package::next_rel_id(&rels), rel_type: format!("{REL_BASE}/sheetMetadata"), target: package::relative_target(workbook, PART), external: false });
        pkg.set_rels(workbook, &rels);
        return 1;
    };
    let text = pkg.text(&part).unwrap_or_default();
    let elems = xml::elements(&text);
    let kind = elems.iter().filter(|e| e.local() == "metadataType").position(|e| e.attr("name").as_deref() == Some("XLDAPR")).map(|i| (i + 1).to_string());
    let list = elems.iter().find(|e| e.local() == "cellMetadata");
    if let (Some(kind), Some(list)) = (&kind, list) {
        let entry = xml::children(&elems, list).position(|bk| xml::descendants(&elems, bk, "rc").any(|rc| rc.attr("t").as_deref() == Some(kind.as_str())));
        if let Some(entry) = entry {
            return entry as u32 + 1;
        }
    }
    // The file has metadata of other kinds only (images in cells, data types).
    let Some(root) = xml::root(&elems) else { return 1 };
    let ours = xml::elements(METADATA);
    let piece = |name: &str| ours.iter().find(|e| e.local() == name).map(|e| e.text(METADATA)).unwrap_or_default();
    let mut edits = Edits::default();
    let types = elems.iter().filter(|e| e.local() == "metadataType").count();
    if let Some(list) = elems.iter().find(|e| e.local() == "metadataTypes") {
        edits.push(list.start, list.open_end, xml::set_attr(&text[list.start..list.open_end], "count", &(types + 1).to_string()));
        edits.push(list.close_start, list.close_start, piece("metadataType"));
        let after = elems.iter().filter(|e| e.local() == "futureMetadata").map(|e| e.end).chain([list.end]).max().unwrap_or(list.end);
        edits.push(after, after, piece("futureMetadata").replacen("<futureMetadata", "<futureMetadata xmlns:xda=\"http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray\"", 1));
    }
    let entry = format!("<bk><rc t=\"{}\" v=\"0\"/></bk>", types + 1);
    let index = match list {
        Some(list) => {
            let count = xml::children(&elems, list).count();
            edits.push(list.start, list.open_end, xml::set_attr(&text[list.start..list.open_end], "count", &(count + 1).to_string()));
            edits.push(list.close_start, list.close_start, entry);
            count as u32 + 1
        }
        None => {
            let at = elems.iter().find(|e| matches!(e.local(), "valueMetadata" | "extLst") && e.depth == 1).map_or(root.close_start, |e| e.start);
            edits.push(at, at, format!("<cellMetadata count=\"1\">{entry}</cellMetadata>"));
            1
        }
    };
    pkg.set_text(&part, edits.apply(&text));
    index
}

/// Changes the name of columns of a table where the table says it and in every formula.
fn set_totals(pkg: &mut Package, table: &TableRename) {
    let Some(text) = pkg.text(&table.part) else { return };
    let elems = xml::elements(&text);
    let mut edits = Edits::default();
    for (index, e) in elems.iter().filter(|e| e.local() == "tableColumn").enumerate() {
        let Some((_, total)) = table.totals.iter().find(|(i, _)| *i == index) else { continue };
        let mut tag = text[e.start..e.open_end].to_string();
        for name in ["totalsRowLabel", "totalsRowFunction"] {
            tag = xml::remove_attr(&tag, name);
        }
        let mut formula = String::new();
        match total {
            Total::Nothing => {}
            Total::Label(label) => tag = xml::set_attr(&tag, "totalsRowLabel", &escape_name(label)),
            Total::Function(name) => tag = xml::set_attr(&tag, "totalsRowFunction", name),
            Total::Formula(text, array) => {
                tag = xml::set_attr(&tag, "totalsRowFunction", "custom");
                let p = e.prefix().map(|p| format!("{p}:")).unwrap_or_default();
                let array = if *array { r#" array="1""# } else { "" };
                formula = format!("<{p}totalsRowFormula{array}>{}</{p}totalsRowFormula>", xml::escape(text));
            }
        }
        // `calculatedColumnFormula`, `totalsRowFormula`, and then the rest.
        let children: Vec<&xml::Elem<'_>> = xml::children(&elems, e).collect();
        let part = |own: bool| -> String {
            let kept = children.iter().filter(|c| c.local() != "totalsRowFormula" && (c.local() == "calculatedColumnFormula") == own);
            kept.map(|c| c.text(&text)).collect()
        };
        let inner = format!("{}{formula}{}", part(true), part(false));
        let open = tag.trim_end_matches('>').trim_end_matches('/').trim_end();
        let new = if inner.is_empty() { format!("{open}/>") } else { format!("{open}>{inner}</{}>", e.name) };
        edits.push(e.start, e.end, new);
    }
    pkg.set_text(&table.part, edits.apply(&text));
}

fn rename_columns(pkg: &mut Package, table: &TableRename) {
    let new_name = |old: &str| table.columns.iter().find(|(o, _)| o == old).map(|(_, n)| n.clone());
    if let Some(text) = pkg.text(&table.part) {
        let mut edits = Edits::default();
        for e in xml::elements(&text).iter().filter(|e| e.local() == "tableColumn") {
            let old = unescape_name(&e.attr("name").unwrap_or_default());
            if let Some(new) = new_name(&old) {
                edits.push(e.start, e.open_end, xml::set_attr(&text[e.start..e.open_end], "name", &escape_name(&new)));
            }
        }
        pkg.set_text(&table.part, edits.apply(&text));
    }
    let group = |columns: &str| -> String {
        let mut out = String::with_capacity(columns.len());
        // The innermost groups are names, with `'` before the special characters.
        let mut name: Option<String> = None;
        let mut chars = columns.chars();
        while let Some(c) = chars.next() {
            match (c, &mut name) {
                ('[', inner) => {
                    if let Some(outer) = inner.take() {
                        out.push_str(&outer);
                    }
                    *inner = Some("[".to_string());
                }
                (']', inner) => {
                    if let Some(text) = inner.take() {
                        let bare: String = {
                            let mut plain = String::new();
                            let mut it = text[1..].chars();
                            while let Some(c) = it.next() {
                                plain.push(if c == '\'' { it.next().unwrap_or('\'') } else { c });
                            }
                            plain
                        };
                        match new_name(&bare) {
                            Some(new) => {
                                out.push('[');
                                for c in new.chars() {
                                    if matches!(c, '[' | ']' | '#' | '\'' | '@') {
                                        out.push('\'');
                                    }
                                    out.push(c);
                                }
                            }
                            None => out.push_str(&text),
                        }
                    }
                    out.push(']');
                }
                ('\'', Some(inner)) => {
                    inner.push('\'');
                    inner.extend(chars.next());
                }
                (c, Some(inner)) => inner.push(c),
                (c, None) => out.push(c),
            }
        }
        out.push_str(&name.unwrap_or_default());
        out
    };
    let mention = format!("{}[", table.table);
    let parts: Vec<String> = pkg.names().filter(|n| n.starts_with("xl/") && n.ends_with(".xml")).map(str::to_string).collect();
    for part in parts {
        if !pkg.get(&part).is_some_and(|data| memchr::memmem::find(data, mention.as_bytes()).is_some()) {
            continue;
        }
        let text = pkg.text(&part).unwrap_or_default();
        let mut edits = Edits::default();
        for e in xml::elements(&text).iter().filter(|e| rewrite::is_formula(e, &text)) {
            let formula = xml::unescape(e.inner(&text));
            let new = refs::rewrite_tables(&formula, |name, columns| {
                let new = group(columns);
                (name.eq_ignore_ascii_case(&table.table) && new != columns).then(|| (name.to_string(), new))
            });
            if let Some(new) = new {
                edits.push(e.open_end, e.close_start, xml::escape(&new));
            }
        }
        if !edits.is_empty() {
            pkg.set_text(&part, edits.apply(&text));
        }
    }
}

/// Visibility, the sheet in front, the names of the filters and the order to calculate on opening.
fn write_workbook(pkg: &mut Package, path: &str, paths: &[String], changes: &WorkbookChanges, recalculate: bool) {
    let filters: HashMap<usize, Option<CellRange>> = paths
        .iter()
        .zip(&changes.sheets)
        .enumerate()
        .filter_map(|(i, (part, s))| {
            s.filter.as_ref()?;
            // The one that was written: over a table there is none.
            let range = pkg.text(part).and_then(|t| sheet::child(&t, "autoFilter")).and_then(|t| xml::elements(&t).first().and_then(|e| e.attr("ref"))?.parse_range());
            Some((i, range))
        })
        .collect();
    let states: HashMap<usize, &String> = changes.sheets.iter().enumerate().filter_map(|(i, s)| Some((i, s.state.as_ref()?))).collect();
    if filters.is_empty() && states.is_empty() && changes.active.is_none() && !recalculate {
        return;
    }
    let Some(text) = pkg.text(path) else { return };
    let rels = pkg.rels(path);
    let elems = xml::elements(&text);
    let p = sheet::prefix_of(&text);
    let mut edits = Edits::default();
    let sheets: Vec<&xml::Elem<'_>> = elems.iter().filter(|e| e.local() == "sheet" && e.depth == 2).collect();
    // Position among all the sheets, chart sheets too.
    let position = |i: usize| {
        let part = paths.get(i)?;
        sheets.iter().position(|e| {
            let id = e.attr("r:id").unwrap_or_default();
            rels.iter().any(|r| r.id == id && package::resolve_target(path, &r.target) == *part)
        })
    };
    for (i, state) in &states {
        let Some(e) = position(*i).and_then(|at| sheets.get(at)) else { continue };
        let tag = &text[e.start..e.open_end];
        edits.push(e.start, e.open_end, if state.as_str() == "visible" { xml::remove_attr(tag, "state") } else { xml::set_attr(tag, "state", state) });
    }
    if let Some(at) = changes.active.and_then(position) {
        match elems.iter().find(|e| e.local() == "workbookView") {
            Some(view) => {
                let tag = xml::set_attr(&text[view.start..view.open_end], "activeTab", &at.to_string());
                edits.push(view.start, view.open_end, tag);
            }
            None => {
                if let Some(list) = elems.iter().find(|e| e.local() == "sheets") {
                    edits.push(list.start, list.start, format!("<{p}bookViews><{p}workbookView activeTab=\"{at}\"/></{p}bookViews>"));
                }
            }
        }
    }

    // Excel keeps the range of each filter in a hidden name too.
    let names = elems.iter().find(|e| e.local() == "definedNames");
    let mut added = String::new();
    let mut gone = HashSet::new();
    for (i, range) in &filters {
        let Some(at) = position(*i) else { continue };
        let at = at.to_string();
        let old = elems.iter().find(|e| e.local() == "definedName" && e.attr("name").is_some_and(|n| n.eq_ignore_ascii_case("_xlnm._FilterDatabase")) && e.attr("localSheetId").as_deref() == Some(at.as_str()));
        let formula = range.map(|r| {
            let name = changes.sheets.get(*i).map_or("", |s| s.name.as_str());
            let corner = |row: u32, col: u32| format!("${}${}", a1::column_name(col), row + 1);
            xml::escape(&format!("{}{}:{}", refs::sheet_prefix(name), corner(r.r0, r.c0), corner(r.r1, r.c1))).into_owned()
        });
        match (old, formula) {
            (Some(e), Some(formula)) => edits.push(e.open_end, e.close_start, formula),
            (Some(e), None) => {
                gone.insert(e.start);
                edits.push(e.start, e.end, "");
            }
            (None, Some(formula)) => added.push_str(&format!("<{p}definedName name=\"_xlnm._FilterDatabase\" localSheetId=\"{at}\" hidden=\"1\">{formula}</{p}definedName>")),
            (None, None) => {}
        }
    }
    let after_names = elems.iter().filter(|e| e.depth == 1 && matches!(e.local(), "sheets" | "functionGroups" | "externalReferences" | "definedNames")).map(|e| e.end).max();
    match names {
        Some(list) if !gone.is_empty() && added.is_empty() && xml::children(&elems, list).all(|e| gone.contains(&e.start)) => {
            edits = edits.outside(list.start, list.end);
            edits.push(list.start, list.end, "");
        }
        Some(list) if !added.is_empty() => edits.push(list.open_end, list.open_end, added),
        None if !added.is_empty() => {
            if let Some(at) = after_names {
                edits.push(at, at, format!("<{p}definedNames>{added}</{p}definedNames>"));
            }
        }
        _ => {}
    }

    if recalculate {
        // Results depend on functions Sheetlight may not have: Excel has the last word.
        match elems.iter().find(|e| e.local() == "calcPr") {
            Some(e) => edits.push(e.start, e.open_end, xml::set_attr(&text[e.start..e.open_end], "fullCalcOnLoad", "1")),
            None => {
                if let Some(at) = after_names {
                    edits.push(at, at, format!("<{p}calcPr calcId=\"191029\" fullCalcOnLoad=\"1\"/>"));
                }
            }
        }
    }
    let new = edits.apply(&text);
    if new != text {
        pkg.set_text(path, new);
    }
}

trait ParseRange {
    fn parse_range(&self) -> Option<CellRange>;
}

impl ParseRange for std::borrow::Cow<'_, str> {
    fn parse_range(&self) -> Option<CellRange> {
        a1::parse_range(self)
    }
}

/// Makes the package a workbook with or without macros. Returns whether macros were removed.
pub fn set_macros(pkg: &mut Package, allowed: bool) -> bool {
    let workbook = pkg.workbook_path();
    let mut ct = pkg.content_types();
    let current = ct.of(&workbook).unwrap_or_default().to_string();
    let has_macros = pkg.names().any(|n| n.eq_ignore_ascii_case("xl/vbaProject.bin"));
    let plain = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
    let wanted = if allowed { "application/vnd.ms-excel.sheet.macroEnabled.main+xml" } else { plain };
    if current == wanted && (allowed || !has_macros) {
        return false;
    }
    ct.ensure(&workbook, wanted, false);
    if !allowed && has_macros {
        let (macros, rels): (Vec<Rel>, Vec<Rel>) = pkg.rels(&workbook).into_iter().partition(|r| r.rel_type.ends_with("/vbaProject"));
        pkg.set_rels(&workbook, &rels);
        for rel in macros {
            let part = package::resolve_target(&workbook, &rel.target);
            for child in pkg.rels(&part).iter().filter(|r| !r.external) {
                pkg.remove(&package::resolve_target(&part, &child.target));
            }
            pkg.remove(&package::rels_path(&part));
            pkg.remove(&part);
        }
        let present: HashSet<String> = pkg.names().map(str::to_ascii_lowercase).collect();
        ct.overrides.retain(|(part, _)| present.contains(&part.to_ascii_lowercase()));
        ct.defaults.retain(|(ext, _)| ext != "bin" || present.iter().any(|n| n.ends_with(".bin")));
    }
    pkg.set_text(CONTENT_TYPES, ct.write());
    has_macros && !allowed
}
