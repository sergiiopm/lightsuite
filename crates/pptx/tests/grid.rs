//! Tables of others: writing in their cells, their rows, their columns and new ones.

use pptx::{Edit, Session};
use serde_json::{json, Value};

const SLIDE: &str = "ppt/slides/slide1.xml";

fn part(s: &Session, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut zip.by_name(name).unwrap(), &mut text).unwrap();
    text
}
/// The first slide with a table, whose id is 50.
fn deck(table: &str) -> Session {
    let s = Session::new("es-ES").unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let frame = format!("<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"50\" name=\"T\"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x=\"1000000\" y=\"1000000\"/><a:ext cx=\"6000000\" cy=\"1200000\"/></p:xfrm><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/table\">{table}</a:graphicData></a:graphic></p:graphicFrame>");
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut file, &mut data).unwrap();
        if file.name() == SLIDE {
            data = String::from_utf8(data).unwrap().replace("</p:spTree>", &format!("{frame}</p:spTree>")).into_bytes();
        }
        out.start_file(file.name(), zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut out, &data).unwrap();
    }
    Session::open(out.finish().unwrap().into_inner()).unwrap()
}
fn edit(s: &mut Session, edit: Value) {
    let edit: Edit = serde_json::from_value(edit).unwrap();
    s.apply(edit, false, None, None).unwrap();
}
fn change(s: &mut Session, change: Value) {
    edit(s, json!({ "type": "table", "slide": 256, "id": 50, "nth": 0, "change": change }));
}
fn keep(s: &Session, name: &str) {
    if let Ok(folder) = std::env::var("PPTX_CASES") {
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(std::path::Path::new(&folder).join(format!("{name}.pptx")), s.bytes().unwrap()).unwrap();
    }
}
/// Rows of cells: what each one covers, whether it is covered, and its text.
fn grid(s: &Session) -> Vec<String> {
    let xml = part(s, SLIDE);
    let tbl = &xml[xml.find("<a:tbl>").unwrap()..xml.find("</a:tbl>").unwrap()];
    let rows = tbl.split("<a:tr ").skip(1);
    rows.map(|row| {
        let cells = row.split("<a:tc").skip(1).filter(|c| c.starts_with(['>', ' ']));
        cells.map(|c| {
            let tag = &c[..c.find('>').unwrap()];
            let marks: String = tag.split_whitespace().map(|m| m.replace("gridSpan=", "w").replace("rowSpan=", "h").replace("hMerge=\"1\"", "<").replace("vMerge=\"1\"", "^").replace('"', "")).collect();
            let text: String = c.split("<a:t>").skip(1).map(|t| t.split("</a:t>").next().unwrap()).collect();
            format!("{marks}{text}")
        }).collect::<Vec<_>>().join("|")
    }).collect()
}

