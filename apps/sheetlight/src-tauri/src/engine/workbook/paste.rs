//! Paste (internal clips, TSV text, HTML tables from Excel / Google Sheets /
//! LibreOffice), cell shifting (insert/delete cells) and the block writers
//! built on IronCalc's clipboard paste (one undo entry, formulas shifted,
//! styles and links carried).

use std::collections::HashMap;

use ironcalc_base::types::{Link, Style};

use super::clipboard::{take_clip, Clip};
use super::copied_rules::{From, How};
use super::display::is_error_code;
use super::formulas::moved;
use super::history::Batch;
use super::move_cells::Going;
use super::locale_in::{parse_local, LocalValue};
use super::outside::{self, Writing};
use super::ops::{invalid, plain_number};
use super::styles::{color_in, h_align_in, v_align_in};
use super::{area, ic_col, ic_row, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::patch::refs::{translate, Part, Shift};

/// One cell for the block writers.
#[derive(Debug, Clone)]
pub(crate) struct CellData {
    /// IronCalc-ready input ("" clears).
    pub text: String,
    pub style: Style,
    pub link: Option<Link>,
    pub is_spill: bool,
}

/// 1-based inclusive rectangle `(r0, c0, r1, c1)`.
type Rect1 = (i32, i32, i32, i32);

fn clipboard_value(cells: &HashMap<(i32, i32), CellData>) -> EngineResult<ironcalc_base::ClipboardData> {
    let mut rows = serde_json::Map::new();
    for ((row, col), cell) in cells {
        let entry = rows
            .entry(row.to_string())
            .or_insert_with(|| serde_json::Value::Object(serde_json::Map::new()));
        if let serde_json::Value::Object(map) = entry {
            map.insert(
                col.to_string(),
                serde_json::json!({
                    "text": cell.text,
                    "is_spill": cell.is_spill,
                    "style": cell.style,
                    "link": cell.link,
                }),
            );
        }
    }
    serde_json::from_value(serde_json::Value::Object(rows))
        .map_err(|e| EngineError::internal(format!("Portapapeles no válido: {e}")))
}

impl WorkbookBackend {
    /// IronCalc paste of `cells` (keyed by 1-based *source* position inside
    /// `source`) anchored at `anchor` on `target_sheet`. Relative references
    /// shift by `anchor - source origin`; `cut` moves instead (and updates
    /// references to the moved cells).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn paste_cells(
        &mut self,
        b: &mut Batch,
        target_sheet: u32,
        anchor: (i32, i32),
        source_sheet: u32,
        source: Rect1,
        cells: &HashMap<(i32, i32), CellData>,
        cut: bool,
    ) -> EngineResult<()> {
        let data = clipboard_value(cells)?;
        let one = CellRange { r0: (anchor.0 - 1) as u32, c0: (anchor.1 - 1) as u32, r1: (anchor.0 - 1) as u32, c1: (anchor.1 - 1) as u32 };
        self.select(target_sheet, one)?;
        let formats = |this: &Self| this.model().workbook.worksheets.get(target_sheet as usize).map_or(0, |ws| ws.conditional_formatting.len());
        let before = formats(self);
        self.ic(b, |um| um.paste_from_clipboard(source_sheet, source, &data, cut))?;
        // The engine repeats the conditional formats in each paste. `copy_rules` does it as Excel.
        for index in (before..if cut { before } else { formats(self) }).rev() {
            self.ic(b, |um| um.delete_conditional_formatting(target_sheet, index as u32))?;
        }
        Ok(())
    }

    /// Rewrites a block in place (no shifting): a zero-distance cut, which
    /// avoids duplicating conditional formats. Every cell of `rect` must be
    /// in `cells` (missing ones are cleared).
    pub(crate) fn write_block_in_place(
        &mut self,
        b: &mut Batch,
        sheet: u32,
        rect: Rect1,
        cells: &HashMap<(i32, i32), CellData>,
    ) -> EngineResult<()> {
        self.paste_cells(b, sheet, (rect.0, rect.1), sheet, rect, cells, true)
    }

    /// Current content of a rectangle as `CellData` (inputs re-enterable).
    pub(crate) fn read_cells(&self, sheet_index: u32, rect: Rect1) -> EngineResult<HashMap<(i32, i32), CellData>> {
        let model = self.model();
        let ws = &model.workbook.worksheets[sheet_index as usize];
        let mut out = HashMap::new();
        for row in rect.0..=rect.2 {
            for col in rect.1..=rect.3 {
                let style = model.get_style_for_cell(sheet_index, row, col).map_err(super::ic_error)?;
                let cell = ws.cell(row, col);
                let is_spill = matches!(cell.as_deref(), Some(ironcalc_base::types::Cell::SpillCell { .. }));
                let text = match &cell {
                    Some(c) if c.has_formula() => model.get_localized_cell_content(sheet_index, row, col).unwrap_or_default(),
                    Some(c) if !is_spill => self.retype(&super::display::raw_value(c, &model.workbook.shared_strings)),
                    _ => String::new(),
                };
                out.insert((row, col), CellData { text, style, link: ws.links.get(&(row, col)).cloned(), is_spill });
            }
        }
        Ok(out)
    }

    pub(crate) fn op_paste(&mut self, b: &mut Batch, sheet: SheetId, target: CellRange, source: &PasteSource, mode: PasteMode) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        match source {
            PasteSource::Internal { clip_id, cut } => {
                let clip = take_clip(*clip_id).ok_or_else(|| invalid("El contenido copiado ya no está disponible."))?;
                self.paste_internal(b, sheet, index, target, &clip, *cut, mode)
            }
            PasteSource::Text { text } => {
                let grid = parse_tsv(text);
                let cells = outside::read(Writing::of_windows(), |writing| {
                    let cells = grid.iter().map(|row| row.iter().map(|text| ExtCell::from_text(text.clone(), writing)).collect()).collect();
                    HtmlTable { cells, merges: Vec::new() }
                })
                .cells;
                self.paste_external(b, sheet, index, target, cells, Vec::new(), mode)
            }
            PasteSource::Html { html, spreadsheet } => {
                let mut table = outside::read(Writing::of_windows(), |writing| parse_html_table(html, writing));
                if let Some(spreadsheet) = spreadsheet {
                    table = outside::with_values(table, spreadsheet, !html.contains("mso-number-format"));
                }
                if table.cells.is_empty() {
                    return Err(invalid("El portapapeles no contiene una tabla."));
                }
                self.paste_external(b, sheet, index, target, table.cells, table.merges, mode)
            }
        }
    }

    /// Tile anchors for a paste of `h`×`w` into `target` (Excel: tile when
    /// the target is a multiple of the source, else paste once). Whole rows go once on whole rows,
    /// and whole columns on whole columns.
    fn anchors(target: CellRange, h: u32, w: u32, whole: (bool, bool)) -> EngineResult<Vec<(u32, u32)>> {
        let mut size = (target.r1 - target.r0 + 1, target.c1 - target.c0 + 1);
        if whole.0 && super::full_rows(&target) {
            size.1 = w;
        }
        if whole.1 && super::full_cols(&target) {
            size.0 = h;
        }
        let (th, tw) = size;
        if (th > h || tw > w) && th % h == 0 && tw % w == 0 {
            let times = u64::from(th / h) * u64::from(tw / w);
            if times > 100_000 {
                return Err(EngineError::new(EngineErrorCode::TooLarge, "Lo copiado se repetiría demasiadas veces. Selecciona menos celdas de destino."));
            }
            let mut out = Vec::new();
            for i in 0..th / h {
                for j in 0..tw / w {
                    out.push((target.r0 + i * h, target.c0 + j * w));
                }
            }
            Ok(out)
        } else {
            Ok(vec![(target.r0, target.c0)])
        }
    }

    /// One row pasted over several goes only to those that a filter leaves in sight. A block of several
    /// rows is written together, as in Excel.
    fn visible_anchors(&self, sheet: SheetId, target: CellRange, h: u32, w: u32, whole: (bool, bool)) -> EngineResult<Vec<(u32, u32)>> {
        let mut anchors = Self::anchors(target, h, w, whole)?;
        if h == 1 && anchors.len() > 1 {
            if let Some(filtered) = self.filtered(sheet) {
                anchors.retain(|(r, _)| !filtered.hides(*r));
            }
        }
        Ok(anchors)
    }

    #[allow(clippy::too_many_arguments)]
    fn paste_internal(
        &mut self,
        b: &mut Batch,
        sheet: SheetId,
        index: u32,
        target: CellRange,
        clip: &Clip,
        cut: bool,
        mode: PasteMode,
    ) -> EngineResult<()> {
        let (h, w) = (clip.height(), clip.width());
        let same_doc = clip.owner == self.token();
        let adopted;
        let clip = if same_doc {
            clip
        } else {
            let mut cells = clip.cells.clone();
            for cell in cells.iter_mut().flatten() {
                crate::xlsx_package::patch::styles::adopt(&mut cell.style, &self.base_style);
            }
            adopted = Clip { cells, rules: clip.rules.clone(), ..*clip };
            &adopted
        };
        let source_index = if same_doc { self.sheet_index(clip.sheet).ok() } else { None };
        let src_rect: Rect1 = (ic_row(clip.range.r0), ic_col(clip.range.c0), ic_row(clip.range.r1), ic_col(clip.range.c1));
        let fits = |r: u32, c: u32, hh: u32, ww: u32| r + hh <= MAX_ROWS && c + ww <= MAX_COLS;
        let mut pasted = Vec::new();

        if cut && mode == PasteMode::All {
            let was_csv = self.former_token == Some(clip.owner);
            let source_index = if was_csv { self.sheet_index(clip.sheet).ok() } else { source_index };
            let Some(source_index) = source_index else {
                return Err(invalid("No se puede mover entre libros: copie y pegue en su lugar."));
            };
            // A cut takes everything, also what a filter hides.
            let from = clip.selected;
            let h = from.r1 - from.r0 + 1;
            let src_rect: Rect1 = (ic_row(from.r0), ic_col(from.c0), ic_row(from.r1), ic_col(from.c1));
            if !fits(target.r0, target.c0, h, w) {
                return Err(invalid("El área de pegado no cabe en la hoja."));
            }
            let (rows, cols) = (target.r0 as i32 - from.r0 as i32, target.c0 as i32 - from.c0 as i32);
            let going = if clip.sheet == sheet {
                Going { sheet, shift: Shift::of(Part::Moved(from, rows, cols)), to: None }
            } else {
                let under = CellRange { r0: target.r0, c0: target.c0, r1: target.r0 + h - 1, c1: target.c0 + w - 1 };
                Going { sheet: clip.sheet, shift: Shift::of(Part::Left(from, sheet, rows, cols)), to: Some((sheet, under)) }
            };
            let plan = if clip.sheet == sheet && (rows, cols) == (0, 0) { None } else { Some(self.plan_move(going)?) };
            let live = self.read_cells(source_index, src_rect)?;
            let anchor = (ic_row(target.r0), ic_col(target.c0));
            self.paste_cells(b, index, anchor, source_index, src_rect, &live, true)?;
            if let Some(plan) = plan {
                self.finish_move(b, plan)?;
            }
            let dest = CellRange { r0: target.r0, c0: target.c0, r1: target.r0 + h - 1, c1: target.c0 + w - 1 };
            b.data(sheet);
            b.data(clip.sheet);
            b.scope.info.insert(sheet);
            b.affected += u64::from(h * w);
            b.select(sheet, vec![dest]);
            return Ok(());
        }

        if mode == PasteMode::Transpose {
            if !fits(target.r0, target.c0, w, h) {
                return Err(invalid("El área de pegado no cabe en la hoja."));
            }
            let rect: Rect1 = (ic_row(target.r0), ic_col(target.c0), ic_row(target.r0 + w - 1), ic_col(target.c0 + h - 1));
            let mut block = HashMap::new();
            let mut named = Vec::new();
            for (i, line) in clip.cells.iter().enumerate() {
                for (j, cell) in line.iter().enumerate() {
                    let pos = (rect.0 + j as i32, rect.1 + i as i32);
                    if let (Some(text), Some(_)) = (&cell.named, source_index) {
                        let text = super::formulas::transposed(text, (src_rect.0 + i as i32, src_rect.1 + j as i32), pos);
                        named.push(((target.r0 + j as u32, target.c0 + i as u32), text));
                    }
                    let text = match (cell.input.starts_with('='), source_index.is_some() || cell.alone) {
                        _ if cell.is_spill && cell.alone => String::new(),
                        (true, true) => super::formulas::transposed(&cell.input, (src_rect.0 + i as i32, src_rect.1 + j as i32), pos),
                        (true, false) => {
                            b.as_values += 1;
                            cell.value_input.clone()
                        }
                        _ => cell.input.clone(),
                    };
                    block.insert(pos, CellData { text, style: cell.style.clone(), link: cell.link.clone(), is_spill: cell.is_spill && (source_index.is_some() || cell.alone) });
                }
            }
            self.write_block_in_place(b, index, rect, &block)?;
            self.follow_tables(b, sheet, named)?;
            let dest = CellRange { r0: target.r0, c0: target.c0, r1: target.r0 + w - 1, c1: target.c0 + h - 1 };
            self.paste_rules(b, sheet, clip, &[dest], same_doc, How { turned: true, all: true, ..How::default() })?;
            b.cells(sheet, dest);
            b.affected += u64::from(h * w);
            b.select(sheet, vec![dest]);
            return Ok(());
        }

        for (r0, c0) in self.visible_anchors(sheet, target, h, w, clip.whole)? {
            if !fits(r0, c0, h, w) {
                return Err(invalid("El área de pegado no cabe en la hoja."));
            }
            let dest = CellRange { r0, c0, r1: r0 + h - 1, c1: c0 + w - 1 };
            let rect: Rect1 = (ic_row(dest.r0), ic_col(dest.c0), ic_row(dest.r1), ic_col(dest.c1));
            match mode {
                PasteMode::Values => {
                    let current = self.read_cells(index, rect)?;
                    let mut block = HashMap::new();
                    for (i, line) in clip.cells.iter().enumerate() {
                        for (j, cell) in line.iter().enumerate() {
                            let pos = (rect.0 + i as i32, rect.1 + j as i32);
                            let mut data = current.get(&pos).cloned().ok_or_else(|| EngineError::internal("celda"))?;
                            data.text = if cell.is_spill { String::new() } else { cell.value_input.clone() };
                            data.is_spill = false;
                            // Values keep the destination format except where it was General
                            // and the source shows a date/number format.
                            if data.style.num_fmt.eq_ignore_ascii_case("general") {
                                data.style.num_fmt = cell.style.num_fmt.clone();
                            }
                            block.insert(pos, data);
                        }
                    }
                    self.write_block_in_place(b, index, rect, &block)?;
                }
                PasteMode::Formats => {
                    let (t0, tc0) = (dest.r0, dest.c0);
                    self.write_styles(b, index, dest, |row, col, style| {
                        if let Some(cell) = clip.cells.get((row - t0) as usize).and_then(|l| l.get((col - tc0) as usize)) {
                            *style = cell.style.clone();
                        }
                        Ok(())
                    })?;
                }
                PasteMode::All | PasteMode::Formulas | PasteMode::Transpose => {
                    let keep_styles = mode == PasteMode::Formulas;
                    let current = if keep_styles { Some(self.read_cells(index, rect)?) } else { None };
                    let mut cells = HashMap::new();
                    for (i, line) in clip.cells.iter().enumerate() {
                        for (j, cell) in line.iter().enumerate() {
                            let dst = (rect.0 + i as i32, rect.1 + j as i32);
                            let style = match &current {
                                Some(cur) => cur.get(&dst).map_or_else(|| self.base_style.clone(), |c| c.style.clone()),
                                None => cell.style.clone(),
                            };
                            let (key, text) = match source_index {
                                Some(_) => ((src_rect.0 + i as i32, src_rect.1 + j as i32), cell.input.clone()),
                                None if cell.is_spill && cell.alone => (dst, String::new()),
                                None if cell.alone => (dst, moved(&cell.input, (dst.0 - src_rect.0 - i as i32, dst.1 - src_rect.1 - j as i32))),
                                None if cell.input.starts_with('=') => {
                                    b.as_values += 1;
                                    (dst, cell.value_input.clone())
                                }
                                None => (dst, cell.input.clone()),
                            };
                            // Without its formula, a result is a value.
                            cells.insert(key, CellData { text, style, link: cell.link.clone(), is_spill: cell.is_spill && (source_index.is_some() || cell.alone) });
                        }
                    }
                    match source_index {
                        Some(source_index) => {
                            self.paste_cells(b, index, (rect.0, rect.1), source_index, src_rect, &cells, false)?;
                            let (rows, cols) = (i64::from(r0) - i64::from(clip.range.r0), i64::from(c0) - i64::from(clip.range.c0));
                            let copies = clip.cells.iter().enumerate().flat_map(|(i, line)| line.iter().enumerate().map(move |(j, cell)| (i as u32, j as u32, cell)));
                            let named = copies.filter_map(|(i, j, cell)| Some(((r0 + i, c0 + j), translate(cell.named.as_ref()?, rows, cols))));
                            self.follow_tables(b, sheet, named.collect())?;
                        }
                        None => self.write_block_in_place(b, index, rect, &cells)?,
                    }
                }
            }
            pasted.push(dest);
            b.affected += u64::from(h * w);
        }
        let union = pasted.iter().fold(None::<CellRange>, |acc, r| {
            Some(match acc {
                None => *r,
                Some(a) => CellRange { r0: a.r0.min(r.r0), c0: a.c0.min(r.c0), r1: a.r1.max(r.r1), c1: a.c1.max(r.c1) },
            })
        });
        if let Some(union) = union {
            if matches!(mode, PasteMode::All | PasteMode::Formats) {
                let area = |r: &CellRange| u64::from(r.r1 - r.r0 + 1) * u64::from(r.c1 - r.c0 + 1);
                let together = pasted.iter().map(area).sum::<u64>() == area(&union);
                let under = if together { vec![union] } else { pasted };
                self.paste_rules(b, sheet, clip, &under, same_doc, How { all: mode == PasteMode::All, ..How::default() })?;
            }
            if mode == PasteMode::Formats {
                b.style(sheet, union);
            } else {
                b.cells(sheet, union);
            }
            b.scope.info.insert(sheet);
            b.select(sheet, vec![union]);
        }
        Ok(())
    }

    /// The conditional formats and validations of what was pasted.
    fn paste_rules(&mut self, b: &mut Batch, sheet: SheetId, clip: &Clip, under: &[CellRange], same_doc: bool, how: How) -> EngineResult<()> {
        // Of whole rows and columns, the cells beyond the ones in use have rules too.
        let whole = |r: &CellRange| (clip.whole.0 && r.c0 == 0, clip.whole.1 && r.r0 == 0);
        let all = !how.turned && under.iter().all(|r| whole(r) == clip.whole);
        let from = if all { clip.asked } else { clip.selected };
        let under: Vec<CellRange> = under
            .iter()
            .map(|r| CellRange { r1: if all && clip.whole.1 { MAX_ROWS - 1 } else { r.r1 }, c1: if all && clip.whole.0 { MAX_COLS - 1 } else { r.c1 }, ..*r })
            .collect();
        let from = match &clip.rules {
            _ if same_doc && clip.sheet == sheet => From::Here(from),
            Some(rules) => From::There { rules, cells: from, same_book: same_doc },
            None => From::Nowhere,
        };
        self.copy_rules(b, sheet, &under, &from, how)
    }

    #[allow(clippy::too_many_arguments)]
    fn paste_external(
        &mut self,
        b: &mut Batch,
        sheet: SheetId,
        index: u32,
        target: CellRange,
        cells: Vec<Vec<ExtCell>>,
        merges: Vec<CellRange>,
        mode: PasteMode,
    ) -> EngineResult<()> {
        let h = cells.len() as u32;
        let w = cells.iter().map(Vec::len).max().unwrap_or(0) as u32;
        if h == 0 || w == 0 {
            return Ok(());
        }
        let transpose = mode == PasteMode::Transpose;
        let (dh, dw) = if transpose { (w, h) } else { (h, w) };
        let anchors = if transpose { vec![(target.r0, target.c0)] } else { self.visible_anchors(sheet, target, h, w, (true, true))? };
        let base = self.base_style.clone();
        let mut pasted = Vec::new();
        for (r0, c0) in anchors {
            if r0 + dh > MAX_ROWS || c0 + dw > MAX_COLS {
                return Err(invalid("El área de pegado no cabe en la hoja."));
            }
            let dest = CellRange { r0, c0, r1: r0 + dh - 1, c1: c0 + dw - 1 };
            let rect: Rect1 = (ic_row(dest.r0), ic_col(dest.c0), ic_row(dest.r1), ic_col(dest.c1));
            let mut block = self.read_cells(index, rect)?;
            for (i, line) in cells.iter().enumerate() {
                for j in 0..w as usize {
                    let (di, dj) = if transpose { (j, i) } else { (i, j) };
                    let pos = (rect.0 + di as i32, rect.1 + dj as i32);
                    let Some(data) = block.get_mut(&pos) else { continue };
                    let cell = line.get(j);
                    if mode != PasteMode::Formats {
                        data.text = match cell {
                            Some(cell) => self.ext_input(cell, mode == PasteMode::Values),
                            None => String::new(),
                        };
                        data.link = None;
                        data.is_spill = false;
                    }
                    if let Some(cell) = cell {
                        if let Some(fmt) = &cell.num_fmt {
                            if mode != PasteMode::Values || data.style.num_fmt.eq_ignore_ascii_case("general") {
                                data.style.num_fmt = fmt.clone();
                            }
                        }
                        if matches!(mode, PasteMode::All | PasteMode::Formats | PasteMode::Transpose) {
                            cell.style.apply(&mut data.style, &base);
                        }
                    }
                }
            }
            self.write_block_in_place(b, index, rect, &block)?;
            if matches!(mode, PasteMode::All) {
                for m in &merges {
                    let m = CellRange { r0: m.r0 + r0, c0: m.c0 + c0, r1: m.r1 + r0, c1: m.c1 + c0 };
                    if m.r1 < MAX_ROWS && m.c1 < MAX_COLS {
                        let _ = self.ic(b, |um| um.merge_cells(&area(index, &m)));
                    }
                }
            }
            pasted.push(dest);
            b.affected += u64::from(dh * dw);
        }
        if let Some(first) = pasted.first().copied() {
            let union = pasted.iter().fold(first, |a, r| CellRange {
                r0: a.r0.min(r.r0),
                c0: a.c0.min(r.c0),
                r1: a.r1.max(r.r1),
                c1: a.c1.max(r.c1),
            });
            if mode == PasteMode::Formats {
                b.style(sheet, union);
            } else {
                b.cells(sheet, union);
            }
            if !merges.is_empty() {
                b.scope.info.insert(sheet);
            }
            b.select(sheet, vec![union]);
        }
        Ok(())
    }

    /// IronCalc input of a pasted external cell.
    fn ext_input(&self, cell: &ExtCell, values_only: bool) -> String {
        if let Some(formula) = &cell.formula {
            if !values_only {
                return formula.clone();
            }
        }
        match &cell.value {
            LocalValue::Empty => String::new(),
            LocalValue::Number(n) => plain_number(*n),
            LocalValue::Bool(v) => if *v { "TRUE" } else { "FALSE" }.to_string(),
            LocalValue::Error(e) => e.clone(),
            LocalValue::Text(t) => {
                if self.text_needs_quote(t) {
                    format!("'{t}")
                } else {
                    t.clone()
                }
            }
        }
    }

    /// Insert cells (shift right/down) or delete cells (shift left/up) by
    /// moving the cells beyond the range (IronCalc cut, so references follow).
    pub(crate) fn op_shift_cells(&mut self, b: &mut Batch, sheet: SheetId, range: CellRange, shift: ShiftDir, insert: bool) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let vertical = matches!(shift, ShiftDir::Down | ShiftDir::Up);
        let whole = if vertical { super::full_cols(&range) } else { super::full_rows(&range) };
        if whole {
            // Shifting whole rows/columns is a row/column insert or delete.
            let (start, count) = if vertical { (range.r0, range.r1 - range.r0 + 1) } else { (range.c0, range.c1 - range.c0 + 1) };
            let op = match (vertical, insert) {
                (true, true) => EngineOp::InsertRows { sheet, index: start, count },
                (true, false) => EngineOp::DeleteRows { sheet, index: start, count },
                (false, true) => EngineOp::InsertCols { sheet, index: start, count },
                (false, false) => EngineOp::DeleteCols { sheet, index: start, count },
            };
            return self.apply_op(&op, b);
        }
        let bounds = super::queries::used_bounds(self.worksheet(sheet)?);
        let (h, w) = (range.r1 - range.r0 + 1, range.c1 - range.c0 + 1);
        // The band of cells that moves.
        let (last_row, last_col) = match bounds {
            Some(bd) => ((bd.r1 - 1) as u32, (bd.c1 - 1) as u32),
            None => (range.r1, range.c1),
        };
        let (axis, first, count, part) = if vertical { (Axis::Row, range.r0, h, Part::Band(range.c0, range.c1)) } else { (Axis::Col, range.c0, w, Part::Band(range.r0, range.r1)) };
        let shift = Shift { part: Some(part), ..Shift::new(axis, insert, first, count) };
        let plan = self.plan_move(Going { sheet, shift, to: None })?;
        if !insert {
            self.ic(b, |um| um.range_clear_all(&area(index, &range)))?;
        }
        let band = match (vertical, insert) {
            (true, true) => (range.r0 <= last_row).then_some(CellRange { r0: range.r0, c0: range.c0, r1: last_row, c1: range.c1 }),
            (true, false) => (range.r1 < last_row).then(|| CellRange { r0: range.r1 + 1, c0: range.c0, r1: last_row, c1: range.c1 }),
            (false, true) => (range.c0 <= last_col).then_some(CellRange { r0: range.r0, c0: range.c0, r1: range.r1, c1: last_col }),
            (false, false) => (range.c1 < last_col).then(|| CellRange { r0: range.r0, c0: range.c1 + 1, r1: range.r1, c1: last_col }),
        };
        if let Some(band) = band {
            let (dr, dc): (i64, i64) = match (vertical, insert) {
                (true, true) => (i64::from(h), 0),
                (true, false) => (-i64::from(h), 0),
                (false, true) => (0, i64::from(w)),
                (false, false) => (0, -i64::from(w)),
            };
            if band.r1 as i64 + dr >= i64::from(MAX_ROWS) || band.c1 as i64 + dc >= i64::from(MAX_COLS) {
                return Err(invalid("No se pueden insertar celdas porque se perderían datos al final de la hoja."));
            }
            let rect: Rect1 = (ic_row(band.r0), ic_col(band.c0), ic_row(band.r1), ic_col(band.c1));
            let live = self.read_cells(index, rect)?;
            let anchor = ((rect.0 as i64 + dr) as i32, (rect.1 as i64 + dc) as i32);
            self.paste_cells(b, index, anchor, index, rect, &live, true)?;
        }
        self.finish_move(b, plan)?;
        b.data(sheet);
        b.scope.info.insert(sheet);
        b.select(sheet, vec![range]);
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// External clipboard formats
// ---------------------------------------------------------------------------

