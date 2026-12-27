//! From what was understood to a `.docx`, with the crate that Doclight reads and writes with.

use super::model::*;
use super::understand::{normal, only, shown};
use crate::{Error, Result};
use docx::model::{DocumentParts, Mark, Node, NumberingLevel, NumberingList, ParagraphProps, RunProps, Section as Part, Story, StoryKind};
use serde_json::{json, Value};
use std::collections::HashMap;

fn twips(points: f32) -> i64 {
    (points * 20.0).round() as i64
}

fn emu(points: f32) -> i64 {
    (points * 12_700.0).round() as i64
}

fn hex(c: Color) -> String {
    format!("{:02X}{:02X}{:02X}", c[0], c[1], c[2])
}

/// What a paragraph has from its style.
#[derive(Clone, Debug)]
struct Base {
    id: String,
    format: Format,
    align: Align,
    before: i64,
    after: i64,
    line: i64,
}

pub struct Writer<'a> {
    written: &'a Written,
    session: docx::Session,
    parts: DocumentParts,
    styles: Vec<Base>,
    /// Each picture, once it is in the package.
    pictures: &'a mut dyn FnMut(&Image) -> Result<Vec<u8>>,
    known: HashMap<String, (String, [f32; 2])>,
    marks: usize,
    names: usize,
}

fn failed(e: docx::Error) -> Error {
    Error::Engine(format!("the Word document could not be written: {e}"))
}

/// The most common value of a list.
fn common(values: impl Iterator<Item = i64>) -> Option<i64> {
    let mut count: HashMap<i64, usize> = HashMap::new();
    values.for_each(|v| *count.entry(v).or_default() += 1);
    count.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))).map(|c| c.0)
}

/// The space between lines as Word counts it: 240 is one line.
fn line_of(p: &Paragraph, format: &Format) -> Option<i64> {
    if p.lead <= 0.0 || p.place.size <= 0.0 {
        return None;
    }
    let value = (p.lead / (p.place.size * natural(&format.font)) * 240.0).round() as i64;
    let round = [240, 252, 259, 264, 276, 288, 300, 312, 324, 360, 420, 480].into_iter().find(|r| (value - r).abs() <= 5);
    Some(round.unwrap_or(value).clamp(160, 960))
}

pub fn write(written: &Written, pictures: &mut dyn FnMut(&Image) -> Result<Vec<u8>>) -> Result<Vec<u8>> {
    let (session, opened) = docx::new_blank().map_err(failed)?;
    let mut writer = Writer { written, session, parts: opened.parts, styles: Vec::new(), pictures, known: HashMap::new(), marks: 0, names: 0 };
    writer.make_styles();
    writer.make_lists();
    let body = writer.body()?;
    writer.notes()?;
    writer.session.save(body, writer.parts).map_err(failed)
}

