//! Ids made up by the editor may be any string; the file format wants
//! integers. Numeric ids are kept as they are.

use std::collections::HashMap;

use serde_json::{Map, Value};

use crate::model::{as_int, DocumentParts, Node};

#[derive(Default)]
pub struct IdMap {
    next: i64,
    map: HashMap<String, String>,
}

impl IdMap {
    pub fn new<'a>(taken: impl Iterator<Item = &'a str>, floor: i64) -> IdMap {
        IdMap { next: taken.filter_map(|t| t.parse::<i64>().ok()).max().unwrap_or(0).max(floor), map: HashMap::new() }
    }

    pub fn get(&mut self, id: &str) -> String {
        if id.parse::<i32>().is_ok() {
            return id.to_string();
        }
        if let Some(v) = self.map.get(id) {
            return v.clone();
        }
        let v = self.fresh();
        self.map.insert(id.to_string(), v.clone());
        v
    }

    pub fn fresh(&mut self) -> String {
        self.next += 1;
        self.next.to_string()
    }
}

pub struct Ids {
    pub comments: IdMap,
    pub footnotes: IdMap,
    pub endnotes: IdMap,
    pub lists: IdMap,
    bookmarks: IdMap,
    changes: IdMap,
}

impl Ids {
    pub fn new(parts: &DocumentParts, original: &DocumentParts) -> Ids {
        fn keys<'a, T>(
            a: &'a std::collections::BTreeMap<String, T>,
            b: &'a std::collections::BTreeMap<String, T>,
        ) -> impl Iterator<Item = &'a str> {
            a.keys().chain(b.keys()).map(String::as_str)
        }
        Ids {
            comments: IdMap::new(keys(&parts.comments, &original.comments), -1),
            footnotes: IdMap::new(keys(&parts.footnotes, &original.footnotes), 0),
            endnotes: IdMap::new(keys(&parts.endnotes, &original.endnotes), 0),
            lists: IdMap::new(keys(&parts.numbering.lists, &original.numbering.lists), 0),
            // Far above what Word numbers by itself.
            bookmarks: IdMap::new(std::iter::empty(), 1_000_000),
            changes: IdMap::new(std::iter::empty(), 1_000_000),
        }
    }

    pub fn normalize_parts(&mut self, parts: &mut DocumentParts) {
        fn rekey<T>(map: &mut std::collections::BTreeMap<String, T>, ids: &mut IdMap) {
            if map.keys().any(|k| k.parse::<i32>().is_err()) {
                *map = std::mem::take(map).into_iter().map(|(k, v)| (ids.get(&k), v)).collect();
            }
        }
        rekey(&mut parts.comments, &mut self.comments);
        for (id, c) in parts.comments.iter_mut() {
            c.id = id.clone();
            c.parent_id = c.parent_id.as_ref().map(|p| self.comments.get(p));
            self.normalize(&mut c.doc);
        }
        rekey(&mut parts.footnotes, &mut self.footnotes);
        rekey(&mut parts.endnotes, &mut self.endnotes);
        rekey(&mut parts.numbering.lists, &mut self.lists);
        parts.footnotes.values_mut().chain(parts.endnotes.values_mut()).for_each(|d| self.normalize(d));
        parts.stories.values_mut().for_each(|s| self.normalize(&mut s.doc));
        for p in parts.styles.styles.values_mut().filter_map(|s| s.paragraph.as_mut()) {
            if let Some(Some(n)) = &mut p.numbering {
                n.num_id = self.lists.get(&n.num_id);
            }
        }
    }

    pub fn normalize(&mut self, node: &mut Node) {
        match node.kind.as_str() {
            "paragraph" => {
                if let Some(Value::Object(n)) = node.attrs.get_mut("numbering") {
                    fix(n, "numId", &mut self.lists);
                }
                self.change(node);
            }
            "tableRow" => self.change(node),
            "footnoteRef" => fix(&mut node.attrs, "noteId", &mut self.footnotes),
            "endnoteRef" => fix(&mut node.attrs, "noteId", &mut self.endnotes),
            "bookmarkStart" | "bookmarkEnd" => fix(&mut node.attrs, "id", &mut self.bookmarks),
            _ => {}
        }
        for m in &mut node.marks {
            match m.kind.as_str() {
                "comment" => fix(&mut m.attrs, "id", &mut self.comments),
                "insertion" | "deletion" | "formatChange" => fix(&mut m.attrs, "id", &mut self.changes),
                _ => {}
            }
        }
        node.content.iter_mut().for_each(|c| self.normalize(c));
    }

    fn change(&mut self, node: &mut Node) {
        if let Some(Value::Object(c)) = node.attrs.get_mut("change") {
            for v in c.values_mut() {
                if let Value::Object(one) = v {
                    fix(one, "id", &mut self.changes);
                }
            }
        }
    }
}

fn fix(m: &mut Map<String, Value>, key: &str, ids: &mut IdMap) {
    let id = match m.get(key) {
        Some(Value::String(s)) if s.parse::<i32>().is_ok() => return,
        Some(Value::String(s)) => ids.get(s),
        Some(v) if v.is_number() => as_int(v).unwrap_or(0).to_string(),
        _ => ids.fresh(),
    };
    m.insert(key.to_string(), id.into());
}