/// Style bits read from HTML.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct HtmlStyle {
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub strike: Option<bool>,
    pub color: Option<String>,
    pub fill: Option<String>,
    pub h_align: Option<HAlign>,
    pub v_align: Option<VAlign>,
    pub wrap: Option<bool>,
    pub font_size: Option<f64>,
    pub font_family: Option<String>,
    /// `mso-number-format`, as a format of the engine.
    pub num_fmt: Option<String>,
}

impl HtmlStyle {
    fn merge(&mut self, other: &HtmlStyle) {
        macro_rules! take {
            ($($f:ident),*) => { $( if other.$f.is_some() { self.$f = other.$f.clone(); } )* };
        }
        take!(bold, italic, underline, strike, color, fill, h_align, v_align, wrap, font_size, font_family, num_fmt);
    }

    fn apply(&self, style: &mut Style, base: &Style) {
        if let Some(v) = self.bold {
            style.font.b = v;
        }
        if let Some(v) = self.italic {
            style.font.i = v;
        }
        if let Some(v) = self.underline {
            style.font.u = v;
        }
        if let Some(v) = self.strike {
            style.font.strike = v;
        }
        if let Some(c) = self.color.as_deref().and_then(|c| color_in(c).ok()) {
            style.font.color = c;
        }
        if let Some(c) = self.fill.as_deref().and_then(|c| color_in(c).ok()) {
            style.fill.color = c;
        }
        if self.h_align.is_some() || self.v_align.is_some() || self.wrap.is_some() {
            let alignment = style.alignment.get_or_insert_with(Default::default);
            if let Some(h) = self.h_align {
                alignment.horizontal = h_align_in(h);
            }
            if let Some(v) = self.v_align {
                alignment.vertical = v_align_in(v);
            }
            if let Some(w) = self.wrap {
                alignment.wrap_text = w;
            }
        }
        if let Some(size) = self.font_size {
            style.font.sz = (size.round() as i32).clamp(1, 409);
        }
        if let Some(family) = &self.font_family {
            style.font.name = family.clone();
        }
        let _ = base;
    }
}

