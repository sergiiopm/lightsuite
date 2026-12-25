//! Story reader: WordprocessingML blocks to document nodes, remembering where
//! each block came from so that untouched ones can be written back verbatim.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::ops::Range;

use serde_json::{json, Value};

use crate::drawing::{self, Drawing};
use crate::model::{Attrs, Mark, Node};
use crate::ns::Ns;
use crate::package::RelTable;
use crate::props::{cell_attrs, change_attrs, int_attr, is_on, paragraph_attrs, row_attrs, run_marks, str_val, table_attrs, twips};
use crate::theme::Theme;
use crate::xml::{Doc, Id};

/// Tables and content controls nested deeper than this stay raw. JSON parsers
/// commonly stop at 128 levels, and each table takes eight.
const MAX_NESTING: usize = 8;

/// Private wrapper, inside `rawTcPr`, for the properties of cells merged into
/// the one above. Never written to a file.
pub const MERGED: &str = "dlMerged";
/// Private marker, inside `rawTcPr`, of a filler cell standing for
/// `w:gridBefore` or `w:gridAfter`.
pub const SKIP: &str = "<w:dlSkip/>";

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum CommentEvent {
    Start(String),
    End(String),
    Ref(String),
}

/// Where a block came from.
#[derive(Debug, Clone, Default)]
pub struct Origin {
    /// Source to copy when nothing changed, with the range markers before it.
    pub span: Range<usize>,
    /// The element alone.
    pub own: Range<usize>,
    /// Content of each cell (tables, `None` for fillers) or of the control.
    pub regions: Vec<Option<Range<usize>>>,
    pub verbatim: bool,
    /// Whether the element can be reused around changed content.
    pub shell: bool,
    pub events: Range<usize>,
}

/// Where a range marker was, when the document model cannot say it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// Between two blocks. The model has it at the start of the second one.
    Before,
    /// After the last block of a container. The model has it at the end of that block.
    After,
    /// Inside a link.
    Link,
}

/// Everything learned from one part, across its stories.
#[derive(Default)]
pub struct Found {
    pub origins: Vec<Origin>,
    pub events: Vec<CommentEvent>,
    /// Reference run of each comment.
    pub comment_refs: HashMap<String, String>,
    /// `(link attributes, start tag)`.
    pub links: Vec<(Attrs, String)>,
    /// Raw values that hold relationship ids of this part.
    pub rel_raws: HashSet<String>,
    /// Section ids with their `w:sectPr`, in order.
    pub sections: Vec<(String, Id)>,
    pub media: BTreeSet<String>,
    /// By the XML of the marker.
    pub places: HashMap<String, Place>,
    pub features: BTreeMap<&'static str, usize>,
}

pub struct Reader<'r, 'a> {
    pub doc: &'r Doc<'a>,
    theme: &'r Theme,
    rels: &'r RelTable,
    pub found: Found,
    paragraphs: HashMap<&'a str, Attrs>,
    runs: HashMap<&'a str, Vec<Mark>>,
    open_comments: Vec<String>,
    /// Comments whose range covers at least one node.
    marked: HashSet<String>,
    pending: Pending,
    nesting: usize,
    in_text_box: bool,
}

/// Range markers between blocks, waiting for the next paragraph.
#[derive(Default)]
struct Pending {
    nodes: Vec<Node>,
    start: Option<(usize, usize)>,
    /// Container of the markers; the next block is contiguous only inside it.
    container: Option<Id>,
}

/// Inline content before fields are put together.
enum Token {
    Node(Node),
    Begin { xml: String, marks: Vec<Mark>, run: Id, dirty: bool, locked: bool },
    Code { xml: String },
    Separate { xml: String, run: Id },
    End { xml: String, marks: Vec<Mark> },
}

struct Frame {
    begin: String,
    code: String,
    marks: Vec<Mark>,
    run: Id,
    dirty: bool,
    locked: bool,
    separated: bool,
    nodes: Vec<Node>,
}

/// What the content controls around a row or a cell do not allow.
#[derive(Debug, Clone, Copy, Default)]
struct Lock {
    content: bool,
    whole: bool,
}

impl Lock {
    fn name(self) -> Option<&'static str> {
        match (self.content, self.whole) {
            (true, true) => Some("sdtContentLocked"),
            (true, false) => Some("contentLocked"),
            (false, true) => Some("sdtLocked"),
            (false, false) => None,
        }
    }
}

/// The content controls around a row or a cell, the outermost first.
#[derive(Debug, Clone, Default)]
struct Around {
    lock: Lock,
    controls: Vec<Value>,
}

impl Around {
    fn set_on(&self, node: &mut Node) {
        node.set("lock", self.lock.name());
        if !self.controls.is_empty() {
            node.set("controls", self.controls.clone());
        }
    }
}

struct SourceCell {
    id: Id,
    around: Around,
    col: usize,
    span: usize,
    merge: Option<bool>,
}

pub fn raw_inline(xml: String, label: &str, text: impl Into<String>, marks: Vec<Mark>) -> Node {
    let mut n = Node::new("rawInline").with("xml", xml).with("label", label).with("text", text.into());
    n.marks = marks;
    n
}

/// Whether a raw fragment refers to relationships of its part.
pub fn has_rels(xml: &str) -> bool {
    xml.contains(" r:") || xml.contains("officeDocument/2006/relationships") || xml.contains("officeDocument/relationships")
}

fn is_locked(doc: &Doc, field: Id) -> bool {
    doc.wattr(field, "fldLock").is_some_and(|l| !crate::elem::is_false(&l))
}

/// Field code of raw field XML, with nested codes in braces.
pub fn field_code(raw: &str) -> String {
    let mut out = String::new();
    let Ok(doc) = Doc::fragment(raw) else { return out };
    if let Some(f) = doc.elements(0).next().filter(|&f| doc.w(f) == Some("fldSimple")) {
        return doc.wattr(f, "instr").unwrap_or_default().into_owned();
    }
    // Per open field: whether its result has started.
    let mut stack: Vec<bool> = Vec::new();
    for c in doc.descendants(0) {
        match doc.w(c) {
            Some("fldChar") => match doc.wattr(c, "fldCharType").as_deref() {
                Some("begin") => {
                    if !stack.is_empty() {
                        out.push('{');
                    }
                    stack.push(false);
                }
                Some("separate") => {
                    if let Some(s) = stack.last_mut() {
                        *s = true;
                    }
                }
                _ => {
                    stack.pop();
                    if !stack.is_empty() {
                        out.push('}');
                    }
                }
            },
            Some("instrText" | "delInstrText") if stack.iter().all(|s| !s) => out.push_str(&doc.text_of(c)),
            _ => {}
        }
    }
    out
}

