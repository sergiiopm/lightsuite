//! What a filter leaves in sight. In a filtered list, Excel clears, formats, fills, copies and deletes
//! only the rows that can be seen, so every operation on a range comes through here first.

use super::types::*;

/// More pieces than this in one deletion would take minutes.
const MAX_PIECES: usize = 2_000;

/// The rows of a sheet that a filter hides. Rows hidden by hand outside a filter are not here:
/// Excel treats them as the others.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Filtered {
    /// First and last row of each filtered list.
    pub lists: Vec<(u32, u32)>,
    /// In order, without repeating any.
    pub hidden: Vec<u32>,
}

impl Filtered {
    pub fn new(lists: Vec<(u32, u32)>, mut hidden: Vec<u32>) -> Option<Filtered> {
        hidden.sort_unstable();
        hidden.dedup();
        (!hidden.is_empty()).then_some(Filtered { lists, hidden })
    }

    pub fn hides(&self, row: u32) -> bool {
        self.hidden.binary_search(&row).is_ok()
    }

    fn any_in(&self, range: &CellRange) -> bool {
        let first = self.hidden.partition_point(|r| *r < range.r0);
        self.hidden.get(first).is_some_and(|r| *r <= range.r1)
    }

    /// The pieces of a range that can be seen.
    pub fn split(&self, range: CellRange) -> Vec<CellRange> {
        let first = self.hidden.partition_point(|r| *r < range.r0);
        let mut out = Vec::new();
        let mut from = range.r0;
        for row in self.hidden[first..].iter().take_while(|r| **r <= range.r1) {
            if *row > from {
                out.push(CellRange { r0: from, r1: row - 1, ..range });
            }
            from = row + 1;
        }
        if from <= range.r1 {
            out.push(CellRange { r0: from, ..range });
        }
        out
    }

    fn split_all(&self, ranges: &[CellRange]) -> Vec<CellRange> {
        ranges.iter().flat_map(|r| self.split(sorted(*r))).collect()
    }

    /// The same for formats: from a whole column, the list and not the million rows below it, which
    /// would have to be written one by one.
    fn split_formats(&self, ranges: &[CellRange]) -> Vec<CellRange> {
        let end = self.lists.iter().map(|l| l.1).max().unwrap_or(0);
        let short = |r: CellRange| if r.r1 == MAX_ROWS - 1 && r.r0 <= end { CellRange { r1: end, ..r } } else { r };
        ranges.iter().flat_map(|r| self.split(short(sorted(*r)))).collect()
    }
}

fn sorted(r: CellRange) -> CellRange {
    CellRange { r0: r.r0.min(r.r1), c0: r.c0.min(r.c1), r1: r.r0.max(r.r1), c1: r.c0.max(r.c1) }
}

/// The operations that do `op` on the rows in sight, or `None` when it stays as it is. Filling, pasting
/// and copying look at the rows themselves.
pub fn only_visible(op: &EngineOp, filtered: impl Fn(SheetId) -> Option<Filtered>) -> EngineResult<Option<Vec<EngineOp>>> {
    let concerns = |sheet: &SheetId, ranges: &[CellRange]| filtered(*sheet).filter(|f| ranges.iter().any(|r| f.any_in(&sorted(*r))));
    let one = |op: EngineOp| Ok(Some(vec![op]));
    match op {
        // Several cells are the ones of a selection (Ctrl+Enter).
        EngineOp::SetCells { sheet, cells } if cells.len() > 1 => {
            let Some(f) = filtered(*sheet) else { return Ok(None) };
            let seen: Vec<CellInput> = cells.iter().filter(|c| !f.hides(c.row)).cloned().collect();
            if seen.len() == cells.len() {
                return Ok(None);
            }
            one(EngineOp::SetCells { sheet: *sheet, cells: seen })
        }
        EngineOp::Clear { sheet, ranges, what } => {
            let Some(f) = concerns(sheet, ranges) else { return Ok(None) };
            let ranges = if *what == ClearWhat::Formats { f.split_formats(ranges) } else { f.split_all(ranges) };
            one(EngineOp::Clear { sheet: *sheet, ranges, what: *what })
        }
        EngineOp::SetStyle { sheet, ranges, patch } => {
            let Some(f) = concerns(sheet, ranges) else { return Ok(None) };
            one(EngineOp::SetStyle { sheet: *sheet, ranges: f.split_formats(ranges), patch: patch.clone() })
        }
        EngineOp::SetBorders { sheet, ranges, preset, style, color } => {
            let Some(f) = concerns(sheet, ranges) else { return Ok(None) };
            one(EngineOp::SetBorders { sheet: *sheet, ranges: f.split_formats(ranges), preset: *preset, style: *style, color: color.clone() })
        }
        EngineOp::SetRowHeights { sheet, rows, size } => {
            let Some(f) = filtered(*sheet) else { return Ok(None) };
            one(EngineOp::SetRowHeights { sheet: *sheet, rows: rows.iter().copied().filter(|r| !f.hides(*r)).collect(), size: *size })
        }
        EngineOp::DeleteRows { sheet, index, count } if *count > 0 => {
            let rows = CellRange { r0: *index, c0: 0, r1: index.saturating_add(count - 1), c1: 0 };
            let Some(f) = concerns(sheet, &[rows]) else { return Ok(None) };
            let pieces = f.split(rows);
            if pieces.len() > MAX_PIECES {
                return Err(EngineError::new(
                    EngineErrorCode::TooLarge,
                    "Las filas visibles están en demasiados grupos separados para eliminarlas de una vez. Ordena la lista para juntarlas.",
                ));
            }
            // From the bottom up, so that the ones left do not move.
            let delete = |p: &CellRange| EngineOp::DeleteRows { sheet: *sheet, index: p.r0, count: p.r1 - p.r0 + 1 };
            Ok(Some(pieces.iter().rev().map(delete).collect()))
        }
        EngineOp::InsertCells { sheet, range, .. } | EngineOp::DeleteCells { sheet, range, .. } => {
            let range = sorted(*range);
            match filtered(*sheet) {
                Some(f) if f.lists.iter().any(|(r0, r1)| range.r0 <= *r1 && *r0 <= range.r1) => Err(EngineError::new(
                    EngineErrorCode::InvalidOp,
                    "No se pueden desplazar celdas de una lista con un filtro aplicado. Quita el filtro o trabaja con filas enteras.",
                )),
                _ => Ok(None),
            }
        }
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_range_is_split_at_the_hidden_rows() {
        let f = Filtered::new(vec![(0, 9)], vec![5, 2, 3, 9]).unwrap();
        let rows = |r0, r1| f.split(CellRange { r0, c0: 1, r1, c1: 1 }).iter().map(|r| (r.r0, r.r1)).collect::<Vec<_>>();
        assert_eq!(rows(1, 8), [(1, 1), (4, 4), (6, 8)]);
        assert_eq!(rows(2, 3), []);
        assert_eq!(rows(9, 12), [(10, 12)]);
        assert_eq!(f.split_formats(&[CellRange { r0: 0, c0: 1, r1: MAX_ROWS - 1, c1: 1 }]).last().map(|r| r.r1), Some(8));
    }
}