/// A cell pasted from another application.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ExtCell {
    pub value: LocalValue,
    pub num_fmt: Option<String>,
    pub formula: Option<String>,
    pub style: HtmlStyle,
}

impl ExtCell {
    pub(super) fn from_text(text: String, writing: Writing) -> Self {
        let local = parse_local(&text, writing);
        let value = match local.value {
            LocalValue::Text(_) => LocalValue::Text(text),
            other => other,
        };
        Self { value, num_fmt: local.num_fmt, formula: None, style: HtmlStyle::default() }
    }
}

/// Tab-separated text (Excel / Google Sheets / LibreOffice), with quoted
/// fields for embedded tabs, newlines and quotes.
pub(crate) fn parse_tsv(text: &str) -> Vec<Vec<String>> {
    let text = text.strip_suffix("\r\n").or_else(|| text.strip_suffix('\n')).unwrap_or(text);
    if text.is_empty() {
        return Vec::new();
    }
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(b'\t')
        .has_headers(false)
        .flexible(true)
        .quoting(true)
        .from_reader(text.as_bytes());
    let mut rows = Vec::new();
    for record in reader.records() {
        match record {
            Ok(record) => rows.push(record.iter().map(str::to_string).collect()),
            Err(_) => {
                // Malformed quoting: fall back to a plain split.
                return text.lines().map(|l| l.split('\t').map(str::to_string).collect()).collect();
            }
        }
    }
    rows
}

