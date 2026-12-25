//! Opening and saving on `lopdf`, and the small helpers the operations share.

use crate::{limits, Error, Result};
use lopdf::{Dictionary, Document, IncrementalDocument, LoadOptions, Object, ObjectId, SaveOptions};
use std::collections::{BTreeMap, HashSet};

pub fn open(bytes: &[u8], password: Option<&str>) -> Result<Document> {
    let load = |password: Option<&str>| {
        let options = LoadOptions {
            password: password.map(str::to_owned),
            max_decompressed_size: Some(limits::STREAM),
            ..LoadOptions::default()
        };
        Document::load_mem_with_options(bytes, options)
    };
    let doc = load(password)?;
    if doc.is_encrypted() {
        return Err(Error::Password);
    }
    let pages = doc.get_pages().len();
    if pages == 0 {
        return Err(Error::Damaged("no pages found".into()));
    }
    if pages > limits::PAGES {
        return Err(Error::Refused(format!("{pages} pages, more than the {} allowed", limits::PAGES)));
    }
    Ok(doc)
}

/// Follows references until a value. A loop or a missing object is null.
pub fn get<'a>(doc: &'a Document, object: &'a Object) -> &'a Object {
    static NULL: Object = Object::Null;
    doc.dereference(object).map_or(&NULL, |(_, value)| value)
}

pub fn key<'a>(doc: &'a Document, dict: &'a Dictionary, name: &[u8]) -> &'a Object {
    static NULL: Object = Object::Null;
    dict.get(name).map_or(&NULL, |value| get(doc, value))
}

pub fn dict<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    match get(doc, object) {
        Object::Dictionary(d) => Some(d),
        Object::Stream(s) => Some(&s.dict),
        _ => None,
    }
}

pub fn sub<'a>(doc: &'a Document, parent: &'a Dictionary, name: &[u8]) -> Option<&'a Dictionary> {
    parent.get(name).ok().and_then(|value| dict(doc, value))
}

pub fn array<'a>(doc: &'a Document, parent: &'a Dictionary, name: &[u8]) -> &'a [Object] {
    key(doc, parent, name).as_array().map_or(&[], |a| a.as_slice())
}

pub fn is_name(doc: &Document, parent: &Dictionary, name: &[u8], value: &[u8]) -> bool {
    key(doc, parent, name).as_name().is_ok_and(|n| n == value)
}

pub fn dict_mut(doc: &mut Document, id: ObjectId) -> Option<&mut Dictionary> {
    match doc.objects.get_mut(&id)? {
        Object::Dictionary(d) => Some(d),
        Object::Stream(s) => Some(&mut s.dict),
        _ => None,
    }
}

pub fn root(doc: &Document) -> Option<ObjectId> {
    doc.trailer.get(b"Root").ok()?.as_reference().ok()
}

