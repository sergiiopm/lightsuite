//! Rows, columns and sizes of the tables of a slide, and new tables.
//!
//! A cell that covers others is written once with how many it covers, and the covered ones stay in the file with a mark.
//! What enters or leaves in the middle of one changes its number and not the shape of the table.

use serde::Deserialize;

use crate::arrange::{outer, xfrm_xml};
use crate::deck::{a_prefix, bind, child, path, qualified, Deck};
use crate::error::{Error, Result};
use crate::para::{children, end_props, run_props, set_attribute, Para};
use crate::shapes::{self, Local, ShapeKey};
use crate::table;
use crate::xml::{Doc, Id, Patch};

/// A change of a table. Places are counted as they are in the file, with the covered ones. Sizes are in EMU.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Change {
    /// `at`: the cell beside which it goes, row and column.
    AddRow { at: [usize; 2], after: bool },
    AddColumn { at: [usize; 2], after: bool },
    RemoveRow { at: usize },
    RemoveColumn { at: usize },
    /// The edge after a column. What one gains the next one loses, and after the last one the table gets wider.
    Edge { column: usize, by: i64 },
    /// The edge below a row.
    Height { row: usize, by: i64 },
}

/// The style of Office for a table that nobody gave one.
const USUAL: &str = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";
const ROW: i64 = 370_840;

struct Grid<'d, 'a> {
    doc: &'d Doc<'a>,
    a: String,
    frame: Id,
    tbl: Id,
    columns: Vec<Id>,
    rows: Vec<Id>,
    cells: Vec<Vec<Id>>,
}

/// The two ways of a table: how a cell says that it covers others, and that it is covered.
const DOWN: (&str, &str) = ("rowSpan", "vMerge");
const ACROSS: (&str, &str) = ("gridSpan", "hMerge");

impl<'d, 'a> Grid<'d, 'a> {
    fn read(doc: &'d Doc<'a>, frame: Id) -> Result<Grid<'d, 'a>> {
        let odd = || Error::Invalid("that table is not one that can be changed here".into());
        let tbl = path(doc, frame, &["graphic", "graphicData", "tbl"]).ok_or_else(odd)?;
        let all = |parent: Id, name: &str| -> Vec<Id> { doc.elements(parent).filter(|&e| doc.local(e) == name).collect() };
        let columns = all(child(doc, tbl, "tblGrid").ok_or_else(odd)?, "gridCol");
        let rows = all(tbl, "tr");
        let cells: Vec<Vec<Id>> = rows.iter().map(|&r| all(r, "tc")).collect();
        if rows.is_empty() || columns.is_empty() || cells.iter().any(|r| r.len() != columns.len()) {
            return Err(odd());
        }
        Ok(Grid { doc, a: a_prefix(doc), frame, tbl, columns, rows, cells })
    }