pub(crate) struct HtmlTable {
    pub cells: Vec<Vec<ExtCell>>,
    /// Merges (from colspan/rowspan) relative to the table origin.
    pub merges: Vec<CellRange>,
}

fn decode_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        rest = &rest[pos..];
        let Some(end) = rest[..rest.len().min(12)].find(';') else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let entity = &rest[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            "euro" => Some('€'),
            _ => {
                if let Some(hex) = entity.strip_prefix("#x").or_else(|| entity.strip_prefix("#X")) {
                    u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
                } else if let Some(dec) = entity.strip_prefix('#') {
                    dec.parse::<u32>().ok().and_then(char::from_u32)
                } else {
                    None
                }
            }
        };
        match decoded {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Attributes of a start tag (`name="v"`, `name='v'`, `name=v`, `name`).
fn parse_attrs(tag: &str) -> HashMap<String, String> {
    let mut attrs = HashMap::new();
    let bytes: Vec<char> = tag.chars().collect();
    let mut i = 0;
    // Skip tag name.
    while i < bytes.len() && !bytes[i].is_whitespace() {
        i += 1;
    }
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_whitespace() || bytes[i] == '/') {
            i += 1;
        }
        let start = i;
        while i < bytes.len() && !bytes[i].is_whitespace() && bytes[i] != '=' && bytes[i] != '/' {
            i += 1;
        }
        if start == i {
            i += 1;
            continue;
        }
        let name: String = bytes[start..i].iter().collect::<String>().to_lowercase();
        while i < bytes.len() && bytes[i].is_whitespace() {
            i += 1;
        }
        let mut value = String::new();
        if i < bytes.len() && bytes[i] == '=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == '"' || bytes[i] == '\'') {
                let quote = bytes[i];
                i += 1;
                let vs = i;
                while i < bytes.len() && bytes[i] != quote {
                    i += 1;
                }
                value = bytes[vs..i].iter().collect();
                i += 1;
            } else {
                let vs = i;
                while i < bytes.len() && !bytes[i].is_whitespace() {
                    i += 1;
                }
                value = bytes[vs..i].iter().collect();
            }
        }
        attrs.insert(name, decode_entities(&value));
    }
    attrs
}

