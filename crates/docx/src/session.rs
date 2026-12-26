//! Opening a package and saving edits back into it.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::SystemTime;

use crate::copies::{owns_any, separate_objects, Copier};
use crate::error::{Error, Result};
use crate::hash::identity;
use crate::ids::Ids;
use crate::media;
use crate::model::*;
use crate::ns::{self, Ns};
use crate::package::{parse_rels, rels_path, resolve_target, Changes, ContentTypes, Package, RelTable, CONTENT_TYPES};
use crate::parts::*;
use crate::read::{raw_inline, Found, Reader};
use crate::theme::Theme;
use crate::transfer::{reached, Added, Parts};
use crate::unused;
use crate::write::{Shared, Writer};
use crate::xml::{canonicalize, escape_attr, seal, Doc, Id, Patch};

const REL_COMMENTS_EXTENDED: &str = "http://schemas.microsoft.com/office/2011/relationships/commentsExtended";
const CT_WML: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const W15: &str = "http://schemas.microsoft.com/office/word/2012/wordml";
const DECL: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
/// Enough for the pixel size of nearly every image.
const IMAGE_HEAD: usize = 256 << 10;

/// An open document. It always holds the package as it was opened, and every
/// save applies the whole edited state to it, so saves never build on each
/// other.
pub struct Session {
    bytes: Arc<[u8]>,
    pub(crate) package: Package,
    pub(crate) main: String,
    pub(crate) added: BTreeMap<String, Added>,
}

/// Text of a part, ready to parse.
struct Source {
    name: String,
    text: String,
    rels: RelTable,
}

struct StorySource {
    id: String,
    kind: StoryKind,
    source: Source,
}

/// Every part the document model is built from.
struct Sources {
    strict: bool,
    theme: Theme,
    body: Source,
    stories: Vec<StorySource>,
    styles: Option<Source>,
    numbering: Option<Source>,
    settings: Option<Source>,
    footnotes: Option<Source>,
    endnotes: Option<Source>,
    comments: Option<Source>,
    extended: Option<Source>,
}

struct Part<'a> {
    source: &'a Source,
    doc: Doc<'a>,
    found: Found,
    /// Elements by note or comment id.
    elements: HashMap<String, Id>,
}

/// The package read into the document model, with the origins of its blocks.
struct Original<'a> {
    body: Part<'a>,
    container: Id,
    final_section: Option<Id>,
    stories: Vec<Part<'a>>,
    footnotes: Option<Part<'a>>,
    endnotes: Option<Part<'a>>,
    comments: Option<Part<'a>>,
    styles: Option<Doc<'a>>,
    style_lists: HashMap<String, String>,
    style_levels: StyleLevels,
    /// Paragraph id of the last paragraph of each comment.
    para_ids: HashMap<String, String>,
    node: Node,
    parts: DocumentParts,
}

/// Deep documents need more stack than a default thread has.
fn on_large_stack<T: Send>(f: impl FnOnce() -> Result<T> + Send) -> Result<T> {
    std::thread::scope(|s| {
        let handle = std::thread::Builder::new()
            .stack_size(64 << 20)
            .spawn_scoped(s, f)
            .map_err(|_| Error::Invalid("could not start a thread".into()))?;
        handle.join().unwrap_or_else(|_| Err(Error::Invalid("internal error".into())))
    })
}

/// Opens a `.docx`, `.docm`, `.dotx` or `.dotm` package.
pub fn open(bytes: impl Into<Arc<[u8]>>) -> Result<(Session, OpenedDocument)> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let bytes: Arc<[u8]> = bytes.into();
    let package = Package::read(bytes.clone())?;
    let main = package
        .rels("")
        .iter()
        .find(|r| ns::rel_kind(&r.rel_type) == "officeDocument" && !r.external)
        .and_then(|r| package.stored_name(&resolve_target("", &r.target)).map(str::to_string))
        .or_else(|| package.stored_name("word/document.xml").map(str::to_string))
        .ok_or_else(|| Error::MissingPart("word/document.xml".into()))?;
    let session = Session { bytes, package, main, added: BTreeMap::new() };
    let (body, parts, preserved) = on_large_stack(|| {
        let sources = session.sources()?;
        let mut o = session.read(&sources)?;
        let preserved = session.preserved(&o);
        o.parts.media = session.media_infos(&o);
        Ok((o.node, o.parts, preserved))
    })?;
    let id = format!("docx-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    Ok((session, OpenedDocument { id, body, parts, preserved }))
}

/// A new empty document: A4, modern styles.
pub fn new_blank() -> Result<(Session, OpenedDocument)> {
    open(crate::blank::package()?)
}

fn xml_error(part: &str, e: crate::xml::XmlError) -> Error {
    Error::Xml { part: part.to_string(), message: format!("{} at byte {}", e.message, e.offset) }
}

impl Session {
    /// Bytes and type of an image.
    pub fn media(&self, id: &str) -> Result<Option<(Vec<u8>, String)>> {
        let data = match self.added.get(id) {
            Some(a) => Some(a.data.clone()),
            None => self.package.get(id)?,
        };
        Ok(data.map(|d| {
            let mime = media::info(id, self.content_type(id).as_deref(), &d).mime;
            (d, mime)
        }))
    }

    /// Keeps an image for the next saves, which include it only if used.
    pub fn add_media(&mut self, bytes: Vec<u8>) -> Result<MediaInfo> {
        let (_, ext) = media::sniff(&bytes).ok_or_else(|| Error::Invalid("unknown image format".into()))?;
        if let Some((id, a)) = self.added.iter().find(|(_, a)| a.data == bytes) {
            return Ok(media::info(id, None, &a.data));
        }
        let id = self.free_name("media/image", ext, |n| self.added.contains_key(n));
        let info = media::info(&id, None, &bytes);
        self.added.insert(id, Added::image(bytes));
        Ok(info)
    }

    fn content_type(&self, part: &str) -> Option<String> {
        let types = ContentTypes::parse(self.package.text(CONTENT_TYPES).ok()??).ok()?;
        types.of(part).map(str::to_string)
    }

    pub(crate) fn is_strict(&self) -> bool {
        self.package.rels("").iter().any(|r| ns::is_strict(&r.rel_type) && ns::rel_kind(&r.rel_type) == "officeDocument")
    }

    fn folder(&self) -> String {
        self.main.rsplit_once('/').map_or(String::new(), |(d, _)| format!("{d}/"))
    }

