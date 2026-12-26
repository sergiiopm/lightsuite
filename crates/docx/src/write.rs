//! Story writer. Blocks equal to an original one are copied verbatim; a table
//! or content control whose own properties did not change keeps its source
//! around the new content; the rest is written from the document model.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::ops::Range;

use serde_json::Value;

use crate::drawing;
use crate::hash::{identity, measure, Meta, Metas};
use crate::ids::Ids;
use crate::model::{as_int, Attrs, DocumentParts, Mark, Node};
use crate::ns::{in_dialect, Ns};
use crate::package::RelTable;
use crate::props::{
    cell_attrs, change_attrs, change_element, from_attr, render_cell, render_marks, render_paragraph_attrs, render_row, render_table,
};
use crate::read::{field_code, has_rels, marker_xml, CommentEvent, Found, Origin, Place, MERGED, SKIP};
use crate::theme::Theme;
use crate::xml::{escape_attr, escape_text, Doc, Patch};

/// State shared by every part of one save.
pub struct Shared<'s> {
    pub theme: &'s Theme,
    pub strict: bool,
    pub parts: &'s DocumentParts,
    pub ids: Ids,
    /// `w:sectPr` by section id.
    pub sections: HashMap<String, String>,
    pub changed_sections: HashSet<String>,
    /// Raw values holding relationships, with the relationships of their part.
    pub raw_homes: Vec<(&'s HashSet<String>, &'s RelTable)>,
    pub comment_refs: HashMap<String, String>,
    pub next_drawing: u32,
    /// Controls around rows and cells written so far, by the id the model gives them.
    pub controls: HashSet<String>,
    pub next_control: i32,
    pub known_media: &'s dyn Fn(&str) -> bool,
    /// Type of the relationship to a part that is not in the package.
    pub added_type: &'s dyn Fn(&str) -> Option<String>,
    /// Images the file already lacked when it was opened. They stay as they were.
    pub lost_media: HashSet<String>,
    /// The first image that the package does not have. The save fails.
    pub missing_media: Option<String>,
}

/// First and last inline node of a comment.
type Places = HashMap<String, (u32, u32)>;

pub struct Writer<'w, 's> {
    shared: &'w mut Shared<'s>,
    rels: &'w mut RelTable,
    /// The original part; `None` for new ones.
    source: Option<(&'w Doc<'w>, &'w Found)>,
    pool: HashMap<u64, Vec<u32>>,
    shells: HashMap<u64, Vec<u32>>,
    used: HashSet<u32>,
    last: u32,
    metas: Metas,
    starts: Vec<(u32, String)>,
    ends: Vec<(u32, String)>,
    /// Unpaired field markers, by inline position.
    stray: HashSet<u32>,
    leaf: u32,
    /// XML to add at the start and end of some paragraphs.
    inject: HashMap<*const Node, (String, String)>,
}

#[derive(Debug, Clone, Default, PartialEq)]
struct Outer {
    link: Option<String>,
    /// `(start tag, element name)` of insertions and deletions.
    changes: Vec<(String, &'static str)>,
}

enum Piece {
    Run {
        outer: Outer,
        rpr: String,
        xml: String,
    },
    /// Paragraph-level content.
    Whole {
        outer: Outer,
        xml: String,
    },
    /// Range markup, valid anywhere. `linked` when it belongs inside the link next to it.
    Marker {
        xml: String,
        linked: bool,
    },
    Open(String),
    Close(String),
}

impl<'w, 's> Writer<'w, 's> {
    pub fn new(shared: &'w mut Shared<'s>, rels: &'w mut RelTable, source: Option<(&'w Doc<'w>, &'w Found)>) -> Self {
        Writer {
            shared,
            rels,
            source,
            pool: HashMap::new(),
            shells: HashMap::new(),
            used: HashSet::new(),
            last: 0,
            metas: Metas::new(),
            starts: Vec::new(),
            ends: Vec::new(),
            stray: HashSet::new(),
            leaf: 0,
            inject: HashMap::new(),
        }
    }

    /// Makes the original blocks of a story available for reuse.
    pub fn learn(&mut self, original: &Node) {
        let mut metas = Metas::new();
        measure(original, &mut metas);
        self.learn_node(original, &metas);
    }

    fn learn_node(&mut self, node: &Node, metas: &Metas) {
        node.content.iter().filter(|c| metas.contains_key(&std::ptr::from_ref(*c))).for_each(|c| self.learn_node(c, metas));
        if let (true, Some(m)) = (node.origin > 0, metas.get(&std::ptr::from_ref(node))) {
            self.pool.entry(m.full).or_default().push(node.origin);
            if matches!(node.kind.as_str(), "table" | "sdtBlock") {
                self.shells.entry(m.shell).or_default().push(node.origin);
            }
        }
    }

    /// Writes a whole story.
    pub fn story(&mut self, doc: &Node) -> String {
        self.metas.clear();
        self.inject.clear();
        self.leaf = 0;
        measure(doc, &mut self.metas);
        self.place(doc);
        self.blocks(&doc.content)
    }

    /// Finds where comments start and end, and field markers without a pair.
    fn place(&mut self, doc: &Node) {
        fn walk(node: &Node, leaf: &mut u32, places: &mut Places, fields: &mut Vec<u32>, stray: &mut HashSet<u32>) {
            for c in &node.content {
                if !matches!(c.kind.as_str(), "paragraph" | "table" | "tableRow" | "tableCell" | "sdtBlock" | "rawBlock") {
                    let at = *leaf;
                    *leaf += 1;
                    for id in c.marks.iter().filter(|m| m.kind == "comment").filter_map(|m| m.str("id")) {
                        places.entry(id.to_string()).or_insert((at, at)).1 = at;
                    }
                    if c.kind == "rawInline" {
                        match c.str("label") {
                            Some("fieldStart") => fields.push(at),
                            Some("fieldEnd") if fields.pop().is_none() => {
                                stray.insert(at);
                            }
                            _ => {}
                        }
                    }
                }
                walk(c, leaf, places, fields, stray);
            }
        }
        let mut places = Places::new();
        let mut open = Vec::new();
        self.stray.clear();
        walk(doc, &mut 0, &mut places, &mut open, &mut self.stray);
        self.stray.extend(open);
        let comments = &self.shared.parts.comments;
        places.retain(|id, _| comments.contains_key(id));
        // Replies share the place of the comment they answer.
        for (id, c) in comments {
            let parent = c.parent_id.as_ref().and_then(|p| places.get(p)).copied();
            if let (false, Some(p)) = (places.contains_key(id), parent) {
                places.insert(id.clone(), p);
            }
        }
        let order = |id: &String| (comments.get(id).is_some_and(|c| c.parent_id.is_some()), id.parse::<i64>().unwrap_or(0));
        let sorted = |pick: fn(&(u32, u32)) -> u32| {
            let mut v: Vec<(u32, String)> = places.iter().map(|(id, p)| (pick(p), id.clone())).collect();
            v.sort_by_key(|(at, id)| (*at, order(id)));
            v
        };
        self.starts = sorted(|p| p.0);
        self.ends = sorted(|p| p.1);
    }