fn css_color(value: &str) -> Option<String> {
    let v = value.trim().to_lowercase();
    if let Some(hex) = v.strip_prefix('#') {
        if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(format!("#{hex}"));
        }
        if hex.len() == 3 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let full: String = hex.chars().flat_map(|c| [c, c]).collect();
            return Some(format!("#{full}"));
        }
        return None;
    }
    if let Some(inner) = v.strip_prefix("rgb(").or_else(|| v.strip_prefix("rgba(")).and_then(|s| s.strip_suffix(')')) {
        let parts: Vec<u8> = inner.split(',').take(3).filter_map(|p| p.trim().parse::<f64>().ok().map(|f| f as u8)).collect();
        if parts.len() == 3 {
            return Some(format!("#{:02x}{:02x}{:02x}", parts[0], parts[1], parts[2]));
        }
        return None;
    }
    let named = match v.as_str() {
        "black" | "windowtext" => "#000000",
        "white" => "#ffffff",
        "red" => "#ff0000",
        "green" => "#008000",
        "blue" => "#0000ff",
        "yellow" => "#ffff00",
        "gray" | "grey" => "#808080",
        "silver" => "#c0c0c0",
        "orange" => "#ffa500",
        "purple" => "#800080",
        "navy" => "#000080",
        "maroon" => "#800000",
        _ => return None,
    };
    Some(named.to_string())
}

