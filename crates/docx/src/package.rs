//! OPC package: zip entries, relationships and content types. Entries nobody
//! edits are copied to the output still compressed.

use std::collections::{BTreeSet, HashMap};
use std::io::{Cursor, Read, Write};
use std::sync::Arc;

use crate::error::{Error, Result};
use crate::ns;
use crate::xml::{escape_attr, Doc, Patch};

pub const CONTENT_TYPES: &str = "[Content_Types].xml";
const RELATIONSHIPS: &str = "application/vnd.openxmlformats-package.relationships+xml";
pub const REL_BASE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const REL_BASE_STRICT: &str = "http://purl.oclc.org/ooxml/officeDocument/relationships/";
pub const EXTERNAL: &str = "external ";
const XML_DECL: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

/// Uncompressed size of a whole package, and of one XML part.
const MAX_TOTAL: u64 = if cfg!(test) { 3 << 20 } else { 2 << 30 };
const MAX_PART: u64 = if cfg!(test) { 1 << 20 } else { 512 << 20 };
const MAX_ENTRIES: usize = 50_000;

type Archive = zip::ZipArchive<Cursor<Arc<[u8]>>>;

#[derive(Clone)]
pub struct Package {
    archive: Archive,
    /// Entry names, normalized, by zip index.
    names: Vec<String>,
    /// Lowercase name to zip index: part names are case-insensitive.
    index: HashMap<String, usize>,
}

/// New or replaced parts for one save.
#[derive(Default)]
pub struct Changes {
    /// Insertion order is kept for new entries.
    pub parts: Vec<(String, Vec<u8>)>,
    pub removed: BTreeSet<String>,
}

impl Changes {
    pub fn set(&mut self, name: &str, data: Vec<u8>) {
        self.removed.remove(name);
        match self.parts.iter_mut().find(|(n, _)| n.eq_ignore_ascii_case(name)) {
            Some((_, d)) => *d = data,
            None => self.parts.push((name.to_string(), data)),
        }
    }

    pub fn get(&self, name: &str) -> Option<&[u8]> {
        self.parts.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, d)| d.as_slice())
    }
}