/// Word gives this name to the shapes of its watermarks, with text or with a picture.
fn is_watermark(doc: &Doc, id: Id) -> bool {
    ["shape", "rect"].into_iter().filter_map(|name| doc.find(id, Ns::V, name)).any(|shape| {
        let named = |attr: Option<Cow<str>>| attr.is_some_and(|v| v.to_ascii_lowercase().contains("watermark"));
        named(doc.plain(shape, "id")) || named(doc.attr(shape, Ns::O, "spid"))
    })
}

fn field_kind(instr: &str) -> &'static str {
    match instr.split_whitespace().next().unwrap_or("").to_ascii_uppercase().as_str() {
        "PAGE" => "page",
        "NUMPAGES" => "numPages",
        "TOC" => "toc",
        "REF" | "PAGEREF" | "NOTEREF" => "ref",
        "DATE" | "TIME" | "CREATEDATE" | "SAVEDATE" | "PRINTDATE" => "date",
        "MERGEFIELD" => "mergeField",
        _ => "other",
    }
}

impl<'r, 'a> Reader<'r, 'a> {
    pub fn new(doc: &'r Doc<'a>, theme: &'r Theme, rels: &'r RelTable) -> Self {
        Reader {
            doc,
            theme,
            rels,
            found: Found::default(),
            paragraphs: HashMap::new(),
            runs: HashMap::new(),
            open_comments: Vec::new(),
            marked: HashSet::new(),
            pending: Pending::default(),
            nesting: 0,
            in_text_box: false,
        }
    }

    /// Reads a block container (`w:body`, `w:hdr`, `w:footnote`...) as a `doc`.
    pub fn story(&mut self, container: Id) -> Node {
        let mut doc = Node::new("doc");
        doc.content = self.blocks(container);
        // Point comments have no range in the document model.
        let marked = &self.marked;
        self.found.events.iter_mut().for_each(|e| {
            if let CommentEvent::Start(id) | CommentEvent::End(id) = e {
                if !marked.contains(id) {
                    *e = CommentEvent::Ref(String::new());
                }
            }
        });
        doc
    }

    fn feature(&mut self, kind: &'static str) {
        *self.found.features.entry(kind).or_default() += 1;
    }

    /// What the relationships of a kept piece lead to, so that it means the same anywhere.
    fn links_in(&mut self, id: Id) -> Option<Value> {
        let doc = self.doc;
        let mut found = serde_json::Map::new();
        for a in doc.descendants(id).filter(|&c| doc.is_element(c)).flat_map(|c| doc.attrs(c)).filter(|a| a.ns == Ns::R) {
            let rel = doc.attr_value(a).into_owned();
            let Some(link) = self.rels.link_of(&rel) else { continue };
            if self.rels.get(&rel).is_some_and(|r| !r.external && crate::ns::rel_kind(&r.rel_type) == "image") {
                self.found.media.insert(link.clone());
            }
            found.insert(rel, link.into());
        }
        (!found.is_empty()).then_some(Value::Object(found))
    }

    fn keep(&mut self, raw: &str) {
        if has_rels(raw) && !self.found.rel_raws.contains(raw) {
            self.found.rel_raws.insert(raw.to_string());
        }
    }

    fn origin(&mut self, origin: Origin) -> u32 {
        self.found.origins.push(origin);
        self.found.origins.len() as u32
    }

    fn blocks(&mut self, container: Id) -> Vec<Node> {
        let doc = self.doc;
        let mut out: Vec<Node> = Vec::new();
        for c in doc.elements(container) {
            let name = doc.w(c).unwrap_or("");
            match name {
                "p" => {
                    let (origin, events) = self.start_block(c, container);
                    let mut node = self.paragraph(c);
                    node.origin = self.finish_block(origin, events);
                    out.push(node);
                }
                "tbl" if self.nesting < MAX_NESTING => {
                    let (origin, events) = self.start_block(c, container);
                    self.nesting += 1;
                    let table = self.table(c, origin.clone(), events);
                    self.nesting -= 1;
                    match table {
                        Some(node) => out.push(node),
                        None => out.push(self.raw_block(c, "table")),
                    }
                }
                "sdt" | "customXml" if self.nesting < MAX_NESTING => {
                    let content = if name == "sdt" { doc.wchild(c, "sdtContent") } else { Some(c) };
                    let Some(content) = content.filter(|&k| !doc.self_closed(k)) else {
                        out.push(self.raw_block(c, "contentControl"));
                        continue;
                    };
                    let (mut origin, events) = self.start_block(c, container);
                    self.nesting += 1;
                    let mut node = self.control(c, name, content);
                    self.nesting -= 1;
                    let mut region = doc.inner(content);
                    if let Some(p) = (name == "customXml").then(|| doc.wchild(c, "customXmlPr")).flatten() {
                        region.start = doc.span(p).end;
                    }
                    origin.regions = vec![Some(region)];
                    node.origin = self.finish_block(origin, events);
                    out.push(node);
                }
                "sectPr" | "tcPr" | "customXmlPr" | "proofErr" => {}
                _ if self.marker(c, container) => {}
                _ => {
                    let label = match name {
                        "altChunk" => "altChunk",
                        "tbl" => "table",
                        _ if doc.ns(c) == Ns::M => "equation",
                        _ => "unknown",
                    };
                    let node = self.raw_block(c, label);
                    out.push(node);
                }
            }
        }
        self.flush_pending(container, &mut out);
        if out.is_empty() {
            out.push(Node::new("paragraph"));
        }
        out
    }

    fn raw_block(&mut self, c: Id, label: &str) -> Node {
        let xml = self.doc.raw(c);
        self.keep(&xml);
        if self.doc.w(c) != Some("tbl") {
            self.feature("other");
        }
        let text = self.visible_text(c);
        let mut node = Node::new("rawBlock").with("xml", xml).with("label", label).with("text", text);
        node.set("links", self.links_in(c));
        let at = self.found.events.len();
        let span = self.doc.span(c);
        node.origin =
            self.origin(Origin { span: span.clone(), own: span, verbatim: self.doc.in_root_scope(c), events: at..at, ..Origin::default() });
        // Markers before it no longer touch the next paragraph.
        self.pending.container = None;
        node
    }