    fn meta(&self, node: &Node) -> Meta {
        self.metas.get(&std::ptr::from_ref(node)).copied().unwrap_or(Meta { full: 0, shell: 0, leaves: 0 })
    }

    fn within(list: &[(u32, String)], range: &Range<u32>) -> Vec<String> {
        let from = list.partition_point(|(at, _)| *at < range.start);
        list[from..].iter().take_while(|(at, _)| *at < range.end).map(|(_, id)| id.clone()).collect()
    }

    /// Whether the source of `origin` places the same comments as the document
    /// now does over `leaves`.
    fn same_comments(&self, found: &Found, origin: &Origin, leaves: &Range<u32>) -> bool {
        let mut starts = Self::within(&self.starts, leaves);
        let mut ends = Self::within(&self.ends, leaves);
        let mut refs = ends.clone();
        for e in &found.events[origin.events.clone()] {
            let (list, id) = match e {
                CommentEvent::Start(id) => (&mut starts, id),
                CommentEvent::End(id) => (&mut ends, id),
                CommentEvent::Ref(id) if id.is_empty() => continue,
                CommentEvent::Ref(id) => (&mut refs, id),
            };
            match list.iter().position(|i| i == id) {
                Some(i) => {
                    list.remove(i);
                }
                None => return false,
            }
        }
        starts.is_empty() && ends.is_empty() && refs.is_empty()
    }

    fn sections_unchanged(&self, node: &Node) -> bool {
        self.shared.changed_sections.is_empty()
            || node.str("sectionId").is_none_or(|s| !self.shared.changed_sections.contains(s))
                && node.content.iter().all(|c| self.sections_unchanged(c))
    }

    /// The original block to use for `hash`: the next one in document order.
    fn pick(&self, list: Option<&Vec<u32>>, ok: impl Fn(&Origin) -> bool) -> Option<u32> {
        let (_, found) = self.source?;
        let free = || list.into_iter().flatten().copied().filter(|o| !self.used.contains(o) && ok(&found.origins[*o as usize - 1]));
        free().find(|o| *o > self.last).or_else(|| free().next())
    }

    fn verbatim(&mut self, node: &Node) -> Option<String> {
        let (doc, found) = self.source?;
        let meta = self.meta(node);
        let leaves = self.leaf..self.leaf + meta.leaves;
        if self.stray.iter().any(|s| leaves.contains(s)) || !self.sections_unchanged(node) || self.injected(node) {
            return None;
        }
        let origin = self.pick(self.pool.get(&meta.full), |o| o.verbatim && self.same_comments(found, o, &leaves))?;
        self.used.insert(origin);
        self.last = origin;
        self.leaf = leaves.end;
        Some(doc.src[found.origins[origin as usize - 1].span.clone()].to_string())
    }

    fn injected(&self, node: &Node) -> bool {
        !self.inject.is_empty() && (self.inject.contains_key(&std::ptr::from_ref(node)) || node.content.iter().any(|c| self.injected(c)))
    }

    fn blocks(&mut self, nodes: &[Node]) -> String {
        let mut out = String::new();
        for n in nodes {
            self.block(n, &mut out);
        }
        out
    }

    /// Content of a container that must end with a paragraph.
    fn closed_blocks(&mut self, nodes: &[Node]) -> String {
        let mut out = self.blocks(nodes);
        if nodes.last().is_none_or(|n| n.kind != "paragraph") {
            out.push_str("<w:p/>");
        }
        out
    }

    fn block(&mut self, node: &Node, out: &mut String) {
        if node.kind == "sdtBlock" {
            self.wrap_contents(node);
        }
        if let Some(xml) = self.verbatim(node) {
            out.push_str(&xml);
            return;
        }
        match node.kind.as_str() {
            "paragraph" => self.paragraph(node, out),
            "table" | "sdtBlock" => {
                if !self.shell(node, out) {
                    if node.kind == "table" {
                        self.table(node, out);
                    } else {
                        self.control(node, out);
                    }
                }
            }
            "rawBlock" => match node.str("xml").map(|x| self.adopt(x, node.attr("links"))) {
                Some(Some(xml)) => out.push_str(&xml),
                _ => out.push_str(&plain_paragraph(node.str("text").unwrap_or(""))),
            },
            // Tolerate content without its container.
            _ => node.content.iter().for_each(|c| self.block(c, out)),
        }
    }

    /// Reuses the source of a table or control around its new content.
    fn shell(&mut self, node: &Node, out: &mut String) -> bool {
        let Some((doc, found)) = self.source else { return false };
        let meta = self.meta(node);
        let contents: Vec<&Node> = if node.kind == "table" { node.content.iter().flat_map(|r| &r.content).collect() } else { vec![node] };
        let Some(id) = self.pick(self.shells.get(&meta.shell), |o| o.shell && o.regions.len() == contents.len()) else { return false };
        self.used.insert(id);
        let origin = &found.origins[id as usize - 1];
        let mut at = origin.own.start;
        for (region, holder) in origin.regions.iter().zip(contents) {
            let Some(region) = region else {
                self.leaf += self.meta(holder).leaves;
                continue;
            };
            out.push_str(&doc.src[at..region.start]);
            let xml = if node.kind == "table" { self.closed_blocks(&holder.content) } else { self.blocks(&holder.content) };
            out.push_str(&xml);
            at = region.end;
        }
        out.push_str(&doc.src[at..origin.own.end]);
        self.last = self.last.max(id);
        true
    }

