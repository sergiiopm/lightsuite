//! The comments of others, to be read: the old ones and the ones of today, with their answers. Nothing here writes.

use std::collections::HashMap;

use serde::Serialize;

use crate::deck::{child, parse, Deck};
use crate::error::Result;
use crate::shapes::{self, ShapeKey};
use crate::xml::{Doc, Id};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Remark {
    pub author: String,
    /// As the file says it. The old ones are in the time of who wrote them, and those of today end in `Z`.
    pub when: String,
    pub text: String,
    /// Marked as solved.
    pub done: bool,
    /// What it is about, when it is a shape that is still there.
    pub shape: Option<ShapeKey>,
    /// Where it is on the slide, in EMU.
    pub at: Option<[f64; 2]>,
    pub answers: Vec<Remark>,
}

/// The old ones count in 576 parts of an inch.
const OLD_UNIT: f64 = 914_400.0 / 576.0;

type Authors = HashMap<String, String>;

fn point(doc: &Doc, of: Id) -> Option<[f64; 2]> {
    let pos = child(doc, of, "pos")?;
    Some([doc.plain(pos, "x")?.parse().ok()?, doc.plain(pos, "y")?.parse().ok()?])
}

fn old(doc: &Doc, authors: &Authors) -> Vec<Remark> {
    let mut out: Vec<Remark> = Vec::new();
    // By author and number, which is how an answer names what it answers.
    let mut known: HashMap<(String, String), usize> = HashMap::new();
    for cm in doc.elements(doc.root().unwrap_or(0)).filter(|&n| doc.local(n) == "cm") {
        let said = |name: &str| doc.plain(cm, name).unwrap_or_default().into_owned();
        let author = said("authorId");
        let remark = Remark {
            author: authors.get(&author).cloned().unwrap_or_default(),
            when: said("dt"),
            text: child(doc, cm, "text").map(|t| doc.text_of(t).into_owned()).unwrap_or_default(),
            done: false,
            shape: None,
            at: point(doc, cm).map(|p| p.map(|v| v * OLD_UNIT)),
            answers: Vec::new(),
        };
        let above = doc.descendants(cm).find(|&n| doc.is_element(n) && doc.local(n) == "parentCm");
        let above = above.and_then(|p| Some((doc.plain(p, "authorId")?.into_owned(), doc.plain(p, "idx")?.into_owned())));
        let own = (author, said("idx"));
        match above.and_then(|p| known.get(&p).copied()) {
            Some(first) => {
                known.insert(own, first);
                out[first].answers.push(remark);
            }
            None => {
                known.insert(own, out.len());
                out.push(remark);
            }
        }
    }
    out
}

fn modern(doc: &Doc, authors: &Authors, slide: &Doc) -> Vec<Remark> {
    let read = |n: Id| {
        let said = |name: &str| doc.plain(n, name).unwrap_or_default().into_owned();
        let mut when = said("created");
        // It is of everybody, although many files do not say so.
        if !when.is_empty() && !when.ends_with('Z') && !when.get(10..).is_some_and(|t| t.contains(['+', '-'])) {
            when.push('Z');
        }
        Remark {
            author: authors.get(&said("authorId").to_lowercase()).cloned().unwrap_or_default(),
            when,
            text: child(doc, n, "txBody").map(|b| crate::text::plain(doc, b)).unwrap_or_default(),
            done: matches!(said("status").as_str(), "resolved" | "closed"),
            shape: None,
            at: None,
            answers: Vec::new(),
        }
    };
    let there = shapes::list(&[slide]);
    let mut out = Vec::new();
    for cm in doc.elements(doc.root().unwrap_or(0)).filter(|&n| doc.local(n) == "cm") {
        let mut remark = read(cm);
        let anchors = doc.elements(cm).filter(|&e| !matches!(doc.local(e), "txBody" | "replyLst" | "extLst" | "pos"));
        let named = anchors.flat_map(|e| doc.descendants(e)).filter(|&e| doc.is_element(e) && doc.local(e) == "spMk").last();
        let id = named.and_then(|e| doc.plain(e, "id")?.parse::<u32>().ok());
        remark.shape = id.and_then(|id| there.iter().find(|s| s.id == id)).map(|s| s.key());
        remark.at = point(doc, cm).filter(|_| remark.shape.is_none());
        if let Some(list) = child(doc, cm, "replyLst") {
            remark.answers = doc.elements(list).filter(|&r| doc.local(r) == "reply").map(read).collect();
        }
        out.push(remark);
    }
    out
}

