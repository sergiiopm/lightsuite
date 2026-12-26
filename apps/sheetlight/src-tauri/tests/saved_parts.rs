//! Parts of the package that stop Excel from opening the file when they are left as they were.

mod common;

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

const RELS: &str = "application/vnd.openxmlformats-package.relationships+xml";
const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const OFFICE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

fn corpus(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

fn parts(path: &Path) -> Vec<(String, Vec<u8>)> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    (0..zip.len())
        .map(|i| {
            let mut file = zip.by_index(i).unwrap();
            let mut data = Vec::new();
            file.read_to_end(&mut data).unwrap();
            (file.name().to_string(), data)
        })
        .collect()
}

fn write(path: &Path, parts: &[(String, Vec<u8>)]) {
    let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    for (name, data) in parts {
        zip.start_file(name.as_str(), zip::write::FileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

fn text(parts: &[(String, Vec<u8>)], name: &str) -> String {
    String::from_utf8(parts.iter().find(|(n, _)| n == name).unwrap_or_else(|| panic!("{name}")).1.clone()).unwrap()
}

/// What is saved after these changes to the first sheet.
fn after(name: &str, path: &Path, ops: impl FnOnce(SheetId) -> Vec<EngineOp>) -> Vec<(String, Vec<u8>)> {
    let actor = Actor::start();
    let info = actor.open(path).unwrap();
    actor.apply(info.doc, ops(info.sheets[0].id)).unwrap();
    let out = scratch_dir(name).join("libro.xlsx");
    actor.save_as(info.doc, &out, SaveFormat::Xlsx);
    actor.open(&out).unwrap();
    parts(&out)
}

#[test]
fn a_package_that_names_its_rels_one_by_one_gets_a_type_for_the_new_ones() {
    let mut given = parts(&corpus("08-charts.xlsx"));
    let default = format!("<Default Extension=\"rels\" ContentType=\"{RELS}\"/>");
    let named: String = given.iter().filter(|(n, _)| n.ends_with(".rels")).map(|(n, _)| format!("<Override PartName=\"/{n}\" ContentType=\"{RELS}\"/>")).collect();
    let types = text(&given, "[Content_Types].xml");
    assert!(types.contains(&default));
    let types = types.replace(&default, "").replace("</Types>", &format!("{named}</Types>"));
    given.iter_mut().find(|(n, _)| n == "[Content_Types].xml").unwrap().1 = types.clone().into_bytes();
    let path = scratch_dir("rels-given").join("libro.xlsx");
    write(&path, &given);

    let saved = after("rels-copied", &path, |sheet| vec![EngineOp::DuplicateSheet { sheet }]);
    assert!(saved.iter().filter(|(n, _)| n.ends_with(".rels")).count() > given.iter().filter(|(n, _)| n.ends_with(".rels")).count());
    assert_eq!(text(&saved, "[Content_Types].xml").matches(&default).count(), 1);
    // With nothing new to name, it stays as it was.
    let saved = after("rels-same", &path, |sheet| vec![EngineOp::SetCells { sheet, cells: vec![CellInput { row: 40, col: 0, input: "x".into(), num_fmt: None, typed: None }] }]);
    assert!(!text(&saved, "[Content_Types].xml").contains("Extension=\"rels\""));
}

#[test]
fn a_group_of_sparklines_goes_with_the_last_one() {
    let path = corpus("14-sparklines.xlsx");
    let sheet = "xl/worksheets/sheet1.xml";
    let groups = |parts: &[(String, Vec<u8>)]| text(parts, sheet).split("<x14:sparklineGroup ").skip(1).map(|g| g.matches("<x14:sparkline>").count()).collect::<Vec<_>>();
    let before = groups(&parts(&path));
    assert!(before.len() > 1);
    let one = after("sparklines-row", &path, |sheet| vec![EngineOp::DeleteRows { sheet, index: 4, count: 1 }]);
    let left = groups(&one);
    assert!(!left.is_empty() && left.len() < before.len() && !left.contains(&0), "{before:?} {left:?}");
    let none = after("sparklines-all", &path, |sheet| vec![EngineOp::DeleteRows { sheet, index: 1, count: 8 }]);
    let now = text(&none, sheet);
    assert!(!now.contains("parkline") && !now.contains("<extLst") && !now.contains("<ext "), "{now}");
}

#[test]
fn the_copy_of_a_sheet_has_no_cells_of_an_xml_map() {
    let types = "application/vnd.openxmlformats-officedocument.spreadsheetml";
    let rel = |id: u32, kind: &str, target: &str| format!("<Relationship Id=\"rId{id}\" Type=\"{OFFICE}/{kind}\" Target=\"{target}\"/>");
    let rels = |inside: String| format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{inside}</Relationships>");
    let given: Vec<(String, Vec<u8>)> = [
        ("[Content_Types].xml", format!("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"{RELS}\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"{types}.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"{types}.worksheet+xml\"/><Override PartName=\"/xl/tables/tableSingleCells1.xml\" ContentType=\"{types}.tableSingleCells+xml\"/></Types>")),
        ("_rels/.rels", rels(rel(1, "officeDocument", "xl/workbook.xml"))),
        ("xl/workbook.xml", format!("<workbook xmlns=\"{MAIN}\" xmlns:r=\"{OFFICE}\"><sheets><sheet name=\"A\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>")),
        ("xl/_rels/workbook.xml.rels", rels(rel(1, "worksheet", "worksheets/sheet1.xml") + &rel(2, "xmlMaps", "xmlMaps.xml"))),
        ("xl/xmlMaps.xml", format!("<MapInfo xmlns=\"{MAIN}\" SelectionNamespaces=\"\"><Schema ID=\"Schema1\"><xsd:schema xmlns:xsd=\"http://www.w3.org/2001/XMLSchema\"><xsd:element name=\"root\"><xsd:complexType><xsd:sequence><xsd:element name=\"a\" type=\"xsd:string\"/></xsd:sequence></xsd:complexType></xsd:element></xsd:schema></Schema><Map ID=\"1\" Name=\"root_map\" RootElement=\"root\" SchemaID=\"Schema1\" ShowImportExportValidationErrors=\"false\" AutoFit=\"true\" Append=\"false\" PreserveSortAFLayout=\"true\" PreserveFormat=\"true\"/></MapInfo>")),
        ("xl/worksheets/sheet1.xml", format!("<worksheet xmlns=\"{MAIN}\"><sheetData><row r=\"1\"><c r=\"A1\"><v>7</v></c></row></sheetData></worksheet>")),
        ("xl/worksheets/_rels/sheet1.xml.rels", rels(rel(1, "tableSingleCells", "../tables/tableSingleCells1.xml"))),
        ("xl/tables/tableSingleCells1.xml", format!("<singleXmlCells xmlns=\"{MAIN}\"><singleXmlCell id=\"1\" r=\"A1\" connectionId=\"0\"><xmlCellPr id=\"1\" uniqueName=\"a\"><xmlPr mapId=\"1\" xpath=\"/root/a\" xmlDataType=\"string\"/></xmlCellPr></singleXmlCell></singleXmlCells>")),
    ].into_iter().map(|(name, text)| (name.to_string(), text.into_bytes())).collect();
    let path = scratch_dir("xml-map-given").join("libro.xlsx");
    write(&path, &given);
    let saved = after("xml-map-copied", &path, |sheet| vec![EngineOp::DuplicateSheet { sheet }]);
    let maps: Vec<&String> = saved.iter().map(|(n, _)| n).filter(|n| n.contains("SingleCells")).collect();
    assert_eq!(maps, ["xl/tables/tableSingleCells1.xml"]);
    assert!(text(&saved, "xl/worksheets/_rels/sheet1.xml.rels").contains("tableSingleCells1.xml"));
}