    // Content controls

    /// Field runs around contents the editor generated without them.
    fn wrap_contents(&mut self, node: &Node) {
        let Some(instr) = node.str("instr").filter(|i| !i.trim().is_empty()) else { return };
        fn has_field(n: &Node) -> bool {
            matches!(n.str("label"), Some("fieldStart"))
                || n.kind == "field" && n.str("kind") == Some("toc")
                || n.content.iter().any(has_field)
        }
        let paragraphs: Vec<&Node> = node.content.iter().filter(|n| n.kind == "paragraph").collect();
        if node.content.iter().any(has_field) {
            return;
        }
        let first = paragraphs.iter().find(|p| p.str("styleId").is_none_or(|s| !self.is_contents_title(s))).or(paragraphs.last());
        let (Some(first), Some(last)) = (first, paragraphs.last()) else { return };
        let begin = format!("{}{}{}", fld_char("begin", ""), instr_run(instr, "", false), fld_char("separate", ""));
        self.inject.entry(std::ptr::from_ref(*first)).or_default().0 = begin;
        self.inject.entry(std::ptr::from_ref(*last)).or_default().1 = fld_char("end", "");
    }

    fn is_contents_title(&self, style: &str) -> bool {
        self.shared.parts.styles.styles.get(style).map_or(style == "TOCHeading", |s| s.name.eq_ignore_ascii_case("toc heading"))
    }

    fn control(&mut self, node: &Node, out: &mut String) {
        let content = self.blocks(&node.content);
        let raw = node.str("rawSdtPr").unwrap_or("");
        if let Some(name) = raw.strip_prefix('<').and_then(|r| r.split([' ', '>', '/']).next()).filter(|n| n.ends_with("customXml")) {
            let close = format!("</{name}>");
            out.push_str(raw.trim_end_matches(&close));
            out.push_str(&content);
            out.push_str(&close);
            return;
        }
        let toc = "<w:sdtPr><w:docPartObj><w:docPartGallery w:val=\"Table of Contents\"/><w:docPartUnique/></w:docPartObj></w:sdtPr>";
        let props = match self.adopt(raw, None) {
            Some(r) if !r.is_empty() => r,
            _ if node.str("kind") == Some("toc") => toc.to_string(),
            _ => String::new(),
        };
        out.push_str(&format!("<w:sdt>{props}<w:sdtContent>{content}</w:sdtContent></w:sdt>"));
    }

    // Tables

    fn table(&mut self, node: &Node, out: &mut String) {
        let rows = &node.content;
        // Columns, following the spans.
        let mut layout: Vec<Vec<(usize, Option<usize>)>> = Vec::new();
        let mut covered: Vec<Vec<Option<(usize, usize)>>> = vec![Vec::new(); rows.len()];
        let mut cols = 0;
        for (r, row) in rows.iter().enumerate() {
            let mut col = 0;
            let mut line = Vec::new();
            for (i, cell) in row.content.iter().enumerate() {
                while covered[r].get(col).copied().flatten().is_some() {
                    col += 1;
                }
                let span = cell_span(cell, "colspan");
                line.push((col, Some(i)));
                for below in covered.iter_mut().skip(r + 1).take(cell_span(cell, "rowspan") - 1) {
                    if below.len() < col + span {
                        below.resize(col + span, None);
                    }
                    below[col..col + span].fill(Some((r, i)));
                }
                col += span;
            }
            cols = cols.max(col).max(covered[r].len());
            layout.push(line);
        }
        let (grid, resized) = column_widths(node, rows, &layout, cols);

        let mut attrs = node.attrs.clone();
        let fixed = node.attr("width").and_then(|w| w.get("type")).and_then(Value::as_str) == Some("dxa");
        if fixed && resized.iter().any(|r| *r) {
            attrs.insert("width".into(), serde_json::json!({"value": grid.iter().sum::<i64>(), "type": "dxa"}));
        }
        out.push_str(&format!("<w:tbl><w:tblPr>{}</w:tblPr><w:tblGrid>", render_table(&attrs, self.shared.theme, self.shared.strict)));
        for w in &grid {
            out.push_str(&format!("<w:gridCol w:w=\"{w}\"/>"));
        }
        out.push_str(node.str("rawTblGridChange").filter(|x| well_formed(x)).unwrap_or(""));
        out.push_str("</w:tblGrid>");
        let mut around_rows = Vec::new();
        for (r, row) in rows.iter().enumerate() {
            self.surround(Some(&controls_of(row)), &mut around_rows, out);
            let plain = covered[r].iter().all(Option::is_none) && row.content.iter().all(|c| cell_span(c, "rowspan") == 1);
            if plain && !resized.iter().any(|r| *r) {
                if let Some(xml) = self.verbatim(row) {
                    out.push_str(&xml);
                    continue;
                }
            }
            let (mut before, mut after) = (0, 0);
            let mut cells = String::new();
            let mut around_cells = Vec::new();
            let mut col = 0;
            let mut next = layout[r].iter().peekable();
            while col < cols {
                if let Some((or, oi)) = covered[r].get(col).copied().flatten() {
                    let owner = &rows[or].content[oi];
                    let span = cell_span(owner, "colspan");
                    let mut attrs = owner.attrs.clone();
                    if let Some(own) = merged_attrs(owner, r - or - 1, self.shared.theme) {
                        attrs = own;
                    }
                    let width = grid[col..(col + span).min(cols)].iter().sum();
                    // Not in the model, so it goes where its neighbours are.
                    let next = next.peek().and_then(|(_, i)| Some(controls_of(&row.content[(*i)?])));
                    self.surround(next.as_deref().or(Some(&[])).map(|n| shared_controls(&around_cells, n)), &mut around_cells, &mut cells);
                    cells.push_str(&format!(
                        "<w:tc><w:tcPr>{}</w:tcPr><w:p/></w:tc>",
                        render_cell(&attrs, span as i64, Some("continue"), Some(width), self.shared.theme, self.shared.strict)
                    ));
                    col += span;
                    continue;
                }
                let Some((_, Some(i))) = next.next() else {
                    after += (cols - col) as i64;
                    break;
                };
                let cell = &row.content[*i];
                let span = cell_span(cell, "colspan");
                let blank = cell.content.iter().all(|p| p.kind == "paragraph" && p.content.is_empty());
                if cell.str("rawTcPr").is_some_and(|x| x.contains(SKIP)) && blank && (cells.is_empty() || next.peek().is_none()) {
                    self.leaf += self.meta(cell).leaves;
                    *(if cells.is_empty() { &mut before } else { &mut after }) += span as i64;
                    col += span;
                    continue;
                }
                self.surround(Some(&controls_of(cell)), &mut around_cells, &mut cells);
                let end = (col + span).min(cols);
                let sum: i64 = grid[col..end].iter().sum();
                let stale = cell.int("width").is_none_or(|w| (w - sum).abs() * 5 > sum);
                let has_raw_width = cell.str("rawTcPr").is_some_and(|x| x.contains(":tcW"));
                let width = (sum > 0 && (resized[col..end].iter().any(|r| *r) || stale && !has_raw_width)).then_some(sum);
                let merge = (cell_span(cell, "rowspan").min(rows.len() - r) > 1).then_some("restart");
                let props = render_cell(&cell.attrs, span as i64, merge, width, self.shared.theme, self.shared.strict);
                let content = self.closed_blocks(&cell.content);
                cells.push_str(&format!("<w:tc><w:tcPr>{props}</w:tcPr>{content}</w:tc>"));
                col += span;
            }
            self.surround(None, &mut around_cells, &mut cells);
            let (ex, props) = render_row(&row.attrs, before, after, self.shared.strict);
            let props = if props.is_empty() { props } else { format!("<w:trPr>{props}</w:trPr>") };
            out.push_str(&format!("<w:tr>{ex}{props}{cells}</w:tr>"));
        }
        self.surround(None, &mut around_rows, out);
        out.push_str("</w:tbl>");
    }