    fn number(&self, node: Id, name: &str) -> i64 {
        self.doc.plain(node, name).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0).round() as i64
    }
    fn span(&self, cell: Id, way: (&str, &str)) -> usize {
        self.number(cell, way.0).max(1) as usize
    }
    fn covered(&self, cell: Id, way: (&str, &str)) -> bool {
        self.doc.plain(cell, way.1).is_some_and(|v| matches!(&*v, "1" | "true"))
    }
    fn raw(&self, node: Id) -> &'a str {
        &self.doc.src[self.doc.span(node)]
    }

    /// A cell with the look of another one and nothing written. `covers`: what it says of its neighbors, taken from `like`.
    fn cell(&self, model: Id, like: Id, keep: &[&str]) -> String {
        let (doc, a) = (self.doc, &self.a);
        let body = child(doc, model, "txBody");
        let part = |name: &str| body.and_then(|b| child(doc, b, name)).map(|n| self.raw(n));
        let first = body.and_then(|b| child(doc, b, "p"));
        let ppr = first.and_then(|p| child(doc, p, "pPr")).map_or("", |n| self.raw(n));
        // What is typed there goes on with the letters of the model.
        let end = first.and_then(|p| {
            let run = doc.elements(p).filter(|&n| matches!(doc.local(n), "r" | "fld")).last();
            run.and_then(|r| child(doc, r, "rPr")).or_else(|| child(doc, p, "endParaRPr"))
        });
        let end = end.map_or(String::new(), |n| end_props(&run_props(self.raw(n))));
        let props = child(doc, model, "tcPr").map_or(format!("<{a}tcPr/>"), |n| self.raw(n).to_string());
        let marks: String = doc.attrs(like).iter().filter(|t| keep.contains(&t.name)).map(|t| format!(" {}=\"{}\"", t.name, doc.attr_value(t))).collect();
        format!(
            "<{a}tc{marks}><{a}txBody>{}{}<{a}p>{ppr}{end}</{a}p></{a}txBody>{props}</{a}tc>",
            part("bodyPr").map_or(format!("<{a}bodyPr/>"), str::to_string),
            part("lstStyle").map_or(format!("<{a}lstStyle/>"), str::to_string),
        )
    }
    /// A number that says which row or column it is, for who follows its changes. No two are the same.
    fn fresh(&self, raw: &str, name: &str, taken: usize) -> String {
        let Some(at) = raw.find(&format!("{name} ")).and_then(|i| Some(i + raw[i..].find("val=\"")? + 5)) else { return raw.to_string() };
        let Some(long) = raw[at..].find('"') else { return raw.to_string() };
        let all = self.doc.descendants(self.tbl).filter(|&n| self.doc.is_element(n) && self.doc.local(n) == name);
        let most = all.filter_map(|n| self.doc.plain(n, "val")?.parse::<u32>().ok()).max().unwrap_or(0);
        format!("{}{}{}", &raw[..at], most.wrapping_add(1 + taken as u32), &raw[at + long..])
    }
    /// The table measures more, or less.
    fn grow(&self, patch: &mut Patch, by: [i64; 2]) {
        let Some(ext) = child(self.doc, self.frame, "xfrm").and_then(|x| child(self.doc, x, "ext")) else { return };
        for (name, by) in ["cx", "cy"].into_iter().zip(by) {
            if by != 0 {
                patch.set_attr(ext, name, &(self.number(ext, name) + by).max(0).to_string());
            }
        }
    }
    /// The cell covers one more, or one less.
    fn stretch(&self, patch: &mut Patch, cell: Id, way: (&str, &str), by: i64) {
        let span = self.span(cell, way) as i64 + by;
        let raw = self.raw(cell);
        let new = set_attribute(raw, way.0, (span > 1).then(|| span.to_string()).as_deref(), &self.a);
        // Only its first tag.
        let tag = |s: &str| s.find('>').map_or(0, |i| i + 1);
        let start = self.doc.span(cell).start;
        patch.replace(start..start + tag(raw), &new[..tag(&new)]);
    }

    fn add_row(&self, patch: &mut Patch, [row, column]: [usize; 2], after: bool) -> Result<()> {
        let at = self.at(row, column)?;
        let new = if after { row + self.span(at, DOWN) } else { row };
        // Below the header goes one like the others.
        let model = if !after { row } else if new == 1 && self.rows.len() > 1 { 1 } else { new - 1 };
        let mut xml = String::new();
        for c in 0..self.columns.len() {
            let through = self.cells.get(new).map(|r| r[c]).filter(|&n| self.covered(n, DOWN));
            if through.is_some() {
                let from = (0..new).rev().map(|r| self.cells[r][c]).find(|&n| !self.covered(n, DOWN));
                if let Some(from) = from {
                    self.stretch(patch, from, DOWN, 1);
                }
            }
            let look = self.cells[model][c];
            xml.push_str(&match through {
                Some(like) => self.cell(look, like, &[ACROSS.0, ACROSS.1, DOWN.1]),
                None => self.cell(look, look, &[ACROSS.0, ACROSS.1]),
            });
        }
        let tr = self.rows[model];
        let name = qualified(self.doc, tr);
        let rest: String = children(self.raw(tr)).into_iter().filter(|c| c.0 != "tc").map(|c| self.fresh(&c.1, "rowId", 0)).collect();
        let height = self.number(tr, "h");
        let place = match self.rows.get(new) {
            Some(&next) => self.doc.span(next).start,
            None => self.doc.span(self.rows[new - 1]).end,
        };
        patch.replace(place..place, bind(self.doc, format!("<{name} h=\"{height}\">{xml}{rest}</{name}>")));
        self.grow(patch, [0, height]);
        Ok(())
    }

    /// `room`: as far as the table can go to the right.
    fn add_column(&self, patch: &mut Patch, [row, column]: [usize; 2], after: bool, room: i64) -> Result<()> {
        let at = self.at(row, column)?;
        let new = if after { column + self.span(at, ACROSS) } else { column };
        let model = if after { new - 1 } else { column };
        for cells in &self.cells {
            let through = cells.get(new).copied().filter(|&n| self.covered(n, ACROSS));
            if through.is_some() {
                if let Some(&from) = cells[..new].iter().rev().find(|&&n| !self.covered(n, ACROSS)) {
                    self.stretch(patch, from, ACROSS, 1);
                }
            }
            let look = cells[model];
            let xml = match through {
                Some(like) => self.cell(look, like, &[DOWN.0, DOWN.1, ACROSS.1]),
                None => self.cell(look, look, &[DOWN.0, DOWN.1]),
            };
            let place = cells.get(new).map_or_else(|| self.doc.span(cells[new - 1]).end, |&n| self.doc.span(n).start);
            patch.replace(place..place, bind(self.doc, xml));
        }
        let old: Vec<i64> = self.columns.iter().map(|&c| self.number(c, "w")).collect();
        let (sum, more) = (old.iter().sum::<i64>(), old[model]);
        // One that would leave the slide takes its room from the others.
        let by = if sum + more > room.max(sum) { sum as f64 / (sum + more) as f64 } else { 1.0 };
        let size = |w: i64| (w as f64 * by).round() as i64;
        if by < 1.0 {
            for (&c, &w) in self.columns.iter().zip(&old) {
                patch.set_attr(c, "w", &size(w).to_string());
            }
        }
        let raw = self.fresh(self.raw(self.columns[model]), "colId", 0);
        let raw = set_attribute(&raw, "w", Some(&size(more).to_string()), &self.a);
        let place = self.columns.get(new).map_or_else(|| self.doc.span(self.columns[new - 1]).end, |&n| self.doc.span(n).start);
        patch.replace(place..place, raw);
        self.grow(patch, [old.iter().chain([&more]).map(|&w| size(w)).sum::<i64>() - sum, 0]);
        Ok(())
    }

    fn at(&self, row: usize, column: usize) -> Result<Id> {
        self.cells.get(row).and_then(|r| r.get(column)).copied().ok_or_else(|| Error::Invalid("that cell is not there any more".into()))
    }

    /// Takes one cell out in one of the two ways. `next` is the one that follows it, which stays with the text of one that covered it.
    fn drop(&self, patch: &mut Patch, cell: Id, before: impl Iterator<Item = Id>, next: Option<Id>, way: (&str, &str)) {
        let span = self.span(cell, way) as i64;
        if self.covered(cell, way) {
            let from = before.into_iter().find(|&n| !self.covered(n, way));
            if let Some(from) = from {
                self.stretch(patch, from, way, -1);
            }
        } else if let Some(next) = next.filter(|_| span > 1) {
            let raw = set_attribute(self.raw(cell), way.0, (span > 2).then(|| (span - 1).to_string()).as_deref(), &self.a);
            patch.replace(self.doc.span(next), raw);
        }
    }
    fn remove_row(&self, patch: &mut Patch, row: usize) -> Result<()> {
        for c in 0..self.columns.len() {
            let before = (0..row).rev().map(|r| self.cells[r][c]);
            self.drop(patch, self.at(row, c)?, before, self.cells.get(row + 1).map(|r| r[c]), DOWN);
        }
        patch.remove(self.rows[row]);
        self.grow(patch, [0, -self.number(self.rows[row], "h")]);
        Ok(())
    }
    fn remove_column(&self, patch: &mut Patch, column: usize) -> Result<()> {
        for (r, cells) in self.cells.iter().enumerate() {
            let cell = self.at(r, column)?;
            self.drop(patch, cell, cells[..column].iter().rev().copied(), cells.get(column + 1).copied(), ACROSS);
            patch.remove(cell);
        }
        patch.remove(self.columns[column]);
        self.grow(patch, [-self.number(self.columns[column], "w"), 0]);
        Ok(())
    }

    fn taller(&self, patch: &mut Patch, row: usize, by: i64) -> Result<()> {
        let tr = *self.rows.get(row).ok_or_else(|| Error::Invalid("that row is not there any more".into()))?;
        let was = self.number(tr, "h");
        let by = by.max(-was);
        if by != 0 {
            patch.set_attr(tr, "h", &(was + by).to_string());
            self.grow(patch, [0, by]);
        }
        Ok(())
    }
}

