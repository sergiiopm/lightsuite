//! What moves in a slide: the transition it comes in with, of which three are ours, and the animations
//! of others. Those are never written, only kept pointing to the paragraph they were made for.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::deck::{child, parse, qualified, Deck};
use crate::error::{Error, Result};
use crate::xml::{Doc, Id, Patch};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Passing {
    #[default]
    None,
    Fade,
    Push,
    /// One that only PowerPoint plays.
    Other,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Transition {
    pub kind: Passing,
    /// Where the slides of a push go: `l`, `r`, `u` or `d`.
    pub dir: char,
    /// Milliseconds.
    pub ms: u32,
}

/// How long ours last. A push moves the whole screen and needs a bit more.
const FADE: u32 = 700;
const PUSH: u32 = 700;

const MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const P14: &str = "http://schemas.microsoft.com/office/powerpoint/2010/main";

/// What holds the transition in the slide, and the transition that PowerPoint plays of it.
fn find(doc: &Doc) -> Option<(Id, Id)> {
    doc.elements(doc.root()?).find_map(|n| match doc.local(n) {
        "transition" => Some((n, n)),
        "AlternateContent" => doc.elements(n).find_map(|c| child(doc, c, "transition")).map(|t| (n, t)),
        _ => None,
    })
}

fn on(doc: &Doc, n: Id, name: &str) -> bool {
    doc.plain(n, name).is_some_and(|v| v == "1" || v == "true")
}

pub(crate) fn transition(doc: &Doc) -> Transition {
    let Some((_, t)) = find(doc) else { return Transition::default() };
    let effect = doc.elements(t).find(|&e| !matches!(doc.local(e), "sndAc" | "extLst"));
    let exact = doc.attrs(t).iter().find(|a| a.name.ends_with(":dur")).and_then(|a| doc.attr_value(a).parse().ok());
    let ms = exact.unwrap_or(match doc.plain(t, "spd").as_deref() {
        Some("slow") => 1000,
        Some("med") => 750,
        _ => 500,
    });
    let kind = match effect.map(|e| (doc.local(e), e)) {
        None => Passing::None,
        Some(("fade", e)) if !on(doc, e, "thruBlk") => Passing::Fade,
        Some(("push", _)) => Passing::Push,
        Some(_) => Passing::Other,
    };
    let dir = effect.and_then(|e| doc.plain(e, "dir")).and_then(|d| d.chars().next()).filter(|d| "lrud".contains(*d)).unwrap_or('l');
    Transition { kind, dir, ms }
}

/// Whether something of the slide moves by itself or with a click.
pub(crate) fn animated(doc: &Doc) -> bool {
    doc.descendants(0).any(|n| doc.is_element(n) && doc.local(n) == "cTn" && doc.plain(n, "presetClass").is_some())
}

/// The paragraphs of each shape that some animation is about, as text. Only shapes with an animation are here.
pub(crate) type Moving = BTreeMap<String, Vec<String>>;

fn targets<'a>(doc: &'a Doc) -> impl Iterator<Item = Id> + 'a {
    doc.descendants(0).filter(|&n| doc.is_element(n) && doc.local(n) == "spTgt")
}
fn range(doc: &Doc, target: Id) -> Option<Id> {
    child(doc, target, "txEl").and_then(|t| child(doc, t, "pRg"))
}

fn moving(doc: &Doc) -> Moving {
    let named: BTreeSet<String> = targets(doc).filter_map(|t| doc.plain(t, "spid")).map(|s| s.into_owned()).collect();
    if named.is_empty() {
        return Moving::new();
    }
    let mut out = Moving::new();
    for n in doc.descendants(0).filter(|&n| doc.is_element(n) && doc.local(n) == "cNvPr") {
        let Some(id) = doc.plain(n, "id").filter(|i| named.contains(i.as_ref())) else { continue };
        let shape = doc.parent(doc.parent(n));
        let text = child(doc, shape, "txBody").map(|b| crate::text::plain(doc, b)).unwrap_or_default();
        // The first one, when some have the same number.
        out.entry(id.into_owned()).or_insert_with(|| text.split('\n').map(str::to_string).collect());
    }
    out
}