    fn visible_text(&self, id: Id) -> String {
        let doc = self.doc;
        let mut out = String::new();
        let mut skip_to = 0;
        for c in doc.descendants(id) {
            if doc.span(c).start < skip_to {
                continue;
            }
            if doc.is(c, Ns::Mc, "Fallback") {
                skip_to = doc.span(c).end;
            } else if doc.w(c) == Some("p") && !out.is_empty() {
                out.push('\n');
            } else if doc.is_element(c) && doc.local(c) == "t" && matches!(doc.ns(c), Ns::W | Ns::M | Ns::A) {
                out.push_str(&doc.text_of(c));
            }
        }
        out
    }

    /// Takes a range marker between blocks. False when `c` is something else.
    fn marker(&mut self, c: Id, container: Id) -> bool {
        let at = (self.doc.span(c).start, self.found.events.len());
        match self.doc.w(c) {
            Some("commentRangeStart" | "commentRangeEnd") if !self.in_text_box => {
                self.comment_range(c);
            }
            Some(_) if is_range_marker(self.doc, c) => {
                let node = self.range_marker(c);
                self.placed(&node, Place::Before);
                self.pending.nodes.push(node);
            }
            _ => return false,
        }
        if self.pending.start.is_none() {
            self.pending.start = Some(at);
            self.pending.container = Some(container);
        } else if self.pending.container != Some(container) {
            self.pending.container = None;
        }
        true
    }

    fn start_block(&mut self, c: Id, container: Id) -> (Origin, usize) {
        let own = self.doc.span(c);
        let scope = self.doc.in_root_scope(c);
        let mut origin = Origin { span: own.clone(), own, verbatim: scope, shell: scope, ..Origin::default() };
        let mut events = self.found.events.len();
        if let Some((start, first)) = self.pending.start.take() {
            events = first;
            if self.pending.container == Some(container) {
                origin.span.start = start;
            } else {
                origin.verbatim = false;
            }
        }
        // Paragraphs further in must not take the markers as contiguous.
        self.pending.container = None;
        if !self.pending.nodes.is_empty() && self.doc.w(c) != Some("p") {
            self.pending.start = Some((origin.span.start, events));
        }
        (origin, events)
    }

    fn finish_block(&mut self, mut origin: Origin, events: usize) -> u32 {
        origin.events = events..self.found.events.len();
        self.origin(origin)
    }

    /// Markers at the end of a container go to its last paragraph.
    fn flush_pending(&mut self, container: Id, out: &mut Vec<Node>) {
        let Some((start, events)) = self.pending.start.take() else { return };
        let nodes = std::mem::take(&mut self.pending.nodes);
        let own = self.pending.container.take() == Some(container);
        let end = self.doc.elements(container).filter(|&c| self.doc.w(c) != Some("sectPr")).last().map_or(start, |c| self.doc.span(c).end);
        if let Some(p) = out.last_mut().filter(|p| p.kind == "paragraph" && p.origin > 0) {
            nodes.iter().for_each(|n| self.placed(n, Place::After));
            p.content.extend(nodes);
            let o = &mut self.found.origins[p.origin as usize - 1];
            o.verbatim &= own && o.span.end <= start;
            o.span.end = o.span.end.max(end);
            o.events.end = self.found.events.len().max(events);
            return;
        }
        for n in nodes {
            out.push(
                Node::new("rawBlock")
                    .with("xml", n.str("xml").map(str::to_string).unwrap_or_else(|| marker_xml(&n)))
                    .with("label", "marker"),
            );
        }
    }

    fn control(&mut self, c: Id, name: &str, content: Id) -> Node {
        let doc = self.doc;
        let mut node = Node::new("sdtBlock");
        let mut raw = String::new();
        if name == "sdt" {
            for p in doc.elements(c).filter(|&p| matches!(doc.w(p), Some("sdtPr" | "sdtEndPr"))) {
                raw.push_str(&doc.raw(p));
            }
            let gallery = doc.wchild(c, "sdtPr").and_then(|p| doc.find(p, Ns::W, "docPartGallery")).and_then(|g| doc.val(g));
            if gallery.as_deref() == Some("Table of Contents") {
                node.set("kind", "toc");
            } else {
                self.feature("contentControl");
            }
        } else {
            raw = self.shell_xml(c, "customXmlPr");
        }
        node.content = self.blocks(content);
        if node.str("kind") == Some("toc") {
            let mut code = None;
            for n in node.content.iter().flat_map(|p| &p.content) {
                if n.str("label") == Some("fieldStart") && code.is_none() {
                    code = n.str("xml").map(field_code).filter(|c| field_kind(c) == "toc");
                } else if n.kind == "field" && n.str("kind") == Some("toc") && code.is_none() {
                    code = n.str("instr").map(str::to_string);
                }
            }
            node.set("instr", code);
        }
        if !raw.is_empty() {
            node.set("rawSdtPr", raw);
        }
        node
    }

    /// An element with its attributes and one properties child, without content.
    fn shell_xml(&self, c: Id, props: &str) -> String {
        let doc = self.doc;
        let raw = doc.raw(c);
        let mut open = raw[..raw.find('>').unwrap_or(raw.len())].trim_end_matches('/').to_string();
        open.push('>');
        let name = raw[1..].split(|ch: char| ch.is_whitespace() || ch == '>' || ch == '/').next().unwrap_or("").to_string();
        let props = doc.wchild(c, props).map(|p| doc.raw(p)).unwrap_or_default();
        format!("{open}{props}</{name}>")
    }

    // Tables

