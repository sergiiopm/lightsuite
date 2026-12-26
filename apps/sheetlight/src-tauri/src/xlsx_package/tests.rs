//! Fidelity round trips: an original package with charts, images, shapes,
//! comments, validation, autofilter, tables, sparklines, pivot tables and
//! macros is opened, edited and saved.

use std::io::Cursor;

use ironcalc::base::Model;
use ironcalc::export::save_xlsx_to_writer;

use super::package::{self, ContentTypes, Package, CONTENT_TYPES};
use super::*;
use crate::engine::backend::DocumentBackend;
use crate::engine::types::{CellInput, EngineOp, FidelityFeature, OnSave};
use crate::engine::workbook::WorkbookBackend;

const SHEET1: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">
<dimension ref="A1:B3"/>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>Mes</t></is></c><c r="B1" t="inlineStr"><is><t>Total</t></is></c></row>
<row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>10</v></c></row>
<row r="3"><c r="A3"><v>2</v></c><c r="B3"><f>B2*2</f><v>20</v></c></row>
</sheetData>
<autoFilter ref="A1:B3"><filterColumn colId="0"><filters><filter val="1"/></filters></filterColumn></autoFilter>
<conditionalFormatting sqref="B2:B3"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>15</formula></cfRule></conditionalFormatting>
<dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="A2:A3 D1"><formula1>"1,2,3"</formula1></dataValidation></dataValidations>
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="landscape" r:id="rId5"/>
<drawing r:id="rId1"/>
<legacyDrawing r:id="rId2"/>
<tableParts count="1"><tablePart r:id="rId4"/></tableParts>
<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:sparklineGroups xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Ventas!B2:B3</xm:f><xm:sqref>C3</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>
</worksheet>"#;

const SHEET1_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments1.xml"/>
<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/>
<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/printerSettings" Target="../printerSettings/printerSettings1.bin"/>
<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable" Target="../pivotTables/pivotTable1.xml"/>
</Relationships>"#;

const DRAWING1: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>15</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Gráfico 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>
<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="952500" cy="952500"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="Imagen 1"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId2"/></xdr:blipFill><xdr:spPr/></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>
<xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>20</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>22</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="4" name="Rectángulo 1"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr/></xdr:sp><xdr:clientData/></xdr:twoCellAnchor>
</xdr:wsDr>"#;

const DRAWING1_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
</Relationships>"#;

const CHART1: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:barDir val="col"/></c:barChart></c:plotArea></c:chart></c:chartSpace>"#;
const CHART1_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2011/relationships/chartColorStyle" Target="colors1.xml"/></Relationships>"#;
const COLORS1: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cs:colorStyle xmlns:cs="http://schemas.microsoft.com/office/drawing/2012/chartStyle" meth="cycle" id="10"/>"#;

const COMMENTS1: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>Ana</author></authors><commentList><comment ref="A2" authorId="0"><text><r><t>Primero</t></r></text></comment><comment ref="B3" authorId="0"><text><r><t>Doble</t></r></text></comment></commentList></comments>"#;
const VML1: &str = r##"<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape id="_x0000_s1025" type="#_x0000_t202"><x:ClientData ObjectType="Note"><x:Row>1</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>"##;
const TABLE1: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="Tabla1" displayName="Tabla1" ref="A1:B3" totalsRowShown="0"><autoFilter ref="A1:B3"/><tableColumns count="2"><tableColumn id="1" name="Mes"/><tableColumn id="2" name="Total"/></tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>"#;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfake";

fn ironcalc_bytes(model: &Model) -> Vec<u8> {
    save_xlsx_to_writer(model, Cursor::new(Vec::new())).expect("ironcalc save").into_inner()
}

