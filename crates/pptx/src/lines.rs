//! The script of a slide: reading it from its placeholders, and writing it back
//! while choosing how the slide arranges it.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::deck::{a_prefix, child, parse, path, qualified, Deck};
use crate::error::{Error, Result};
use crate::ns::rel_kind;
use crate::package::rels_path;
use crate::para::{List, Para, Run};
use crate::shapes::{self, placeholder};
use crate::template::{self, Composition};
use crate::xml::{Doc, Id, Patch};

/// A line of the script: one paragraph. The number is given while the deck is open and not saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Line {
    pub id: u32,
    pub runs: Vec<Run>,
    #[serde(default)]
    pub list: List,
    #[serde(default)]
    pub level: u8,
}

impl Line {
    pub fn text(&self) -> String {
        self.runs.iter().map(|r| r.text.as_str()).collect()
    }

    fn is_empty(&self) -> bool {
        self.runs.iter().all(|r| r.text.is_empty())
    }
}

/// Something of a slide that the script only names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Thing {
    pub id: u32,
    pub nth: usize,
    pub kind: String,
    pub name: String,
}

/// A slide as the script reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub title: Vec<Run>,
    pub lines: Vec<Line>,
    pub notes: String,
    pub composition: Option<Composition>,
    /// A text of the slide has a place of its own.
    pub by_hand: bool,
    pub things: Vec<Thing>,
    /// Passed over when presenting.
    pub hidden: bool,
}

/// How to arrange the text that is being written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arrange {
    /// The boxes the slide has, or its composition.
    Keep,
    /// What the text asks for.
    Guess { first: bool },
    /// This one, dropping places set by hand.
    As(Composition),
}

/// The layouts of a deck that are compositions: which, boxes for lines, part.
pub type Compositions = Vec<(Composition, usize, String)>;

/// A paragraph of a slide before a change.
#[derive(Clone)]
pub(crate) struct Old {
    pub slide: u32,
    raw: String,
    para: Para,
    /// Box of its slide it was in.
    at: usize,
    /// Empty paragraphs below it, kept on slides arranged by hand.
    trail: String,
}

struct TextBox {
    node: Id,
    idx: u32,
    placed: bool,
    lead: String,
    /// Paragraphs with text, and the empty ones below each.
    paras: Vec<(Id, String)>,
}

fn tree(doc: &Doc) -> Result<Id> {
    doc.root().and_then(|r| path(doc, r, &["cSld", "spTree"])).ok_or_else(|| Error::Invalid("a slide without shapes".into()))
}

fn is_title(kind: &str) -> bool {
    matches!(kind, "title" | "ctrTitle")
}

fn has_place(doc: &Doc, sp: Id) -> bool {
    path(doc, sp, &["spPr", "xfrm"]).is_some()
}

fn title_of(doc: &Doc, tree: Id) -> Option<Id> {
    doc.elements(tree).find(|&n| doc.local(n) == "sp" && placeholder(doc, n).is_some_and(|p| is_title(&p.0)))
}

fn paragraphs(doc: &Doc, sp: Id) -> Vec<Id> {
    child(doc, sp, "txBody").map(|b| doc.elements(b).filter(|&p| doc.local(p) == "p").collect()).unwrap_or_default()
}

/// The placeholders whose text is the script, in reading order.
fn boxes(doc: &Doc, tree: Id) -> Vec<TextBox> {
    let a = a_prefix(doc);
    let mut out: Vec<TextBox> = Vec::new();
    for n in doc.elements(tree).filter(|&n| doc.local(n) == "sp") {
        let Some((_, idx)) = placeholder(doc, n).filter(|p| matches!(p.0.as_str(), "body" | "obj" | "subTitle")) else { continue };
        let mut found = TextBox { node: n, idx, placed: has_place(doc, n), lead: String::new(), paras: Vec::new() };
        for p in paragraphs(doc, n) {
            if Para::read(doc, p, &a).is_empty() {
                let raw = &doc.src[doc.span(p)];
                found.paras.last_mut().map_or(&mut found.lead, |l| &mut l.1).push_str(raw);
            } else {
                found.paras.push((p, String::new()));
            }
        }
        out.push(found);
    }
    out.sort_by_key(|b| b.idx);
    out
}