    fn table(&mut self, c: Id, mut origin: Origin, events: usize) -> Option<Node> {
        let doc = self.doc;
        let mut node = Node::new("table");
        if let Some(p) = doc.wchild(c, "tblPr") {
            node.attrs = table_attrs(doc, p, self.theme);
        }
        // First pass: the grid, without entering the cells.
        let mut rows: Vec<(Id, Vec<SourceCell>, usize)> = Vec::new();
        let mut around_rows = Vec::new();
        let mut trs = Vec::new();
        self.collect(c, "tr", &Around::default(), &mut trs, &mut origin.shell);
        for (tr, around_row) in trs {
            let trpr = doc.wchild(tr, "trPr");
            let skip =
                |n: &str| trpr.and_then(|p| doc.wchild(p, n)).and_then(|g| int_attr(doc, g, "val")).unwrap_or(0).clamp(0, 63) as usize;
            let before = skip("gridBefore");
            let mut col = before;
            let mut cells = Vec::new();
            let mut tcs = Vec::new();
            self.collect(tr, "tc", &Around::default(), &mut tcs, &mut origin.shell);
            for (tc, around) in tcs {
                let p = doc.wchild(tc, "tcPr");
                let span =
                    p.and_then(|p| doc.wchild(p, "gridSpan")).and_then(|g| int_attr(doc, g, "val")).unwrap_or(1).clamp(1, 1000) as usize;
                let merge = p.and_then(|p| doc.wchild(p, "vMerge")).map(|m| doc.val(m).as_deref() == Some("restart"));
                cells.push(SourceCell { id: tc, around, col, span, merge });
                col += span;
            }
            if !cells.is_empty() {
                rows.push((tr, cells, before));
                around_rows.push(around_row);
            }
        }
        if rows.is_empty() {
            return None;
        }
        let cols = rows.iter().filter_map(|(_, cells, _)| cells.last()).map(|c| c.col + c.span).max().unwrap_or(1);
        let grid = self.grid(c, cols, &rows);
        let px: Vec<i64> = grid.iter().map(|w| (*w as f64 / 15.0).round() as i64).collect();
        node.set("grid", json!(grid));
        let change = doc.wchild(c, "tblGrid").and_then(|g| doc.wchild(g, "tblGridChange"));
        node.set("rawTblGridChange", change.map(|g| doc.raw(g)));

        // Vertical merges: (row, cell) of the owner per column, and rows covered.
        let mut owners: HashMap<usize, (usize, usize, usize)> = HashMap::new();
        let mut spans: HashMap<(usize, usize), usize> = HashMap::new();
        let mut merged: HashMap<(usize, usize), Vec<Id>> = HashMap::new();
        let mut continued: HashSet<(usize, usize)> = HashSet::new();
        for (r, (_, cells, before)) in rows.iter().enumerate() {
            let mut next = HashMap::new();
            let mut real = *before > 0 || cells.last().is_some_and(|c| c.col + c.span < cols);
            for (i, cell) in cells.iter().enumerate() {
                let above = owners.get(&cell.col).filter(|(_, _, span)| *span == cell.span).copied();
                match (cell.merge, above) {
                    // A row must keep at least one cell of its own.
                    (Some(false), Some(owner)) if real || i + 1 < cells.len() => {
                        *spans.entry((owner.0, owner.1)).or_insert(1) += 1;
                        merged.entry((owner.0, owner.1)).or_default().push(cell.id);
                        continued.insert((r, i));
                        next.insert(cell.col, owner);
                    }
                    (Some(_), _) => {
                        real = true;
                        next.insert(cell.col, (r, i, cell.span));
                    }
                    (None, _) => real = true,
                }
            }
            owners = next;
        }

        for (r, (tr, cells, before)) in rows.iter().enumerate() {
            let mut row = Node::new("tableRow");
            if let Some(p) = doc.wchild(*tr, "trPr") {
                row.attrs = row_attrs(doc, p);
            }
            if let Some(ex) = doc.wchild(*tr, "tblPrEx") {
                let raw = format!("{}{}", doc.raw(ex), row.str("rawTrPr").unwrap_or(""));
                row.set("rawTrPr", raw);
            }
            around_rows[r].set_on(&mut row);
            let row_events = self.found.events.len();
            // Reusable on its own only when no merge crosses it.
            let mut alone = doc.in_root_scope(*tr) && self.pending.nodes.is_empty() && self.pending.start.is_none();
            if *before > 0 {
                row.content.push(filler(*before, &px[..*before]));
                origin.regions.push(None);
            }
            for (i, cell) in cells.iter().enumerate() {
                if continued.contains(&(r, i)) {
                    alone = false;
                    continue;
                }
                let rowspan = spans.get(&(r, i)).copied().unwrap_or(1);
                alone &= rowspan == 1 && cell.merge.is_none();
                let mut n = Node::new("tableCell");
                let p = doc.wchild(cell.id, "tcPr");
                if let Some(p) = p {
                    n.attrs = cell_attrs(doc, p, self.theme);
                }
                cell.around.set_on(&mut n);
                let mut raw = n.str("rawTcPr").unwrap_or("").to_string();
                if cell.merge == Some(false) {
                    raw.push_str("<w:vMerge/>");
                } else if cell.merge == Some(true) && rowspan == 1 {
                    raw.push_str("<w:vMerge w:val=\"restart\"/>");
                }
                raw.push_str(&self.merged_props(p, merged.get(&(r, i)).map_or(&[], Vec::as_slice)));
                if !raw.is_empty() {
                    n.set("rawTcPr", raw);
                }
                if cell.span > 1 {
                    n.set("colspan", cell.span);
                }
                if rowspan > 1 {
                    n.set("rowspan", rowspan);
                }
                if px.iter().any(|w| *w > 0) {
                    n.set("colwidth", json!(px[cell.col..cell.col + cell.span]));
                }
                n.content = self.blocks(cell.id);
                let mut region = doc.inner(cell.id);
                if doc.self_closed(cell.id) {
                    origin.shell = false;
                }
                if let Some(p) = p {
                    region.start = doc.span(p).end;
                }
                origin.regions.push(Some(region));
                row.content.push(n);
            }
            let end = cells.last().map_or(0, |c| c.col + c.span);
            if end < cols {
                row.content.push(filler(cols - end, &px[end..]));
                origin.regions.push(None);
            }
            if alone {
                let span = doc.span(*tr);
                row.origin = self.origin(Origin {
                    span: span.clone(),
                    own: span,
                    verbatim: true,
                    events: row_events..self.found.events.len(),
                    ..Origin::default()
                });
            }
            node.content.push(row);
        }
        // Markers between rows were moved into a cell.
        node.origin = self.finish_block(origin, events);
        Some(node)
    }

    /// A content control without its content.
    fn control_xml(&self, c: Id) -> String {
        let doc = self.doc;
        let props: String = doc.elements(c).filter(|&p| matches!(doc.w(p), Some("sdtPr" | "sdtEndPr"))).map(|p| doc.raw(p)).collect();
        format!("<w:sdt>{props}<w:sdtContent/></w:sdt>")
    }

    fn inside(&mut self, c: Id, xml: String, around: &Around) -> Around {
        self.keep(&xml);
        let mut inner = around.clone();
        inner.controls.push(json!({"id": c.to_string(), "xml": xml}));
        inner
    }

