//! Opening and saving on `lopdf`, and the small helpers the operations share.

use crate::unpack::{checksum, unpack, whole, zlib};
use crate::{limits, Error, Result};
use lopdf::encryption::encrypt_object;
use lopdf::{
    dictionary, Dictionary, Document, EncryptionState, IncrementalDocument, LoadOptions, Object, ObjectId, ObjectStream, Permissions,
    SaveOptions, Writer,
};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Deref;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// An open file, and whether the password that opened it is the one that gives every right.
#[derive(Clone)]
pub struct File {
    pub doc: Document,
    owner: bool,
}

impl Deref for File {
    type Target = Document;

    fn deref(&self) -> &Document {
        &self.doc
    }
}

/// What an operation does to a file, for the limits that whoever protected it may have set.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Right {
    Fill,
    Note,
    /// Turn, add, take out and order pages.
    Pages,
    /// Change what the pages show, as reducing does.
    Content,
    /// Take the content to a file without the limits, or change the password.
    All,
}

impl File {
    /// A file can open and still forbid that it is changed. Nothing in the format prevents the change, so every operation
    /// asks here first. There is no way around it but the password.
    pub fn allows(&self, right: Right) -> Result<()> {
        let Some(state) = self.doc.encryption_state.as_ref().filter(|_| !self.owner) else { return Ok(()) };
        let has = |p| state.permissions().contains(p);
        // The oldest protection has four limits only. The rest came later.
        let newer = |p| state.revision() > 2 && has(p);
        let (fine, what) = match right {
            Right::Fill => (has(Permissions::ANNOTABLE) || newer(Permissions::FILLABLE), "filling it in"),
            Right::Note => (has(Permissions::ANNOTABLE), "adding notes"),
            Right::Pages => (has(Permissions::MODIFIABLE) || newer(Permissions::ASSEMBLABLE), "changing its pages"),
            Right::Content => (has(Permissions::MODIFIABLE), "changing its content"),
            Right::All => (unlimited(state), "taking its limits off"),
        };
        if fine {
            Ok(())
        } else {
            Err(Error::Limits(what.into()))
        }
    }
}

fn unlimited(state: &EncryptionState) -> bool {
    let all = Permissions::PRINTABLE | Permissions::MODIFIABLE | Permissions::COPYABLE | Permissions::ANNOTABLE;
    state.permissions().contains(all) && (state.revision() <= 2 || state.permissions().contains(Permissions::PRINTABLE_IN_HIGH_QUALITY))
}

/// Whether whoever asks knows a password of the file, by the same rule as PDFium. lopdf also tries an empty password of
/// permissions, which some files have, and so it opens what asks for a password in every reader, and with any wrong one.
fn knows(doc: &Document, state: &EncryptionState, password: &str) -> bool {
    lock(doc, state).is_some_and(|probe| probe.authenticate_user_password(password).is_ok()) || is_owner(doc, state, password)
}

/// A document with only what is needed to try a password.
fn lock(doc: &Document, state: &EncryptionState) -> Option<Document> {
    let mut probe = Document::new();
    let id = probe.add_object(state.encode().ok()?);
    probe.trailer.set("Encrypt", id);
    let parts = array(doc, &doc.trailer, b"ID").iter().map(|part| get(doc, part).clone()).collect::<Vec<_>>();
    probe.trailer.set("ID", parts);
    Some(probe)
}

/// Whether `password` is the one of permissions. lopdf forgets which of the two opened the file, and a file that opens
/// without a password never asks, so it is checked again against the values of the file.
fn is_owner(doc: &Document, state: &EncryptionState, password: &str) -> bool {
    !password.is_empty() && lock(doc, state).is_some_and(|probe| probe.authenticate_owner_password(password).is_ok())
}