    /// Closes the open controls that do not go on around the next row or cell, and opens
    /// those that start there.
    fn surround(&mut self, next: Option<&[Control]>, open: &mut Vec<OpenControl>, out: &mut String) {
        let next = next.unwrap_or(&[]);
        let kept = open.iter().zip(next).take_while(|(a, b)| a.id == b.id).count();
        for c in open.drain(kept..).rev() {
            out.push_str(&c.close);
        }
        for c in &next[kept..] {
            // What cannot be written still counts, to keep the order of the others.
            let xml = self.adopt(&c.xml, None).unwrap_or_default();
            let again = !self.shared.controls.insert(c.id.clone());
            let (start, close) = halves(&if again { self.with_new_id(&xml) } else { xml });
            out.push_str(&start);
            open.push(OpenControl { id: c.id.clone(), close });
        }
    }

    /// A control divided in two makes two controls, and Word wants them told apart.
    fn with_new_id(&mut self, xml: &str) -> String {
        let Ok(doc) = Doc::fragment(xml) else { return xml.to_string() };
        let mut patch = Patch::new(&doc);
        let id = doc.elements(0).next().and_then(|c| doc.wchild(c, "sdtPr")).and_then(|p| doc.wchild(p, "id"));
        if let Some(id) = id {
            self.shared.next_control += 1;
            patch.set_attr(id, "w:val", &self.shared.next_control.to_string());
        }
        patch.finish()
    }

    // Paragraphs

    fn paragraph(&mut self, node: &Node, out: &mut String) {
        let sect = node.str("sectionId").and_then(|s| self.shared.sections.get(s)).cloned();
        let props = render_paragraph_attrs(&node.attrs, sect, self.shared.theme, self.shared.strict);
        let mut content = &node.content[..];
        let (mut after, mut after_count) = (String::new(), 0);
        while let Some((first, rest)) = content.split_first().filter(|(n, _)| self.beside(n) == Some(Place::Before)) {
            out.push_str(&range_xml(first));
            content = rest;
            self.leaf += 1;
        }
        while let Some((last, rest)) = content.split_last().filter(|(n, _)| self.beside(n) == Some(Place::After)) {
            after.insert_str(0, &range_xml(last));
            after_count += 1;
            content = rest;
        }
        let start = out.len();
        out.push_str("<w:p>");
        if !props.is_empty() {
            out.push_str(&format!("<w:pPr>{props}</w:pPr>"));
        }
        let inject = self.inject.remove(&std::ptr::from_ref(node)).unwrap_or_default();
        let mut pieces = Vec::new();
        self.inline(content, &mut pieces);
        out.push_str(&inject.0);
        emit(pieces, out);
        out.push_str(&inject.1);
        if out.len() == start + "<w:p>".len() {
            out.truncate(start);
            out.push_str("<w:p/>");
        } else {
            out.push_str("</w:p>");
        }
        self.leaf += after_count;
        out.push_str(&after);
    }

    fn placed(&self, xml: &str) -> Option<Place> {
        self.source.and_then(|(_, found)| found.places.get(xml)).copied()
    }

    /// On which side of its paragraph a range marker was.
    fn beside(&self, n: &Node) -> Option<Place> {
        let marker = matches!(n.kind.as_str(), "bookmarkStart" | "bookmarkEnd") || n.str("label") == Some("marker");
        (marker && n.marks.is_empty()).then(|| self.placed(&range_xml(n))).flatten()
    }

    fn inline(&mut self, nodes: &[Node], out: &mut Vec<Piece>) {
        for n in nodes {
            let at = self.leaf;
            self.leaf += 1;
            for id in Self::within(&self.starts, &(at..at + 1)) {
                out.push(marker(format!("<w:commentRangeStart w:id=\"{id}\"/>")));
            }
            if !self.stray.contains(&at) {
                self.inline_node(n, out);
            }
            // Comments that end with this node, content included.
            for id in Self::within(&self.ends, &(at..self.leaf)) {
                out.push(marker(format!("<w:commentRangeEnd w:id=\"{id}\"/>{}", self.comment_ref(&id))));
            }
        }
    }

    fn comment_ref(&self, id: &str) -> String {
        if let Some(run) = self.shared.comment_refs.get(id) {
            return run.clone();
        }
        let style = self
            .style_named("annotation reference")
            .map(|s| format!("<w:rPr><w:rStyle w:val=\"{}\"/></w:rPr>", escape_attr(s)))
            .unwrap_or_default();
        format!("<w:r>{style}<w:commentReference w:id=\"{}\"/></w:r>", escape_attr(id))
    }