    fn free_name(&self, stem: &str, ext: &str, taken: impl Fn(&str) -> bool) -> String {
        let folder = self.folder();
        (1..).map(|n| format!("{folder}{stem}{n}.{ext}")).find(|n| !self.package.contains(n) && !taken(n)).unwrap_or_default()
    }

    fn source(&self, name: &str, strict: bool) -> Result<Option<Source>> {
        let Some(name) = self.package.stored_name(name) else { return Ok(None) };
        let Some(text) = self.package.text(name)? else { return Ok(None) };
        let text = canonicalize(&text).unwrap_or(text);
        Ok(Some(Source { name: name.to_string(), text, rels: RelTable::new(name, self.package.rels(name), strict) }))
    }

    /// The colors that the shapes of the document were read with.
    pub(crate) fn theme(&self) -> Theme {
        let rels = RelTable::new(&self.main, self.package.rels(&self.main), self.is_strict());
        let part = rels.find_kind("theme").and_then(|r| rels.target(&r.id)).and_then(|name| self.source(&name, self.is_strict()).ok()?);
        part.map(|s| Theme::parse(&s.text)).unwrap_or_default()
    }

    fn sources(&self) -> Result<Sources> {
        let strict = self.is_strict();
        let body = self.source(&self.main, strict)?.ok_or_else(|| Error::MissingPart(self.main.clone()))?;
        let by_kind = |kind: &str| -> Result<Option<Source>> {
            match body.rels.find_kind(kind).and_then(|r| body.rels.target(&r.id)) {
                // A damaged side part is kept as it is and read as missing.
                Some(name) => Ok(self.source(&name, strict).unwrap_or(None).filter(|s| Doc::parse(&s.text).is_ok())),
                None => Ok(None),
            }
        };
        let mut stories = Vec::new();
        for r in &body.rels.rels {
            let kind = match ns::rel_kind(&r.rel_type) {
                "header" => StoryKind::Header,
                "footer" => StoryKind::Footer,
                _ => continue,
            };
            if let Some(source) =
                body.rels.target(&r.id).and_then(|n| self.source(&n, strict).ok().flatten()).filter(|s| Doc::parse(&s.text).is_ok())
            {
                stories.push(StorySource { id: r.id.clone(), kind, source });
            }
        }
        let theme = by_kind("theme")?.map(|s| Theme::parse(&s.text)).unwrap_or_default();
        Ok(Sources {
            strict,
            theme,
            stories,
            styles: by_kind("styles")?,
            numbering: by_kind("numbering")?,
            settings: by_kind("settings")?,
            footnotes: by_kind("footnotes")?,
            endnotes: by_kind("endnotes")?,
            comments: by_kind("comments")?,
            extended: by_kind("commentsExtended")?,
            body,
        })
    }

