//! A deck as a script: title, lines and notes of each slide, read from decks
//! made by anybody. Placeholders say what they are; loose boxes are read by
//! place and size. Every line remembers its paragraph, to type back into it.

use crate::deck::{child, parse, path, Deck};
use serde::Serialize;

use crate::error::{Error, Result};
use crate::lines::Thing;
use crate::package::resolve_target;
use crate::shapes::{self, Place, Shape, ShapeKey};
use crate::text;
use crate::xml::{Doc, Id};

#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub text: String,
    pub level: usize,
    /// Shape and paragraph, or nothing when the text cannot be typed back.
    pub from: Option<(ShapeKey, usize)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    Good,
    Acceptable,
    Poor,
}

#[derive(Debug, Clone)]
pub struct Script {
    pub title: Option<Line>,
    /// The title with a line for each of its paragraphs.
    pub heading: Vec<Line>,
    pub lines: Vec<Line>,
    /// Pictures, charts, tables and other things that are not text.
    pub things: Vec<Item>,
    /// Short texts of a drawing, which are not lines.
    pub labels: usize,
    pub notes: String,
    pub verdict: Verdict,
    pub why: Vec<String>,
}

/// Something that is not text, and what it is in words.
#[derive(Debug, Clone)]
pub struct Item {
    pub thing: Option<Thing>,
    pub says: String,
}

/// A line to read beside a slide of others, and the paragraph it is. The text of a diagram has no shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReadLine {
    #[serde(flatten)]
    pub shape: Option<ShapeKey>,
    pub para: usize,
    pub level: usize,
    pub text: String,
}

/// What is read beside a slide of others.
#[derive(Debug, Clone, Serialize)]
pub struct Read {
    pub verdict: Verdict,
    pub title: Vec<ReadLine>,
    pub lines: Vec<ReadLine>,
    pub things: Vec<Thing>,
    pub labels: usize,
}

/// Text of one shape, on its way to the script.
#[derive(Clone)]
struct Block {
    lines: Vec<Line>,
    place: Place,
    size: f64,
    placeholder: bool,
    grouped: bool,
}

impl Block {
    fn chars(&self) -> usize {
        self.lines.iter().map(|l| l.text.chars().count()).sum()
    }
    fn range(&self, down: bool) -> (f64, f64) {
        let p = &self.place;
        if down {
            (p.y, p.y + p.h)
        } else {
            (p.x, p.x + p.w)
        }
    }
}

/// Short texts that belong to a drawing, not to an argument.
const LABEL: usize = 40;