/// The title is one line: paragraphs that PowerPoint lets it have are read as breaks.
fn title_runs(doc: &Doc, sp: Id) -> Vec<Run> {
    let a = a_prefix(doc);
    let mut out: Vec<Run> = Vec::new();
    for (i, p) in paragraphs(doc, sp).into_iter().enumerate() {
        if i > 0 {
            match out.last_mut() {
                Some(r) => r.text.push('\u{b}'),
                None => out.push(Run { text: "\u{b}".into(), bold: false, italic: false }),
            }
        }
        for r in Para::read(doc, p, &a).runs() {
            match out.last_mut() {
                Some(l) if l.bold == r.bold && l.italic == r.italic => l.text.push_str(&r.text),
                _ => out.push(r),
            }
        }
    }
    out
}

/// Where each line goes: lines with a list below them open a group.
fn groups(lines: &[&Line]) -> Vec<usize> {
    let mut n = 0;
    lines
        .iter()
        .enumerate()
        .map(|(i, l)| {
            if i > 0 && l.list == List::None {
                n += 1;
            }
            n
        })
        .collect()
}

/// What a text asks for by itself.
pub fn guess(lines: &[Line], first: bool) -> Composition {
    let lines: Vec<&Line> = lines.iter().filter(|l| !l.is_empty()).collect();
    let number = |l: &Line| l.list == List::None && crate::para::number(&l.text()).is_some();
    match lines[..] {
        [] => return Composition::Cover,
        // A number and what it means.
        [l, ref rest @ ..] if number(l) && rest.len() < 3 && rest.iter().all(|r| r.list == List::None && !number(r)) => {
            return Composition::Figure
        }
        [l] if first && l.list == List::None => return Composition::Cover,
        _ => {}
    }
    let group = groups(&lines);
    let count = group.last().map_or(0, |g| g + 1);
    let head = |g: usize| group.iter().position(|&x| x == g).map(|i| lines[i]);
    let with_list = (0..count).filter(|&g| group.iter().filter(|&&x| x == g).count() > 1).count();
    let short = (0..count).all(|g| head(g).is_some_and(|l| l.list == List::None && l.text().chars().count() < 44));
    let numbers = (0..count).all(|g| head(g).is_some_and(number));
    if (2..=4).contains(&count) && (numbers || (short && count < 4 && (with_list == 0 || with_list == count))) {
        Composition::Columns
    } else {
        Composition::Text
    }
}

impl Deck {
    /// Every layout that is one of our compositions.
    pub fn compositions(&self) -> Compositions {
        let mut out = Vec::new();
        for m in self.rels(&self.main).iter().filter(|r| !r.external && rel_kind(&r.rel_type) == "slideMaster") {
            let master = crate::package::resolve_target(&self.main, &m.target);
            for l in self.rels(&master).iter().filter(|r| rel_kind(&r.rel_type) == "slideLayout") {
                let part = crate::package::resolve_target(&master, &l.target);
                let Some((c, boxes)) = self.composition_of(&part) else { continue };
                if !out.iter().any(|(x, n, _)| (*x, *n) == (c, boxes)) {
                    out.push((c, boxes, part));
                }
            }
        }
        out
    }

    fn composition_of(&self, layout: &str) -> Option<(Composition, usize)> {
        let text = self.text(layout).ok()?;
        let doc = parse(layout, &text).ok()?;
        let all = doc.elements(tree(&doc).ok()?).filter_map(|n| placeholder(&doc, n));
        let numbers: Vec<u32> = all.filter(|p| matches!(p.0.as_str(), "body" | "obj" | "subTitle")).map(|p| p.1).collect();
        // The cover and the text have the same number; one of them has a subtitle.
        let sub = doc.descendants(0).any(|n| doc.is_element(n) && placeholder(&doc, n).is_some_and(|p| p.0 == "subTitle"));
        let found = template::recognise(&numbers)?;
        Some(if sub { (Composition::Cover, 1) } else { found })
    }