    fn read<'a>(&self, s: &'a Sources) -> Result<Original<'a>> {
        let parse = |src: &'a Source| Doc::parse(&src.text).map_err(|e| xml_error(&src.name, e));
        let mut parts = DocumentParts::default();
        let styles = s.styles.as_ref().map(parse).transpose()?;
        let style_lists = style_lists(styles.as_ref());
        let mut style_levels = StyleLevels::new();
        if let Some(n) = &s.numbering {
            (parts.numbering, style_levels) = read_numbering(&parse(n)?, &s.theme, &style_lists);
        }
        if let Some(d) = &styles {
            parts.styles = read_styles(d, &s.theme, &style_levels);
        } else {
            parts.styles.defaults = plain_letters(Defaults::default());
        }
        let settings = s.settings.as_ref().map(parse).transpose()?;
        parts.settings = read_settings(settings.as_ref(), &parts.styles);

        let doc = parse(&s.body)?;
        let container =
            doc.root().and_then(|r| doc.wchild(r, "body")).ok_or_else(|| Error::MissingPart(format!("{} (w:body)", self.main)))?;
        let mut reader = Reader::new(&doc, &s.theme, &s.body.rels);
        let node = reader.story(container);
        let found = reader.found;
        for (id, sect) in &found.sections {
            parts.sections.insert(id.clone(), read_section(&doc, Some(*sect), id));
        }
        let final_section = doc.elements(container).filter(|&c| doc.w(c) == Some("sectPr")).last();
        parts.final_section_id = format!("s{}", found.sections.len() + 1);
        parts.sections.insert(parts.final_section_id.clone(), read_section(&doc, final_section, &parts.final_section_id));
        // Unusual, but a section may name a part that is not there.
        for sect in parts.sections.values_mut() {
            sect.headers.retain(|_, id| s.stories.iter().any(|x| x.id == *id));
            sect.footers.retain(|_, id| s.stories.iter().any(|x| x.id == *id));
        }

        let mut stories = Vec::new();
        for story in &s.stories {
            let doc = parse(&story.source)?;
            let mut reader = Reader::new(&doc, &s.theme, &story.source.rels);
            let node = reader.story(doc.root().unwrap_or(0));
            parts.stories.insert(story.id.clone(), Story { kind: story.kind, doc: node });
            let found = reader.found;
            stories.push(Part { source: &story.source, doc, found, elements: HashMap::new() });
        }
        let notes = |source: &'a Option<Source>, tag: &str, out: &mut BTreeMap<String, Node>| -> Result<Option<Part<'a>>> {
            let Some(source) = source else { return Ok(None) };
            let doc = parse(source)?;
            let mut reader = Reader::new(&doc, &s.theme, &source.rels);
            let mut elements = HashMap::new();
            for n in doc.root().into_iter().flat_map(|r| doc.elements(r)).filter(|&n| doc.w(n) == Some(tag)) {
                // Separators are not notes.
                if doc.wattr(n, "type").is_some_and(|t| t != "normal") {
                    continue;
                }
                let Some(id) = doc.wattr(n, "id").map(|i| i.into_owned()) else { continue };
                out.entry(id.clone()).or_insert_with(|| reader.story(n));
                elements.entry(id).or_insert(n);
            }
            let found = reader.found;
            Ok(Some(Part { source, doc, found, elements }))
        };
        let footnotes = notes(&s.footnotes, "footnote", &mut parts.footnotes)?;
        let endnotes = notes(&s.endnotes, "endnote", &mut parts.endnotes)?;
        let mut comment_docs = BTreeMap::new();
        let comments = notes(&s.comments, "comment", &mut comment_docs)?;
        let mut para_ids = HashMap::new();
        if let Some(c) = &comments {
            let d = &c.doc;
            for (id, doc) in comment_docs {
                let e = c.elements[&id];
                let attr = |n: &str| d.wattr(e, n).map(|v| v.into_owned());
                let last = d.elements(e).filter(|&p| d.w(p) == Some("p")).last();
                if let Some(p) = last.and_then(|p| d.attr(p, Ns::W14, "paraId")) {
                    para_ids.insert(id.clone(), p.to_ascii_uppercase());
                }
                let comment = Comment {
                    id: id.clone(),
                    author: attr("author").unwrap_or_default(),
                    initials: attr("initials"),
                    date: attr("date"),
                    parent_id: None,
                    resolved: false,
                    doc,
                };
                parts.comments.insert(id, comment);
            }
            if let Some(x) = &s.extended {
                let x = parse(x)?;
                let by_para: HashMap<&str, &String> = para_ids.iter().map(|(id, p)| (p.as_str(), id)).collect();
                for e in x.root().into_iter().flat_map(|r| x.elements(r)).filter(|&e| x.is(e, Ns::W15, "commentEx")) {
                    let attr = |n: &str| x.attr(e, Ns::W15, n).map(|v| v.to_ascii_uppercase());
                    let Some(id) = attr("paraId").and_then(|p| by_para.get(p.as_str()).copied()) else { continue };
                    let parent = attr("paraIdParent").and_then(|p| by_para.get(p.as_str()).copied()).filter(|p| *p != id);
                    if let Some(c) = parts.comments.get_mut(id) {
                        c.resolved = attr("done").is_some_and(|d| d == "1" || d == "TRUE");
                        c.parent_id = parent.cloned();
                    }
                }
            }
        }
        let body = Part { source: &s.body, doc, found, elements: HashMap::new() };
        Ok(Original {
            body,
            container,
            final_section,
            stories,
            footnotes,
            endnotes,
            comments,
            styles,
            style_lists,
            style_levels,
            para_ids,
            node,
            parts,
        })
    }

    fn media_infos(&self, o: &Original) -> BTreeMap<String, MediaInfo> {
        let types = self.package.text(CONTENT_TYPES).ok().flatten().and_then(|t| ContentTypes::parse(t).ok());
        let all: BTreeSet<&String> = o.all_parts().flat_map(|p| &p.found.media).collect();
        let info = |id: &String| {
            let head = self.package.head(id, IMAGE_HEAD).ok().flatten().unwrap_or_default();
            media::info(id, types.as_ref().and_then(|t| t.of(id)), &head)
        };
        all.into_iter().map(|id| (id.clone(), info(id))).collect()
    }

    fn preserved(&self, o: &Original) -> Vec<PreservedFeature> {
        let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
        for (k, n) in o.all_parts().flat_map(|p| &p.found.features) {
            *counts.entry(k).or_default() += n;
        }
        let names = |f: fn(&str) -> bool| self.package.names().filter(|n| f(&n.to_ascii_lowercase())).count();
        counts.insert("macro", names(|n| n.ends_with("vbaproject.bin")));
        counts.insert("signature", names(|n| n.starts_with("_xmlsignatures/") && n.ends_with(".xml") && !n.contains("_rels")));
        counts.insert("columns", o.parts.sections.values().filter(|s| s.columns.count > 1).count());
        counts.insert("pageBorder", o.parts.sections.values().filter(|s| s.raw.as_deref().is_some_and(has_picture_border)).count());
        counts.into_iter().filter(|(_, n)| *n > 0).map(|(k, count)| PreservedFeature { kind: k.to_string(), count }).collect()
    }

    /// Applies the edited document to the original package.
    pub fn save(&self, body: Node, parts: DocumentParts) -> Result<Vec<u8>> {
        self.save_with(body, parts, &SaveOptions::default(), true)
    }

    /// Like [`Session::save`], with what depends on the file it goes to.
    pub fn save_as(&self, body: Node, parts: DocumentParts, options: &SaveOptions) -> Result<Vec<u8>> {
        self.save_with(body, parts, options, true)
    }

    /// Like [`Session::save`], but writes every story from the model alone, so
    /// that tests can check nothing depends on copying the original.
    #[doc(hidden)]
    pub fn save_rebuilt(&self, body: Node, parts: DocumentParts) -> Result<Vec<u8>> {
        self.save_with(body, parts, &SaveOptions::default(), false)
    }

    fn save_with(&self, body: Node, parts: DocumentParts, options: &SaveOptions, reuse: bool) -> Result<Vec<u8>> {
        on_large_stack(move || {
            #[cfg(feature = "test-panic")]
            assert!(!body.plain_text().contains("PANIC!"));
            let sources = self.sources()?;
            let original = self.read(&sources)?;
            Saver {
                session: self,
                sources: &sources,
                original: &original,
                options,
                reuse,
                changes: Changes::default(),
                types: Vec::new(),
                rels: Vec::new(),
            }
            .run(body, parts)
        })
    }
}

impl<'a> Original<'a> {
    fn all_parts(&self) -> impl Iterator<Item = &Part<'a>> {
        std::iter::once(&self.body).chain(&self.stories).chain(&self.footnotes).chain(&self.endnotes).chain(&self.comments)
    }
}

/// The page borders that are lines. The other values of `w:ST_Border` are
/// pictures, and so is what is not known.
const LINE_BORDERS: &str =
    " nil none single thick double dotted dashed dotDash dotDotDash triple wave doubleWave dashSmallGap dashDotStroked threeDEmboss threeDEngrave outset inset ";

/// Whether a page border is made of pictures, which nothing here draws.
fn has_picture_border(section: &str) -> bool {
    let borders = section.split_once("pgBorders").and_then(|(_, rest)| rest.split_once("pgBorders"));
    borders.is_some_and(|(borders, _)| {
        borders.split(":val=\"").skip(1).filter_map(|rest| rest.split('"').next()).any(|style| {
            let gap = style.ends_with("Gap") && (style.starts_with("thin") || style.starts_with("thick"));
            !gap && !LINE_BORDERS.contains(&format!(" {style} "))
        })
    })
}