impl Deck {
    /// Changes a table. False when nothing of it would stay, and then it is as it was.
    pub(crate) fn change_table(&mut self, index: usize, key: ShapeKey, change: &Change) -> Result<bool> {
        let wide = self.size()?.0;
        let left = self.listed(index, key)?.place.map_or(0, |p| p.x as i64);
        let mut stays = true;
        self.edit_shape(index, key, |doc, patch, node| {
            let grid = Grid::read(doc, node)?;
            match *change {
                Change::AddRow { at, after } => grid.add_row(patch, at, after),
                Change::AddColumn { at, after } => grid.add_column(patch, at, after, wide - left),
                Change::RemoveRow { .. } if grid.rows.len() == 1 => {
                    stays = false;
                    Ok(())
                }
                Change::RemoveColumn { .. } if grid.columns.len() == 1 => {
                    stays = false;
                    Ok(())
                }
                Change::RemoveRow { at } => grid.remove_row(patch, at),
                Change::RemoveColumn { at } => grid.remove_column(patch, at),
                Change::Edge { column, by } => {
                    let width = |c: usize| grid.columns.get(c).map(|&n| (n, grid.number(n, "w")));
                    let (one, w) = width(column).ok_or_else(|| Error::Invalid("that column is not there any more".into()))?;
                    let next = width(column + 1);
                    let by = by.max(1 - w).min(next.map_or(i64::MAX, |(_, w)| w - 1));
                    patch.set_attr(one, "w", &(w + by).to_string());
                    match next {
                        Some((next, w)) => patch.set_attr(next, "w", &(w - by).to_string()),
                        None => grid.grow(patch, [by, 0]),
                    }
                    Ok(())
                }
                Change::Height { row, by } => grid.taller(patch, row, by),
            }
        })?;
        Ok(stays)
    }

