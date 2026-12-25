//! Content identity of document nodes, blind to what an editor round trip may
//! change without meaning anything: null attributes, defaults and mark order.

use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};

use serde_json::Value;

use crate::model::{Attrs, Node};

#[derive(Debug, Clone, Copy)]
pub struct Meta {
    pub full: u64,
    /// Ignores what the cells or the control contain.
    pub shell: u64,
    /// Inline nodes below.
    pub leaves: u32,
}

pub type Metas = HashMap<*const Node, Meta>;

fn default_value(key: &str, v: &Value) -> bool {
    match v {
        Value::Null => true,
        // Says what the source allows, and changes nothing in it.
        Value::String(_) if key == "lock" => true,
        Value::String(s) => s.is_empty(),
        Value::Bool(_) if key == "locked" => true,
        // Read from the piece it is with.
        Value::Object(_) if key == "media" => true,
        // Around the row or the cell, not in it.
        Value::Array(_) if key == "controls" => true,
        Value::Bool(false) => matches!(key, "dirty" | "display" | "header" | "cantSplit"),
        Value::Number(n) => matches!(key, "colspan" | "rowspan") && n.as_i64() == Some(1),
        _ => false,
    }
}

fn hash_attrs(attrs: &Attrs, h: &mut DefaultHasher) {
    let mut entries: Vec<_> = attrs.iter().filter(|(k, v)| !default_value(k, v)).collect();
    entries.sort_by_key(|(k, _)| k.as_str());
    entries.len().hash(h);
    for (k, v) in entries {
        k.hash(h);
        hash_value(v, h);
    }
}

fn hash_value(v: &Value, h: &mut DefaultHasher) {
    match v {
        Value::Null => 0u8.hash(h),
        Value::Bool(b) => (1u8, b).hash(h),
        Value::Number(n) => (2u8, n.as_f64().unwrap_or(0.0).to_bits()).hash(h),
        Value::String(s) => (3u8, s).hash(h),
        Value::Array(a) => {
            (4u8, a.len()).hash(h);
            a.iter().for_each(|v| hash_value(v, h));
        }
        Value::Object(m) => {
            5u8.hash(h);
            hash_attrs(m, h);
        }
    }
}

fn hash_head(node: &Node) -> DefaultHasher {
    let mut h = DefaultHasher::new();
    node.kind.hash(&mut h);
    hash_attrs(&node.attrs, &mut h);
    node.text.hash(&mut h);
    let mut marks: Vec<u64> = node
        .marks
        .iter()
        .map(|m| {
            let mut h = DefaultHasher::new();
            m.kind.hash(&mut h);
            hash_attrs(&m.attrs, &mut h);
            h.finish()
        })
        .collect();
    marks.sort_unstable();
    marks.hash(&mut h);
    h
}

fn is_block(node: &Node) -> bool {
    matches!(node.kind.as_str(), "paragraph" | "table" | "tableRow" | "tableCell" | "sdtBlock" | "rawBlock" | "doc")
}

/// Computes the identity of `node` and of every block below it.
pub fn measure(node: &Node, out: &mut Metas) -> Meta {
    let mut full = hash_head(node);
    let mut shell = full.clone();
    let mut leaves = u32::from(!is_block(node));
    let transparent = matches!(node.kind.as_str(), "tableCell" | "sdtBlock");
    for c in &node.content {
        let m = measure(c, out);
        leaves += m.leaves;
        m.full.hash(&mut full);
        if !transparent {
            m.shell.hash(&mut shell);
        }
    }
    let meta = Meta { full: full.finish(), shell: shell.finish(), leaves };
    if is_block(node) {
        out.insert(node, meta);
    }
    meta
}

/// Identity of a whole tree.
pub fn identity(node: &Node) -> u64 {
    measure(node, &mut HashMap::new()).full
}