impl Package {
    pub fn read(bytes: Arc<[u8]>) -> Result<Package> {
        if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
            // The directory of the container names the stream in UTF-16.
            let name: Vec<u8> = "EncryptedPackage".encode_utf16().flat_map(u16::to_le_bytes).collect();
            let encrypted = bytes.windows(name.len()).any(|w| w == name);
            return Err(if encrypted { Error::Encrypted } else { Error::Legacy });
        }
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| Error::NotDocx)?;
        if archive.len() > MAX_ENTRIES {
            return Err(Error::TooLarge);
        }
        let mut names = Vec::with_capacity(archive.len());
        let mut index = HashMap::new();
        let mut total = 0u64;
        for i in 0..archive.len() {
            let file = archive.by_index_raw(i).map_err(|_| Error::NotDocx)?;
            total = total.saturating_add(file.size());
            let name = file.name().replace('\\', "/").trim_start_matches('/').to_string();
            index.entry(name.to_ascii_lowercase()).or_insert(i);
            names.push(name);
        }
        if total > MAX_TOTAL {
            return Err(Error::TooLarge);
        }
        Ok(Package { archive, names, index })
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.names.iter().map(String::as_str)
    }

    pub fn contains(&self, name: &str) -> bool {
        self.index.contains_key(&name.to_ascii_lowercase())
    }

    /// The name as stored, for a part referenced with different case or
    /// percent-encoding.
    pub fn stored_name(&self, name: &str) -> Option<&str> {
        let find = |n: &str| self.index.get(&n.to_ascii_lowercase()).map(|&i| self.names[i].as_str());
        find(name).or_else(|| find(&percent_decode(name)))
    }

    /// The first `limit` bytes of a part.
    pub fn head(&self, name: &str, limit: usize) -> Result<Option<Vec<u8>>> {
        let Some(&i) = self.index.get(&name.to_ascii_lowercase()) else { return Ok(None) };
        let mut data = Vec::new();
        let mut archive = self.archive.clone();
        let file = archive.by_index(i).map_err(|_| Error::NotDocx)?;
        file.take(limit as u64).read_to_end(&mut data).map_err(|_| Error::NotDocx)?;
        Ok(Some(data))
    }

    pub fn get(&self, name: &str) -> Result<Option<Vec<u8>>> {
        let Some(&i) = self.index.get(&name.to_ascii_lowercase()) else { return Ok(None) };
        // Cloning shares the bytes and the parsed directory.
        let mut archive = self.archive.clone();
        let file = archive.by_index(i).map_err(|_| Error::NotDocx)?;
        let mut data = Vec::with_capacity(file.size().min(32 << 20) as usize);
        // The declared size may lie, so the limit applies to what comes out.
        file.take(MAX_PART + 1).read_to_end(&mut data).map_err(|_| Error::NotDocx)?;
        if data.len() as u64 > MAX_PART {
            return Err(Error::TooLarge);
        }
        Ok(Some(data))
    }

    pub fn text(&self, name: &str) -> Result<Option<String>> {
        self.get(name)?.map(|d| decode_xml(d, name)).transpose()
    }

    pub fn rels(&self, part: &str) -> Vec<Rel> {
        self.text(&rels_path(part)).ok().flatten().map(|x| parse_rels(&x)).unwrap_or_default()
    }

    /// The content types once every `.rels` that is written has one. Some files name each of theirs and give the
    /// extension no type, and Word refuses a package with a part that has none.
    fn types_for_rels(&self, changes: &Changes) -> Result<Option<Vec<u8>>> {
        let mut written = changes.parts.iter().map(|(name, _)| name).filter(|name| name.to_ascii_lowercase().ends_with(".rels")).peekable();
        if written.peek().is_none() {
            return Ok(None);
        }
        let text = match changes.get(CONTENT_TYPES) {
            Some(data) => Some(String::from_utf8_lossy(data).into_owned()),
            None => self.text(CONTENT_TYPES)?,
        };
        let Some(mut types) = text.map(ContentTypes::parse).transpose()? else { return Ok(None) };
        if written.all(|name| types.of(name).is_some()) {
            return Ok(None);
        }
        types.add_default("rels", RELATIONSHIPS);
        Ok(Some(types.write().into_bytes()))
    }

    /// Rewrites the package. Untouched entries keep their compressed bytes. All that is saved goes out through here.
    pub fn write(&self, changes: &Changes) -> Result<Vec<u8>> {
        let fail = |_| Error::Invalid("could not write the package".into());
        let types = self.types_for_rels(changes)?;
        let size: usize = changes.parts.iter().map(|(_, d)| d.len() / 4).sum();
        let mut out = zip::ZipWriter::new(Cursor::new(Vec::with_capacity(size + (1 << 20))));
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut archive = self.archive.clone();
        let mut done: BTreeSet<String> = BTreeSet::new();
        for (i, name) in self.names.iter().enumerate() {
            if name.is_empty() || name.ends_with('/') || !done.insert(name.to_ascii_lowercase()) {
                continue;
            }
            if changes.removed.iter().any(|r| r.eq_ignore_ascii_case(name)) {
                continue;
            }
            let own_types = types.as_deref().filter(|_| name.eq_ignore_ascii_case(CONTENT_TYPES));
            if let Some(data) = own_types.or_else(|| changes.get(name)) {
                out.start_file(name.as_str(), options).map_err(fail)?;
                out.write_all(data).map_err(|_| Error::Invalid("could not write the package".into()))?;
            } else {
                let file = archive.by_index_raw(i).map_err(|_| Error::NotDocx)?;
                out.raw_copy_file_rename(file, name.as_str()).map_err(fail)?;
            }
        }
        for (name, data) in changes.parts.iter().filter(|(n, _)| !done.contains(&n.to_ascii_lowercase())) {
            out.start_file(name.as_str(), options).map_err(fail)?;
            out.write_all(data).map_err(|_| Error::Invalid("could not write the package".into()))?;
        }
        Ok(out.finish().map_err(fail)?.into_inner())
    }
}

/// Builds a package from scratch.
pub fn build(parts: &[(&str, &str)]) -> Result<Vec<u8>> {
    let fail = |_| Error::Invalid("could not write the package".into());
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in parts {
        out.start_file(*name, options).map_err(fail)?;
        out.write_all(data.as_bytes()).map_err(|_| Error::Invalid("could not write the package".into()))?;
    }
    Ok(out.finish().map_err(fail)?.into_inner())
}

