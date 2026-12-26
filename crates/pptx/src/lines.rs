//! The script of a slide: reading it from its placeholders, and writing it back
//! while choosing how the slide arranges it.

use std::cell::OnceCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::deck::{a_prefix, child, parse, path, qualified, Deck};
use crate::error::{Error, Result};
use crate::footers::{self, Footers};
use crate::links::Links;
use crate::looks;
use crate::ns::{rel_kind, Ns};
use crate::package::rels_path;
use crate::para::{List, Para, Run};
use crate::media::{self, Pic, Picture, Spot};
use crate::motion::{self, Transition};
use crate::play::Play;
use crate::shapes::{self, placeholder};
use crate::table;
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
    /// The line whose picture this is: itself, or the one it was copied from. It has no text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picture: Option<u32>,
}

impl Line {
    pub fn text(&self) -> String {
        self.runs.iter().map(|r| r.text.as_str()).collect()
    }

    fn is_empty(&self) -> bool {
        self.picture.is_none() && self.runs.iter().all(|r| r.text.is_empty())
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
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub title: Vec<Run>,
    pub lines: Vec<Line>,
    pub notes: String,
    pub composition: Option<Composition>,
    /// A text of the slide has a place of its own.
    pub by_hand: bool,
    pub things: Vec<Thing>,
    pub pictures: Vec<Picture>,
    /// Passed over when presenting.
    pub hidden: bool,
    pub transition: Transition,
    /// Its videos, its sounds and what moves with each click.
    #[serde(skip_serializing_if = "Play::is_empty")]
    pub play: Play,
    #[serde(skip_serializing_if = "Footers::is_empty")]
    pub footers: Footers,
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

/// The layouts of a deck that are compositions: which, boxes that tell it apart, part.
pub type Compositions = Vec<(Composition, usize, String)>;

/// A paragraph of a slide before a change.
#[derive(Clone)]
pub(crate) struct Old {
    pub slide: u32,
    raw: String,
    para: Para,
    row: Option<table::Row>,
    pub pic: Option<Pic>,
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
    /// Paragraphs with text, and the empty ones below each. In a table, its rows.
    paras: Vec<(Id, String)>,
    table: Option<Id>,
}

/// What makes a line, in the order of the script.
enum Item {
    Para { at: usize, node: Id, trail: String },
    Row { at: usize, node: Id },
    Pic(Id),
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
    for n in doc.elements(tree) {
        let Some((kind, idx)) = placeholder(doc, n) else { continue };
        if doc.local(n) == "graphicFrame" && idx == template::TABLE {
            if let Some(tbl) = table::plain(doc, n) {
                let paras = table::rows(doc, tbl).into_iter().map(|r| (r, String::new())).collect();
                out.push(TextBox { node: n, idx, placed: false, lead: String::new(), paras, table: Some(tbl) });
            }
            continue;
        }
        if doc.local(n) != "sp" || !matches!(kind.as_str(), "body" | "obj" | "subTitle") {
            continue;
        }
        let mut found = TextBox { node: n, idx, placed: has_place(doc, n), lead: String::new(), paras: Vec::new(), table: None };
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

/// Whether the rows of a table are lines of the script.
pub(crate) fn is_script_table(doc: &Doc, frame: Id) -> bool {
    placeholder(doc, frame).is_some_and(|p| p.1 == template::TABLE) && table::plain(doc, frame).is_some()
}

/// Pictures of the script: the ones that are not inside of anything.
fn pics(doc: &Doc, tree: Id) -> Vec<Id> {
    doc.elements(tree).filter(|&n| media::is_picture(doc, n)).collect()
}

fn items(doc: &Doc, tree: Id, boxes: &[TextBox]) -> Vec<Item> {
    let mut out: Vec<Item> = Vec::new();
    for (at, b) in boxes.iter().enumerate() {
        out.extend(b.paras.iter().map(|(node, trail)| match b.table {
            Some(_) => Item::Row { at, node: *node },
            None => Item::Para { at, node: *node, trail: trail.clone() },
        }));
    }
    let texts = out.len();
    let mut pics: Vec<(usize, u32, Id)> = pics(doc, tree)
        .into_iter()
        .map(|n| (media::after_of(doc, n).unwrap_or(texts).min(texts), placeholder(doc, n).map_or(u32::MAX, |p| p.1), n))
        .collect();
    pics.sort_by_key(|p| (p.0, p.1));
    for (before, (after, _, node)) in pics.into_iter().enumerate() {
        out.insert(after + before, Item::Pic(node));
    }
    out
}

/// The title of a slide, and the paragraph or the row that says each line of its script.
pub(crate) fn places(doc: &Doc, ids: &[u32]) -> Result<(Option<Id>, Vec<(Id, u32)>)> {
    let tree = tree(doc)?;
    let boxes = boxes(doc, tree);
    let all = items(doc, tree, &boxes).into_iter().zip(ids).filter_map(|(item, id)| match item {
        Item::Para { node, .. } | Item::Row { node, .. } => Some((node, *id)),
        Item::Pic(_) => None,
    });
    Ok((title_of(doc, tree), all.collect()))
}

/// Whether a frame is not where its layout puts it.
fn frame_moved(doc: &Doc, frame: Id, hole: Option<[i64; 4]>) -> bool {
    let (Some(x), Some(hole)) = (child(doc, frame, "xfrm"), hole) else { return false };
    let px = |tag: &str, n: &str| child(doc, x, tag).and_then(|e| doc.plain(e, n)?.parse::<f64>().ok()).map(|v| v / 9525.0);
    let far = |v: Option<f64>, h: i64| v.is_some_and(|v| (v - h as f64).abs() > 1.0);
    far(px("off", "x"), hole[0]) || far(px("off", "y"), hole[1]) || far(px("ext", "cx"), hole[2])
}

/// The title is one line: paragraphs that PowerPoint lets it have are read as breaks.
fn title_runs(doc: &Doc, sp: Id, links: &Links) -> Vec<Run> {
    let a = a_prefix(doc);
    let mut out: Vec<Run> = Vec::new();
    for (i, p) in paragraphs(doc, sp).into_iter().enumerate() {
        if i > 0 {
            match out.last_mut() {
                Some(r) => r.text.push('\u{b}'),
                None => out.push(Run { text: "\u{b}".into(), bold: false, italic: false, link: None, look: None }),
            }
        }
        let mut para = Para::read(doc, p, &a);
        para.find_links(links);
        for r in para.runs() {
            match out.last_mut() {
                Some(l) if l.bold == r.bold && l.italic == r.italic && l.link == r.link && l.look == r.look => l.text.push_str(&r.text),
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

/// What a slide asks for by itself.
pub fn guess(title: &[Run], lines: &[Line], first: bool) -> Composition {
    let pictures = lines.iter().filter(|l| l.picture.is_some()).count();
    let lines: Vec<&Line> = lines.iter().filter(|l| l.picture.is_none() && !l.is_empty()).collect();
    let number = |l: &Line| l.list == List::None && crate::para::number(&l.text()).is_some();
    if pictures > 0 {
        return if pictures == 1 && lines.is_empty() { Composition::Photo } else { Composition::Picture };
    }
    if lines.iter().any(|l| l.text().contains('\t')) {
        return Composition::Table;
    }
    let quoted = title.first().is_some_and(|r| r.text.trim_start().starts_with(['"', '“', '«', '„']));
    if quoted && lines.len() <= 2 && lines.iter().all(|l| l.list == List::None) {
        return Composition::Quote;
    }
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

    pub(crate) fn composition_of(&self, layout: &str) -> Option<(Composition, usize)> {
        let text = self.text(layout).ok()?;
        let doc = parse(layout, &text).ok()?;
        let all = doc.elements(tree(&doc).ok()?).filter_map(|n| placeholder(&doc, n));
        let numbers: Vec<u32> = all.filter(|p| matches!(p.0.as_str(), "body" | "obj" | "subTitle" | "pic" | "tbl")).map(|p| p.1).collect();
        // The cover and the text have the same number; one of them has a subtitle.
        let sub = doc.descendants(0).any(|n| doc.is_element(n) && placeholder(&doc, n).is_some_and(|p| p.0 == "subTitle"));
        let found = template::recognise(&numbers)?;
        Some(if sub { (Composition::Cover, 1) } else { found })
    }

    /// Places, in pixels, that a layout gives to its placeholders.
    pub(crate) fn holes(&self, layout: &str) -> HashMap<u32, [i64; 4]> {
        let read = || {
            let text = self.text(layout).ok()?;
            let doc = parse(layout, &text).ok()?;
            let px = |v: f64| (v / 9525.0).round() as i64;
            let all = doc.elements(tree(&doc).ok()?).filter_map(|n| {
                let place = shapes::read_place(&doc, shapes::xfrm(&doc, n)?, shapes::Space::PAGE)?;
                Some((placeholder(&doc, n)?.1, [place.x, place.y, place.w, place.h].map(px)))
            });
            Some(all.collect())
        };
        read().unwrap_or_default()
    }

    /// Whether a slide can be read at all.
    pub(crate) fn legible(&self, slide: &str) -> bool {
        self.text(slide).is_ok_and(|t| parse(slide, &t).is_ok_and(|d| tree(&d).is_ok()))
    }

    /// Reads a slide. Lines get the numbers of `ids`, and new ones from `next` when those run out.
    pub fn reading(&self, slide: &str, ids: &[u32], next: &mut u32) -> Result<Reading> {
        let text = self.text(slide)?;
        let doc = parse(slide, &text)?;
        let tree = tree(&doc)?;
        let a = a_prefix(&doc);
        let title = title_of(&doc, tree);
        let boxes = boxes(&doc, tree);
        let links = self.links(slide)?;
        let mut ids = ids.iter().copied();
        let mut lines = Vec::new();
        let mut nodes: Vec<(Id, u32)> = Vec::new();
        for item in items(&doc, tree, &boxes) {
            let id = ids.next().unwrap_or_else(|| {
                *next += 1;
                *next
            });
            let mut para = match item {
                Item::Pic(node) => {
                    nodes.push((node, id));
                    lines.push(Line { id, runs: Vec::new(), list: List::None, level: 0, picture: Some(id) });
                    continue;
                }
                Item::Para { node, .. } => Para::read(&doc, node, &a),
                Item::Row { node, .. } => table::read(&doc, node, &a).0,
            };
            para.find_links(&links);
            let (list, level) = para.list();
            lines.push(Line { id, runs: para.runs(), list, level, picture: None });
        }
        let layout = self.related(slide, "slideLayout");
        let mut pictures = self.pictures(slide)?;
        for p in &mut pictures {
            let node = shapes::copies(&doc, shapes::ShapeKey { id: p.id, nth: p.nth }).first().copied();
            p.line = nodes.iter().find(|n| Some(n.0) == node).map(|n| n.1);
        }
        let own: Vec<Id> = boxes.iter().map(|b| b.node).chain(title).chain(nodes.iter().map(|n| n.0)).collect();
        let mut things = Vec::new();
        let mut seen: HashMap<u32, usize> = HashMap::new();
        let list = shapes::list(&[&doc]);
        for s in &list {
            let nth = seen.entry(s.id).or_default();
            let key = shapes::ShapeKey { id: s.id, nth: *nth };
            *nth += 1;
            let mine = shapes::copies(&doc, key).iter().any(|n| own.contains(n));
            let footer = s.placeholder.as_ref().is_some_and(|p| matches!(p.0.as_str(), "dt" | "ftr" | "sldNum"));
            // An empty place for a picture is not a thing yet.
            let empty = s.kind == "sp" && s.placeholder.as_ref().is_some_and(|p| p.0 == "pic");
            if s.depth == 0 && !mine && !footer && !empty {
                things.push(Thing { id: s.id, nth: key.nth, kind: s.kind.clone(), name: s.name.clone() });
            }
        }
        Ok(Reading {
            title: title.map(|t| title_runs(&doc, t, &links)).unwrap_or_default(),
            lines,
            notes: self.notes(slide).unwrap_or_default(),
            composition: layout.as_ref().and_then(|l| self.composition_of(l)).map(|c| c.0),
            by_hand: by_hand(&doc, tree, &boxes, title, || layout.map(|l| self.holes(&l)).unwrap_or_default()),
            things,
            pictures,
            hidden: doc.root().and_then(|r| doc.plain(r, "show")).is_some_and(|v| v == "0" || v == "false"),
            transition: motion::transition(&doc),
            play: self.play(slide, &doc),
            footers: footers::read(&doc),
        })
    }

    /// The paragraphs of a slide by the number of their line, before a change.
    pub(crate) fn old_lines(&self, slide: u32, part: &str, ids: &[u32], into: &mut HashMap<u32, Old>) -> Result<()> {
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let a = a_prefix(&doc);
        let tree = tree(&doc)?;
        let boxes = boxes(&doc, tree);
        let links = self.links(part)?;
        let known = |mut para: Para| {
            para.find_links(&links);
            para
        };
        for (id, item) in ids.iter().zip(items(&doc, tree, &boxes)) {
            let old = match item {
                Item::Para { at, node, trail } => {
                    Old { slide, raw: doc.src[doc.span(node)].to_string(), para: known(Para::read(&doc, node, &a)), row: None, pic: None, at, trail }
                }
                Item::Row { at, node } => {
                    let (para, row) = table::read(&doc, node, &a);
                    Old { slide, raw: String::new(), para: known(para), row: Some(row), pic: None, at, trail: String::new() }
                }
                Item::Pic(node) => {
                    let pic = self.lift(part, &doc, node);
                    Old { slide, raw: String::new(), para: Para::default(), row: None, pic: Some(pic), at: 0, trail: String::new() }
                }
            };
            into.insert(*id, old);
        }
        Ok(())
    }

    /// A picture that comes from outside, as if it were in another slide.
    pub(crate) fn fresh_line(pic: Pic) -> Old {
        Old { slide: 0, raw: String::new(), para: Para::default(), row: None, pic: Some(pic), at: 0, trail: String::new() }
    }

    /// Writes title, lines and pictures of a slide, and gives it the layout they ask for.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn write_lines(
        &mut self,
        slide: u32,
        part: &str,
        title: &[Run],
        lines: &[Line],
        old: &HashMap<u32, Old>,
        arrange: Arrange,
        known: &mut Arc<Compositions>,
        lang: &str,
    ) -> Result<()> {
        let layout = self.related(part, "slideLayout").unwrap_or_default();
        let now = self.composition_of(&layout);
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let tree = tree(&doc)?;
        let a = a_prefix(&doc);
        let p = qualified(&doc, doc.root().unwrap_or(0)).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let title_node = title_of(&doc, tree);
        let have = boxes(&doc, tree);
        let props = format!("<{a}rPr lang=\"{lang}\"/>");
        let mut links = self.links(part)?;
        // Those of this slide come as they are, with what only it has.
        let here = OnceCell::<HashMap<String, Rc<str>>>::new();
        let looks = |key: &str| {
            let all = here.get_or_init(|| {
                let raw = doc.descendants(tree).filter(|&n| doc.is(n, Ns::A, "rPr")).map(|n| &doc.src[doc.span(n)]);
                raw.filter_map(|r| Some((looks::key(r)?, Rc::from(r)))).collect()
            });
            all.get(key).cloned().or_else(|| looks::known(key))
        };

        // A slide whose texts were placed by hand, or with a layout from elsewhere, keeps its boxes.
        let by_hand = by_hand(&doc, tree, &have, title_node, || self.holes(&layout));
        let all: Vec<&Line> = lines.iter().filter(|l| !l.is_empty()).collect();
        let lines: Vec<&Line> = all.iter().copied().filter(|l| l.picture.is_none()).collect();
        // Pictures, with the lines above each.
        let mut above = 0;
        let mut pictures: Vec<(&Line, usize)> = Vec::new();
        for l in &all {
            match l.picture {
                Some(_) if old.get(&l.id).is_some_and(|o| o.pic.is_some()) => pictures.push((l, above)),
                Some(_) => {}
                None => above += 1,
            }
        }
        let wanted = match arrange {
            Arrange::As(c) => Some(c),
            _ if by_hand => None,
            Arrange::Guess { first } => Some(guess(title, &all.iter().map(|l| (*l).clone()).collect::<Vec<_>>(), first)),
            Arrange::Keep => now.map(|n| n.0),
        };
        let group = groups(&lines);
        let target: Option<(Composition, usize, String)> = match wanted {
            Some(c) => {
                let count = match c {
                    Composition::Columns => group.last().map_or(2, |g| g + 1).clamp(2, 4),
                    Composition::Picture => pictures.len().clamp(1, 4),
                    _ => 0,
                };
                Some(self.composition(c, count, known, lang)?)
            }
            None => None,
        };
        let holes = target.as_ref().map(|t| self.holes(&t.2)).unwrap_or_default();
        let slots: Vec<(u32, &str)> = match &target {
            Some((c, n, _)) => {
                let all = template::layouts();
                let found = all.iter().find(|l| l.composition == *c && l.boxes == *n);
                found.map(template::numbers).unwrap_or_default()
            }
            None => have.iter().map(|b| (b.idx, if b.table.is_some() { "tbl" } else { "" })).collect(),
        };
        let moves = target.as_ref().is_some_and(|t| !t.2.eq_ignore_ascii_case(&layout));
        // The rows of a table go from the first line with columns to the last one.
        let tabbed = |l: &&Line| l.text().contains('\t');
        let rows = match (lines.iter().position(tabbed), lines.iter().rposition(tabbed)) {
            (Some(a), Some(b)) => a..b + 1,
            _ => 0..lines.len(),
        };

        // Which box each line goes to, and its paragraph.
        let mut filled: Vec<Vec<String>> = vec![Vec::new(); slots.len().max(1)];
        let mut cells: Vec<(Para, Option<&table::Row>, bool)> = Vec::new();
        let mut previous: Option<Para> = None;
        let mut at = 0;
        for (i, line) in lines.iter().enumerate() {
            let known = old.get(&line.id);
            let mine = known.filter(|o| o.slide == slide);
            at = match &target {
                Some((Composition::Columns, n, _)) => group[i].min(n - 1),
                Some((Composition::Figure, ..)) => usize::from(i > 0),
                Some((Composition::Table, ..)) => usize::from(i >= rows.start) + usize::from(i >= rows.end),
                Some(_) => 0,
                None => mine.map_or(at, |o| o.at.max(at)),
            };
            let table = slots.get(at).is_some_and(|s| s.1 == "tbl");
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
            let was_row = known.is_some_and(|o| o.row.is_some());
            let mut changed = mine.is_none() || was_row != table;
            if was_row && !table {
                // The side its amounts were on is of the table.
                para.set_look(String::new());
            }
            if para.runs() != line.runs {
                para.set_linked(&line.runs, &mut |to| links.element(to, &a), &looks);
                changed = true;
            }
            let level = if line.list == List::None { 0 } else { line.level.min(4) };
            if para.list() != (line.list, level) {
                para.set_list(line.list, level);
                changed = true;
            }
            if table {
                previous = Some(para.clone());
                cells.push((para, mine.and_then(|o| o.row.as_ref()), changed));
                continue;
            }
            if let Some((c, n, _)) = &target {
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
                if let Some(o) = mine {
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
                if title_runs(&doc, node, &links) != title {
                    let first = paragraphs(&doc, node).first().copied();
                    let mut para = first.map(|p| Para::read(&doc, p, &a)).unwrap_or_else(|| Para::after(None, &a, &props));
                    para.find_links(&links);
                    para.set_linked(title, &mut |to| links.element(to, &a), &looks);
                    set_paragraphs(&doc, &mut patch, node, &para.write())?;
                }
                if matches!(arrange, Arrange::As(_)) {
                    forget_place(&doc, &mut patch, node);
                }
            }
            None if target.is_some() || !title.is_empty() => {
                let mut para = Para::after(None, &a, &props);
                para.set_linked(title, &mut |to| links.element(to, &a), &looks);
                added.push_str(&new_shape(&mut next_id, if es { "Título" } else { "Title" }, &format!("<{p}ph type=\"title\"/>"), &para.write()));
            }
            None => {}
        }

        self.keep_links(&links)?;

        // The boxes: those with the same number, then the ones left in order, then new ones.
        let mut pairs: Vec<Option<usize>> = vec![None; filled.len()];
        for same in [true, false] {
            for (i, slot) in slots.iter().enumerate() {
                let fits = |(n, b): &(usize, &TextBox)| {
                    b.table.is_some() == (slot.1 == "tbl") && (!same || b.idx == slot.0) && !pairs.contains(&Some(*n))
                };
                if pairs[i].is_none() {
                    pairs[i] = have.iter().enumerate().find(fits).map(|(n, _)| n);
                }
            }
        }
        let mut last = title_node;
        for (i, paras) in filled.iter().enumerate() {
            let slot = slots.get(i).copied();
            let mine = pairs[i].map(|n| &have[n]);
            if slot.is_some_and(|s| s.1 == "tbl") {
                last = mine.map(|b| b.node).or(last);
                let tbl = mine.and_then(|b| b.table);
                if cells.is_empty() {
                    if let Some(b) = mine {
                        patch.remove(b.node);
                    }
                    continue;
                }
                let raws: Vec<&str> = cells.iter().filter(|c| !c.2).filter_map(|c| c.1.map(|r| r.raw.as_str())).collect();
                let same = tbl.is_some_and(|t| {
                    let have = table::rows(&doc, t);
                    raws.len() == cells.len() && have.len() == raws.len() && have.iter().zip(&raws).all(|(n, r)| doc.src[doc.span(*n)] == **r)
                });
                let hole = holes.get(&template::TABLE).copied().or_else(|| self.holes(&layout).get(&template::TABLE).copied());
                let [left, y, w, h] = hole.unwrap_or([64, 226, 1152, 400]);
                let wide = match mine.filter(|_| target.is_none()) {
                    Some(b) => child(&doc, b.node, "xfrm").and_then(|x| child(&doc, x, "ext")).and_then(|e| doc.plain(e, "cx")?.parse::<i64>().ok()).map_or(w, |v| v / 9525),
                    None => w,
                };
                let rows: Vec<(&Para, Option<&table::Row>)> = cells.iter().map(|c| (&c.0, c.1)).collect();
                let (xml, tall) = table::write(&rows, tbl.map(|t| (&doc, t)), wide, h, &a, &props);
                match (mine, tbl) {
                    (Some(b), Some(t)) => {
                        if !same {
                            patch.replace(doc.span(t), xml);
                        }
                        if let Some(x) = child(&doc, b.node, "xfrm").filter(|_| matches!(arrange, Arrange::As(_)) || !same) {
                            let own = |tag: &str, n: &str, v: i64| child(&doc, x, tag).map_or(v * 9525, |e| {
                                doc.plain(e, n).and_then(|v| v.parse().ok()).filter(|_| !matches!(arrange, Arrange::As(_))).unwrap_or(v * 9525)
                            });
                            patch.replace(doc.span(x), format!("<{p}xfrm><{a}off x=\"{}\" y=\"{}\"/><{a}ext cx=\"{}\" cy=\"{}\"/></{p}xfrm>", own("off", "x", left), own("off", "y", y), own("ext", "cx", w), tall * 9525));
                        }
                    }
                    _ => {
                        next_id += 1;
                        let name = if es { "Tabla" } else { "Table" };
                        added.push_str(&format!("<{p}graphicFrame><{p}nvGraphicFramePr><{p}cNvPr id=\"{next_id}\" name=\"{name} {next_id}\"/><{p}cNvGraphicFramePr><{a}graphicFrameLocks noGrp=\"1\"/></{p}cNvGraphicFramePr><{p}nvPr><{p}ph type=\"tbl\" idx=\"{}\"/></{p}nvPr></{p}nvGraphicFramePr><{p}xfrm><{a}off x=\"{}\" y=\"{}\"/><{a}ext cx=\"{}\" cy=\"{}\"/></{p}xfrm><{a}graphic><{a}graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/table\">{xml}</{a}graphicData></{a}graphic></{p}graphicFrame>", template::TABLE, left * 9525, y * 9525, w * 9525, tall * 9525));
                    }
                }
                continue;
            }
            match mine {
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
                            patch.replace(doc.span(ph), ph_xml(&slot));
                        }
                    }
                    if matches!(arrange, Arrange::As(_)) {
                        forget_place(&doc, &mut patch, b.node);
                    }
                }
                None if paras.is_empty() => {}
                None => {
                    let slot = slot.unwrap_or((1, "body"));
                    added.push_str(&new_shape(&mut next_id, if es { "Texto" } else { "Text" }, &ph_xml(&slot), &paras.concat()));
                }
            }
        }
        for (n, b) in have.iter().enumerate() {
            if !pairs.contains(&Some(n)) {
                patch.remove(b.node);
            }
        }

        // The pictures.
        let places = target.as_ref().map(|(c, n, _)| template::holes(*c, *n, "pic")).unwrap_or_default();
        let rect = |(idx, at): &(u32, [i64; 4])| (*idx, holes.get(idx).copied().unwrap_or(*at));
        let there = pics(&doc, tree);
        let mut kept: Vec<Id> = Vec::new();
        let composition = target.as_ref().map(|t| t.0);
        let spares = pictures.len().saturating_sub(places.len());
        let mut gone = false;
        for (i, (line, above)) in pictures.iter().enumerate() {
            let Some(o) = old.get(&line.id) else { continue };
            let Some(mut pic) = o.pic.clone() else { continue };
            let node = Some(o).filter(|o| o.slide == slide).and_then(|_| there.iter().copied().find(|n| doc.src[doc.span(*n)] == pic.raw && !kept.contains(n)));
            let hole = places.get(i).map(rect);
            let number = node.and_then(|n| placeholder(&doc, n)).map(|p| p.1);
            let orphan = node.is_some() && target.is_some() && number.is_some() && hole.is_none();
            let another = hole.is_some() && number != hole.map(|h| h.0);
            // One left where these go makes room for the others. One moved by hand stays.
            let spare = i.saturating_sub(places.len());
            let spot = template::spare_place(composition, spare, spares);
            let at = node.filter(|_| target.is_some() && hole.is_none()).and_then(|n| shapes::xfrm(&doc, n)).and_then(|x| shapes::read_place(&doc, x, shapes::Space::PAGE));
            let at = at.map(|r| [r.x, r.y, r.w, r.h].map(|v| (v / 9525.0).round() as i64));
            if at.is_some() {
                pic.size = pic.size.or_else(|| self.measure(&pic));
            }
            let fills = |room: [i64; 4]| at.zip(pic.inside(room)).is_some_and(|(r, to)| r.iter().zip(to).all(|(a, b)| (a - b).abs() <= 1));
            let crowds = !fills(spot) && (1..=9).any(|of| (0..of).any(|n| fills(template::spare_place(composition, n, of))));
            let must = node.is_none() || crowds || matches!(arrange, Arrange::As(_)) || (target.is_some() && moves && (hole.is_some() || number.is_some())) || orphan || another;
            if must {
                pic.size = pic.size.or_else(|| self.measure(&pic));
                let spot = match hole {
                    Some((idx, r)) => Spot::Hole(idx, r),
                    None => Spot::Free(spot),
                };
                pic.arrange(spot);
            }
            pic.set_after(Some(*above).filter(|n| *n < lines.len()));
            match node {
                Some(n) => {
                    kept.push(n);
                    if doc.src[doc.span(n)] != pic.raw {
                        patch.replace(doc.span(n), pic.raw);
                    }
                }
                None => {
                    next_id += 1;
                    pic.set_id(next_id);
                    added.push_str(&self.settle(part, pic)?.raw);
                }
            }
        }
        for n in there.iter().filter(|n| !kept.contains(n)) {
            patch.remove(*n);
            gone = true;
        }
        // PowerPoint shows an empty place for the picture that is still to come.
        let empty: Vec<Id> = doc.elements(tree).filter(|&n| doc.local(n) == "sp" && placeholder(&doc, n).is_some_and(|p| p.0 == "pic")).collect();
        let waits = pictures.is_empty() && target.as_ref().is_some_and(|t| matches!(t.0, Composition::Picture | Composition::Photo));
        let hole = places.first().map(|h| h.0);
        for n in &empty {
            if (target.is_some() || !pictures.is_empty()) && !(waits && placeholder(&doc, *n).map(|p| p.1) == hole) {
                patch.remove(*n);
            }
        }
        if let (true, Some(idx)) = (waits, hole) {
            if !empty.iter().any(|&n| placeholder(&doc, n).is_some_and(|p| p.1 == idx)) {
                next_id += 1;
                let name = if es { "Imagen" } else { "Picture" };
                added.push_str(&format!("<{p}sp><{p}nvSpPr><{p}cNvPr id=\"{next_id}\" name=\"{name} {next_id}\"/><{p}cNvSpPr><{a}spLocks noGrp=\"1\"/></{p}cNvSpPr><{p}nvPr><{p}ph type=\"pic\" idx=\"{idx}\"/></{p}nvPr></{p}nvSpPr><{p}spPr/></{p}sp>"));
            }
        }

        if !added.is_empty() {
            // On top of what there is, in the order of the script.
            let last = kept.iter().copied().chain(last).max();
            let after = last.or_else(|| child(&doc, tree, "grpSpPr")).map_or(doc.inner(tree).start, |n| doc.span(n).end);
            patch.replace(after..after, added);
        }
        if !patch.is_empty() {
            let moving = self.moving(part)?;
            let out = patch.finish();
            self.put(part, out)?;
            self.keep_moving(part, moving)?;
        }
        if let (true, Some((_, _, to))) = (moves, &target) {
            self.set_layout(part, to)?;
        }
        if gone {
            self.prune(part)?;
        }
        Ok(())
    }

    /// The layout of a composition, which a deck written before it does not have yet.
    fn composition(&mut self, c: Composition, count: usize, known: &mut Arc<Compositions>, lang: &str) -> Result<(Composition, usize, String)> {
        if let Some(k) = known.iter().find(|(x, n, _)| *x == c && (count == 0 || *n == count)) {
            return Ok(k.clone());
        }
        let boxes = if count == 0 { template::layouts().iter().find(|l| l.composition == c).map_or(1, |l| l.boxes) } else { count };
        let part = self.add_layout(c, boxes, lang)?;
        Arc::make_mut(known).push((c, boxes, part.clone()));
        Ok((c, boxes, part))
    }

    pub(crate) fn set_layout(&mut self, slide: &str, layout: &str) -> Result<()> {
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
            if doc.local(node) == "graphicFrame" {
                // A table does not shrink by itself: its letters are written smaller.
                if (scale - 1.0).abs() > 0.001 {
                    table::shrink(doc, patch, node, scale);
                }
                return Ok(());
            }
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

/// A text or a picture of the slide has a place that its composition did not give it.
fn by_hand(doc: &Doc, tree: Id, boxes: &[TextBox], title: Option<Id>, holes: impl FnOnce() -> HashMap<u32, [i64; 4]>) -> bool {
    let placed = |n: Id| placeholder(doc, n).is_some() && has_place(doc, n);
    if boxes.iter().any(|b| b.placed) || title.is_some_and(|t| has_place(doc, t)) || pics(doc, tree).into_iter().any(placed) {
        return true;
    }
    let mut frames = boxes.iter().filter(|b| b.table.is_some()).peekable();
    if frames.peek().is_none() {
        return false;
    }
    let holes = holes();
    frames.any(|b| frame_moved(doc, b.node, holes.get(&b.idx).copied()))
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
