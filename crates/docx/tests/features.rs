//! Edits on small handwritten documents, one feature at a time.

mod common;

use common::*;
use docx::model::*;
use serde_json::{json, Value};

type Opened = (docx::Session, OpenedDocument);

fn open(body: &str, extra: &[(&str, &str, &str)]) -> Opened {
    docx::open(package(body, extra)).unwrap()
}

fn blocks(v: Value) -> Vec<Node> {
    serde_json::from_value(v).unwrap()
}

fn p(text: &str) -> Value {
    json!({"type": "paragraph", "content": [{"type": "text", "text": text}]})
}

fn save(o: &Opened, body: Node, parts: DocumentParts) -> Vec<u8> {
    let bytes = o.0.save(body, parts).unwrap();
    docx::open(bytes.clone()).unwrap();
    assert_rels_have_a_type(&bytes);
    keep(&bytes);
    bytes
}

/// Word refuses a package with a `.rels` that has no type.
fn assert_rels_have_a_type(bytes: &[u8]) {
    let types = part(bytes, "[Content_Types].xml").to_lowercase();
    let defaults = types.matches("extension=\"rels\"").count();
    assert!(defaults < 2, "{types}");
    for name in unzip(bytes).keys().filter(|n| n.ends_with(".rels")) {
        assert!(defaults == 1 || types.contains(&format!("partname=\"/{}\"", name.to_lowercase())), "{name} has no type");
    }
}

fn keep(bytes: &[u8]) {
    // `DOCX_SAVED=<folder>` keeps every result, to open them all in Word.
    if let Ok(folder) = std::env::var("DOCX_SAVED") {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let test = std::thread::current().name().unwrap_or("test").to_string();
        std::fs::write(std::path::Path::new(&folder).join(format!("{test}-{n}.docx")), bytes).unwrap();
    }
}

/// Saves the body as edited and returns `word/document.xml`.
fn document(o: &Opened, body: Node) -> String {
    part(&save(o, body, o.1.parts.clone()), "word/document.xml")
}

#[test]
fn reads_every_prefix_and_the_strict_family() {
    let strict = "http://purl.oclc.org/ooxml/wordprocessingml/main";
    for (prefix, uri) in [("w", W), ("z", W), ("w", strict), ("q", strict)] {
        let x = format!(
            "<{prefix}:document xmlns:{prefix}=\"{uri}\"><{prefix}:body><{prefix}:p><{prefix}:pPr><{prefix}:jc {prefix}:val=\"center\"/><{prefix}:odd/></{prefix}:pPr><{prefix}:r><{prefix}:rPr><{prefix}:b/></{prefix}:rPr><{prefix}:t>Hi</{prefix}:t></{prefix}:r></{prefix}:p><{prefix}:p/></{prefix}:body></{prefix}:document>"
        );
        let x = x.replace("<w:document", "<w:document "); // keep the marker `package` looks for
        let o = docx::open(raw_document(&x)).unwrap();
        let first = &o.1.body.content[0];
        assert_eq!(first.str("align"), Some("center"), "{prefix} {uri}");
        assert_eq!(first.content[0].marks[0].kind, "bold");
        let mut body = o.1.body.clone();
        body.content[0].content.push(Node::text("!", Vec::new()));
        let again = docx::open(o.0.save(body, o.1.parts.clone()).unwrap()).unwrap().1.body;
        assert_eq!(again.content[0].plain_text(), "Hi!\n");
        assert_eq!(again.content[0].str("align"), Some("center"));
        assert!(again.content[0].str("rawPPr").unwrap().contains(":odd"));
    }
}

fn raw_document(x: &str) -> Vec<u8> {
    let mut parts = unzip(&package("", &[]));
    parts.insert("word/document.xml".into(), x.as_bytes().to_vec());
    let texts: Vec<(String, String)> = parts.into_iter().map(|(n, d)| (n, String::from_utf8(d).unwrap())).collect();
    zip(&texts.iter().map(|(n, d)| (n.as_str(), d.as_str())).collect::<Vec<_>>())
}

#[test]
fn clashing_prefixes_are_normalized() {
    let x = format!("<x:document xmlns:x=\"{W}\" xmlns:w=\"urn:other\"><x:body><x:p w:mark=\"1\"><x:r><x:t>a</x:t></x:r></x:p><x:p/></x:body></x:document>");
    let bytes = raw_document(&x);
    let o = docx::open(bytes.clone()).unwrap();
    assert_eq!(o.0.save(o.1.body.clone(), o.1.parts.clone()).unwrap(), bytes);
    let mut body = o.1.body.clone();
    body.content[1].content.push(Node::text("b", Vec::new()));
    let out = document(&o, body);
    assert!(out.contains("ns0:mark=\"1\"") || out.contains("ns1:mark=\"1\""), "{out}");
    assert!(out.contains("<w:t>b</w:t>"), "{out}");
}

#[test]
fn malformed_input_is_an_error_not_a_panic() {
    let good = package("<w:p><w:r><w:t>a</w:t></w:r></w:p>", &[]);
    for n in (0..good.len()).step_by(7) {
        let _ = docx::open(good[..n].to_vec());
        let mut bad = good.clone();
        bad[n] ^= 0x55;
        let _ = docx::open(bad);
    }
    for x in ["", "<", "<w:document/>", "<!DOCTYPE x [<!ENTITY a \"b\">]><x>&a;</x>"] {
        assert!(docx::open(raw_document(x)).is_err());
    }
    // Odd but well-formed structures.
    let odd = "<w:tbl/><w:tbl><w:tr/></w:tbl><w:tbl><w:tr><w:tc/></w:tr></w:tbl><w:sdt/><w:sdt><w:sdtContent/></w:sdt><w:p><w:r><w:fldChar w:fldCharType=\"end\"/><w:fldChar/><w:instrText>X</w:instrText><w:drawing/><w:t/></w:r><w:hyperlink/><w:ins/><w:fldSimple/><w:sdt/><w:bookmarkStart/></w:p><w:p><w:pPr><w:ind w:left=\"99999999999999999999\"/><w:spacing w:line=\"x\"/><w:numPr/><w:tabs><w:tab/></w:tabs></w:pPr></w:p>";
    let o = open(odd, &[]);
    let mut body = o.1.body.clone();
    body.content.push(Node::new("paragraph"));
    document(&o, body);
    o.0.save_rebuilt(o.1.body.clone(), o.1.parts.clone()).unwrap();
}

#[test]
fn nesting_is_bounded() {
    let deep = |n: usize| format!("{}<w:p/>{}<w:p/>", "<w:tbl><w:tr><w:tc>".repeat(n), "</w:tc></w:tr></w:tbl><w:p/>".repeat(n));
    let x = deep(40);
    let o = open(&x, &[]);
    let json = serde_json::to_string(&o.1).unwrap();
    serde_json::from_str::<OpenedDocument>(&json).expect("fits the default JSON depth");
    assert!(docx::open(package(&deep(3000), &[])).is_err());
}

#[test]
fn text_and_breaks() {
    let o = open("<w:p><w:r><w:t> a </w:t><w:t xml:space=\"preserve\"> b</w:t><w:tab/><w:br/><w:br w:type=\"page\"/><w:cr/><w:noBreakHyphen/><w:sym w:font=\"Wingdings\" w:char=\"F0FC\"/></w:r></w:p>", &[]);
    let kinds: Vec<&str> = o.1.body.content[0].content.iter().map(|n| n.kind.as_str()).collect();
    assert_eq!(kinds, ["text", "tab", "hardBreak", "pageBreak", "hardBreak", "noBreakHyphen", "rawInline"]);
    assert_eq!(o.1.body.content[0].content[0].text.as_deref(), Some("a b"));
    let mut body = o.1.body.clone();
    body.content[0].content[0].text = Some("x\ty\n<&>\u{1} z ".into());
    let out = document(&o, body);
    assert!(out.contains("<w:t>x</w:t><w:tab/><w:t>y</w:t><w:br/><w:t xml:space=\"preserve\">&lt;&amp;&gt; z </w:t><w:tab/><w:br/><w:br w:type=\"page\"/>"), "{out}");
    assert!(out.contains("<w:sym w:font=\"Wingdings\" w:char=\"F0FC\"/>"));
}

#[test]
fn unknown_content_survives_an_edit_next_to_it() {
    let x = "<w:altChunk r:id=\"rId9\"/><w:p w:rsidR=\"1\"><w:pPr><w:kinsoku/></w:pPr><w:r><w:rPr><w:effect w:val=\"shimmer\"/></w:rPr><w:t>a</w:t></w:r><w:new w:x=\"1\"><w:r/></w:new></w:p><w:p w:rsidR=\"2\"><w:proofErr w:type=\"spellStart\"/><w:r w:rsidR=\"3\"><w:t>b</w:t></w:r></w:p>";
    let o = open(x, &[]);
    assert_eq!(o.1.body.content[0].kind, "rawBlock");
    let mut body = through_editor(&o.1.body);
    body.content[1].content.insert(0, Node::text("new ", Vec::new()));
    let out = document(&o, body);
    for kept in [
        "<w:altChunk r:id=\"rId9\"/>",
        "<w:kinsoku/>",
        "<w:effect w:val=\"shimmer\"/>",
        "<w:new w:x=\"1\"><w:r/></w:new>",
        "<w:p w:rsidR=\"2\"><w:proofErr w:type=\"spellStart\"/><w:r w:rsidR=\"3\"><w:t>b</w:t></w:r></w:p>",
    ] {
        assert!(out.contains(kept), "{kept} in {out}");
    }
}

#[test]
fn blocks_can_move_repeat_and_disappear() {
    let o = open("<w:p w:a=\"1\"><w:r><w:t>1</w:t></w:r></w:p><w:p w:a=\"2\"><w:r><w:t>2</w:t></w:r></w:p><w:p w:a=\"3\"><w:r><w:t>3</w:t></w:r></w:p>", &[]);
    let mut body = o.1.body.clone();
    body.content.remove(1);
    let copy = body.content[0].clone();
    body.content.push(copy);
    let out = document(&o, body);
    assert!(out.contains("<w:body><w:p w:a=\"1\"><w:r><w:t>1</w:t></w:r></w:p><w:p w:a=\"3\"><w:r><w:t>3</w:t></w:r></w:p><w:p><w:r><w:t>1</w:t></w:r></w:p></w:body>"), "{out}");
}

const MERGED: &str = r#"<w:tbl><w:tblPr><w:tblOverlap w:val="never"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="1500"/><w:gridCol w:w="1500"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr w:rsidR="9"><w:tc><w:tcPr><w:tcW w:w="1500" w:type="dxa"/><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:tcW w:w="1500" w:type="dxa"/><w:vMerge/><w:tcBorders><w:bottom w:val="double" w:sz="4" w:color="auto"/></w:tcBorders></w:tcPr><w:p/></w:tc><w:tc><w:tcPr><w:tcW w:w="1500" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>c</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>d</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:trPr><w:gridBefore w:val="2"/><w:wBefore w:w="3000" w:type="dxa"/><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>e</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/>"#;

#[test]
fn merged_tables_read_as_spans() {
    let o = open(MERGED, &[]);
    let t = &o.1.body.content[0];
    assert_eq!(t.attrs["grid"], json!([1500, 1500, 3000]));
    let spans: Vec<Vec<(i64, i64)>> = t
        .content
        .iter()
        .map(|r| r.content.iter().map(|c| (c.int("colspan").unwrap_or(1), c.int("rowspan").unwrap_or(1))).collect())
        .collect();
    assert_eq!(spans, [vec![(1, 2), (2, 1)], vec![(1, 1), (1, 1)], vec![(2, 1), (1, 1)]]);
    assert_eq!(t.content[0].content[1].attrs["colwidth"], json!([100, 200]));
}

#[test]
fn a_cell_edit_keeps_the_table_source() {
    let o = open(MERGED, &[]);
    let mut body = through_editor(&o.1.body);
    body.content[0].content[1].content[1].content[0].content[0].text = Some("changed".into());
    let out = document(&o, body);
    assert!(out.contains(&MERGED.replace("<w:p><w:r><w:t>d</w:t></w:r></w:p>", "<w:p><w:r><w:t>changed</w:t></w:r></w:p>")), "{out}");
}

#[test]
fn rows_and_cells_say_what_their_controls_lock() {
    let sdt = |lock: &str, x: &str| format!("<w:sdt><w:sdtPr><w:lock w:val=\"{lock}\"/></w:sdtPr><w:sdtContent>{x}</w:sdtContent></w:sdt>");
    let cell = |t: &str| format!("<w:tc><w:p w:k=\"1\"><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>");
    let row = |x: &str| format!("<w:tr>{x}</w:tr>");
    let x = format!(
        "<w:tbl>{}{}{}</w:tbl><w:p/>",
        sdt("sdtLocked", &sdt("contentLocked", &row(&cell("a")))),
        row(&format!("{}{}", cell("b"), sdt("contentLocked", &cell("c")))),
        sdt("unlocked", &row(&cell("d")))
    );
    let o = open(&x, &[]);
    let rows = &o.1.body.content[0].content;
    let locks = |nodes: &[Node]| nodes.iter().map(|n| n.str("lock").map(str::to_string)).collect::<Vec<_>>();
    assert_eq!(locks(rows), [Some("sdtContentLocked".to_string()), None, None]);
    assert_eq!(locks(&rows[1].content), [None, Some("contentLocked".to_string())]);
    // An editor that does not know them changes nothing.
    let mut body = o.1.body.clone();
    body.content[0].content.iter_mut().for_each(|r| {
        r.attrs.remove("lock");
        r.content.iter_mut().for_each(|c| _ = c.attrs.remove("lock"));
    });
    body.content[0].content[1].content[0].content[0].content[0].text = Some("edited".into());
    let out = document(&o, body);
    assert!(out.contains(&x.replace("<w:p w:k=\"1\"><w:r><w:t>b<", "<w:p><w:r><w:t>edited<")), "{out}");
}