    pub fn style_named(&self, name: &str) -> Option<&'s str> {
        let parts = self.shared.parts;
        parts.styles.styles.values().find(|s| s.kind == "character" && s.name.eq_ignore_ascii_case(name)).map(|s| s.id.as_str())
    }

    fn outer(&mut self, marks: &[Mark]) -> Outer {
        let mut outer = Outer::default();
        for m in marks {
            match m.kind.as_str() {
                "link" => outer.link = self.link(&m.attrs),
                "insertion" => outer.changes.insert(0, change_tag(&m.attrs, true)),
                "deletion" => outer.changes.push(change_tag(&m.attrs, false)),
                _ => {}
            }
        }
        outer
    }

    fn link(&mut self, attrs: &Attrs) -> Option<String> {
        let get = |k: &str| attrs.get(k).and_then(Value::as_str).filter(|v| !v.is_empty());
        let (mut href, mut anchor, tooltip) = (get("href"), get("anchor"), get("tooltip"));
        if let Some(a) = href.and_then(|h| h.strip_prefix('#')) {
            anchor = anchor.or(Some(a));
            href = None;
        }
        if href.is_none() && anchor.is_none() {
            return None;
        }
        if let Some((_, found)) = self.source {
            let same = |a: &Attrs| {
                ["href", "anchor", "tooltip"]
                    .iter()
                    .zip([href, anchor, tooltip])
                    .all(|(k, v)| a.get(*k).and_then(Value::as_str).filter(|v| !v.is_empty()) == v)
            };
            if let Some((_, tag)) = found.links.iter().find(|(a, _)| same(a)) {
                return Some(tag.clone());
            }
        }
        let mut tag = "<w:hyperlink".to_string();
        if let Some(h) = href {
            let id = self.rels.link_external("hyperlink", h);
            tag.push_str(&format!(" r:id=\"{id}\""));
        }
        for (name, v) in [("tooltip", tooltip), ("anchor", anchor)] {
            tag.push_str(&v.map(|v| format!(" w:{name}=\"{}\"", escape_attr(v))).unwrap_or_default());
        }
        Some(format!("{tag} w:history=\"1\">"))
    }

    fn inline_node(&mut self, n: &Node, out: &mut Vec<Piece>) {
        let outer = self.outer(&n.marks);
        // Text that moved away keeps `w:t`; only `w:del` renames it.
        let deleted = outer.changes.iter().any(|(_, name)| *name == "del");
        let rpr = |w: &Self, marks: &[Mark]| render_marks(marks, w.shared.theme, w.shared.strict);
        let mut run = |xml: String, rpr: String, outer: Outer| match out.last_mut() {
            Some(Piece::Run { outer: o, rpr: r, xml: x }) if *o == outer && *r == rpr => x.push_str(&xml),
            _ => out.push(Piece::Run { outer, rpr, xml }),
        };
        match n.kind.as_str() {
            "text" => {
                let xml = text_xml(n.text.as_deref().unwrap_or(""), if deleted { "delText" } else { "t" });
                if !xml.is_empty() {
                    run(xml, rpr(self, &n.marks), outer);
                }
            }
            "tab" => run("<w:tab/>".into(), rpr(self, &n.marks), outer),
            "hardBreak" => run("<w:br/>".into(), rpr(self, &n.marks), outer),
            "pageBreak" => run("<w:br w:type=\"page\"/>".into(), rpr(self, &n.marks), outer),
            "columnBreak" => run("<w:br w:type=\"column\"/>".into(), rpr(self, &n.marks), outer),
            "noBreakHyphen" => run("<w:noBreakHyphen/>".into(), rpr(self, &n.marks), outer),
            "softHyphen" => run("<w:softHyphen/>".into(), rpr(self, &n.marks), outer),
            "footnoteRef" | "endnoteRef" => {
                let foot = n.kind == "footnoteRef";
                let id = escape_attr(n.str("noteId").unwrap_or("0"));
                let known = if foot { &self.shared.parts.footnotes } else { &self.shared.parts.endnotes };
                if !known.contains_key(n.str("noteId").unwrap_or("0")) {
                    return;
                }
                let name = if foot { "footnoteReference" } else { "endnoteReference" };
                let mut marks = n.marks.clone();
                if !marks.iter().any(|m| matches!(m.kind.as_str(), "charStyle" | "vertAlign" | "rawRPr")) {
                    marks.push(match self.style_named(if foot { "footnote reference" } else { "endnote reference" }) {
                        Some(s) => Mark::new("charStyle").with("styleId", s),
                        None => Mark::new("vertAlign").with("value", "superscript"),
                    });
                }
                let xml = match n.attr("customMark") {
                    Some(Value::String(m)) => format!("<w:{name} w:customMarkFollows=\"1\" w:id=\"{id}\"/>{}", text_xml(m, "t")),
                    _ => format!("<w:{name} w:id=\"{id}\"/>"),
                };
                run(xml, rpr(self, &marks), outer);
            }
            "image" | "shape" => {
                if let Some(xml) = self.drawing(n) {
                    run(xml, rpr(self, &n.marks), outer);
                }
            }
            "math" => {
                if let Some(xml) = n.str("omml").filter(|x| well_formed(x)) {
                    out.push(Piece::Whole { outer, xml: xml.to_string() });
                }
            }
            "bookmarkStart" | "bookmarkEnd" => {
                let xml = marker_xml(n);
                let linked = self.placed(&xml) == Some(Place::Link);
                out.push(Piece::Marker { xml, linked });
            }
            "field" => self.field(n, outer, deleted, out),
            "rawInline" => {
                let label = n.str("label").unwrap_or("");
                if label == "wrapEnd" {
                    out.push(Piece::Close(String::new()));
                    return;
                }
                let Some(xml) = n.str("xml").filter(|x| !x.is_empty()).and_then(|x| self.adopt(x, n.attr("links"))) else {
                    let text = n.str("text").unwrap_or("");
                    if !text.is_empty() {
                        run(text_xml(text, "t"), String::new(), outer);
                    }
                    return;
                };
                match label {
                    "wrapStart" => {
                        let (open, close) = halves(&xml);
                        out.push(Piece::Open(open));
                        out.push(Piece::Close(close));
                        // The closing half waits right after its opening one.
                    }
                    "marker" if !xml.contains("<w:r>") => {
                        let linked = self.placed(&xml) == Some(Place::Link);
                        out.push(Piece::Marker { xml, linked });
                    }
                    _ => out.push(Piece::Whole { outer, xml }),
                }
            }
            _ => self.inline(&n.content, out),
        }
    }