    /// Rows or cells, looking through content controls.
    fn collect(&mut self, holder: Id, name: &str, around: &Around, out: &mut Vec<(Id, Around)>, shell: &mut bool) {
        let doc = self.doc;
        for c in doc.elements(holder) {
            match doc.w(c) {
                Some(n) if n == name => out.push((c, around.clone())),
                Some("sdt") => {
                    self.feature("contentControl");
                    if let Some(k) = doc.wchild(c, "sdtContent") {
                        let kind = doc.wchild(c, "sdtPr").and_then(|p| str_val(doc, p, "lock")).unwrap_or_default();
                        let mut inner = self.inside(c, self.control_xml(c), around);
                        inner.lock.content |= matches!(kind.as_str(), "contentLocked" | "sdtContentLocked");
                        inner.lock.whole |= matches!(kind.as_str(), "sdtLocked" | "sdtContentLocked");
                        self.collect(k, name, &inner, out, shell);
                    }
                }
                Some("customXml") => {
                    let inner = self.inside(c, self.shell_xml(c, "customXmlPr"), around);
                    self.collect(c, name, &inner, out, shell);
                }
                Some("bookmarkStart" | "bookmarkEnd") => {
                    let node = self.range_marker(c);
                    self.pending.nodes.push(node);
                    self.pending.start.get_or_insert((doc.span(c).start, self.found.events.len()));
                    self.pending.container = None;
                    *shell = false;
                }
                Some("commentRangeStart" | "commentRangeEnd") if !self.in_text_box => self.comment_range(c),
                _ => {}
            }
        }
    }

    /// Column widths in twips, one per column.
    fn grid(&self, tbl: Id, cols: usize, rows: &[(Id, Vec<SourceCell>, usize)]) -> Vec<i64> {
        let doc = self.doc;
        let declared: Vec<i64> = doc
            .wchild(tbl, "tblGrid")
            .map(|g| doc.elements(g).filter(|&c| doc.w(c) == Some("gridCol")).map(|c| int_attr(doc, c, "w").unwrap_or(0).max(0)).collect())
            .unwrap_or_default();
        let sum: i64 = declared.iter().sum();
        let mut own = vec![0i64; cols];
        for (_, cells, _) in rows.iter().take(50) {
            for c in cells.iter().filter(|c| c.span == 1) {
                if own[c.col] > 0 {
                    continue;
                }
                let w = doc
                    .wchild(c.id, "tcPr")
                    .and_then(|p| doc.wchild(p, "tcW"))
                    .filter(|&w| doc.wattr(w, "type").is_none_or(|t| t == "dxa"));
                own[c.col] = w.and_then(|w| doc.wattr(w, "w")).and_then(|w| twips(&w)).unwrap_or(0).max(0);
            }
        }
        let known = own.iter().all(|w| *w > 0);
        let own_sum: i64 = own.iter().sum();
        // Some generators write a meaningless grid next to correct cell widths.
        if declared.len() == cols && sum > 0 && !(known && (own_sum - sum).abs() * 5 > sum) {
            return declared;
        }
        if known {
            return own;
        }
        (0..cols).map(|i| declared.get(i).copied().unwrap_or(own[i])).collect()
    }

    /// Properties of the continued cells, when they differ from the first one.
    fn merged_props(&self, owner: Option<Id>, cells: &[Id]) -> String {
        let doc = self.doc;
        let own = |tcpr: Option<Id>| -> String {
            tcpr.map(|p| {
                doc.elements(p).filter(|&c| !matches!(doc.w(c), Some("tcW" | "gridSpan" | "vMerge"))).map(|c| doc.raw(c)).collect()
            })
            .unwrap_or_default()
        };
        let first = own(owner);
        let rest: Vec<String> = cells.iter().map(|&c| own(doc.wchild(c, "tcPr"))).collect();
        if rest.iter().all(|r| *r == first) {
            return String::new();
        }
        rest.iter().map(|r| format!("<w:{MERGED}>{r}</w:{MERGED}>")).collect()
    }

    // Paragraphs

    fn paragraph(&mut self, c: Id) -> Node {
        let doc = self.doc;
        let mut node = Node::new("paragraph");
        if let Some(p) = doc.wchild(c, "pPr") {
            let source = &doc.src[doc.span(p)];
            node.attrs = match self.paragraphs.get(source) {
                Some(a) => a.clone(),
                None => {
                    let a = paragraph_attrs(doc, p, self.theme);
                    if doc.in_root_scope(p) {
                        self.paragraphs.insert(source, a.clone());
                    }
                    a
                }
            };
            if let Some(s) = doc.wchild(p, "sectPr").filter(|_| !self.in_text_box) {
                let id = format!("s{}", self.found.sections.len() + 1);
                self.found.sections.push((id.clone(), s));
                node.set("sectionId", id);
            }
        }
        let mut tokens: Vec<Token> = std::mem::take(&mut self.pending.nodes).into_iter().map(Token::Node).collect();
        self.pending.start = None;
        self.inline(c, &[], &mut tokens);
        node.content = self.fold(tokens);
        node
    }

