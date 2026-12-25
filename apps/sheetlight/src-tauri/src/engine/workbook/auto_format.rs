//! The format that Excel gives to a cell without one when a formula is typed in it.
//!
//! The rules come from what Excel 16 does with some 300 formulas; `tests/typed_formulas.rs` has them.

use ironcalc_base::expressions::parser::Node;
use ironcalc_base::expressions::token::OpUnary;
use ironcalc_base::Model;

use super::fill::is_date_format;
use super::number_format::{CURRENCY_RED, SHORT_DATE, SHORT_DATE_TIME};
use super::styles;

#[derive(Debug, Clone, PartialEq)]
enum Asked {
    /// It leaves the format to the other part.
    Nothing,
    Code(String),
    /// The whole is `General`, whatever the rest is.
    General,
}

struct Reader<'a> {
    model: &'a Model<'a>,
    sheet: u32,
    row: i32,
    col: i32,
}

/// The format for the formula of a cell. `None` is `General`.
pub(super) fn of(model: &Model<'_>, sheet: u32, row: i32, col: i32) -> Option<String> {
    let cell = model.workbook.worksheets.get(sheet as usize)?.cell(row, col)?;
    let node = &model.parsed_formulas.get(sheet as usize)?.get(cell.get_formula()? as usize)?.0;
    match (Reader { model, sheet, row, col }).read(node) {
        // With the format of texts, the formula would become a text when it is typed again.
        Asked::Code(code) if code != "@" => Some(code),
        _ => None,
    }
}

/// Of two that are added. A date and another date are no date.
fn both(left: Asked, right: Asked) -> Asked {
    match (left, right) {
        (Asked::General, _) | (_, Asked::General) => Asked::General,
        (Asked::Nothing, other) => other,
        (Asked::Code(a), Asked::Code(b)) if a == "h:mm:ss" && b == "[h]:mm:ss" => Asked::Code(b),
        (Asked::Code(a), Asked::Code(b)) if is_date_format(&a) && is_date_format(&b) => Asked::General,
        (left, _) => left,
    }
}

impl Reader<'_> {
    fn read(&self, node: &Node) -> Asked {
        let of = |code: &str| Asked::Code(code.to_string());
        match node {
            Node::ReferenceKind { sheet_index, absolute_row, absolute_column, row, column, .. } => self.cell(*sheet_index, (*row, *absolute_row), (*column, *absolute_column)),
            // Only its first cell counts.
            Node::RangeKind { sheet_index, absolute_row1, absolute_column1, row1, column1, .. } => self.cell(*sheet_index, (*row1, *absolute_row1), (*column1, *absolute_column1)),
            Node::OpSumKind { left, right, .. } => both(self.read(left), self.read(right)),
            Node::OpProductKind { .. } | Node::OpPowerKind { .. } | Node::UnaryKind { kind: OpUnary::Percentage, .. } => Asked::General,
            Node::UnaryKind { right, .. } => self.read(right),
            Node::FunctionKind { kind, args } => match format!("{kind:?}").as_str() {
                "Sum" => match self.all(args) {
                    // The hours of a sum go on after 24.
                    Asked::Code(code) if code == "h:mm:ss" => of("[h]:mm:ss"),
                    other => other,
                },
                "Average" | "Min" | "Max" | "Median" | "Int" | "Trunc" | "Round" | "Roundup" | "Rounddown" | "Mod" => self.all(args),
                "Date" | "Today" => of(SHORT_DATE),
                "Now" => of(SHORT_DATE_TIME),
                "Time" => of("h:mm AM/PM"),
                "Pmt" | "Ipmt" | "Ppmt" | "Pv" | "Fv" | "Npv" | "Sln" | "Syd" | "Db" | "Ddb" | "Vdb" => of(CURRENCY_RED),
                "Irr" | "Mirr" | "Rate" => of("0%"),
                _ => Asked::Nothing,
            },
            _ => Asked::Nothing,
        }
    }

    fn all(&self, args: &[Node]) -> Asked {
        args.iter().fold(Asked::Nothing, |before, arg| both(before, self.read(arg)))
    }

    /// The format of a cell of the same sheet; of another one, Excel does not take it.
    fn cell(&self, sheet: u32, row: (i32, bool), col: (i32, bool)) -> Asked {
        if sheet != self.sheet {
            return Asked::Nothing;
        }
        let row = if row.1 { row.0 } else { row.0 + self.row };
        let col = if col.1 { col.0 } else { col.0 + self.col };
        let xf = self.model.get_cell_style_index(sheet, row, col).unwrap_or(0);
        match styles::style_at(&self.model.workbook.styles, xf) {
            Some(style) if !style.num_fmt.eq_ignore_ascii_case("general") => Asked::Code(style.num_fmt),
            _ => Asked::Nothing,
        }
    }
}
