//! Every text of a slide with its place, for what looks at words: finding, replacing and spelling.

use serde::{Deserialize, Serialize};

use crate::deck::{a_prefix, parse, Deck};
use crate::error::{Error, Result};
use crate::ns::Ns;
use crate::para::Para;
use crate::shapes::{self, ShapeKey};
use crate::xml::{Doc, Id};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Title,
    /// A line of the script.
    Line,
    Notes,
    /// Only on the slide.
    Other,
}

/// One paragraph. Distances are in UTF-16 units, as the page counts them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TextAt {
    pub id: u32,
    pub nth: usize,
    /// Which one of the shape.
    pub para: usize,
    pub role: Role,
    /// The line of the script, and where in it this starts.
    pub line: Option<u32>,
    pub at: usize,
    pub text: String,
}

/// Other letters for some of a paragraph.
#[derive(Debug, Clone, Deserialize)]
pub struct Rewrite {
    pub slide: u32,
    #[serde(default)]
    pub id: u32,
    #[serde(default)]
    pub nth: usize,
    #[serde(default)]
    pub notes: bool,
    pub para: usize,
    pub from: usize,
    pub to: usize,
    pub with: String,
}

pub(crate) fn wide(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The paragraphs of a shape, those of its cells too.
pub(crate) fn paragraphs(doc: &Doc, shape: Id) -> Vec<Id> {
    if doc.local(shape) == "grpSp" {
        return Vec::new();
    }
    doc.descendants(shape).filter(|&p| doc.is(p, Ns::A, "p")).collect()
}

impl Deck {
    /// `lines`: the script of the slide, by the paragraph or the row that says each.
    pub(crate) fn texts(&self, part: &str, lines: &[u32]) -> Result<Vec<TextAt>> {
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let a = a_prefix(&doc);
        let mut out = Vec::new();
        let (title, script) = crate::lines::places(&doc, lines)?;
        let mut seen: std::collections::HashMap<u32, usize> = Default::default();
        for s in shapes::list(&[&doc]) {
            let nth = seen.entry(s.id).or_default();
            let key = ShapeKey { id: s.id, nth: *nth };
            *nth += 1;
            let Some(&node) = shapes::copies(&doc, key).first() else { continue };
            let mut before = 0;
            let mut row = None;
            for (para, p) in paragraphs(&doc, node).into_iter().enumerate() {
                let text = Para::read(&doc, p, &a).text();
                // A row of a table is a line, with its cells one after another.
                let of = script.iter().find(|(n, _)| *n == p || doc.span(*n).contains(&doc.span(p).start));
                let role = if Some(node) == title { Role::Title } else if of.is_some() { Role::Line } else { Role::Other };
                if role != Role::Title && row != of.map(|o| o.0) {
                    before = 0;
                    row = of.map(|o| o.0);
                }
                let length = wide(&text) + 1;
                if !text.is_empty() {
                    out.push(TextAt { id: key.id, nth: key.nth, para, role, line: of.map(|o| o.1), at: before, text });
                }
                before += length;
            }
        }
        for (para, text) in self.notes(part).unwrap_or_default().split('\n').enumerate().filter(|t| !t.1.is_empty()) {
            out.push(TextAt { id: 0, nth: 0, para, role: Role::Notes, line: None, at: 0, text: text.into() });
        }
        let mut before = 0;
        for t in out.iter_mut().filter(|t| t.role == Role::Notes) {
            t.at = before;
            before += wide(&t.text) + 1;
        }
        Ok(out)
    }

    /// The rewrites of one slide. Says whether a paragraph was left without letters.
    pub(crate) fn rewrite(&mut self, index: usize, part: &str, all: &[&Rewrite]) -> Result<bool> {
        let bad = || Error::Invalid("that text is not there any more".into());
        let mut emptied = false;
        let mut keys: Vec<ShapeKey> = Vec::new();
        for r in all.iter().filter(|r| !r.notes) {
            let key = ShapeKey { id: r.id, nth: r.nth };
            if !keys.contains(&key) {
                keys.push(key);
            }
        }
        let moving = self.moving(part)?;
        for key in keys {
            self.edit_shape(index, key, |doc, patch, node| {
                let a = a_prefix(doc);
                for (n, p) in paragraphs(doc, node).into_iter().enumerate() {
                    let mut mine: Vec<&&Rewrite> = all.iter().filter(|r| !r.notes && r.id == key.id && r.nth == key.nth && r.para == n).collect();
                    if mine.is_empty() {
                        continue;
                    }
                    mine.sort_by_key(|r| std::cmp::Reverse(r.from));
                    let mut para = Para::read(doc, p, &a);
                    for r in mine {
                        para.splice(r.from, r.to, &r.with).ok_or_else(bad)?;
                    }
                    emptied |= para.is_empty();
                    patch.replace(doc.span(p), para.write());
                }
                Ok(())
            })?;
        }
        self.keep_moving(part, moving)?;
        let mut notes: Vec<&&Rewrite> = all.iter().filter(|r| r.notes).collect();
        if !notes.is_empty() {
            notes.sort_by_key(|r| std::cmp::Reverse((r.para, r.from)));
            let mut lines: Vec<Vec<u16>> = self.notes(part)?.split('\n').map(|l| l.encode_utf16().collect()).collect();
            for r in notes {
                let line = lines.get_mut(r.para).filter(|l| r.from <= r.to && r.to <= l.len()).ok_or_else(bad)?;
                line.splice(r.from..r.to, r.with.encode_utf16());
            }
            let text: Vec<String> = lines.iter().map(|l| String::from_utf16_lossy(l)).collect();
            self.set_notes(part, &text.join("\n"))?;
        }
        Ok(emptied)
    }
}