    fn inline(&mut self, container: Id, outer: &[Mark], out: &mut Vec<Token>) {
        let doc = self.doc;
        for c in doc.elements(container) {
            let with = |mark: Mark| -> Vec<Mark> {
                let mut m = outer.to_vec();
                m.retain(|o| o.kind != mark.kind);
                m.push(mark);
                m
            };
            match (doc.ns(c), doc.local(c)) {
                (Ns::W, "r") => self.run(c, outer, out),
                (Ns::W, "pPr" | "proofErr" | "sdtPr" | "sdtEndPr" | "smartTagPr" | "customXmlPr" | "fldData") => {}
                (Ns::W, "hyperlink") => {
                    let link = self.link(c);
                    self.inline(c, &with(link), out);
                }
                (Ns::W, "ins" | "moveTo") => {
                    let mut m = Mark::new("insertion");
                    m.attrs = change_attrs(doc, c, false);
                    self.inline(c, &with(m), out);
                }
                (Ns::W, "del" | "moveFrom") => {
                    let mut m = Mark::new("deletion");
                    m.attrs = change_attrs(doc, c, false);
                    self.inline(c, &with(m), out);
                }
                (Ns::W, "fldSimple") if doc.wchild(c, "fldData").is_none() => {
                    let instr = doc.wattr(c, "instr").unwrap_or_default().into_owned();
                    let mut inner = Vec::new();
                    self.inline(c, outer, &mut inner);
                    let raw = doc.raw(c);
                    let tag = raw[..raw.find('>').unwrap_or(raw.len() - 1)].trim_end_matches('/');
                    let mut n = Node::new("field").with("kind", field_kind(&instr)).with("instr", instr).with("raw", format!("{tag}/>"));
                    if doc.wattr(c, "dirty").is_some_and(|d| !crate::elem::is_false(&d)) {
                        n.set("dirty", true);
                    }
                    if is_locked(doc, c) {
                        n.set("locked", true);
                    }
                    n.marks = self.leaf_marks(&[], outer);
                    n.content = self.fold(inner);
                    out.push(Token::Node(n));
                }
                (Ns::W, name @ ("sdt" | "smartTag" | "customXml" | "dir" | "bdo")) => {
                    let (xml, content) = match name {
                        "sdt" => {
                            self.feature("contentControl");
                            (self.control_xml(c), doc.wchild(c, "sdtContent"))
                        }
                        "smartTag" => (self.shell_xml(c, "smartTagPr"), Some(c)),
                        _ => (self.shell_xml(c, "customXmlPr"), Some(c)),
                    };
                    self.keep(&xml);
                    out.push(Token::Node(raw_inline(xml, "wrapStart", "", self.leaf_marks(&[], outer))));
                    if let Some(content) = content {
                        self.inline(content, outer, out);
                    }
                    out.push(Token::Node(raw_inline(String::new(), "wrapEnd", "", self.leaf_marks(&[], outer))));
                }
                (Ns::W, "commentRangeStart" | "commentRangeEnd") if !self.in_text_box => self.comment_range(c),
                (Ns::W, _) if is_range_marker(doc, c) => {
                    let n = self.range_marker(c);
                    if outer.iter().any(|m| m.kind == "link") {
                        self.placed(&n, Place::Link);
                    }
                    out.push(Token::Node(n));
                }
                (Ns::M, "oMath" | "oMathPara") => {
                    let n = Node::new("math").with("omml", doc.raw(c)).with("display", doc.local(c) == "oMathPara");
                    let marks = self.leaf_marks(&[], outer);
                    out.push(Token::Node(Node { marks, ..n }));
                }
                _ => {
                    let xml = doc.raw(c);
                    self.keep(&xml);
                    self.feature("other");
                    let marks = self.leaf_marks(&[], outer);
                    out.push(Token::Node(raw_inline(xml, "unknown", self.visible_text(c), marks)));
                }
            }
        }
    }

    fn link(&mut self, c: Id) -> Mark {
        let doc = self.doc;
        let mut mark = Mark::new("link");
        if let Some(rel) = doc.attr(c, Ns::R, "id").and_then(|id| self.rels.get(&id)) {
            mark = mark.with("href", rel.target.as_str());
        }
        mark = mark
            .with("anchor", doc.wattr(c, "anchor").map(|a| a.into_owned()))
            .with("tooltip", doc.wattr(c, "tooltip").map(|a| a.into_owned()));
        let raw = doc.raw(c);
        let tag = raw[..raw.find('>').unwrap_or(raw.len() - 1)].trim_end_matches('/');
        if !self.found.links.iter().any(|(a, _)| *a == mark.attrs) {
            self.found.links.push((mark.attrs.clone(), format!("{tag}>")));
        }
        mark
    }

    /// Marks of an inline node: run formatting, then what surrounds the run.
    fn leaf_marks(&mut self, run: &[Mark], outer: &[Mark]) -> Vec<Mark> {
        let mut marks = Vec::with_capacity(run.len() + outer.len() + self.open_comments.len());
        marks.extend_from_slice(run);
        marks.extend_from_slice(outer);
        for id in &self.open_comments {
            marks.push(Mark::new("comment").with("id", id.as_str()));
            if !self.marked.contains(id) {
                self.marked.insert(id.clone());
            }
        }
        marks
    }

    fn comment_range(&mut self, c: Id) {
        let Some(id) = self.doc.wattr(c, "id").map(|i| i.into_owned()) else { return };
        if self.doc.w(c) == Some("commentRangeStart") {
            if !self.open_comments.contains(&id) {
                self.open_comments.push(id.clone());
            }
            self.found.events.push(CommentEvent::Start(id));
        } else {
            self.open_comments.retain(|o| *o != id);
            self.found.events.push(CommentEvent::End(id));
        }
    }

    /// Remembers that a marker sat somewhere the document model cannot say.
    fn placed(&mut self, node: &Node, place: Place) {
        let xml = node.str("xml").map(str::to_string).unwrap_or_else(|| marker_xml(node));
        self.found.places.insert(xml, place);
    }

    fn range_marker(&mut self, c: Id) -> Node {
        let doc = self.doc;
        let id = doc.wattr(c, "id").map(|v| v.into_owned());
        let attrs = doc.attrs(c).len();
        match doc.w(c) {
            Some("bookmarkStart") if attrs == 2 => {
                if let Some(name) = doc.wattr(c, "name") {
                    return Node::new("bookmarkStart").with("id", id).with("name", name.into_owned());
                }
            }
            Some("bookmarkEnd") if attrs == 1 => return Node::new("bookmarkEnd").with("id", id),
            _ => {}
        }
        raw_inline(doc.raw(c), "marker", "", Vec::new())
    }

