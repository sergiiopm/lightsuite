//! Edits of a sheet other than its cells: merged cells, panes, colour, links, notes, filter and
//! charts.

use std::collections::{HashMap, HashSet};

use ironcalc_base::types::{Color, Link};

use crate::engine::types::{CellRange, ChartAnchor, ChartSpec, EngineResult};
use crate::xlsx_package::drawing::{self, AnchorKind};
use crate::xlsx_package::package::{self, ContentTypes, Package, Rel, CT_CHART, CT_DRAWING, REL_CHART, REL_DRAWING};
use crate::xlsx_package::{a1, xml};

use super::cells::{escape_text, set_child};
use super::rewrite::Edits;
use super::styles::color_attrs;

const REL_BASE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const CT_COMMENTS: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml";
const CT_VML: &str = "application/vnd.openxmlformats-officedocument.vmlDrawing";
/// Who writes the notes made in Sheetlight.
const AUTHOR: &str = "Sheetlight";

/// The filter of a sheet.
#[derive(Debug, Clone, PartialEq)]
pub struct Filter {
    pub range: CellRange,
    /// By absolute column. The columns with a kind of filter Sheetlight has not are `None`: they stay.
    pub columns: Vec<(u32, Option<FilterColumn>)>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct FilterColumn {
    pub no_button: bool,
    /// Whether it has a criterion.
    pub any: bool,
    pub values: Vec<String>,
    pub blank: bool,
    /// Days, as `(year, month, day)`: Excel does not find dates by their text.
    pub days: Vec<(i32, u32, u32)>,
}

#[derive(Debug, Clone)]
pub enum ChartChange {
    /// The charts of the file go by the position of their anchor in the drawing.
    Remove(usize),
    Move(usize, ChartAnchor),
    Replace(usize, ChartSpec),
    Add(ChartSpec),
}

/// The namespace prefix of the root, with its colon.
pub fn prefix_of(text: &str) -> String {
    let elems = xml::elements_upto(text, 0);
    xml::root(&elems).and_then(|r| r.prefix()).map(|p| format!("{p}:")).unwrap_or_default()
}

pub fn set_merges(sheet: &str, merges: &[CellRange]) -> String {
    let p = prefix_of(sheet);
    let items: String = merges.iter().map(|m| format!("<{p}mergeCell ref=\"{}\"/>", a1::format_range(*m))).collect();
    set_child(sheet, "mergeCells", &if items.is_empty() { String::new() } else { format!("<{p}mergeCells count=\"{}\">{items}</{p}mergeCells>", merges.len()) })
}

pub fn set_view(sheet: &str, frozen: Option<(u32, u32)>, grid_lines: Option<bool>, selected: Option<bool>) -> String {
    let p = prefix_of(sheet);
    let elems = xml::elements_upto(sheet, 3);
    let Some(view) = elems.iter().find(|e| e.local() == "sheetView") else {
        let new = set_child(sheet, "sheetViews", &format!("<{p}sheetViews><{p}sheetView workbookViewId=\"0\"/></{p}sheetViews>"));
        return if xml::elements_upto(&new, 3).iter().any(|e| e.local() == "sheetView") { set_view(&new, frozen, grid_lines, selected) } else { new };
    };
    let mut tag = sheet[view.start..view.open_end].to_string();
    let mut flag = |name: &str, value: Option<bool>, default: bool| match value {
        Some(v) if v == default => tag = xml::remove_attr(&tag, name),
        Some(v) => tag = xml::set_attr(&tag, name, if v { "1" } else { "0" }),
        None => {}
    };
    flag("showGridLines", grid_lines, true);
    flag("tabSelected", selected, false);
    let mut inner = view.inner(sheet).to_string();
    if let Some((rows, cols)) = frozen {
        let selection = xml::children(&elems, view).filter(|e| e.local() == "selection").last();
        let cell = selection.and_then(|s| s.attr("activeCell")).unwrap_or("A1".into()).into_owned();
        let area = selection.and_then(|s| s.attr("sqref")).unwrap_or("A1".into()).into_owned();
        let rest: String = xml::children(&elems, view).filter(|e| !matches!(e.local(), "pane" | "selection")).map(|e| e.text(sheet)).collect();
        let corner = a1::cell_name(rows, cols);
        let chosen = |pane: &str| format!("<{p}selection{pane} activeCell=\"{cell}\" sqref=\"{area}\"/>");
        let empty = |pane: &str| format!("<{p}selection pane=\"{pane}\"/>");
        inner = match (rows > 0, cols > 0) {
            (false, false) => chosen(""),
            (true, false) => format!("<{p}pane ySplit=\"{rows}\" topLeftCell=\"{corner}\" activePane=\"bottomLeft\" state=\"frozen\"/>{}", chosen(" pane=\"bottomLeft\"")),
            (false, true) => format!("<{p}pane xSplit=\"{cols}\" topLeftCell=\"{corner}\" activePane=\"topRight\" state=\"frozen\"/>{}", chosen(" pane=\"topRight\"")),
            (true, true) => format!(
                "<{p}pane xSplit=\"{cols}\" ySplit=\"{rows}\" topLeftCell=\"{corner}\" activePane=\"bottomRight\" state=\"frozen\"/>{}{}{}",
                empty("topRight"),
                empty("bottomLeft"),
                chosen(" pane=\"bottomRight\"")
            ),
        } + &rest;
    }
    let open = tag.trim_end_matches('>').trim_end_matches('/').trim_end();
    let new = if inner.is_empty() { format!("{open}/>") } else { format!("{open}>{inner}</{}>", view.name) };
    format!("{}{new}{}", &sheet[..view.start], &sheet[view.end..])
}

pub fn set_tab_color(sheet: &str, color: &Color) -> String {
    let p = prefix_of(sheet);
    let elems = xml::elements_upto(sheet, 2);
    let new = color_attrs(color).map(|c| format!("<{p}tabColor {c}/>")).unwrap_or_default();
    let Some(props) = elems.iter().find(|e| e.local() == "sheetPr" && e.depth == 1) else {
        return if new.is_empty() { sheet.to_string() } else { set_child(sheet, "sheetPr", &format!("<{p}sheetPr>{new}</{p}sheetPr>")) };
    };
    let rest: String = xml::children(&elems, props).filter(|e| e.local() != "tabColor").map(|e| e.text(sheet)).collect();
    let open = sheet[props.start..props.open_end].trim_end_matches('>').trim_end_matches('/').trim_end();
    let new = format!("{open}>{new}{rest}</{}>", props.name);
    format!("{}{new}{}", &sheet[..props.start], &sheet[props.end..])
}

pub fn set_links(sheet: &str, rels: &mut Vec<Rel>, changes: &[((u32, u32), Option<Link>)]) -> String {
    let p = prefix_of(sheet);
    let elems = xml::elements_upto(sheet, 2);
    let changed: HashSet<(u32, u32)> = changes.iter().map(|c| c.0).collect();
    let mut items = String::new();
    if let Some(list) = elems.iter().find(|e| e.local() == "hyperlinks" && e.depth == 1) {
        for e in xml::children(&elems, list) {
            let text = e.text(sheet);
            let Some(range) = e.attr("ref").and_then(|r| a1::parse_range(&r)) else { continue };
            if !changed.iter().any(|(r, c)| range.contains(*r, *c)) {
                items.push_str(text);
            } else {
                // What is left of a link over several cells.
                let mut left = 0;
                for (row, col) in (range.r0..=range.r1).flat_map(|r| (range.c0..=range.c1).map(move |c| (r, c))) {
                    if !changed.contains(&(row, col)) && left < 10_000 {
                        items.push_str(&xml::set_attr(text, "ref", &a1::cell_name(row, col)));
                        left += 1;
                    }
                }
            }
        }
    }
    for ((row, col), link) in changes {
        let Some(link) = link else { continue };
        let cell = a1::cell_name(*row, *col);
        let (target, tooltip) = match link {
            Link::External { target, tooltip } => {
                let (address, place) = target.split_once('#').map_or((target.as_str(), None), |(a, b)| (a, Some(b)));
                let kind = format!("{REL_BASE}/hyperlink");
                let id = match rels.iter().find(|r| r.external && r.rel_type == kind && r.target == address) {
                    Some(rel) => rel.id.clone(),
                    None => {
                        let id = package::next_rel_id(rels);
                        rels.push(Rel { id: id.clone(), rel_type: kind, target: address.to_string(), external: true });
                        id
                    }
                };
                let place = place.map(|p| format!(" location=\"{}\"", xml::escape(p))).unwrap_or_default();
                (format!(" xmlns:r=\"{REL_BASE}\" r:id=\"{id}\"{place}"), tooltip)
            }
            Link::Internal { location, tooltip } => (format!(" location=\"{}\"", xml::escape(location)), tooltip),
        };
        let tooltip = tooltip.as_ref().map(|t| format!(" tooltip=\"{}\"", xml::escape(t))).unwrap_or_default();
        items.push_str(&format!("<{p}hyperlink ref=\"{cell}\"{target}{tooltip}/>"));
    }
    set_child(sheet, "hyperlinks", &if items.is_empty() { String::new() } else { format!("<{p}hyperlinks>{items}</{p}hyperlinks>") })
}

/// `<autoFilter>` of a sheet or a table, from the one there was.
pub fn filter_xml(old: Option<&str>, filter: &Filter, prefix: &str) -> String {
    let range = filter.range;
    let mut kept: HashMap<u32, String> = HashMap::new();
    let mut tag = format!("<{prefix}autoFilter>");
    if let Some(old) = old {
        let elems = xml::elements(old);
        if let Some(root) = xml::root(&elems) {
            tag = old[root.start..root.open_end].to_string();
            for e in xml::children(&elems, &root).filter(|e| e.local() == "filterColumn") {
                if let Some(id) = e.attr("colId").and_then(|v| v.parse().ok()) {
                    kept.insert(id, e.text(old).to_string());
                }
            }
        }
    }
    let mut inner = String::new();
    for (col, column) in &filter.columns {
        let id = col.saturating_sub(range.c0);
        match column {
            None => inner.push_str(kept.get(&id).map_or("", String::as_str)),
            Some(column) => {
                let blank = if column.blank { " blank=\"1\"" } else { "" };
                let values: String = column.values.iter().map(|v| format!("<{prefix}filter val=\"{}\"/>", xml::escape(v))).collect();
                let days: String = column.days.iter().map(|(y, m, d)| format!("<{prefix}dateGroupItem year=\"{y}\" month=\"{m}\" day=\"{d}\" dateTimeGrouping=\"day\"/>")).collect();
                let button = if column.no_button { " hiddenButton=\"1\"" } else { "" };
                if column.any {
                    inner.push_str(&format!("<{prefix}filterColumn colId=\"{id}\"{button}><{prefix}filters{blank}>{values}{days}</{prefix}filters></{prefix}filterColumn>"));
                } else {
                    inner.push_str(&format!("<{prefix}filterColumn colId=\"{id}\"{button}/>"));
                }
            }
        }
    }
    let tag = xml::set_attr(&tag, "ref", &a1::format_range(range));
    let open = tag.trim_end_matches('>').trim_end_matches('/').trim_end();
    if inner.is_empty() {
        format!("{open}/>")
    } else {
        format!("{open}>{inner}</{prefix}autoFilter>")
    }
}

/// The text of an element of a sheet, if it has it.
pub fn child(sheet: &str, name: &str) -> Option<String> {
    let elems = xml::elements_upto(sheet, 1);
    elems.iter().find(|e| e.local() == name && e.depth == 1).map(|e| e.text(sheet).to_string())
}

/// The width of the columns of a sheet that say none, in the characters of the file. Excel gives it
/// in `defaultColWidth`, or only the digits that fit (10 in the Spanish Excel) without the margin and
/// what is missing up to 8 px.
pub fn default_width(sheet: &str) -> Option<f64> {
    let head = &sheet[..sheet.find("sheetData").unwrap_or(sheet.len())];
    let at = head.find("sheetFormatPr")?;
    let tag = &head[head[..at].rfind('<')?..at + head[at..].find('>')? + 1];
    let elems = xml::elements(tag);
    let number = |name: &str| elems.first()?.attr(name)?.trim().parse::<f64>().ok().filter(|v| (0.0..=255.0).contains(v));
    number("defaultColWidth").or_else(|| {
        let px = ((number("baseColWidth")? * 7.0 + 5.0) / 8.0).ceil() * 8.0;
        Some((px / 7.0 * 256.0).floor() / 256.0)
    })
}

/// A sheet being written, with the parts it leads to.
pub struct SheetParts<'a> {
    pub pkg: &'a mut Package,
    pub ct: &'a mut ContentTypes,
    pub path: &'a str,
    pub rels: &'a mut Vec<Rel>,
}

