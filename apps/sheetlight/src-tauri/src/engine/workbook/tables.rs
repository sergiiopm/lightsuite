//! The tables of the workbook and the formulas that name them.
//!
//! The engine turns `Ventas[Total]` into `$G$4:$G$33` when it reads it, and from then on nobody knows
//! that it was the table: a new row before the totals is left out, and the file ends up with a
//! formula that Excel does not accept there. This module knows where each table is after inserting and
//! deleting, keeps the text of those formulas, and works out the cells they stand for.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use ironcalc_base::types::Cell;

use super::shift::{Held, Kept, Repair};
use super::history::Batch;
use super::{ic_col, ic_row, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::package::Package;
use crate::xlsx_package::patch::refs::{move_calculated, rewrite_tables, sheet_prefix, shift_cell, translate, Fate, Fates};
use crate::xlsx_package::patch::structure::table_shape;
use crate::xlsx_package::patch::{table_headers, Shift};
use crate::xlsx_package::{a1, xml};

/// Formulas that name a table, by their cell.
pub type Named = BTreeMap<(u32, u32), Arc<str>>;

type TablePlan = (Option<Repair>, Arc<Vec<Table>>, HashMap<SheetId, Arc<Named>>);

#[derive(Debug, Clone, PartialEq)]
pub struct Table {
    pub name: String,
    pub sheet: SheetId,
    pub range: CellRange,
    pub header: bool,
    pub totals: bool,
    pub columns: Vec<String>,
    /// The formulas of the calculated columns, as they are written.
    pub calculated: Vec<Option<String>>,
}

impl Table {
    fn data(&self) -> (u32, u32) {
        let first = self.range.r0 + u32::from(self.header);
        (first, (self.range.r1 - u32::from(self.totals)).max(first))
    }

    fn shifted(&self, shift: &Shift) -> Option<Table> {
        let shape = table_shape(self.range, self.header, self.totals, std::slice::from_ref(shift))?;
        let mut taken: HashSet<String> = self.columns.iter().map(|c| c.to_lowercase()).collect();
        let columns = shape.columns.iter().map(|c| match c.and_then(|i| self.columns.get(i)) {
            Some(name) => name.clone(),
            None => new_column(&mut taken),
        });
        let calculated = shape.columns.iter().map(|c| self.calculated.get((*c)?)?.clone()).collect();
        Some(Table { range: shape.range, header: shape.header, totals: shape.totals, columns: columns.collect(), calculated, ..self.clone() })
    }
}

/// `Columna1`, `Columna2`… The first one that is free.
pub fn new_column(taken: &mut HashSet<String>) -> String {
    let name = (1..).map(|n| format!("Columna{n}")).find(|n| !taken.contains(&n.to_lowercase())).unwrap_or_default();
    taken.insert(name.to_lowercase());
    name
}

/// Rows and columns that a group (`[[#Totals],[a]:[b]]`) asks for.
#[derive(Debug, Default, PartialEq)]
struct Asked {
    all: bool,
    headers: bool,
    data: bool,
    totals: bool,
    this_row: bool,
    columns: Option<(String, String)>,
}

impl Asked {
    fn read(group: &str) -> Option<Asked> {
        let mut out = Asked::default();
        if group.is_empty() {
            return Some(out);
        }
        let inner = group.strip_prefix('[')?.strip_suffix(']')?.trim();
        let mut names: Vec<String> = Vec::new();
        let mut item = |text: &str| -> Option<()> {
            match text.to_ascii_lowercase().as_str() {
                "#all" => out.all = true,
                "#headers" => out.headers = true,
                "#data" => out.data = true,
                "#totals" => out.totals = true,
                "#this row" => out.this_row = true,
                _ if text.starts_with(['#', '@']) => return None,
                _ => names.push(unescaped(text)),
            }
            Some(())
        };
        if inner.starts_with('[') {
            let mut rest = inner;
            while !rest.is_empty() {
                let end = closing(rest)?;
                item(&rest[1..end])?;
                rest = rest[end + 1..].trim_start_matches([',', ':', ' ']);
            }
        } else if !inner.is_empty() {
            item(inner)?;
        }
        out.columns = match names.len() {
            0 => None,
            1 => Some((names[0].clone(), names[0].clone())),
            2 => Some((names[0].clone(), names[1].clone())),
            _ => return None,
        };
        Some(out)
    }
}

/// Where the bracket that `text` opens is closed. `'` takes the next character as it is.
fn closing(text: &str) -> Option<usize> {
    let mut escaped = false;
    for (at, c) in text.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\'' => escaped = true,
            ']' => return Some(at),
            '[' if at > 0 => return None,
            '[' => {}
            _ if at == 0 => return None,
            _ => {}
        }
    }
    None
}

