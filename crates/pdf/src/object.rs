//! Opening and saving on `lopdf`, and the small helpers the operations share.

use crate::{limits, Error, Result};
use lopdf::{dictionary, Dictionary, Document, IncrementalDocument, LoadOptions, Object, ObjectId, SaveOptions};
use std::collections::{BTreeMap, HashSet};

pub fn open(bytes: &[u8], password: Option<&str>) -> Result<Document> {
    let load = |rebuild: bool| {
        let options = LoadOptions {
            password: password.map(str::to_owned),
            max_decompressed_size: Some(limits::STREAM),
            force_reconstruct: rebuild,
            ..LoadOptions::default()
        };
        Document::load_mem_with_options(bytes, options)
    };
    let mut doc = load(false)?;
    if doc.is_encrypted() {
        return Err(Error::Password);
    }
    // lopdf skips in silence an object that is not where the index says. Better to look for it.
    if misses_objects(&doc) {
        doc = load(true)?;
    }
    if own_filters(&doc) {
        return Err(Error::Refused("only some parts of the file are protected (its attachments), which is not supported yet".into()));
    }
    // It also reads as empty a stream that does not say its length. Its content would be lost.
    if doc
        .objects
        .values()
        .any(|o| o.as_stream().is_ok_and(|s| s.content.is_empty() && key(&doc, &s.dict, b"Length").as_i64().unwrap_or(-1) != 0))
    {
        return Err(Error::Damaged("a part of it does not say its length".into()));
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

fn misses_objects(doc: &Document) -> bool {
    let there: HashSet<u32> = doc.objects.keys().map(|id| id.0).collect();
    let used = |(id, entry): (&u32, &lopdf::xref::XrefEntry)| {
        matches!(entry, lopdf::xref::XrefEntry::Normal { offset, .. } if *offset > 0) && *id > 0 && !there.contains(id)
    };
    let encrypt = doc.encryption_state.as_ref().and_then(|s| s.encrypt_object_id()).map(|id| id.0);
    doc.reference_table.entries.iter().any(|entry| used(entry) && Some(*entry.0) != encrypt)
}

/// lopdf decrypts every stream the same way. Files that protect only their attachments would keep
/// them scrambled without a word.
fn own_filters(doc: &Document) -> bool {
    doc.encryption_state.as_ref().is_some_and(|s| s.default_stream_filter() == b"Identity")
}

/// Signatures of the content. The rights that Adobe once sold for its Reader (UR3) look the same.
pub fn signatures(doc: &Document) -> usize {
    let rights = doc.catalog().ok().and_then(|c| sub(doc, c, b"Perms")?.get(b"UR3").ok()?.as_reference().ok());
    let signed = |d: &Dictionary| (d.has(b"ByteRange") && d.has(b"Contents")) || is_name(doc, d, b"Type", b"Sig") && !d.has(b"FT");
    doc.objects.iter().filter(|(id, o)| Some(**id) != rights && o.as_dict().is_ok_and(signed)).count()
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

/// Name and number trees with thousands of entries in one list are legal, and some readers refuse them.
/// This hangs them in branches of 256.
pub fn branch_trees(doc: &mut Document) {
    let Ok(catalog) = doc.catalog().cloned() else { return };
    let mut trees = Vec::new();
    for (holder, names) in
        [(&b"Names"[..], &[&b"Dests"[..], b"EmbeddedFiles"][..]), (b"StructTreeRoot", &[b"ParentTree", b"IDTree"]), (b"", &[b"PageLabels"])]
    {
        let Some(above) = (if holder.is_empty() { Some(&catalog) } else { sub(doc, &catalog, holder) }) else { continue };
        for name in names {
            let Some(tree) = sub(doc, above, name) else { continue };
            for leaf in [&b"Names"[..], b"Nums"] {
                let items = array(doc, tree, leaf);
                if items.len() > 1024 {
                    trees.push((holder, *name, leaf, items.to_vec()));
                }
            }
        }
    }
    for (holder, name, leaf, items) in trees {
        let limits = |first: &Object, last: &Object| Object::Array(vec![first.clone(), last.clone()]);
        let mut level: Vec<(Object, Object, ObjectId)> = Vec::new();
        for part in items.chunks(512) {
            let (first, last) = (part[0].clone(), part[(part.len() - 1) / 2 * 2].clone());
            let node = Dictionary::from_iter([("Limits".into(), limits(&first, &last)), (leaf.to_vec(), Object::Array(part.to_vec()))]);
            level.push((first, last, doc.add_object(node)));
        }
        while level.len() > 256 {
            let mut above = Vec::new();
            for part in level.chunks(256) {
                let (first, last) = (part[0].0.clone(), part[part.len() - 1].1.clone());
                let kids: Vec<Object> = part.iter().map(|n| n.2.into()).collect();
                above.push((
                    first.clone(),
                    last.clone(),
                    doc.add_object(dictionary! { "Limits" => limits(&first, &last), "Kids" => kids }),
                ));
            }
            level = above;
        }
        let top = one("Kids", level.into_iter().map(|n| n.2.into()).collect::<Vec<Object>>());
        let Some(root) = root(doc) else { return };
        let holder = match (holder.is_empty(), catalog.get(holder).and_then(Object::as_reference)) {
            (true, _) => dict_mut(doc, root),
            (_, Ok(id)) => dict_mut(doc, id),
            _ => dict_mut(doc, root).and_then(|c| c.get_mut(holder).ok()?.as_dict_mut().ok()),
        };
        if let Some(holder) = holder {
            holder.set(name, top);
        }
    }
}

/// The same for names that people read and no link uses. Mixed encodings cannot be put in one order, so
/// one name with other letters turns all of them into UTF-16.
pub fn label_tree(entries: BTreeMap<Vec<u8>, Object>) -> Dictionary {
    let entries: Vec<(String, Object)> = entries.into_iter().map(|(k, v)| (text(&k), v)).collect();
    let plain = entries.iter().all(|(k, _)| k.is_ascii());
    let encode = |k: &str| if plain { k.as_bytes().to_vec() } else { utf16(k) };
    name_tree(entries.into_iter().map(|(k, v)| (encode(&k), v)).collect())
}

fn utf16(value: &str) -> Vec<u8> {
    [0xFE, 0xFF].into_iter().chain(value.encode_utf16().flat_map(u16::to_be_bytes)).collect()
}

/// Text of a string of the file, which is UTF-16, UTF-8 or close enough to Latin-1.
pub fn text(bytes: &[u8]) -> String {
    match bytes {
        [0xFE, 0xFF, rest @ ..] => {
            String::from_utf16_lossy(&rest.chunks(2).map(|c| u16::from_be_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect::<Vec<_>>())
        }
        [0xFF, 0xFE, rest @ ..] => {
            String::from_utf16_lossy(&rest.chunks(2).map(|c| u16::from_le_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect::<Vec<_>>())
        }
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        _ => bytes.iter().map(|&b| b as char).collect(),
    }
}

pub fn text_string(value: &str) -> Object {
    if value.is_ascii() {
        return Object::string_literal(value);
    }
    Object::String(utf16(value), lopdf::StringFormat::Hexadecimal)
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

/// The metadata without the claim to conform: `pdfaid` for PDF/A, `pdfuaid` for PDF/UA.
pub fn unclaim(xmp: &[u8], standard: &str) -> Vec<u8> {
    let mut xmp = String::from_utf8_lossy(xmp).into_owned();
    for name in ["part", "conformance", "rev", "amd", "corr"].map(|n| format!("{standard}:{n}")) {
        while let Some(at) = xmp.find(&format!("<{name}>")) {
            let close = format!("</{name}>");
            let Some(end) = xmp[at..].find(&close) else { break };
            xmp.replace_range(at..at + end + close.len(), "");
        }
        for quote in ['"', '\''] {
            while let Some(at) = xmp.find(&format!("{name}={quote}")) {
                let value = at + name.len() + 2;
                let Some(end) = xmp[value..].find(quote) else { break };
                xmp.replace_range(at..value + end + 1, "");
            }
        }
    }
    xmp.into_bytes()
}

/// Writes the whole file again. Object streams make it smaller, but PDF/A-1 forbids them.
pub fn write(doc: &mut Document) -> Result<Vec<u8>> {
    doc.trailer.remove(b"Prev");
    doc.trailer.remove(b"XRefStm");
    // Containers of the old file, which the writer leaves out but would still count.
    doc.objects.retain(|_, o| !matches!(o.type_name(), Ok(b"ObjStm" | b"XRef")));
    doc.max_id = doc.objects.keys().map(|id| id.0).max().unwrap_or(0);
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
///
/// A damaged file has no index to append to, or its positions do not count from the first byte. It is
/// then written again whole, and [`Append::rewrites`] says so.
pub struct Append {
    file: IncrementalDocument,
    whole: Option<Document>,
}

impl Append {
    pub fn new(bytes: &[u8], doc: Document) -> Result<Self> {
        let sound = doc.xref_recovery.is_none() && doc.xref_start != 0 && bytes.starts_with(b"%PDF-");
        let whole = (!sound).then(|| doc.clone());
        Ok(Append { file: IncrementalDocument::create_from(bytes.to_vec(), doc), whole })
    }

    pub fn rewrites(&self) -> bool {
        self.whole.is_some()
    }

    pub fn before(&self) -> &Document {
        self.file.get_prev_documents()
    }

    pub fn edit(&mut self, id: ObjectId) -> Result<&mut Dictionary> {
        self.file.opt_clone_object_to_new_document(id)?;
        dict_mut(&mut self.file.new_document, id).ok_or_else(|| Error::Damaged(format!("object {} is not a dictionary", id.0)))
    }

    pub fn edit_object(&mut self, id: ObjectId) -> Result<&mut Object> {
        self.file.opt_clone_object_to_new_document(id)?;
        Ok(self.file.new_document.get_object_mut(id)?)
    }

    pub fn add(&mut self, object: impl Into<Object>) -> ObjectId {
        self.file.new_document.add_object(object)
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
        if let Some(mut whole) = self.whole {
            whole.max_id = self.file.new_document.max_id;
            whole.objects.append(&mut self.file.new_document.objects);
            whole.encryption_state = None;
            return write(&mut whole);
        }
        let mut out = Vec::new();
        self.file.save_to(&mut out)?;
        Ok(out)
    }
}