    fn field(&mut self, n: &Node, outer: Outer, deleted: bool, out: &mut Vec<Piece>) {
        let instr = n.str("instr").unwrap_or("");
        let raw = n.str("raw").filter(|r| !r.is_empty() && well_formed(r) && field_code(r) == instr);
        // A deletion holds runs only, and this is not one.
        let raw = raw.filter(|r| !(deleted && r.contains("fldSimple")));
        let dirty = n.flag("dirty");
        let with_dirty = |xml: &str| -> String {
            let Ok(doc) = Doc::fragment(xml) else { return xml.to_string() };
            let mut p = Patch::new(&doc);
            if let Some(b) = doc.descendants(0).find(|&c| matches!(doc.w(c), Some("fldChar" | "fldSimple"))) {
                let was = doc.wattr(b, "dirty").is_some_and(|d| !crate::elem::is_false(&d));
                if was != dirty {
                    p.set_attr(b, "w:dirty", if dirty { "true" } else { "false" });
                }
            }
            p.finish()
        };
        if let Some(simple) = raw.filter(|r| r.contains("fldSimple")) {
            let tag = with_dirty(simple);
            let name = tag[1..].split([' ', '/', '>']).next().unwrap_or("w:fldSimple").to_string();
            let open = format!("{}>", tag.trim_end_matches("/>").trim_end());
            let mut inner = Vec::new();
            self.inline(&n.content, &mut inner);
            // The field sits inside the link and revision, not around them.
            for p in &mut inner {
                if let Piece::Run { outer: o, .. } | Piece::Whole { outer: o, .. } = p {
                    if *o == outer {
                        *o = Outer::default();
                    }
                }
            }
            let mut xml = open;
            emit(inner, &mut xml);
            xml.push_str(&format!("</{name}>"));
            out.push(Piece::Whole { outer, xml });
            return;
        }
        let rpr = match render_marks(&n.marks, self.shared.theme, self.shared.strict) {
            r if r.is_empty() => r,
            r => format!("<w:rPr>{r}</w:rPr>"),
        };
        let (raw, own_end) = raw.map_or((None, None), |r| {
            let (head, end) = split_field(r);
            (Some(head), end)
        });
        let mut head = match raw {
            Some(r) => with_dirty(r),
            None => {
                let mut begin = with_dirty(&fld_char("begin", &rpr));
                if n.flag("locked") {
                    begin = begin.replacen("<w:fldChar ", "<w:fldChar w:fldLock=\"true\" ", 1);
                }
                format!("{begin}{}", instr_run(instr, &rpr, deleted))
            }
        };
        if !n.content.is_empty() && !head.contains("\"separate\"") {
            head.push_str(&fld_char("separate", &rpr));
        }
        out.push(Piece::Whole { outer: outer.clone(), xml: head });
        self.inline(&n.content, out);
        let end = match raw.and_then(|r| Some(&r[r.find("<w:rPr>")?..r.find("</w:rPr>")? + "</w:rPr>".len()])) {
            Some(own) if rpr.is_empty() => own,
            _ => &rpr,
        };
        out.push(Piece::Whole { outer, xml: own_end.map_or_else(|| fld_char("end", end), str::to_string) });
    }

    fn drawing(&mut self, n: &Node) -> Option<String> {
        let raw = n.str("raw").filter(|r| !r.is_empty()).and_then(|r| self.adopt(r, n.attr("links")));
        if n.kind == "image" {
            match n.str("mediaId") {
                Some(m) if !(self.shared.known_media)(m) && !(raw.is_some() && self.shared.lost_media.contains(m)) => {
                    self.shared.missing_media.get_or_insert_with(|| m.to_string());
                    return None;
                }
                None if raw.is_none() => return None,
                _ => {}
            }
        }
        let text = n.attr("textDoc").and_then(|t| serde_json::from_value::<Node>(t.clone()).ok());
        let text = text.and_then(|mut t| {
            let old = raw.as_deref().and_then(|r| self.text_of_shape(r));
            if old.is_some_and(|o| identity(&o) == identity(&t)) {
                return None;
            }
            self.shared.ids.normalize(&mut t);
            let mut inner = Writer::new(self.shared, self.rels, None);
            measure(&t, &mut inner.metas);
            Some(inner.closed_blocks(&t.content))
        });
        let mut next = self.shared.next_drawing;
        let xml = drawing::write(
            n,
            raw.as_deref(),
            text.as_deref(),
            &mut drawing::Out { rels: self.rels, theme: self.shared.theme, next_id: &mut next },
        );
        self.shared.next_drawing = next;
        xml
    }

    fn text_of_shape(&self, raw: &str) -> Option<Node> {
        let doc = Doc::fragment(raw).ok()?;
        let content = doc.descendants(0).find(|&c| doc.w(c) == Some("txbxContent") && !doc.is(doc.parent(c), Ns::V, "textbox"))?;
        crate::read::read_text_box(&doc, content, self.shared.theme, self.rels)
    }

    /// A raw fragment usable in this part. Relationships of content that came from another
    /// part or document are made here, to what `links` says that they lead to or, without it,
    /// to what they lead to in the part it was read from. `None` when that is not known.
    fn adopt(&mut self, raw: &str, links: Option<&Value>) -> Option<String> {
        let twin = if self.shared.strict { "schemas.openxmlformats.org/drawingml/" } else { "purl.oclc.org/ooxml/" };
        let turned = raw.contains(twin).then(|| in_dialect(raw, self.shared.strict));
        let (origin, raw) = (raw, turned.as_deref().unwrap_or(raw));
        if !has_rels(raw) {
            return well_formed(raw).then(|| raw.to_string());
        }
        let doc = Doc::fragment(raw).ok()?;
        let own = self.source.is_some_and(|(_, f)| f.rel_raws.contains(origin));
        let homes = &self.shared.raw_homes;
        let home = homes.iter().find(|(raws, _)| raws.contains(origin)).map(|(_, r)| *r);
        let kind = |part: &str| {
            let of = |r: &RelTable| {
                r.rels.iter().find(|x| r.target(&x.id).is_some_and(|t| t.eq_ignore_ascii_case(part))).map(|x| x.rel_type.clone())
            };
            (self.shared.added_type)(part).or_else(|| homes.iter().find_map(|(_, r)| of(r)))
        };
        let mut p = Patch::new(&doc);
        for id in doc.descendants(0).filter(|&c| doc.is_element(c)) {
            for a in doc.attrs(id).iter().filter(|a| a.ns == Ns::R) {
                let value = doc.attr_value(a);
                if value.is_empty() {
                    continue;
                }
                let link = links.and_then(|l| l.get(value.as_ref())).and_then(Value::as_str);
                if link.map_or(own, |link| self.rels.link_of(&value).is_some_and(|l| l == link)) {
                    continue;
                }
                let link = link.map(str::to_string).or_else(|| home?.link_of(&value))?;
                p.set_attr(id, a.name, &self.rels.link(&link, kind)?);
            }
        }
        Some(if p.is_empty() { raw.to_string() } else { p.finish() })
    }
}