/// Removes the references to notes deleted from `parts`. Word refuses a file
/// with a reference to a missing note.
fn drop_note_refs(body: &mut Node, old: &DocumentParts, parts: &DocumentParts) {
    fn walk(n: &mut Node, gone: &dyn Fn(&Node) -> bool) {
        n.content.retain(|c| !gone(c));
        n.content.iter_mut().for_each(|c| walk(c, gone));
    }
    if old.footnotes.keys().all(|k| parts.footnotes.contains_key(k)) && old.endnotes.keys().all(|k| parts.endnotes.contains_key(k)) {
        return;
    }
    walk(body, &|n| {
        let id = n.str("noteId").unwrap_or("");
        match n.kind.as_str() {
            "footnoteRef" => !parts.footnotes.contains_key(id),
            "endnoteRef" => !parts.endnotes.contains_key(id),
            _ => false,
        }
    });
}

/// What a document file is, by its extension.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Docx,
    Docm,
    Dotx,
    Dotm,
}

impl Format {
    pub fn from_extension(extension: &str) -> Option<Format> {
        Some(match extension.to_ascii_lowercase().as_str() {
            "docx" => Format::Docx,
            "docm" => Format::Docm,
            "dotx" => Format::Dotx,
            "dotm" => Format::Dotm,
            _ => return None,
        })
    }

    fn has_macros(self) -> bool {
        matches!(self, Format::Docm | Format::Dotm)
    }

    fn content_type(self) -> &'static str {
        match self {
            Format::Docx => "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
            Format::Docm => "application/vnd.ms-word.document.macroEnabled.main+xml",
            Format::Dotx => "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml",
            Format::Dotm => "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct SaveOptions {
    /// Type of the resulting file. `None` keeps the one it had.
    pub format: Option<Format>,
    /// New modification date. Ignored when nothing else changed.
    pub modified: Option<SystemTime>,
}

struct Saver<'s> {
    session: &'s Session,
    sources: &'s Sources,
    original: &'s Original<'s>,
    options: &'s SaveOptions,
    /// Copy unchanged blocks from the source.
    reuse: bool,
    changes: Changes,
    /// Content types of new parts.
    types: Vec<(String, String)>,
    rels: Vec<RelTable>,
}

impl<'s> Saver<'s> {
    fn run(mut self, mut body: Node, mut parts: DocumentParts) -> Result<Vec<u8>> {
        let (session, sources, original) = (self.session, self.sources, self.original);
        let old = &original.parts;
        let mut ids = Ids::new(&parts, old);
        ids.normalize(&mut body);
        ids.normalize_parts(&mut parts);
        flatten_replies(&mut parts.comments);
        if parts.settings.language != old.settings.language {
            set_language(&mut parts);
        }
        drop_note_refs(&mut body, old, &parts);

        let mut main = sources.body.rels.clone();
        self.new_stories(&mut parts, &mut main);
        let mut sections = HashMap::new();
        let mut changed_sections = HashSet::new();
        for (id, new) in &parts.sections {
            let source = if *id == old.final_section_id {
                original.final_section
            } else {
                original.body.found.sections.iter().find(|(i, _)| i == id).map(|(_, s)| *s)
            };
            let before = old.sections.get(id);
            // The content outside the model of another section, put in this one.
            let foreign = new.raw.is_some() && before.is_some_and(|o| o.raw != new.raw);
            let source = source.filter(|_| !foreign);
            let same = !foreign && before.is_some_and(|o| same_section(o, new));
            if !same {
                changed_sections.insert(id.clone());
            }
            let source = source.map(|s| (&original.body.doc, s));
            let xml = match source {
                Some((d, s)) if same => d.raw(s),
                _ => write_section(new, source, sources.strict),
            };
            sections.insert(id.clone(), xml);
        }
        let same_comments = parts.comments.keys().eq(old.comments.keys())
            && parts.comments.values().map(|c| &c.parent_id).eq(old.comments.values().map(|c| &c.parent_id));
        let known = |id: &str| session.added.contains_key(id) || session.package.contains(id);
        let added_type = |id: &str| session.added.get(id).map(|a| a.rel_type.clone());
        let mut shared = Shared {
            theme: &sources.theme,
            strict: sources.strict,
            parts: &parts,
            ids,
            sections,
            changed_sections,
            raw_homes: original.all_parts().map(|p| (&p.found.rel_raws, &p.source.rels)).collect(),
            comment_refs: original.all_parts().flat_map(|p| p.found.comment_refs.clone()).collect(),
            next_drawing: 20_000,
            controls: HashSet::new(),
            next_control: 1_730_000_000,
            known_media: &known,
            added_type: &added_type,
            lost_media: original.all_parts().flat_map(|p| &p.found.media).filter(|m| !known(m)).cloned().collect(),
            missing_media: None,
        };

        // Body
        let same_final = parts.final_section_id == old.final_section_id && !shared.changed_sections.contains(&old.final_section_id);
        if !(self.reuse && same_comments && same_final && shared.changed_sections.is_empty() && identity(&body) == identity(&original.node))
        {
            let b = &original.body;
            let mut writer = Writer::new(&mut shared, &mut main, Some((&b.doc, &b.found)));
            if self.reuse {
                writer.learn(&original.node);
            }
            let content = writer.story(&body);
            let sect = shared.sections.get(&parts.final_section_id).cloned();
            let sect = sect
                .or_else(|| original.final_section.map(|s| b.doc.raw(s)))
                .filter(|_| !same_final || original.final_section.is_some())
                .unwrap_or_default();
            let mut patch = Patch::new(&b.doc);
            patch.set_inner(original.container, &format!("{content}{sect}"));
            self.set(&b.source.name, patch.finish())?;
        }

        // Headers and footers
        for (source, part) in sources.stories.iter().zip(&original.stories) {
            let (Some(new), Some(before)) = (parts.stories.get(&source.id), old.stories.get(&source.id)) else { continue };
            if self.reuse && same_comments && identity(&new.doc) == identity(&before.doc) {
                continue;
            }
            let mut rels = part.source.rels.clone();
            let mut writer = Writer::new(&mut shared, &mut rels, Some((&part.doc, &part.found)));
            if self.reuse {
                writer.learn(&before.doc);
            }
            let content = non_empty_story(writer.story(&new.doc));
            let mut patch = Patch::new(&part.doc);
            patch.set_inner(part.doc.root().unwrap_or(0), &content);
            self.set(&part.source.name, patch.finish())?;
            self.rels.push(rels);
        }
        for (id, story) in parts.stories.iter().filter(|(id, _)| !old.stories.contains_key(*id)) {
            let Some(name) = main.target(id) else { continue };
            let mut rels = RelTable::new(&name, Vec::new(), sources.strict);
            let content = non_empty_story(Writer::new(&mut shared, &mut rels, None).story(&story.doc));
            let tag = if story.kind == StoryKind::Header { "hdr" } else { "ftr" };
            self.set(&name, format!("{DECL}<w:{tag} xmlns:w=\"{}\">{content}</w:{tag}>", self.wml()))?;
            self.rels.push(rels);
        }

        // Notes and comments
        let own_marks = own_marks(&body);
        let foot = self.notes(
            "footnote",
            &original.footnotes,
            &old.footnotes,
            &parts.footnotes,
            &own_marks,
            same_comments,
            &mut shared,
            &mut main,
        )?;
        let end =
            self.notes("endnote", &original.endnotes, &old.endnotes, &parts.endnotes, &own_marks, same_comments, &mut shared, &mut main)?;
        self.comments(&parts, &mut shared, &mut main)?;
        if let Some(id) = shared.missing_media {
            return Err(Error::MissingMedia(id));
        }

        // Styles, numbering, settings
        if let (Some(source), Some(doc)) = (&sources.styles, &original.styles) {
            if let Some(xml) = write_styles(doc, &old.styles, &parts.styles, &sources.theme, &original.style_levels, sources.strict) {
                self.set(&source.name, xml)?;
            }
        }
        let numbering = sources.numbering.as_ref();
        if let Some(xml) = write_numbering(
            numbering.map(|s| s.text.as_str()),
            &old.numbering,
            &parts.numbering,
            &sources.theme,
            &original.style_lists,
            sources.strict,
        ) {
            let name = self.part_name(numbering, "numbering", "numbering", &format!("{CT_WML}.numbering+xml"), &mut main);
            self.set(&name, xml)?;
        }
        let new_notes: Vec<&str> = foot.into_iter().chain(end).collect();
        let settings = sources.settings.as_ref();
        if let Some(xml) = write_settings(settings.map(|s| s.text.as_str()), &old.settings, &parts.settings, &new_notes) {
            let name = self.part_name(settings, "settings", "settings", &format!("{CT_WML}.settings+xml"), &mut main);
            self.set(&name, xml)?;
        }
        self.rels.push(main);
        self.separate_copies()?;
        let kept: Vec<_> = self.original.all_parts().filter(|p| self.changes.get(&p.source.name).is_none()).map(|p| &p.doc).collect();
        let written: Vec<&str> = self.rels.iter().map(|r| r.part.as_str()).collect();
        separate_objects(&mut self.changes, kept.into_iter(), &written);
        self.finish()
    }