/// Where each old paragraph is now. Those that did not change are found by their text, and between two of them the
/// ones that did are taken in order, which is also how the text is replaced.
fn follow(old: &[String], new: &[String]) -> Vec<Option<usize>> {
    // Length of the longest run of equal paragraphs from each pair on.
    let mut best = vec![vec![0u32; new.len() + 1]; old.len() + 1];
    for i in (0..old.len()).rev() {
        for j in (0..new.len()).rev() {
            best[i][j] = if old[i] == new[j] { best[i + 1][j + 1] + 1 } else { best[i + 1][j].max(best[i][j + 1]) };
        }
    }
    let mut out = vec![None; old.len()];
    let (mut i, mut j) = (0, 0);
    let mut open = (0, 0);
    let fill = |out: &mut Vec<Option<usize>>, from: (usize, usize), to: (usize, usize)| {
        for (a, b) in (from.0..to.0).zip(from.1..to.1) {
            out[a] = Some(b);
        }
    };
    while i < old.len() && j < new.len() {
        if old[i] == new[j] {
            fill(&mut out, open, (i, j));
            out[i] = Some(j);
            (i, j) = (i + 1, j + 1);
            open = (i, j);
        } else if best[i + 1][j] >= best[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    fill(&mut out, open, (old.len(), new.len()));
    out
}

impl Deck {
    /// What [`Deck::keep_moving`] needs to know before a change of the texts of a slide.
    pub(crate) fn moving(&self, part: &str) -> Result<Moving> {
        let text = self.text(part)?;
        // Most slides have none, and this runs with each letter.
        if !text.contains("spTgt") {
            return Ok(Moving::new());
        }
        Ok(moving(&parse(part, &text)?))
    }

    /// After a change, animations go on with their paragraph. Those of one that is gone, or of a shape that is, go too.
    pub(crate) fn keep_moving(&mut self, part: &str, before: Moving) -> Result<()> {
        if before.is_empty() {
            return Ok(());
        }
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let now = moving(&doc);
        let whole: BTreeSet<String> = before.keys().filter(|id| !now.contains_key(*id)).cloned().collect();
        let maps: BTreeMap<&String, Vec<Option<usize>>> =
            before.iter().filter_map(|(id, old)| Some((id, follow(old, now.get(id)?)))).filter(|(_, m)| m.iter().enumerate().any(|(i, to)| *to != Some(i))).collect();
        if whole.is_empty() && maps.is_empty() {
            return Ok(());
        }
        // First and last paragraph of a range, where they are now. None: nothing of it is left.
        let moved = |doc: &Doc, t: Id| -> Option<Option<(usize, usize)>> {
            let map = maps.get(&doc.plain(t, "spid")?.into_owned())?;
            let r = range(doc, t)?;
            let at = |name: &str| doc.plain(r, name)?.parse::<usize>().ok();
            let (from, to) = (at("st")?, at("end")?);
            let left: Vec<usize> = (from..=to).filter_map(|i| map.get(i).copied().flatten()).collect();
            Some(left.iter().min().copied().zip(left.iter().max().copied()))
        };
        let dead: BTreeSet<Id> = targets(&doc).filter(|&t| moved(&doc, t) == Some(None)).collect();
        // A shape without any animation left is not in the list of those built by paragraphs either.
        let mut empty = whole.clone();
        for id in maps.keys() {
            let mut own = targets(&doc).filter(|&t| doc.plain(t, "spid").as_deref() == Some(id.as_str())).peekable();
            if own.peek().is_some() && own.all(|t| dead.contains(&t)) {
                empty.insert((*id).clone());
            }
        }
        let mut patch = Patch::new(&doc);
        crate::arrange::forget_targets(&doc, &mut patch, |t| dead.contains(&t) || doc.plain(t, "spid").is_some_and(|v| whole.contains(v.as_ref())), &empty);
        let text = if patch.is_empty() { text.clone() } else { patch.finish() };
        let doc = parse(part, &text)?;
        let mut patch = Patch::new(&doc);
        for t in targets(&doc) {
            if let (Some(Some((from, to))), Some(r)) = (moved(&doc, t), range(&doc, t)) {
                patch.set_attr(r, "st", &from.to_string());
                patch.set_attr(r, "end", &to.to_string());
            }
        }
        let out = patch.finish();
        self.put(part, out)
    }

    /// Changes the transition of a slide. One of others stays as it is.
    pub(crate) fn set_transition(&mut self, part: &str, to: Passing) -> Result<()> {
        if to == Passing::Other {
            return Err(Error::Invalid("not a transition of ours".into()));
        }
        let text = self.text(part)?;
        let doc = parse(part, &text)?;
        let now = transition(&doc).kind;
        if now == to || now == Passing::Other {
            return Ok(());
        }
        let root = doc.root().unwrap_or(0);
        let p = qualified(&doc, root).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let found = find(&doc);
        // When it goes on by itself, and its sound, are not ours to lose.
        let mut goes = String::new();
        let mut rest = String::new();
        if let Some((_, t)) = found {
            for name in ["advClick", "advTm"] {
                if let Some(v) = doc.plain(t, name) {
                    goes.push_str(&format!(" {name}=\"{}\"", crate::xml::escape_attr(&v)));
                }
            }
            for e in doc.elements(t).filter(|&e| matches!(doc.local(e), "sndAc" | "extLst")) {
                rest.push_str(&doc.src[doc.span(e)]);
            }
        }
        let write = |spd: &str, more: &str, effect: &str| format!("<{p}transition spd=\"{spd}\"{more}{goes}>{effect}{rest}</{p}transition>");
        let both = |ms: u32, effect: &str| {
            format!(
                "<mc:AlternateContent xmlns:mc=\"{MC}\"><mc:Choice xmlns:p14=\"{P14}\" Requires=\"p14\">{}</mc:Choice><mc:Fallback>{}</mc:Fallback></mc:AlternateContent>",
                write("med", &format!(" p14:dur=\"{ms}\""), effect),
                write("med", "", effect)
            )
        };
        let xml = match to {
            Passing::Fade => both(FADE, &format!("<{p}fade/>")),
            Passing::Push => both(PUSH, &format!("<{p}push/>")),
            _ if goes.is_empty() && rest.is_empty() => String::new(),
            _ => write("med", "", ""),
        };
        let mut patch = Patch::new(&doc);
        match found {
            Some((holder, _)) if xml.is_empty() => patch.remove(holder),
            Some((holder, _)) => patch.replace(doc.span(holder), xml),
            None => {
                let after = child(&doc, root, "clrMapOvr").or_else(|| child(&doc, root, "cSld"));
                let after = after.map(|n| doc.span(n).end).ok_or_else(|| Error::Invalid("not a slide".into()))?;
                patch.replace(after..after, xml);
            }
        }
        let out = patch.finish();
        self.put(part, out)
    }

    /// The transition of a slide, for the one written after it.
    pub(crate) fn passing(&self, part: &str) -> Passing {
        let read = || -> Result<Passing> { Ok(transition(&parse(part, &self.text(part)?)?).kind) };
        read().ok().filter(|k| *k != Passing::Other).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(old: &str, new: &str) -> Vec<Option<usize>> {
        let split = |t: &str| t.split(' ').filter(|w| !w.is_empty()).map(str::to_string).collect::<Vec<_>>();
        follow(&split(old), &split(new))
    }

    #[test]
    fn paragraphs_are_followed() {
        assert_eq!(at("a b c", "a b c"), [Some(0), Some(1), Some(2)]);
        assert_eq!(at("a b c", "a x b c"), [Some(0), Some(2), Some(3)]);
        assert_eq!(at("a b c", "b c"), [None, Some(0), Some(1)]);
        assert_eq!(at("a b c", "a B c"), [Some(0), Some(1), Some(2)]);
        assert_eq!(at("a b c", "x a B c y"), [Some(1), Some(2), Some(3)]);
        assert_eq!(at("a b c", "c a b"), [Some(1), Some(2), None]);
        assert_eq!(at("a b c", ""), [None, None, None]);
    }

    #[test]
    fn transitions_are_read() {
        let read = |inner: &str| {
            let src = format!("<p:sld xmlns:p=\"p\" xmlns:mc=\"{MC}\" xmlns:p14=\"{P14}\"><p:cSld/>{inner}</p:sld>");
            let t = transition(&Doc::parse(&src).unwrap());
            (t.kind, t.dir, t.ms)
        };
        assert_eq!(read("").0, Passing::None);
        assert_eq!(read("<p:transition advTm=\"3000\"/>").0, Passing::None);
        assert_eq!(read("<p:transition spd=\"med\"><p:fade/></p:transition>"), (Passing::Fade, 'l', 750));
        assert_eq!(read("<p:transition><p:fade thruBlk=\"1\"/></p:transition>").0, Passing::Other);
        assert_eq!(read("<p:transition spd=\"slow\"><p:push dir=\"u\"/></p:transition>"), (Passing::Push, 'u', 1000));
        // The one of today, and not the one for old versions.
        let ferris = "<mc:AlternateContent><mc:Choice Requires=\"p14\"><p:transition p14:dur=\"1500\"><p14:ferris/></p:transition></mc:Choice><mc:Fallback><p:transition><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>";
        assert_eq!((read(ferris).0, read(ferris).2), (Passing::Other, 1500));
    }
}