impl Writer<'_> {
    fn make_styles(&mut self) {
        let formats = &self.written.formats;
        let usual = normal(self.written);
        let mut kinds: Vec<Vec<(&Paragraph, Option<Format>)>> = vec![Vec::new(); 6];
        for section in &self.written.sections {
            for block in &section.blocks {
                if let Block::Paragraph(p) = block {
                    if p.place.lines > 0 {
                        kinds[p.heading.map_or(0, |h| usize::from(h) + 1)].push((p, only(p, formats)));
                    }
                }
            }
        }
        let body: Vec<&Paragraph> = kinds[0].iter().filter(|k| k.0.place.size * 2.0 > usual.size as f32 - 1.0 && k.0.place.size * 2.0 < usual.size as f32 + 1.0).map(|k| k.0).collect();
        let line = common(body.iter().filter_map(|p| line_of(p, &usual))).unwrap_or(259);
        let after = common(body.iter().map(|p| twips(p.after) / 10 * 10)).unwrap_or(0);
        self.styles.push(Base { id: "Normal".into(), format: usual.clone(), align: Align::Left, before: 0, after, line });
        for (n, id) in ["Title", "Heading1", "Heading2", "Heading3", "Heading4"].into_iter().enumerate() {
            let own = &kinds[n + 1];
            let Some((first, Some(format))) = own.first().map(|(p, f)| (*p, f.clone())) else {
                self.styles.push(Base { id: "Normal".into(), ..self.styles[0].clone() });
                continue;
            };
            let after = common(own.iter().map(|k| twips(k.0.after) / 10 * 10)).unwrap_or(0);
            let align = if own.iter().all(|k| k.0.align == first.align) { first.align } else { Align::Left };
            self.styles.push(Base { id: id.into(), format, align, before: 0, after, line });
        }
        for (n, base) in self.styles.iter().enumerate() {
            let Some(style) = self.parts.styles.styles.get_mut(&base.id).filter(|_| n == 0 || base.id != "Normal") else { continue };
            style.dirty = Some(true);
            let f = &base.format;
            let size = Some(f.size);
            style.run = Some(RunProps {
                font: Some(f.font.clone()),
                size,
                color: Some(if f.color == [0; 3] { "auto".into() } else { hex(f.color) }),
                bold: (n > 0 || f.bold).then_some(f.bold),
                italic: (n > 0 || f.italic).then_some(f.italic),
                ..RunProps::default()
            });
            let old = style.paragraph.take().unwrap_or_default();
            style.paragraph = Some(ParagraphProps {
                align: (base.align != Align::Left).then(|| name(base.align).to_owned()),
                space_before: Some(base.before),
                space_after: Some(base.after),
                line: Some(docx::model::Line { value: base.line, rule: "auto".into() }),
                contextual_spacing: None,
                ..old
            });
        }
    }

    fn make_lists(&mut self) {
        for (n, levels) in self.written.lists.iter().enumerate() {
            let levels = levels
                .iter()
                .enumerate()
                .map(|(d, level)| {
                    let label = &level.label;
                    let look = self.written.formats.get(level.look);
                    let text = if label.kind == "bullet" {
                        label.before.clone()
                    } else {
                        let deep = label.path.len().min(d + 1);
                        let numbers: Vec<String> = (d + 1 - deep..=d).map(|i| format!("%{}", i + 1)).collect();
                        format!("{}{}{}", label.before, numbers.join("."), label.after)
                    };
                    let usual = &self.styles[0].format;
                    let symbol = matches!(look.font.as_str(), "Symbol" | "Wingdings") || label.kind == "bullet";
                    NumberingLevel {
                        format: label.kind.to_owned(),
                        text,
                        start: label.path.last().copied().unwrap_or(1),
                        suffix: "tab".into(),
                        align: "left".into(),
                        paragraph: Some(ParagraphProps { indent_left: Some(twips(level.left)), first_line: Some(twips(level.hanging)), ..ParagraphProps::default() }),
                        run: Some(RunProps {
                            font: if symbol { Some(if label.before == "o" { "Courier New" } else { "Segoe UI Symbol" }.to_owned()) } else { None },
                            bold: (look.bold != usual.bold && label.kind != "bullet").then_some(look.bold),
                            color: (look.color != usual.color).then(|| hex(look.color)),
                            ..RunProps::default()
                        }),
                        ..NumberingLevel::default()
                    }
                })
                .collect();
            let list = NumberingList { abstract_id: format!("pdf{n}"), levels, dirty: Some(true) };
            self.parts.numbering.lists.insert(format!("pdf{n}"), list);
        }
    }

    fn body(&mut self) -> Result<Node> {
        let mut doc = Node::new("doc");
        let model = self.parts.sections.get(&self.parts.final_section_id).cloned().unwrap_or_default();
        self.parts.sections.clear();
        let sections = &self.written.sections;
        let any_even = sections.iter().any(|s| s.header.even.is_some() || s.footer.even.is_some());
        self.parts.settings.even_and_odd_headers = any_even;
        let mut told = [false; 2];
        let mut count = 0;
        for (n, section) in sections.iter().enumerate() {
            // Text in columns is a section of its own on the same page.
            let mut chunks: Vec<(Option<&Vec<(f32, f32)>>, Vec<&Block>)> = Vec::new();
            for block in &section.blocks {
                match block {
                    Block::Columns(widths, _) => chunks.push((Some(widths), vec![block])),
                    _ => match chunks.last_mut() {
                        Some((None, list)) => list.push(block),
                        _ => chunks.push((None, vec![block])),
                    },
                }
            }
            if chunks.is_empty() {
                chunks.push((None, Vec::new()));
            }
            let total = chunks.len();
            for (at, (widths, blocks)) in chunks.into_iter().enumerate() {
                let id = format!("pdf{count}");
                count += 1;
                let [top, right, bottom, left] = section.margins;
                let mut part = Part {
                    id: id.clone(),
                    kind: if at == 0 { "nextPage" } else { "continuous" }.into(),
                    dirty: Some(true),
                    raw: None,
                    ..model.clone()
                };
                part.page.width = twips(section.width).clamp(144, 31_680);
                part.page.height = twips(section.height).clamp(144, 31_680);
                part.page.orientation = if section.width > section.height { "landscape" } else { "portrait" }.into();
                part.margins.top = twips(top);
                part.margins.right = twips(right);
                part.margins.bottom = twips(bottom);
                part.margins.left = twips(left);
                part.margins.gutter = 0;
                part.margins.header = twips(section.header.gap.min(top));
                part.margins.footer = twips(section.footer.gap.min(bottom));
                part.headers.clear();
                part.footers.clear();
                part.title_page = section.header.first.is_some() || section.footer.first.is_some();
                part.page_numbers = section.number.filter(|_| at == 0).map(|n| docx::model::PageNumbers { start: Some(n), format: None });
                part.columns.count = 1;
                if let Some(widths) = widths {
                    part.columns.count = widths.len() as i64;
                    part.columns.space = twips(widths.first().map_or(36.0, |w| w.1));
                    let even = widths.iter().all(|w| (w.0 - widths[0].0).abs() < 8.0);
                    let last = widths.len() - 1;
                    part.columns.widths = (!even)
                        .then(|| widths.iter().enumerate().map(|(n, w)| docx::model::ColumnWidth { width: twips(w.0).max(200), space: if n == last { 0 } else { twips(w.1) } }).collect());
                }
                if at == 0 {
                    for (side, edging) in [&section.header, &section.footer].into_iter().enumerate() {
                        let some = !edging.common.is_empty() || edging.first.is_some() || edging.even.is_some();
                        // One without them says it, or it would have those of the section before.
                        if !some && !told[side] {
                            continue;
                        }
                        told[side] = true;
                        let mut kinds = vec![("default", &edging.common)];
                        let nothing = Vec::new();
                        if part.title_page {
                            kinds.push(("first", edging.first.as_ref().unwrap_or(&edging.common)));
                        }
                        if any_even {
                            kinds.push(("even", edging.even.as_ref().unwrap_or(if edging.common.is_empty() { &nothing } else { &edging.common })));
                        }
                        for (kind, blocks) in kinds {
                            let mut story = Node::new("doc");
                            self.blocks(&blocks.iter().collect::<Vec<_>>(), &mut story.content, [section.width - left - right, 400.0])?;
                            if story.content.is_empty() {
                                story.content.push(Node::new("paragraph"));
                            }
                            let name = format!("pdf-{side}-{n}-{kind}");
                            let which = if side == 0 { StoryKind::Header } else { StoryKind::Footer };
                            self.parts.stories.insert(name.clone(), Story { kind: which, doc: story });
                            if side == 0 { &mut part.headers } else { &mut part.footers }.insert(kind.into(), name);
                        }
                    }
                }
                let room = [section.width - left - right, section.height - top - bottom];
                let start = doc.content.len();
                match blocks[..] {
                    [Block::Columns(widths, columns)] => self.columns(widths, columns, &mut doc.content, room[1])?,
                    _ => self.blocks(&blocks, &mut doc.content, room)?,
                }
                let last = n + 1 == sections.len() && at + 1 == total;
                let closes = doc.content.len() > start && doc.content.last().is_some_and(|b| b.kind == "paragraph");
                if !closes {
                    doc.content.push(small());
                }
                if last {
                    self.parts.final_section_id = id.clone();
                } else {
                    doc.content.last_mut().expect("just put").set("sectionId", id.clone());
                }
                self.parts.sections.insert(id, part);
            }
        }
        Ok(doc)
    }

    fn notes(&mut self) -> Result<()> {
        let written = self.written;
        for (n, blocks) in written.notes.iter().enumerate() {
            let mut doc = Node::new("doc");
            self.blocks(&blocks.iter().collect::<Vec<_>>(), &mut doc.content, [400.0, 400.0])?;
            if doc.content.first().is_none_or(|b| b.kind != "paragraph") {
                doc.content.insert(0, Node::new("paragraph"));
            }
            for b in doc.content.iter_mut().filter(|b| b.kind == "paragraph") {
                b.set("styleId", "FootnoteText");
            }
            let xml = "<w:r><w:rPr><w:rStyle w:val=\"FootnoteReference\"/></w:rPr><w:footnoteRef/></w:r>";
            let number = Node::new("rawInline").with("label", "noteNumber").with("text", "").with("xml", xml);
            doc.content[0].content.splice(0..0, [number, Node::text(" ", vec![])]);
            self.parts.footnotes.insert(format!("pdf{n}"), doc);
        }
        Ok(())
    }

    fn columns(&mut self, widths: &[(f32, f32)], columns: &[Vec<Block>], out: &mut Vec<Node>, height: f32) -> Result<()> {
        let low = |c: &Vec<Block>| c.iter().filter_map(Block::place).map(|p| p.area[3]).fold(0.0, f32::max);
        let even = widths.iter().all(|w| (w.0 - widths[0].0).abs() < 0.15 * widths[0].0);
        for (n, column) in columns.iter().enumerate() {
            let width = widths[n % widths.len()].0;
            let from = out.len();
            self.blocks(&column.iter().collect::<Vec<_>>(), out, [width, height])?;
            if n == 0 {
                continue;
            }
            // The text goes to the next column by itself when this one is full.
            let row = n / widths.len() * widths.len();
            let most = columns[row..(row + widths.len()).min(columns.len())].iter().map(low).fold(0.0, f32::max);
            if n % widths.len() != 0 && (!even || low(&columns[n - 1]) < most - 40.0) {
                match out.get_mut(from).filter(|b| b.kind == "paragraph") {
                    Some(p) => p.content.insert(0, Node::new("columnBreak")),
                    None => {
                        let mut p = small();
                        p.content.push(Node::new("columnBreak"));
                        out.insert(from, p);
                    }
                }
            }
        }
        Ok(())
    }

    fn blocks(&mut self, blocks: &[&Block], out: &mut Vec<Node>, room: [f32; 2]) -> Result<()> {
        for block in blocks {
            match block {
                Block::Paragraph(p) => out.push(self.paragraph(p, room)?),
                Block::Table(t) => {
                    // Two together would be one for Word.
                    if out.last().is_some_and(|b| b.kind == "table") {
                        out.push(small());
                    }
                    out.push(self.table(t, room)?);
                }
                Block::Columns(_, columns) => {
                    for column in columns {
                        self.blocks(&column.iter().collect::<Vec<_>>(), out, room)?;
                    }
                }
            }
        }
        Ok(())
    }

    fn paragraph(&mut self, p: &Paragraph, room: [f32; 2]) -> Result<Node> {
        let base = self.styles[p.heading.map_or(0, |h| usize::from(h) + 1)].clone();
        let mut node = Node::new("paragraph");
        if base.id != "Normal" {
            node.set("styleId", base.id.clone());
        }
        if p.align != base.align {
            node.set("align", name(p.align));
        }
        let level = p.item.map(|i| &self.written.lists[i.list][i.level]);
        if let Some(item) = p.item {
            node.set("numbering", json!({"numId": format!("pdf{}", item.list), "level": item.level}));
        }
        let (left, first) = level.map_or((0.0, 0.0), |l| (l.left, l.hanging));
        if (p.left - left).abs() > 1.0 || (p.first - first).abs() > 1.0 {
            node.set("indentLeft", twips(p.left));
            node.set("firstLine", twips(p.first));
        }
        if p.right != 0.0 {
            node.set("indentRight", twips(p.right));
        }
        if p.before > 0.0 {
            node.set("spaceBefore", twips(p.before));
        }
        let after = twips(p.after);
        if (after - base.after).abs() > 12 {
            node.set("spaceAfter", after);
        }
        let own = only(p, &self.written.formats);
        let line = own.as_ref().and_then(|f| line_of(p, f)).unwrap_or(if p.place.lines == 0 { 240 } else { base.line });
        if (line - base.line).abs() > 6 {
            node.set("line", json!({"value": line, "rule": "auto"}));
        }
        if p.new_page {
            node.set("pageBreakBefore", true);
        }
        if !p.tabs.is_empty() {
            let tabs: Vec<Value> = p
                .tabs
                .iter()
                .map(|t| {
                    let align = if t.align == Align::Right { "right" } else { "left" };
                    if let Some(c) = t.dots { json!({"pos": twips(t.at), "align": align, "leader": if c == '-' { "hyphen" } else { "dot" }}) } else { json!({"pos": twips(t.at), "align": align}) }
                })
                .collect();
            node.set("tabs", tabs);
        }
        if let Some(c) = p.behind {
            node.set("shading", hex(c));
        }
        let borders = edges(&p.edges, Some(1));
        if !borders.is_empty() {
            node.set("borders", Value::Object(borders));
        }
        for inline in &p.inlines {
            match inline {
                Inline::Text(text, format) => node.content.push(Node::text(clean(text), self.look(*format, &base))),
                Inline::Tab(format) => {
                    let mut tab = Node::new("tab");
                    tab.marks = self.look(*format, &base);
                    node.content.push(tab);
                }
                Inline::Break => node.content.push(Node::new("hardBreak")),
                Inline::Count(kind, text, format) => {
                    let (instr, kind) = if *kind == Counter::Page { (" PAGE ", "page") } else { (" NUMPAGES ", "numPages") };
                    let mut field = Node::new("field").with("instr", instr).with("kind", kind);
                    field.marks = self.look(*format, &base);
                    field.content.push(Node::text(text.clone(), field.marks.clone()));
                    node.content.push(field);
                }
                Inline::Image(image) => {
                    let image = self.image(image, room)?;
                    node.content.push(image);
                }
                Inline::Note(n, _) => {
                    let mut note = Node::new("footnoteRef").with("noteId", format!("pdf{n}"));
                    note.marks.push(Mark::new("charStyle").with("styleId", "FootnoteReference"));
                    node.content.push(note);
                }
                Inline::Place(name) => {
                    let id = format!("pdf{}", self.names);
                    self.names += 1;
                    node.content.push(Node::new("bookmarkStart").with("id", id.clone()).with("name", name.clone()));
                    node.content.push(Node::new("bookmarkEnd").with("id", id));
                }
            }
        }
        Ok(node)
    }

    /// Only what a text has different from its style.
    fn look(&self, format: u32, base: &Base) -> Vec<Mark> {
        let (f, b) = (self.written.formats.get(format), &base.format);
        let mut marks = Vec::new();
        if f.font != b.font {
            marks.push(Mark::new("font").with("name", f.font.clone()));
        }
        if f.size != b.size {
            marks.push(Mark::new("size").with("value", f.size));
        }
        if f.bold != b.bold {
            marks.push(Mark::new("bold").with("on", f.bold));
        }
        if f.italic != b.italic {
            marks.push(Mark::new("italic").with("on", f.italic));
        }
        if f.underline {
            marks.push(Mark::new("underline").with("style", "single"));
        }
        if f.strike {
            marks.push(Mark::new("strike").with("on", true));
        }
        if f.color != b.color {
            marks.push(Mark::new("color").with("value", hex(f.color)));
        }
        if let Some(c) = f.behind {
            marks.push(match marker(c) {
                Some(name) => Mark::new("highlight").with("value", name),
                None => Mark::new("shading").with("value", hex(c)),
            });
        }
        if f.raised != Raised::No {
            marks.push(Mark::new("vertAlign").with("value", if f.raised == Raised::Up { "superscript" } else { "subscript" }));
        }
        if let Some(link) = &f.link {
            marks.push(match link.strip_prefix('#') {
                Some(name) => Mark::new("link").with("anchor", name),
                None => Mark::new("link").with("href", link.clone()),
            });
        }
        marks
    }

    fn image(&mut self, image: &Image, room: [f32; 2]) -> Result<Node> {
        let key = format!("{:?} {} {:?}", image.area, image.page, image.objects);
        let id = match self.known.get(&key) {
            Some((id, _)) => id.clone(),
            None => {
                let bytes = (self.pictures)(image)?;
                let id = self.session.add_media(bytes).map_err(failed)?;
                self.parts.media.insert(id.id.clone(), id.clone());
                self.known.insert(key, (id.id.clone(), room));
                id.id
            }
        };
        let (w, h) = (image.area[2] - image.area[0], image.area[3] - image.area[1]);
        // One that does not fit would be cut, or would push the page.
        let fit = (room[0] / w).min((room[1] - 16.0).max(20.0) / h).min(1.0);
        self.marks += 1;
        Ok(Node::new("image").with("mediaId", id).with("width", emu(w * fit).max(1)).with("height", emu(h * fit).max(1)))
    }

    fn table(&mut self, t: &Table, room: [f32; 2]) -> Result<Node> {
        let widths: Vec<i64> = t.widths.iter().map(|w| twips(*w).max(20)).collect();
        let mut node = Node::new("table")
            .with("grid", widths.clone())
            .with("width", json!({"value": widths.iter().sum::<i64>(), "type": "dxa"}))
            .with("layout", "fixed")
            .with("cellMargins", json!({"top": 0, "right": twips(t.pads[1]), "bottom": 0, "left": twips(t.pads[0])}));
        // Word puts the text of the first column on the margin when it is not told anything.
        node.set("indent", twips(t.left));
        for row in &t.rows {
            let mut line = Node::new("tableRow");
            if row.height > 0.0 {
                line.set("height", json!({"value": twips(row.height), "rule": "atLeast"}));
            }
            if row.header {
                line.set("header", true);
            }
            for cell in &row.cells {
                let width: f32 = t.widths[cell.column..(cell.column + cell.span).min(t.widths.len())].iter().sum();
                let mut c = Node::new("tableCell").with("colspan", cell.span as i64).with("rowspan", cell.down as i64).with("width", twips(width));
                let borders = edges(&cell.edges, None);
                if !borders.is_empty() {
                    c.set("borders", Value::Object(borders));
                }
                if let Some(color) = cell.behind {
                    c.set("shading", hex(color));
                }
                if cell.low > 0 {
                    c.set("vAlign", if cell.low == 1 { "center" } else { "bottom" });
                }
                self.blocks(&cell.blocks.iter().collect::<Vec<_>>(), &mut c.content, [(width - t.pads[0] - t.pads[1]).max(6.0), room[1]])?;
                if c.content.last().is_none_or(|b| b.kind != "paragraph") {
                    let mut p = small();
                    if c.content.is_empty() {
                        p = Node::new("paragraph").with("spaceAfter", 0);
                    }
                    p.set("spaceAfter", 0);
                    c.content.push(p);
                }
                line.content.push(c);
            }
            node.content.push(line);
        }
        Ok(node)
    }
}