/// Decodes UTF-8 or UTF-16 (by BOM or by its first bytes).
pub fn decode_xml(bytes: Vec<u8>, part: &str) -> Result<String> {
    let utf16 = match bytes.get(..2) {
        Some([0xFF, 0xFE]) | Some([b'<', 0]) => Some(u16::from_le_bytes as fn([u8; 2]) -> u16),
        Some([0xFE, 0xFF]) | Some([0, b'<']) => Some(u16::from_be_bytes as fn([u8; 2]) -> u16),
        _ => None,
    };
    if let Some(unit) = utf16 {
        let units: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| unit(*c)).collect();
        let text = String::from_utf16_lossy(&units);
        let text = text.trim_start_matches('\u{feff}');
        // The declared encoding would be wrong once written as UTF-8.
        let body = text.strip_prefix("<?xml").and_then(|t| t.split_once("?>")).map_or(text, |(_, b)| b);
        return Ok(format!("{XML_DECL}{}", body.trim_start()));
    }
    match String::from_utf8(bytes) {
        Ok(text) => Ok(text),
        Err(e) => {
            let bytes = e.into_bytes();
            let head = String::from_utf8_lossy(&bytes[..bytes.len().min(120)]).to_ascii_lowercase();
            if head.contains("iso-8859-1") || head.contains("windows-1252") {
                let text: String = bytes.iter().map(|&b| b as char).collect();
                let body = text.split_once("?>").map_or(text.as_str(), |(_, b)| b);
                return Ok(format!("{XML_DECL}{}", body.trim_start()));
            }
            Err(Error::Xml { part: part.to_string(), message: "invalid UTF-8".into() })
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rel {
    pub id: String,
    pub rel_type: String,
    pub target: String,
    pub external: bool,
}

pub fn parse_rels(text: &str) -> Vec<Rel> {
    let Ok(doc) = Doc::parse(text) else { return Vec::new() };
    let Some(root) = doc.root() else { return Vec::new() };
    doc.elements(root)
        .filter(|&e| doc.local(e) == "Relationship")
        .filter_map(|e| {
            Some(Rel {
                id: doc.plain(e, "Id")?.into_owned(),
                rel_type: doc.plain(e, "Type")?.into_owned(),
                target: doc.plain(e, "Target")?.into_owned(),
                external: doc.plain(e, "TargetMode").is_some_and(|m| m.eq_ignore_ascii_case("external")),
            })
        })
        .collect()
}

/// `word/document.xml` to `word/_rels/document.xml.rels`; `""` to `_rels/.rels`.
pub fn rels_path(part: &str) -> String {
    match part.rsplit_once('/') {
        Some((dir, file)) => format!("{dir}/_rels/{file}.rels"),
        None => format!("_rels/{part}.rels"),
    }
}

/// Resolves a relationship target against its source part.
pub fn resolve_target(source: &str, target: &str) -> String {
    let target = target.split('#').next().unwrap_or(target).replace('\\', "/");
    let mut segments: Vec<&str> = Vec::new();
    if !target.starts_with('/') {
        if let Some((dir, _)) = source.rsplit_once('/') {
            segments.extend(dir.split('/'));
        }
    }
    for p in target.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            p => segments.push(p),
        }
    }
    segments.join("/")
}