impl Deck {
    pub fn script(&self, index: usize) -> Result<Script> {
        let slide = self.slides()?.into_iter().nth(index).ok_or_else(|| Error::Invalid("no such slide".into()))?;
        let (width, height) = self.size()?;
        let (width, height) = (width as f64, height as f64);
        let mut parts = self.chain(&slide);
        parts.push(self.main.clone());
        let texts = parts.iter().map(|p| self.text(p)).collect::<Result<Vec<_>>>()?;
        let docs = parts.iter().zip(&texts).map(|(p, t)| parse(p, t)).collect::<Result<Vec<_>>>()?;
        let (main, chain) = docs.split_last().unwrap_or((&docs[0], &docs[..]));
        let chain: Vec<&Doc> = chain.iter().collect();
        let doc = chain[0];

        let mut why = Vec::new();
        let mut things: Vec<Item> = Vec::new();
        let mut labels_out = 0;
        let mut title: Option<Block> = None;
        let mut blocks: Vec<Block> = Vec::new();
        let (mut arrows, mut unseen, mut diagrams, mut big) = (0, 0, 0, false);
        for s in shapes::list(&chain) {
            let Some(&node) = shapes::copies(doc, s.key()).first() else { continue };
            let role = s.placeholder.as_ref().map(|p| p.0.as_str());
            if hidden(doc, node) || matches!(role, Some("dt" | "ftr" | "sldNum" | "hdr")) {
                continue;
            }
            let on_slide = s.place.is_none_or(|p| p.x < width && p.y < height && p.x + p.w > 0.0 && p.y + p.h > 0.0);
            let thing = |says: String| Item { thing: Some(Thing { id: s.id, nth: s.nth, kind: s.kind.clone(), name: s.name.clone() }), says };
            let area = s.place.map_or(0.0, |p| p.w * p.h) / (width * height);
            match s.kind.as_str() {
                "cxnSp" => arrows += 1,
                "grpSp" => {}
                "sp" => {
                    let lines = lines_of(doc, node, &s);
                    if lines.is_empty() {
                        continue;
                    }
                    if !on_slide {
                        unseen += 1;
                        continue;
                    }
                    let place = s.place.or_else(|| shapes::placeless(width, height));
                    let Some(place) = place else { continue };
                    let block = Block { lines, place, size: size(&chain, main, node), placeholder: role.is_some(), grouped: s.depth > 0 };
                    if matches!(role, Some("title" | "ctrTitle")) && title.is_none() {
                        title = Some(block);
                    } else {
                        blocks.push(block);
                    }
                }
                _ if !on_slide => {}
                "diagram" => {
                    let inside = self.diagram_text(&slide, doc, node);
                    things.push(thing(format!("diagram of {} texts", inside.len())));
                    diagrams += 1;
                    if let (Some(place), false) = (s.place, inside.is_empty()) {
                        let lines = inside.into_iter().map(|text| Line { text, level: 0, from: None }).collect();
                        blocks.push(Block { lines, place, size: 0.0, placeholder: true, grouped: false });
                    }
                }
                "table" => {
                    let rows = doc.descendants(node).filter(|&r| doc.is_element(r) && doc.local(r) == "tr").count();
                    things.push(thing(format!("table of {rows} rows")));
                    big = true;
                }
                "pic" => {
                    // Logos and ornaments say nothing in a script.
                    if area >= 0.02 {
                        things.push(thing(format!("picture {}", s.name)));
                        big |= area >= 0.15;
                    }
                }
                other => {
                    things.push(thing(format!("{other} {}", s.name)));
                    big = true;
                }
            }
        }

        // A drawing: many short texts, joined or grouped. Its labels are not lines.
        let label = |b: &Block| !b.placeholder && b.chars() <= LABEL;
        let labels = blocks.iter().filter(|b| label(b)).count();
        let grouped = blocks.iter().filter(|b| label(b) && b.grouped).count();
        let drawing = labels >= 5 && (arrows >= 2 || grouped * 2 >= labels);

        if title.is_none() {
            match guess(&blocks, height, drawing, index == 0) {
                Some(i) => {
                    let mut b = blocks.remove(i);
                    // The rest of a box whose first line is the title stays a box.
                    if b.lines.len() > 1 {
                        let rest = b.lines.split_off(1);
                        blocks.insert(i, Block { lines: rest, ..b.clone() });
                    }
                    title = Some(b);
                    why.push("title guessed by size and place".into());
                }
                None => why.push("no title".into()),
            }
        }
        if drawing {
            let n = blocks.len();
            blocks.retain(|b| !label(b));
            labels_out = n - blocks.len();
            things.push(Item { thing: None, says: format!("drawing with {labels_out} labels") });
            why.push(format!("drawing with {labels_out} labels left out of the lines"));
        }

        let loose = blocks.iter().filter(|b| !b.placeholder).count();
        let mut doubts = 0;
        let mut order = Vec::new();
        read(blocks, &mut order, &mut doubts);
        let mut lines: Vec<Line> = Vec::new();
        for (i, b) in order.iter().enumerate() {
            // A short box over a smaller one is its heading.
            let under = |a: &Block, b: &Block| {
                let same = a.place.x < b.place.x + b.place.w && b.place.x < a.place.x + a.place.w;
                a.lines.len() == 1 && same && a.size >= b.size * 1.15 && b.size > 0.0 && b.place.y > a.place.y
            };
            let shift = usize::from(i > 0 && !b.placeholder && under(&order[i - 1], b));
            lines.extend(b.lines.iter().cloned().map(|l| Line { level: l.level + shift, ..l }));
        }

        // Some lists start at the second level.
        let least = lines.iter().map(|l| l.level).min().unwrap_or(0);
        lines.iter_mut().for_each(|l| l.level -= least);

        if loose >= 3 {
            why.push(format!("{loose} loose texts"));
        }
        if doubts > 0 {
            why.push(format!("reading order in doubt in {doubts} places"));
        }
        if unseen > 0 {
            why.push(format!("{unseen} texts outside the slide left out"));
        }
        if diagrams > 0 {
            why.push("the text of a diagram can be read, not typed".into());
        }
        let bare = title.is_none() && lines.is_empty();
        if bare && !things.is_empty() {
            why.push("nothing to read: all is in pictures or drawings".into());
        }
        let short = lines.iter().filter(|l| l.text.chars().count() <= 12).count();
        let crumbs = loose >= 6 && short * 2 > lines.len();
        if crumbs {
            why.push("most lines are crumbs of a drawing".into());
        }
        let no_title = title.is_none();
        let verdict = if bare || crumbs || loose >= 10 || (doubts >= 2 && loose >= 6) || (no_title && (loose >= 4 || drawing)) {
            Verdict::Poor
        } else if no_title
            || drawing
            || doubts > 0
            || loose >= 4
            || diagrams > 0
            || (lines.is_empty() && !big && index > 0 && !things.is_empty())
        {
            Verdict::Acceptable
        } else {
            Verdict::Good
        };
        let heading = title.as_ref().map(|b| b.lines.clone()).unwrap_or_default();
        let title = title.map(|b| {
            let text = b.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join(" ");
            Line { text, level: 0, from: b.lines[0].from.filter(|_| b.lines.len() == 1) }
        });
        Ok(Script { title, heading, lines, things, labels: labels_out, notes: self.notes(&slide)?, verdict, why })
    }

