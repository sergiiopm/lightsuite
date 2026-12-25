//! Charts, diagrams and other objects that a document keeps as XML, drawn as HTML to be looked at. See
//! `crates/drawing`. Nothing here changes a document.

use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::documents::Store;
use crate::error::{Error, Result};

/// The box around each drawing, as `views/drawing.ts` calls it.
const BOX: &str = ".dl-in";

/// The attributes of a node, and a name that its drawing gives to what it needs to find by id.
#[derive(Deserialize)]
pub struct Wanted {
    xml: String,
    links: Option<Value>,
    name: String,
    /// Of a shape: all its attributes, `raw` included, and then nothing else counts.
    shape: Option<Value>,
}

#[derive(Debug, Serialize)]
pub struct Drawn {
    html: String,
    width: f64,
    height: f64,
    /// Kinds of what is left as an empty box.
    lacks: Vec<String>,
    /// Kinds of what is drawn, but simpler than Word does.
    simpler: Vec<String>,
    /// Fonts that are not on this PC.
    fonts: Vec<String>,
}

#[derive(Clone, Serialize)]
pub struct Rules {
    /// For the drawings.
    style: String,
    /// `@font-face` of fonts of Windows that a browser does not find by their name.
    faces: String,
}

/// None for what stays as a box. `language`: that of the titles that Office writes by itself.
fn draw(store: &Store, id: &str, objects: &[Wanted], language: &str) -> Result<Vec<Option<Drawn>>> {
    store.look(id, |session| {
        let page = session.objects().speaking(language);
        let drawn = |docx::Object { html, width, height, lacks }: docx::Object| {
            Drawn { html, width, height, lacks: lacks.objects, simpler: lacks.simpler, fonts: lacks.fonts }
        };
        let draw = |o: &Wanted| match &o.shape {
            Some(attrs) => page.shape(attrs, &o.name),
            None => page.draw(&o.xml, o.links.as_ref(), &o.name),
        };
        objects.iter().map(|o| draw(o).map(drawn)).collect()
    })
}

/// In small batches: what adds something to the document waits meanwhile.
#[tauri::command]
pub async fn draw_objects(id: String, objects: Vec<Wanted>, language: String, store: State<'_, Arc<Store>>) -> Result<Vec<Option<Drawn>>> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || draw(&store, &id, &objects, &language)).await.map_err(Error::unknown)?
}

/// What every drawing needs from the page.
#[tauri::command]
pub async fn drawing_rules() -> Result<Rules> {
    static RULES: OnceLock<Rules> = OnceLock::new();
    let rules = || RULES.get_or_init(|| Rules { style: drawing::style_inside(BOX), faces: drawing::fonts::local_faces() }).clone();
    tauri::async_runtime::spawn_blocking(rules).await.map_err(Error::unknown)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;
    use crate::error::Code;

    /// The first object of a kind that a document keeps.
    fn find(value: &Value, label: &str) -> Option<Wanted> {
        if value["type"] == "rawInline" && value["attrs"]["label"] == label {
            let attrs = &value["attrs"];
            return Some(Wanted { xml: attrs["xml"].as_str()?.into(), links: attrs.get("links").cloned(), name: "o1".into(), shape: None });
        }
        match value {
            Value::Object(fields) => fields.values().find_map(|v| find(v, label)),
            Value::Array(list) => list.iter().find_map(|v| find(v, label)),
            _ => None,
        }
    }

    #[test]
    fn draws_the_objects_of_an_open_document() {
        let dir = Folder::new();
        let store = Store::new(dir.0.clone());
        for (file, label, text) in [("37-charts-es", "chart", "Ventas por zona"), ("36-smartart-en", "smartArt", "<div")] {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../../tests/docx-corpus/files/{file}.docx"));
            let opened = store.open(&path, false).unwrap();
            let object = find(&serde_json::to_value(&opened).unwrap(), label).unwrap();
            let damaged = Wanted { xml: object.xml[..object.xml.len() / 2].into(), links: None, name: "o2".into(), shape: None };
            let drawn = draw(&store, &opened.id, &[object, damaged], "es").unwrap();
            let first = drawn[0].as_ref().unwrap();
            assert!(first.html.contains(text) && first.width > 100.0 && first.lacks.is_empty(), "{first:?}");
            assert!(drawn[1].is_none());
        }
        assert_eq!(draw(&store, "none", &[], "es").unwrap_err().code, Code::Closed);
    }
}
