//! The CSV file a workbook comes from. The cells that nobody has edited since are saved with the
//! text the file had, wherever they are after inserting, deleting and sorting.

use std::sync::Arc;

use super::value::Val;
use super::write::{write_value, CsvTarget};
use super::Shared;
use crate::engine::types::{Axis, CellValue};

const NEW: u32 = u32::MAX;

#[derive(Clone)]
pub struct Origin {
    pub(super) shared: Arc<Shared>,
    /// Row and column of the file of each one of the sheet. `None` while they are the same.
    rows: Option<Arc<Vec<u32>>>,
    cols: Option<Arc<Vec<u32>>>,
}

impl std::fmt::Debug for Origin {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Origin")
    }
}

impl PartialEq for Origin {
    fn eq(&self, other: &Self) -> bool {
        let same = |a: &Option<Arc<Vec<u32>>>, b: &Option<Arc<Vec<u32>>>| match (a, b) {
            (Some(a), Some(b)) => Arc::ptr_eq(a, b),
            _ => a.is_none() && b.is_none(),
        };
        Arc::ptr_eq(&self.shared, &other.shared) && same(&self.rows, &other.rows) && same(&self.cols, &other.cols)
    }
}

impl Origin {
    pub(super) fn new(shared: Arc<Shared>) -> Self {
        Self { shared, rows: None, cols: None }
    }

    /// The map of an axis, to change it. As long as the file is.
    fn map(&mut self, axis: Axis) -> &mut Vec<u32> {
        let len = {
            let data = self.shared.data.read().unwrap_or_else(|e| e.into_inner());
            if axis == Axis::Row { data.row_bound() } else { data.view.width.max(data.ncols()) }
        };
        let map = if axis == Axis::Row { &mut self.rows } else { &mut self.cols };
        Arc::make_mut(map.get_or_insert_with(|| Arc::new((0..len).collect())))
    }

    pub fn shift(&mut self, axis: Axis, insert: bool, index: u32, count: u32) {
        let map = self.map(axis);
        let index = index as usize;
        if index >= map.len() {
            return;
        }
        if insert {
            map.splice(index..index, std::iter::repeat_n(NEW, count as usize));
        } else {
            map.drain(index..(index + count as usize).min(map.len()));
        }
    }

    /// Rows that changed places, as (where it is, where it was).
    pub fn permute(&mut self, moves: &[(u32, u32)]) {
        let map = self.map(Axis::Row);
        let before: Vec<u32> = moves.iter().map(|(_, from)| map.get(*from as usize).copied().unwrap_or(NEW)).collect();
        for ((to, _), row) in moves.iter().zip(before) {
            if let Some(slot) = map.get_mut(*to as usize) {
                *slot = row;
            }
        }
    }

    /// Number of columns, counting the empty ones at the end.
    pub fn width(&self) -> u32 {
        match &self.cols {
            Some(cols) => cols.len() as u32,
            None => self.shared.data.read().unwrap_or_else(|e| e.into_inner()).view.width,
        }
    }

    /// How many fields the record of a row had, where the columns are now.
    pub fn fields(&self, row: u32) -> usize {
        let row = match self.rows.as_ref().map(|rows| rows.get(row as usize)) {
            None => row,
            Some(Some(row)) if *row != NEW => *row,
            _ => return usize::MAX,
        };
        let fields = self.shared.data.read().unwrap_or_else(|e| e.into_inner()).view.least_fields(row);
        match &self.cols {
            Some(cols) if fields != u32::MAX => cols.iter().rposition(|col| *col < fields).map_or(0, |last| last + 1),
            _ if fields == u32::MAX => usize::MAX,
            _ => fields as usize,
        }
    }

    /// The line break of the file, and whether the last line has none.
    pub fn line_ends(&self) -> (&'static str, bool) {
        let data = self.shared.data.read().unwrap_or_else(|e| e.into_inner());
        (data.format.newline, data.open_end)
    }

    /// Text the file has for this cell, if it still holds the same value with the same format.
    pub fn text(&self, row: u32, col: u32, value: &CellValue, num_fmt: &str, target: &CsvTarget, out: &mut String) -> bool {
        let at = |map: &Option<Arc<Vec<u32>>>, i: u32| map.as_ref().map_or(Some(i), |m| m.get(i as usize).copied().filter(|r| *r != NEW));
        let (Some(row), Some(col)) = (at(&self.rows, row), at(&self.cols, col)) else { return false };
        let data = self.shared.data.read().unwrap_or_else(|e| e.into_inner());
        let val = data.get(row, col);
        let same = match (val, value) {
            (Val::Num(a, fmt, _), CellValue::Number { value }) => a == *value && fmt.code().eq_ignore_ascii_case(num_fmt),
            (Val::Bool(a, _), CellValue::Bool { value }) => a == *value,
            (Val::Text(id), CellValue::Text { value }) => data.strings.get(id) == value,
            _ => false,
        };
        if same {
            write_value(&data, val, target, out);
        }
        same
    }
}