#[test]
fn structural_table_edits() {
    let o = open(MERGED, &[]);
    // A new row at the end: the others keep their merge and fillers.
    let mut body = o.1.body.clone();
    let row: Node = serde_json::from_value(
        json!({"type": "tableRow", "content": [{"type": "tableCell", "attrs": {"colspan": 3, "rowspan": 1}, "content": [p("new")]}]}),
    )
    .unwrap();
    body.content[0].content.push(row);
    let out = document(&o, body.clone());
    assert!(out.contains(r#"<w:tcPr><w:tcW w:w="1500" w:type="dxa"/><w:vMerge/><w:tcBorders><w:bottom w:val="double" w:sz="4" w:color="auto"/></w:tcBorders></w:tcPr>"#), "{out}");
    assert!(out.contains(r#"<w:trPr><w:gridBefore w:val="2"/><w:wBefore w:w="3000" w:type="dxa"/><w:cantSplit/></w:trPr><w:tc>"#), "{out}");
    assert!(out.contains(r#"<w:tcW w:w="6000" w:type="dxa"/><w:gridSpan w:val="3"/>"#), "{out}");
    let again = docx::open(o.0.save(body.clone(), o.1.parts.clone()).unwrap()).unwrap().1.body;
    assert_eq!(diff(&json!(again.content[0].content[..3]), &json!(body.content[0].content[..3]), ""), None);
    // Resizing a column rewrites the grid and the cells under it.
    let mut body = o.1.body.clone();
    body.content[0].content[0].content[1].set("colwidth", json!([100, 240]));
    body.content[0].content[1].content[1].set("colwidth", json!([240]));
    let out = document(&o, body);
    assert!(out.contains(r#"<w:gridCol w:w="1500"/><w:gridCol w:w="1500"/><w:gridCol w:w="3600"/>"#), "{out}");
    assert!(
        out.contains(r#"<w:tcW w:w="5100" w:type="dxa"/><w:gridSpan w:val="2"/>"#) && out.contains(r#"<w:tcW w:w="3600" w:type="dxa"/>"#),
        "{out}"
    );
}

#[test]
fn tables_from_scratch() {
    let o = docx::new_blank().unwrap();
    let cell = |t: &str, a: Value| json!({"type": "tableCell", "attrs": a, "content": [p(t)]});
    let mut body = o.1.body.clone();
    body.content = blocks(
        json!([{"type": "table", "attrs": {"styleId": "TableGrid", "look": ["firstRow", "band1Horz"], "width": {"value": 5000, "type": "pct"}}, "content": [
        {"type": "tableRow", "attrs": {"header": true}, "content": [cell("a", json!({"rowspan": 2, "colwidth": [200]})), cell("b", json!({"colwidth": [100], "shading": "FF0000"}))]},
        {"type": "tableRow", "content": [cell("c", json!({"vAlign": "center", "margins": {"left": 50}}))]},
    ]}, p("end")]),
    );
    let out = document(&o, body);
    assert!(
        out.contains(r#"<w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="1500"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>"#),
        "{out}"
    );
    assert!(out.contains(r#"<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/><w:vMerge/></w:tcPr><w:p/></w:tc>"#), "{out}");
    assert!(out.contains(r#"<w:tcMar><w:left w:w="50" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/>"#), "{out}");
}

#[test]
fn links_fields_and_bookmarks() {
    let x = "<w:p><w:hyperlink w:anchor=\"m\" w:tgtFrame=\"_top\"><w:r><w:t>in</w:t></w:r></w:hyperlink><w:bookmarkStart w:id=\"0\" w:name=\"m\"/><w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText> IF </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r><w:r><w:instrText> = 1</w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>yes</w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r><w:bookmarkEnd w:id=\"0\"/><w:fldSimple w:instr=\" PAGE \" w:dirty=\"true\"><w:r><w:t>3</w:t></w:r></w:fldSimple></w:p>";
    let o = open(x, &[]);
    let kids = &o.1.body.content[0].content;
    assert_eq!(kids.iter().map(|n| n.kind.as_str()).collect::<Vec<_>>(), ["text", "bookmarkStart", "field", "bookmarkEnd", "field"]);
    assert_eq!(kids[2].str("instr"), Some(" IF {PAGE} = 1"));
    assert_eq!((kids[4].str("kind"), kids[4].flag("dirty")), (Some("page"), true));
    let mut body = o.1.body.clone();
    body.content[0].content.push(serde_json::from_value(json!({"type": "field", "attrs": {"instr": " REF m ", "kind": "ref", "dirty": true}, "content": [{"type": "text", "text": "x", "marks": [{"type": "link", "attrs": {"href": "https://e.com/?a&b"}}]}]})).unwrap());
    let bytes = save(&o, body.clone(), o.1.parts.clone());
    let out = part(&bytes, "word/document.xml");
    assert!(out.contains(&x[..x.len() - 6]), "{out}");
    assert!(part(&bytes, "word/_rels/document.xml.rels").contains("Target=\"https://e.com/?a&amp;b\" TargetMode=\"External\""));
    let again = docx::open(bytes).unwrap().1.body;
    assert_eq!(again.content[0].content.last().unwrap().content, body.content[0].content.last().unwrap().content);
    assert!(again.content[0].content.last().unwrap().flag("dirty"));
}

#[test]
fn an_edit_moves_nothing_around_it() {
    let x = "<w:p><w:r><w:t>a</w:t></w:r></w:p><w:moveFromRangeEnd w:id=\"1\"/><w:bookmarkEnd w:id=\"7\"/><w:p><w:hyperlink w:anchor=\"m\"><w:bookmarkStart w:id=\"2\" w:name=\"b\"/><w:r><w:t>link</w:t></w:r><w:bookmarkEnd w:id=\"2\"/></w:hyperlink><w:bookmarkStart w:id=\"3\" w:name=\"c\"/><w:hyperlink w:anchor=\"n\"><w:r><w:t>other</w:t></w:r></w:hyperlink><w:bookmarkEnd w:id=\"3\"/><w:r><w:rPr><w:b/></w:rPr><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:rPr><w:noProof/></w:rPr><w:fldChar w:fldCharType=\"end\"/></w:r></w:p><w:moveToRangeEnd w:id=\"4\"/>";
    let o = open(x, &[]);
    let mut body = o.1.body.clone();
    body.content[0].content[0].text = Some("b".into());
    body.content[1].content.push(Node::text("end", Vec::new()));
    // The marker after the last paragraph stays the last one.
    let last = body.content[1].content.len() - 2;
    let marker = body.content[1].content.remove(last);
    body.content[1].content.push(marker);
    let out = document(&o, body);
    let want = x.replace("<w:t>a<", "<w:t>b<").replace("</w:p><w:moveTo", "<w:r><w:t>end</w:t></w:r></w:p><w:moveTo");
    assert!(out.contains(&want), "{out}");
}

#[test]
fn half_deleted_fields_are_not_written() {
    let x = "<w:p><w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText>TOC</w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>one</w:t></w:r></w:p><w:p><w:r><w:t>two</w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r></w:p><w:p/>";
    let o = open(x, &[]);
    let mut body = o.1.body.clone();
    assert_eq!(body.content[0].content[0].str("label"), Some("fieldStart"));
    body.content.remove(1);
    let out = document(&o, body);
    assert!(!out.contains("fldChar") && out.contains("one"), "{out}");
}

#[test]
fn generated_contents_get_their_field() {
    let o = docx::new_blank().unwrap();
    let mut body = o.1.body.clone();
    let line = |t: &str, s: &str| json!({"type": "paragraph", "attrs": {"styleId": s}, "content": [{"type": "text", "text": t}]});
    body.content = blocks(
        json!([{"type": "sdtBlock", "attrs": {"kind": "toc", "instr": "TOC \\o \"1-3\" \\h"}, "content": [line("Contents", "TOCHeading"), line("A", "TOC1"), line("B", "TOC1")]}, p("x")]),
    );
    let bytes = save(&o, body, o.1.parts.clone());
    let again = docx::open(bytes).unwrap();
    let toc = &again.1.body.content[0];
    assert_eq!((toc.str("kind"), toc.str("instr")), (Some("toc"), Some("TOC \\o \"1-3\" \\h")));
    assert_eq!(toc.content[1].content[0].str("label"), Some("fieldStart"));
    // Regenerated without markers: they come back.
    let mut body = again.1.body.clone();
    body.content[0].content = blocks(json!([line("C", "TOC1")]));
    let out = document(&again, body);
    assert_eq!(out.matches("fldChar ").count(), 3, "{out}");
}

#[test]
fn tracked_changes() {
    let x = "<w:p><w:pPr><w:rPr><w:ins w:id=\"1\" w:author=\"A\" w:date=\"2024-01-01T00:00:00Z\"/></w:rPr></w:pPr><w:ins w:id=\"2\" w:author=\"A\"><w:r><w:t>in</w:t></w:r><w:del w:id=\"3\" w:author=\"B\"><w:r><w:delText>gone</w:delText></w:r></w:del></w:ins><w:moveFrom w:id=\"4\" w:author=\"C\"><w:r><w:t>m</w:t></w:r></w:moveFrom><w:r><w:rPr><w:b/><w:rPrChange w:id=\"5\" w:author=\"D\"><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>f</w:t></w:r></w:p>";
    let o = open(x, &[]);
    let para = &o.1.body.content[0];
    assert_eq!(para.attrs["change"]["insertion"]["author"], "A");
    let marks = |i: usize| para.content[i].marks.iter().map(|m| m.kind.as_str()).collect::<Vec<_>>();
    assert_eq!(
        (marks(0), marks(1), marks(2), marks(3)),
        (vec!["insertion"], vec!["insertion", "deletion"], vec!["deletion"], vec!["bold", "rawRPr", "formatChange"])
    );
    assert_eq!(para.content[3].marks[2].attrs["before"], json!({"italic": true}));
    let mut body = o.1.body.clone();
    body.content[0].content.push(
        serde_json::from_value(json!({"type": "text", "text": "z", "marks": [
        {"type": "deletion", "attrs": {"id": "uuid-1", "author": "Me", "date": null, "raw": null}},
        {"type": "bold", "attrs": {"on": true}},
        {"type": "formatChange", "attrs": {"id": null, "author": "Me", "date": "2025-01-01T00:00:00Z", "before": {"size": 20}}}]}))
        .unwrap(),
    );
    let out = document(&o, body.clone());
    for want in ["<w:ins w:id=\"2\" w:author=\"A\"><w:r><w:t>in</w:t></w:r><w:del w:id=\"3\" w:author=\"B\"><w:r><w:delText>gone</w:delText></w:r></w:del></w:ins><w:moveFrom w:id=\"4\" w:author=\"C\">", "<w:del w:id=\"1000001\" w:author=\"Me\"><w:r><w:rPr><w:b/><w:bCs/><w:rPrChange", "<w:rPrChange w:id=\"1000002\" w:author=\"Me\" w:date=\"2025-01-01T00:00:00Z\"><w:rPr><w:sz w:val=\"20\"/><w:szCs w:val=\"20\"/></w:rPr></w:rPrChange>"] {
        assert!(out.contains(want), "{want}\n in {out}");
    }
    // Accepting everything leaves no trace.
    let first = &mut body.content[0];
    first.attrs.remove("change");
    first.content.truncate(1);
    first.content[0].marks.clear();
    let out = document(&o, body);
    assert!(out.contains("<w:body><w:p><w:r><w:t>in</w:t></w:r></w:p></w:body>"), "{out}");
}

const NOTES: &str = "<w:footnotes xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:footnote w:type=\"separator\" w:id=\"-1\"><w:p/></w:footnote><w:footnote w:id=\"1\"><w:p w:k=\"1\"><w:r><w:footnoteRef/></w:r><w:r><w:t>one</w:t></w:r></w:p></w:footnote><w:footnote w:id=\"2\"><w:p w:k=\"2\"><w:r><w:t>two</w:t></w:r></w:p></w:footnote></w:footnotes>";

#[test]
fn footnotes_change_one_by_one() {
    let o = open(
        "<w:p><w:r><w:footnoteReference w:id=\"1\"/><w:footnoteReference w:customMarkFollows=\"1\" w:id=\"2\"/><w:t>*</w:t></w:r></w:p>",
        &[("footnotes", "footnotes.xml", NOTES)],
    );
    assert_eq!(o.1.parts.footnotes.keys().collect::<Vec<_>>(), ["1", "2"]);
    assert_eq!(o.1.body.content[0].content[1].str("customMark"), Some("*"));
    let mut parts = o.1.parts.clone();
    let mut body = o.1.body.clone();
    parts.footnotes.get_mut("2").unwrap().content[0].content[0].text = Some("TWO".into());
    parts.footnotes.insert("fn-x".into(), serde_json::from_value(json!({"type": "doc", "content": [p("three")]})).unwrap());
    body.content[0].content.push(Node::new("footnoteRef").with("noteId", "fn-x"));
    let bytes = save(&o, body, parts.clone());
    let notes = part(&bytes, "word/footnotes.xml");
    assert!(
        notes.contains("<w:footnote w:id=\"1\"><w:p w:k=\"1\"><w:r><w:footnoteRef/></w:r><w:r><w:t>one</w:t></w:r></w:p></w:footnote>"),
        "{notes}"
    );
    assert!(notes.contains("TWO") && notes.contains("<w:footnote w:id=\"3\"><w:p><w:r><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space=\"preserve\"> </w:t><w:t>three</w:t>"), "{notes}");
    assert!(part(&bytes, "word/document.xml").contains("<w:footnoteReference w:id=\"3\"/>"));
    parts.footnotes.remove("1");
    let bytes = save(&o, o.1.body.clone(), parts);
    assert!(!part(&bytes, "word/footnotes.xml").contains("one"));
    assert!(!part(&bytes, "word/document.xml").contains("<w:footnoteReference w:id=\"1\"/>"));
}

#[test]
fn notes_and_comments_created_from_nothing() {
    let o = docx::new_blank().unwrap();
    let mut parts = o.1.parts.clone();
    let mut body = o.1.body.clone();
    let note: Node = serde_json::from_value(json!({"type": "doc", "content": [p("note")]})).unwrap();
    parts.footnotes.insert("a".into(), note.clone());
    parts.endnotes.insert("b".into(), note.clone());
    for (id, parent) in [("c1", None), ("c2", Some("c1")), ("c3", Some("c2"))] {
        parts.comments.insert(
            id.into(),
            Comment {
                id: id.into(),
                author: "Ana".into(),
                parent_id: parent.map(str::to_string),
                resolved: id == "c1",
                doc: note.clone(),
                ..Comment::default()
            },
        );
    }
    body.content = blocks(json!([{"type": "paragraph", "content": [
        {"type": "text", "text": "hello", "marks": [{"type": "comment", "attrs": {"id": "c1"}}]},
        {"type": "footnoteRef", "attrs": {"noteId": "a"}}, {"type": "endnoteRef", "attrs": {"noteId": "b"}}]}]));
    let bytes = save(&o, body, parts);
    let again = docx::open(bytes.clone()).unwrap().1;
    assert_eq!((again.parts.footnotes.len(), again.parts.endnotes.len(), again.parts.comments.len()), (1, 1, 3));
    let c: Vec<_> = again.parts.comments.values().map(|c| (c.id.as_str(), c.parent_id.as_deref(), c.resolved)).collect();
    assert_eq!(c, [("1", None, true), ("2", Some("1"), false), ("3", Some("1"), false)]);
    assert!(part(&bytes, "word/settings.xml").contains("<w:footnotePr><w:footnote w:id=\"-1\"/><w:footnote w:id=\"0\"/></w:footnotePr>"));
    let types = part(&bytes, "[Content_Types].xml");
    for n in ["footnotes", "endnotes", "comments", "commentsExtended"] {
        assert!(types.contains(&format!("/word/{n}.xml")), "{n}");
    }
    let doc = part(&bytes, "word/document.xml");
    assert_eq!(
        (doc.matches("commentRangeStart").count(), doc.matches("commentRangeEnd").count(), doc.matches("commentReference ").count()),
        (3, 3, 3)
    );
}

#[test]
fn comment_edits() {
    let comments = "<w:comments xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:comment w:id=\"0\" w:author=\"A\" w:date=\"2024-01-01T00:00:00Z\"><w:p><w:r><w:t>x</w:t></w:r></w:p></w:comment><w:comment w:id=\"1\" w:author=\"B\"><w:p><w:r><w:t>y</w:t></w:r></w:p></w:comment></w:comments>";
    let x = "<w:p w:k=\"0\"><w:commentRangeStart w:id=\"0\"/><w:r><w:t>a</w:t></w:r></w:p><w:p w:k=\"1\"><w:r><w:t>b</w:t></w:r><w:commentRangeEnd w:id=\"0\"/><w:r><w:commentReference w:id=\"0\"/></w:r></w:p><w:p w:k=\"2\"><w:r><w:t>c</w:t></w:r><w:r><w:commentReference w:id=\"1\"/></w:r></w:p>";
    let o = open(x, &[("comments", "comments.xml", comments)]);
    assert_eq!(o.1.body.content[1].content[0].marks[0].attrs["id"], "0");
    // Deleting the start of the range moves it, although the rest is the same.
    let mut body = o.1.body.clone();
    body.content[0].content.clear();
    let out = document(&o, body);
    assert!(out.contains("<w:p/><w:p><w:commentRangeStart w:id=\"0\"/><w:r><w:t>b</w:t></w:r><w:commentRangeEnd w:id=\"0\"/><w:r><w:commentReference w:id=\"0\"/></w:r></w:p><w:p w:k=\"2\">"), "{out}");
    // Resolving only touches the comment parts.
    let mut parts = o.1.parts.clone();
    parts.comments.get_mut("0").unwrap().resolved = true;
    let bytes = save(&o, o.1.body.clone(), parts);
    assert!(part(&bytes, "word/document.xml").contains(x));
    assert!(docx::open(bytes).unwrap().1.parts.comments["0"].resolved);
    // Removing the comment removes its range even if the marks stayed.
    let mut parts = o.1.parts.clone();
    parts.comments.remove("0");
    let out = part(&save(&o, o.1.body.clone(), parts), "word/document.xml");
    assert!(!out.contains("commentRange"), "{out}");
}

#[test]
fn sections_headers_and_settings() {
    let sect = |a: &str| {
        format!("<w:sectPr w:rsidR=\"7\">{a}<w:pgSz w:w=\"11906\" w:h=\"16838\" w:code=\"9\"/><w:pgMar w:top=\"1417\" w:right=\"1701\" w:bottom=\"1417\" w:left=\"1701\" w:header=\"708\" w:footer=\"708\" w:gutter=\"0\"/><w:cols w:space=\"708\"/><w:docGrid w:linePitch=\"360\"/></w:sectPr>")
    };
    let header = format!("<w:hdr xmlns:w=\"{W}\"><w:p><w:r><w:t>H</w:t></w:r></w:p></w:hdr>");
    let x = format!("<w:p><w:pPr>{}</w:pPr></w:p><w:p/>{}", sect(""), sect("<w:headerReference w:type=\"default\" r:id=\"rId1\"/>"));
    let o = open(
        &x,
        &[
            ("header", "header1.xml", &header),
            ("settings", "settings.xml", &format!("<w:settings xmlns:w=\"{W}\"><w:zoom w:percent=\"90\"/><w:rsids/></w:settings>")),
        ],
    );
    assert_eq!((o.1.parts.sections.len(), o.1.parts.final_section_id.as_str()), (2, "s2"));
    let mut parts = o.1.parts.clone();
    let s1 = parts.sections.get_mut("s1").unwrap();
    s1.page = Page { width: 16838, height: 11906, orientation: "landscape".into() };
    s1.footers.insert("default".into(), "new-footer".into());
    parts.stories.insert(
        "new-footer".into(),
        Story { kind: StoryKind::Footer, doc: serde_json::from_value(json!({"type": "doc", "content": [p("F")]})).unwrap() },
    );
    parts.settings.even_and_odd_headers = true;
    parts.settings.track_changes = true;
    let bytes = save(&o, o.1.body.clone(), parts);
    let out = part(&bytes, "word/document.xml");
    assert!(out.contains("<w:sectPr w:rsidR=\"7\"><w:footerReference w:type=\"default\" r:id=\"rId3\"/><w:pgSz w:w=\"16838\" w:h=\"11906\" w:orient=\"landscape\"/><w:pgMar"), "{out}");
    assert!(out.contains(&sect("<w:headerReference w:type=\"default\" r:id=\"rId1\"/>")), "{out}");
    assert!(part(&bytes, "word/footer1.xml").contains("<w:t>F</w:t>"));
    assert_eq!(part(&bytes, "word/header1.xml"), header);
    assert!(
        part(&bytes, "word/settings.xml").contains("<w:zoom w:percent=\"90\"/><w:trackRevisions/><w:evenAndOddHeaders/><w:rsids/>"),
        "{}",
        part(&bytes, "word/settings.xml")
    );
}

/// Asked to Word 16, with a file for each case.
#[test]
fn the_name_of_a_heading_gives_its_level() {
    let style = |id: &str, name: &str, more: &str| format!("<w:style w:type=\"paragraph\" w:styleId=\"{id}\"><w:name w:val=\"{name}\"/>{more}</w:style>");
    let own = |level: u8| format!("<w:pPr><w:outlineLvl w:val=\"{level}\"/></w:pPr>");
    let styles = format!(
        "<w:styles xmlns:w=\"{W}\">{}</w:styles>",
        [
            style("Heading1", "Heading 1", "<w:rPr><w:b/></w:rPr>"),
            style("b", "heading 2", ""),
            style("c", "HEADING 3 ", &own(7)),
            style("Heading4", "Capitulo", ""),
            style("e", "Heading 1 bis", ""),
            style("f", "heading 01", ""),
            style("g", "heading 10", ""),
            style("h", "Nueve", &format!("<w:basedOn w:val=\"Heading1\"/>{}", own(9))),
            style("i", "Propio", &format!("<w:basedOn w:val=\"Heading1\"/>{}", own(4))),
            style("j", "Igual", "<w:basedOn w:val=\"Heading1\"/>"),
            style("k", "heading 5", "").replace("\"paragraph\"", "\"character\""),
        ]
        .concat()
    );
    let o = open("<w:p><w:pPr><w:pStyle w:val=\"Heading1\"/></w:pPr><w:r><w:t>x</w:t></w:r></w:p>", &[("styles", "styles.xml", &styles)]);
    let levels: Vec<_> = o.1.parts.styles.styles.values().filter_map(|s| Some((s.id.as_str(), s.paragraph.as_ref()?.outline_level?))).collect();
    assert_eq!(levels, [("Heading1", 0), ("b", 1), ("c", 2), ("h", 9), ("i", 4)]);

    // Typing does not touch the styles, and an edit writes only what it changes.
    let mut body = o.1.body.clone();
    body.content.extend(blocks(json!([p("more")])));
    assert_eq!(part(&save(&o, body, o.1.parts.clone()), "word/styles.xml"), styles);
    let mut parts = o.1.parts.clone();
    parts.styles.styles.get_mut("Heading1").unwrap().run.as_mut().unwrap().italic = Some(true);
    let out = part(&save(&o, o.1.body.clone(), parts), "word/styles.xml");
    assert_eq!(out, styles.replace("<w:b/>", "<w:b/><w:i/><w:iCs/>"));
}

#[test]
fn styles_and_numbering() {
    let styles = format!("<w:styles xmlns:w=\"{W}\"><w:docDefaults/><w:latentStyles/><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style><w:style w:type=\"paragraph\" w:styleId=\"H2\"><w:name w:val=\"heading 2\"/><w:uiPriority w:val=\"9\"/><w:pPr><w:numPr><w:numId w:val=\"5\"/></w:numPr><w:kinsoku/></w:pPr><w:rPr><w:kern w:val=\"2\"/></w:rPr></w:style><w:style w:type=\"paragraph\" w:styleId=\"Old\"><w:name w:val=\"Old\"/></w:style></w:styles>");
    let lvl = |i: usize, x: &str| {
        format!("<w:lvl w:ilvl=\"{i}\" w:tplc=\"1\"><w:start w:val=\"1\"/><w:numFmt w:val=\"decimal\"/>{x}<w:lvlText w:val=\"%1.\"/><w:lvlJc w:val=\"left\"/></w:lvl>")
    };
    let numbering = format!("<w:numbering xmlns:w=\"{W}\"><w:abstractNum w:abstractNumId=\"3\">{}{}</w:abstractNum><w:num w:numId=\"5\"><w:abstractNumId w:val=\"3\"/><w:lvlOverride w:ilvl=\"0\"><w:startOverride w:val=\"4\"/></w:lvlOverride></w:num><w:num w:numId=\"6\"><w:abstractNumId w:val=\"3\"/></w:num><w:numIdMacAtCleanup w:val=\"1\"/></w:numbering>", lvl(0, ""), lvl(1, "<w:pStyle w:val=\"H2\"/>"));
    let o = open("<w:p/>", &[("styles", "styles.xml", &styles), ("numbering", "numbering.xml", &numbering)]);
    let s = &o.1.parts.styles.styles["H2"];
    assert_eq!(s.paragraph.as_ref().unwrap().numbering, Some(Some(NumRef { num_id: "5".into(), level: 1 })));
    assert_eq!(o.1.parts.numbering.lists["5"].levels[0].start_override, Some(4));
    let mut parts = o.1.parts.clone();
    parts.styles.styles.get_mut("H2").unwrap().run = Some(RunProps { bold: Some(true), kern: Some(4), ..RunProps::default() });
    parts.styles.styles.remove("Old");
    parts.styles.styles.insert(
        "Mine".into(),
        Style {
            id: "Mine".into(),
            name: "Mine".into(),
            kind: "paragraph".into(),
            quick: Some(true),
            based_on: Some("Normal".into()),
            ..Style::default()
        },
    );
    parts.numbering.lists.get_mut("6").unwrap().levels[0].format = "upperRoman".into();
    let mut fresh = parts.numbering.lists["5"].clone();
    fresh.levels[0].start_override = Some(1);
    parts.numbering.lists.insert("restarted".into(), fresh.clone());
    fresh.abstract_id = "brand-new".into();
    fresh.levels[1].text = "•".into();
    parts.numbering.lists.insert("other".into(), fresh);
    let mut body = o.1.body.clone();
    body.content[0].set("numbering", json!({"numId": "restarted", "level": 0}));
    let bytes = save(&o, body, parts.clone());
    let out = part(&bytes, "word/styles.xml");
    assert!(out.contains("<w:name w:val=\"heading 2\"/><w:uiPriority w:val=\"9\"/><w:pPr><w:numPr><w:numId w:val=\"5\"/></w:numPr><w:kinsoku/></w:pPr><w:rPr><w:b/><w:bCs/><w:kern w:val=\"4\"/></w:rPr></w:style>"), "{out}");
    assert!(
        !out.contains("Old")
            && out.contains("w:styleId=\"Mine\"><w:name w:val=\"Mine\"/><w:basedOn w:val=\"Normal\"/><w:qFormat/></w:style></w:styles>"),
        "{out}"
    );
    let out = part(&bytes, "word/numbering.xml");
    assert!(out.find("w:abstractNumId=\"4\"").unwrap() < out.find("<w:num ").unwrap(), "{out}");
    assert!(out.contains("<w:num w:numId=\"7\"><w:abstractNumId w:val=\"3\"/><w:lvlOverride w:ilvl=\"0\"><w:startOverride w:val=\"1\"/></w:lvlOverride></w:num>"), "{out}");
    assert!(out.contains("<w:num w:numId=\"6\"><w:abstractNumId w:val=\"3\"/><w:lvlOverride w:ilvl=\"0\"><w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"upperRoman\"/>"), "{out}");
    assert!(part(&bytes, "word/document.xml").contains("<w:numId w:val=\"7\"/>"));
}

const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 13, 10, 26, 10, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0];

/// The color of the text of a shape comes from its style and its place from the box. Neither is written.
#[test]
fn text_of_a_shape() {
    let shape = |font: &str, body: &str| {
        format!(
            "<w:p><w:r><w:drawing><wp:inline xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\"><wp:extent cx=\"914400\" cy=\"914400\"/>\
             <a:graphic xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"><a:graphicData uri=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\">\
             <wps:wsp xmlns:wps=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\"><wps:spPr><a:prstGeom prst=\"rect\"/></wps:spPr>\
             <wps:style><a:lnRef idx=\"0\"/><a:fillRef idx=\"0\"/><a:effectRef idx=\"0\"/><a:fontRef idx=\"minor\">{font}</a:fontRef></wps:style>\
             <wps:txbx><w:txbxContent><w:p><w:r><w:t>Text</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr{body}/></wps:wsp>\
             </a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
        )
    };
    let read = |font: &str, body: &str| {
        let o = open(&shape(font, body), &[]);
        let node = o.1.body.content[0].content[0].clone();
        assert_eq!(node.kind, "shape");
        (o, node.str("textColor").map(str::to_string), node.str("textAnchor").map(str::to_string))
    };
    let some = |text: &str| Some(text.to_string());
    let (o, color, place) = read("<a:srgbClr val=\"FFFFFF\"/>", " anchor=\"ctr\"");
    assert_eq!((color, place), (some("FFFFFF"), some("middle")));
    let (_, color, place) = read("", " anchor=\"b\"");
    assert_eq!((color, place), (None, some("bottom")));
    let (_, color, place) = read("", " anchor=\"t\"");
    assert_eq!((color, place), (None, None));
    // One as tall as its text says it with the room around it. It is only read too.
    let fit = |body: &str| read("", body).0 .1.body.content[0].content[0].attr("fit").cloned();
    assert_eq!(fit("><a:spAutoFit/></wps:bodyPr><wps:none"), Some(json!({"t": 45720, "r": 91440, "b": 45720, "l": 91440})));
    assert_eq!(fit(" vert=\"horz\" tIns=\"0\" rIns=\"5\"><a:spAutoFit/></wps:bodyPr><wps:none"), Some(json!({"t": 0, "r": 5, "b": 45720, "l": 91440})));
    assert_eq!((fit(" vert=\"vert270\"><a:spAutoFit/></wps:bodyPr><wps:none"), fit("><a:noAutofit/></wps:bodyPr><wps:none")), (None, None));
    let mut body = o.1.body.clone();
    body.content[0].content[0].set("width", 1828800);
    let saved = docx::open(save(&o, body, o.1.parts.clone())).unwrap();
    let node = &saved.1.body.content[0].content[0];
    assert_eq!((node.int("width"), node.str("textColor"), node.str("textAnchor")), (Some(1828800), Some("FFFFFF"), Some("middle")));
}

#[test]
fn images_and_shapes() {
    let mut o = docx::new_blank().unwrap();
    let info = o.0.add_media(PNG.to_vec()).unwrap();
    assert_eq!((info.id.as_str(), info.width, info.height), ("word/media/image1.png", Some(2), Some(3)));
    o.0.add_media([PNG, b"unused"].concat()).unwrap();
    let mut body = o.1.body.clone();
    let anchor = json!({"wrap": "square", "hRel": "margin", "hAlign": "center", "vRel": "paragraph", "vOffset": 5000, "behind": false, "dist": {"t": 1, "r": 2, "b": 3, "l": 4}});
    body.content = blocks(json!([{"type": "paragraph", "content": [
        {"type": "image", "attrs": {"mediaId": info.id, "width": 914400, "height": 457200, "alt": "a \"b\"", "rotation": 90, "crop": {"l": 1000, "t": 0, "r": 0, "b": 0}}},
        {"type": "image", "attrs": {"mediaId": info.id, "width": 100, "height": 100, "anchor": anchor}},
        {"type": "shape", "attrs": {"geometry": "ellipse", "width": 900, "height": 800, "fill": "00FF00", "stroke": {"color": "FF0000", "width": 12700}, "anchor": anchor, "textDoc": {"type": "doc", "content": [p("inside")]}}}]}]));
    let bytes = save(&o, body, o.1.parts.clone());
    let files = unzip(&bytes);
    assert!(files.contains_key("word/media/image1.png") && !files.contains_key("word/media/image2.png"));
    let again = docx::open(bytes).unwrap();
    let kids = again.1.body.content[0].content.clone();
    assert_eq!((kids[0].str("alt"), kids[0].int("rotation"), kids[0].attrs["crop"]["l"].as_i64()), (Some("a \"b\""), Some(90), Some(1000)));
    assert_eq!(kids[1].attrs["anchor"], anchor);
    assert_eq!(
        (kids[2].str("fill"), kids[2].str("geometry"), &kids[2].attrs["stroke"]),
        (Some("00FF00"), Some("ellipse"), &json!({"color": "FF0000", "width": 12700}))
    );
    assert_eq!(kids[2].attrs["textDoc"]["content"][0]["content"][0]["text"], "inside");
    // Patching: resize, float, retype.
    let mut body = again.1.body.clone();
    let kids = &mut body.content[0].content;
    kids[0].set("width", 1000);
    kids[0].set("anchor", anchor.clone());
    kids[1].attrs.remove("anchor");
    kids[2].set("fill", "0000FF");
    kids[2].attrs["textDoc"]["content"][0]["content"][0]["text"] = json!("changed");
    let third = docx::open(save(&again, body, again.1.parts.clone())).unwrap().1.body.content[0].content.clone();
    assert_eq!(
        (third[0].int("width"), &third[0].attrs["anchor"], third[0].int("rotation"), third[0].str("alt")),
        (Some(1000), &anchor, Some(90), Some("a \"b\""))
    );
    assert!(third[1].attr("anchor").is_none());
    assert_eq!(
        (third[2].str("fill"), third[2].attrs["textDoc"]["content"][0]["content"][0]["text"].as_str()),
        (Some("0000FF"), Some("changed"))
    );
}

/// What was pasted from another document names its images by their part, which is in this one.
#[test]
fn says_what_it_keeps_by_name() {
    let pict = |shape: &str| format!("<w:p><w:r><w:pict xmlns:v=\"urn:schemas-microsoft-com:vml\">{shape}</w:pict></w:r></w:p>");
    let kinds = |shape: &str| open(&pict(shape), &[]).1.preserved.into_iter().map(|f| (f.kind, f.count)).collect::<Vec<_>>();
    let one = |kind: &str| vec![(kind.to_string(), 1)];
    assert_eq!(kinds("<v:shape id=\"PowerPlusWaterMarkObject1\"><v:textpath string=\"BORRADOR\"/></v:shape>"), one("watermark"));
    assert_eq!(kinds("<v:shape id=\"WordPictureWatermark2\"><v:imagedata/></v:shape>"), one("watermark"));
    assert_eq!(kinds("<v:shape id=\"a\"><v:imagedata/></v:shape>"), one("oldImage"));
    assert_eq!(kinds("<v:rect id=\"a\"/>"), one("drawing"));
}

#[test]
fn raw_content_moved_to_a_header_takes_its_relationships() {
    let header = format!("<w:hdr xmlns:w=\"{W}\"><w:p/></w:hdr>");
    let x = "<w:p><w:r><w:object><o:OLEObject xmlns:o=\"urn:schemas-microsoft-com:office:office\" r:id=\"rId2\"/></w:object></w:r></w:p>";
    let o = open(x, &[("header", "header1.xml", &header), ("oleObject", "embeddings/a.bin", "data")]);
    let mut parts = o.1.parts.clone();
    let moved = o.1.body.content[0].clone();
    parts.stories.get_mut("rId1").unwrap().doc.content = vec![moved.clone()];
    let bytes = save(&o, o.1.body.clone(), parts);
    assert!(part(&bytes, "word/_rels/header1.xml.rels").contains("Target=\"embeddings/a.bin\""));
    // Content from another document has no relationship to take.
    let other = docx::new_blank().unwrap();
    let mut body = other.1.body.clone();
    body.content.push(moved);
    assert!(!document(&other, body).contains("OLEObject"));
}

#[test]
fn inline_controls_keep_their_wrapper() {
    let x = "<w:p><w:sdt><w:sdtPr><w:tag w:val=\"t\"/></w:sdtPr><w:sdtContent><w:r><w:t>v</w:t></w:r></w:sdtContent></w:sdt><w:smartTag w:uri=\"u\" w:element=\"e\"><w:r><w:t>s</w:t></w:r></w:smartTag></w:p>";
    let o = open(x, &[]);
    let mut body = o.1.body.clone();
    let i = body.content[0].content.iter().position(|n| n.text.as_deref() == Some("v")).unwrap();
    body.content[0].content[i].text = Some("w".into());
    assert!(document(&o, body.clone()).contains(&x.replace("<w:t>v<", "<w:t>w<")));
    // Half of the wrapper deleted: the content stays, unwrapped.
    body.content[0].content.remove(0);
    let out = document(&o, body);
    assert!(!out.contains("<w:sdt>") && out.contains("<w:t>w</w:t>"), "{out}");
}

#[test]
fn markers_between_blocks_follow_the_next_paragraph() {
    let x = "<w:bookmarkStart w:id=\"1\" w:name=\"t\"/><w:tbl><w:tr><w:tc><w:p w:k=\"1\"/></w:tc></w:tr></w:tbl><w:bookmarkEnd w:id=\"1\"/><w:p w:k=\"2\"/><w:p w:k=\"3\"/>";
    let o = open(x, &[]);
    assert_eq!(o.1.body.content[0].content[0].content[0].content[0].content[0].kind, "bookmarkStart");
    let mut body = o.1.body.clone();
    body.content[2].content.push(Node::text("e", Vec::new()));
    let out = document(&o, body.clone());
    assert!(out.contains(&x.replace("<w:p w:k=\"3\"/>", "")), "{out}");
    body.content[0].content[0].content[0].content[0].content.push(Node::text("cell", Vec::new()));
    let out = document(&o, body);
    assert_eq!((out.matches("bookmarkStart").count(), out.matches("bookmarkEnd").count()), (1, 1), "{out}");
}

#[test]
fn blank_document() {
    let o = docx::new_blank().unwrap();
    let s = &o.1.parts.styles;
    for name in [
        "Normal",
        "Title",
        "Subtitle",
        "heading 1",
        "heading 6",
        "Quote",
        "caption",
        "List Paragraph",
        "Hyperlink",
        "toc 1",
        "toc 3",
        "footnote text",
        "footnote reference",
        "Table Grid",
    ] {
        assert!(s.styles.values().any(|s| s.name == name), "{name}");
    }
    assert_eq!((o.1.parts.sections["s1"].page.width, o.1.parts.settings.compatibility_mode), (11906, 15));
    assert_eq!(s.defaults.run.font.as_deref(), Some("Calibri"));
}

/// One document with everything the editor can create, none of it from Word.
#[test]
fn everything_from_scratch() {
    let picture = corpus().into_iter().find(|f| f.file_stem().is_some_and(|n| n.to_string_lossy().starts_with("17-"))).unwrap();
    let files = unzip(&std::fs::read(picture).unwrap());
    let png = files.iter().find(|(n, _)| n.ends_with(".png")).unwrap().1.clone();
    let mut o = docx::new_blank().unwrap();
    let media = o.0.add_media(png).unwrap().id;
    let mut parts = o.1.parts.clone();
    let style = |name: &str| o.1.parts.styles.styles.values().find(|s| s.name == name).unwrap().id.clone();
    let text = |t: &str, marks: Value| json!({"type": "text", "text": t, "marks": marks});
    let styled = |t: &str, s: &str| json!({"type": "paragraph", "attrs": {"styleId": style(s)}, "content": [{"type": "text", "text": t}]});
    let story = |t: &str| -> Node { serde_json::from_value(json!({"type": "doc", "content": [p(t)]})).unwrap() };

    let level = |i: u8, format: &str, text: &str| json!({"start": 1, "format": format, "text": text, "align": "left", "paragraph": {"indentLeft": 720 * (i as i64 + 1), "firstLine": -360}, "suffix": "tab"});
    for (id, first) in [("bullets", level(0, "bullet", "•")), ("numbers", level(0, "decimal", "%1."))] {
        let list = json!({"numId": id, "abstractId": format!("abstract-{id}"), "levels": [first, level(1, "lowerLetter", "%2)")]});
        parts.numbering.lists.insert(id.into(), serde_json::from_value(list).unwrap());
    }
    parts.footnotes.insert("n1".into(), story("A footnote"));
    parts.endnotes.insert("n2".into(), story("An endnote"));
    for (id, parent) in [("c1", None), ("c2", Some("c1"))] {
        let comment = json!({"id": id, "author": "Ana", "initials": "A", "date": "2026-01-01T10:00:00Z", "parentId": parent, "resolved": false, "doc": story("A comment")});
        parts.comments.insert(id.into(), serde_json::from_value(comment).unwrap());
    }
    let change = json!({"id": "x1", "author": "Ana", "date": "2026-01-01T10:00:00Z"});
    let anchor = json!({"wrap": "square", "hRel": "margin", "hAlign": "right", "vRel": "paragraph", "vOffset": 0, "behind": false, "dist": {"t": 0, "r": 114300, "b": 0, "l": 114300}});
    let item = |t: &str, list: &str, level: u8| json!({"type": "paragraph", "attrs": {"numbering": {"numId": list, "level": level}}, "content": [{"type": "text", "text": t}]});
    let cell = |t: &str, a: Value| json!({"type": "tableCell", "attrs": a, "content": [p(t)]});
    let toc = |t: &str| styled(t, "toc 1");
    let mut body = o.1.body.clone();
    body.content = blocks(json!([
        styled("Everything", "Title"),
        {"type": "sdtBlock", "attrs": {"kind": "toc", "instr": "TOC \\o \"1-3\" \\h"}, "content": [toc("First"), toc("Second")]},
        styled("First", "heading 1"),
        {"type": "paragraph", "attrs": {"align": "justify", "spaceBefore": 120, "spaceAfter": 240}, "content": [
            text("bold ", json!([{"type": "bold"}])),
            text("red ", json!([{"type": "color", "attrs": {"value": "FF0000"}}])),
            text("commented", json!([{"type": "comment", "attrs": {"id": "c1"}}])),
            {"type": "footnoteRef", "attrs": {"noteId": "n1"}}, {"type": "endnoteRef", "attrs": {"noteId": "n2"}},
            text(" added", json!([{"type": "insertion", "attrs": change}])),
            text(" removed", json!([{"type": "deletion", "attrs": change}])),
            {"type": "tab"}, {"type": "hardBreak"},
            text("link", json!([{"type": "link", "attrs": {"href": "https://example.com/?a=1&b=2"}}])),
            {"type": "field", "attrs": {"instr": "PAGE"}, "content": [{"type": "text", "text": "1"}]},
            {"type": "bookmarkStart", "attrs": {"id": "b1", "name": "here"}}, {"type": "bookmarkEnd", "attrs": {"id": "b1"}},
        ]},
        item("one", "bullets", 0), item("two", "bullets", 0), item("first", "numbers", 0), item("nested", "numbers", 1), item("second", "numbers", 0),
        {"type": "table", "attrs": {"styleId": style("Table Grid"), "width": {"value": 5000, "type": "pct"}}, "content": [
            {"type": "tableRow", "attrs": {"header": true}, "content": [cell("wide", json!({"colspan": 2, "colwidth": [150, 150], "shading": "DDEEFF"})), cell("tall", json!({"rowspan": 2, "colwidth": [150], "vAlign": "center"}))]},
            {"type": "tableRow", "content": [cell("a", json!({"colwidth": [150]})), cell("b", json!({"colwidth": [150]}))]},
        ]},
        styled("Second", "heading 1"),
        {"type": "paragraph", "content": [
            {"type": "image", "attrs": {"mediaId": media, "width": 1828800, "height": 914400, "alt": "Inline"}},
            {"type": "image", "attrs": {"mediaId": media, "width": 914400, "height": 914400, "rotation": 15, "anchor": anchor}},
            {"type": "shape", "attrs": {"geometry": "roundRect", "width": 1828800, "height": 685800, "fill": "FFEEAA", "stroke": {"color": "AA5500", "width": 12700}, "anchor": anchor, "textDoc": story("Text box")}},
        ]},
        {"type": "paragraph", "content": [{"type": "pageBreak"}]},
        styled("Last page", "heading 2"),
    ]));
    let again = docx::open(save(&o, body.clone(), parts)).unwrap().1;
    assert_eq!(again.parts.comments.len(), 2);
    assert_eq!(
        again.body.content.iter().map(|b| b.kind.as_str()).collect::<Vec<_>>(),
        body.content.iter().map(|b| b.kind.as_str()).collect::<Vec<_>>()
    );
    let numbers: Vec<_> = again.body.content.iter().filter_map(|b| b.attrs.get("numbering")).filter(|n| n.is_object()).collect();
    assert_eq!(numbers.len(), 5);
}

#[test]
fn the_format_follows_the_file_name() {
    let vba = "<w:x/>";
    let types = |kind: &str| -> Vec<u8> {
        let mut files =
            unzip(&package("<w:p/>", &[("http://schemas.microsoft.com/office/2006/relationships/vbaProject", "vbaProject.bin", vba)]));
        let text = String::from_utf8(files["[Content_Types].xml"].clone()).unwrap();
        let text = text.replace("application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml", kind);
        files.insert("[Content_Types].xml".into(), text.into_bytes());
        let parts: Vec<(&str, &str)> = files.iter().map(|(n, d)| (n.as_str(), std::str::from_utf8(d).unwrap())).collect();
        zip(&parts)
    };
    let macros = types("application/vnd.ms-word.document.macroEnabled.main+xml");
    let o = docx::open(macros.clone()).unwrap();
    let save = |format| {
        let options = docx::SaveOptions { format: Some(format), modified: None };
        o.0.save_as(o.1.body.clone(), o.1.parts.clone(), &options).unwrap()
    };
    assert!(save(docx::Format::Docm) == macros, "nothing to change");
    let plain = save(docx::Format::Docx);
    assert!(part(&plain, "[Content_Types].xml").contains("wordprocessingml.document.main+xml"));
    assert!(!unzip(&plain).contains_key("word/vbaProject.bin"));
    assert!(!part(&plain, "word/_rels/document.xml.rels").contains("vbaProject"));
    assert!(part(&save(docx::Format::Dotm), "[Content_Types].xml").contains("macroEnabledTemplate"));
}

#[test]
fn an_edit_dates_the_document_and_names_nobody() {
    let path = corpus().into_iter().find(|p| p.ends_with("51-proposal-en.docx")).unwrap();
    let bytes = std::fs::read(path).unwrap();
    let o = docx::open(bytes.clone()).unwrap();
    let time = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_709_210_096);
    let options = docx::SaveOptions { format: Some(docx::Format::Docx), modified: Some(time) };
    let save = |body| o.0.save_as(body, o.1.parts.clone(), &options).unwrap();
    assert!(save(o.1.body.clone()) == bytes, "an untouched document keeps its date");
    let mut body = o.1.body.clone();
    body.content.push(Node::new("paragraph"));
    let saved = save(body);
    let expected =
        part(&bytes, "docProps/core.xml").replace("2026-01-16T09:00:00Z</dcterms:modified>", "2024-02-29T12:34:56Z</dcterms:modified>");
    assert_eq!(part(&saved, "docProps/core.xml"), expected);
    let blank = docx::new_blank().unwrap();
    assert!(!part(&blank.0.save(blank.1.body, blank.1.parts).unwrap(), "docProps/core.xml").contains("creator"));
}

#[test]
fn kerning_and_ligatures_of_styles() {
    let w14 = "http://schemas.microsoft.com/office/word/2010/wordml";
    let sheet = |defaults: &str, style: &str| {
        format!("<w:styles xmlns:w=\"{W}\" xmlns:w14=\"{w14}\"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val=\"22\"/>{defaults}</w:rPr></w:rPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:rPr>{style}</w:rPr></w:style></w:styles>")
    };
    let read = |o: &Opened| {
        let s = &o.1.parts.styles;
        let own = s.styles["Normal"].run.clone().unwrap_or_default();
        (s.defaults.run.kern, s.defaults.run.ligatures, own.kern, own.ligatures)
    };
    // What a file does not say is off in Word, and is not written either.
    let silent = sheet("", "<w:i/>");
    let o = open("<w:p/>", &[("styles", "styles.xml", &silent)]);
    assert_eq!(read(&o), (Some(0), Some(false), None, None));
    let mut parts = o.1.parts.clone();
    parts.styles.defaults.run.size = Some(24);
    let out = part(&save(&o, o.1.body.clone(), parts.clone()), "word/styles.xml");
    assert!(out.contains("w:val=\"24\"") && !out.contains("kern") && !out.contains("ligatures"), "{out}");
    parts.styles.defaults.run.ligatures = Some(true);
    let saved = save(&o, o.1.body.clone(), parts);
    assert_eq!(docx::open(saved).unwrap().1.parts.styles.defaults.run.ligatures, Some(true));

    let said = sheet(
        "<w14:shadow/><w14:ligatures w14:val=\"standardHistorical\"/><w14:cntxtAlts/>",
        "<w:kern w:val=\"28\"/><w14:ligatures w14:val=\"none\"/>",
    );
    let o = open("<w:p/>", &[("styles", "styles.xml", &said)]);
    assert_eq!(read(&o), (Some(0), Some(true), Some(28), Some(false)));
    let mut parts = o.1.parts.clone();
    parts.styles.defaults.run.size = Some(24);
    let out = part(&save(&o, o.1.body.clone(), parts.clone()), "word/styles.xml");
    assert!(out.contains("<w14:shadow/><w14:ligatures w14:val=\"standardHistorical\"/><w14:cntxtAlts/>"), "{out}");
    parts.styles.defaults.run.ligatures = Some(false);
    parts.styles.styles.get_mut("Normal").unwrap().run.as_mut().unwrap().kern = Some(0);
    let out = part(&save(&o, o.1.body.clone(), parts), "word/styles.xml");
    assert!(out.contains("<w14:shadow/><w14:ligatures w14:val=\"none\"/><w14:cntxtAlts/>"), "{out}");
    assert!(out.contains("<w:kern w:val=\"0\"/><w14:ligatures w14:val=\"none\"/>"), "{out}");
}

#[test]
fn kerning_of_a_run_stays_as_it_was() {
    let o = open("<w:p><w:r><w:rPr><w:kern w:val=\"16\"/></w:rPr><w:t>Hi</w:t></w:r></w:p>", &[]);
    let mut body = o.1.body.clone();
    body.content[0].content[0].text = Some("Ho".into());
    assert!(document(&o, body).contains("<w:kern w:val=\"16\"/>"));
}

#[test]
fn columns_of_different_width() {
    let columns = "<w:cols w:num=\"2\" w:equalWidth=\"0\"><w:col w:w=\"3000\" w:space=\"400\"/><w:col w:w=\"5600\"/></w:cols>";
    let o = open(&format!("<w:p/><w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/>{columns}</w:sectPr>"), &[]);
    let id = o.1.parts.sections.keys().next().unwrap().clone();
    let widths = o.1.parts.sections[&id].columns.widths.clone().unwrap();
    assert_eq!(widths.iter().map(|w| (w.width, w.space)).collect::<Vec<_>>(), [(3000, 400), (5600, 0)]);
    let change = |edit: &dyn Fn(&mut Section)| {
        let mut parts = o.1.parts.clone();
        edit(parts.sections.get_mut(&id).unwrap());
        part(&save(&o, o.1.body.clone(), parts), "word/document.xml")
    };
    assert!(change(&|s| s.page.width = 12000).contains(columns));
    let out = change(&|s| s.columns.widths.as_mut().unwrap()[1].width = 5000);
    assert!(out.contains("w:equalWidth=\"0\"><w:col w:w=\"3000\" w:space=\"400\"/><w:col w:w=\"5000\" w:space=\"0\"/></w:cols>"), "{out}");
    // With another number of columns, or without widths, they are equal again.
    for out in [change(&|s| s.columns.count = 3), change(&|s| s.columns.widths = None)] {
        assert!(!out.contains("<w:col ") && !out.contains("equalWidth"), "{out}");
    }
}

/// Parts of a type that some drawing of the body uses, in order.
fn values(bytes: &[u8], attr: &str) -> Vec<String> {
    let xml = part(bytes, "word/document.xml");
    xml.split(&format!(" {attr}=\"")).skip(1).map(|x| x.split('"').next().unwrap().to_string()).collect()
}

fn used(bytes: &[u8], story: &str, attr: &str) -> Vec<String> {
    let xml = part(bytes, &format!("word/{story}.xml"));
    let rels = part(bytes, &format!("word/_rels/{story}.xml.rels"));
    let target = |id: &str| {
        let rel = rels.split("<Relationship ").find(|r| r.contains(&format!("Id=\"{id}\""))).unwrap();
        rel.split("Target=\"").nth(1).unwrap().split('"').next().unwrap().to_string()
    };
    xml.split(&format!(" {attr}=\"")).skip(1).map(|x| target(x.split('"').next().unwrap())).collect()
}

fn corpus_file(prefix: &str) -> Opened {
    let path = corpus().into_iter().find(|p| p.file_name().unwrap().to_string_lossy().starts_with(prefix)).unwrap();
    docx::open(std::fs::read(path).unwrap()).unwrap()
}

const RELS_TYPE: &str = "application/vnd.openxmlformats-package.relationships+xml";

/// A file whose `.rels` are typed one by one, as LibreOffice 5 did, instead of by their extension.
fn each_rels_typed(bytes: &[u8]) -> Opened {
    let mut files = unzip(bytes);
    let default = format!("<Default Extension=\"rels\" ContentType=\"{RELS_TYPE}\"/>");
    let own: String =
        files.keys().filter(|n| n.ends_with(".rels")).map(|n| format!("<Override PartName=\"/{n}\" ContentType=\"{RELS_TYPE}\"/>")).collect();
    let types = String::from_utf8(files["[Content_Types].xml"].clone()).unwrap();
    assert!(types.contains(&default), "{types}");
    files.insert("[Content_Types].xml".into(), types.replace(&default, "").replace("</Types>", &format!("{own}</Types>")).into_bytes());
    docx::open(zip_files(&files)).unwrap()
}

#[test]
fn a_new_rels_has_a_type_in_a_file_that_types_each_one() {
    let corpus_file = |prefix: &str| {
        let path = corpus().into_iter().find(|p| p.file_name().unwrap().to_string_lossy().starts_with(prefix)).unwrap();
        each_rels_typed(&std::fs::read(path).unwrap())
    };
    let doc = |content: Value| -> Node { serde_json::from_value(json!({"type": "doc", "content": content})).unwrap() };
    let picture = |id: &str| json!([{"type": "paragraph", "content": [{"type": "image", "attrs": {"mediaId": id, "width": 914400, "height": 914400}}]}]);
    let link = json!([{"type": "paragraph", "content": [{"type": "text", "text": "link", "marks": [{"type": "link", "attrs": {"href": "https://example.com/"}}]}]}]);
    let has_default = |bytes: &[u8]| part(bytes, "[Content_Types].xml").contains(&format!("<Default Extension=\"rels\" ContentType=\"{RELS_TYPE}\"/>"));

    // A picture in a new header.
    let mut o = corpus_file("01");
    let image = with_media(&mut o.0);
    let mut parts = o.1.parts.clone();
    let section = parts.final_section_id.clone();
    parts.sections.get_mut(&section).unwrap().headers.insert("default".into(), "new".into());
    parts.stories.insert("new".into(), Story { kind: StoryKind::Header, doc: doc(picture(&image)) });
    let out = save(&o, o.1.body.clone(), parts);
    assert!(has_default(&out) && unzip(&out).contains_key("word/_rels/header1.xml.rels"));

    // A picture in a new note.
    let mut o = corpus_file("23");
    let image = with_media(&mut o.0);
    let mut parts = o.1.parts.clone();
    parts.footnotes.insert("new".into(), doc(picture(&image)));
    let mut body = o.1.body.clone();
    body.content.extend(blocks(json!([{"type": "paragraph", "content": [{"type": "footnoteRef", "attrs": {"noteId": "new"}}]}])));
    let out = save(&o, body, parts);
    assert!(has_default(&out) && unzip(&out).contains_key("word/_rels/footnotes.xml.rels"));

    // A comment with a link.
    let o = corpus_file("01");
    let mut parts = o.1.parts.clone();
    parts.comments.insert("c".into(), Comment { id: "c".into(), author: "Ana".into(), doc: doc(link.clone()), ..Comment::default() });
    let mut body = o.1.body.clone();
    body.content.extend(blocks(json!([{"type": "paragraph", "content": [{"type": "text", "text": "x", "marks": [{"type": "comment", "attrs": {"id": "c"}}]}]}])));
    let out = save(&o, body, parts);
    assert!(has_default(&out) && unzip(&out).contains_key("word/_rels/comments.xml.rels"));

    // Charts pasted from another document, that come with their own.
    let source = corpus_file("37");
    let mut o = corpus_file("01");
    let mut body = o.1.body.clone();
    body.content.extend(brought(&source.0, &mut o.0, &source.1.body).content);
    let out = save(&o, body, o.1.parts.clone());
    assert!(has_default(&out) && unzip(&out).keys().any(|n| n.starts_with("word/charts/_rels/")));

    // The same content once for each row of a list, as mail merge does.
    let mut body = source.1.body.clone();
    body.content.extend_from_within(..);
    assert!(has_default(&save(&source, body, source.1.parts.clone())));

    // Without a new one, the types stay as they were. This takes a picture into the body.
    let mut o = corpus_file("17");
    let before = part(&o.0.save(o.1.body.clone(), o.1.parts.clone()).unwrap(), "[Content_Types].xml");
    let image = with_media(&mut o.0);
    let mut body = o.1.body.clone();
    body.content.extend(blocks(picture(&image)));
    let out = save(&o, body, o.1.parts.clone());
    assert_eq!(part(&out, "[Content_Types].xml"), before);
}

#[test]
fn repeated_charts_get_their_own_parts() {
    let o = corpus_file("37");
    let mut body = o.1.body.clone();
    let count = body.content.len();
    body.content.extend_from_within(..);
    assert_eq!(body.content.len(), count * 2);
    let out = save(&o, body, o.1.parts.clone());
    let charts = used(&out, "document", "r:id");
    let charts: Vec<_> = charts.iter().filter(|c| c.contains("chart")).collect();
    let unique: std::collections::BTreeSet<_> = charts.iter().collect();
    assert!(charts.len() >= 4 && unique.len() == charts.len(), "{charts:?}");
    let types = part(&out, "[Content_Types].xml");
    let parts = unzip(&out);
    let mut below = Vec::new();
    for c in charts {
        assert!(types.contains(&format!("/word/{c}")), "{c}");
        let rels = part(&out, &format!("word/charts/_rels/{}.rels", c.trim_start_matches("charts/")));
        for target in rels.split("Target=\"").skip(1).map(|t| t.split('"').next().unwrap()) {
            let name = format!("word/{}", target.trim_start_matches("../").replace("charts/", ""));
            assert!(parts.contains_key(&name) || parts.contains_key(&format!("word/charts/{target}")), "{target}");
            below.push(target.to_string());
        }
    }
    let all = below.len();
    below.sort();
    below.dedup();
    assert_eq!(below.len(), all);
}

#[test]
fn repeated_diagrams_keep_their_drawing() {
    let o = corpus_file("36");
    let mut body = o.1.body.clone();
    body.content.extend_from_within(..);
    // A third time in a header: the data has to find its drawing from there too.
    let mut parts = o.1.parts.clone();
    let id = parts.final_section_id.clone();
    parts.stories.insert("new".into(), Story { kind: StoryKind::Header, doc: o.1.body.clone() });
    parts.sections.get_mut(&id).unwrap().headers.insert("default".into(), "new".into());
    let out = save(&o, body, parts);
    let mut data = used(&out, "document", "r:dm");
    let mut drawn = Vec::new();
    for (story, data) in [("document", data.clone()), ("header1", used(&out, "header1", "r:dm"))] {
        let rels = part(&out, &format!("word/_rels/{story}.xml.rels"));
        for d in data {
            let xml = part(&out, &format!("word/{d}"));
            let id = xml.split("relId=\"").nth(1).unwrap().split('"').next().unwrap();
            let rel = rels.split("<Relationship ").find(|r| r.contains(&format!("Id=\"{id}\""))).unwrap();
            assert!(rel.contains("diagramDrawing"), "{rel}");
            drawn.push(rel.split("Target=\"").nth(1).unwrap().split('"').next().unwrap().to_string());
        }
    }
    data.extend(used(&out, "header1", "r:dm"));
    for mut list in [data, drawn] {
        assert_eq!(list.len(), 6);
        list.sort();
        list.dedup();
        assert_eq!(list.len(), 6, "{list:?}");
    }
}

/// What a content names in its package, wherever it is.
fn each_link(n: &mut Node, f: &mut dyn FnMut(&mut Value)) {
    if let Some(Value::Object(links)) = n.attrs.get_mut("links") {
        links.values_mut().filter(|v| !v.as_str().unwrap().starts_with("external ")).for_each(&mut *f);
    }
    if let Some(media) = n.attrs.get_mut("mediaId") {
        f(media);
    }
    if let Some(mut text) = n.attrs.get("textDoc").and_then(|t| serde_json::from_value::<Node>(t.clone()).ok()) {
        each_link(&mut text, f);
        n.attrs.insert("textDoc".into(), serde_json::to_value(text).unwrap());
    }
    n.content.iter_mut().for_each(|c| each_link(c, f));
}

/// The content of a document as another one takes it when it is pasted.
fn brought(from: &docx::Session, to: &mut docx::Session, body: &Node) -> Node {
    let mut body = body.clone();
    let mut ids = Vec::new();
    each_link(&mut body, &mut |v| ids.push(v.as_str().unwrap().to_string()));
    ids.sort();
    ids.dedup();
    let bundles = from.export(&ids).unwrap();
    let moved: Vec<String> = bundles.into_iter().map(|b| to.import(b.unwrap()).unwrap().id).collect();
    each_link(&mut body, &mut |v| *v = moved[ids.iter().position(|i| i == v.as_str().unwrap()).unwrap()].clone().into());
    body
}

/// Every part has something that leads to it, and nothing leads to a part that is not there.
fn assert_whole(bytes: &[u8]) {
    let files = unzip(bytes);
    let mut found = std::collections::BTreeSet::new();
    let mut pending = vec![String::new()];
    while let Some(source) = pending.pop() {
        let (dir, file) = source.rsplit_once('/').unwrap_or(("", &source));
        let Some(rels) = files.get(format!("{dir}/_rels/{file}.rels").trim_start_matches('/')) else { continue };
        for rel in String::from_utf8_lossy(rels).split("<Relationship ").skip(1).filter(|r| !r.contains("TargetMode=\"External\"")) {
            let target = rel.split("Target=\"").nth(1).unwrap().split('"').next().unwrap();
            let mut path: Vec<&str> = if target.starts_with('/') || dir.is_empty() { Vec::new() } else { dir.split('/').collect() };
            for step in target.split('/').filter(|s| !s.is_empty()) {
                if step == ".." {
                    path.pop();
                } else {
                    path.push(step)
                }
            }
            let target = path.join("/");
            assert!(files.contains_key(&target), "{source} leads to {target}");
            if found.insert(target.clone()) {
                pending.push(target);
            }
        }
    }
    let types = String::from_utf8_lossy(&files["[Content_Types].xml"]).to_lowercase();
    for name in files.keys().filter(|n| !n.ends_with(".rels") && *n != "[Content_Types].xml") {
        assert!(found.contains(name), "nothing leads to {name}");
        let known = |t: &str| types.contains(&t.to_lowercase());
        assert!(known(&format!("partname=\"/{name}\"")) || known(&format!("extension=\"{}\"", name.rsplit('.').next().unwrap())), "{name}");
    }
}

const OBJECTS: &[&str] = &["charts/", "diagrams/", "embeddings/", "media/"];

/// The parts of objects, by folder and content, without the relationship a diagram names its drawing by.
fn objects(bytes: &[u8]) -> Vec<(String, String)> {
    let mut out: Vec<_> = unzip(bytes)
        .into_iter()
        .filter(|(n, _)| OBJECTS.iter().any(|o| n.contains(o)) && !n.contains("_rels"))
        .map(|(n, d)| {
            let text = String::from_utf8_lossy(&d).into_owned();
            let text = text.split_once(" relId=\"").map_or(text.clone(), |(a, b)| format!("{a}{}", b.split_once('"').unwrap().1));
            (n.rsplit_once('/').unwrap().0.to_string(), text)
        })
        .collect();
    out.sort();
    out
}

#[test]
fn objects_go_to_another_document_with_all_their_parts() {
    for (name, count) in [("35", 1), ("36", 10), ("37", 4), ("38", 2), ("51", 3)] {
        let source = corpus_file(name);
        let original =
            std::fs::read(corpus().into_iter().find(|p| p.file_name().unwrap().to_string_lossy().starts_with(name)).unwrap()).unwrap();
        let mut target = docx::new_blank().unwrap();
        let pasted = brought(&source.0, &mut target.0, &source.1.body);
        // The same again adds nothing.
        assert_eq!(
            serde_json::to_value(&pasted).unwrap(),
            serde_json::to_value(brought(&source.0, &mut target.0, &source.1.body)).unwrap()
        );
        let (mut body, parts) = (pasted.clone(), target.1.parts.clone());
        body.content.iter_mut().for_each(|b| drop(b.attrs.remove("sectionId")));
        let once = save(&target, body.clone(), parts.clone());
        assert_whole(&once);
        assert_eq!(objects(&once), objects(&original), "{name}");
        assert_eq!(objects(&once).len(), count, "{name}");
        // Pasted twice, each drawing has parts of its own.
        body.content.extend_from_within(..);
        let twice = save(&target, body.clone(), parts.clone());
        assert_whole(&twice);
        for attr in ["r:dm", "r:lo"] {
            let mut used = used(&twice, "document", attr);
            let all = used.len();
            used.sort();
            used.dedup();
            assert_eq!(used.len(), all, "{name}");
        }
        let shapes = values(&twice, "ShapeID");
        for (n, shape) in shapes.iter().enumerate() {
            assert_eq!(shapes.iter().position(|s| s == shape), Some(n), "Word leaves one of the objects without its file");
            assert_eq!(values(&twice, "id").iter().filter(|id| *id == shape).count(), 1, "{shape}");
        }
        assert_eq!(shapes.len(), if name == "38" { 2 } else { 0 });
        let kinds =
            |bytes: &[u8]| docx::open(bytes.to_vec()).unwrap().1.preserved.into_iter().map(|f| (f.kind, f.count)).collect::<Vec<_>>();
        let expected: Vec<_> = kinds(&once).into_iter().map(|(k, n)| (k, n * 2)).collect();
        assert_eq!(kinds(&twice), expected, "{name}");
        // Undone, nothing of it stays.
        let undone = save(&target, target.1.body.clone(), parts.clone());
        assert!(objects(&undone).is_empty());
        // From there to a third one, and to the text of a new header.
        let mut third = docx::new_blank().unwrap();
        let again = brought(&target.0, &mut third.0, &pasted);
        let mut parts = third.1.parts.clone();
        let id = parts.final_section_id.clone();
        parts.stories.insert("new".into(), Story { kind: StoryKind::Header, doc: again });
        parts.sections.get_mut(&id).unwrap().headers.insert("default".into(), "new".into());
        let last = save(&third, third.1.body.clone(), parts);
        assert_whole(&last);
        assert_eq!(objects(&last), objects(&original), "{name}");
    }
}

/// The relationships of a story, by id: `(kind, target)`.
fn rels_of(bytes: &[u8], story: &str) -> std::collections::BTreeMap<String, (String, String)> {
    let text = part(bytes, &format!("word/_rels/{story}.xml.rels"));
    let value = |rel: &str, name: &str| rel.split(&format!("{name}=\"")).nth(1).unwrap().split('"').next().unwrap().to_string();
    let rels = text.split("<Relationship ").skip(1);
    rels.map(|r| (value(r, "Id"), (value(r, "Type").rsplit('/').next().unwrap().to_string(), value(r, "Target")))).collect()
}

#[test]
fn a_pasted_diagram_that_is_repeated_keeps_its_drawing() {
    let source = corpus_file("36");
    let mut target = docx::new_blank().unwrap();
    let mut body = brought(&source.0, &mut target.0, &source.1.body);
    body.content.iter_mut().for_each(|b| drop(b.attrs.remove("sectionId")));
    let once = objects(&save(&target, body.clone(), target.1.parts.clone()));
    body.content.extend_from_within(..);
    let out = save(&target, body, target.1.parts.clone());
    assert_eq!(objects(&out).len(), once.len() * 2);
    let rels = rels_of(&out, "document");
    let mut drawings = Vec::new();
    for data in used(&out, "document", "r:dm") {
        let xml = part(&out, &format!("word/{data}"));
        let (kind, target) = &rels[xml.split(" relId=\"").nth(1).unwrap().split('"').next().unwrap()];
        assert_eq!(kind, "diagramDrawing");
        drawings.push(target.clone());
    }
    let all = drawings.len();
    drawings.sort();
    drawings.dedup();
    assert_eq!((drawings.len(), all), (4, 4));
}

#[test]
fn a_story_does_not_name_the_objects_of_another() {
    for name in ["36", "37"] {
        let source = corpus_file(name);
        let mut target = docx::new_blank().unwrap();
        let mut body = brought(&source.0, &mut target.0, &source.1.body);
        body.content.iter_mut().for_each(|b| drop(b.attrs.remove("sectionId")));
        let mut parts = target.1.parts.clone();
        let id = parts.final_section_id.clone();
        parts.stories.insert("new".into(), Story { kind: StoryKind::Header, doc: body.clone() });
        parts.sections.get_mut(&id).unwrap().headers.insert("default".into(), "new".into());
        let out = save(&target, body, parts);
        assert_whole(&out);
        for story in ["document", "header1"] {
            let text = part(&out, &format!("word/{story}.xml"));
            for (id, (kind, target)) in rels_of(&out, story) {
                // The data of a diagram names its drawing, and the document has what is not named, as the styles.
                if kind.starts_with("chart") || (kind.starts_with("diagram") && kind != "diagramDrawing") {
                    assert!(text.contains(&format!("\"{id}\"")), "{name}: {story} does not use {target}");
                }
            }
        }
    }
}

#[test]
fn an_object_is_not_taken_for_the_one_in_its_place() {
    // Both files call their chart rId8 or rId4, and the names of the parts are the same too.
    let (source, mut target) = (corpus_file("51"), corpus_file("37"));
    let mut body = target.1.body.clone();
    let mut chart = brought(&source.0, &mut target.0, &source.1.body);
    chart.content.retain(|b| b.content.iter().any(|n| n.str("label") == Some("chart")));
    assert_eq!(chart.content.len(), 1);
    // As if the kept piece were written the same in both.
    let own = target.1.body.content.iter().flat_map(|b| &b.content).find(|n| n.str("label") == Some("chart")).unwrap().clone();
    let link = chart.content[0]
        .content
        .iter()
        .find(|n| n.str("label") == Some("chart"))
        .unwrap()
        .attr("links")
        .unwrap()
        .as_object()
        .unwrap()
        .values()
        .next()
        .unwrap()
        .clone();
    let rel = own.attr("links").unwrap().as_object().unwrap().keys().next().unwrap().clone();
    let mut twin = own.clone();
    twin.attrs.insert("links".into(), json!({ rel: link }));
    let mut line = Node::new("paragraph");
    line.content.push(twin);
    body.content.push(line);
    let out = save(&target, body, target.1.parts.clone());
    assert_whole(&out);
    let charts = used(&out, "document", "r:id");
    let last = part(&out, &format!("word/{}", charts.iter().filter(|c| c.contains("chart")).next_back().unwrap()));
    let whole = std::fs::read(corpus().into_iter().find(|p| p.file_name().unwrap().to_string_lossy().starts_with("51")).unwrap()).unwrap();
    assert_eq!(last, part(&whole, "word/charts/chart1.xml"));
}

#[test]
fn what_a_picture_or_a_shape_keeps_goes_with_it() {
    let link = "<a:hlinkClick xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" r:id=\"rId2\"/>";
    let a = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"";
    let picture = format!("<w:p><w:r><w:drawing xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\" xmlns:wps=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\"><wp:inline><wp:extent cx=\"9\" cy=\"9\"/><wp:docPr id=\"1\" name=\"a\">{link}</wp:docPr><a:graphic {a}><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic><pic:blipFill><a:blip r:embed=\"rId1\"/></pic:blipFill><pic:spPr><a:ln w=\"77\"/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>");
    let shape = format!("<w:p><w:r><w:drawing xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\" xmlns:wps=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\"><wp:inline><wp:extent cx=\"9\" cy=\"9\"/><wp:docPr id=\"2\" name=\"b\"/><a:graphic {a}><a:graphicData uri=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\"><wps:wsp><wps:spPr><a:prstGeom prst=\"rect\"/><a:blipFill><a:blip r:embed=\"rId1\"/></a:blipFill></wps:spPr><wps:txbx><w:txbxContent><w:p><w:r><w:object><o:OLEObject xmlns:o=\"urn:schemas-microsoft-com:office:office\" r:id=\"rId3\"/></w:object></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>");
    let mut files = unzip(&package(
        &(picture + &shape),
        &[("image", "media/a.png", "PNG"), ("hyperlink", "b.xml", ""), ("oleObject", "embeddings/a.bin", "data")],
    ));
    files.insert("word/media/a.png".into(), PNG.to_vec());
    let rels = String::from_utf8(files["word/_rels/document.xml.rels"].clone()).unwrap();
    files.insert(
        "word/_rels/document.xml.rels".into(),
        rels.replace("Target=\"b.xml\"", "Target=\"https://a.b/\" TargetMode=\"External\"").into_bytes(),
    );
    let source = docx::open(zip_files(&files)).unwrap();
    let mut target = docx::new_blank().unwrap();
    let body = brought(&source.0, &mut target.0, &source.1.body);
    let out = save(&target, body, target.1.parts.clone());
    let document = part(&out, "word/document.xml");
    assert!(document.contains("<a:ln w=\"77\"/>") && document.contains("<a:blipFill") && document.contains("OLEObject"), "{document}");
    assert_eq!(used(&out, "document", "r:embed"), vec!["media/a1.png"; 2]);
    assert_eq!(used(&out, "document", "r:id"), ["https://a.b/", "embeddings/a1.bin"]);
}

#[test]
fn objects_change_dialect_with_the_document() {
    let chart = "<c:chartSpace xmlns:c=\"http://purl.oclc.org/ooxml/drawingml/chart\"/>";
    let x = "<w:p><w:r><w:drawing xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\" xmlns:wps=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\"><wp:inline><wp:extent cx=\"9\" cy=\"9\"/><wp:docPr id=\"1\" name=\"a\"/><a:graphic xmlns:a=\"http://purl.oclc.org/ooxml/drawingml/main\"><a:graphicData uri=\"http://purl.oclc.org/ooxml/drawingml/chart\"><c:chart xmlns:c=\"http://purl.oclc.org/ooxml/drawingml/chart\" r:id=\"rId1\"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>";
    let mut files = unzip(&package(x, &[("chart", "charts/chart1.xml", chart)]));
    for name in ["_rels/.rels", "word/_rels/document.xml.rels", "[Content_Types].xml"] {
        let text = String::from_utf8(files[name].clone()).unwrap();
        let text = text.replace(
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/",
            "http://purl.oclc.org/ooxml/officeDocument/relationships/",
        );
        files.insert(name.into(), text.replace("</Types>", "<Override PartName=\"/word/charts/chart1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawingml.chart+xml\"/></Types>").into_bytes());
    }
    let source = docx::open(zip_files(&files)).unwrap();
    let mut target = docx::new_blank().unwrap();
    let body = brought(&source.0, &mut target.0, &source.1.body);
    let out = save(&target, body, target.1.parts.clone());
    assert!(part(&out, "word/charts/chart1.xml").contains("http://schemas.openxmlformats.org/drawingml/2006/chart"));
    for name in ["word/document.xml", "word/_rels/document.xml.rels"] {
        assert!(!part(&out, name).contains("purl.oclc.org"), "{name}");
    }
}

#[test]
fn codes_of_deleted_fields() {
    let field = "<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> REF a </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>one</w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r>";
    let simple = "<w:fldSimple w:instr=\" DATE \" w:fldLock=\"1\"><w:r><w:t>today</w:t></w:r></w:fldSimple>";
    let o = open(&format!("<w:p>{field}{simple}</w:p>"), &[]);
    let mark = Mark { kind: "deletion".into(), attrs: json!({"id": "9", "author": "A"}).as_object().unwrap().clone() };
    fn each(n: &mut Node, f: &dyn Fn(&mut Node)) {
        n.content.iter_mut().for_each(|c| each(c, f));
        if n.kind != "paragraph" && n.kind != "doc" {
            f(n);
        }
    }
    let mut body = o.1.body.clone();
    assert_eq!(body.content[0].content[1].attr("locked"), Some(&json!(true)));
    each(&mut body, &|n| n.marks.push(mark.clone()));
    let bytes = save(&o, body, o.1.parts.clone());
    let out = part(&bytes, "word/document.xml");
    assert!(!out.contains("<w:instrText") && !out.contains("<w:t>") && !out.contains("fldSimple"), "{out}");
    assert!(out.matches("<w:delInstrText").count() == 2 && out.contains("w:fldLock=\"true\""), "{out}");
    // Rejected: the plain names again.
    let o = docx::open(bytes).unwrap();
    let mut body = o.1.body.clone();
    each(&mut body, &|n| n.marks.clear());
    let out = document(&o, body);
    assert!(out.matches("<w:instrText").count() == 2 && !out.contains("w:del"), "{out}");
}

#[test]
fn a_new_section_takes_what_the_model_does_not_know() {
    let rest = "<w:pgBorders w:offsetFrom=\"page\"><w:top w:val=\"single\" w:sz=\"4\" w:space=\"24\" w:color=\"auto\"/></w:pgBorders><w:lnNumType w:countBy=\"5\"/>";
    let notes = "<w:footnotePr><w:numFmt w:val=\"upperRoman\"/><w:numRestart w:val=\"eachSect\"/></w:footnotePr>";
    let o = open(&format!("<w:p/><w:p/><w:sectPr>{notes}<w:pgSz w:w=\"11906\" w:h=\"16838\" w:code=\"9\"/><w:pgMar w:top=\"1\" w:right=\"2\" w:bottom=\"3\" w:left=\"4\" w:header=\"5\" w:footer=\"6\" w:gutter=\"0\"/>{rest}<w:cols w:space=\"708\"/></w:sectPr>"), &[]);
    let mut parts = o.1.parts.clone();
    let last = parts.sections[&parts.final_section_id].clone();
    assert!(last.raw.as_ref().unwrap().contains("pgBorders") && !last.raw.as_ref().unwrap().contains("pgMar"));
    assert_eq!(last.footnotes.as_ref().unwrap().restart.as_deref(), Some("eachSect"));
    let mut cut = Section { id: "cut".into(), ..last };
    cut.margins.top = 1440;
    cut.endnotes = Some(NoteNumbering { start: Some(3), ..NoteNumbering::default() });
    parts.sections.insert("cut".into(), cut);
    let mut body = o.1.body.clone();
    body.content[0].set("sectionId", "cut");
    let out = part(&save(&o, body, parts), "word/document.xml");
    let first = &out[..out.find("</w:sectPr>").unwrap()];
    assert!(first.contains(rest) && first.contains(notes) && first.contains("w:code=\"9\"") && first.contains("w:top=\"1440\""), "{out}");
    assert!(first.contains("</w:footnotePr><w:endnotePr><w:numStart w:val=\"3\"/></w:endnotePr><w:type"), "{out}");
    assert_eq!(out.matches(rest).count(), 2, "{out}");
}

#[test]
fn page_borders_that_nobody_draws_are_told() {
    let kinds = |style: &str| {
        let border = format!(
            "<w:pgBorders w:offsetFrom=\"page\"><w:top w:val=\"single\" w:sz=\"4\"/><w:left w:val=\"{style}\" w:sz=\"20\"/></w:pgBorders>"
        );
        open(&format!("<w:p/><w:sectPr>{border}<w:lnNumType w:countBy=\"5\"/></w:sectPr>"), &[])
            .1
            .preserved
            .into_iter()
            .map(|f| (f.kind, f.count))
            .collect::<Vec<_>>()
    };
    assert_eq!(kinds("apples"), [("pageBorder".to_string(), 1)]);
    for line in ["double", "thinThickSmallGap", "dashSmallGap", "wave", "nil"] {
        assert_eq!(kinds(line), [], "{line}");
    }
    let settings = |xml: &str| format!("<w:settings xmlns:w=\"{W}\">{xml}</w:settings>");
    let read = |xml: &str| open("<w:p/>", &[("settings", "settings.xml", &settings(xml))]).1.parts.settings;
    let around = read("<w:bordersDoNotSurroundHeader/>");
    assert!(around.borders_skip_header && !around.borders_skip_footer);
    assert!(!read("").borders_skip_header);
}

#[test]
fn numbering_of_notes_in_the_settings() {
    let settings = format!("<w:settings xmlns:w=\"{W}\"><w:footnotePr><w:footnote w:id=\"-1\"/></w:footnotePr><w:compat/></w:settings>");
    let o = open("<w:p/>", &[("settings", "settings.xml", &settings)]);
    let mut parts = o.1.parts.clone();
    assert_eq!(parts.settings.footnotes, None);
    parts.settings.footnotes = Some(NoteNumbering { restart: Some("eachPage".into()), ..NoteNumbering::default() });
    parts.settings.endnotes = Some(NoteNumbering { position: Some("sectEnd".into()), ..NoteNumbering::default() });
    let out = part(&save(&o, o.1.body.clone(), parts), "word/settings.xml");
    assert!(out.contains("<w:footnotePr><w:numRestart w:val=\"eachPage\"/><w:footnote w:id=\"-1\"/></w:footnotePr><w:endnotePr><w:pos w:val=\"sectEnd\"/></w:endnotePr><w:compat/>"), "{out}");
}

#[test]
fn a_new_note_with_its_own_mark_has_no_number() {
    let o = open("<w:p><w:r><w:t>a</w:t></w:r></w:p>", &[]);
    let mut parts = o.1.parts.clone();
    let mut body = o.1.body.clone();
    for (id, mark) in [("1", json!("*")), ("2", json!(null))] {
        let note = json!([{"type": "doc", "content": [p(&format!("* note {id}"))]}]);
        parts.footnotes.insert(id.into(), blocks(note).remove(0));
        body.content[0].content.extend(blocks(json!([{"type": "footnoteRef", "attrs": {"noteId": id, "customMark": mark}}])));
    }
    let out = part(&save(&o, body, parts), "word/footnotes.xml");
    let note = |n: &str| out.split("<w:footnote ").find(|x| x.contains(&format!("note {n}"))).unwrap().to_string();
    assert!(!note("1").contains("footnoteRef") && note("2").contains("footnoteRef"), "{out}");
}

#[test]
fn a_comment_brings_no_notes() {
    let o = open("<w:p><w:r><w:t>a</w:t></w:r></w:p>", &[]);
    let mut parts = o.1.parts.clone();
    let doc = blocks(json!([{"type": "doc", "content": [p("why")]}])).remove(0);
    parts.comments.insert("1".into(), Comment { id: "1".into(), author: "A".into(), doc, ..Comment::default() });
    let mut body = o.1.body.clone();
    body.content[0].content[0].marks.push(Mark { kind: "comment".into(), attrs: json!({"id": "1"}).as_object().unwrap().clone() });
    let names = unzip(&save(&o, body, parts));
    assert!(names.contains_key("word/comments.xml") && !names.keys().any(|n| n.contains("notes")), "{:?}", names.keys());
}

#[test]
fn the_language_is_that_of_the_text() {
    let settings = format!("<w:settings xmlns:w=\"{W}\"><w:themeFontLang w:val=\"es-ES\"/></w:settings>");
    let sheet = |lang: &str| {
        format!("<w:styles xmlns:w=\"{W}\"><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:rPr><w:sz w:val=\"20\"/>{lang}</w:rPr></w:style></w:styles>")
    };
    let language = |o: &Opened| o.1.parts.settings.language.clone().unwrap();
    let open = |lang: &str| open("<w:p/>", &[("settings", "settings.xml", &settings), ("styles", "styles.xml", &sheet(lang))]);
    assert_eq!(language(&open("")), "es-ES");
    let o = open("<w:lang w:val=\"en-GB\"/>");
    assert_eq!(language(&o), "en-GB");
    let mut parts = o.1.parts.clone();
    parts.settings.language = Some("fr-FR".into());
    assert_eq!(language(&docx::open(save(&o, o.1.body.clone(), parts)).unwrap()), "fr-FR");
}

#[test]
fn a_list_gets_the_levels_its_definition_lacks() {
    let numbering = format!("<w:numbering xmlns:w=\"{W}\"><w:abstractNum w:abstractNumId=\"3\"><w:nsid w:val=\"00000001\"/><w:multiLevelType w:val=\"singleLevel\"/><w:tmpl w:val=\"00000002\"/><w:lvl w:ilvl=\"0\" w:tplc=\"1\"><w:start w:val=\"1\"/><w:numFmt w:val=\"decimal\"/><w:lvlText w:val=\"%1)\"/><w:lvlJc w:val=\"left\"/></w:lvl></w:abstractNum><w:num w:numId=\"5\"><w:abstractNumId w:val=\"3\"/></w:num></w:numbering>");
    let o = open("<w:p/>", &[("numbering", "numbering.xml", &numbering)]);
    let mut parts = o.1.parts.clone();
    let list = parts.numbering.lists.get_mut("5").unwrap();
    let mut level = list.levels[0].clone();
    level.text = "%2)".into();
    level.format = "lowerLetter".into();
    list.levels.push(level);
    // A new list over the same definition finds the level there.
    let mut other = list.clone();
    other.levels[0].start_override = Some(1);
    parts.numbering.lists.insert("restarted".into(), other);
    let bytes = save(&o, o.1.body.clone(), parts.clone());
    let out = part(&bytes, "word/numbering.xml");
    let definition = &out[..out.find("</w:abstractNum>").unwrap()];
    assert!(
        definition.contains("<w:multiLevelType w:val=\"hybridMultilevel\"/><w:tmpl w:val=\"00000002\"/><w:lvl w:ilvl=\"0\" w:tplc=\"1\">"),
        "{out}"
    );
    assert!(definition.ends_with("<w:lvl w:ilvl=\"1\"><w:start w:val=\"1\"/><w:numFmt w:val=\"lowerLetter\"/><w:lvlText w:val=\"%2)\"/><w:lvlJc w:val=\"left\"/></w:lvl>"), "{out}");
    assert!(out.matches("<w:lvl ").count() == 2 && out.matches("<w:lvlOverride").count() == 1, "{out}");
    let again = docx::open(bytes).unwrap().1.parts.numbering;
    assert_eq!(again.lists["5"].levels, parts.numbering.lists["5"].levels);
}

#[test]
fn controls_stay_around_the_rows_and_cells_of_a_changed_table() {
    let sdt = |id: u32, x: &str| {
        format!("<w:sdt><w:sdtPr><w:alias w:val=\"c{id}\"/><w:id w:val=\"{id}\"/></w:sdtPr><w:sdtContent>{x}</w:sdtContent></w:sdt>")
    };
    let cell = |t: &str| format!("<w:tc><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>");
    let row = |x: &str| format!("<w:tr>{x}</w:tr>");
    let x = format!(
        "<w:tbl><w:tblGrid><w:gridCol w:w=\"100\"/><w:gridCol w:w=\"100\"/><w:tblGridChange w:id=\"7\"><w:tblGrid><w:gridCol w:w=\"50\"/></w:tblGrid></w:tblGridChange></w:tblGrid>{}{}</w:tbl><w:p/>",
        sdt(1, &format!("{}{}", sdt(2, &row(&format!("{}{}", cell("a"), cell("b")))), row(&format!("{}{}", cell("c"), cell("d"))))),
        row(&format!("{}{}", cell("e"), sdt(3, &cell("f"))))
    );
    let o = open(&x, &[]);
    let table = &o.1.body.content[0];
    let count = |n: &Node| n.attr("controls").and_then(Value::as_array).map_or(0, Vec::len);
    assert_eq!(table.content.iter().map(count).collect::<Vec<_>>(), [2, 1, 0]);
    assert_eq!(count(&table.content[2].content[1]), 1);
    // The same table around one more row of the outer control.
    let mut body = o.1.body.clone();
    let mut fresh = body.content[0].content[1].clone();
    fresh.content[0].content = blocks(json!([p("new")]));
    body.content[0].content.insert(2, fresh.clone());
    let out = document(&o, body.clone());
    let texts = |x: &str| x.split("<w:t>").skip(1).map(|t| t.split('<').next().unwrap().to_string()).collect::<Vec<_>>();
    let at = |needle: &str| out.find(needle).unwrap_or_else(|| panic!("{needle} in {out}"));
    assert_eq!(texts(&out), ["a", "b", "c", "d", "new", "d", "e", "f"]);
    assert_eq!(out.matches("<w:sdt>").count(), 3, "{out}");
    assert!(at("c1") < at("c2") && at("new") < at("</w:sdtContent></w:sdt><w:tr><w:tc><w:p><w:r><w:t>e<"), "{out}");
    assert!(out.contains("<w:tblGridChange w:id=\"7\">"), "{out}");
    // A row without them in the middle divides the control in two.
    fresh.attrs.remove("controls");
    body.content[0].content[2] = o.1.body.content[0].content[1].clone();
    body.content[0].content[1] = fresh;
    body.content[0].attrs.insert("rawTblGridChange".into(), Value::Null);
    let out = document(&o, body);
    assert_eq!(out.matches("<w:alias w:val=\"c1\"/>").count(), 2, "{out}");
    assert!(out.matches("<w:id w:val=\"1\"/>").count() == 1 && !out.contains("tblGridChange"), "{out}");
}

#[test]
fn an_image_the_package_lacks_is_an_error() {
    let mut o = docx::new_blank().unwrap();
    let image =
        |id: &str| json!({"type": "paragraph", "content": [{"type": "image", "attrs": {"mediaId": id, "width": 100, "height": 100}}]});
    let with = |v: Value| -> Node { serde_json::from_value(json!({"type": "doc", "content": [v]})).unwrap() };
    let lost = Err(docx::Error::MissingMedia("word/media/image9.png".into()));
    let bad = image("word/media/image9.png");
    assert_eq!(o.0.save(with(bad.clone()), o.1.parts.clone()), lost);
    // Also inside a shape, a header, a note or a comment.
    let story = |v: &Value| -> Node { serde_json::from_value(json!({"type": "doc", "content": [v]})).unwrap() };
    let shape = json!({"type": "paragraph", "content": [{"type": "shape", "attrs": {"geometry": "rect", "width": 9, "height": 9, "textDoc": story(&bad)}}]});
    assert_eq!(o.0.save(with(shape), o.1.parts.clone()), lost);
    let mut parts = o.1.parts.clone();
    parts.stories.insert("new".into(), Story { kind: StoryKind::Header, doc: story(&bad) });
    let id = parts.final_section_id.clone();
    parts.sections.get_mut(&id).unwrap().headers.insert("default".into(), "new".into());
    assert_eq!(o.0.save(with(p("a")), parts), lost);
    let mut parts = o.1.parts.clone();
    parts.footnotes.insert("n1".into(), story(&bad));
    let note = json!({"type": "paragraph", "content": [{"type": "footnoteRef", "attrs": {"id": "n1"}}]});
    assert_eq!(o.0.save(with(note), parts), lost);
    let good = image(&with_media(&mut o.0));
    save(&o, with(good), o.1.parts.clone());

    // A file that came without one of its images can still be edited and saved.
    let file = corpus_file("17-");
    let bytes = file.0.save(file.1.body.clone(), file.1.parts.clone()).unwrap();
    let mut files = unzip(&bytes);
    let gone = files.keys().find(|n| n.contains("media/")).unwrap().clone();
    files.remove(&gone);
    let o = docx::open(zip_bytes(&files)).unwrap();
    let mut body = o.1.body.clone();
    body.content.push(Node::new("paragraph"));
    save(&o, body, o.1.parts.clone());
}

fn with_media(session: &mut docx::Session) -> String {
    session.add_media(PNG.to_vec()).unwrap().id
}

fn zip_bytes(files: &std::collections::BTreeMap<String, Vec<u8>>) -> Vec<u8> {
    use std::io::Write;
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, data) in files {
        out.start_file(name.as_str(), zip::write::SimpleFileOptions::default()).unwrap();
        out.write_all(data).unwrap();
    }
    out.finish().unwrap().into_inner()
}

/// Relationships as `(part, kind, target)`, after checking that each one leads somewhere.
fn relationships(files: &std::collections::BTreeMap<String, Vec<u8>>) -> Vec<(String, String, String)> {
    let mut all = Vec::new();
    for (name, data) in files.iter().filter(|(n, _)| n.ends_with(".rels")) {
        let text = String::from_utf8_lossy(data);
        let (folder, file) = name.split_once("_rels/").unwrap();
        for rel in text.split("Relationship ").skip(1) {
            let get = |a: &str| {
                rel.split(&format!(" {a}=\"")).nth(1).or(rel.strip_prefix(&format!("{a}=\""))).map(|v| v.split('"').next().unwrap())
            };
            let target = get("Target").unwrap().to_string();
            let kind = get("Type").unwrap().rsplit('/').next().unwrap().to_string();
            all.push((format!("{folder}{}", file.trim_end_matches(".rels")), kind, target));
        }
    }
    all
}

#[test]
fn what_is_deleted_leaves_the_file() {
    each_file(|_, bytes| {
        let before = unzip(&bytes);
        let o = docx::open(bytes).map_err(|e| e.to_string())?;
        let mut body = o.1.body.clone();
        body.content = blocks(json!([p("nothing")]));
        let mut parts = o.1.parts.clone();
        for list in [&mut parts.footnotes, &mut parts.endnotes] {
            list.clear();
        }
        parts.comments.clear();
        parts.stories.clear();
        for section in parts.sections.values_mut() {
            section.headers.clear();
            section.footers.clear();
        }
        let out = o.0.save(body, parts).map_err(|e| e.to_string())?;
        keep(&out);
        docx::open(out.clone()).map_err(|e| e.to_string())?;
        let after = unzip(&out);
        let content = ["media/", "charts/", "diagrams/", "embeddings/", "header", "footer", "ink/"];
        let left: Vec<&String> = after.keys().filter(|n| n.starts_with("word/") && content.iter().any(|c| n.contains(c))).collect();
        // Bullets with a picture are of the list, and pictures of the theme are of the theme.
        let owners = relationships(&after);
        let owned = |n: &str| {
            let file = n.rsplit('/').next().unwrap();
            owners.iter().any(|(part, _, target)| target.ends_with(file) && !part.ends_with("document.xml"))
        };
        let left: Vec<&String> = left.into_iter().filter(|n| !owned(n)).collect();
        if !left.is_empty() {
            return Err(format!("left: {left:?}"));
        }
        if let Some(link) = owners.iter().find(|(_, kind, _)| kind == "hyperlink") {
            return Err(format!("left: {link:?}"));
        }
        let types = String::from_utf8_lossy(&after["[Content_Types].xml"]).into_owned();
        for gone in before.keys().filter(|n| !after.contains_key(*n)) {
            if types.contains(&format!("\"/{gone}\"")) {
                return Err(format!("type of {gone}"));
            }
        }
        Ok(())
    });
}

/// Deletes one top block after another: nothing that is still used may leave.
#[test]
fn what_stays_keeps_its_parts() {
    each_file(|name, bytes| {
        let o = docx::open(bytes).map_err(|e| e.to_string())?;
        let step = (o.1.body.content.len() / 6).max(1);
        for skip in (0..o.1.body.content.len()).step_by(step) {
            let mut body = o.1.body.clone();
            body.content.remove(skip);
            let mut expected = body.clone();
            let out = o.0.save(body, o.1.parts.clone()).map_err(|e| e.to_string())?;
            if skip == step {
                keep(&out);
            }
            let after = unzip(&out);
            let (_, again) = docx::open(out).map_err(|e| e.to_string())?;
            let media = |n: &Node| {
                fn walk(n: &Node, out: &mut Vec<String>) {
                    out.extend(n.str("mediaId").map(str::to_string));
                    n.content.iter().for_each(|c| walk(c, out));
                }
                let mut all = Vec::new();
                walk(n, &mut all);
                all
            };
            expected.content.retain(|n| n.kind != "sectionBreak");
            for m in media(&again.body) {
                if !after.contains_key(&m) && unzip_has(name, &m) {
                    return Err(format!("without block {skip}, {m} is missing"));
                }
            }
            if media(&again.body) != media(&expected) {
                return Err(format!("without block {skip}, other images"));
            }
            for (part, kind, target) in relationships(&after) {
                let file = target.rsplit('/').next().unwrap().to_ascii_lowercase();
                let is_part = !target.contains(':') && !target.contains('#') && kind != "hyperlink" && kind != "attachedTemplate";
                if is_part && !after.keys().any(|k| k.to_ascii_lowercase().ends_with(&file)) {
                    return Err(format!("without block {skip}, {part} points to {target}"));
                }
            }
            // Every relationship named in the text exists.
            let rels = String::from_utf8_lossy(&after["word/_rels/document.xml.rels"]).into_owned();
            let text = String::from_utf8_lossy(&after["word/document.xml"]).into_owned();
            for name in ["r:id", "r:embed", "r:link", "r:dm", "r:pict"] {
                for id in text.split(&format!(" {name}=\"")).skip(1).map(|t| t.split('"').next().unwrap()) {
                    if !id.is_empty() && !rels.contains(&format!("\"{id}\"")) {
                        return Err(format!("without block {skip}, no relationship {id}"));
                    }
                }
            }
        }
        Ok(())
    });
}

fn unzip_has(name: &str, part: &str) -> bool {
    let path = corpus().into_iter().find(|f| f.file_stem().is_some_and(|n| n.to_string_lossy() == name)).unwrap();
    unzip(&std::fs::read(path).unwrap()).contains_key(part)
}

/// The `xml` and the `links` of the objects that the model keeps without editing them.
fn kept(o: &Opened) -> Vec<(String, Value)> {
    fn look(v: &Value, out: &mut Vec<(String, Value)>) {
        if let Some(xml) = v.pointer("/attrs/xml").or(v.pointer("/attrs/raw")).and_then(Value::as_str).filter(|x| ["<w:drawing", "<w:object"].iter().any(|t| x.contains(t))) {
            out.push((xml.into(), v.pointer("/attrs/links").cloned().unwrap_or_default()));
            return;
        }
        match v {
            Value::Object(o) => o.values().for_each(|v| look(v, out)),
            Value::Array(a) => a.iter().for_each(|v| look(v, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    look(&serde_json::to_value(&o.1.body).unwrap(), &mut out);
    out
}

#[test]
fn charts_are_drawn_with_their_text() {
    let o = corpus_file("37");
    let found = kept(&o);
    assert_eq!(found.len(), 2);
    let draw = |prefix: &str| {
        let session = o.0.objects();
        found.iter().enumerate().map(|(i, (xml, links))| session.draw(xml, Some(links), &format!("{prefix}{i}")).unwrap()).collect::<Vec<_>>()
    };
    let drawn = draw("a");
    for text in ["Ventas por zona", "Norte", "140", "2025"] {
        assert!(drawn[0].html.contains(&format!(">{text}</text>")), "{text}");
    }
    assert!(drawn.iter().all(|o| o.width > 100.0 && o.height > 100.0 && o.lacks.objects.is_empty()));
    // The same every time, and nothing in common with the ids of another object.
    assert_eq!(drawn, draw("a"));
    let ids = |html: &str| html.split(" id=\"").skip(1).map(|p| p.split('"').next().unwrap().to_string()).collect::<Vec<_>>();
    assert!(!ids(&drawn[0].html).is_empty());
    assert!(ids(&drawn[0].html).iter().all(|i| i.starts_with("a0-")));
}

#[test]
fn an_object_that_cannot_be_read_is_not_drawn() {
    let o = corpus_file("37");
    let session = o.0.objects();
    let (xml, links) = kept(&o).remove(0);
    assert!(session.draw(&xml, None, "a").is_none());
    assert!(session.draw(&xml, Some(&serde_json::json!({})), "a").is_none());
    assert!(session.draw(&xml[..xml.len() / 2], Some(&links), "a").is_none());
    assert!(session.draw("", Some(&links), "a").is_none());
    let lost = xml.replace("cx=\"", "cx=\"-");
    session.draw(&lost, Some(&links), "a");
}

/// A group in a canvas with a box of Word text, which says `body` and is filled with `fill`.
fn canvas_with_text(fill: &str, body: &str, text: &str) -> String {
    let frame = r#"<a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="635000"/></a:xfrm>"#;
    let own = r#"<a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm><a:prstGeom prst="rect"/>"#;
    format!(
        r#"<w:drawing xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"><wp:inline><wp:extent cx="1270000" cy="635000"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"><wpc:wpc><wpg:wgp><wpg:grpSpPr>{frame}</wpg:grpSpPr><wps:wsp><wps:spPr>{own}<a:solidFill><a:srgbClr val="{fill}"/></a:solidFill></wps:spPr><wps:txbx><w:txbxContent>{text}</w:txbxContent></wps:txbx><wps:bodyPr {body}</wps:bodyPr></wps:wsp></wpg:wgp></wpc:wpc></a:graphicData></a:graphic></wp:inline></w:drawing>"#
    )
}

#[test]
fn text_in_a_group_of_a_canvas_is_drawn_as_word_does() {
    let o = corpus_file("35");
    let session = o.0.objects();
    let draw = |fill: &str, body: &str| {
        let xml = canvas_with_text(fill, body, "<w:p><w:r><w:t>Plain</w:t></w:r></w:p><w:p><w:r><w:rPr><w:color w:val=\"FF0000\"/></w:rPr><w:t>Red</w:t></w:r></w:p>");
        session.draw(&xml, None, "a").unwrap().html
    };
    let color = |html: &str, text: &str| {
        let before = &html[..html.find(&format!(">{text}</span>")).unwrap()];
        before.rsplit("color:").next().unwrap().split(';').next().unwrap().to_string()
    };
    // Without a color it is black, or white over what is dark.
    let light = draw("DDDDDD", r#"anchor="b"><a:noAutofit/>"#);
    let dark = draw("1F3864", r#"anchor="b"><a:noAutofit/>"#);
    assert_eq!((color(&light, "Plain"), color(&dark, "Plain")), ("#000000".into(), "#ffffff".into()));
    assert_eq!((color(&light, "Red"), color(&dark, "Red")), ("#ff0000".into(), "#ff0000".into()));
    // What does not fit begins at the top, and goes no further than the margin unless the shape grows.
    assert!(light.contains("justify-content:safe flex-end"));
    assert!(!draw("DDDDDD", r#"anchor="b"><a:spAutoFit/>"#).contains("clip-path:inset(-999px"));
}

#[test]
fn fields_in_a_drawing_say_what_they_are() {
    let o = corpus_file("35");
    let mark = |kind: &str| format!("<w:r><w:fldChar w:fldCharType=\"{kind}\"/></w:r>");
    let code = |text: &str| format!("<w:r><w:instrText xml:space=\"preserve\">{text}</w:instrText></w:r>");
    let run = |text: &str| format!("<w:r><w:rPr><w:b/></w:rPr><w:t>{text}</w:t></w:r>");
    let (begin, then, end) = (mark("begin"), mark("separate"), mark("end"));
    let text = [
        // In several runs, with its instruction in two.
        format!("{begin}{}{}{then}{}{}{end}", code(" PAGE  \\* "), code("roman "), run("x"), run("ii")),
        format!("<w:fldSimple w:instr=\" DOCPROPERTY &quot;Client&quot; \">{}</w:fldSimple>", run("Someone")),
        // Never brought up to date by Word.
        format!("{begin}{}{end}", code("NUMPAGES")),
        // One inside the instruction of another is not seen.
        format!("{begin}{}{begin}{}{then}{}{end}{}{then}{}{end}", code("IF "), code("PAGE"), run("7"), code(" = 1 a b"), run("shown")),
        format!("{begin}{}{then}{}{end}", code("REF a"), run("other")),
    ];
    let text: String = text.iter().map(|p| format!("<w:p>{p}</w:p>")).collect();
    let html = o.0.objects().draw(&canvas_with_text("DDDDDD", "><a:noAutofit/>", &text), None, "a").unwrap().html;
    let fields: Vec<(&str, &str)> = html.split(" data-field=\"").skip(1).map(|p| (p.split('"').next().unwrap(), p.split_once('>').unwrap().1.split('<').next().unwrap())).collect();
    assert_eq!(fields, [("PAGE \\* roman", "xii"), ("DOCPROPERTY &quot;Client&quot;", "Someone"), ("NUMPAGES", "")]);
    assert!(html.contains(">shown</span>") && html.contains(">other</span>") && !html.contains(">7</span>"));
}

/// An old object, with its text in quotes as Word writes it.
fn pict(content: &str) -> String {
    format!(
        r#"<w:pict xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">{content}</w:pict>"#
    )
}

#[test]
fn old_objects_are_drawn() {
    let o = corpus_file("35");
    let session = o.0.objects();
    let draw = |content: &str| session.draw(&pict(content), None, "a").unwrap();

    let text = "<v:textbox inset=\"0,0,0,0\"><w:txbxContent><w:p><w:r><w:t>Old box</w:t></w:r></w:p></w:txbxContent></v:textbox>";
    let turned = draw(&format!("<v:rect style=\"width:150pt;height:60pt;rotation:20\" fillcolor=\"#1f3864\">{text}</v:rect>"));
    assert_eq!((turned.width.round(), turned.height.round()), (200.0, 80.0));
    assert!(turned.html.contains(">Old box</span>") && turned.html.contains("#1f3864") && turned.html.contains("color:#ffffff"));
    // The shape turns, and its text does not.
    assert!(turned.html.contains("rotate(20.000deg)") && turned.html.contains("rotate(-20.000deg)"));

    // What is in a group is measured with the numbers of the group.
    let group = draw(&format!("<v:group style=\"width:100pt;height:50pt\" coordorigin=\"1000,0\" coordsize=\"1000,500\"><v:oval style=\"position:absolute;left:1500;top:250;width:500;height:250\">{text}</v:oval></v:group>"));
    assert!(group.html.contains("left:66.67px;top:33.33px;width:66.67px;height:33.33px"), "{}", group.html);

    // Letters are drawn, and said to whoever cannot see them.
    let mark = draw("<v:shape style=\"width:300pt;height:60pt\" path=\"m,l21600,m,21600l21600,21600e\" coordsize=\"21600,21600\" fillcolor=\"silver\" stroked=\"f\"><v:textpath on=\"t\" fitshape=\"t\" style=\"font-family:&quot;Arial&quot;\" string=\"DRAFT &amp; mine\"/></v:shape>");
    assert!(mark.html.contains("aria-label=\"DRAFT &amp; mine\"") && mark.html.contains("#c0c0c0"));

    // Mirrored in one axis it turns the other way, and in both it does not.
    for (flip, turn) in [("", 70), ("x", 290), ("y", 290), ("x y", 70)] {
        let arrow = draw(&format!("<v:rect style=\"width:42pt;height:13pt;rotation:70;flip:{flip}\"/>"));
        assert!(arrow.html.contains(&format!("rotate({turn}.000deg)")), "{flip}: {}", arrow.html);
    }

    // Nothing to draw, and nothing that makes it fall.
    for bad in ["", "<v:rect/>", "<v:shape style=\"width:1pt;height:1pt\" path=\"m@9,l,,,,xqxe\" type=\"#none\"/>", "<v:shape style=\"width:9e99pt;height:0\"/>", "<v:rect o:hr=\"t\" style=\"width:10pt;height:1pt\"/>", "<v:shape style=\"width:9pt;height:9pt\" coordsize=\"0,0\" path=\"ar,,,,,,,ae1,2,3l\u{e9}\"><v:formulas><v:f eqn=\"prod @3 1 0\"/><v:f eqn=\"sqrt -1\"/></v:formulas></v:shape>"] {
        session.draw(&pict(bad), None, "a");
    }
}

/// Word writes a type once, with the first object that uses it.
#[test]
fn an_old_object_takes_its_type_from_an_earlier_one() {
    let kind = "<v:shapetype id=\"_x0000_t75\" coordsize=\"21600,21600\" o:spt=\"75\" path=\"m,l,21600r21600,l21600,xe\" filled=\"f\" stroked=\"f\"/>";
    let shape = "<v:shape type=\"#_x0000_t75\" style=\"width:30pt;height:30pt\"/>";
    let bytes = std::fs::read(std::fs::read_dir("../../tests/docx-corpus/files").unwrap().map(|f| f.unwrap().path()).find(|p| p.file_name().unwrap().to_str().unwrap().starts_with("35")).unwrap()).unwrap();
    let mut files = unzip(&bytes);
    let text = String::from_utf8(files["word/document.xml"].clone()).unwrap();
    let drawn = |files: &_| docx::open(zip_bytes(files)).unwrap().0.objects().draw(&pict(shape), None, "a").map_or(String::new(), |o| o.html);
    assert!(drawn(&files).contains("stroke=\"#000000\""));
    let at = text.find("<w:body>").unwrap() + "<w:body>".len();
    let first = format!("{}<w:p><w:r>{}</w:r></w:p>{}", &text[..at], pict(&format!("{}</v:shapetype>", kind.replace("/>", ">"))), &text[at..]);
    files.insert("word/document.xml".into(), first.into_bytes());
    let html = drawn(&files);
    assert!(!html.contains("stroke=\"#000000\""), "{html}");
}

#[test]
fn a_shape_is_drawn_as_it_would_be_saved() {
    let o = corpus_file("35");
    fn shapes(v: &Value, out: &mut Vec<Value>) {
        if v["type"] == "shape" {
            out.push(v["attrs"].clone());
        }
        match v {
            Value::Object(m) => m.values().for_each(|v| shapes(v, out)),
            Value::Array(l) => l.iter().for_each(|v| shapes(v, out)),
            _ => {}
        }
    }
    let mut found = Vec::new();
    shapes(&serde_json::to_value(&o.1.body).unwrap(), &mut found);
    let session = o.0.objects();
    let ellipse = found.iter().find(|s| s["geometry"] == "ellipse").unwrap();
    let drawn = session.shape(ellipse, "a").unwrap();
    assert!(drawn.html.contains("linearGradient"), "{}", drawn.html);
    let line = session.shape(found.iter().find(|s| s["geometry"] == "line").unwrap(), "a").unwrap();
    let mut plain = found.iter().find(|s| s["geometry"] == "line").unwrap().clone();
    plain["raw"] = Value::Null;
    assert!(line.html.matches("<path").count() > session.shape(&plain, "a").unwrap().html.matches("<path").count(), "{}", line.html);

    // What was changed here wins, and the text is never in it.
    let mut changed = ellipse.clone();
    changed["fill"] = "00FF00".into();
    changed["width"] = 1_905_000.into();
    let drawn = session.shape(&changed, "a").unwrap();
    assert!(drawn.html.contains("#00ff00") && !drawn.html.contains("linearGradient") && drawn.width == 200.0, "{}", drawn.html);
    let boxed = found.iter().find(|s| !s["textDoc"].is_null()).unwrap();
    assert!(!session.shape(boxed, "a").unwrap().html.contains("wp\""));
    let new = json!({"geometry": "star5", "width": 952500, "height": 952500, "fill": "FFC000", "stroke": null});
    assert!(session.shape(&new, "a").unwrap().html.contains("#ffc000"));
    // A damaged one is saved as a new one.
    assert!(session.shape(&json!({"raw": "<w:drawing", "geometry": 3}), "a").is_some());
}

#[test]
fn the_preview_of_an_embedded_object_is_drawn() {
    let o = corpus_file("38");
    let session = o.0.objects();
    let previews: Vec<_> = kept(&o).iter().filter(|(xml, _)| xml.contains("<w:object")).map(|(xml, links)| session.draw(xml, Some(links), "a").unwrap()).collect();
    assert!(!previews.is_empty());
    assert!(previews.iter().all(|p| p.html.contains("url(") || p.html.contains("href=\"")), "{}", previews[0].html);
}

/// The document of the charts with the first one changed.
fn chart_with(change: impl Fn(String) -> String, language: &str) -> docx::Object {
    let bytes = std::fs::read(std::fs::read_dir("../../tests/docx-corpus/files").unwrap().map(|f| f.unwrap().path()).find(|p| p.file_name().unwrap().to_str().unwrap().starts_with("37")).unwrap()).unwrap();
    let mut files = unzip(&bytes);
    let name = files.keys().find(|n| n.starts_with("word/charts/chart") && n.ends_with(".xml")).unwrap().clone();
    let text = change(String::from_utf8(files[&name].clone()).unwrap());
    files.insert(name, text.into_bytes());
    let o = docx::open(zip_bytes(&files)).unwrap();
    let (xml, links) = kept(&o).remove(0);
    let session = o.0.objects().speaking(language);
    session.draw(&xml, Some(&links), "a").unwrap()
}

#[test]
fn charts_say_what_they_leave_out() {
    let plain = chart_with(|c| c, "es");
    assert!(plain.lacks.simpler.is_empty(), "{:?}", plain.lacks.simpler);
    assert!(plain.html.contains(">Norte</text>"));
    let hidden = chart_with(|c| c.replacen("<c:legendPos", "<c:legendEntry><c:idx val=\"0\"/><c:delete val=\"1\"/></c:legendEntry><c:legendPos", 1), "es");
    assert_eq!(plain.html.matches("</text>").count(), hidden.html.matches("</text>").count() + 1);
    let untitled = |language| {
        chart_with(|c| { let (a, b) = (c.find("<c:title>").unwrap(), c.find("</c:title>").unwrap()); format!("{}<c:title>{}", &c[..a], &c[b..]) }, language).html
    };
    assert!(untitled("es").contains(">Título del gráfico</text>") && untitled("en-US").contains(">Chart Title</text>"));

    // The numbers under the plot, with the names of the series, that are then twice in the drawing.
    let table = "<c:dTable><c:showHorzBorder val=\"1\"/><c:showVertBorder val=\"1\"/><c:showOutline val=\"1\"/><c:showKeys val=\"1\"/></c:dTable>";
    let with = chart_with(|c| c.replacen("</c:valAx>", &format!("</c:valAx>{table}"), 1), "es");
    assert!(with.lacks.simpler.is_empty(), "{:?}", with.lacks.simpler);
    assert!(with.html.matches("</text>").count() > plain.html.matches("</text>").count() + 2);

    // The labels in thousands, and the word for them in the language of the program.
    let units = "<c:dispUnits><c:builtInUnit val=\"thousands\"/><c:dispUnitsLbl/></c:dispUnits></c:valAx>";
    let with = |language| chart_with(|c| c.replacen("</c:valAx>", units, 1), language);
    assert!(with("es").lacks.simpler.is_empty());
    assert!(with("es").html.contains(">Millares</text>") && with("en").html.contains(">Thousands</text>"));

    // Office neither draws nor lists a series of hidden cells, that has no values in the file.
    let gone = chart_with(|c| {
        let (a, b) = (c.find("<c:val>").unwrap(), c.find("</c:val>").unwrap());
        format!("{}<c:val><c:numRef><c:f>A1</c:f></c:numRef>{}", &c[..a], &c[b..])
    }, "es");
    assert_eq!(plain.html.matches(">Norte</text>").count(), 1);

    assert!(gone.html.matches("<path").count() < plain.html.matches("<path").count());
    let deep = chart_with(|c| c.replace("c:barChart>", "c:bar3DChart>"), "es");
    assert_eq!(deep.lacks.simpler, ["3d"]);
    assert!(deep.lacks.objects.is_empty());
}