    fn separate_copies(&mut self) -> Result<()> {
        if !self.rels.iter().any(owns_any) {
            return Ok(());
        }
        let package = &self.session.package;
        let types = ContentTypes::parse(package.text(CONTENT_TYPES)?.unwrap_or_default())?;
        let unwritten: Vec<_> = self.original.all_parts().filter(|p| self.changes.get(&p.source.name).is_none()).collect();
        let homes: Vec<&RelTable> = self.original.all_parts().map(|p| &p.source.rels).collect();
        let mut copier = Copier {
            parts: Parts { package, types: &types, added: &self.session.added },
            strict: self.sources.strict,
            changes: &mut self.changes,
            new_types: &mut self.types,
            owners: HashMap::new(),
        };
        unwritten.iter().filter(|p| owns_any(&p.source.rels)).for_each(|p| copier.keep(&p.doc, &p.source.rels));
        self.rels.iter_mut().filter(|r| owns_any(r)).try_for_each(|r| copier.separate(r, &homes))
    }

    fn wml(&self) -> &'static str {
        if self.sources.strict {
            ns::strict_uri("w").unwrap_or(W)
        } else {
            W
        }
    }

    fn set(&mut self, name: &str, xml: String) -> Result<()> {
        let xml = seal(xml, self.sources.strict).map_err(|e| Error::Invalid(format!("could not write {name}: {}", e.message)))?;
        self.changes.set(name, xml.into_bytes());
        Ok(())
    }

    /// Name of a side part, declaring it when it is new.
    fn part_name(&mut self, source: Option<&Source>, stem: &str, rel: &str, content_type: &str, main: &mut RelTable) -> String {
        if let Some(s) = source {
            return s.name.clone();
        }
        let plain = format!("{}{stem}.xml", self.session.folder());
        let name = if self.session.package.contains(&plain) { self.session.free_name(stem, "xml", |_| false) } else { plain };
        main.link_part(rel, &name);
        self.types.push((name.clone(), content_type.to_string()));
        name
    }

    /// Gives a part and a relationship to the stories made in the editor that
    /// some section uses.
    fn new_stories(&mut self, parts: &mut DocumentParts, main: &mut RelTable) {
        let old = &self.original.parts;
        let mut renamed: HashMap<String, String> = HashMap::new();
        let mut taken: Vec<String> = Vec::new();
        let stories = std::mem::take(&mut parts.stories);
        for (id, story) in stories {
            let used = parts.sections.values().any(|s| s.headers.values().chain(s.footers.values()).any(|v| *v == id));
            if old.stories.contains_key(&id) || !used {
                parts.stories.insert(id, story);
                continue;
            }
            let kind = if story.kind == StoryKind::Header { "header" } else { "footer" };
            let name = self.session.free_name(kind, "xml", |n| taken.iter().any(|t| t == n));
            taken.push(name.clone());
            let rel = main.link_part(kind, &name);
            self.types.push((name, format!("{CT_WML}.{kind}+xml")));
            renamed.insert(id, rel.clone());
            parts.stories.insert(rel, story);
        }
        for s in parts.sections.values_mut() {
            for map in [&mut s.headers, &mut s.footers] {
                map.values_mut().for_each(|v| {
                    if let Some(rel) = renamed.get(v) {
                        v.clone_from(rel);
                    }
                });
                map.retain(|_, v| parts.stories.contains_key(v));
            }
        }
    }

    /// Writes a notes part. Returns the note kind when the part is new.
    #[allow(clippy::too_many_arguments)]
    fn notes(
        &mut self,
        tag: &'static str,
        part: &Option<Part<'s>>,
        old: &BTreeMap<String, Node>,
        new: &BTreeMap<String, Node>,
        own_marks: &HashSet<(String, String)>,
        same_comments: bool,
        shared: &mut Shared<'_>,
        main: &mut RelTable,
    ) -> Result<Option<&'static str>> {
        if part.is_none() && new.is_empty() {
            return Ok(None);
        }
        let same = |id: &String, n: &Node| old.get(id).is_some_and(|o| identity(o) == identity(n));
        if new.len() == old.len() && new.iter().all(|(id, n)| same(id, n)) && same_comments && self.reuse {
            return Ok(None);
        }
        let empty = format!(
            "{DECL}<w:{tag}s xmlns:w=\"{}\"><w:{tag} w:type=\"separator\" w:id=\"-1\"><w:p><w:pPr><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:separator/></w:r></w:p></w:{tag}><w:{tag} w:type=\"continuationSeparator\" w:id=\"0\"><w:p><w:pPr><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:{tag}></w:{tag}s>",
            self.wml()
        );
        let blank = Doc::parse(&empty).map_err(|e| xml_error(tag, e))?;
        let doc = part.as_ref().map_or(&blank, |p| &p.doc);
        let name =
            self.part_name(part.as_ref().map(|p| p.source), &format!("{tag}s"), &format!("{tag}s"), &format!("{CT_WML}.{tag}s+xml"), main);
        let mut rels = part.as_ref().map_or_else(|| RelTable::new(&name, Vec::new(), self.sources.strict), |p| p.source.rels.clone());
        let mut patch = Patch::new(doc);
        let mut added = String::new();
        {
            let mut writer = Writer::new(shared, &mut rels, part.as_ref().map(|p| (&p.doc, &p.found)));
            if self.reuse {
                old.values().for_each(|n| writer.learn(n));
            }
            for (id, note) in new {
                match part.as_ref().and_then(|p| p.elements.get(id)) {
                    Some(_) if self.reuse && same_comments && same(id, note) => {}
                    Some(e) => patch.set_inner(*e, &non_empty_story(writer.story(note))),
                    None => {
                        let numbered = !own_marks.contains(&(format!("{tag}Ref"), id.clone()));
                        let content = match numbered {
                            true => writer.story(&with_note_number(note, tag, &writer)),
                            false => writer.story(note),
                        };
                        let content = non_empty_story(content);
                        added.push_str(&format!("<w:{tag} w:id=\"{}\">{content}</w:{tag}>", escape_attr(id)));
                    }
                }
            }
        }
        for (id, e) in part.iter().flat_map(|p| &p.elements) {
            if !new.contains_key(id) {
                patch.remove(*e);
            }
        }
        if !added.is_empty() {
            patch.append(doc.root().unwrap_or(0), &added);
        }
        self.set(&name, patch.finish())?;
        self.rels.push(rels);
        Ok(part.is_none().then_some(tag))
    }

    fn comments(&mut self, parts: &DocumentParts, shared: &mut Shared<'_>, main: &mut RelTable) -> Result<()> {
        let (sources, original) = (self.sources, self.original);
        let old = &original.parts.comments;
        let new = &parts.comments;
        let head = |a: &Comment, b: &Comment| a.author == b.author && a.initials == b.initials && a.date == b.date;
        let thread = |c: &Comment| (c.parent_id.clone(), c.resolved);
        let same_content = new.len() == old.len()
            && new.iter().all(|(id, c)| old.get(id).is_some_and(|o| head(o, c) && identity(&o.doc) == identity(&c.doc)));
        let same_threads = new.len() == old.len() && new.iter().all(|(id, c)| old.get(id).is_some_and(|o| thread(o) == thread(c)));
        if self.reuse && same_content && same_threads {
            return Ok(());
        }
        // Threads and resolution need a paragraph id on every comment.
        let extended = sources.extended.is_some() || new.values().any(|c| c.resolved || c.parent_id.is_some());
        let mut para_ids = original.para_ids.clone();
        let mut next = 0x1D0C_0000u32;
        for id in new.keys().filter(|_| extended) {
            if !para_ids.contains_key(id) {
                let fresh = std::iter::repeat_with(|| {
                    next += 1;
                    format!("{next:08X}")
                })
                .find(|p| !original.para_ids.values().any(|v| v == p));
                para_ids.extend(fresh.map(|p| (id.clone(), p)));
            }
        }
        let empty = format!("{DECL}<w:comments xmlns:w=\"{}\"></w:comments>", self.wml());
        let blank = Doc::parse(&empty).map_err(|e| xml_error("comments", e))?;
        let part = original.comments.as_ref();
        let doc = part.map_or(&blank, |p| &p.doc);
        let name = self.part_name(part.map(|p| p.source), "comments", "comments", &format!("{CT_WML}.comments+xml"), main);
        let mut rels = part.map_or_else(|| RelTable::new(&name, Vec::new(), sources.strict), |p| p.source.rels.clone());
        let mut patch = Patch::new(doc);
        let mut added = String::new();
        {
            let mut writer = Writer::new(shared, &mut rels, part.map(|p| (&p.doc, &p.found)));
            if self.reuse {
                old.values().for_each(|c| writer.learn(&c.doc));
            }
            for (id, c) in new {
                let para = para_ids.get(id).map(String::as_str);
                let element = part.and_then(|p| p.elements.get(id)).copied();
                if let (Some(e), Some(o)) = (element, old.get(id)) {
                    for (n, a, b) in [
                        ("author", Some(&o.author), Some(&c.author)),
                        ("initials", o.initials.as_ref(), c.initials.as_ref()),
                        ("date", o.date.as_ref(), c.date.as_ref()),
                    ] {
                        if let (true, Some(v)) = (a != b, b) {
                            patch.set_attr(e, &format!("w:{n}"), v);
                        }
                    }
                    if !self.reuse || identity(&o.doc) != identity(&c.doc) || (para.is_some() && !original.para_ids.contains_key(id)) {
                        patch.set_inner(e, &with_para_id(non_empty_story(writer.story(&c.doc)), para));
                    }
                    continue;
                }
                let content = with_para_id(non_empty_story(writer.story(&c.doc)), para);
                let mut attrs = format!("w:id=\"{}\" w:author=\"{}\"", escape_attr(id), escape_attr(&c.author));
                for (n, v) in [("date", &c.date), ("initials", &c.initials)] {
                    attrs.push_str(&v.as_ref().map(|v| format!(" w:{n}=\"{}\"", escape_attr(v))).unwrap_or_default());
                }
                added.push_str(&format!("<w:comment {attrs}>{content}</w:comment>"));
            }
        }
        for (id, e) in part.iter().flat_map(|p| &p.elements) {
            if !new.contains_key(id) {
                patch.remove(*e);
            }
        }
        if !added.is_empty() {
            patch.append(doc.root().unwrap_or(0), &added);
        }
        if !patch.is_empty() {
            self.set(&name, patch.finish())?;
            self.rels.push(rels);
        }
        if extended {
            self.extended(new, &para_ids, main)?;
        }
        Ok(())
    }

    /// `commentsExtended.xml`: who answers whom, and what is resolved.
    fn extended(&mut self, comments: &BTreeMap<String, Comment>, para_ids: &HashMap<String, String>, main: &mut RelTable) -> Result<()> {
        let source = self.sources.extended.as_ref();
        let empty = format!("{DECL}<w15:commentsEx xmlns:w15=\"{W15}\"></w15:commentsEx>");
        let text = source.map_or(empty.as_str(), |s| &s.text);
        let doc = Doc::parse(text).map_err(|e| xml_error("commentsExtended", e))?;
        let root = doc.root().unwrap_or(0);
        let mut patch = Patch::new(&doc);
        let mut existing: HashMap<String, Id> =
            doc.elements(root).filter_map(|e| Some((doc.attr(e, Ns::W15, "paraId")?.to_ascii_uppercase(), e))).collect();
        let mut added = String::new();
        for (id, c) in comments {
            let Some(para) = para_ids.get(id) else { continue };
            let parent =
                c.parent_id.as_ref().and_then(|p| para_ids.get(p)).map(|p| format!(" w15:paraIdParent=\"{p}\"")).unwrap_or_default();
            let done = i32::from(c.resolved);
            let entry = format!("<w15:commentEx w15:paraId=\"{para}\"{parent} w15:done=\"{done}\"/>");
            match (existing.remove(para), self.original.parts.comments.get(id)) {
                (Some(_), Some(o)) if o.resolved == c.resolved && o.parent_id == c.parent_id => {}
                (Some(e), _) => patch.replace(doc.span(e), entry),
                (None, _) => added.push_str(&entry),
            }
        }
        let gone: HashSet<&String> = para_ids.iter().filter(|(id, _)| !comments.contains_key(*id)).map(|(_, p)| p).collect();
        existing.iter().filter(|(p, _)| gone.contains(p)).for_each(|(_, e)| patch.remove(*e));
        if !added.is_empty() {
            patch.append(root, &added);
        }
        if patch.is_empty() {
            return Ok(());
        }
        let name = self.part_name(source, "commentsExtended", REL_COMMENTS_EXTENDED, &format!("{CT_WML}.commentsExtended+xml"), main);
        self.set(&name, patch.finish())
    }

    fn finish(mut self) -> Result<Vec<u8>> {
        let package = &self.session.package;
        let mut types = ContentTypes::parse(package.text(CONTENT_TYPES)?.ok_or_else(|| Error::MissingPart(CONTENT_TYPES.into()))?)?;
        for rels in &mut self.rels {
            let Some(text) = self.changes.get(&rels.part) else { continue };
            if let Some(part) = self.original.all_parts().find(|p| p.source.name == rels.part) {
                unused::drop_relationships(package, &part.doc, &String::from_utf8_lossy(text), rels)?;
            }
            unused::drop_added(&String::from_utf8_lossy(text), rels);
        }
        unused::remove_parts(package, &self.rels, &mut self.changes, &mut types)?;
        for rels in &self.rels {
            if !rels.changed() {
                continue;
            }
            let path = rels_path(&rels.part);
            let original = package.text(&path).ok().flatten();
            self.changes.set(package.stored_name(&path).unwrap_or(&path), rels.write(original.as_deref()).into_bytes());
        }
        let added = &self.session.added;
        for id in reached(added, &self.rels, |rels| self.changes.get(rels).map(|text| parse_rels(&String::from_utf8_lossy(text)))) {
            let part = &added[&id];
            types.ensure(&id, &part.mime(&id));
            if self.changes.get(&id).is_none() {
                self.changes.set(&id, part.data.clone());
            }
            if !part.rels.is_empty() {
                let mut rels = RelTable::new(&id, Vec::new(), self.sources.strict);
                rels.rels = part.rels.clone();
                self.changes.set(&rels_path(&id), rels.write(None).into_bytes());
            }
        }
        for (part, content_type) in &self.types {
            if self.changes.get(part).is_some() {
                types.ensure(part, content_type);
            }
        }
        if types.changed() {
            self.changes.set(CONTENT_TYPES, types.write().into_bytes());
        }
        if let Some(format) = self.options.format {
            self.set_format(format)?;
        }
        if self.changes.parts.is_empty() {
            return Ok(self.session.bytes.to_vec());
        }
        if let Some(time) = self.options.modified {
            self.set_modified(time);
        }
        package.write(&self.changes)
    }

    /// Current text of a part, with the changes made so far.
    fn current(&self, name: &str) -> Result<Option<String>> {
        match self.changes.get(name) {
            Some(data) => Ok(Some(String::from_utf8_lossy(data).into_owned())),
            None => self.session.package.text(name),
        }
    }

    /// Word refuses a file whose extension disagrees with the type of its main
    /// part. Formats without macros also lose the macro project.
    fn set_format(&mut self, format: Format) -> Result<()> {
        let main = &self.session.main;
        let mut gone: Vec<String> = Vec::new();
        if !format.has_macros() {
            let path = rels_path(main);
            let path = self.session.package.stored_name(&path).unwrap_or(&path).to_string();
            if let Some(text) = self.current(&path)? {
                let doc = Doc::parse(&text).map_err(|e| xml_error(&path, e))?;
                let mut patch = Patch::new(&doc);
                for r in doc.root().into_iter().flat_map(|r| doc.elements(r)) {
                    if doc.plain(r, "Type").is_some_and(|t| ns::rel_kind(&t) == "vbaProject") {
                        let part = resolve_target(main, &doc.plain(r, "Target").unwrap_or_default());
                        gone.extend(self.session.package.rels(&part).iter().map(|r| resolve_target(&part, &r.target)));
                        gone.push(rels_path(&part));
                        gone.push(part);
                        patch.remove(r);
                    }
                }
                if !patch.is_empty() {
                    self.changes.set(&path, patch.finish().into_bytes());
                }
            }
        }
        let text = self.current(CONTENT_TYPES)?.ok_or_else(|| Error::MissingPart(CONTENT_TYPES.into()))?;
        let doc = Doc::parse(&text).map_err(|e| xml_error(CONTENT_TYPES, e))?;
        let mut patch = Patch::new(&doc);
        let mut found = false;
        for e in doc.root().into_iter().flat_map(|r| doc.elements(r)) {
            let Some(name) = doc.plain(e, "PartName") else { continue };
            let name = name.trim_start_matches('/');
            if name.eq_ignore_ascii_case(main) {
                found = true;
                if doc.plain(e, "ContentType").as_deref() != Some(format.content_type()) {
                    patch.set_attr(e, "ContentType", format.content_type());
                }
            } else if gone.iter().any(|g| g.eq_ignore_ascii_case(name)) {
                patch.remove(e);
            }
        }
        if !patch.is_empty() {
            self.changes.set(CONTENT_TYPES, patch.finish().into_bytes());
        } else if !found {
            let mut types = ContentTypes::parse(text.clone())?;
            types.ensure(main, format.content_type());
            if types.changed() {
                self.changes.set(CONTENT_TYPES, types.write().into_bytes());
            }
        }
        self.changes.removed.extend(gone);
        Ok(())
    }

    /// Dates the document in `docProps/core.xml`, if it has one. The names of its
    /// authors stay as they were. A part that cannot be read is left alone.
    fn set_modified(&mut self, time: SystemTime) {
        let package = &self.session.package;
        let Some(rel) = package.rels("").into_iter().find(|r| r.rel_type.ends_with("/metadata/core-properties") && !r.external) else {
            return;
        };
        let target = resolve_target("", &rel.target);
        let Some(name) = package.stored_name(&target).map(str::to_string) else { return };
        let Ok(Some(text)) = package.text(&name) else { return };
        let Ok(doc) = Doc::parse(&text) else { return };
        let Some(root) = doc.root() else { return };
        let mut patch = Patch::new(&doc);
        match doc.elements(root).find(|&e| doc.local(e) == "modified") {
            Some(e) => patch.set_inner(e, &w3c_date(time)),
            None => patch.append(root, &modified_element(time)),
        }
        self.changes.set(&name, patch.finish().into_bytes());
    }
}