pub fn open(bytes: &[u8], password: Option<&str>) -> Result<File> {
    let mended = packed_objects(bytes)?;
    let bytes = mended.as_deref().unwrap_or(bytes);
    let load = |rebuild: bool| {
        let options = LoadOptions {
            password: password.map(str::to_owned),
            max_decompressed_size: Some(limits::PACK),
            force_reconstruct: rebuild,
            ..LoadOptions::default()
        };
        Document::load_mem_with_options(bytes, options)
    };
    let mut doc = load(false)?;
    if doc.is_encrypted() || doc.encryption_state.as_ref().is_some_and(|state| !knows(&doc, state, password.unwrap_or(""))) {
        return Err(Error::Password);
    }
    // lopdf skips in silence an object that is not where the index says. Better to look for it.
    if misses_objects(&doc) || misses_pages(&doc) {
        doc = load(true)?;
    }
    if !finds_packed(&mut doc) {
        return Err(Error::Damaged("a pack of its objects cannot be read to the end".into()));
    }
    // There is no object 0, and other readers do not open a file that has one.
    doc.objects.retain(|id, _| id.0 != 0);
    doc.max_id = highest(&doc)?;
    settle_filters(&mut doc);
    own_filters(&mut doc)?;
    // It also reads as empty a stream that does not say its length. Its content would be lost.
    if doc
        .objects
        .values()
        .any(|o| o.as_stream().is_ok_and(|s| s.content.is_empty() && key(&doc, &s.dict, b"Length").as_i64().unwrap_or(-1) != 0))
    {
        return Err(Error::Damaged("a part of it does not say its length".into()));
    }
    if misses_pages(&doc) {
        return Err(Error::Damaged("some of its pages are not there".into()));
    }
    let pages = doc.get_pages().len();
    if pages == 0 {
        return Err(Error::Damaged("no pages found".into()));
    }
    if pages > limits::PAGES {
        return Err(Error::Refused(format!("{pages} pages, more than the {} allowed", limits::PAGES)));
    }
    let owner = doc.encryption_state.as_ref().is_none_or(|s| unlimited(s) || is_owner(&doc, s, password.unwrap_or("")));
    Ok(File { doc, owner })
}

/// The highest number that an object has. What the file says of itself may be less, and then new objects would take the place
/// of others. The index counts too, because it knows of objects that were not loaded.
fn highest(doc: &Document) -> Result<u32> {
    let index = doc
        .reference_table
        .entries
        .iter()
        .filter(|(_, e)| matches!(e, lopdf::xref::XrefEntry::Normal { .. } | lopdf::xref::XrefEntry::Compressed { .. }))
        .map(|(&id, _)| id);
    let there = doc.objects.keys().map(|id| id.0).max().unwrap_or(0);
    if there > limits::OBJECTS {
        return Err(Error::Refused("the numbers of its objects are too high".into()));
    }
    // An index with impossible numbers is damaged, and points at nothing.
    Ok(index.filter(|&id| id <= limits::OBJECTS).max().unwrap_or(0).max(there))
}

fn misses_objects(doc: &Document) -> bool {
    let there: HashSet<u32> = doc.objects.keys().map(|id| id.0).collect();
    let used = |(id, entry): (&u32, &lopdf::xref::XrefEntry)| {
        matches!(entry, lopdf::xref::XrefEntry::Normal { offset, .. } if *offset > 0) && *id > 0 && !there.contains(id)
    };
    let encrypt = doc.encryption_state.as_ref().and_then(|s| s.encrypt_object_id()).map(|id| id.0);
    doc.reference_table.entries.iter().any(|entry| used(entry) && Some(*entry.0) != encrypt)
}

/// Whether the tree of pages has gaps. An index with a damaged line hides everything after it, and lopdf counts the pages
/// that are left as if they were all. qpdf does not even open a file with such a gap.
fn misses_pages(doc: &Document) -> bool {
    let top = doc.catalog().ok().and_then(|c| c.get(b"Pages").ok());
    let (mut left, mut seen) = (Vec::from_iter(top), HashSet::new());
    while let Some(node) = left.pop() {
        if node.as_reference().is_ok_and(|id| !seen.insert(id)) {
            continue;
        }
        let Some(node) = dict(doc, node) else { return true };
        left.extend(array(doc, node, b"Kids"));
    }
    false
}