fn parse_css(css: &str) -> HtmlStyle {
    let mut style = HtmlStyle::default();
    for decl in declarations(css) {
        let Some((prop, value)) = decl.split_once(':') else { continue };
        let prop = prop.trim().to_lowercase();
        let value = value.trim().trim_end_matches("!important").trim();
        let lower = value.to_lowercase();
        match prop.as_str() {
            "font-weight" => style.bold = Some(lower == "bold" || lower == "bolder" || lower.parse::<u32>().is_ok_and(|w| w >= 600)),
            "font-style" => style.italic = Some(lower == "italic" || lower == "oblique"),
            "text-decoration" | "text-decoration-line" => {
                style.underline = Some(lower.contains("underline"));
                style.strike = Some(lower.contains("line-through"));
            }
            "color" => style.color = css_color(value),
            "background" | "background-color" => {
                if !lower.contains("transparent") && lower != "none" {
                    style.fill = css_color(value.split_whitespace().next().unwrap_or(value));
                }
            }
            "text-align" => {
                style.h_align = match lower.as_str() {
                    "left" | "start" => Some(HAlign::Left),
                    "center" => Some(HAlign::Center),
                    "right" | "end" => Some(HAlign::Right),
                    "justify" => Some(HAlign::Justify),
                    _ => None,
                }
            }
            "vertical-align" => {
                style.v_align = match lower.as_str() {
                    "top" => Some(VAlign::Top),
                    "middle" => Some(VAlign::Middle),
                    "bottom" => Some(VAlign::Bottom),
                    _ => None,
                }
            }
            "white-space" => style.wrap = Some(lower == "normal" || lower == "pre-wrap"),
            "font-size" => {
                let number: String = lower.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
                if let Ok(size) = number.parse::<f64>() {
                    style.font_size = Some(if lower.ends_with("px") { size * 0.75 } else { size });
                }
            }
            "font-family" => {
                let first = value.split(',').next().unwrap_or("").trim().trim_matches(['"', '\'']).to_string();
                if !first.is_empty() {
                    style.font_family = Some(first);
                }
            }
            "mso-number-format" => style.num_fmt = Some(outside::format_from_css(value)),
            _ => {}
        }
    }
    style
}

/// Splits at the `;` that are not part of a text.
fn declarations(css: &str) -> Vec<&str> {
    let (mut out, mut start, mut quote, mut escaped) = (Vec::new(), 0, None, false);
    for (at, c) in css.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            c if quote == Some(c) => quote = None,
            '"' | '\'' if quote.is_none() => quote = Some(c),
            ';' if quote.is_none() => {
                out.push(&css[start..at]);
                start = at + 1;
            }
            _ => {}
        }
    }
    out.push(&css[start..]);
    out
}

/// `.xl65 { ... }` rules from `<style>` blocks (Excel writes its formats there).
fn parse_style_rules(css: &str) -> HashMap<String, HtmlStyle> {
    let mut rules = HashMap::new();
    let mut rest = css;
    while let Some(open) = rest.find('{') {
        let selectors = &rest[..open];
        let Some(close) = rest[open..].find('}') else { break };
        let body = &rest[open + 1..open + close];
        let style = parse_css(body);
        for selector in selectors.split(',') {
            let selector = selector.trim();
            if let Some(class) = selector.rsplit('.').next().filter(|_| selector.contains('.')) {
                rules.insert(class.trim().to_lowercase(), style.clone());
            }
        }
        rest = &rest[open + close + 1..];
    }
    rules
}

/// A text that would lose something as a number.
fn a_code(text: &str) -> bool {
    let digits = text.chars().filter(char::is_ascii_digit).count();
    let zero = text.starts_with('0') && text[1..].starts_with(|c: char| c.is_ascii_digit());
    text.chars().all(|c| c.is_ascii_digit()) && (zero || digits > 15)
}