fn modified_element(time: SystemTime) -> String {
    format!(
        "<dcterms:modified xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:type=\"dcterms:W3CDTF\">{}</dcterms:modified>",
        w3c_date(time)
    )
}

/// `2026-01-15T09:00:00Z`.
pub(crate) fn w3c_date(time: SystemTime) -> String {
    let seconds = time.duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let (days, rest) = (seconds / 86_400, seconds % 86_400);
    // Days to a civil date, counting years from March so that leap days come last.
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z % 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3_600, rest / 60 % 60, rest % 60)
}

/// Word threads have one level: a reply to a reply answers the first comment.
fn flatten_replies(comments: &mut BTreeMap<String, Comment>) {
    let parents: HashMap<String, String> = comments.iter().filter_map(|(id, c)| Some((id.clone(), c.parent_id.clone()?))).collect();
    let exists: HashSet<String> = comments.keys().cloned().collect();
    for (id, c) in comments.iter_mut() {
        let mut top = c.parent_id.clone();
        for _ in 0..parents.len() {
            match top.as_ref().and_then(|p| parents.get(p)) {
                Some(p) => top = Some(p.clone()),
                None => break,
            }
        }
        c.parent_id = top.filter(|p| p != id && exists.contains(p));
    }
}

fn non_empty_story(content: String) -> String {
    if content.trim_end().ends_with("</w:tbl>") || content.is_empty() {
        return content + "<w:p/>";
    }
    content
}

