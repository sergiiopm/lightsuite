//! How the file says that each sheet is printed: paper, margins, areas, breaks, headers.
//!
//! It is read, as the rules are, from the original after doing to it what saving would do
//! (`rules.rs`), so that an inserted row also moves the area and the breaks.

use super::WorkbookBackend;
use crate::engine::types::*;
use crate::xlsx_package::{a1, xml};

/// The elements of a sheet that say how it is printed. `sheetPr` goes before the cells.
pub(super) const KEPT: [&str; 7] = ["sheetPr", "printOptions", "pageMargins", "pageSetup", "headerFooter", "rowBreaks", "colBreaks"];

fn on(e: &xml::Elem<'_>, name: &str, otherwise: bool) -> bool {
    e.attr(name).map_or(otherwise, |v| matches!(&*v, "1" | "true" | "on"))
}

fn number<T: std::str::FromStr>(e: &xml::Elem<'_>, name: &str) -> Option<T> {
    e.attr(name)?.trim().parse().ok()
}

/// `297mm`, `11in`, in millimetres.
fn length(text: &str) -> Option<f64> {
    let text = text.trim();
    let unit = text.trim_start_matches(|c: char| c.is_ascii_digit() || c == '.');
    let value: f64 = text[..text.len() - unit.len()].parse().ok()?;
    let one = match unit.trim() {
        "mm" => 1.0,
        "cm" => 10.0,
        "in" => 25.4,
        "pt" => 25.4 / 72.0,
        "pc" | "pi" => 25.4 / 6.0,
        _ => return None,
    };
    Some(value * one).filter(|v| (10.0..5000.0).contains(v))
}