    /// The title (0) or a line (from 1) of a script.
    pub fn script_line(&self, index: usize, n: usize) -> Result<Line> {
        let s = self.script(index)?;
        let found = if n == 0 { s.title } else { s.lines.into_iter().nth(n - 1) };
        found.ok_or_else(|| Error::Invalid(format!("no line {n} in the script of slide {}", index + 1)))
    }

    /// Types a line of the script back into the paragraph it came from.
    pub fn type_line(&mut self, index: usize, line: &Line, new: &str) -> Result<()> {
        self.retype(index, line, |lines, i| lines[i] = new.replace('\n', "\u{b}"))
    }

    /// A new line under another, in the same shape and with its looks.
    pub fn add_line(&mut self, index: usize, after: &Line, new: &str) -> Result<()> {
        self.retype(index, after, |lines, i| lines.insert(i + 1, new.replace('\n', "\u{b}")))
    }

    fn retype(&mut self, index: usize, line: &Line, change: impl FnOnce(&mut Vec<String>, usize)) -> Result<()> {
        let (key, paragraph) = line.from.ok_or_else(|| Error::Invalid("this text cannot be typed back".into()))?;
        let shape = self.shapes(index)?.into_iter().find(|s| s.key() == key);
        let old = shape.and_then(|s| s.text).ok_or_else(|| Error::Invalid("the shape has no text".into()))?;
        let mut lines: Vec<String> = old.split('\n').map(str::to_string).collect();
        if paragraph >= lines.len() {
            return Err(Error::Invalid("the line is gone".into()));
        }
        change(&mut lines, paragraph);
        self.set_text(index, key, &lines.join("\n"))
    }