fn unescaped(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut chars = name.chars();
    while let Some(c) = chars.next() {
        out.push(if c == '\'' { chars.next().unwrap_or(c) } else { c });
    }
    out
}

/// The cells that `Table[group]` stands for in a formula of `row`, and whether only its row counts.
fn cells_of(table: &Table, group: &str, row: u32) -> Option<(CellRange, bool)> {
    let asked = Asked::read(group)?;
    let (first, last) = table.data();
    let (r0, r1) = if asked.this_row {
        (row, row)
    } else if asked.all {
        (table.range.r0, table.range.r1)
    } else {
        if (asked.headers && !table.header) || (asked.totals && !table.totals) {
            return None;
        }
        let data = asked.data || !(asked.headers || asked.totals);
        let from = if asked.headers { table.range.r0 } else if data { first } else { table.range.r1 };
        let to = if asked.totals { table.range.r1 } else if data { last } else { table.range.r0 };
        (from, to)
    };
    let (c0, c1) = match &asked.columns {
        None => (table.range.c0, table.range.c1),
        Some((a, b)) => {
            let find = |name: &str| table.columns.iter().position(|c| c.to_lowercase() == name.to_lowercase()).map(|i| table.range.c0 + i as u32);
            let (a, b) = (find(a)?, find(b)?);
            (a.min(b), a.max(b))
        }
    };
    Some((CellRange { r0, c0, r1, c1 }, asked.this_row))
}

/// The formula as it is when it is dragged `cols` columns to the side: a column that is named alone
/// goes on to the next ones and starts again after the last. Columns named with `:` stay.
pub(super) fn dragged(formula: &str, tables: &[Table], cols: i64) -> String {
    let next = |name: &str, group: &str| -> Option<(String, String)> {
        let table = tables.iter().find(|t| t.name.eq_ignore_ascii_case(name))?;
        let (one, last) = Asked::read(group)?.columns?;
        if one != last || group.contains("]:[") {
            return None;
        }
        let at = table.columns.iter().position(|c| c.to_lowercase() == one.to_lowercase())? as i64;
        let column = &table.columns[(at + cols).rem_euclid(table.columns.len() as i64) as usize];
        let mut escaped = String::new();
        for c in column.chars() {
            if matches!(c, '[' | ']' | '#' | '\'' | '@') {
                escaped.push('\'');
            }
            escaped.push(c);
        }
        // The name of the column goes last.
        let many = group.starts_with("[[");
        let start = if many { group.rfind(",[").map_or(1, |p| p + 1) } else { 0 };
        Some((name.to_string(), format!("{}[{escaped}]{}", &group[..start], if many { "]" } else { "" })))
    };
    rewrite_tables(formula, next).unwrap_or_else(|| formula.to_string())
}

/// The same formula without what changes from one way of writing it to another.
fn plain(formula: &str) -> String {
    let mut out = String::with_capacity(formula.len());
    let mut text = false;
    for c in formula.trim_start_matches('=').chars() {
        if c == '"' {
            text = !text;
        }
        if text {
            out.push(c);
        } else if !matches!(c, ' ' | '\n' | '\r' | '$' | '\'' | '@') {
            out.extend(c.to_uppercase());
        }
    }
    for prefix in ["_XLFN.", "_XLWS.", "_XLPM."] {
        out = out.replace(prefix, "");
    }
    out
}

