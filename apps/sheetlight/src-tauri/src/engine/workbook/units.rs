//! Size units. The contract uses CSS px at 100% zoom; IronCalc's API uses its
//! own "pixels": row height = points × 1.5625 (`ROW_HEIGHT_FACTOR`) and column
//! width = characters × 9 (`COLUMN_WIDTH_FACTOR`), while the stored `Row.height`
//! is points and `Col.width` is characters (the xlsx values).
//!
//! Conversions (Excel at 96 dpi, Calibri 11, max digit width 7 px):
//! - rows: CSS px = points × 4/3 (15 pt → 20 px);
//! - cols: the width of the file counts the 5 px of margin, unlike the one that Excel says (a column of
//!   12 is 12.7109375 in the file, and 89 px). Measured in Excel 16 with 22 widths.

use ironcalc_base::{COLUMN_WIDTH_FACTOR, ROW_HEIGHT_FACTOR};

/// Excel's default row height (15 pt) in CSS px.
pub const DEFAULT_ROW_PX: f64 = 20.0;
/// Excel's default column width (8.43 chars, 9.140625 in the file) in CSS px.
pub const DEFAULT_COL_PX: f64 = 64.0;

pub fn points_to_px(points: f64) -> f64 {
    round2(points * 4.0 / 3.0)
}

pub fn px_to_points(px: f64) -> f64 {
    px * 3.0 / 4.0
}

/// CSS px → value for `UserModel::set_rows_height`.
pub fn px_to_ic_row(px: f64) -> f64 {
    px_to_points(px) * ROW_HEIGHT_FACTOR
}

pub fn chars_to_px(chars: f64) -> f64 {
    ((chars * 256.0 + 18.0) / 256.0 * 7.0).floor()
}

pub fn px_to_chars(px: f64) -> f64 {
    (px / 7.0 * 256.0).floor() / 256.0
}

/// CSS px → value for `UserModel::set_columns_width`.
pub fn px_to_ic_col(px: f64) -> f64 {
    px_to_chars(px) * COLUMN_WIDTH_FACTOR
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excel_defaults_round_trip() {
        assert_eq!(points_to_px(15.0), 20.0);
        assert_eq!(chars_to_px(9.140625), 64.0);
        assert_eq!(px_to_chars(64.0), 9.140625);
        for (file, px) in [(0.3, 2.0), (0.5, 3.0), (0.85546875, 6.0), (1.0, 7.0), (1.5, 10.0), (5.0, 35.0), (8.43, 59.0), (12.7109375, 89.0), (13.3, 93.0), (20.5703125, 144.0), (33.3, 233.0), (100.0, 700.0)] {
            assert_eq!(chars_to_px(file), px, "{file}");
        }
        for (px, file) in [(6.0, 0.85546875), (12.0, 1.7109375), (26.0, 3.7109375), (89.0, 12.7109375), (145.0, 20.7109375), (355.0, 50.7109375)] {
            assert_eq!(px_to_chars(px), file);
        }
        assert_eq!(chars_to_px(px_to_chars(64.0)), 64.0);
        assert_eq!(chars_to_px(px_to_chars(120.0)), 120.0);
        assert_eq!(chars_to_px(px_to_chars(8.0)), 8.0);
        assert!((px_to_ic_row(20.0) / ROW_HEIGHT_FACTOR - 15.0).abs() < 1e-9);
    }
}