    pub(crate) fn notes(&self, slide: &str) -> Result<String> {
        let Some(part) = self.related(slide, "notesSlide") else { return Ok(String::new()) };
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let body = doc
            .descendants(0)
            .find(|&n| doc.is_element(n) && doc.local(n) == "sp" && shapes::placeholder(&doc, n).is_some_and(|p| p.0 == "body"));
        Ok(body.and_then(|b| child(&doc, b, "txBody")).map(|b| text::plain(&doc, b).trim().to_string()).unwrap_or_default())
    }

    /// Texts of a SmartArt, in the order of its data.
    fn diagram_text(&self, slide: &str, doc: &Doc, frame: Id) -> Vec<String> {
        let ids = doc.descendants(frame).find(|&n| doc.is_element(n) && doc.local(n) == "relIds");
        let rel = ids.and_then(|n| doc.attr(n, crate::ns::Ns::R, "dm"));
        let part = rel.and_then(|r| self.rels(slide).into_iter().find(|x| x.id == r)).map(|r| resolve_target(slide, &r.target));
        let Some(text) = part.as_ref().and_then(|p| self.text(p).ok()) else { return Vec::new() };
        let Ok(data) = parse("diagram", &text) else { return Vec::new() };
        let points = data.descendants(0).filter(|&n| data.is_element(n) && data.local(n) == "pt");
        let texts = points.filter_map(|p| child(&data, p, "t")).map(|t| text::plain(&data, t).replace(['\n', '\u{b}'], " "));
        texts.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect()
    }
}

fn hidden(doc: &Doc, node: Id) -> bool {
    let nv = doc.elements(node).find(|&c| doc.local(c).starts_with("nv")).and_then(|n| child(doc, n, "cNvPr"));
    nv.and_then(|n| doc.plain(n, "hidden")).is_some_and(|v| v == "1" || v == "true")
}

fn lines_of(doc: &Doc, node: Id, s: &Shape) -> Vec<Line> {
    let Some(body) = child(doc, node, "txBody") else { return Vec::new() };
    let paragraphs = doc.elements(body).filter(|&p| doc.local(p) == "p");
    let plain = text::plain(doc, body);
    let levels = paragraphs.map(|p| child(doc, p, "pPr").and_then(|p| doc.plain(p, "lvl")?.parse().ok()).unwrap_or(0));
    let lines = plain.split('\n').zip(levels).enumerate().map(|(i, (t, level))| Line {
        text: t.replace(['\u{b}', '\u{a0}'], " ").split_whitespace().collect::<Vec<_>>().join(" "),
        level,
        from: Some((s.key(), i)),
    });
    lines.filter(|l| l.text.chars().any(|c| c.is_alphanumeric())).collect()
}

/// Largest size of the text in a shape, in points.
fn size(chain: &[&Doc], main: &Doc, node: Id) -> f64 {
    let doc = chain[0];
    let Some(body) = child(doc, node, "txBody") else { return 0.0 };
    let get = |d: &Doc, n: Option<Id>| n.and_then(|n| d.plain(n, "sz")?.parse::<f64>().ok()).map(|v| v / 100.0);
    let runs = doc.descendants(body).filter(|&r| doc.is_element(r) && matches!(doc.local(r), "r" | "fld"));
    let own: Vec<Option<f64>> = runs.map(|r| get(doc, child(doc, r, "rPr"))).collect();
    let level = |d: &Doc, list: Option<Id>| list.and_then(|l| get(d, path(d, l, &["lvl1pPr", "defRPr"])));
    let base = || {
        let lineage = shapes::lineage(chain, node);
        let near = lineage.iter().find_map(|&(i, n)| level(chain[i], path(chain[i], n, &["txBody", "lstStyle"])));
        let style = match shapes::placeholder(doc, node).as_ref().map(|p| p.0.as_str()) {
            Some("title" | "ctrTitle") => Some("titleStyle"),
            Some(_) => Some("bodyStyle"),
            None => None,
        };
        let far = || match style {
            Some(s) => chain.get(2).and_then(|m| level(m, path(m, m.root()?, &["txStyles", s]))),
            None => level(main, main.root().and_then(|r| child(main, r, "defaultTextStyle"))),
        };
        near.or_else(far).unwrap_or(18.0)
    };
    let largest = own.iter().flatten().copied().fold(0.0, f64::max);
    if own.iter().any(Option::is_none) {
        largest.max(base())
    } else {
        largest
    }
}