/// A content control around rows or cells, as the model has it.
#[derive(serde::Deserialize)]
struct Control {
    id: String,
    xml: String,
}

struct OpenControl {
    id: String,
    close: String,
}

fn controls_of(node: &Node) -> Vec<Control> {
    from_attr(&node.attrs, "controls").unwrap_or_default()
}

/// The start of `next` that is already open.
fn shared_controls<'a>(open: &[OpenControl], next: &'a [Control]) -> &'a [Control] {
    &next[..open.iter().zip(next).take_while(|(a, b)| a.id == b.id).count()]
}

/// A wrapper without content, `<x>props<content/></x>` or the same without
/// `w:sdtContent`, as what goes before and after its content.
fn halves(xml: &str) -> (String, String) {
    match xml.rsplit_once("<w:sdtContent/>") {
        Some((o, c)) => (format!("{o}<w:sdtContent>"), format!("</w:sdtContent>{c}")),
        None => xml.rsplit_once("</").map_or((String::new(), String::new()), |(o, c)| (o.to_string(), format!("</{c}"))),
    }
}

fn range_xml(n: &Node) -> String {
    n.str("xml").map_or_else(|| marker_xml(n), str::to_string)
}

fn marker(xml: String) -> Piece {
    Piece::Marker { xml, linked: false }
}

/// The source of a field kept in `raw`, as its start and the run that ends it.
fn split_field(raw: &str) -> (&str, Option<&str>) {
    let Ok(doc) = Doc::fragment(raw) else { return (raw, None) };
    let end =
        doc.elements(0).last().filter(|&r| doc.wchild(r, "fldChar").is_some_and(|c| doc.wattr(c, "fldCharType").as_deref() == Some("end")));
    match end {
        Some(r) => {
            let (head, end) = raw.split_at(doc.span(r).start);
            (head, Some(end))
        }
        None => (raw, None),
    }
}

/// Every raw value is checked before it reaches the file.
fn well_formed(xml: &str) -> bool {
    Doc::fragment(xml).is_ok()
}

fn plain_paragraph(text: &str) -> String {
    if text.is_empty() {
        return "<w:p/>".into();
    }
    format!("<w:p><w:r>{}</w:r></w:p>", text_xml(text, "t"))
}

fn cell_span(cell: &Node, key: &str) -> usize {
    cell.int(key).unwrap_or(1).clamp(1, 1000) as usize
}

/// Attributes a cell had before the reader merged it into the one above.
fn merged_attrs(owner: &Node, index: usize, theme: &Theme) -> Option<Attrs> {
    let doc = Doc::fragment(owner.str("rawTcPr")?).ok()?;
    let m = doc.elements(0).filter(|&c| doc.w(c) == Some(MERGED)).nth(index)?;
    Some(cell_attrs(&doc, m, theme))
}

/// Column widths in twips, and which columns the user resized. A column is
/// resized when its pixels no longer match the stored grid.
fn column_widths(node: &Node, rows: &[Node], layout: &[Vec<(usize, Option<usize>)>], cols: usize) -> (Vec<i64>, Vec<bool>) {
    let stored: Vec<i64> = from_attr::<Vec<f64>>(&node.attrs, "grid").unwrap_or_default().iter().map(|w| w.round() as i64).collect();
    let mut px: Vec<Option<i64>> = vec![None; cols];
    for (r, line) in layout.iter().enumerate() {
        for (col, i) in line {
            let Some(cell) = i.map(|i| &rows[r].content[i]) else { continue };
            for (k, w) in from_attr::<Vec<Value>>(&cell.attrs, "colwidth").unwrap_or_default().iter().enumerate() {
                if let Some(slot) = px.get_mut(col + k) {
                    *slot = slot.or_else(|| as_int(w).filter(|w| *w > 0));
                }
            }
        }
    }
    let known: Vec<i64> = stored.iter().copied().filter(|w| *w > 0).collect();
    let fallback = if known.is_empty() { 9026 / cols.max(1) as i64 } else { known.iter().sum::<i64>() / known.len() as i64 };
    let mut resized = vec![false; cols];
    let grid = (0..cols)
        .map(|c| {
            let old = if stored.len() == cols { stored[c] } else { 0 };
            match px[c] {
                Some(w) if (old as f64 / 15.0).round() as i64 != w => {
                    resized[c] = true;
                    w * 15
                }
                _ if old > 0 => old,
                _ => fallback,
            }
        })
        .collect();
    (grid, resized)
}

fn change_tag(attrs: &Attrs, insertion: bool) -> (String, &'static str) {
    let name = change_element(attrs, insertion);
    let mut own = attrs.clone();
    // The start tag kept from the file, unless the change is now another one.
    if let Some(raw) = attrs.get("raw").and_then(Value::as_str).filter(|r| !r.is_empty()) {
        if let Ok(doc) = Doc::fragment(raw) {
            if let Some(e) = doc.elements(0).next() {
                let old = change_attrs(&doc, e, false);
                if ["id", "author", "date"].iter().all(|k| old.get(*k) == attrs.get(*k).filter(|v| !v.is_null())) && raw.starts_with("<w:")
                {
                    return (format!("{}>", raw.trim_end_matches("/>")), name);
                }
            }
        }
    }
    own.retain(|_, v| v.as_str().is_some_and(|s| !s.is_empty()));
    let mut tag = format!("<w:{name}");
    for k in ["id", "author", "date"] {
        let v = own.get(k).and_then(Value::as_str);
        if let Some(v) = v.or((k == "author").then_some("")) {
            tag.push_str(&format!(" w:{k}=\"{}\"", escape_attr(v)));
        }
    }
    (format!("{tag}>"), name)
}