/// Two sheets ("Ventas", "Notas") written by IronCalc, then decorated by hand.
fn original() -> Vec<u8> {
    let mut model = Model::new_empty("libro", "en", "UTC", "en").unwrap();
    model.rename_sheet_by_index(0, "Ventas").unwrap();
    model.add_sheet("Notas").unwrap();
    model.set_user_input(1, 1, 1, "nota".to_string()).unwrap();
    model.evaluate();
    let mut pkg = Package::read(&ironcalc_bytes(&model)).unwrap();
    let sheet1 = pkg.worksheets()[0].1.clone();
    pkg.set(&sheet1, SHEET1.as_bytes().to_vec());
    pkg.set(&package::rels_path(&sheet1), SHEET1_RELS.as_bytes().to_vec());
    for (path, data) in [
        ("xl/drawings/drawing1.xml", DRAWING1.as_bytes()),
        ("xl/drawings/_rels/drawing1.xml.rels", DRAWING1_RELS.as_bytes()),
        ("xl/charts/chart1.xml", CHART1.as_bytes()),
        ("xl/charts/_rels/chart1.xml.rels", CHART1_RELS.as_bytes()),
        ("xl/charts/colors1.xml", COLORS1.as_bytes()),
        ("xl/media/image1.png", PNG),
        ("xl/comments1.xml", COMMENTS1.as_bytes()),
        ("xl/drawings/vmlDrawing1.vml", VML1.as_bytes()),
        ("xl/tables/table1.xml", TABLE1.as_bytes()),
        ("xl/printerSettings/printerSettings1.bin", b"bin"),
        ("xl/vbaProject.bin", b"vba"),
        ("xl/pivotTables/pivotTable1.xml", br#"<pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="T"><location ref="F1:G4"/></pivotTableDefinition>"#),
    ] {
        pkg.set(path, data.to_vec());
    }
    let workbook = pkg.workbook_path();
    // A file that does not ask for a calculation yet, unlike the ones IronCalc writes.
    let text = pkg.text(&workbook).unwrap().replace(r#" fullCalcOnLoad="1""#, "");
    pkg.set(&workbook, text.into_bytes());
    let mut rels = pkg.rels(&workbook);
    rels.push(package::Rel { id: "rId90".into(), rel_type: "http://schemas.microsoft.com/office/2006/relationships/vbaProject".into(), target: "vbaProject.bin".into(), external: false });
    pkg.set_rels(&workbook, &rels);
    let mut ct = ContentTypes::parse(&pkg.text(CONTENT_TYPES).unwrap());
    ct.ensure("xl/media/image1.png", "image/png", true);
    ct.ensure("xl/drawings/vmlDrawing1.vml", "application/vnd.openxmlformats-officedocument.vmlDrawing", true);
    ct.ensure("xl/printerSettings/printerSettings1.bin", "application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings", true);
    ct.ensure("xl/drawings/drawing1.xml", package::CT_DRAWING, false);
    ct.ensure("xl/charts/chart1.xml", package::CT_CHART, false);
    ct.ensure("xl/charts/colors1.xml", "application/vnd.ms-office.chartcolorstyle+xml", false);
    ct.ensure("xl/comments1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml", false);
    ct.ensure("xl/vbaProject.bin", "application/vnd.ms-office.vbaProject", false);
    ct.ensure("xl/pivotTables/pivotTable1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml", false);
    ct.ensure("xl/tables/table1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml", false);
    pkg.set(CONTENT_TYPES, ct.write().into_bytes());
    pkg.write().unwrap()
}

/// Opens the package, runs `edit` as one batch and saves it.
fn edited(bytes: &[u8], macros: bool, edit: impl FnOnce(&[u32], &[ChartSpec]) -> Vec<EngineOp>) -> (Package, Vec<FidelityFeature>) {
    let original = inspect(bytes).unwrap();
    let mut doc = WorkbookBackend::open(&original, "libro").unwrap();
    let ids: Vec<u32> = doc.sheets().iter().map(|s| s.id).collect();
    let ops = edit(&ids, &doc.all_charts());
    doc.apply(&ops).unwrap();
    let (out, lost) = doc.save_xlsx(Some(&original), macros).unwrap();
    // What comes out opens again with the same cells.
    let again = WorkbookBackend::open(&inspect(&out).unwrap(), "libro").unwrap();
    for (a, b) in doc.sheets().iter().zip(again.sheets()) {
        assert_eq!(a.name, b.name);
        let read = |d: &WorkbookBackend, id| {
            let mut cells = Vec::new();
            d.export_cells(id, &mut |r, c, v| cells.push((r, c, v.to_string()))).unwrap();
            cells
        };
        assert_eq!(read(&doc, a.id), read(&again, b.id), "{}", a.name);
    }
    (assert_consistent(&out), lost)
}

fn set(sheet: u32, row: u32, col: u32, input: &str) -> EngineOp {
    EngineOp::SetCells { sheet, cells: vec![CellInput { row, col, input: input.into(), num_fmt: None, typed: None }] }
}

/// Parts that are not the same in both packages.
fn changed_parts(before: &[u8], after: &Package) -> Vec<String> {
    let before = Package::read(before).unwrap();
    let names: std::collections::BTreeSet<&str> = before.names().chain(after.names()).collect();
    names.into_iter().filter(|n| before.get(n) != after.get(n)).map(str::to_string).collect()
}

fn warning(pkg: &OriginalPackage, feature: FidelityFeature) -> Option<(u32, OnSave)> {
    pkg.warnings.iter().find(|w| w.feature == feature).map(|w| (w.count, w.on_save))
}

/// Every non-external relationship target exists and every part has a content type.
fn assert_consistent(bytes: &[u8]) -> Package {
    let pkg = Package::read(bytes).unwrap();
    let ct = ContentTypes::parse(&pkg.text(CONTENT_TYPES).unwrap());
    let names: Vec<String> = pkg.names().map(str::to_string).collect();
    for name in &names {
        if name.ends_with(".rels") {
            let source = name.replace("_rels/", "").trim_end_matches(".rels").to_string();
            for rel in pkg.rels(&source).iter().filter(|r| !r.external) {
                let target = package::resolve_target(&source, &rel.target);
                assert!(pkg.contains(&target), "{name}: missing target {target}");
            }
        } else if name != CONTENT_TYPES {
            assert!(ct.of(name).is_some(), "no content type for {name}");
        }
    }
    pkg
}

fn sheet_xml(pkg: &Package, index: usize) -> String {
    pkg.text(&pkg.worksheets()[index].1).unwrap()
}

#[test]
fn inspect_reports_every_feature() {
    let pkg = inspect(&original()).unwrap();
    assert_eq!(warning(&pkg, FidelityFeature::Charts), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::Images), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::Shapes), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::Comments), Some((2, OnSave::Editable)));
    assert_eq!(warning(&pkg, FidelityFeature::DataValidation), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::AutoFilter), Some((1, OnSave::Editable)));
    assert_eq!(warning(&pkg, FidelityFeature::ConditionalFormatting), Some((1, OnSave::Editable)));
    assert_eq!(warning(&pkg, FidelityFeature::Tables), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::Sparklines), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::PivotTables), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::Macros), Some((1, OnSave::Preserved)));
    assert_eq!(warning(&pkg, FidelityFeature::Slicers), None);
    assert_eq!((pkg.auto_filters[0].0, pkg.auto_filters[0].1.range), (0, CellRange { r0: 0, c0: 0, r1: 2, c1: 1 }));
    assert_eq!(pkg.auto_filters[0].1.columns, vec![(0, Some(FileCriteria { values: vec!["1".into()], ..FileCriteria::default() }))]);
    assert_eq!(pkg.data_validations[0].0, 0);
    assert_eq!(pkg.data_validations[0].1.len(), 2);
}