    /// The row of a cell got taller with its text.
    pub(crate) fn grow_row(&mut self, index: usize, key: ShapeKey, [row, column]: [usize; 2], by: i64) -> Result<()> {
        self.edit_shape(index, key, |doc, patch, node| {
            let grid = Grid::read(doc, node)?;
            let last = (row + grid.span(grid.at(row, column)?, DOWN) - 1).min(grid.rows.len() - 1);
            grid.taller(patch, last, by)
        })
    }

    /// A new table: in the first empty place for one, or in the middle of the slide. `ours`: with the look of those of a script.
    pub(crate) fn add_table(&mut self, index: usize, rows: usize, columns: usize, lang: &str, ours: bool) -> Result<ShapeKey> {
        let (rows, columns) = (rows.clamp(1, 75), columns.clamp(1, 75));
        let (wide, tall) = self.size()?;
        let holes = if ours { Vec::new() } else { self.shape_views(index)? };
        let hole = holes.into_iter().find(|v| v.empty.is_some() && matches!(v.placeholder.as_deref(), Some("obj" | "tbl")));
        let used = self.related(&self.main.clone(), "tableStyles").and_then(|part| self.text(&part).ok());
        let usual = used.as_deref().and_then(|t| crate::para::attribute(&t[t.find("tblStyleLst")?..], "def")).unwrap_or(USUAL).to_string();
        let name = if lang.to_ascii_lowercase().starts_with("es") { "Tabla" } else { "Table" };
        let lang = crate::xml::escape_attr(lang);
        let make = |doc: &Doc, id: u32, ph: &str| {
            let a = a_prefix(doc);
            let p = qualified(doc, doc.root().unwrap_or(0)).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
            let (x, w) = hole.as_ref().map_or((wide / 6, wide * 2 / 3), |h| (h.x as i64, h.w as i64));
            let column = w / columns as i64;
            let (tbl, h) = if ours {
                let props = format!("<{a}rPr lang=\"{lang}\"/>");
                let line = Para::join(vec![Para::after(None, &a, &props); columns], '\t', &a);
                let (xml, h) = table::write(&vec![(&line, None); rows], None, w / 9525, tall / 9525 * 3 / 4, &a, &props);
                (xml, h * 9525)
            } else {
                let cell = format!("<{a}tc><{a}txBody><{a}bodyPr/><{a}lstStyle/><{a}p><{a}endParaRPr lang=\"{lang}\"/></{a}p></{a}txBody><{a}tcPr/></{a}tc>").repeat(columns);
                let all = format!("<{a}tr h=\"{ROW}\">{cell}</{a}tr>").repeat(rows);
                let grid = format!("<{a}gridCol w=\"{column}\"/>").repeat(columns);
                (format!("<{a}tbl><{a}tblPr firstRow=\"1\" bandRow=\"1\"><{a}tableStyleId>{usual}</{a}tableStyleId></{a}tblPr><{a}tblGrid>{grid}</{a}tblGrid>{all}</{a}tbl>"), ROW * rows as i64)
            };
            let y = hole.as_ref().map_or((tall - h) / 2, |hole| hole.y as i64);
            let place = xfrm_xml(&a, &Local { x: x as f64, y: y.max(0) as f64, w: if ours { w / 9525 * 9525 } else { column * columns as i64 } as f64, h: h as f64, rot: 0.0, flip_h: false, flip_v: false });
            let place = place.replacen(&format!("<{a}xfrm"), &format!("<{p}xfrm"), 1).replace(&format!("</{a}xfrm>"), &format!("</{p}xfrm>"));
            bind(doc, format!("<{p}graphicFrame><{p}nvGraphicFramePr><{p}cNvPr id=\"{id}\" name=\"{name} {id}\"/><{p}cNvGraphicFramePr><{a}graphicFrameLocks noGrp=\"1\"/></{p}cNvGraphicFramePr><{p}nvPr>{ph}</{p}nvPr></{p}nvGraphicFramePr>{place}<{a}graphic><{a}graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/table\">{tbl}</{a}graphicData></{a}graphic></{p}graphicFrame>"))
        };
        let Some(hole) = &hole else {
            return Ok(ShapeKey { id: self.on_top(index, |doc, id| Ok(make(doc, id, "")))?, nth: 0 });
        };
        let key = ShapeKey { id: hole.id, nth: hole.nth };
        self.edit_shape(index, key, |doc, patch, node| {
            let ph = shapes::nv(doc, node).and_then(|n| path(doc, n, &["nvPr", "ph"])).map_or("", |n| &doc.src[doc.span(n)]);
            patch.replace(doc.span(outer(doc, node)), make(doc, hole.id, ph));
            Ok(())
        })?;
        Ok(key)
    }
}
