//! Heights of rows and widths of columns that the file does not say, or that Excel worked out.

mod common;

use std::io::Read;

use common::actor::{scratch_dir, Actor};
use common::book::book_with_styles;
use sheetlight_lib::engine::types::*;

/// 1 wraps, 2 is of 20 points, 3 is a bold one of 14 that wraps.
const STYLES: &str = "<fonts count=\"3\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font><sz val=\"20\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"14\"/><name val=\"Arial\"/></font></fonts><fills count=\"1\"><fill><patternFill patternType=\"none\"/></fill></fills><borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf/></cellStyleXfs><cellXfs count=\"4\"><xf/><xf applyAlignment=\"1\"><alignment wrapText=\"1\"/></xf><xf fontId=\"1\" applyFont=\"1\"/><xf fontId=\"2\" applyFont=\"1\" applyAlignment=\"1\"><alignment wrapText=\"1\"/></xf></cellXfs>";

fn text(cell: &str, style: u32, text: &str) -> String {
    format!("<c r=\"{cell}\" s=\"{style}\" t=\"inlineStr\"><is><t>{text}</t></is></c>")
}

fn size(actor: &Actor, doc: DocumentId, sheet: SheetId, row: u32) -> Option<f64> {
    actor.sheet_info(doc, sheet).row_overrides.iter().find(|o| o.index == row).and_then(|o| o.size)
}

fn fits(actor: &Actor, doc: DocumentId, sheet: SheetId) -> Vec<RowFit> {
    actor.call(move |s| s.row_fits(doc, sheet, 0, 99)).unwrap()
}

fn sheet_xml(path: &std::path::Path) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut out = String::new();
    zip.by_name("xl/worksheets/sheet1.xml").unwrap().read_to_string(&mut out).unwrap();
    out
}

#[test]
fn the_height_of_the_file_is_used_until_the_row_changes() {
    let long = "Un texto que ocupa varias líneas en su celda";
    let rows = format!(
        "<sheetData><row r=\"1\" ht=\"60\">{}</row><row r=\"2\" ht=\"30\" customHeight=\"1\">{}</row><row r=\"3\">{}</row><row r=\"4\" ht=\"15\"><c r=\"A4\"><v>1</v></c></row></sheetData>",
        text("A1", 1, long), text("A2", 1, long), text("A3", 1, long),
    );
    let actor = Actor::start();
    let info = actor.open(&book_with_styles("heights", &rows, Some(STYLES))).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    assert_eq!([0, 1, 2, 3].map(|row| size(&actor, doc, sheet, row)), [Some(80.0), Some(40.0), None, None]);
    assert_eq!(fits(&actor, doc, sheet).iter().map(|f| f.row).collect::<Vec<_>>(), [2]);

    // With another text the height of the file is not that of the row. One set by hand is.
    actor.set(doc, sheet, 0, 0, "Otro texto que también ocupa varias");
    actor.set(doc, sheet, 1, 0, "Otro texto que también ocupa varias");
    assert_eq!([0, 1].map(|row| size(&actor, doc, sheet, row)), [None, Some(40.0)]);
    assert_eq!(fits(&actor, doc, sheet).iter().map(|f| f.row).collect::<Vec<_>>(), [0, 2]);
    // It goes with its row.
    actor.apply(doc, vec![EngineOp::InsertRows { sheet, index: 0, count: 2 }]).unwrap();
    assert_eq!([2, 3].map(|row| size(&actor, doc, sheet, row)), [None, Some(40.0)]);
    actor.undo(doc);

    // What is saved says what it said: nothing is written that was not there.
    let path = scratch_dir("heights-saved").join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    let saved = sheet_xml(&path);
    assert!(saved.contains("<row r=\"1\" ht=\"60\">") && saved.contains("ht=\"30\" customHeight=\"1\"") && saved.contains("<row r=\"3\">"), "{saved}");

    actor.undo(doc);
    actor.undo(doc);
    assert_eq!(size(&actor, doc, sheet, 0), Some(80.0));
}

#[test]
fn what_a_height_depends_on() {
    let rows = format!(
        "<cols><col min=\"2\" max=\"2\" width=\"20.7109375\" customWidth=\"1\"/></cols><sheetData><row r=\"1\"><c r=\"A1\" s=\"2\"/></row><row r=\"2\">{}{}</row><row r=\"3\">{}</row><row r=\"4\">{}</row><row r=\"6\" s=\"2\" customFormat=\"1\"/><row r=\"7\" hidden=\"1\"><c r=\"A7\" s=\"2\"/></row><row r=\"8\"><c r=\"A8\" s=\"1\"><v>123456789012345</v></c></row></sheetData><mergeCells count=\"2\"><mergeCell ref=\"A3:B3\"/><mergeCell ref=\"A4:A5\"/></mergeCells>",
        text("A2", 1, "sí"), text("B2", 3, "uno\ndos"), text("A3", 3, "un texto que no hace crecer la fila porque está combinado"), text("A4", 2, "dos filas"),
    );
    let actor = Actor::start();
    let info = actor.open(&book_with_styles("fits", &rows, Some(STYLES))).unwrap();
    let found = fits(&actor, info.doc, info.sheets[0].id);
    let brief: Vec<_> = found.iter().map(|f| (f.row, f.fonts.iter().map(|x| x.size).collect::<Vec<_>>(), f.texts.iter().map(|t| (t.text.as_str(), t.width)).collect::<Vec<_>>())).collect();
    assert_eq!(brief, [(0, vec![20.0], vec![]), (1, vec![14.0], vec![("uno\ndos", 145.0)]), (2, vec![14.0], vec![]), (5, vec![20.0], vec![])]);
    assert!(found[1].texts[0].font.bold && found[1].texts[0].font.family == "Arial");
}

#[test]
fn the_rest_of_the_columns_can_be_hidden() {
    let rows = "<sheetFormatPr defaultColWidth=\"0\" defaultRowHeight=\"15\"/><cols><col min=\"1\" max=\"3\" width=\"12.7109375\" customWidth=\"1\"/></cols><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row></sheetData>";
    let actor = Actor::start();
    let info = actor.open(&book_with_styles("rest-hidden", rows, Some(STYLES))).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let look = || {
        let info = actor.sheet_info(doc, sheet);
        assert_eq!(info.default_col_width, 64.0);
        let of = |col: u32| info.col_overrides.iter().find(|o| o.index == col).map(|o| (o.size, o.hidden == Some(true)));
        [2, 3, 4, 16383].map(of)
    };
    let hidden = Some((None, true));
    assert_eq!(look(), [Some((Some(89.0), false)), hidden, hidden, hidden]);
    actor.apply(doc, vec![EngineOp::SetHidden { sheet, axis: Axis::Col, indices: vec![3], hidden: false }]).unwrap();
    assert_eq!(look()[1..], [Some((Some(64.0), false)), hidden, hidden]);
    let path = scratch_dir("rest-hidden-saved").join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    assert!(sheet_xml(&path).contains("defaultColWidth=\"0\""));
    let again = actor.open(&path).unwrap();
    let info = actor.sheet_info(again.doc, again.sheets[0].id);
    assert_eq!(info.col_overrides.iter().filter(|o| o.hidden != Some(true)).count(), 4);
}