#[test]
fn plain_ironcalc_files_have_no_warnings() {
    let model = Model::new_empty("libro", "en", "UTC", "en").unwrap();
    let pkg = inspect(&ironcalc_bytes(&model)).unwrap();
    assert!(pkg.warnings.is_empty(), "{:?}", pkg.warnings);
    assert!(inspect(b"no es un zip").is_err());
}

#[test]
fn unedited_files_are_saved_byte_for_byte() {
    let bytes = original();
    let original = inspect(&bytes).unwrap();
    let mut doc = WorkbookBackend::open(&original, "libro").unwrap();
    // The package says it is a plain workbook, so it is saved as one.
    let (out, lost) = doc.save_xlsx(Some(&original), false).unwrap();
    assert_eq!(lost, [FidelityFeature::Macros]);
    let clean = inspect(&out).unwrap();
    assert!(!assert_consistent(&out).contains("xl/vbaProject.bin"));

    let sheet = doc.active_sheet();
    doc.apply(&[set(sheet, 1, 0, "7")]).unwrap();
    doc.undo().unwrap();
    let mut doc = WorkbookBackend::open(&clean, "libro").unwrap();
    doc.apply(&[set(sheet, 1, 0, "7")]).unwrap();
    doc.undo().unwrap();
    assert_eq!(doc.save_xlsx(Some(&clean), false).unwrap(), (out, Vec::new()));
}

