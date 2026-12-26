//! Writes each object of a document that the model keeps without editing as a page with only it, and says what is not drawn:
//! `cargo run --release --example objects -- file.docx folder`. With `--time`, how long they take.

use std::fmt::Write;
use std::time::Instant;

use docx::model::Node;
use serde_json::{json, Value};

/// Around the object, in CSS pixels. `tools/word-qa/objects.py` leaves the same.
const MARGIN: f64 = 72.0;

fn collect(value: &Value, out: &mut Vec<(String, Option<Value>)>) {
    match value {
        Value::Object(node) => {
            let kind = node.get("type").and_then(Value::as_str);
            let attrs = node.get("attrs").and_then(Value::as_object);
            if let (Some("rawInline" | "shape"), Some(attrs)) = (kind, attrs) {
                let xml = attrs.get("xml").or(attrs.get("raw")).and_then(Value::as_str).unwrap_or_default();
                if ["<w:drawing", "<w:pict", "<w:object"].iter().any(|t| xml.contains(t)) {
                    out.push((xml.into(), attrs.get("links").cloned()));
                    return;
                }
            }
            node.values().for_each(|v| collect(v, out));
        }
        Value::Array(list) => list.iter().for_each(|v| collect(v, out)),
        _ => {}
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (file, folder) = (&args[0], &args[1]);
    let start = Instant::now();
    let (session, opened) = docx::open(std::fs::read(file).unwrap()).unwrap();
    let open = start.elapsed();
    let mut found = Vec::new();
    collect(&serde_json::to_value::<&Node>(&opened.body).unwrap(), &mut found);
    let start = Instant::now();
    let objects = session.objects().speaking(&std::env::var("OBJECTS_LANGUAGE").unwrap_or("en".into()));
    let drawn: Vec<_> = found.iter().enumerate().map(|(i, (xml, links))| objects.draw(xml, links.as_ref(), &format!("o{i}"))).collect();
    let time = start.elapsed();
    if args.iter().any(|a| a == "--time") {
        println!("open {open:.1?}, {} objects in {time:.1?}", found.len());
        return;
    }
    std::fs::create_dir_all(folder).unwrap();
    let faces = drawing::fonts::local_faces() + &drawing::fonts::office_faces(|_, file| drawing::fonts::file_address(file));
    let mut list = Vec::new();
    for (i, object) in drawn.iter().enumerate() {
        let Some(o) = object else {
            list.push(json!(null));
            continue;
        };
        list.push(json!({ "width": o.width, "height": o.height, "fonts": o.lacks.fonts, "objects": o.lacks.objects, "simpler": o.lacks.simpler }));
        let mut page = String::from("<!doctype html><meta charset=\"utf-8\">");
        write!(page, "<style>{faces}body{{margin:0}}{}</style>", drawing::style_inside(".object")).unwrap();
        write!(page, "<div class=\"object\" style=\"position:absolute;left:{MARGIN}px;top:{MARGIN}px;width:{}px;height:{}px\">{}</div>", o.width, o.height, o.html).unwrap();
        std::fs::write(format!("{folder}/{}.html", i + 1), page).unwrap();
    }
    std::fs::write(format!("{folder}/objects.json"), serde_json::to_string(&list).unwrap()).unwrap();
}
