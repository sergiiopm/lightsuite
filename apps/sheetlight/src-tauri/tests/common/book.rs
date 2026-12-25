//! Small workbooks written by hand.

use std::io::Write;
use std::path::PathBuf;

use super::actor::scratch_dir;

/// A workbook with this inside `<worksheet>`.
pub fn book(name: &str, inside: &str) -> PathBuf {
    let styles = "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts><fills count=\"1\"><fill><patternFill patternType=\"none\"/></fill></fills><borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf/></cellStyleXfs><cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>";
    book_with_styles(name, inside, Some(styles))
}

/// The same with this inside `<styleSheet>`, or without that part.
pub fn book_with_styles(name: &str, inside: &str, styles: Option<&str>) -> PathBuf {
    let path = scratch_dir(name).join("libro.xlsx");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
    let main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    let office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    let rels = "http://schemas.openxmlformats.org/package/2006/relationships";
    let types = "application/vnd.openxmlformats-officedocument.spreadsheetml";
    for (part, text) in [
        ("[Content_Types].xml", format!("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"{types}.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"{types}.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"{types}.styles+xml\"/></Types>")),
        ("_rels/.rels", format!("<Relationships xmlns=\"{rels}\"><Relationship Id=\"rId1\" Type=\"{office}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")),
        ("xl/workbook.xml", format!("<workbook xmlns=\"{main}\" xmlns:r=\"{office}\"><sheets><sheet name=\"A\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>")),
        ("xl/_rels/workbook.xml.rels", format!("<Relationships xmlns=\"{rels}\"><Relationship Id=\"rId1\" Type=\"{office}/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"{office}/styles\" Target=\"styles.xml\"/></Relationships>")),
        ("xl/styles.xml", format!("<styleSheet xmlns=\"{main}\">{}</styleSheet>", styles.unwrap_or_default())),
        ("xl/worksheets/sheet1.xml", format!("<worksheet xmlns=\"{main}\">{inside}</worksheet>")),
    ] {
        if styles.is_none() && part == "xl/styles.xml" {
            continue;
        }
        let text = if styles.is_none() { without_styles(&text) } else { text };
        zip.start_file(part, zip::write::FileOptions::default()).unwrap();
        zip.write_all(text.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    path
}

fn without_styles(text: &str) -> String {
    let mut out = text.to_string();
    for (start, end) in [("<Override PartName=\"/xl/styles.xml\"", "/>"), ("<Relationship Id=\"rId2\"", "/>")] {
        if let Some(at) = out.find(start) {
            let length = out[at..].find(end).unwrap() + end.len();
            out.replace_range(at..at + length, "");
        }
    }
    out
}