/// A value of the page that may come from the nodes above it.
pub fn inherited(doc: &Document, page: ObjectId, name: &[u8]) -> Option<Object> {
    let mut id = page;
    for _ in 0..limits::DEPTH {
        let node = doc.get_dictionary(id).ok()?;
        if let Ok(value) = node.get(name) {
            return Some(value.clone());
        }
        id = node.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

/// Entries of a name tree or a number tree, whatever its depth.
pub fn tree(doc: &Document, node: Option<&Dictionary>, leaf: &[u8]) -> Vec<(Object, Object)> {
    fn walk(doc: &Document, node: &Dictionary, leaf: &[u8], depth: usize, seen: &mut HashSet<ObjectId>, out: &mut Vec<(Object, Object)>) {
        for pair in array(doc, node, leaf).chunks_exact(2) {
            out.push((get(doc, &pair[0]).clone(), pair[1].clone()));
        }
        for kid in array(doc, node, b"Kids") {
            let fresh = kid.as_reference().map_or(true, |id| seen.insert(id));
            if let (true, true, Some(kid)) = (fresh, depth < limits::DEPTH, dict(doc, kid)) {
                walk(doc, kid, leaf, depth + 1, seen, out);
            }
        }
    }
    let mut out = Vec::new();
    if let Some(node) = node {
        walk(doc, node, leaf, 0, &mut HashSet::new(), &mut out);
    }
    out
}

/// A dictionary with one entry, which many looks need.
pub fn one(name: &str, value: impl Into<Object>) -> Dictionary {
    Dictionary::from_iter([(name, value.into())])
}

pub fn name_tree(entries: BTreeMap<Vec<u8>, Object>) -> Dictionary {
    let flat = entries.into_iter().flat_map(|(k, v)| [Object::string_literal(k), v]).collect::<Vec<_>>();
    Dictionary::from_iter([("Names", Object::Array(flat))])
}

/// Text of a string of the file, which is UTF-16, UTF-8 or close enough to Latin-1.
pub fn text(bytes: &[u8]) -> String {
    match bytes {
        [0xFE, 0xFF, rest @ ..] => String::from_utf16_lossy(&rest.chunks(2).map(|c| u16::from_be_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect::<Vec<_>>()),
        [0xFF, 0xFE, rest @ ..] => String::from_utf16_lossy(&rest.chunks(2).map(|c| u16::from_le_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect::<Vec<_>>()),
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        _ => bytes.iter().map(|&b| b as char).collect(),
    }
}

pub fn text_string(value: &str) -> Object {
    if value.is_ascii() {
        return Object::string_literal(value);
    }
    let mut out = vec![0xFE, 0xFF];
    value.encode_utf16().for_each(|unit| out.extend(unit.to_be_bytes()));
    Object::String(out, lopdf::StringFormat::Hexadecimal)
}

/// The conformance the file declares in its metadata, such as `PDF/A-3b`.
pub fn claims(doc: &Document) -> Vec<String> {
    let Some(xmp) = doc.catalog().ok().and_then(|c| match key(doc, c, b"Metadata") {
        Object::Stream(s) => s.get_plain_content_with_limit(16 << 20).ok(),
        _ => None,
    }) else {
        return Vec::new();
    };
    let xmp = String::from_utf8_lossy(&xmp).into_owned();
    let value = |name: &str| {
        let rest = &xmp[xmp.find(name)? + name.len()..];
        rest.trim_start_matches(['=', '"', '\'', '>', ' ']).chars().next().filter(char::is_ascii_alphanumeric)
    };
    let mut out = Vec::new();
    if let Some(part) = value("pdfaid:part") {
        out.push(format!("PDF/A-{part}{}", value("pdfaid:conformance").map_or(String::new(), |c| c.to_lowercase().to_string())));
    }
    if let Some(part) = value("pdfuaid:part") {
        out.push(format!("PDF/UA-{part}"));
    }
    out
}

/// Writes the whole file again. Object streams make it smaller, but PDF/A-1 forbids them.
pub fn write(doc: &mut Document) -> Result<Vec<u8>> {
    doc.trailer.remove(b"Prev");
    doc.trailer.remove(b"XRefStm");
    let modern = !claims(doc).iter().any(|c| c.starts_with("PDF/A-1"));
    let options = SaveOptions { use_object_streams: modern, use_xref_streams: modern, ..Default::default() };
    if !modern {
        doc.reference_table.cross_reference_type = lopdf::xref::XrefType::CrossReferenceTable;
    }
    let mut out = Vec::new();
    doc.save_with_options(&mut out, options)?;
    Ok(out)
}

/// Changes that are appended after the original bytes, which stay as they were.
pub struct Append(IncrementalDocument);

impl Append {
    pub fn new(bytes: &[u8], doc: Document) -> Result<Self> {
        if doc.xref_recovery.is_some() || doc.xref_start == 0 {
            return Err(Error::Damaged("its index is broken, so nothing can be appended safely".into()));
        }
        Ok(Append(IncrementalDocument::create_from(bytes.to_vec(), doc)))
    }

    pub fn before(&self) -> &Document {
        self.0.get_prev_documents()
    }

    pub fn edit(&mut self, id: ObjectId) -> Result<&mut Dictionary> {
        self.0.opt_clone_object_to_new_document(id)?;
        dict_mut(&mut self.0.new_document, id).ok_or_else(|| Error::Damaged(format!("object {} is not a dictionary", id.0)))
    }

    pub fn edit_object(&mut self, id: ObjectId) -> Result<&mut Object> {
        self.0.opt_clone_object_to_new_document(id)?;
        Ok(self.0.new_document.get_object_mut(id)?)
    }

    pub fn add(&mut self, object: impl Into<Object>) -> ObjectId {
        self.0.new_document.add_object(object)
    }

    /// The dictionary under `name`, which may be an object of its own or be written inside `owner`.
    pub fn edit_sub(&mut self, owner: ObjectId, name: &[u8]) -> Result<&mut Dictionary> {
        let target = self.edit(owner)?.get(name).ok().and_then(|o| o.as_reference().ok());
        match target {
            Some(id) => self.edit(id),
            None => {
                let owner = self.edit(owner)?;
                if owner.get(name).and_then(Object::as_dict).is_err() {
                    owner.set(name, Dictionary::new());
                }
                Ok(owner.get_mut(name)?.as_dict_mut()?)
            }
        }
    }

    pub fn finish(mut self) -> Result<Vec<u8>> {
        let mut out = Vec::new();
        self.0.save_to(&mut out)?;
        Ok(out)
    }
}