/// Objects that the index puts in a pack and lopdf did not find there, because it stopped before the end of the pack. They
/// are read again from the whole of it. False when that cannot be read either.
fn finds_packed(doc: &mut Document) -> bool {
    let mut packs: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
    let there: HashSet<u32> = doc.objects.keys().map(|id| id.0).collect();
    for (&id, entry) in &doc.reference_table.entries {
        if let (lopdf::xref::XrefEntry::Compressed { container, .. }, false) = (entry, there.contains(&id)) {
            packs.entry(*container).or_default().push(id);
        }
    }
    let mut found = Vec::new();
    for (pack, members) in packs {
        let Ok(Object::Stream(pack)) = doc.get_object((pack, 0)) else { continue };
        let Some(content) = whole(pack, limits::PACK) else { return false };
        let mut plain = pack.clone();
        plain.set_plain_content(content);
        let Ok(mut inside) = ObjectStream::new(&plain) else { return false };
        found.extend(members.into_iter().filter_map(|id| Some(((id, 0), inside.objects.remove(&(id, 0))?))));
    }
    doc.objects.extend(found);
    true
}

/// How a stream is packed may be said in other objects. lopdf does not follow them when it unpacks, and takes the bytes of
/// a predictor for content, so they are written in place. What is itself a stream (the globals of JBIG2) stays apart.
fn settle_filters(doc: &mut Document) {
    fn whole(doc: &Document, value: &Object, depth: usize) -> Object {
        match value {
            _ if depth > 5 => Object::Null,
            Object::Reference(_) => match get(doc, value) {
                Object::Stream(_) => value.clone(),
                other => whole(doc, other, depth + 1),
            },
            Object::Array(a) => a.iter().map(|v| whole(doc, v, depth + 1)).collect::<Vec<_>>().into(),
            Object::Dictionary(d) => d.iter().map(|(k, v)| (k.clone(), whole(doc, v, depth + 1))).collect::<Dictionary>().into(),
            other => other.clone(),
        }
    }
    let mut settled = Vec::new();
    for (&id, object) in &doc.objects {
        let Object::Stream(s) = object else { continue };
        for name in [&b"Filter"[..], b"DecodeParms"] {
            let Ok(value) = s.dict.get(name) else { continue };
            let new = whole(doc, value, 0);
            if new != *value {
                settled.push((id, name, new));
            }
        }
    }
    for (id, name, value) in settled {
        if let Some(d) = dict_mut(doc, id) {
            d.set(name, value);
        }
    }
}

/// Streams may ask for a protection of their own, or for none. lopdf knows how to read them, and the operations do not know
/// how to keep them: once the rest changes its protection, theirs would be gibberish without a word.
fn own_filters(doc: &mut Document) -> Result<()> {
    let Some(state) = &doc.encryption_state else { return Ok(()) };
    let refused = |what: &str| Err(Error::Refused(format!("{what}, which is not supported yet")));
    let usual = state.default_stream_filter().to_vec();
    if usual == b"Identity" {
        return refused("only some parts of the file are protected (its attachments)");
    }
    let mut plain = Vec::new();
    for (&id, object) in &doc.objects {
        let Object::Stream(s) = object else { continue };
        let Some(at) = s.filters().ok().and_then(|f| f.iter().position(|n| *n == b"Crypt")) else { continue };
        let settings = match s.dict.get(b"DecodeParms") {
            Ok(Object::Array(a)) => a.get(at).and_then(|p| p.as_dict().ok()),
            Ok(Object::Dictionary(d)) => Some(d),
            _ => None,
        };
        let name = settings.and_then(|d| d.get(b"Name").ok()?.as_name().ok()).unwrap_or(b"Identity");
        // Leaving the metadata open is common, and it is written open again.
        if name != usual && !(name == b"Identity" && is_name(doc, &s.dict, b"Type", b"Metadata")) {
            return refused("some parts of the file have a protection of their own");
        }
        plain.push((id, at));
    }
    for (id, at) in plain {
        let Some(d) = dict_mut(doc, id) else { continue };
        for name in [&b"Filter"[..], b"DecodeParms"] {
            match d.get_mut(name) {
                Ok(Object::Array(a)) if at < a.len() => drop(a.remove(at)),
                _ => drop(d.remove(name)),
            }
        }
    }
    Ok(())
}