/// VML is almost XML.
pub fn tidy_vml(text: &str) -> String {
    text.replace("<br>", "<br/>").replace("<BR>", "<br/>")
}

/// What happened to the note of a cell.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NoteChange {
    Remove,
    Write(String),
    /// The note that was in that cell of the file, with its format, box and answers.
    From((u32, u32)),
}

/// The box of a note that goes to another cell.
fn move_box(text: &str, elems: &[xml::Elem<'_>], shape: &xml::Elem<'_>, from: (u32, u32), to: (u32, u32), edits: &mut Edits) {
    let deltas = [i64::from(to.1) - i64::from(from.1), i64::from(to.0) - i64::from(from.0)];
    for e in elems.iter().filter(|e| shape.contains(e)) {
        match e.local() {
            "Row" => edits.push(e.open_end, e.close_start, to.0.to_string()),
            "Column" => edits.push(e.open_end, e.close_start, to.1.to_string()),
            "Anchor" => {
                let mut parts: Vec<i64> = e.inner(text).split(',').filter_map(|p| p.trim().parse().ok()).collect();
                if parts.len() == 8 {
                    for (i, part) in parts.iter_mut().enumerate().step_by(2) {
                        *part = (*part + deltas[(i / 2) % 2]).max(0);
                    }
                    edits.push(e.open_end, e.close_start, parts.iter().map(i64::to_string).collect::<Vec<_>>().join(", "));
                }
            }
            _ => {}
        }
    }
}

impl SheetParts<'_> {
    fn part(&self, kind: &str) -> Option<String> {
        let rel = self.rels.iter().find(|r| !r.external && r.rel_type.ends_with(kind))?;
        Some(package::resolve_target(self.path, &rel.target)).filter(|p| self.pkg.contains(p))
    }

    fn link(&mut self, rel_type: &str, part: &str) -> String {
        let id = package::next_rel_id(self.rels);
        self.rels.push(Rel { id: id.clone(), rel_type: rel_type.to_string(), target: package::relative_target(self.path, part), external: false });
        id
    }

    /// Adds, changes and removes notes. Returns the sheet.
    pub fn set_notes(&mut self, sheet: String, changes: &[((u32, u32), NoteChange)]) -> String {
        let cells: HashSet<(u32, u32)> = changes.iter().map(|c| c.0).collect();
        let at = |e: &xml::Elem<'_>| e.attr("ref").and_then(|r| a1::parse_range(&r)).map(|r| (r.r0, r.c0));

        // Where a note goes: its own cell when nothing says otherwise.
        let moved = |cell: (u32, u32)| changes.iter().find(|(_, c)| matches!(c, NoteChange::From(from) if *from == cell)).map(|(to, _)| *to);

        // Conversations are parts apart: a note that changes stops being one.
        if let Some(part) = self.part("/threadedComment") {
            let text = self.pkg.text(&part).unwrap_or_default();
            let elems = xml::elements(&text);
            let mut edits = Edits::default();
            for e in elems.iter().filter(|e| e.local() == "threadedComment") {
                let Some(cell) = at(e) else { continue };
                if let Some(to) = moved(cell) {
                    edits.push(e.start, e.open_end, xml::set_attr(&text[e.start..e.open_end], "ref", &a1::cell_name(to.0, to.1)));
                } else if cells.contains(&cell) {
                    edits.push(e.start, e.end, "");
                }
            }
            if !edits.is_empty() {
                self.pkg.set_text(&part, edits.apply(&text));
            }
        }

        let part = match self.part("/comments") {
            Some(part) => part,
            None => {
                let part = package::free_name("xl/comments1.xml", |p| self.pkg.contains(p));
                self.pkg.set_text(&part, format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<comments xmlns=\"{NS_MAIN}\"><authors></authors><commentList></commentList></comments>"));
                self.ct.ensure(&part, CT_COMMENTS, false);
                self.link(&format!("{REL_BASE}/comments"), &part);
                part
            }
        };
        let text = self.pkg.text(&part).unwrap_or_default();
        let p = prefix_of(&text);
        let elems = xml::elements(&text);
        let mut edits = Edits::default();
        let mut present: HashSet<(u32, u32)> = HashSet::new();
        let authors = elems.iter().find(|e| e.local() == "authors");
        let list = elems.iter().find(|e| e.local() == "commentList");
        let names: Vec<_> = elems.iter().filter(|e| e.local() == "author").collect();
        let ours = names.iter().position(|e| e.inner(&text) == AUTHOR);
        let author = ours.unwrap_or(names.len());
        let mut needs_author = false;
        for e in elems.iter().filter(|e| e.local() == "comment") {
            let Some(cell) = at(e) else { continue };
            if let Some(to) = moved(cell) {
                present.insert(to);
                edits.push(e.start, e.open_end, xml::set_attr(&text[e.start..e.open_end], "ref", &a1::cell_name(to.0, to.1)));
                continue;
            }
            let Some((_, new)) = changes.iter().find(|(c, _)| *c == cell) else { continue };
            match new {
                NoteChange::Remove | NoteChange::From(_) => edits.push(e.start, e.end, ""),
                NoteChange::Write(new) => {
                    present.insert(cell);
                    let of_conversation = e.attr("authorId").and_then(|a| a.parse::<usize>().ok()).and_then(|a| names.get(a)).is_some_and(|n| n.inner(&text).starts_with("tc="));
                    if of_conversation {
                        needs_author = true;
                        edits.push(e.start, e.open_end, xml::set_attr(&text[e.start..e.open_end], "authorId", &author.to_string()));
                    }
                    if let Some(body) = xml::children(&elems, e).find(|c| c.local() == "text") {
                        let look = xml::descendants(&elems, body, "rPr").next().map_or("", |r| r.text(&text));
                        edits.push(body.start, body.end, note_text(new, look, &p));
                    }
                }
            }
        }
        let mut added = String::new();
        for (cell, new) in changes.iter().filter(|(c, _)| !present.contains(c)) {
            let NoteChange::Write(new) = new else { continue };
            needs_author = true;
            added.push_str(&format!("<{p}comment ref=\"{}\" authorId=\"{author}\">{}</{p}comment>", a1::cell_name(cell.0, cell.1), note_text(new, "", &p)));
        }
        if needs_author && ours.is_none() {
            let new = format!("<{p}author>{AUTHOR}</{p}author>");
            match authors {
                Some(a) if a.close_start != a.end => edits.push(a.close_start, a.close_start, new),
                Some(a) => edits.push(a.start, a.end, format!("<{p}authors>{new}</{p}authors>")),
                None => {}
            }
        }
        if !added.is_empty() {
            match list {
                Some(l) if l.close_start != l.end => edits.push(l.close_start, l.close_start, added),
                Some(l) => edits.push(l.start, l.end, format!("<{p}commentList>{added}</{p}commentList>")),
                None => {}
            }
        }
        self.pkg.set_text(&part, edits.apply(&text));
        self.note_boxes(sheet, changes)
    }

    /// The boxes of the notes, which are drawings of an older kind.
    fn note_boxes(&mut self, sheet: String, changes: &[((u32, u32), NoteChange)]) -> String {
        let mut sheet = sheet;
        let part = {
            let id = child(&sheet, "legacyDrawing").and_then(|t| xml::elements(&t).first().and_then(|e| e.attr("r:id")).map(|v| v.into_owned()));
            id.and_then(|id| self.rels.iter().find(|r| r.id == id)).map(|r| package::resolve_target(self.path, &r.target)).filter(|p| self.pkg.contains(p))
        };
        let part = match part {
            Some(part) => part,
            None if changes.iter().all(|c| c.1 == NoteChange::Remove) => return sheet,
            None => {
                let part = package::free_name("xl/drawings/vmlDrawing1.vml", |p| self.pkg.contains(p));
                // Each drawing of a workbook numbers its shapes from a different thousand.
                let last = self.pkg.names().filter(|n| n.ends_with(".vml")).filter_map(|n| self.pkg.text(n)).flat_map(|t| block_ids(&t)).max().unwrap_or(0);
                self.pkg.set_text(&part, empty_vml(last + 1));
                self.ct.ensure(&part, CT_VML, true);
                let id = self.link(&format!("{REL_BASE}/vmlDrawing"), &part);
                let p = prefix_of(&sheet);
                sheet = set_child(&sheet, "legacyDrawing", &format!("<{p}legacyDrawing xmlns:r=\"{REL_BASE}\" r:id=\"{id}\"/>"));
                part
            }
        };
        let text = tidy_vml(&self.pkg.text(&part).unwrap_or_default());
        let elems = xml::elements(&text);
        let mut edits = Edits::default();
        let mut present: HashSet<(u32, u32)> = HashSet::new();
        let mut last_id = block_ids(&text).into_iter().max().unwrap_or(1) * 1024;
        for shape in elems.iter().filter(|e| e.local() == "shape") {
            if let Some(id) = shape.attr("id").and_then(|i| i.rsplit_once("_s").and_then(|(_, n)| n.parse::<u32>().ok())) {
                last_id = last_id.max(id);
            }
            let number = |name: &str| xml::child_text(&text, &elems, shape, name).and_then(|t| t.parse::<u32>().ok());
            let note = xml::descendants(&elems, shape, "ClientData").any(|d| d.attr("ObjectType").as_deref() == Some("Note"));
            let (true, Some(row), Some(col)) = (note, number("Row"), number("Column")) else { continue };
            if let Some(to) = changes.iter().find(|(_, c)| *c == NoteChange::From((row, col))).map(|(to, _)| *to) {
                present.insert(to);
                move_box(&text, &elems, shape, (row, col), to, &mut edits);
            } else if changes.iter().any(|(c, new)| *c == (row, col) && !matches!(new, NoteChange::Write(_))) {
                edits.push(shape.start, shape.end, "");
            } else {
                present.insert((row, col));
            }
        }
        let mut added = String::new();
        for (cell, _) in changes.iter().filter(|(c, new)| *new != NoteChange::Remove && !present.contains(c)) {
            last_id += 1;
            added.push_str(&note_box(last_id, cell.0, cell.1));
        }
        if let Some(root) = xml::root(&elems) {
            edits.push(root.close_start, root.close_start, added);
        }
        self.pkg.set_text(&part, edits.apply(&text));
        sheet
    }

    /// Charts of the sheet. Returns the sheet and whether some chart could not be written.
    pub fn set_charts(&mut self, sheet: String, name: &str, changes: &[ChartChange]) -> EngineResult<(String, bool)> {
        let mut sheet = sheet;
        let mut failed = false;
        let part = match self.part("/drawing") {
            Some(part) => part,
            None if !changes.iter().any(|c| matches!(c, ChartChange::Add(_))) => return Ok((sheet, false)),
            None => {
                let part = package::free_name("xl/drawings/drawing1.xml", |p| self.pkg.contains(p));
                self.pkg.set_text(&part, drawing::empty_drawing_xml());
                self.ct.ensure(&part, CT_DRAWING, false);
                let id = self.link(REL_DRAWING, &part);
                let p = prefix_of(&sheet);
                sheet = set_child(&sheet, "drawing", &format!("<{p}drawing xmlns:r=\"{REL_BASE}\" r:id=\"{id}\"/>"));
                part
            }
        };
        let mut rels = self.pkg.rels(&part);
        let text = drawing::open_root(&self.pkg.text(&part).unwrap_or_default());
        let anchors = drawing::parse(&text, |id| rels.iter().find(|r| r.id == id && r.rel_type == REL_CHART).map(|r| package::resolve_target(&part, &r.target)));
        let mut edits = Edits::default();
        let mut added = String::new();
        let mut shape = drawing::max_shape_id(&text) + 1;
        let place = |edits: &mut Edits, anchor: &drawing::Anchor, at: &ChartAnchor, rel: &str, shape: u32| {
            let old = &text[anchor.start..anchor.end];
            let new = drawing::move_anchor_to(old, at).unwrap_or_else(|| drawing::chart_anchor_xml(at, rel, shape, &format!("Gráfico {shape}")));
            edits.push(anchor.start, anchor.end, new);
        };
        for change in changes {
            match change {
                ChartChange::Remove(at) => {
                    let Some(anchor) = anchors.get(*at).filter(|a| a.kind == AnchorKind::Chart) else { continue };
                    edits.push(anchor.start, anchor.end, "");
                    if let Some(chart) = &anchor.chart {
                        rels.retain(|r| r.id != chart.rel_id);
                        for part in std::iter::once(chart.path.clone()).chain(self.pkg.rels(&chart.path).iter().filter(|r| !r.external).map(|r| package::resolve_target(&chart.path, &r.target))).collect::<Vec<_>>() {
                            // Its colours and styles go with it; anything else may be shared.
                            if part.starts_with("xl/charts/") {
                                self.pkg.remove(&part);
                                self.pkg.remove(&package::rels_path(&part));
                                self.ct.overrides.retain(|(p, _)| !p.eq_ignore_ascii_case(&part));
                            }
                        }
                    }
                }
                ChartChange::Move(at, to) => {
                    if let Some(anchor) = anchors.get(*at) {
                        let rel = anchor.chart.as_ref().map_or("", |c| c.rel_id.as_str());
                        place(&mut edits, anchor, to, rel, shape);
                        shape += 1;
                    }
                }
                ChartChange::Replace(at, spec) => {
                    let Some((anchor, chart)) = anchors.get(*at).and_then(|a| Some((a, a.chart.as_ref()?))) else { continue };
                    match crate::charts::write_chart_xml(spec, name) {
                        Ok(new) => {
                            self.pkg.set_text(&chart.path, new);
                            place(&mut edits, anchor, &spec.draft.anchor, &chart.rel_id, shape);
                            shape += 1;
                        }
                        Err(_) => failed = true,
                    }
                }
                ChartChange::Add(spec) => match crate::charts::write_chart_xml(spec, name) {
                    Ok(new) => {
                        let path = package::free_name("xl/charts/chart1.xml", |p| self.pkg.contains(p));
                        self.pkg.set_text(&path, new);
                        self.ct.ensure(&path, CT_CHART, false);
                        let id = package::next_rel_id(&rels);
                        rels.push(Rel { id: id.clone(), rel_type: REL_CHART.to_string(), target: package::relative_target(&part, &path), external: false });
                        added.push_str(&drawing::chart_anchor_xml(&spec.draft.anchor, &id, shape, &format!("Gráfico {shape}")));
                        shape += 1;
                    }
                    Err(_) => failed = true,
                },
            }
        }
        let end = drawing::insertion_point(&text);
        edits.push(end, end, added);
        self.pkg.set_text(&part, edits.apply(&text));
        self.pkg.set_rels(&part, &rels);
        Ok((sheet, failed))
    }
}

