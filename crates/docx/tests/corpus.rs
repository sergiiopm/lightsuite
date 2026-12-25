//! Invariants over files written by Word.

mod common;

use common::*;
use docx::model::Node;
use serde_json::json;

fn check_reopened(saved: Vec<u8>, body: &Node, parts: &docx::model::DocumentParts) -> Result<(), String> {
    let (_, again) = docx::open(saved).map_err(|e| e.to_string())?;
    let same = |a: serde_json::Value, b: serde_json::Value, n: &str| diff(&a, &b, n).map_or(Ok(()), Err);
    same(json!(body), json!(again.body), "body")?;
    same(json!(parts), json!(again.parts), "parts")
}

#[test]
fn unedited_documents_come_back_byte_for_byte() {
    each_file(|_, bytes| {
        let (session, opened) = docx::open(bytes.clone()).map_err(|e| e.to_string())?;
        let mut parts = opened.parts.clone();
        parts.stories.values_mut().for_each(|s| s.doc = through_editor(&s.doc));
        parts.comments.values_mut().for_each(|s| s.doc = through_editor(&s.doc));
        parts.footnotes.values_mut().for_each(|s| *s = through_editor(s));
        let saved = session.save(through_editor(&opened.body), parts).map_err(|e| e.to_string())?;
        if saved != bytes {
            return Err("changed".into());
        }
        Ok(())
    });
}

#[test]
fn editing_one_paragraph_touches_nothing_else() {
    each_file(|_, bytes| {
        let (session, opened) = docx::open(bytes.clone()).map_err(|e| e.to_string())?;
        let count = {
            let mut body = opened.body.clone();
            let mut all = Vec::new();
            paragraphs(&mut body, &mut all);
            all.len()
        };
        let before = unzip(&bytes);
        for target in [0, count / 3, count / 2, count - 1] {
            let mut body = through_editor(&opened.body);
            let mut all = Vec::new();
            paragraphs(&mut body, &mut all);
            all[target].content.push(Node::text("EDITED", vec![docx::model::Mark::new("size").with("value", 77)]));
            let saved = session.save(body.clone(), opened.parts.clone()).map_err(|e| e.to_string())?;
            let after = unzip(&saved);
            for (name, data) in &before {
                if name != "word/document.xml" && after.get(name) != Some(data) {
                    return Err(format!("{name} changed"));
                }
            }
            if after.len() != before.len() {
                return Err("parts added".into());
            }
            // The two versions share everything around one paragraph.
            // The root may gain namespaces that were declared further in.
            let body_of = |files: &std::collections::BTreeMap<String, Vec<u8>>| {
                let xml = String::from_utf8(files["word/document.xml"].clone()).unwrap();
                xml[xml.find("<w:body").unwrap()..].to_string()
            };
            let (a, b) = (body_of(&before), body_of(&after));
            let head = a.bytes().zip(b.bytes()).take_while(|(x, y)| x == y).count();
            let tail = a.bytes().rev().zip(b.bytes().rev()).take_while(|(x, y)| x == y).count().min(a.len() - head);
            let from = a.as_bytes()[..head].windows(4).rposition(|w| w == b"<w:p").unwrap_or(0);
            let changed = &a[from..a.len() - tail];
            let ends = changed.matches("</w:p>").count();
            // Text boxes hold paragraphs of their own, and comments may span two.
            if ends > 1 && !changed.contains("txbxContent") && !changed.contains("comment") {
                return Err(format!("paragraph {target}: {ends} paragraphs rewritten"));
            }
            check_reopened(saved, &strip(&body), &opened.parts).map_err(|e| format!("paragraph {target}: {e}"))?;
        }
        Ok(())
    });
}

fn strip(n: &Node) -> Node {
    let mut n = n.clone();
    n.attrs.remove("schemaDefault");
    n.marks.reverse();
    n.content = n.content.iter().map(strip).collect();
    n
}

/// The model alone is enough to write the document again.
#[test]
fn rebuilding_from_the_model_loses_nothing_it_holds() {
    each_file(|_, bytes| {
        let (session, opened) = docx::open(bytes).map_err(|e| e.to_string())?;
        let saved = session.save_rebuilt(opened.body.clone(), opened.parts.clone()).map_err(|e| e.to_string())?;
        if let Ok(folder) = std::env::var("DOCX_REBUILT") {
            std::fs::write(std::path::Path::new(&folder).join(format!("{}.docx", opened.id)), &saved).unwrap();
        }
        check_reopened(saved, &opened.body, &opened.parts)
    });
}

/// The JSON other parts of Doclight can test against without this crate.
/// `UPDATE_FIXTURES=1` rewrites it after an intended change.
#[test]
fn the_fixture_is_current() {
    let path = corpus().into_iter().find(|p| p.ends_with("51-proposal-en.docx")).unwrap();
    let (_, opened) = docx::open(std::fs::read(path).unwrap()).unwrap();
    let mut value = serde_json::to_value(&opened).unwrap();
    value["id"] = "51-proposal-en".into();
    let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/51-proposal-en.json");
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::create_dir_all(fixture.parent().unwrap()).unwrap();
        std::fs::write(&fixture, serde_json::to_string_pretty(&value).unwrap() + "\n").unwrap();
    }
    let saved: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&fixture).unwrap()).unwrap();
    assert!(saved == value, "run with UPDATE_FIXTURES=1 if the change is intended");
}