/// Relative target from a source part to a target part.
pub fn relative_target(source: &str, target: &str) -> String {
    let from: Vec<&str> = source.rsplit_once('/').map_or(Vec::new(), |(d, _)| d.split('/').collect());
    let to: Vec<&str> = target.split('/').collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count().min(to.len() - 1);
    let mut out = vec![".."; from.len() - common];
    out.extend(&to[common..]);
    out.join("/")
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(c) => {
                out.push(c);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Relationships of one part, with additions pending.
#[derive(Clone)]
pub struct RelTable {
    pub part: String,
    pub rels: Vec<Rel>,
    original: usize,
    removed: Vec<String>,
    strict: bool,
}

impl RelTable {
    pub fn new(part: &str, rels: Vec<Rel>, strict: bool) -> RelTable {
        RelTable { part: part.to_string(), original: rels.len(), rels, removed: Vec::new(), strict }
    }

    pub fn get(&self, id: &str) -> Option<&Rel> {
        self.rels.iter().find(|r| r.id == id)
    }

    /// Target part of an internal relationship.
    pub fn target(&self, id: &str) -> Option<String> {
        self.get(id).filter(|r| !r.external).map(|r| resolve_target(&self.part, &r.target))
    }

    pub fn find_kind(&self, kind: &str) -> Option<&Rel> {
        self.rels.iter().find(|r| ns::rel_kind(&r.rel_type) == kind && !r.external)
    }

    fn add(&mut self, rel_type: String, target: String, external: bool) -> String {
        if let Some(r) = self.rels.iter().find(|r| r.external == external && r.target == target && r.rel_type == rel_type) {
            return r.id.clone();
        }
        let next = self.rels.iter().filter_map(|r| r.id.strip_prefix("rId")?.parse::<u32>().ok()).max().unwrap_or(0).saturating_add(1);
        let id = format!("rId{next}");
        self.rels.push(Rel { id: id.clone(), rel_type, target, external });
        id
    }

    fn full_type(&self, kind: &str) -> String {
        let kind = [REL_BASE, REL_BASE_STRICT].iter().find_map(|base| kind.strip_prefix(base)).unwrap_or(kind);
        if kind.contains(':') {
            return kind.to_string();
        }
        format!("{}{kind}", if self.strict { REL_BASE_STRICT } else { REL_BASE })
    }

    /// Relationship to a part, reusing one that exists. `kind` is the last
    /// segment of an Office relationship type, or a full type URI.
    pub fn link_part(&mut self, kind: &str, target: &str) -> String {
        let short = ns::rel_kind(kind);
        let found = self.rels.iter().find(|r| {
            !r.external && ns::rel_kind(&r.rel_type) == short && resolve_target(&self.part, &r.target).eq_ignore_ascii_case(target)
        });
        if let Some(r) = found {
            return r.id.clone();
        }
        let target = relative_target(&self.part, target);
        self.add(self.full_type(kind), target, false)
    }

    pub fn link_external(&mut self, kind: &str, target: &str) -> String {
        self.add(self.full_type(kind), target.to_string(), true)
    }

    /// What a relationship leads to: the name of a part, or the type and the address of
    /// something outside. Content that goes to another story or document carries it.
    pub fn link_of(&self, id: &str) -> Option<String> {
        let rel = self.get(id)?;
        if rel.external {
            Some(format!("{EXTERNAL}{} {}", rel.rel_type, rel.target))
        } else {
            self.target(id)
        }
    }

    /// A relationship for what [`RelTable::link_of`] gave. `kind` tells the type of a part.
    pub fn link(&mut self, link: &str, kind: impl Fn(&str) -> Option<String>) -> Option<String> {
        if let Some((kind, target)) = link.strip_prefix(EXTERNAL).and_then(|l| l.split_once(' ')) {
            return Some(self.link_external(kind, target));
        }
        Some(self.link_part(&kind(link)?, link))
    }

    /// Takes out relationships added since the original.
    pub fn forget(&mut self, gone: impl Fn(&Rel) -> bool) {
        let mut at = 0;
        let original = self.original;
        self.rels.retain(|r| {
            at += 1;
            at <= original || !gone(r)
        });
    }

    pub fn changed(&self) -> bool {
        self.rels.len() > self.original || self.has_removed()
    }

    pub fn has_removed(&self) -> bool {
        !self.removed.is_empty()
    }

    pub fn remove(&mut self, gone: &[Rel]) {
        let is_gone = |r: &Rel| gone.iter().any(|g| g.id == r.id);
        self.original -= self.rels[..self.original].iter().filter(|r| is_gone(r)).count();
        self.removed.extend(gone.iter().map(|r| r.id.clone()));
        self.rels.retain(|r| !is_gone(r));
    }

    /// The `.rels` part: the original text without what was removed, and the additions at the end.
    pub fn write(&self, original: Option<&str>) -> String {
        let mut added = String::new();
        for r in &self.rels[self.original..] {
            let mode = if r.external { " TargetMode=\"External\"" } else { "" };
            added.push_str(&format!(
                "<Relationship Id=\"{}\" Type=\"{}\" Target=\"{}\"{mode}/>",
                escape_attr(&r.id),
                escape_attr(&r.rel_type),
                escape_attr(&r.target)
            ));
        }
        if let Some(doc) = original.and_then(|o| Doc::parse(o).ok()) {
            if let Some(root) = doc.root() {
                let name = &doc.src[doc.span(root)];
                let name = name[1..].split(|c: char| c.is_whitespace() || c == '/' || c == '>').next().unwrap_or_default();
                if let Some((prefix, _)) = name.split_once(':') {
                    added = added.replace("<Relationship ", &format!("<{prefix}:Relationship "));
                }
                let mut patch = Patch::new(&doc);
                let gone = |id: &str| self.removed.iter().any(|r| r == id);
                doc.elements(root).filter(|&e| doc.plain(e, "Id").is_some_and(|id| gone(&id))).for_each(|e| patch.remove(e));
                if !added.is_empty() {
                    patch.append(root, &added);
                }
                return patch.finish();
            }
        }
        format!("{XML_DECL}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{added}</Relationships>")
    }
}

/// `[Content_Types].xml` with additions pending.
pub struct ContentTypes {
    original: String,
    defaults: Vec<(String, String)>,
    overrides: Vec<(String, String)>,
    added: String,
    removed: Vec<String>,
}

impl ContentTypes {
    pub fn parse(text: String) -> Result<ContentTypes> {
        let mut defaults = Vec::new();
        let mut overrides = Vec::new();
        {
            let doc = Doc::parse(&text).map_err(|e| Error::Xml { part: CONTENT_TYPES.into(), message: e.message.into() })?;
            for e in doc.elements(doc.root().unwrap_or_default()) {
                let Some(ct) = doc.plain(e, "ContentType") else { continue };
                match doc.local(e) {
                    "Default" => defaults.extend(doc.plain(e, "Extension").map(|x| (x.to_ascii_lowercase(), ct.into_owned()))),
                    "Override" => overrides
                        .extend(doc.plain(e, "PartName").map(|p| (p.trim_start_matches('/').to_ascii_lowercase(), ct.into_owned()))),
                    _ => {}
                }
            }
        }
        Ok(ContentTypes { original: text, defaults, overrides, added: String::new(), removed: Vec::new() })
    }

    pub fn of(&self, part: &str) -> Option<&str> {
        let part = part.to_ascii_lowercase();
        if let Some((_, ct)) = self.overrides.iter().find(|(p, _)| *p == part) {
            return Some(ct);
        }
        let ext = part.rsplit_once('.')?.1;
        self.defaults.iter().find(|(e, _)| e == ext).map(|(_, ct)| ct.as_str())
    }

    pub fn ensure(&mut self, part: &str, content_type: &str) {
        if self.of(part) == Some(content_type) {
            return;
        }
        let ext = part.rsplit_once('.').map_or("", |(_, e)| e).to_ascii_lowercase();
        // Images share an extension default, as Word writes them.
        if content_type.starts_with("image/") && !self.defaults.iter().any(|(e, _)| *e == ext) {
            self.add_default(&ext, content_type);
            return;
        }
        self.added.push_str(&format!("<Override PartName=\"/{}\" ContentType=\"{}\"/>", escape_attr(part), escape_attr(content_type)));
        self.overrides.push((part.to_ascii_lowercase(), content_type.to_string()));
    }

    fn add_default(&mut self, extension: &str, content_type: &str) {
        self.added.push_str(&format!("<Default Extension=\"{}\" ContentType=\"{}\"/>", escape_attr(extension), escape_attr(content_type)));
        self.defaults.push((extension.to_string(), content_type.to_string()));
    }

    pub fn changed(&self) -> bool {
        !self.added.is_empty() || !self.removed.is_empty()
    }

    /// Forgets the type of a part that leaves the package.
    pub fn remove(&mut self, part: &str) {
        let part = part.to_ascii_lowercase();
        if let Some(at) = self.overrides.iter().position(|(p, _)| *p == part) {
            self.overrides.remove(at);
            self.removed.push(part);
        }
    }

    pub fn write(&self) -> String {
        let Ok(doc) = Doc::parse(&self.original) else { return self.original.clone() };
        let Some(root) = doc.root() else { return self.original.clone() };
        let name = &doc.src[doc.span(root)];
        let name = name[1..].split(|c: char| c.is_whitespace() || c == '/' || c == '>').next().unwrap_or_default();
        let mut added = self.added.clone();
        if let Some((prefix, _)) = name.split_once(':') {
            added = added.replace("<Default ", &format!("<{prefix}:Default ")).replace("<Override ", &format!("<{prefix}:Override "));
        }
        let mut patch = Patch::new(&doc);
        let gone = |name: &str| self.removed.iter().any(|r| r.eq_ignore_ascii_case(name.trim_start_matches('/')));
        doc.elements(root).filter(|&e| doc.plain(e, "PartName").is_some_and(|n| gone(&n))).for_each(|e| patch.remove(e));
        if !added.is_empty() {
            patch.append(root, &added);
        }
        patch.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_arithmetic() {
        assert_eq!(rels_path("word/document.xml"), "word/_rels/document.xml.rels");
        assert_eq!(rels_path(""), "_rels/.rels");
        assert_eq!(resolve_target("word/document.xml", "../customXml/item1.xml"), "customXml/item1.xml");
        assert_eq!(resolve_target("word/document.xml", "/word/styles.xml"), "word/styles.xml");
        assert_eq!(resolve_target("word/document.xml", "../../../x"), "x");
        for (s, t) in
            [("word/document.xml", "word/media/image1.png"), ("word/a/b.xml", "word/media/c.png"), ("document.xml", "media/i.png")]
        {
            assert_eq!(resolve_target(s, &relative_target(s, t)), t);
        }
    }

    #[test]
    fn rels_and_types_append_without_rewriting() {
        let src = r#"<p:Relationships xmlns:p="http://schemas.openxmlformats.org/package/2006/relationships"><p:Relationship Id="rId7" Type="x/image" Target="media/a.png"/></p:Relationships>"#;
        let mut t = RelTable::new("word/document.xml", parse_rels(src), false);
        assert_eq!(t.link_part("image", "word/media/a.png"), "rId7");
        assert!(!t.changed());
        assert_eq!(t.link_external("hyperlink", "https://a.b/?c=1&d"), "rId8");
        let out = t.write(Some(src));
        assert!(out.starts_with(&src[..150]));
        assert_eq!(parse_rels(&out), t.rels);
        let mut ct = ContentTypes::parse("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>".into()).unwrap();
        ct.ensure("word/media/i.png", "image/png");
        ct.ensure("word/comments.xml", "c");
        let again = ContentTypes::parse(ct.write()).unwrap();
        assert_eq!((again.of("word/media/z.PNG"), again.of("word/comments.xml")), (Some("image/png"), Some("c")));
    }

    #[test]
    fn utf16_and_garbage() {
        let utf16: Vec<u8> =
            "\u{feff}<?xml version=\"1.0\" encoding=\"UTF-16\"?><a>é</a>".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert!(decode_xml(utf16, "x").unwrap().ends_with("<a>é</a>"));
        assert!(matches!(Package::read(Arc::from(&b"PK\x03\x04junk"[..])), Err(Error::NotDocx)));
        assert!(matches!(Package::read(Arc::from(&[0xD0u8, 0xCF, 0x11, 0xE0, 1][..])), Err(Error::Legacy)));
        let mut locked = vec![0xD0u8, 0xCF, 0x11, 0xE0, 1];
        locked.extend("EncryptedPackage".encode_utf16().flat_map(u16::to_le_bytes));
        assert!(matches!(Package::read(locked.into()), Err(Error::Encrypted)));
    }

    #[test]
    fn zip_bombs_stop_at_the_limit() {
        let packed = |parts: usize| {
            let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
            for i in 0..parts {
                zip.start_file(format!("{i}.xml"), zip::write::SimpleFileOptions::default()).unwrap();
                std::io::Write::write_all(&mut zip, &vec![b' '; MAX_PART as usize + 1]).unwrap();
            }
            zip.finish().unwrap().into_inner()
        };
        let mut one = packed(1);
        assert!(one.len() < 10_000);
        let read = |bytes: Vec<u8>| Package::read(bytes.into()).and_then(|p| p.get("0.xml"));
        assert!(matches!(read(one.clone()), Err(Error::TooLarge)));
        assert!(matches!(read(packed(4)), Err(Error::TooLarge)));
        // A directory that declares a tiny size does not help.
        let at = one.windows(4).position(|w| w == b"PK\x01\x02").unwrap() + 24;
        one[at..at + 4].copy_from_slice(&5u32.to_le_bytes());
        assert!(!matches!(read(one), Ok(Some(d)) if d.len() as u64 > MAX_PART));
    }
}