#[test]
fn an_edited_cell_changes_only_its_sheet() {
    let bytes = original();
    let (pkg, lost) = edited(&bytes, true, |s, _| vec![set(s[0], 1, 1, "12")]);
    assert!(lost.is_empty());
    assert!(pkg.contains("xl/vbaProject.bin"));
    // The workbook asks Excel to calculate, and its type is the one with macros.
    let sheet = pkg.worksheets()[0].1.clone();
    assert_eq!(changed_parts(&bytes, &pkg), [CONTENT_TYPES, "xl/workbook.xml", sheet.as_str()]);
    let expected = SHEET1
        .replace(r#"<c r="B2"><v>10</v></c>"#, r#"<c r="B2"><v>12</v></c>"#)
        .replace("<f>B2*2</f><v>20</v>", "<f>B2*2</f><v>24</v>");
    assert_eq!(pkg.text(&sheet).unwrap(), expected);
}

#[test]
fn parts_follow_sheets_on_reorder_and_delete() {
    let bytes = original();
    let (pkg, _) = edited(&bytes, true, |s, _| {
        vec![EngineOp::MoveSheet { sheet: s[1], index: 0 }, EngineOp::SetAutoFilter { sheet: s[0], range: None }]
    });
    assert!(!sheet_xml(&pkg, 0).contains("<drawing"));
    assert!(sheet_xml(&pkg, 1).contains("<drawing"));
    assert!(!sheet_xml(&pkg, 1).contains("<autoFilter"), "autofilter removed by the user");

    let (pkg, _) = edited(&bytes, true, |s, _| {
        vec![
            EngineOp::DeleteSheet { sheet: s[0] },
            EngineOp::SetCells { sheet: s[1], cells: (0..5).map(|row| CellInput { row, col: 0, input: row.to_string(), num_fmt: None, typed: None }).collect() },
            EngineOp::SetAutoFilter { sheet: s[1], range: Some(CellRange { r0: 0, c0: 0, r1: 4, c1: 0 }) },
        ]
    });
    for part in ["xl/drawings/drawing1.xml", "xl/charts/chart1.xml", "xl/tables/table1.xml", "xl/comments1.xml", "xl/media/image1.png"] {
        assert!(!pkg.contains(part), "{part} belonged to the deleted sheet");
    }
    assert!(sheet_xml(&pkg, 0).contains(r#"<autoFilter ref="A1:A5"/>"#));
    assert!(pkg.text("xl/workbook.xml").unwrap().contains("_xlnm._FilterDatabase"));
}

#[test]
fn notes_are_added_changed_and_removed() {
    let bytes = original();
    let note = |sheet, row, col, text: Option<&str>| EngineOp::SetComment { sheet, row, col, text: text.map(str::to_string) };
    let (pkg, _) = edited(&bytes, true, |s, _| vec![note(s[0], 1, 0, None), note(s[0], 2, 1, Some("Cambiada")), note(s[0], 0, 1, Some("Nueva")), note(s[1], 0, 0, Some("Otra"))]);
    let comments = pkg.text("xl/comments1.xml").unwrap();
    assert!(!comments.contains("Primero") && comments.contains("Cambiada") && comments.contains("Nueva"), "{comments}");
    assert!(sheet_xml(&pkg, 1).contains("<legacyDrawing"));
    let again = inspect(&pkg.write().unwrap()).unwrap();
    assert_eq!(warning(&again, FidelityFeature::Comments), Some((3, OnSave::Editable)));
}

#[test]
fn rows_and_columns_move_everything_the_sheet_has() {
    let bytes = original();
    let (pkg, _) = edited(&bytes, true, |s, _| vec![EngineOp::InsertRows { sheet: s[0], index: 1, count: 2 }]);
    let sheet = sheet_xml(&pkg, 0);
    // What covers all the rows of the table covers the new ones too, as Excel does.
    for part in [r#"<autoFilter ref="A1:B5">"#, r#"sqref="B2:B5""#, r#"sqref="A2:A5 D1""#, "<xm:f>Ventas!B2:B5</xm:f>", "<xm:sqref>C5</xm:sqref>", r#"<dimension ref="A1:B5"/>"#, "<f>B4*2</f>"] {
        assert!(sheet.contains(part), "{part} in {sheet}");
    }
    assert!(pkg.text("xl/tables/table1.xml").unwrap().contains(r#"ref="A1:B5""#));
    assert!(pkg.text("xl/comments1.xml").unwrap().contains(r#"<comment ref="B5""#));
    assert!(pkg.text("xl/drawings/vmlDrawing1.vml").unwrap().contains("<x:Row>3</x:Row>"));
    assert!(pkg.text("xl/drawings/drawing1.xml").unwrap().contains("<xdr:row>3</xdr:row>"));
}

#[test]
fn a_table_header_keeps_the_name_of_its_column() {
    let bytes = original();
    let (pkg, _) = edited(&bytes, true, |s, _| vec![set(s[0], 0, 1, "Importe"), set(s[1], 0, 0, "x")]);
    assert!(pkg.text("xl/tables/table1.xml").unwrap().contains(r#"<tableColumn id="2" name="Importe"/>"#));
    // Two columns cannot have the same name, and none can be empty.
    let original = inspect(&bytes).unwrap();
    let mut doc = WorkbookBackend::open(&original, "libro").unwrap();
    let sheet = doc.active_sheet();
    doc.apply(&[set(sheet, 0, 1, "Mes")]).unwrap();
    let (out, _) = doc.save_xlsx(Some(&original), true).unwrap();
    assert!(assert_consistent(&out).text("xl/tables/table1.xml").unwrap().contains(r#"name="Mes2""#));
    doc.apply(&[set(sheet, 0, 1, "")]).unwrap();
    let (out, _) = doc.save_xlsx(Some(&original), true).unwrap();
    assert!(assert_consistent(&out).text("xl/tables/table1.xml").unwrap().contains(r#"name="Total""#));
}

#[test]
fn a_filter_of_the_file_is_known_and_can_change() {
    let bytes = original();
    let original = inspect(&bytes).unwrap();
    let doc = WorkbookBackend::open(&original, "libro").unwrap();
    let sheet = doc.active_sheet();
    let values = doc.filter_values(sheet, None, 0, 10).unwrap();
    assert_eq!(values.iter().map(|v| (v.value.as_str(), v.selected)).collect::<Vec<_>>(), [("1", true), ("2", false)]);
}