/// The box that looks like a title: at the top, larger than the rest, short.
/// On a cover it can be anywhere, if it is clearly the largest.
fn guess(blocks: &[Block], height: f64, drawing: bool, cover: bool) -> Option<usize> {
    let fits = |b: &Block| b.lines[0].text.chars().count() <= 120 && b.lines[0].from.is_some() && b.lines.len() <= 3;
    let largest = blocks.iter().map(|b| b.size).fold(0.0, f64::max);
    let top = blocks.iter().map(|b| b.place.y).fold(f64::MAX, f64::min);
    let found = (0..blocks.len()).filter(|&i| {
        let b = &blocks[i];
        let first = b.place.y <= top + height * 0.05;
        fits(b)
            && b.size >= largest * 0.95
            && (b.place.y + b.place.h / 2.0 < height * 0.3 || (blocks.len() <= 3 && !drawing))
            && (first || b.size >= 24.0)
    });
    let top = found.min_by(|&a, &b| blocks[a].place.y.total_cmp(&blocks[b].place.y));
    let alone = blocks.iter().filter(|b| b.size * 1.2 > largest).count() == 1;
    top.or_else(|| (0..blocks.len()).find(|&i| cover && alone && blocks[i].size == largest && blocks[i].lines[0].from.is_some()))
}

/// Reads boxes by cutting the slide at its widest empty band, across or down,
/// and then each half: what is near belongs together. When both bands are
/// about as wide the order is a guess, and it is counted.
fn read(mut blocks: Vec<Block>, out: &mut Vec<Block>, doubts: &mut usize) {
    if blocks.len() < 2 {
        out.append(&mut blocks);
        return;
    }
    let rows = widest(&blocks, true);
    let columns = widest(&blocks, false);
    let (down, at) = match (rows, columns) {
        (Some(r), Some(c)) => {
            let ratio = r.0 / c.0.max(1.0);
            if (0.67..1.5).contains(&ratio) {
                *doubts += 1;
            }
            if ratio >= 1.0 {
                (true, r.1)
            } else {
                (false, c.1)
            }
        }
        (Some(r), None) => (true, r.1),
        (None, Some(c)) => (false, c.1),
        (None, None) => {
            // Boxes over boxes: from top to bottom, then left to right.
            *doubts += 1;
            blocks.sort_by(|a, b| a.place.y.total_cmp(&b.place.y).then(a.place.x.total_cmp(&b.place.x)));
            out.append(&mut blocks);
            return;
        }
    };
    let (first, second) = blocks.into_iter().partition(|b| {
        let (from, to) = b.range(down);
        (from + to) / 2.0 < at
    });
    read(first, out, doubts);
    read(second, out, doubts);
}

/// Widest empty band between boxes and its middle. Boxes may overlap a little.
fn widest(blocks: &[Block], down: bool) -> Option<(f64, f64)> {
    let mut spans: Vec<(f64, f64)> = blocks.iter().map(|b| b.range(down)).collect();
    spans.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut end = spans[0].1;
    let mut best: Option<(f64, f64)> = None;
    for &(from, to) in &spans[1..] {
        let slack = (to - from).min(end - spans[0].0) * 0.1;
        let gap = from - end;
        if gap > -slack && best.is_none_or(|b| gap.max(1.0) > b.0) {
            best = Some((gap.max(1.0), from - gap / 2.0));
        }
        end = end.max(to);
    }
    best
}