    fn run(&mut self, c: Id, outer: &[Mark], out: &mut Vec<Token>) {
        let doc = self.doc;
        let rpr = doc.wchild(c, "rPr");
        let own: Vec<Mark> = match rpr {
            None => Vec::new(),
            Some(p) => {
                let source = &doc.src[doc.span(p)];
                match self.runs.get(source) {
                    Some(m) => m.clone(),
                    None => {
                        let m = run_marks(doc, p, self.theme);
                        if doc.in_root_scope(p) {
                            self.runs.insert(source, m.clone());
                        }
                        m
                    }
                }
            }
        };
        let props = rpr.map(|p| doc.raw(p)).unwrap_or_default();
        let piece = |xml: String| format!("<w:r>{props}{xml}</w:r>");
        let kids: Vec<Id> = doc.elements(c).filter(|&k| Some(k) != rpr).collect();
        let mut skip = None;
        for (i, &k) in kids.iter().enumerate() {
            if skip == Some(k) {
                continue;
            }
            if doc.ns(k) == Ns::W {
                match doc.local(k) {
                    "t" | "delText" => {
                        let mut text = doc.text_of(k);
                        if doc.attr(k, Ns::Xml, "space").as_deref() != Some("preserve") && text.contains(char::is_whitespace) {
                            text = text.trim_matches([' ', '\t', '\r', '\n']).to_string().into();
                        }
                        if text.is_empty() {
                            continue;
                        }
                        let marks = self.leaf_marks(&own, outer);
                        if let Some(Token::Node(last)) = out.last_mut() {
                            if last.kind == "text" && last.marks == marks {
                                if let Some(t) = &mut last.text {
                                    t.push_str(&text);
                                    continue;
                                }
                            }
                        }
                        out.push(Token::Node(Node::text(text, marks)));
                        continue;
                    }
                    "lastRenderedPageBreak" => continue,
                    "commentReference" if !self.in_text_box => {
                        let Some(id) = doc.wattr(k, "id").map(|v| v.into_owned()) else { continue };
                        let xml = piece(doc.raw(k));
                        if self.marked.contains(&id) {
                            self.found.comment_refs.entry(id.clone()).or_insert(xml);
                            self.found.events.push(CommentEvent::Ref(id));
                        } else {
                            let marks = self.leaf_marks(&own, outer);
                            out.push(Token::Node(raw_inline(xml, "commentRef", "", marks)));
                        }
                        continue;
                    }
                    "fldChar" => {
                        let mut marks = self.leaf_marks(&own, outer);
                        let xml = piece(doc.raw(k));
                        out.push(match doc.wattr(k, "fldCharType").as_deref() {
                            Some("begin") => {
                                let dirty = doc.wattr(k, "dirty").is_some_and(|d| !crate::elem::is_false(&d));
                                // Formatting belongs to the runs kept in `raw`.
                                marks.retain(|m| m.kind != "rawRPr");
                                let locked = is_locked(doc, k);
                                Token::Begin { xml, marks, run: if i == 0 { c } else { 0 }, dirty, locked }
                            }
                            Some("separate") => Token::Separate { xml, run: if i + 1 == kids.len() { c } else { 0 } },
                            _ => Token::End { xml, marks },
                        });
                        continue;
                    }
                    "instrText" | "delInstrText" => {
                        out.push(Token::Code { xml: piece(doc.raw(k)) });
                        continue;
                    }
                    _ => {}
                }
            }
            let marks = self.leaf_marks(&own, outer);
            let simple = match (doc.ns(k), doc.local(k), doc.attrs(k).len()) {
                (Ns::W, "tab", 0) => Some("tab"),
                (Ns::W, "cr", 0) => Some("hardBreak"),
                (Ns::W, "noBreakHyphen", _) => Some("noBreakHyphen"),
                (Ns::W, "softHyphen", _) => Some("softHyphen"),
                (Ns::W, "br", 0) => Some("hardBreak"),
                (Ns::W, "br", 1) => match doc.wattr(k, "type").as_deref() {
                    Some("page") => Some("pageBreak"),
                    Some("column") => Some("columnBreak"),
                    Some("textWrapping") => Some("hardBreak"),
                    _ => None,
                },
                _ => None,
            };
            if let Some(kind) = simple {
                out.push(Token::Node(Node { marks, ..Node::new(kind) }));
                continue;
            }
            let node = match (doc.ns(k), doc.local(k)) {
                (Ns::W, name @ ("footnoteReference" | "endnoteReference")) => {
                    let mut n = Node::new(if name == "footnoteReference" { "footnoteRef" } else { "endnoteRef" })
                        .with("noteId", doc.wattr(k, "id").map(|v| v.into_owned()));
                    if doc.wattr(k, "customMarkFollows").is_some_and(|v| !crate::elem::is_false(&v)) {
                        // The mark is the text right after the reference.
                        let next = kids.get(i + 1).copied().filter(|&t| matches!(doc.w(t), Some("t" | "delText")));
                        skip = next;
                        n.set("customMark", next.map(|t| doc.text_of(t).into_owned()).unwrap_or_default());
                    }
                    Node { marks, ..n }
                }
                (Ns::W, "drawing") | (Ns::Mc, "AlternateContent") => self.drawing(k, &props, marks),
                (_, name) => {
                    let (label, text) = match name {
                        "footnoteRef" | "endnoteRef" => ("noteNumber", String::new()),
                        "annotationRef" => ("marker", String::new()),
                        "sym" => ("symbol", symbol(doc, k)),
                        "ptab" => ("tab", "\t".into()),
                        "pict" => {
                            let image = doc.find(k, Ns::V, "imagedata").is_some();
                            self.feature(if is_watermark(doc, k) {
                                "watermark"
                            } else if image {
                                "oldImage"
                            } else {
                                "drawing"
                            });
                            (if image { "image" } else { "textBox" }, self.visible_text(k))
                        }
                        "object" => {
                            self.feature("ole");
                            ("ole", String::new())
                        }
                        "ruby" => {
                            let base = doc.wchild(k, "rubyBase");
                            ("ruby", base.map(|b| self.visible_text(b)).unwrap_or_default())
                        }
                        "br" => ("break", "\n".into()),
                        _ => ("unknown", self.visible_text(k)),
                    };
                    let mut node = raw_inline(piece(doc.raw(k)), label, text, marks);
                    node.set("links", self.links_in(k));
                    node
                }
            };
            if let Some(xml) = node.str("xml").or(node.str("raw")).map(str::to_string) {
                self.keep(&xml);
            }
            out.push(Token::Node(node));
        }
    }

    fn drawing(&mut self, k: Id, props: &str, marks: Vec<Mark>) -> Node {
        let doc = self.doc;
        let mut node = match drawing::read(doc, k, self.rels, self.theme) {
            Drawing::Image(n) => {
                self.found.media.extend(n.str("mediaId").map(str::to_string));
                n
            }
            Drawing::Shape(mut n, text) => {
                if let Some(t) = text {
                    n.set("textDoc", self.text_box(t));
                }
                n
            }
            Drawing::Other(label) => {
                self.feature(match label {
                    "chart" => "chart",
                    "smartArt" => "smartArt",
                    _ if is_watermark(doc, k) => "watermark",
                    _ => "drawing",
                });
                let mut node = raw_inline(format!("<w:r>{props}{}</w:r>", doc.raw(k)), label, self.visible_text(k), marks);
                node.set("links", self.links_in(k));
                return node;
            }
        };
        node.set("raw", doc.raw(k));
        node.set("links", self.links_in(k));
        node.marks = marks;
        node
    }