/// As PowerPoint writes them, with its numbers for rows and columns, and with things that nobody here knows.
fn plain() -> String {
    let col = |id: u32| format!("<a:gridCol w=\"2000000\"><a:extLst><a:ext uri=\"{{9D8B030D-6E8A-4147-A177-3AD203B41FA5}}\"><a16:colId xmlns:a16=\"http://schemas.microsoft.com/office/drawing/2014/main\" val=\"{id}\"/></a:ext></a:extLst></a:gridCol>");
    let cell = |text: &str, look: &str| format!("<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn=\"ctr\"/><a:r><a:rPr lang=\"en-US\" b=\"1\" dirty=\"0\"/><a:t>{text}</a:t></a:r><a:endParaRPr lang=\"en-US\"/></a:p></a:txBody><a:tcPr marL=\"50000\">{look}</a:tcPr></a:tc>");
    let row = |id: u32, texts: [&str; 3]| {
        let cells: String = texts.iter().map(|t| cell(t, "<a:solidFill><a:srgbClr val=\"FFEECC\"/></a:solidFill>")).collect();
        format!("<a:tr h=\"400000\">{cells}<a:extLst><a:ext uri=\"{{0D108BD9-81ED-4DB2-BD59-A6C34878D82A}}\"><a16:rowId xmlns:a16=\"http://schemas.microsoft.com/office/drawing/2014/main\" val=\"{id}\"/></a:ext></a:extLst></a:tr>")
    };
    format!("<a:tbl><a:tblPr firstRow=\"1\" bandRow=\"1\"><a:tableStyleId>{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}</a:tableStyleId></a:tblPr><a:tblGrid>{}{}{}</a:tblGrid>{}{}{}</a:tbl>",
        col(11), col(12), col(13), row(21, ["a", "b", "c"]), row(22, ["d", "e", "f"]), row(23, ["g", "h", "i"]))
}
/// a and b are one cell, e covers four, and g goes down with d.
fn merged() -> String {
    let cell = |marks: &str, text: &str| {
        let run = if text.is_empty() { String::new() } else { format!("<a:r><a:rPr lang=\"en-US\"/><a:t>{text}</a:t></a:r>") };
        format!("<a:tc{marks}><a:txBody><a:bodyPr/><a:lstStyle/><a:p>{run}<a:endParaRPr lang=\"en-US\"/></a:p></a:txBody><a:tcPr/></a:tc>")
    };
    let rows = [
        [cell(" gridSpan=\"2\"", "a"), cell(" hMerge=\"1\"", ""), cell("", "c")],
        [cell(" rowSpan=\"2\"", "d"), cell(" gridSpan=\"2\" rowSpan=\"2\"", "e"), cell(" rowSpan=\"2\" hMerge=\"1\"", "")],
        [cell(" vMerge=\"1\"", ""), cell(" gridSpan=\"2\" vMerge=\"1\"", ""), cell(" hMerge=\"1\" vMerge=\"1\"", "")],
    ];
    let rows: String = rows.iter().map(|r| format!("<a:tr h=\"400000\">{}</a:tr>", r.concat())).collect();
    format!("<a:tbl><a:tblPr firstRow=\"1\"/><a:tblGrid><a:gridCol w=\"2000000\"/><a:gridCol w=\"2000000\"/><a:gridCol w=\"2000000\"/></a:tblGrid>{rows}</a:tbl>")
}
const MERGED: [&str; 3] = ["w2a|<|c", "h2d|w2h2e|h2<", "^|w2^|<^"];

#[test]
fn a_cell_is_written_and_nothing_else() {
    let mut s = deck(&plain());
    let before = s.bytes().unwrap();
    let old = part(&s, SLIDE);
    let runs = json!([[{ "text": "e más", "bold": true, "italic": false }]]);
    edit(&mut s, json!({ "type": "text", "slide": 256, "id": 50, "nth": 0, "cell": [1, 1], "text": "e más", "runs": runs, "grow": [0, 90000] }));
    let want = old.replace("<a:t>e</a:t>", "<a:t>e más</a:t>").replace("cy=\"1200000\"", "cy=\"1290000\"");
    let at = want.match_indices("h=\"400000\"").nth(1).unwrap().0;
    assert_eq!(part(&s, SLIDE), format!("{}h=\"490000\"{}", &want[..at], &want[at + 10..]));
    s.undo().unwrap();
    assert!(s.bytes().unwrap() == before);
}

#[test]
fn rows_and_columns_come_and_go() {
    let mut s = deck(&plain());
    let before = s.bytes().unwrap();
    change(&mut s, json!({ "do": "addRow", "at": [2, 0], "after": true }));
    change(&mut s, json!({ "do": "addRow", "at": [0, 1], "after": false }));
    change(&mut s, json!({ "do": "addColumn", "at": [0, 2], "after": true }));
    change(&mut s, json!({ "do": "addColumn", "at": [0, 0], "after": false }));
    assert_eq!(grid(&s), ["||||", "|a|b|c|", "|d|e|f|", "|g|h|i|", "||||"]);
    let xml = part(&s, SLIDE);
    // They look like the ones beside them, and have numbers of their own.
    assert_eq!(xml.matches("FFEECC").count(), 25);
    assert_eq!(xml.matches("<a:p><a:pPr algn=\"ctr\"/><a:endParaRPr lang=\"en-US\" b=\"1\" dirty=\"0\"/></a:p>").count(), 16, "{xml}");
    let numbers: std::collections::BTreeSet<&str> = xml.split("Id xmlns:a16=").skip(1).map(|p| p.split("val=\"").nth(1).unwrap().split('"').next().unwrap()).collect();
    assert_eq!(numbers.len(), 10);
    assert!(xml.contains("cx=\"10000000\" cy=\"2000000\""), "{xml}");
    keep(&s, "table-more");
    for (what, at) in [("removeRow", 0), ("removeRow", 1), ("removeColumn", 0), ("removeColumn", 1)] {
        change(&mut s, json!({ "do": what, "at": at }));
    }
    assert_eq!(grid(&s), ["a|c|", "g|i|", "||"]);
    assert!(part(&s, SLIDE).contains("cx=\"6000000\" cy=\"1200000\""));
    keep(&s, "table-less");
    while s.undo().unwrap().is_some() {}
    assert!(s.bytes().unwrap() == before);
}