    /// Reads a slide. Lines get the numbers of `ids`, and new ones from `next` when those run out.
    pub fn reading(&self, slide: &str, ids: &[u32], next: &mut u32) -> Result<Reading> {
        let text = self.text(slide)?;
        let doc = parse(slide, &text)?;
        let tree = tree(&doc)?;
        let a = a_prefix(&doc);
        let title = title_of(&doc, tree);
        let boxes = boxes(&doc, tree);
        let mut ids = ids.iter().copied();
        let mut lines = Vec::new();
        for (p, _) in boxes.iter().flat_map(|b| &b.paras) {
            let para = Para::read(&doc, *p, &a);
            let (list, level) = para.list();
            let id = ids.next().unwrap_or_else(|| {
                *next += 1;
                *next
            });
            lines.push(Line { id, runs: para.runs(), list, level });
        }
        let own: Vec<Id> = boxes.iter().map(|b| b.node).chain(title).collect();
        let mut things = Vec::new();
        let mut seen: HashMap<u32, usize> = HashMap::new();
        let list = shapes::list(&[&doc]);
        for s in &list {
            let nth = seen.entry(s.id).or_default();
            let key = shapes::ShapeKey { id: s.id, nth: *nth };
            *nth += 1;
            let mine = shapes::copies(&doc, key).iter().any(|n| own.contains(n));
            let footer = s.placeholder.as_ref().is_some_and(|p| matches!(p.0.as_str(), "dt" | "ftr" | "sldNum"));
            if s.depth == 0 && !mine && !footer {
                things.push(Thing { id: s.id, nth: key.nth, kind: s.kind.clone(), name: s.name.clone() });
            }
        }
        Ok(Reading {
            title: title.map(|t| title_runs(&doc, t)).unwrap_or_default(),
            lines,
            notes: self.notes(slide)?,
            composition: self.related(slide, "slideLayout").and_then(|l| self.composition_of(&l)).map(|c| c.0),
            by_hand: boxes.iter().any(|b| b.placed) || title.is_some_and(|t| has_place(&doc, t)),
            things,
            hidden: doc.root().and_then(|r| doc.plain(r, "show")).is_some_and(|v| v == "0" || v == "false"),
        })
    }

    /// The paragraphs of a slide by the number of their line, before a change.
    pub(crate) fn old_lines(&self, slide: u32, part: &str, ids: &[u32], into: &mut HashMap<u32, Old>) -> Result<()> {
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let a = a_prefix(&doc);
        let boxes = boxes(&doc, tree(&doc)?);
        let all = boxes.iter().enumerate().flat_map(|(i, b)| b.paras.iter().map(move |p| (i, p)));
        for (id, (at, (p, trail))) in ids.iter().zip(all) {
            let raw = doc.src[doc.span(*p)].to_string();
            into.insert(*id, Old { slide, raw, para: Para::read(&doc, *p, &a), at, trail: trail.clone() });
        }
        Ok(())
    }