/// Objects can go packed by the hundred, and lopdf unpacks every pack as soon as it opens a file. Each one has its limit,
/// and here all of them together have another: a few kilobytes could ask for all the memory of the computer. Those of a
/// protected file cannot be measured from outside, and only the limit of the process stops them.
///
/// lopdf also stops at a wrong checksum, which nobody else looks at, and loses the last objects of the pack or of the
/// index. If there is any, it gives back the file with the good ones, which take the same place.
fn packed_objects(bytes: &[u8]) -> Result<Option<Vec<u8>>> {
    let mut packs = Vec::new();
    let mut from = 0;
    while let Some(found) = find(&bytes[from..], b"stream") {
        let at = from + found;
        from = at + 6;
        let before = &bytes[at.saturating_sub(1 << 16)..at];
        let settings = &before[before.windows(4).rposition(|w| w == b" obj").unwrap_or(0)..];
        // A name can be written with codes, as in `/Obj#53tm`.
        if !before.ends_with(b"end")
            && (find(settings, b"ObjStm").is_some() || find(settings, b"/XRef").is_some() || settings.contains(&b'#'))
        {
            let start = from + bytes[from..].iter().take(2).take_while(|b| b"\r\n".contains(b)).count();
            packs.push((start, find(settings, b"/XRef").is_some()));
        }
    }
    // In a protected file only the index is not scrambled, and what looks like a checksum can be anything.
    let clear = find(bytes, b"/Encrypt").is_none();
    let (next, total, wrong) = (AtomicUsize::new(0), AtomicUsize::new(0), Mutex::new(Vec::new()));
    std::thread::scope(|scope| {
        for _ in 0..std::thread::available_parallelism().map_or(2, |n| n.get().min(6)).min(packs.len()) {
            scope.spawn(|| {
                while let Some(&(start, index)) = packs.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let left = limits::PACKS.saturating_sub(total.load(Ordering::Relaxed));
                    let Ok((pack, size)) = zlib(&bytes[start..], left) else {
                        total.store(limits::PACKS + 1, Ordering::Relaxed);
                        return;
                    };
                    total.fetch_add(pack.bytes.len(), Ordering::Relaxed);
                    let (end, sum) = (start + size, checksum(&pack.bytes));
                    // Plain text can look like a pack, so it has to begin and to end as one. A mistake here would write on
                    // some other object.
                    let begins = crate::unpack::is_zlib(&bytes[start..]);
                    let ends = |rest: &[u8]| rest.trim_ascii_start().starts_with(b"endstream");
                    let there = bytes.get(end..end + 4).filter(|_| begins && ends(&bytes[end + 4..]));
                    if (clear || index) && pack.whole && there.is_some_and(|there| there != sum) {
                        wrong.lock().unwrap().push((end, sum));
                    }
                }
            });
        }
    });
    if total.into_inner() > limits::PACKS {
        return Err(Error::Refused(format!("it asks for more than {} MB of memory just to open it", limits::PACKS >> 20)));
    }
    let wrong = wrong.into_inner().unwrap();
    if wrong.is_empty() {
        return Ok(None);
    }
    let mut mended = bytes.to_vec();
    wrong.into_iter().for_each(|(end, sum)| mended[end..end + 4].copy_from_slice(&sum));
    Ok(Some(mended))
}

