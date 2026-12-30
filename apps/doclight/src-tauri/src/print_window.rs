//! The print window of WebView2. Where the paper of the printer is not that of the document, it fills the room
//! that is left with the date, the title and the address of the page, which are not in the document. WebView2 has
//! no setting for that, only the box "Headers and footers" of the window itself, which the browser remembers.

use std::io::ErrorKind;
use std::path::Path;

use serde_json::{Map, Value};

const HEADERS: &str = "isHeaderFooterEnabled";
/// Of what is remembered. The window forgets all that says another one.
const VERSION: u32 = 2;

/// Leaves the box without its mark, and the printer, the paper and the rest as they were. Only while no browser
/// uses the data folder (see `leftover.rs`): it reads this when it starts, and writes it over when it ends.
/// Printing works without this too, so nothing stops if it fails.
pub fn without_headers(data: &Path) {
    let folder = data.join("EBWebView").join("Default");
    let file = folder.join("Preferences");
    let old = match std::fs::read(&file) {
        Ok(bytes) => bytes,
        // The first start.
        Err(error) if error.kind() == ErrorKind::NotFound => b"{}".to_vec(),
        Err(_) => return,
    };
    if let Some(new) = cleared(&old) {
        let _ = std::fs::create_dir_all(&folder);
        let _ = crate::disk::write_own(&file, &new);
    }
}

/// Nothing if there is nothing to change, or if these are not the preferences of a browser.
fn cleared(preferences: &[u8]) -> Option<Vec<u8>> {
    let mut all: Map<String, Value> = serde_json::from_slice(preferences).ok()?;
    let mut place = &mut all;
    for name in ["printing", "print_preview_sticky_settings"] {
        place = place.entry(name).or_insert_with(|| Map::new().into()).as_object_mut()?;
    }
    let remembered = place.get("appState").and_then(Value::as_str);
    let mut state: Map<String, Value> = remembered.and_then(|text| serde_json::from_str(text).ok()).unwrap_or_default();
    if state.insert(HEADERS.into(), false.into()) == Some(false.into()) {
        return None;
    }
    state.entry("version").or_insert(VERSION.into());
    place.insert("appState".into(), Value::Object(state).to_string().into());
    serde_json::to_vec(&all).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;
    use serde_json::json;

    fn start(folder: &Folder) -> Value {
        without_headers(&folder.0);
        serde_json::from_slice(&std::fs::read(folder.0.join("EBWebView\\Default\\Preferences")).unwrap()).unwrap()
    }

    fn state(preferences: &Value) -> Value {
        let text = preferences["printing"]["print_preview_sticky_settings"]["appState"].as_str().unwrap();
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn the_first_start_already_has_it() {
        let folder = Folder::new();
        let first = start(&folder);
        assert_eq!(state(&first), json!({ "version": 2, "isHeaderFooterEnabled": false }));
        assert_eq!(start(&folder), first);
        // What is right is not written again.
        assert_eq!(cleared(first.to_string().as_bytes()), None);
    }

    #[test]
    fn keeps_the_printer_and_everything_else() {
        let folder = Folder::new();
        std::fs::create_dir_all(folder.0.join("EBWebView\\Default")).unwrap();
        let window = json!({
            "version": 2, "recentDestinations": [{ "id": "Láser", "origin": "local", "capabilities": { "a4": true } }],
            "isHeaderFooterEnabled": true, "scaling": "97", "mediaSize": { "name": "ISO_A4", "width_microns": 210000 },
        });
        let mut before = json!({
            "printing": { "print_preview_sticky_settings": { "appState": window.to_string() }, "other": [1, 2.5, "13400000000000000"] },
            "profile": { "name": "Año \"nuevo\"", "exit_type": "Normal" }, "zoom": 1.0,
        });
        folder.file("EBWebView\\Default\\Preferences", before.to_string().as_bytes());
        let after = start(&folder);
        let mut expected = window;
        expected[HEADERS] = false.into();
        assert_eq!(state(&after), expected);
        before["printing"]["print_preview_sticky_settings"]["appState"] =
            after["printing"]["print_preview_sticky_settings"]["appState"].clone();
        assert_eq!(after, before);
    }

    #[test]
    fn what_the_window_would_not_read_is_new() {
        for remembered in [json!(""), json!("{\"version\":2"), json!("[]"), json!(7), Value::Null] {
            let preferences = json!({ "printing": { "print_preview_sticky_settings": { "appState": remembered } } });
            let new = serde_json::from_slice(&cleared(preferences.to_string().as_bytes()).unwrap()).unwrap();
            assert_eq!(state(&new), json!({ "version": 2, "isHeaderFooterEnabled": false }), "{preferences}");
        }
    }

    #[test]
    fn a_file_that_is_not_understood_stays_as_it_is() {
        for text in ["", "{\"printing\":", "[1]", "{\"printing\":[]}", "{\"printing\":{\"print_preview_sticky_settings\":\"\"}}"] {
            assert_eq!(cleared(text.as_bytes()), None, "{text}");
        }
    }
}