/// Parses the first `<table>` of an HTML fragment into cells.
pub(crate) fn parse_html_table(html: &str, windows: Writing) -> HtmlTable {
    let writing = Writing::of_html(html, windows);
    // Excel aligns by itself all that is not a text, and LibreOffice gives the value of all that is
    // not one.
    let (excel, libre) = (html.contains("mso-number-format"), html.contains(" sdval=\""));
    let lower = html.to_lowercase();
    let mut class_rules = HashMap::new();
    let mut search = 0;
    while let Some(start) = lower[search..].find("<style") {
        let start = search + start;
        let Some(body_start) = lower[start..].find('>').map(|p| start + p + 1) else { break };
        let end = lower[body_start..].find("</style").map(|p| body_start + p).unwrap_or(lower.len());
        class_rules.extend(parse_style_rules(&html[body_start..end]));
        search = end;
    }
    let table_start = lower.find("<table").unwrap_or(0);
    let table_end = lower[table_start..].find("</table").map(|p| table_start + p).unwrap_or(lower.len());
    let body = &html[table_start..table_end];

    let mut grid: Vec<Vec<Option<ExtCell>>> = Vec::new();
    let mut merges = Vec::new();
    let mut occupied: HashMap<(usize, usize), bool> = HashMap::new();
    let mut row: Option<usize> = None;
    let mut col = 0usize;
    // The row that Excel adds at the end to give the widths.
    let mut only_widths = None;
    let mut spaces = false;
    // Current cell being read.
    let mut cell: Option<(HashMap<String, String>, String, HtmlStyle)> = None;
    let mut inline_stack: Vec<HtmlStyle> = Vec::new();
    let mut i = 0;
    let chars: Vec<char> = body.chars().collect();
    let flush_cell = |cell: (HashMap<String, String>, String, HtmlStyle),
                      row: usize,
                      col: &mut usize,
                      grid: &mut Vec<Vec<Option<ExtCell>>>,
                      merges: &mut Vec<CellRange>,
                      occupied: &mut HashMap<(usize, usize), bool>,
                      class_rules: &HashMap<String, HtmlStyle>| {
        let (attrs, text, inner_style) = cell;
        while occupied.contains_key(&(row, *col)) {
            *col += 1;
        }
        let mut style = HtmlStyle::default();
        if let Some(class) = attrs.get("class") {
            for name in class.split_whitespace() {
                if let Some(rule) = class_rules.get(&name.to_lowercase()) {
                    style.merge(rule);
                }
            }
        }
        if excel {
            // `align` is what Excel does by itself; what the user chose is in the class.
        } else if let Some(align) = attrs.get("align") {
            style.merge(&parse_css(&format!("text-align:{align}")));
        }
        if let Some(bg) = attrs.get("bgcolor") {
            style.fill = css_color(bg);
        }
        if let Some(css) = attrs.get("style") {
            style.merge(&parse_css(css));
        }
        style.merge(&inner_style);
        let text = text.trim_matches(|c| c == '\n' || c == '\r').to_string();
        let as_text = match &style.num_fmt {
            Some(format) if format == "@" => true,
            _ if excel => (!attrs.contains_key("align") && style.h_align.is_none() && !attrs.contains_key("x:num")) || (style.num_fmt.as_deref() == Some("general") && a_code(&text)),
            _ => libre && !attrs.contains_key("sdval"),
        };
        let mut ext = if as_text && !text.is_empty() {
            ExtCell { value: LocalValue::Text(text.clone()), num_fmt: None, formula: None, style: HtmlStyle::default() }
        } else {
            ExtCell::from_text(text.clone(), writing)
        };
        if let Some(format) = &style.num_fmt {
            ext.num_fmt = Some(format.clone());
        }
        if let Some(value) = attrs.get("x:bool") {
            ext.value = LocalValue::Bool(value.eq_ignore_ascii_case("true"));
        }
        // Raw values written by spreadsheet apps win over the display text.
        if let Some(num) = attrs.get("x:num").filter(|v| !v.is_empty()).or_else(|| attrs.get("sdval")) {
            if let Ok(n) = num.trim().parse::<f64>() {
                ext.value = LocalValue::Number(n);
            }
        }
        if let Some(json) = attrs.get("data-sheets-value") {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(json) {
                match v.get("1").and_then(|t| t.as_i64()) {
                    Some(3) => {
                        if let Some(n) = v.get("3").and_then(|n| n.as_f64()) {
                            ext.value = LocalValue::Number(n);
                        }
                    }
                    Some(4) => {
                        if let Some(b) = v.get("4").and_then(|b| b.as_bool().or_else(|| b.as_i64().map(|i| i != 0))) {
                            ext.value = LocalValue::Bool(b);
                        }
                    }
                    Some(2) => {
                        if let Some(s) = v.get("2").and_then(|s| s.as_str()) {
                            ext.value = LocalValue::Text(s.to_string());
                            ext.num_fmt = None;
                        }
                    }
                    _ => {}
                }
            }
        }
        if attrs.get("sdnum").is_some_and(|f| f.ends_with("BOOLEAN")) {
            ext.value = LocalValue::Bool(ext.value != LocalValue::Number(0.0));
        }
        if attrs.contains_key("x:str") {
            ext.value = if text.is_empty() { LocalValue::Empty } else { LocalValue::Text(text.clone()) };
            ext.num_fmt = style.num_fmt.clone();
        }
        if let Some(formula) = attrs.get("x:fmla").or_else(|| attrs.get("data-sheets-formula")) {
            if let Some(code) = formula.strip_prefix('=').filter(|code| is_error_code(code)) {
                ext.value = LocalValue::Error(code.to_string());
            } else if formula.starts_with('=') && !formula.contains("R[") {
                ext.formula = Some(formula.clone());
            }
        }
        ext.style = style;
        let rowspan: usize = attrs.get("rowspan").and_then(|v| v.parse().ok()).unwrap_or(1).clamp(1, 1000);
        let colspan: usize = attrs.get("colspan").and_then(|v| v.parse().ok()).unwrap_or(1).clamp(1, 1000);
        for r in row..row + rowspan {
            for c in *col..*col + colspan {
                occupied.insert((r, c), true);
            }
        }
        // Excel also gives two columns to a text that is longer than its own.
        let longer = excel && rowspan == 1 && matches!(ext.value, LocalValue::Text(_)) && matches!(ext.style.h_align, None | Some(HAlign::Left));
        if (rowspan > 1 || colspan > 1) && !longer {
            merges.push(CellRange {
                r0: row as u32,
                c0: *col as u32,
                r1: (row + rowspan - 1) as u32,
                c1: (*col + colspan - 1) as u32,
            });
        }
        while grid.len() <= row {
            grid.push(Vec::new());
        }
        let line = &mut grid[row];
        while line.len() <= *col {
            line.push(None);
        }
        line[*col] = Some(ext);
        *col += colspan;
    };

    while i < chars.len() {
        if chars[i] == '<' {
            let end = match chars[i..].iter().position(|c| *c == '>') {
                Some(p) => i + p,
                None => break,
            };
            let tag: String = chars[i + 1..end].iter().collect();
            i = end + 1;
            let tag_lower = tag.trim().to_lowercase();
            if tag_lower.starts_with("!--") {
                // Skip comments (Excel's <!--StartFragment-->).
                continue;
            }
            let closing = tag_lower.starts_with('/');
            let name: String = tag_lower.trim_start_matches('/').chars().take_while(|c| c.is_alphanumeric()).collect();
            match (name.as_str(), closing) {
                ("tr", false) => {
                    if let (Some(c), Some(r)) = (cell.take(), row) {
                        flush_cell(c, r, &mut col, &mut grid, &mut merges, &mut occupied, &class_rules);
                    }
                    row = Some(row.map_or(0, |r| r + 1));
                    col = 0;
                    let attrs = parse_attrs(&tag);
                    let hidden = attrs.get("style").is_some_and(|css| css.replace(' ', "").contains("display:none"));
                    only_widths = row.filter(|_| hidden && attrs.get("height").is_some_and(|h| h == "0"));
                }
                ("td" | "th", false) => {
                    if let (Some(c), Some(r)) = (cell.take(), row) {
                        flush_cell(c, r, &mut col, &mut grid, &mut merges, &mut occupied, &class_rules);
                    }
                    if row.is_none() {
                        row = Some(0);
                    }
                    let mut style = HtmlStyle::default();
                    if name == "th" {
                        style.bold = Some(true);
                    }
                    cell = Some((parse_attrs(&tag), String::new(), style));
                    inline_stack.clear();
                }
                ("td" | "th", true) => {
                    if let (Some(c), Some(r)) = (cell.take(), row) {
                        flush_cell(c, r, &mut col, &mut grid, &mut merges, &mut occupied, &class_rules);
                    }
                }
                ("br", _) => {
                    if let Some(c) = cell.as_mut() {
                        c.1.push('\n');
                    }
                }
                ("p" | "div", true) => {
                    if let Some(c) = cell.as_mut() {
                        if !c.1.is_empty() && !c.1.ends_with('\n') {
                            c.1.push('\n');
                        }
                    }
                }
                ("span", true) => spaces = false,
                ("b" | "strong" | "i" | "em" | "u" | "s" | "strike" | "font" | "span", false) => {
                    spaces = tag_lower.contains("mso-spacerun");
                    if let Some(c) = cell.as_mut() {
                        let mut s = HtmlStyle::default();
                        match name.as_str() {
                            "b" | "strong" => s.bold = Some(true),
                            "i" | "em" => s.italic = Some(true),
                            "u" => s.underline = Some(true),
                            "s" | "strike" => s.strike = Some(true),
                            _ => {}
                        }
                        let attrs = parse_attrs(&tag);
                        if let Some(color) = attrs.get("color") {
                            s.color = css_color(color);
                        }
                        if let Some(css) = attrs.get("style") {
                            s.merge(&parse_css(css));
                        }
                        // Inline formatting applies to the whole cell (cells have one style).
                        c.2.merge(&s);
                        inline_stack.push(s);
                    }
                }
                _ => {}
            }
        } else {
            let next = chars[i..].iter().position(|c| *c == '<').map(|p| i + p).unwrap_or(chars.len());
            if let Some(c) = cell.as_mut() {
                let raw: String = chars[i..next].iter().collect();
                // HTML collapses whitespace: a new line in the source, with what Excel puts before
                // and after it, is a space.
                let mut lines = raw.split('\n');
                let mut joined = lines.next().unwrap_or_default().to_string();
                for line in lines {
                    joined.truncate(joined.trim_end().len());
                    joined.push(' ');
                    joined.push_str(line.trim_start());
                }
                let source = if c.1.ends_with('\n') { joined.trim_start_matches([' ', '\r', '\t']) } else { &joined };
                let text = decode_entities(source);
                // What Excel writes for several spaces together.
                c.1.push_str(&if spaces { text.replace('\u{a0}', " ") } else { text });
            }
            i = next;
        }
    }
    if let (Some(c), Some(r)) = (cell.take(), row) {
        flush_cell(c, r, &mut col, &mut grid, &mut merges, &mut occupied, &class_rules);
    }
    let nothing = |line: &Vec<Option<ExtCell>>| line.iter().flatten().all(|c| c.value == LocalValue::Empty);
    if only_widths.is_some_and(|r| r + 1 == grid.len()) && grid.last().is_some_and(nothing) {
        grid.pop();
    }
    let width = grid.iter().map(Vec::len).max().unwrap_or(0);
    let empty = ExtCell { value: LocalValue::Empty, num_fmt: None, formula: None, style: HtmlStyle::default() };
    let cells = grid
        .into_iter()
        .map(|line| {
            let mut out: Vec<ExtCell> = line.into_iter().map(|c| c.unwrap_or_else(|| empty.clone())).collect();
            out.resize(width, empty.clone());
            out
        })
        .collect();
    HtmlTable { cells, merges }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tsv_with_quotes_and_newlines() {
        let rows = parse_tsv("a\tb\r\n\"multi\nline\"\t\"x\"\"y\"\r\n");
        assert_eq!(rows, vec![vec!["a", "b"], vec!["multi\nline", "x\"y"]]);
        assert_eq!(parse_tsv("1\t\t3"), vec![vec!["1", "", "3"]]);
        assert!(parse_tsv("").is_empty());
    }

    #[test]
    fn excel_html() {
        let html = r#"<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style>
            .xl65 {mso-style-parent:style0; font-weight:700; color:red;}
            .xl66 {mso-number-format:"0%"; background:#FFFF00;}
            </style></head><body><table>
            <!--StartFragment-->
            <tr><td class=xl65>Nombre</td><td class=xl65 align=right>Importe</td></tr>
            <tr><td>Ana</td><td align=right x:num="1234.56">1.234,56 €</td></tr>
            <tr><td colspan=2 class=xl66 x:num="0.25">25%</td></tr>
            <!--EndFragment--></table></body></html>"#;
        let table = parse_html_table(html, Writing::SPAIN);
        assert_eq!(table.cells.len(), 3);
        assert_eq!(table.cells[0][0].value, LocalValue::Text("Nombre".into()));
        assert_eq!(table.cells[0][0].style.bold, Some(true));
        assert_eq!(table.cells[0][0].style.color.as_deref(), Some("#ff0000"));
        assert_eq!(table.cells[1][1].value, LocalValue::Number(1234.56));
        assert_eq!(table.cells[1][1].num_fmt.as_deref(), Some("#,##0.00 \"€\""));
        assert_eq!(table.cells[2][0].value, LocalValue::Number(0.25));
        assert_eq!(table.cells[2][0].style.fill.as_deref(), Some("#ffff00"));
        assert_eq!(table.merges, vec![CellRange { r0: 2, c0: 0, r1: 2, c1: 1 }]);
    }

    #[test]
    fn google_sheets_html() {
        let html = r##"<meta charset="utf-8"><google-sheets-html-origin><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1"><colgroup><col width="100"/></colgroup><tbody><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;font-weight:bold;" data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;Total&quot;}">Total</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:42.5}">42,50</td></tr></tbody></table>"##;
        let table = parse_html_table(html, Writing::SPAIN);
        assert_eq!(table.cells[0][0].value, LocalValue::Text("Total".into()));
        assert_eq!(table.cells[0][0].style.bold, Some(true));
        assert_eq!(table.cells[0][1].value, LocalValue::Number(42.5));
        assert_eq!(table.cells[0][1].style.h_align, Some(HAlign::Right));
    }

    #[test]
    fn libreoffice_html() {
        let html = r##"<table cellspacing="0" border="0"><tr><td height="17" align="left"><b><i>Mes</i></b></td><td align="right" sdval="3" sdnum="3082;">3</td></tr><tr><td>a &amp; b<br>c</td><td bgcolor="#C5E0B4">x</td></tr></table>"##;
        let table = parse_html_table(html, Writing::SPAIN);
        assert_eq!(table.cells[0][0].style.bold, Some(true));
        assert_eq!(table.cells[0][0].style.italic, Some(true));
        assert_eq!(table.cells[0][1].value, LocalValue::Number(3.0));
        assert_eq!(table.cells[1][0].value, LocalValue::Text("a & b\nc".into()));
        assert_eq!(table.cells[1][1].style.fill.as_deref(), Some("#c5e0b4"));
    }
}