fn fld_char(kind: &str, rpr: &str) -> String {
    format!("<w:r>{rpr}<w:fldChar w:fldCharType=\"{kind}\"/></w:r>")
}

fn instr_run(instr: &str, rpr: &str, deleted: bool) -> String {
    let name = if deleted { "delInstrText" } else { "instrText" };
    format!("<w:r>{rpr}<w:{name} xml:space=\"preserve\">{}</w:{name}></w:r>", escape_text(instr))
}

fn text_xml(text: &str, name: &str) -> String {
    let mut out = String::new();
    for (i, line) in text.split('\n').enumerate() {
        if i > 0 {
            out.push_str("<w:br/>");
        }
        for (j, part) in line.split('\t').enumerate() {
            if j > 0 {
                out.push_str("<w:tab/>");
            }
            let escaped = escape_text(part);
            if escaped.is_empty() {
                continue;
            }
            let space = if part.starts_with(char::is_whitespace) || part.ends_with(char::is_whitespace) || part.contains("  ") {
                " xml:space=\"preserve\""
            } else {
                ""
            };
            out.push_str(&format!("<w:{name}{space}>{escaped}</w:{name}>"));
        }
    }
    out
}

/// Writes the pieces of a paragraph, nesting revisions inside links and both
/// inside inline content controls.
fn emit(pieces: Vec<Piece>, out: &mut String) {
    let pieces = pair_wrappers(pieces);
    fn outer_of(p: &Piece) -> Option<Option<&Outer>> {
        match p {
            Piece::Run { outer, .. } | Piece::Whole { outer, .. } => Some(Some(outer)),
            Piece::Open(_) | Piece::Close(_) => Some(None),
            Piece::Marker { .. } => None,
        }
    }
    let none = Outer::default();
    let mut current = Outer::default();
    let switch = |current: &mut Outer, next: &Outer, out: &mut String| {
        if current == next {
            return;
        }
        // A revision that goes on around the next piece stays open.
        let shared = match current.link == next.link {
            true => current.changes.iter().zip(&next.changes).take_while(|(a, b)| a == b).count(),
            false => 0,
        };
        for (_, name) in current.changes[shared..].iter().rev() {
            out.push_str(&format!("</w:{name}>"));
        }
        if current.link != next.link {
            if let Some(tag) = &current.link {
                out.push_str(&format!("</{}>", tag[1..].split([' ', '>']).next().unwrap_or("w:hyperlink")));
            }
            out.push_str(next.link.as_deref().unwrap_or(""));
        }
        next.changes[shared..].iter().for_each(|(tag, _)| out.push_str(tag));
        *current = next.clone();
    };
    for (i, p) in pieces.iter().enumerate() {
        match p {
            Piece::Run { outer, rpr, xml } => {
                switch(&mut current, outer, out);
                let rpr = if rpr.is_empty() { String::new() } else { format!("<w:rPr>{rpr}</w:rPr>") };
                out.push_str(&format!("<w:r>{rpr}{xml}</w:r>"));
            }
            Piece::Whole { outer, xml } => {
                switch(&mut current, outer, out);
                out.push_str(&revised(xml, outer.changes.iter().any(|(_, name)| *name == "del")));
            }
            Piece::Marker { xml, linked } => {
                // Stay inside a link or revision that goes on after the marker.
                let next = pieces[i + 1..].iter().find_map(outer_of).flatten();
                if next != Some(&current) {
                    let next = next.and_then(|n| n.link.as_ref());
                    let link = match current.link.as_ref() {
                        Some(l) if *linked || next == Some(l) => Some(l),
                        None if *linked => next,
                        _ => None,
                    };
                    let outer = Outer { link: link.cloned(), changes: Vec::new() };
                    switch(&mut current, &outer, out);
                }
                out.push_str(xml);
            }
            Piece::Open(xml) | Piece::Close(xml) => {
                switch(&mut current, &none, out);
                out.push_str(xml);
            }
        }
    }
    switch(&mut current, &none, out);
}

/// Kept XML with the names its texts have where it is now: Word refuses a field code
/// or a text with the plain name inside `w:del`, and ignores the others outside.
fn revised(xml: &str, deleted: bool) -> Cow<'_, str> {
    const NAMES: [(&str, &str); 2] = [("instrText", "delInstrText"), ("t", "delText")];
    // With its own revisions or stories inside, one name does not fit all.
    if ["<w:del ", "<w:del>", "<w:ins ", "txbxContent"].iter().any(|own| xml.contains(own)) {
        return xml.into();
    }
    let mut out = Cow::Borrowed(xml);
    for (plain, struck) in NAMES {
        let (from, to) = if deleted { (plain, struck) } else { (struck, plain) };
        for (open, end) in [("<w:", " "), ("<w:", ">"), ("</w:", ">")] {
            let found = format!("{open}{from}{end}");
            if out.contains(&found) {
                out = out.replace(&found, &format!("{open}{to}{end}")).into();
            }
        }
    }
    out
}

/// Moves the closing half of each wrapper, which follows its opening half, to
/// the matching end marker (an empty `Close`). Unpaired markers are dropped.
fn pair_wrappers(pieces: Vec<Piece>) -> Vec<Piece> {
    if !pieces.iter().any(|p| matches!(p, Piece::Open(_) | Piece::Close(_))) {
        return pieces;
    }
    let mut out: Vec<Option<Piece>> = Vec::with_capacity(pieces.len());
    let mut stack: Vec<(usize, String)> = Vec::new();
    for p in pieces {
        match p {
            Piece::Close(xml) if xml.is_empty() => {
                if let Some((_, close)) = stack.pop() {
                    out.push(Some(Piece::Close(close)));
                }
            }
            Piece::Close(xml) => stack.push((out.len() - 1, xml)),
            p => out.push(Some(p)),
        }
    }
    stack.into_iter().for_each(|(at, _)| out[at] = None);
    out.into_iter().flatten().collect()
}