fn note_text(text: &str, look: &str, p: &str) -> String {
    format!("<{p}text><{p}r>{look}<{p}t xml:space=\"preserve\">{}</{p}t></{p}r></{p}text>", escape_text(&text.replace("\r\n", "\n")))
}

/// `data` of `<o:idmap>`.
fn block_ids(vml: &str) -> Vec<u32> {
    xml::elements(vml).iter().filter(|e| e.local() == "idmap").filter_map(|e| e.attr("data")).flat_map(|d| d.split(',').filter_map(|n| n.trim().parse().ok()).collect::<Vec<u32>>()).collect()
}

fn empty_vml(block: u32) -> String {
    format!(
        "<xml xmlns:v=\"urn:schemas-microsoft-com:vml\" xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:x=\"urn:schemas-microsoft-com:office:excel\"><o:shapelayout v:ext=\"edit\"><o:idmap v:ext=\"edit\" data=\"{block}\"/></o:shapelayout><v:shapetype id=\"_x0000_t202\" coordsize=\"21600,21600\" o:spt=\"202\" path=\"m,l,21600r21600,l21600,xe\"><v:stroke joinstyle=\"miter\"/><v:path gradientshapeok=\"t\" o:connecttype=\"rect\"/></v:shapetype></xml>"
    )
}