#[test]
fn a_column_that_does_not_fit_takes_room_from_the_others() {
    let mut s = deck(&plain());
    change(&mut s, json!({ "do": "edge", "column": 2, "by": 4000000 }));
    change(&mut s, json!({ "do": "edge", "column": 1, "by": 3000000 }));
    change(&mut s, json!({ "do": "edge", "column": 1, "by": -1000000 }));
    assert!(part(&s, SLIDE).contains("cx=\"10000000\""));
    change(&mut s, json!({ "do": "addColumn", "at": [0, 1], "after": true }));
    let xml = part(&s, SLIDE);
    assert!(xml.contains("cx=\"10000000\""), "{xml}");
    for w in ["1428571", "2857143", "2857143"] {
        assert!(xml.contains(&format!("<a:gridCol w=\"{w}\"")), "{w} {xml}");
    }
    change(&mut s, json!({ "do": "height", "row": 1, "by": 300000 }));
    assert!(part(&s, SLIDE).contains("cy=\"1500000\""));
}

#[test]
fn merged_cells_stay_whole() {
    let mut s = deck(&merged());
    let before = s.bytes().unwrap();
    assert_eq!(grid(&s), MERGED);
    let cases: [(&str, Value, &[&str]); 9] = [
        ("inside down", json!({ "do": "addRow", "at": [2, 1], "after": false }), &["w2a|<|c", "h3d|w2h3e|h3<", "^|w2^|<^", "^|w2^|<^"]),
        ("below", json!({ "do": "addRow", "at": [1, 1], "after": true }), &["w2a|<|c", "h2d|w2h2e|h2<", "^|w2^|<^", "|w2|<"]),
        ("above", json!({ "do": "addRow", "at": [0, 0], "after": false }), &["w2|<|", "w2a|<|c", "h2d|w2h2e|h2<", "^|w2^|<^"]),
        ("inside across", json!({ "do": "addColumn", "at": [2, 2], "after": false }), &["w2a|<||c", "h2d|w3h2e|h2<|h2<", "^|w3^|<^|<^"]),
        ("inside both", json!({ "do": "addColumn", "at": [1, 1], "after": false }), &["w3a|<|<|c", "h2d|h2|w2h2e|h2<", "^|^|w2^|<^"]),
        ("the row that says it", json!({ "do": "removeRow", "at": 1 }), &["w2a|<|c", "d|w2e|<"]),
        ("a covered row", json!({ "do": "removeRow", "at": 2 }), &["w2a|<|c", "d|w2e|<"]),
        ("the column that says it", json!({ "do": "removeColumn", "at": 1 }), &["a|c", "h2d|h2e", "^|^"]),
        ("a covered column", json!({ "do": "removeColumn", "at": 2 }), &["w2a|<", "h2d|h2e", "^|^"]),
    ];
    for (i, (name, what, want)) in cases.into_iter().enumerate() {
        change(&mut s, what);
        assert_eq!(grid(&s), want, "{name}");
        keep(&s, &format!("table-merged-{i}"));
        s.undo().unwrap();
        assert!(s.bytes().unwrap() == before, "{name}");
    }
}

#[test]
fn the_last_row_takes_the_table() {
    let mut s = deck(&plain());
    for _ in 0..3 {
        change(&mut s, json!({ "do": "removeRow", "at": 0 }));
    }
    assert!(!part(&s, SLIDE).contains("graphicFrame"));
}

#[test]
fn a_new_table_can_be_written_in() {
    let mut s = Session::new("es-ES").unwrap();
    edit(&mut s, json!({ "type": "insertTable", "slide": 256, "rows": 3, "columns": 4 }));
    let xml = part(&s, SLIDE);
    assert_eq!((xml.matches("<a:tr ").count(), xml.matches("<a:tc>").count()), (3, 12), "{xml}");
    let shape = s.deck().shape_views(0).unwrap().into_iter().find(|v| v.kind == "table").unwrap();
    assert!(shape.writes && shape.x > 0.0 && (shape.x * 2.0 + shape.w - 12_192_000.0).abs() < 20_000.0, "{shape:?}");
    edit(&mut s, json!({ "type": "text", "slide": 256, "id": shape.id, "nth": 0, "cell": [2, 3], "text": "fin" }));
    assert!(part(&s, SLIDE).contains("<a:t>fin</a:t>"));
    keep(&s, "table-new");
}
