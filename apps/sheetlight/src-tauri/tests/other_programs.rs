//! Files of programs that leave out formats that Excel does without.

mod common;

use common::actor::{scratch_dir, Actor};
use common::book::book_with_styles;
use sheetlight_lib::engine::types::*;

const CELL: &str = "<sheetData><row r=\"1\"><c r=\"A1\"><v>7</v></c></row></sheetData>";

#[test]
fn a_file_with_few_formats_is_opened_edited_and_saved() {
    let xfs = "<cellXfs count=\"2\"><xf numFmtId=\"0\"/><xf numFmtId=\"9\" applyNumberFormat=\"1\"/></cellXfs>";
    let dxfs = format!("<fonts count=\"1\"><font><b/></font></fonts>{xfs}<dxfs count=\"0\"/>");
    for (name, styles) in [("no-part", None), ("empty", Some("")), ("only-xfs", Some(xfs)), ("no-names", Some(dxfs.as_str()))] {
        let actor = Actor::start();
        let info = actor.open(&book_with_styles(name, CELL, styles)).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        let sheet = info.sheets[0].id;
        assert_eq!(actor.cell(info.doc, sheet, 0, 0).value, CellValue::Number { value: 7.0 });
        actor.set(info.doc, sheet, 1, 0, "8");
        let patch = StylePatch { bold: Some(true), fill: Some(Some("#ffff00".into())), ..StylePatch::default() };
        actor.apply(info.doc, vec![EngineOp::SetStyle { sheet, ranges: vec![CellRange { r0: 1, c0: 0, r1: 1, c1: 0 }], patch }]).unwrap();
        let path = scratch_dir("other-programs").join(format!("{name}.xlsx"));
        actor.save_as(info.doc, &path, SaveFormat::Xlsx);
        let again = actor.open(&path).unwrap();
        let cell = actor.cell(again.doc, again.sheets[0].id, 1, 0);
        assert_eq!((cell.value, cell.format.style.bold), (CellValue::Number { value: 8.0 }, Some(true)), "{name}");
    }
}
