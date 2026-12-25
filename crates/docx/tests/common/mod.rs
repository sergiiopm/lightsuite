#![allow(dead_code)]

use std::collections::BTreeMap;
use std::io::{Cursor, Read, Write};
use std::path::PathBuf;

use docx::model::Node;
use serde_json::Value;

pub const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
pub const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// Files made by Word, shared with the QA tools.
pub fn corpus() -> Vec<PathBuf> {
    let folder = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/docx-corpus/files");
    let mut files: Vec<PathBuf> = std::fs::read_dir(folder)
        .map(|d| d.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "docx" || x == "docm")).collect())
        .unwrap_or_default();
    files.sort();
    files
}

/// Runs a check over the corpus on every core and reports all failures.
pub fn each_file(check: impl Fn(&str, Vec<u8>) -> Result<(), String> + Sync) {
    let files = corpus();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let failures = std::sync::Mutex::new(Vec::new());
    std::thread::scope(|s| {
        for _ in 0..std::thread::available_parallelism().map_or(4, |n| n.get()).min(8) {
            s.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let Some(path) = files.get(i) else { break };
                let name = path.file_stem().unwrap().to_string_lossy().into_owned();
                if let Err(e) = check(&name, std::fs::read(path).unwrap()) {
                    failures.lock().unwrap().push(format!("{name}: {e}"));
                }
            });
        }
    });
    let failures = failures.into_inner().unwrap();
    assert!(failures.is_empty(), "{} failures\n{}", failures.len(), failures.join("\n"));
}

pub fn unzip(bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    (0..zip.len())
        .map(|i| {
            let mut f = zip.by_index(i).unwrap();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            (f.name().to_string(), data)
        })
        .collect()
}

pub fn part(bytes: &[u8], name: &str) -> String {
    String::from_utf8(unzip(bytes).remove(name).unwrap_or_else(|| panic!("no {name}"))).unwrap()
}

pub fn zip(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (n, d) in parts {
        out.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
        out.write_all(d.as_bytes()).unwrap();
    }
    out.finish().unwrap().into_inner()
}

/// A package around a body, with extra parts given as `(rel type, name, xml)`.
pub fn zip_files(parts: &BTreeMap<String, Vec<u8>>) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in parts {
        zip.start_file(name.as_str(), zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

pub fn package(body: &str, extra: &[(&str, &str, &str)]) -> Vec<u8> {
    let wrap = |rels: String| {
        format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{rels}</Relationships>")
    };
    let root = wrap(format!("<Relationship Id=\"rId1\" Type=\"{R}/officeDocument\" Target=\"word/document.xml\"/>"));
    let rels = wrap(
        extra
            .iter()
            .enumerate()
            .map(|(i, (t, n, _))| {
                format!(
                    "<Relationship Id=\"rId{}\" Type=\"{}\" Target=\"{n}\"/>",
                    i + 1,
                    if t.contains(':') { t.to_string() } else { format!("{R}/{t}") }
                )
            })
            .collect(),
    );
    let document = if body.contains("<w:document") {
        body.to_string()
    } else {
        format!("<w:document xmlns:w=\"{W}\" xmlns:r=\"{R}\"><w:body>{body}</w:body></w:document>")
    };
    let names: Vec<String> = extra.iter().map(|(_, n, _)| format!("word/{n}")).collect();
    let kind = |name: &str| {
        let base = name.trim_start_matches("word/").trim_end_matches(".xml").trim_end_matches(|c: char| c.is_ascii_digit());
        let base = if base == "document" { "document.main" } else { base };
        format!(
            "<Override PartName=\"/{name}\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.{base}+xml\"/>"
        )
    };
    let overrides: String = names.iter().filter(|n| n.ends_with(".xml")).map(|n| kind(n)).collect();
    let types = format!("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>{}{overrides}</Types>", kind("word/document.xml"));
    let mut parts = vec![
        ("[Content_Types].xml", types.as_str()),
        ("_rels/.rels", root.as_str()),
        ("word/document.xml", document.as_str()),
        ("word/_rels/document.xml.rels", rels.as_str()),
    ];
    parts.extend(names.iter().zip(extra).map(|(n, (_, _, x))| (n.as_str(), *x)));
    zip(&parts)
}

/// What a ProseMirror round trip leaves: plain JSON, nulls where the schema
/// has defaults, marks in another order.
pub fn through_editor(node: &Node) -> Node {
    fn touch(v: &mut Value) {
        if let Some(a) = v.get_mut("attrs").and_then(Value::as_object_mut) {
            a.insert("schemaDefault".into(), Value::Null);
        }
        if let Some(m) = v.get_mut("marks").and_then(Value::as_array_mut) {
            m.reverse();
        }
        v.get_mut("content").and_then(Value::as_array_mut).into_iter().flatten().for_each(touch);
    }
    let mut v = serde_json::to_value(node).unwrap();
    touch(&mut v);
    serde_json::from_value(v).unwrap()
}

/// First difference between two JSON values.
pub fn diff(a: &Value, b: &Value, path: &str) -> Option<String> {
    let short = |v: &Value| v.to_string().chars().take(900).collect::<String>();
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let keys: std::collections::BTreeSet<_> = x.keys().chain(y.keys()).collect();
            keys.into_iter().find_map(|k| diff(x.get(k).unwrap_or(&Value::Null), y.get(k).unwrap_or(&Value::Null), &format!("{path}.{k}")))
        }
        (Value::Array(x), Value::Array(y)) => {
            let first = x.iter().zip(y).enumerate().find_map(|(i, (p, q))| diff(p, q, &format!("{path}[{i}]")));
            first.or_else(|| {
                (x.len() != y.len()).then(|| format!("{path}: {} items, then {}\n  {}\n  {}", x.len(), y.len(), short(a), short(b)))
            })
        }
        _ => (a != b).then(|| format!("{path}:\n  {}\n  {}", short(a), short(b))),
    }
}

pub fn paragraphs<'a>(node: &'a mut Node, out: &mut Vec<&'a mut Node>) {
    if node.kind == "paragraph" {
        out.push(node);
        return;
    }
    node.content.iter_mut().for_each(|c| paragraphs(c, out));
}