/// Formulas of a sheet of the file that name one of its tables.
pub fn in_file(sheet: &str, tables: &[Table]) -> Named {
    let mut out = Named::new();
    // Text and cell of the shared formulas that name a table.
    let mut shared: HashMap<&str, (String, (u32, u32))> = HashMap::new();
    let cell_at = |at: usize| {
        let start = sheet[..at].rfind("<c ")?;
        let tag = &sheet[start + 3..start + sheet[start..].find('>')?];
        a1::parse_range(&xml::attr(tag, "r")?).map(|r| (r.r0, r.c0))
    };
    let mut from = 0;
    while let Some(at) = memchr::memchr(b'[', &sheet.as_bytes()[from..]).map(|p| p + from) {
        from = at + 1;
        let Some(start) = sheet[..at].rfind('<').filter(|s| sheet[*s..].starts_with("<f>") || sheet[*s..].starts_with("<f ")) else { continue };
        let (Some(open), Some(end)) = (sheet[start..].find('>').map(|p| p + start), sheet[at..].find("</f>").map(|p| p + at)) else { continue };
        from = end;
        let text = format!("={}", xml::unescape(&sheet[open + 1..end]));
        let mut any = false;
        rewrite_tables(&text, |name, _| {
            any |= tables.iter().any(|t| t.name.eq_ignore_ascii_case(name));
            None
        });
        let Some(cell) = cell_at(start).filter(|_| any) else { continue };
        if let Some(si) = xml_value(&sheet[start..open], "si") {
            shared.insert(si, (text.clone(), cell));
        }
        out.insert(cell, text.into());
    }
    for (si, (text, home)) in &shared {
        for (at, _) in sheet.match_indices(&format!("si=\"{si}\"")) {
            let Some(cell) = cell_at(at).filter(|c| c != home) else { continue };
            out.entry(cell).or_insert_with(|| translate(text, i64::from(cell.0) - i64::from(home.0), i64::from(cell.1) - i64::from(home.1)).into());
        }
    }
    out
}

fn xml_value<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let at = tag.find(&format!(" {name}=\""))? + name.len() + 3;
    tag[at..].split('"').next()
}

impl WorkbookBackend {
    /// The tables as the file has them, and the formulas that name them.
    pub(super) fn read_tables(&mut self, pkg: &Package) {
        let mut tables = Vec::new();
        for table in self.model().workbook.tables.values() {
            let sheet = self.model().workbook.worksheets.iter().find(|ws| ws.name == table.sheet_name).map(|ws| ws.sheet_id);
            let (Some(sheet), Some(range)) = (sheet, a1::parse_range(&table.reference)) else { continue };
            tables.push(Table {
                name: table.display_name.clone(),
                sheet,
                range,
                header: table.header_row_count > 0,
                totals: table.totals_row_count > 0,
                columns: table.columns.iter().map(|c| c.name.clone()).collect(),
                calculated: Vec::new(),
            });
        }
        if tables.is_empty() {
            return;
        }
        tables.sort_by(|a, b| a.name.cmp(&b.name));
        let ids: Vec<SheetId> = self.model().workbook.worksheets.iter().map(|ws| ws.sheet_id).collect();
        for (id, (_, path)) in ids.into_iter().zip(pkg.worksheets()) {
            for part in table_headers(pkg, &path) {
                if let Some(table) = tables.iter_mut().find(|t| t.name.eq_ignore_ascii_case(&part.name)) {
                    table.calculated = part.calculated;
                }
            }
            let Some(text) = pkg.view(&path) else { continue };
            let named = in_file(&text, &tables);
            if !named.is_empty() {
                self.extra_mut(id).named = Arc::new(named);
            }
        }
        self.meta.tables = Arc::new(tables);
    }

    /// A formula with the cells that its tables stand for, seen from a row of a sheet. `None` when it
    /// names no table, or something the table does not have.
    pub(super) fn without_tables(&self, formula: &str, tables: &[Table], sheet: SheetId, row: u32) -> Option<String> {
        let mut unknown = false;
        let out = rewrite_tables(formula, |name, group| {
            let table = tables.iter().find(|t| t.name.eq_ignore_ascii_case(name))?;
            let Some((range, this_row)) = cells_of(table, group, row) else {
                unknown = true;
                return None;
            };
            if this_row && !(table.data().0..=table.data().1).contains(&row) {
                return Some(("#VALUE!".to_string(), String::new()));
            }
            let prefix = if table.sheet == sheet { String::new() } else { sheet_prefix(&self.worksheet(table.sheet).ok()?.name) };
            let mark = if this_row { "" } else { "$" };
            let corner = |r: u32, c: u32| format!("${}{mark}{}", a1::column_name(c), r + 1);
            let first = corner(range.r0, range.c0);
            let last = corner(range.r1, range.c1);
            Some((if first == last { format!("{prefix}{first}") } else { format!("{prefix}{first}:{last}") }, String::new()))
        });
        out.filter(|_| !unknown)
    }