    /// Text inside a shape: a story of its own, without comments or sections.
    fn text_box(&mut self, content: Id) -> Value {
        let mut inner = Reader::new(self.doc, self.theme, self.rels);
        inner.in_text_box = true;
        inner.nesting = MAX_NESTING - 2;
        let node = Node { content: inner.blocks(content), ..Node::new("doc") };
        self.found.media.append(&mut inner.found.media);
        self.found.rel_raws.extend(inner.found.rel_raws);
        serde_json::to_value(node).unwrap_or(Value::Null)
    }

    // Fields

    /// Turns complex field runs into `field` nodes. Fields that start or end
    /// in another paragraph stay as `fieldStart` / `fieldEnd` markers.
    fn fold(&mut self, tokens: Vec<Token>) -> Vec<Node> {
        let mut base: Vec<Node> = Vec::with_capacity(tokens.len());
        let mut stack: Vec<Frame> = Vec::new();
        fn push(stack: &mut [Frame], base: &mut Vec<Node>, node: Node) {
            match stack.last_mut() {
                Some(f) => {
                    // Content in the middle of the code cannot be rebuilt from pieces.
                    if !f.separated {
                        f.run = 0;
                    }
                    f.nodes.push(node);
                }
                None => base.push(node),
            }
        }
        for t in tokens {
            match t {
                Token::Node(n) => push(&mut stack, &mut base, n),
                Token::Begin { xml, marks, run, dirty, locked } => {
                    stack.push(Frame { begin: xml, code: String::new(), marks, run, dirty, locked, separated: false, nodes: Vec::new() })
                }
                Token::Code { xml } => match stack.last_mut() {
                    Some(f) if !f.separated => f.code.push_str(&xml),
                    _ => push(&mut stack, &mut base, raw_inline(xml, "fieldCode", "", Vec::new())),
                },
                Token::Separate { xml, run } => match stack.last_mut() {
                    Some(f) if !f.separated => {
                        if !f.nodes.is_empty() {
                            // Nested fields in the code: keep the source runs whole.
                            match self.sibling_runs(f.run, run) {
                                Some(raw) => f.begin = raw,
                                None => f.begin = format!("{}{}{xml}", f.begin, f.code),
                            }
                            f.nodes.clear();
                        } else {
                            f.begin = format!("{}{}{xml}", f.begin, f.code);
                        }
                        f.code.clear();
                        f.separated = true;
                    }
                    _ => push(&mut stack, &mut base, raw_inline(xml, "fieldCode", "", Vec::new())),
                },
                Token::End { xml, marks } => match stack.pop() {
                    Some(f) => {
                        let mut raw = format!("{}{}", f.begin, f.code);
                        let instr = field_code(&raw);
                        // The formatting of this run is nowhere else.
                        raw.push_str(&xml);
                        let mut n = Node::new("field").with("kind", field_kind(&instr)).with("instr", instr).with("raw", raw);
                        if f.dirty {
                            n.set("dirty", true);
                        }
                        if f.locked {
                            n.set("locked", true);
                        }
                        n.marks = f.marks;
                        n.content = f.nodes;
                        push_field(&mut stack, &mut base, n);
                    }
                    None => base.push(raw_inline(xml, "fieldEnd", "", marks)),
                },
            }
        }
        fn push_field(stack: &mut [Frame], base: &mut Vec<Node>, n: Node) {
            match stack.last_mut() {
                // Remembered only so that the outer field knows it is nested.
                Some(f) => f.nodes.push(n),
                None => base.push(n),
            }
        }
        for f in stack {
            base.push(raw_inline(format!("{}{}", f.begin, f.code), "fieldStart", "", f.marks));
            base.extend(f.nodes);
        }
        base
    }

    /// Source of the consecutive sibling runs from `first` to `last`.
    fn sibling_runs(&self, first: Id, last: Id) -> Option<String> {
        let doc = self.doc;
        if first == 0 || last == 0 || doc.parent(first) != doc.parent(last) {
            return None;
        }
        let mut out = String::new();
        for c in doc.elements(doc.parent(first)).skip_while(|&c| c != first) {
            if doc.w(c) == Some("r") {
                out.push_str(&doc.raw(c));
            }
            if c == last {
                return Some(out);
            }
        }
        None
    }
}

fn filler(span: usize, px: &[i64]) -> Node {
    let mut n = Node::new("tableCell").with("rawTcPr", SKIP);
    if span > 1 {
        n.set("colspan", span);
    }
    if px.iter().any(|w| *w > 0) {
        n.set("colwidth", json!(px));
    }
    n.content.push(Node::new("paragraph"));
    n
}

fn symbol(doc: &Doc, id: Id) -> String {
    let code = doc.wattr(id, "char").and_then(|c| u32::from_str_radix(&c, 16).ok());
    code.and_then(char::from_u32).map(String::from).unwrap_or_default()
}

/// Zero-width range markup allowed between blocks and between runs.
fn is_range_marker(doc: &Doc, id: Id) -> bool {
    matches!(doc.w(id), Some(n) if n == "permStart" || n == "permEnd" || n.ends_with("RangeStart") || n.ends_with("RangeEnd") || n == "bookmarkStart" || n == "bookmarkEnd")
}

/// XML of a bookmark node.
pub fn marker_xml(n: &Node) -> String {
    let id = crate::xml::escape_attr(n.str("id").unwrap_or("0"));
    if n.kind == "bookmarkEnd" {
        return format!("<w:bookmarkEnd w:id=\"{id}\"/>");
    }
    format!("<w:bookmarkStart w:id=\"{id}\" w:name=\"{}\"/>", crate::xml::escape_attr(n.str("name").unwrap_or("")))
}

/// Whether a paragraph run property such as `w:titlePg` is on below `holder`.
pub fn flag(doc: &Doc, holder: Id, name: &str) -> bool {
    doc.wchild(holder, name).is_some_and(|c| is_on(doc, c))
}

/// Value of a child's `w:val`.
pub fn value(doc: &Doc, holder: Id, name: &str) -> Option<String> {
    str_val(doc, holder, name)
}

/// Reads the text of a shape on its own, for comparison.
pub fn read_text_box(doc: &Doc, content: Id, theme: &Theme, rels: &RelTable) -> Option<Node> {
    serde_json::from_value(Reader::new(doc, theme, rels).text_box(content)).ok()
}