    /// Writes title and lines of a slide. Returns its composition.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn write_lines(
        &mut self,
        slide: u32,
        part: &str,
        title: &[Run],
        lines: &[Line],
        old: &HashMap<u32, Old>,
        arrange: Arrange,
        known: &Compositions,
        lang: &str,
    ) -> Result<()> {
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let tree = tree(&doc)?;
        let a = a_prefix(&doc);
        let p = qualified(&doc, doc.root().unwrap_or(0)).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let title_node = title_of(&doc, tree);
        let have = boxes(&doc, tree);
        let props = format!("<{a}rPr lang=\"{lang}\"/>");
        let layout = self.related(part, "slideLayout").unwrap_or_default();
        let now = self.composition_of(&layout);

        // A slide whose texts were placed by hand, or with a layout from elsewhere, keeps its boxes.
        let by_hand = have.iter().any(|b| b.placed) || title_node.is_some_and(|t| has_place(&doc, t));
        let lines: Vec<&Line> = lines.iter().filter(|l| !l.is_empty()).collect();
        let owned: Vec<Line> = lines.iter().map(|l| (*l).clone()).collect();
        let wanted = match arrange {
            Arrange::As(c) => Some(c),
            _ if by_hand => None,
            Arrange::Guess { first } => Some(guess(&owned, first)),
            Arrange::Keep => now.map(|n| n.0),
        };
        let group = groups(&lines);
        let target = wanted.and_then(|c| {
            let count = if c == Composition::Columns { group.last().map_or(2, |g| g + 1).clamp(2, 4) } else { 0 };
            known.iter().find(|(x, n, _)| *x == c && (count == 0 || *n == count))
        });
        let slots: Vec<(u32, &str)> = match target {
            Some((c, n, _)) => {
                let all = template::layouts();
                let found = all.iter().find(|l| l.composition == *c && l.boxes == *n);
                found.map(template::numbers).unwrap_or_default()
            }
            None => have.iter().map(|b| (b.idx, "")).collect(),
        };
        let moves = target.is_some_and(|t| !t.2.eq_ignore_ascii_case(&layout));

        // Which box each line goes to, and its paragraph.
        let mut filled: Vec<Vec<String>> = vec![Vec::new(); slots.len().max(1)];
        let mut previous: Option<Para> = None;
        let mut at = 0;
        for (i, line) in lines.iter().enumerate() {
            let known = old.get(&line.id);
            at = match target {
                Some((Composition::Columns, n, _)) => group[i].min(n - 1),
                Some((Composition::Figure, ..)) => usize::from(i > 0),
                Some(_) => 0,
                None => known.filter(|o| o.slide == slide).map_or(at, |o| o.at.max(at)),
            };
            let box_ = filled.get_mut(at).ok_or_else(|| Error::Invalid("a line without a box".into()))?;
            let mut para = match known {
                Some(o) => {
                    let mut para = o.para.clone();
                    if o.slide != slide {
                        para.unlink();
                    }
                    para
                }
                None => Para::after(previous.as_ref(), &a, &props),
            };
            let mut changed = known.is_none_or(|o| o.slide != slide);
            if para.runs() != line.runs {
                para.set_runs(&line.runs);
                changed = true;
            }
            let level = if line.list == List::None { 0 } else { line.level.min(4) };
            if para.list() != (line.list, level) {
                para.set_list(line.list, level);
                changed = true;
            }
            if let Some((c, n, _)) = target {
                let opens = box_.is_empty() && line.list == List::None;
                let dressed = match c {
                    Composition::Columns => opens,
                    Composition::Figure => opens && at == 0,
                    _ => false,
                };
                let letters = para.number().filter(|_| dressed);
                let size = letters.map(|l| template::figure_size(*c, *n, l) * 100);
                // A size changed in PowerPoint stays while the slide keeps its composition.
                let keep = !moves && size.is_some() && para.big.is_some() && known.is_some_and(|o| o.para.number() == letters);
                if !keep && para.big != size {
                    para.big = size;
                    changed = true;
                }
            }
            box_.push(match known {
                Some(o) if !changed => o.raw.clone(),
                _ => para.write(),
            });
            if target.is_none() {
                if let Some(o) = known.filter(|o| o.slide == slide) {
                    box_.push(o.trail.clone());
                }
            }
            previous = Some(para);
        }

        let mut patch = Patch::new(&doc);
        let mut next_id = doc.descendants(tree).filter(|&n| doc.is_element(n) && doc.local(n) == "cNvPr").filter_map(|n| doc.plain(n, "id")?.parse::<u32>().ok()).max().unwrap_or(1);
        let new_shape = |id: &mut u32, name: &str, ph: &str, paras: &str| {
            *id += 1;
            format!("<{p}sp><{p}nvSpPr><{p}cNvPr id=\"{id}\" name=\"{name} {id}\"/><{p}cNvSpPr><{a}spLocks noGrp=\"1\"/></{p}cNvSpPr><{p}nvPr>{ph}</{p}nvPr></{p}nvSpPr><{p}spPr/><{p}txBody><{a}bodyPr><{a}normAutofit/></{a}bodyPr><{a}lstStyle/>{paras}</{p}txBody></{p}sp>")
        };
        let es = lang.to_ascii_lowercase().starts_with("es");
        let ph_xml = |(idx, kind): &(u32, &str)| {
            let kind = if kind.is_empty() { String::new() } else { format!(" type=\"{kind}\"") };
            format!("<{p}ph{kind} idx=\"{idx}\"/>")
        };
        let mut added = String::new();

        // The title.
        match title_node {
            Some(node) => {
                if title_runs(&doc, node) != title {
                    let first = paragraphs(&doc, node).first().copied();
                    let mut para = first.map(|p| Para::read(&doc, p, &a)).unwrap_or_else(|| Para::after(None, &a, &props));
                    para.set_runs(title);
                    set_paragraphs(&doc, &mut patch, node, &para.write())?;
                }
                if matches!(arrange, Arrange::As(_)) {
                    forget_place(&doc, &mut patch, node);
                }
            }
            None if target.is_some() || !title.is_empty() => {
                let mut para = Para::after(None, &a, &props);
                para.set_runs(title);
                added.push_str(&new_shape(&mut next_id, if es { "Título" } else { "Title" }, &format!("<{p}ph type=\"title\"/>"), &para.write()));
            }
            None => {}
        }

        // The boxes: the ones there are, in order, then new ones.
        let mut last = title_node;
        for (i, paras) in filled.iter().enumerate() {
            let slot = slots.get(i);
            match have.get(i) {
                Some(b) => {
                    last = Some(b.node);
                    if target.is_some() && paras.is_empty() {
                        patch.remove(b.node);
                        continue;
                    }
                    let mut all = if target.is_none() { b.lead.clone() } else { String::new() };
                    all.push_str(&paras.concat());
                    if all.is_empty() {
                        all = format!("<{a}p/>");
                    }
                    set_paragraphs(&doc, &mut patch, b.node, &all)?;
                    if let (Some(slot), true) = (slot, target.is_some()) {
                        let ph = shapes_ph(&doc, b.node);
                        if let Some(ph) = ph.filter(|_| b.idx != slot.0 || moves) {
                            patch.replace(doc.span(ph), ph_xml(slot));
                        }
                    }
                    if matches!(arrange, Arrange::As(_)) {
                        forget_place(&doc, &mut patch, b.node);
                    }
                }
                None if paras.is_empty() => {}
                None => {
                    let slot = slot.copied().unwrap_or((1, "body"));
                    added.push_str(&new_shape(&mut next_id, if es { "Texto" } else { "Text" }, &ph_xml(&slot), &paras.concat()));
                }
            }
        }
        for b in have.iter().skip(filled.len()) {
            patch.remove(b.node);
        }
        if !added.is_empty() {
            let after = last.or_else(|| child(&doc, tree, "grpSpPr")).map_or(doc.inner(tree).start, |n| doc.span(n).end);
            patch.replace(after..after, added);
        }
        if !patch.is_empty() {
            let out = patch.finish();
            self.put(part, out)?;
        }
        if let (true, Some((_, _, to))) = (moves, target) {
            self.set_layout(part, to)?;
        }
        Ok(())
    }

    fn set_layout(&mut self, slide: &str, layout: &str) -> Result<()> {
        let name = rels_path(slide);
        let text = self.text(&name)?;
        let doc = parse(&name, &text)?;
        let mut patch = Patch::new(&doc);
        for e in doc.elements(doc.root().unwrap_or(0)) {
            if doc.plain(e, "Type").is_some_and(|t| rel_kind(&t) == "slideLayout") {
                patch.set_attr(e, "Target", &crate::package::relative_target(slide, layout));
            }
        }
        let out = patch.finish();
        self.put(&name, out)
    }

    /// Scale and spacing of a text that shrinks to its box, as PowerPoint writes them.
    pub fn set_fit(&mut self, index: usize, shape: shapes::ShapeKey, scale: f64, less: f64) -> Result<()> {
        self.edit_shape(index, shape, |doc, patch, node| {
            let Some(body) = child(doc, node, "txBody").and_then(|b| child(doc, b, "bodyPr")) else { return Ok(()) };
            let a = a_prefix(doc);
            let mut attrs = String::new();
            if scale < 0.999 {
                attrs.push_str(&format!(" fontScale=\"{}\"", (scale * 100_000.0).round()));
            }
            if less > 0.001 {
                attrs.push_str(&format!(" lnSpcReduction=\"{}\"", (less * 100_000.0).round()));
            }
            let new = format!("<{a}normAutofit{attrs}/>");
            let fit = doc.elements(body).find(|&c| matches!(doc.local(c), "normAutofit" | "spAutoFit" | "noAutofit"));
            match fit {
                Some(f) if doc.local(f) != "normAutofit" => {}
                Some(f) if doc.src[doc.span(f)] == new => {}
                Some(f) => patch.replace(doc.span(f), new),
                // Only when it says something the layout does not.
                None if attrs.is_empty() => {}
                None => {
                    let warp = child(doc, body, "prstTxWarp");
                    match warp {
                        Some(w) => patch.replace(doc.span(w).end..doc.span(w).end, new),
                        None if doc.self_closed(body) => patch.set_inner(body, &new),
                        None => patch.replace(doc.inner(body).start..doc.inner(body).start, new),
                    }
                }
            }
            Ok(())
        })
    }
}

fn shapes_ph(doc: &Doc, sp: Id) -> Option<Id> {
    path(doc, sp, &["nvSpPr", "nvPr", "ph"])
}

fn forget_place(doc: &Doc, patch: &mut Patch, sp: Id) {
    if let Some(x) = path(doc, sp, &["spPr", "xfrm"]) {
        patch.remove(x);
    }
}

/// Puts other paragraphs in a shape, when they are others.
fn set_paragraphs(doc: &Doc, patch: &mut Patch, sp: Id, xml: &str) -> Result<()> {
    let body = child(doc, sp, "txBody").ok_or_else(|| Error::Invalid("the shape has no text".into()))?;
    let all: Vec<Id> = doc.elements(body).filter(|&p| doc.local(p) == "p").collect();
    match (all.first(), all.last()) {
        (Some(&f), Some(&l)) => {
            let range = doc.span(f).start..doc.span(l).end;
            if &doc.src[range.clone()] != xml {
                patch.replace(range, xml);
            }
        }
        _ => patch.append(body, xml),
    }
    Ok(())
}