impl Deck {
    /// Who writes, by the number that the comments of both kinds give them.
    fn authors(&self) -> Authors {
        let mut out = Authors::new();
        for kind in ["commentAuthors", "authors"] {
            let Some(part) = self.related(&self.main, kind) else { continue };
            let Ok(text) = self.text(&part) else { continue };
            let Ok(doc) = parse(&part, &text) else { continue };
            for a in doc.elements(doc.root().unwrap_or(0)) {
                if let (Some(id), Some(name)) = (doc.plain(a, "id"), doc.plain(a, "name")) {
                    out.insert(id.to_lowercase(), name.into_owned());
                }
            }
        }
        out
    }

    fn remarks_of(&self, slide: &str, comments: &str, authors: &Authors) -> Result<Vec<Remark>> {
        let text = self.text(comments)?;
        let doc = parse(comments, &text)?;
        // Those of today say when they were made with another word.
        if !doc.elements(doc.root().unwrap_or(0)).any(|n| doc.plain(n, "created").is_some()) {
            return Ok(old(&doc, authors));
        }
        let slide_text = self.text(slide).unwrap_or_else(|_| "<none/>".into());
        let slide_doc = parse(slide, &slide_text)?;
        Ok(modern(&doc, authors, &slide_doc))
    }

    /// The comments of each slide that has any. Those that cannot be read are passed over.
    pub fn remarks(&self) -> Result<Vec<(u32, Vec<Remark>)>> {
        let mut out = Vec::new();
        let mut authors = None;
        for (id, part) in self.slide_ids()? {
            let Some(comments) = self.related(&part, "comments") else { continue };
            let authors = authors.get_or_insert_with(|| self.authors());
            let found = self.remarks_of(&part, &comments, authors).unwrap_or_default();
            if !found.is_empty() {
                out.push((id, found));
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn deck(name: &str) -> Deck {
        let file = format!("{}/tests/fixtures/{name}.pptx", env!("CARGO_MANIFEST_DIR"));
        Deck::open(std::fs::read(file).unwrap()).unwrap()
    }

    #[test]
    fn the_old_ones_have_their_answers() {
        let all = deck("08-structure").remarks().unwrap();
        assert_eq!(all.len(), 2);
        let [first] = &all[0].1[..] else { panic!("not one") };
        assert_eq!((first.text.as_str(), first.author.as_str()), ("Check slide 2", "Reviewer"));
        assert_eq!(first.at, Some([152_400.0, 152_400.0]));
        assert_eq!(first.answers.iter().map(|a| (a.text.as_str(), a.author.as_str())).collect::<Vec<_>>(), [("Done", "Author")]);
    }

    #[test]
    fn the_ones_of_today_too() {
        let all = deck("11-modern-comments").remarks().unwrap();
        let [(256, remarks)] = &all[..] else { panic!("not one slide") };
        assert_eq!((remarks[0].text.as_str(), remarks[0].when.as_str()), ("Check this", "2026-01-01T00:00:00Z"));
        assert_eq!(remarks[0].answers[0].text, "Done");
    }

    #[test]
    fn a_shape_is_named_while_it_is_there() {
        let slide = "<p:sld xmlns:p=\"p\"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id=\"4\" name=\"x\"/></p:nvSpPr></p:sp></p:spTree></p:cSld></p:sld>";
        let read = |id: u32| {
            let src = format!("<c:cmLst xmlns:c=\"c\" xmlns:ac=\"ac\"><c:cm id=\"1\" status=\"resolved\"><ac:deMkLst><ac:spMk id=\"{id}\"/></ac:deMkLst></c:cm></c:cmLst>");
            modern(&Doc::parse(&src).unwrap(), &Authors::new(), &Doc::parse(slide).unwrap()).remove(0)
        };
        assert_eq!(read(4).shape, Some(ShapeKey { id: 4, nth: 0 }));
        assert!(read(4).done);
        assert_eq!(read(5).shape, None);
    }
}