fn with_para_id(content: String, para: Option<&str>) -> String {
    let Some(para) = para else { return content };
    let Ok(doc) = Doc::fragment(&content) else { return content };
    let Some(p) = doc.elements(0).filter(|&p| doc.w(p) == Some("p")).last() else { return content };
    let mut patch = Patch::new(&doc);
    patch.set_attr(p, "w14:paraId", para);
    patch.finish()
}

/// Puts the language of the document where the text takes it from.
fn set_language(parts: &mut DocumentParts) {
    let Some(language) = parts.settings.language.clone() else { return };
    let styles = &mut parts.styles;
    let normal = styles.styles.get_mut(&styles.default_paragraph_style).and_then(|s| s.run.as_mut());
    for lang in normal.map(|r| &mut r.lang).into_iter().chain([&mut styles.defaults.run.lang]).filter(|l| l.is_some()) {
        *lang = Some(language.clone());
    }
}

/// Notes with a mark of their own instead of a number, as the kind of their
/// reference and their id.
fn own_marks(body: &Node) -> HashSet<(String, String)> {
    fn walk(n: &Node, out: &mut HashSet<(String, String)>) {
        if n.str("customMark").is_some_and(|m| !m.is_empty()) {
            out.extend(n.str("noteId").map(|id| (n.kind.clone(), id.to_string())));
        }
        n.content.iter().for_each(|c| walk(c, out));
    }
    let mut out = HashSet::new();
    walk(body, &mut out);
    out
}

/// A note starts with its own number; the editor may leave it out.
fn with_note_number(note: &Node, tag: &str, writer: &Writer) -> Node {
    fn numbered(n: &Node) -> bool {
        n.str("label") == Some("noteNumber") || n.content.iter().any(numbered)
    }
    let mut note = note.clone();
    if numbered(&note) {
        return note;
    }
    if let Some(p) = note.content.iter_mut().find(|p| p.kind == "paragraph") {
        let props = match writer.style_named(&format!("{tag} reference")) {
            Some(s) => format!("<w:rStyle w:val=\"{}\"/>", escape_attr(s)),
            None => "<w:vertAlign w:val=\"superscript\"/>".into(),
        };
        let run = format!("<w:r><w:rPr>{props}</w:rPr><w:{tag}Ref/></w:r>");
        let spaced = p.content.first().is_some_and(|t| t.text.as_deref().is_some_and(|t| t.starts_with(' ')));
        if !spaced {
            p.content.insert(0, Node::text(" ", Vec::new()));
        }
        p.content.insert(0, raw_inline(run, "noteNumber", "", Vec::new()));
    }
    note
}