fn name(align: Align) -> &'static str {
    match align {
        Align::Left => "left",
        Align::Center => "center",
        Align::Right => "right",
        Align::Justify => "justify",
    }
}

/// A paragraph that Word needs and nobody should see.
fn small() -> Node {
    Node::new("paragraph").with("spaceAfter", 0).with("line", json!({"value": 20, "rule": "exact"}))
}

fn edges(edges: &Edges, space: Option<i64>) -> serde_json::Map<String, Value> {
    ["top", "right", "bottom", "left"]
        .into_iter()
        .zip(edges)
        .filter_map(|(side, edge)| {
            let edge = edge.as_ref()?;
            let size = ((edge.thick * 8.0).round() as i64).clamp(2, 96);
            Some((side.to_owned(), json!({"style": "single", "size": size, "space": space.unwrap_or(0), "color": hex(edge.color)})))
        })
        .collect()
}

/// The colors that the marker of Word has.
fn marker(c: Color) -> Option<&'static str> {
    Some(match c {
        [255, 255, 0] => "yellow",
        [0, 255, 0] => "green",
        [0, 255, 255] => "cyan",
        [255, 0, 255] => "magenta",
        [0, 0, 255] => "blue",
        [255, 0, 0] => "red",
        [0, 0, 128] => "darkBlue",
        [0, 128, 128] => "darkCyan",
        [0, 128, 0] => "darkGreen",
        [128, 0, 128] => "darkMagenta",
        [128, 0, 0] => "darkRed",
        [128, 128, 0] => "darkYellow",
        [128, 128, 128] => "darkGray",
        [192, 192, 192] => "lightGray",
        [0, 0, 0] => "black",
        _ => return None,
    })
}

/// Without what an XML file cannot have.
fn clean(text: &str) -> String {
    text.chars().map(|c| if (c as u32) < 32 || matches!(c, '\u{FFFE}' | '\u{FFFF}') { '\u{FFFD}' } else { c }).collect()
}

/// Every letter that the document shows, with the labels of its lists.
pub fn letters(written: &Written) -> String {
    let mut out = String::new();
    let mut see = |p: &Paragraph| {
        if let Some((label, _)) = &p.label {
            out += &shown(label);
        }
        for i in &p.inlines {
            if let Inline::Text(t, _) | Inline::Count(_, t, _) = i {
                out += t;
            }
        }
        out.push('\n');
    };
    for s in &written.sections {
        super::understand::each(&s.blocks, &mut see);
        for e in [&s.header, &s.footer] {
            super::understand::each(&e.common, &mut see);
        }
    }
    out
}