pub fn find(bytes: &[u8], what: &[u8]) -> Option<usize> {
    let mut from = 0;
    loop {
        from += bytes.get(from..)?.iter().position(|b| *b == what[0])?;
        if bytes[from..].starts_with(what) {
            return Some(from);
        }
        from += 1;
    }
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
        for pair in array(doc, node, leaf).as_chunks::<2>().0 {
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
/// one name with other letters turns all of them into UTF-16. The names come decoded and without repeats.
pub fn label_tree(mut entries: Vec<(String, Object)>) -> Dictionary {
    let plain = entries.iter().all(|(k, _)| k.is_ascii());
    let encode = |k: &str| if plain { k.as_bytes().to_vec() } else { utf16(k) };
    entries.sort_by_cached_key(|(k, _)| encode(k));
    let flat = entries.into_iter().flat_map(|(k, v)| [Object::string_literal(encode(&k)), v]).collect::<Vec<_>>();
    one("Names", flat)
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

/// A string that a person wrote or reads, which without a mark is in PDFDocEncoding. It is Latin-1 with other dashes, quotes
/// and a few letters where that has nothing. Names of objects are not, see [`text`].
pub fn said(bytes: &[u8]) -> String {
    const LOW: [char; 8] = ['˘', 'ˇ', 'ˆ', '˙', '˝', '˛', '˚', '˜'];
    #[rustfmt::skip]
    const HIGH: [char; 31] = [
        '•', '†', '‡', '…', '—', '–', 'ƒ', '⁄', '‹', '›', '−', '‰', '„', '“', '”', '‘', '’', '‚', '™', 'ﬁ', 'ﬂ', 'Ł', 'Œ', 'Š', 'Ÿ',
        'Ž', 'ı', 'ł', 'œ', 'š', 'ž',
    ];
    if matches!(bytes, [0xFE, 0xFF, ..] | [0xFF, 0xFE, ..] | [0xEF, 0xBB, 0xBF, ..]) {
        return text(bytes);
    }
    let one = |&b: &u8| match b {
        0x18..=0x1F => LOW[b as usize - 0x18],
        0x80..=0x9E => HIGH[b as usize - 0x80],
        0xA0 => '€',
        _ => b as char,
    };
    bytes.iter().map(one).collect()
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
        Object::Stream(s) => unpack(s, 16 << 20).ok().map(|u| u.bytes),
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

/// Takes the claim to conform with `standard` off a file that is written again.
pub fn drop_claims(doc: &mut Document, standard: &str) {
    let id = doc.catalog().ok().and_then(|c| c.get(b"Metadata").ok()?.as_reference().ok());
    if let Some(Object::Stream(stream)) = id.and_then(|id| doc.objects.get_mut(&id)) {
        if let Some(xmp) = whole(stream, 16 << 20) {
            stream.set_plain_content(unclaim(&xmp, standard));
        }
    }
}

/// Writes the whole file again. Object streams make it smaller, but PDF/A-1 forbids them. A file that was protected
/// stays so, with the same passwords and the same limits, unless its `encryption_state` was taken off before.
pub fn write(doc: &mut Document) -> Result<Vec<u8>> {
    doc.trailer.remove(b"Prev");
    doc.trailer.remove(b"XRefStm");
    // Containers of the old file, which the writer leaves out but would still count.
    doc.objects.retain(|_, o| !matches!(o.type_name(), Ok(b"ObjStm" | b"XRef")));
    settle_identity(doc)?;
    renumber(doc);
    if let Some(state) = doc.encryption_state.take() {
        return write_protected(doc, &state);
    }
    let modern = !claims(doc).iter().any(|c| c.starts_with("PDF/A-1"));
    let options = SaveOptions { use_object_streams: modern, use_xref_streams: modern, ..Default::default() };
    if !modern {
        doc.reference_table.cross_reference_type = lopdf::xref::XrefType::CrossReferenceTable;
    }
    let mut out = Vec::new();
    doc.save_with_options(&mut out, options)?;
    Ok(out)
}

/// Numbers the objects from one, with no gaps. A few pages of a big file would keep numbers over what qpdf believes of so
/// few bytes, and it refuses the file. What pointed to nothing says so, or it would point to another object.
fn renumber(doc: &mut Document) {
    fn point(object: &mut Object, new: &HashMap<ObjectId, u32>) {
        match object {
            Object::Reference(id) => match new.get(id) {
                Some(&number) => *id = (number, 0),
                None => *object = Object::Null,
            },
            Object::Array(items) => items.iter_mut().for_each(|o| point(o, new)),
            Object::Dictionary(d) => d.iter_mut().for_each(|(_, o)| point(o, new)),
            Object::Stream(s) => s.dict.iter_mut().for_each(|(_, o)| point(o, new)),
            _ => {}
        }
    }
    let new: HashMap<ObjectId, u32> = doc.objects.keys().copied().zip(1..).collect();
    doc.objects = std::mem::take(&mut doc.objects)
        .into_iter()
        .map(|(id, mut object)| {
            point(&mut object, &new);
            ((new[&id], 0), object)
        })
        .collect();
    doc.trailer.iter_mut().for_each(|(_, o)| point(o, &new));
    doc.max_id = new.len() as u32;
}

/// The two strings that identify a file. In a protected one they are part of the lock, so they cannot be other objects,
/// which are read once it is open. One that cannot be understood is of no use, and a protected file needs one.
fn settle_identity(doc: &mut Document) -> Result<()> {
    let part = |at: usize| match array(doc, &doc.trailer, b"ID").get(at).map(|p| get(doc, p)) {
        Some(whole @ Object::String(bytes, _)) if !bytes.is_empty() => Some(whole.clone()),
        _ => None,
    };
    let identity = match (part(0), part(1)) {
        (Some(first), second) => Some([first.clone(), second.unwrap_or(first)]),
        // Before AES-256 the key came from it, and it has to stay as it was, even empty.
        _ if doc.encryption_state.as_ref().is_some_and(|s| s.revision() < 5) => return Ok(()),
        _ if doc.encryption_state.is_some() => {
            let mut id = [0; 16];
            getrandom::fill(&mut id).map_err(|e| Error::Engine(e.to_string()))?;
            Some([0; 2].map(|_| Object::String(id.to_vec(), lopdf::StringFormat::Hexadecimal)))
        }
        _ => None,
    };
    match identity {
        Some(identity) => doc.trailer.set("ID", identity.to_vec()),
        None => drop(doc.trailer.remove(b"ID")),
    }
    Ok(())
}

/// lopdf writes the objects of a protected file one by one, which doubles files made of many small ones. Here they go
/// in packs, as in a file without a password, and each pack is encrypted whole.
fn write_protected(doc: &Document, state: &EncryptionState) -> Result<Vec<u8>> {
    let damaged = |e: lopdf::encryption::DecryptionError| Error::Engine(format!("encrypting: {e}"));
    let version = if doc.version.as_str() < "1.5" { "1.5" } else { doc.version.as_str() };
    let mut out = format!("%PDF-{version}\n%\u{e9}\u{e9}\u{e9}\u{e9}\n").into_bytes();
    // For each object: 1, where it is and its generation; or 2, its pack and its place in it.
    let mut index: BTreeMap<u32, (u8, u32, u16)> = BTreeMap::new();
    let mut put = |out: &mut Vec<u8>, id: ObjectId, object: &Object| -> Result<()> {
        let at = u32::try_from(out.len()).map_err(|_| Error::Refused("the result is larger than 4 GB".into()))?;
        index.insert(id.0, (1, at, id.1));
        out.extend(format!("{} {} obj\n", id.0, id.1).bytes());
        Writer::write_object(out, object)?;
        out.extend(b"\nendobj\n");
        Ok(())
    };
    let mut last = doc.max_id;
    let mut next = || {
        last += 1;
        last
    };
    let small: Vec<ObjectId> =
        doc.objects.iter().filter(|(&id, o)| ObjectStream::can_be_compressed(id, o, doc)).map(|(&id, _)| id).collect();
    let mut packs = Vec::new();
    for members in small.chunks(200) {
        let mut stream = ObjectStream::builder().max_objects(members.len()).compression_level(9).build();
        for id in members {
            stream.add_object(*id, doc.objects[id].clone())?;
        }
        let (id, mut object) = (next(), Object::Stream(stream.to_stream_object()?));
        encrypt_object(state, (id, 0), &mut object).map_err(damaged)?;
        put(&mut out, (id, 0), &object)?;
        packs.push((id, members));
    }
    let packed: HashSet<&ObjectId> = small.iter().collect();
    for (id, object) in doc.objects.iter().filter(|(id, _)| !packed.contains(id)) {
        let mut object = object.clone();
        encrypt_object(state, *id, &mut object).map_err(damaged)?;
        put(&mut out, *id, &object)?;
    }
    // The values that check a password are the only thing never encrypted, with the index.
    let lock = (next(), 0);
    put(&mut out, lock, &Object::Dictionary(state.encode().map_err(damaged)?))?;
    for (pack, members) in packs {
        for (place, id) in members.iter().enumerate() {
            index.insert(id.0, (2, pack, place as u16));
        }
    }

    let (id, start) = (next(), out.len());
    index.insert(id, (1, start as u32, 0));
    let mut ranges: Vec<Object> = Vec::new();
    let mut content = Vec::with_capacity(index.len() * 7);
    let mut run = (0u32, 0i64);
    for (&id, &(kind, at, place)) in &index {
        if run.1 > 0 && id != run.0 + run.1 as u32 {
            ranges.extend([i64::from(run.0).into(), run.1.into()]);
            run.1 = 0;
        }
        if run.1 == 0 {
            run.0 = id;
        }
        run.1 += 1;
        content.push(kind);
        content.extend(at.to_be_bytes());
        content.extend(place.to_be_bytes());
    }
    ranges.extend([i64::from(run.0).into(), run.1.into()]);
    let mut trailer = doc.trailer.clone();
    for name in [&b"Filter"[..], b"DecodeParms", b"Length", b"W", b"Index", b"Type", b"Prev", b"XRefStm"] {
        trailer.remove(name);
    }
    trailer.set("Type", "XRef");
    trailer.set("Size", i64::from(id) + 1);
    trailer.set("W", vec![1.into(), 4.into(), 2.into()]);
    trailer.set("Index", ranges);
    trailer.set("Encrypt", lock);
    let mut table = lopdf::Stream::new(trailer, content);
    table.compress()?;
    out.extend(format!("{id} 0 obj\n").bytes());
    Writer::write_object(&mut out, &Object::Stream(table))?;
    out.extend(format!("\nendobj\nstartxref\n{start}\n%%EOF\n").bytes());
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
    pub fn new(bytes: &[u8], file: File) -> Result<Self> {
        let doc = file.doc;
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

    /// An object that these changes already touched or added.
    pub fn changed(&self, id: ObjectId) -> Option<&Object> {
        self.file.new_document.objects.get(&id)
    }

    /// An object as it is now, changed or not.
    pub fn now(&self, id: ObjectId) -> Result<&Dictionary> {
        let changed = &self.file.new_document;
        Ok(if changed.has_object(id) { changed } else { self.before() }.get_dictionary(id)?)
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
            return write(&mut whole);
        }
        let mut out = Vec::new();
        self.file.save_to(&mut out)?;
        Ok(out)
    }
}