    /// The text with tables of the formula of a cell, if that is still its formula.
    pub(super) fn named_formula(&self, sheet: SheetId, row: u32, col: u32) -> Option<Arc<str>> {
        let text = self.extra(sheet)?.named.get(&(row, col))?;
        let index = self.sheet_index(sheet).ok()?;
        let now = self.model().get_cell_formula(index, ic_row(row), ic_col(col)).ok().flatten()?;
        let same = plain(&self.without_tables(text, &self.meta.tables, sheet, row)?) == plain(&now);
        same.then(|| text.clone())
    }

    /// Remembers that a formula was written with tables.
    pub(super) fn set_named(&mut self, sheet: SheetId, row: u32, col: u32, text: Arc<str>) {
        Arc::make_mut(&mut self.extra_mut(sheet).named).insert((row, col), text);
    }

    /// After copying formulas that name tables: the copies name them too, and use the cells that the
    /// tables have for them, which are not always those of the engine.
    pub(super) fn follow_tables(&mut self, b: &mut Batch, sheet: SheetId, copies: Vec<((u32, u32), String)>) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        for ((row, col), text) in copies {
            let Some(cells) = self.without_tables(&text, &self.meta.tables, sheet, row) else { continue };
            self.set_named(sheet, row, col, text.into());
            let array = matches!(self.worksheet(sheet)?.cell(ic_row(row), ic_col(col)).as_deref(), Some(Cell::ArrayFormula { .. }));
            if array || self.named_formula(sheet, row, col).is_some() {
                continue;
            }
            let style = self.model().get_style_for_cell(index, ic_row(row), ic_col(col)).map_err(super::ic_error)?;
            self.write_raw(b, index, ic_row(row), ic_col(col), &cells)?;
            self.write_styles(b, index, CellRange { r0: row, c0: col, r1: row, c1: col }, |_, _, s| {
                *s = style.clone();
                Ok(())
            })?;
        }
        Ok(())
    }

    /// The formula of a cell as Excel writes it (`written`), with its tables back in their place.
    pub(super) fn with_tables(&self, sheet: SheetId, row: u32, col: u32, written: &str) -> Option<String> {
        let text = self.named_formula(sheet, row, col)?;
        let (mut out, mut from) = (written.to_string(), 0);
        let mut found = true;
        rewrite_tables(&text, |name, group| {
            let one = format!("{name}{group}");
            let cells = self.without_tables(&one, &self.meta.tables, sheet, row)?;
            // The engine may write a cell of this row with or without its mark.
            let at = [cells.clone(), cells.replace('$', "")].iter().find_map(|c| out[from..].find(c.as_str()).map(|p| (p + from, c.len())));
            match at {
                Some((at, len)) => {
                    out.replace_range(at..at + len, &one);
                    from = at + one.len();
                }
                None => found = false,
            }
            None
        });
        found.then_some(out)
    }

    /// Before inserting or deleting: what puts right the formulas with tables that will need other
    /// cells than the ones the engine gives them, the tables as they will be, and the formulas that
    /// will name them.
    pub(super) fn plan_tables(&self, sheet: SheetId, shift: Shift) -> EngineResult<TablePlan> {
        let mut repair = Repair { sheet, only_cells: true, ..Repair::default() };
        let old = self.meta.tables.clone();
        let mut formulas = HashMap::new();
        let log = [shift];
        // What the engine will do, which knows nothing of the tables.
        let plainly = [Shift { table: None, ..shift }];
        let new: Arc<Vec<Table>> = if old.iter().any(|t| t.sheet == sheet) {
            Arc::new(old.iter().filter_map(|t| if t.sheet == sheet { t.shifted(&shift) } else { Some(t.clone()) }).collect())
        } else {
            old.clone()
        };
        let mut fates = Fates::default();
        fates.insert(&self.worksheet(sheet)?.name, Fate { log: log.to_vec(), ..Fate::default() });
        let mut new = new;
        if new.iter().any(|t| t.calculated.iter().any(Option::is_some)) {
            for table in Arc::make_mut(&mut new) {
                let own: &[Shift] = if table.sheet == sheet { &log } else { &[] };
                let before = old.iter().find(|t| t.name == table.name).map_or((0, 0), Table::data);
                let after = table.data().0;
                for formula in table.calculated.iter_mut().flatten() {
                    *formula = move_calculated(formula, before, after, own, |f| fates.rewrite(f, own));
                }
            }
        }
        let mut engine_fates = Fates::default();
        engine_fates.insert(&self.worksheet(sheet)?.name, Fate { log: plainly.to_vec(), ..Fate::default() });
        if shift.table.is_some() {
            self.grow_with_table(sheet, shift, &fates, &engine_fates, &mut repair)?;
        }
        for ws in &self.model().workbook.worksheets {
            let id = ws.sheet_id;
            let Some(named) = self.extra(id).map(|e| &e.named).filter(|n| !n.is_empty()) else { continue };
            let own: &[Shift] = if id == sheet { &log } else { &[] };
            let mut moved = Named::new();
            for ((row, col), text) in named.iter() {
                let Some((r, c)) = shift_cell(*row, *col, own) else { continue };
                let after_text = fates.rewrite(text, own).map_or_else(|| text.clone(), Arc::from);
                moved.insert((r, c), after_text.clone());
                let (Some(before), Some(after)) = (self.without_tables(text, &old, id, *row), self.without_tables(&after_text, &new, id, r)) else { continue };
                let engine = engine_fates.rewrite(&before, if id == sheet { &plainly } else { &[] }).unwrap_or_else(|| before.clone());
                if engine == after || self.named_formula(id, *row, *col).is_none() {
                    continue;
                }
                let index = self.sheet_index(id)?;
                let Some(now) = self.model().get_cell_formula(index, ic_row(*row), ic_col(*col)).ok().flatten() else { continue };
                // The one with the tables says more.
                repair.after.retain(|k| (k.sheet, k.row, k.col) != (id, ic_row(r), ic_col(c)));
                repair.before.retain(|k| (k.sheet, k.row, k.col) != (id, ic_row(*row), ic_col(*col)));
                let kept = Kept { sheet: id, row: ic_row(r), col: ic_col(c), held: self.held_formula(index, ic_row(*row), ic_col(*col), after) };
                repair.after.push(kept);
                repair.before.push(Kept { sheet: id, row: ic_row(*row), col: ic_col(*col), held: self.held_formula(index, ic_row(*row), ic_col(*col), now) });
            }
            formulas.insert(id, Arc::new(moved));
        }
        Ok(((!repair.after.is_empty()).then_some(repair), new, formulas))
    }

    /// The table whose rows of data grow when these rows are inserted at one of its edges.
    pub(super) fn growing_table(&self, sheet: SheetId, index: u32) -> Option<CellRange> {
        self.meta.tables.iter().filter(|t| t.sheet == sheet).find_map(|t| {
            let (r0, r1) = t.data();
            let edge = (t.header && index == r0) || (t.totals && index == r1 + 1);
            edge.then_some(CellRange { r0, r1, ..t.range })
        })
    }

    /// The formulas that refer to all the rows of the table by their cells.
    fn grow_with_table(&self, sheet: SheetId, shift: Shift, fates: &Fates, engine: &Fates, repair: &mut Repair) -> EngineResult<()> {
        let model = self.model();
        let (log, plainly) = ([shift], [Shift { table: None, ..shift }]);
        for (index, ws) in model.workbook.worksheets.iter().enumerate() {
            let own = ws.sheet_id == sheet;
            for (row, col, cell) in ws.sheet_data.cells() {
                if cell.get_formula().is_none() {
                    continue;
                }
                let Ok(Some(text)) = model.get_cell_formula(index as u32, row, col) else { continue };
                let rewrite = |fates: &Fates, log: &[Shift]| fates.rewrite(&text, if own { log } else { &[] });
                let after = rewrite(fates, &log);
                if after == rewrite(engine, &plainly) {
                    continue;
                }
                let Some(after) = after else { continue };
                let place = if own { shift_cell((row - 1) as u32, (col - 1) as u32, &log) } else { Some(((row - 1) as u32, (col - 1) as u32)) };
                let Some((r, c)) = place else { continue };
                repair.after.push(Kept { sheet: ws.sheet_id, row: ic_row(r), col: ic_col(c), held: self.held_formula(index as u32, row, col, after) });
                repair.before.push(Kept { sheet: ws.sheet_id, row, col, held: self.held_formula(index as u32, row, col, text) });
            }
        }
        Ok(())
    }

    /// The new rows of a table get the formulas of its calculated columns, as in Excel.
    pub(super) fn fill_calculated(&mut self, b: &mut Batch, sheet: SheetId, first: u32, count: u32) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        for table in self.meta.tables.clone().iter().filter(|t| t.sheet == sheet) {
            let (top, bottom) = table.data();
            if first < top || first + count - 1 > bottom {
                continue;
            }
            for (i, formula) in table.calculated.iter().enumerate() {
                let Some(formula) = formula.as_ref().filter(|f| !f.contains("#REF!")) else { continue };
                let col = table.range.c0 + i as u32;
                // The formula of the table is said from its first row. One without tables may be old:
                // the one of a neighbour counts.
                let model = if formula.contains('[') {
                    Some((formula.clone(), top))
                } else {
                    [first + count, first.wrapping_sub(1)].into_iter().filter(|r| (top..=bottom).contains(r)).find_map(|r| {
                        self.model().get_cell_formula(index, ic_row(r), ic_col(col)).ok().flatten().map(|f| (f, r))
                    })
                };
                let Some((text, from)) = model else { continue };
                for row in first..first + count {
                    let input = translate(&text, i64::from(row) - i64::from(from), 0);
                    if self.write_input(b, index, ic_row(row), ic_col(col), &input).is_err() {
                        self.ic(b, |um| um.set_user_input(index, ic_row(row), ic_col(col), ""))?;
                    }
                }
            }
        }
        Ok(())
    }

    pub(super) fn held_formula(&self, sheet: u32, row: i32, col: i32, text: String) -> Held {
        use ironcalc_base::types::{ArrayKind, Cell};
        match self.model().workbook.worksheets[sheet as usize].cell(row, col).as_deref() {
            Some(Cell::ArrayFormula { r, kind: ArrayKind::Cse, .. }) => Held::Array(text, r.0, r.1),
            _ => Held::Formula(text),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table() -> Table {
        Table {
            name: "Ventas".into(),
            sheet: 1,
            range: CellRange { r0: 2, c0: 1, r1: 10, c1: 3 },
            header: true,
            totals: true,
            columns: vec!["Fecha".into(), "Uds [x]".into(), "Total".into()],
            calculated: Vec::new(),
        }
    }

    #[test]
    fn groups_ask_for_cells() {
        let t = table();
        let at = |group: &str| cells_of(&t, group, 5).map(|(r, _)| a1::format_range(r));
        assert_eq!(at("").as_deref(), Some("B4:D10"));
        assert_eq!(at("[]").as_deref(), Some("B4:D10"));
        assert_eq!(at("[Total]").as_deref(), Some("D4:D10"));
        assert_eq!(at("[Uds '[x']]").as_deref(), Some("C4:C10"));
        assert_eq!(at("[#All]").as_deref(), Some("B3:D11"));
        assert_eq!(at("[[#Headers],[total]]").as_deref(), Some("D3"));
        assert_eq!(at("[[#Totals],[Fecha]:[Total]]").as_deref(), Some("B11:D11"));
        assert_eq!(at("[[#Headers],[#Data],[Total]]").as_deref(), Some("D3:D10"));
        assert_eq!(at("[[#This Row],[Total]]").as_deref(), Some("D6"));
        assert_eq!(at("[Otra]"), None);
    }

    #[test]
    fn formulas_that_name_tables_are_found() {
        let sheet = r#"<c r="A1" t="s"><v>[1]</v></c><c r="E4"><f>SUM(Ventas[Total])&amp;"a"</f><v>1</v></c><c r="F4"><f t="shared" ref="F4:F5" si="0">Ventas[[#This Row],[Total]]*A4</f></c><c r="F5"><f t="shared" si="0"/></c><c r="G4"><f>[1]Hoja1!A1</f></c>"#;
        let found = in_file(sheet, &[table()]);
        let list: Vec<(String, &str)> = found.iter().map(|((r, c), t)| (a1::cell_name(*r, *c), &**t)).collect();
        assert_eq!(
            list,
            [
                ("E4".to_string(), "=SUM(Ventas[Total])&\"a\""),
                ("F4".to_string(), "=Ventas[[#This Row],[Total]]*A4"),
                ("F5".to_string(), "=Ventas[[#This Row],[Total]]*A5"),
            ]
        );
    }
}