fn note_box(id: u32, row: u32, col: u32) -> String {
    let top = row.saturating_sub(1);
    format!(
        "<v:shape xmlns:v=\"urn:schemas-microsoft-com:vml\" xmlns:o=\"urn:schemas-microsoft-com:office:office\" id=\"_x0000_s{id}\" type=\"#_x0000_t202\" style=\"position:absolute;margin-left:60pt;margin-top:2pt;width:108pt;height:59pt;z-index:1;visibility:hidden\" fillcolor=\"#ffffe1\" o:insetmode=\"auto\"><v:fill color2=\"#ffffe1\"/><v:shadow color=\"black\" obscured=\"t\"/><v:path o:connecttype=\"none\"/><v:textbox style=\"mso-direction-alt:auto\"><div style=\"text-align:left\"></div></v:textbox><x:ClientData xmlns:x=\"urn:schemas-microsoft-com:office:excel\" ObjectType=\"Note\"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>{}, 15, {top}, 10, {}, 15, {}, 4</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>{row}</x:Row><x:Column>{col}</x:Column></x:ClientData></v:shape>",
        col + 1,
        col + 3,
        top + 4
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHEET: &str = r#"<worksheet><sheetPr codeName="H"><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView tabSelected="1" workbookViewId="0"><selection activeCell="B2" sqref="B2:C3"/></sheetView></sheetViews><sheetData/></worksheet>"#;

    #[test]
    fn the_width_of_the_columns_that_say_none() {
        let width = |tag: &str| default_width(&format!("<worksheet>{tag}<sheetData/></worksheet>"));
        assert_eq!(width(r#"<sheetFormatPr baseColWidth="10" defaultRowHeight="15" x14ac:dyDescent="0.25"/>"#), Some(11.42578125));
        assert_eq!(width(r#"<x:sheetFormatPr baseColWidth="8" defaultRowHeight="15"></x:sheetFormatPr>"#), Some(9.140625));
        assert_eq!(width(r#"<sheetFormatPr baseColWidth="10" defaultColWidth="12.7109375"/>"#), Some(12.7109375));
        assert_eq!((width(r#"<sheetFormatPr defaultRowHeight="15"/>"#), width("")), (None, None));
    }

    #[test]
    fn views_and_colours() {
        let new = set_view(SHEET, Some((1, 2)), Some(false), None);
        assert!(new.contains(r#"<sheetView tabSelected="1" workbookViewId="0" showGridLines="0"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/>"#), "{new}");
        assert!(new.contains(r#"<selection pane="bottomRight" activeCell="B2" sqref="B2:C3"/>"#));
        assert_eq!(set_view(&new, Some((0, 0)), Some(true), None), SHEET);
        assert!(!set_view(SHEET, None, None, Some(false)).contains("tabSelected"));
        assert!(set_view("<worksheet><sheetData/></worksheet>", Some((1, 0)), None, None).contains("ySplit=\"1\""));
        let red = set_tab_color(SHEET, &Color::Rgb("#ff0000".into()));
        assert!(red.contains(r#"<sheetPr codeName="H"><tabColor rgb="FFFF0000"/><pageSetUpPr fitToPage="1"/></sheetPr>"#));
        assert_eq!(set_tab_color(&red, &Color::None), SHEET);
    }

    #[test]
    fn links_over_several_cells_lose_only_the_one_changed() {
        let sheet = r#"<worksheet><sheetData/><hyperlinks><hyperlink ref="A1:B1" r:id="rId1" tooltip="x"/></hyperlinks></worksheet>"#;
        let mut rels = vec![Rel { id: "rId1".into(), rel_type: format!("{REL_BASE}/hyperlink"), target: "https://a.es/".into(), external: true }];
        let new = set_links(sheet, &mut rels, &[((0, 0), None), ((4, 0), Some(Link::External { target: "https://b.es/x#y".into(), tooltip: None })), ((5, 0), Some(Link::Internal { location: "Hoja1!A1".into(), tooltip: None }))]);
        assert!(new.contains(r#"<hyperlinks><hyperlink ref="B1" r:id="rId1" tooltip="x"/><hyperlink ref="A5" "#), "{new}");
        assert!(new.contains(r#"r:id="rId2" location="y"/><hyperlink ref="A6" location="Hoja1!A1"/>"#), "{new}");
        assert_eq!(rels[1].target, "https://b.es/x");
    }

    #[test]
    fn filters_keep_the_columns_nobody_changed() {
        let old = r#"<autoFilter ref="B1:D9" xr:uid="{1}"><filterColumn colId="0"><top10 val="3"/></filterColumn><filterColumn colId="1"><filters><filter val="a"/></filters></filterColumn></autoFilter>"#;
        let filter = Filter {
            range: CellRange { r0: 0, c0: 1, r1: 9, c1: 3 },
            columns: vec![(1, None), (3, Some(FilterColumn { any: true, no_button: false, values: vec!["x & y".into()], blank: true, days: vec![(2026, 1, 2)] }))],
        };
        assert_eq!(
            filter_xml(Some(old), &filter, ""),
            r#"<autoFilter ref="B1:D10" xr:uid="{1}"><filterColumn colId="0"><top10 val="3"/></filterColumn><filterColumn colId="2"><filters blank="1"><filter val="x &amp; y"/><dateGroupItem year="2026" month="1" day="2" dateTimeGrouping="day"/></filters></filterColumn></autoFilter>"#
        );
        assert_eq!(filter_xml(None, &Filter { columns: vec![], ..filter }, ""), r#"<autoFilter ref="B1:D10"/>"#);
    }

    #[test]
    fn notes_come_and_go_with_their_boxes() {
        let mut pkg = Package::default();
        let (mut ct, mut rels) = (ContentTypes::default(), Vec::new());
        let path = "xl/worksheets/sheet1.xml";
        let mut edit = |sheet: String, changes: &[((u32, u32), NoteChange)]| {
            let new = SheetParts { pkg: &mut pkg, ct: &mut ct, path, rels: &mut rels }.set_notes(sheet, changes);
            (new, pkg.text("xl/comments1.xml").unwrap(), pkg.text("xl/drawings/vmlDrawing1.vml").unwrap())
        };
        let (sheet, comments, boxes) = edit(SHEET.to_string(), &[((1, 1), NoteChange::Write("Hola <a>\nadiós".into())), ((4, 0), NoteChange::Write("Otra".into()))]);
        assert!(sheet.contains("<legacyDrawing"));
        assert!(comments.contains(r#"<authors><author>Sheetlight</author></authors><commentList><comment ref="B2" authorId="0"><text><r><t xml:space="preserve">Hola &lt;a&gt;"#), "{comments}");
        assert_eq!(boxes.matches("<v:shape ").count(), 2);
        let (again, comments, boxes) = edit(sheet.clone(), &[((1, 1), NoteChange::Remove), ((4, 0), NoteChange::Write("Cambiada".into()))]);
        assert_eq!(again, sheet);
        assert!(comments.contains("Cambiada") && !comments.contains("Hola") && !comments.contains("Otra"));
        assert_eq!(boxes.matches("<v:shape ").count(), 1);
        assert!(boxes.contains("<x:Row>4</x:Row>"));
        // The note that stays and another swap places.
        let (_, comments, boxes) = edit(sheet, &[((4, 0), NoteChange::Write("Nueva".into())), ((7, 2), NoteChange::From((4, 0)))]);
        assert!(comments.contains(r#"<comment ref="C8" authorId="0"><text><r><t xml:space="preserve">Cambiada"#), "{comments}");
        assert!(comments.contains(r#"<comment ref="A5""#) && comments.matches("<comment ").count() == 2, "{comments}");
        assert!(boxes.contains("<x:Row>7</x:Row>") && boxes.contains("<x:Row>4</x:Row>"), "{boxes}");
        assert_eq!(rels.len(), 2);
    }
}