/// The setup that a sheet has in its own XML.
pub(super) fn read(text: &str, elems: &[xml::Elem<'_>]) -> PageSetup {
    let mut out = PageSetup::default();
    let Some(root) = xml::root(elems) else { return out };
    let mut fits = false;
    let (mut wide, mut tall) = (1, 1);
    // Only those of the sheet: a custom view has its own.
    for e in xml::children(elems, &root) {
        match e.local() {
            "sheetPr" => fits = xml::descendants(elems, e, "pageSetUpPr").any(|p| on(p, "fitToPage", false)),
            "printOptions" => {
                out.center_horizontally = on(e, "horizontalCentered", false);
                out.center_vertically = on(e, "verticalCentered", false);
                out.grid_lines = on(e, "gridLines", false);
                out.headings = on(e, "headings", false);
            }
            "pageMargins" => {
                let margin = |name: &str, usual: f64| number::<f64>(e, name).filter(|v| (0.0..50.0).contains(v)).unwrap_or(usual);
                let usual = PageMargins::default();
                out.margins = PageMargins {
                    left: margin("left", usual.left),
                    right: margin("right", usual.right),
                    top: margin("top", usual.top),
                    bottom: margin("bottom", usual.bottom),
                    header: margin("header", usual.header),
                    footer: margin("footer", usual.footer),
                };
            }
            "pageSetup" => {
                out.landscape = e.attr("orientation").is_some_and(|v| &*v == "landscape");
                out.paper_mm = e.attr("paperWidth").and_then(|v| length(&v)).zip(e.attr("paperHeight").and_then(|v| length(&v)));
                // Left out, it is the usual one of the format, which is Letter.
                out.paper = number(e, "paperSize").or(if out.paper_mm.is_some() { None } else { Some(1) });
                out.scale = number::<u32>(e, "scale").filter(|v| (10..=400).contains(v)).unwrap_or(100);
                wide = number(e, "fitToWidth").unwrap_or(1);
                tall = number(e, "fitToHeight").unwrap_or(1);
                out.over_then_down = e.attr("pageOrder").is_some_and(|v| &*v == "overThenDown");
                out.black_and_white = on(e, "blackAndWhite", false);
                out.first_page = number(e, "firstPageNumber").filter(|_| on(e, "useFirstPageNumber", false));
            }
            "headerFooter" => {
                let part = |name: &str| xml::child_text(text, elems, e, name).map(|v| xml::unescape(v).into_owned()).unwrap_or_default();
                let pair = |header: &str, footer: &str| HeaderFooter { header: part(header), footer: part(footer) };
                out.odd = pair("oddHeader", "oddFooter");
                out.even = on(e, "differentOddEven", false).then(|| pair("evenHeader", "evenFooter"));
                out.first = on(e, "differentFirst", false).then(|| pair("firstHeader", "firstFooter"));
                out.header_scales = on(e, "scaleWithDoc", true);
                out.header_aligns = on(e, "alignWithMargins", true);
            }
            "rowBreaks" | "colBreaks" => {
                // `id` is how many rows go before the break.
                let mut breaks: Vec<u32> = xml::children(elems, e).filter(|b| on(b, "man", false)).filter_map(|b| number(b, "id")).filter(|id| *id > 0).collect();
                breaks.sort_unstable();
                breaks.dedup();
                *(if e.local() == "rowBreaks" { &mut out.row_breaks } else { &mut out.col_breaks }) = breaks;
            }
            _ => {}
        }
    }
    out.fit = fits.then_some((wide, tall));
    out
}

/// The parts of `'My, sheet'!$A$1:$B$2,'My, sheet'!$D:$D`, without their sheets.
fn parts(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let (mut quoted, mut start) = (false, 0);
    for (at, c) in text.char_indices() {
        match c {
            '\'' => quoted = !quoted,
            '!' if !quoted => start = at + 1,
            ',' if !quoted => {
                out.push(&text[start..at]);
                start = at + 1;
            }
            _ => {}
        }
    }
    out.push(&text[start..]);
    out
}

/// Puts in each sheet the names that say what is printed and what is repeated.
pub(super) fn read_names(workbook: &str, sheets: &mut [&mut PageSetup]) {
    let elems = xml::elements_upto(workbook, 3);
    for e in elems.iter().filter(|e| e.local() == "definedName") {
        let Some(name) = e.attr("name") else { continue };
        let Some(sheet) = number::<usize>(e, "localSheetId").and_then(|i| sheets.get_mut(i)) else { continue };
        let value = xml::unescape(e.inner(workbook));
        if name.eq_ignore_ascii_case("_xlnm.Print_Area") {
            sheet.areas = parts(&value).into_iter().filter_map(a1::parse_range).collect();
        } else if name.eq_ignore_ascii_case("_xlnm.Print_Titles") {
            for range in parts(&value).into_iter().filter_map(a1::parse_range) {
                if range.c0 == 0 && range.c1 == MAX_COLS - 1 {
                    sheet.title_rows = Some((range.r0, range.r1));
                } else if range.r0 == 0 && range.r1 == MAX_ROWS - 1 {
                    sheet.title_cols = Some((range.c0, range.c1));
                }
            }
        }
    }
}

impl WorkbookBackend {
    pub fn page_setup(&self, sheet: SheetId) -> EngineResult<PageSetup> {
        let index = self.sheet_index(sheet)? as usize;
        let mut page = self.replayed().get(index).map(|s| s.page.clone()).unwrap_or_default();
        page.font = self.model().workbook.styles.fonts.first().map(|f| (f.name.clone(), f64::from(f.sz)));
        Ok(page)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(inside: &str) -> PageSetup {
        let text = format!("<worksheet>{inside}</worksheet>");
        read(&text, &xml::elements(&text))
    }

    #[test]
    fn a_sheet_that_says_nothing_has_the_usual_setup() {
        assert_eq!(setup("<sheetData/>"), PageSetup::default());
        assert_eq!(setup("<sheetData/><pageSetup orientation=\"landscape\"/>").paper, Some(1));
        assert_eq!(setup("<sheetData/><pageSetup paperWidth=\"100mm\" paperHeight=\"20cm\"/>").paper_mm, Some((100.0, 200.0)));
    }

    #[test]
    fn everything_a_sheet_can_say() {
        let s = setup(
            r#"<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetData/><customSheetViews><customSheetView><pageSetup orientation="portrait" scale="20"/></customSheetView></customSheetViews><printOptions horizontalCentered="1" gridLines="1"/><pageMargins left="0.5" right="1" top="2" bottom="0.25" header="0.1" footer="0.2"/><pageSetup paperSize="8" scale="70" fitToHeight="0" pageOrder="overThenDown" orientation="landscape" useFirstPageNumber="1" firstPageNumber="4"/><headerFooter differentFirst="1" scaleWithDoc="0"><oddHeader>&amp;LA&amp;&amp;B</oddHeader><oddFooter>&amp;P</oddFooter><evenHeader>no</evenHeader><firstHeader>one</firstHeader></headerFooter><rowBreaks count="3"><brk id="39" man="1"/><brk id="9" man="1"/><brk id="12"/></rowBreaks>"#,
        );
        assert!(s.landscape && s.center_horizontally && s.grid_lines && s.over_then_down && !s.headings && !s.header_scales && s.header_aligns);
        assert_eq!((s.paper, s.scale, s.fit, s.first_page), (Some(8), 70, Some((1, 0)), Some(4)));
        assert_eq!((s.margins.left, s.margins.footer), (0.5, 0.2));
        assert_eq!((s.odd.header.as_str(), s.odd.footer.as_str()), ("&LA&&B", "&P"));
        assert_eq!(s.first.map(|f| f.header), Some("one".to_string()));
        assert!(s.even.is_none());
        assert_eq!(s.row_breaks, [9, 39]);
    }

    #[test]
    fn names_of_each_sheet() {
        let workbook = "<workbook><sheets/><definedNames><definedName name=\"_xlnm.Print_Area\" localSheetId=\"1\">'It''s, one'!$B$2:$C$9,'It''s, one'!$E$1</definedName><definedName name=\"_xlnm.Print_Titles\" localSheetId=\"0\">A!$A:$B,A!$3:$4</definedName><definedName name=\"other\">A!$A$1</definedName></definedNames></workbook>";
        let (mut a, mut b) = (PageSetup::default(), PageSetup::default());
        read_names(workbook, &mut [&mut a, &mut b]);
        assert_eq!((a.title_cols, a.title_rows), (Some((0, 1)), Some((2, 3))));
        assert_eq!(b.areas, [CellRange { r0: 1, c0: 1, r1: 8, c1: 2 }, CellRange { r0: 0, c0: 4, r1: 0, c1: 4 }]);
    }
}
