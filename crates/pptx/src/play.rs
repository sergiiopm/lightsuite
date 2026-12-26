//! What a slide does while it is presented: its videos and sounds, and what comes and goes with each click. It is
//! only read. PowerPoint keeps all of it as a tree of times (ECMA-376 Part 1, 19.5), of which this knows the shapes that
//! PowerPoint itself writes. What it does not know is said in [`Play::still`], and shown as if nothing moved.

use std::collections::HashMap;

use serde::Serialize;

use crate::deck::{child, path, Deck};
use crate::error::{Error, Result};
use crate::ns::{rel_kind, Ns};
use crate::package::{resolve_target, Rel};
use crate::shapes::{self, alternate, flag, is_shape, shape_id, ShapeKey};
use crate::xml::{Doc, Id};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    In,
    Out,
    /// From its beginning.
    Play,
    /// Plays or stops, whichever it is not doing.
    Toggle,
    Pause,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Look {
    /// At once.
    None,
    Fade,
    Wipe,
}

/// Something that happens to some shapes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Act {
    /// A group is all that it holds.
    pub shapes: Vec<ShapeKey>,
    /// First and last paragraph. Without them, the whole shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paras: Option<[usize; 2]>,
    /// Only the shape behind its text.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub back: bool,
    pub what: What,
    pub look: Look,
    /// Side that a wipe starts from: `l`, `r`, `u` or `d`.
    pub dir: char,
    /// Milliseconds from the click, and how long it takes.
    pub delay: u32,
    pub ms: u32,
}

/// A video or a sound of a slide.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Reel {
    pub id: u32,
    pub nth: usize,
    pub video: bool,
    /// The part that has it.
    pub part: Option<String>,
    /// Where it is, when it is outside of the deck.
    pub link: Option<String>,
    /// From 0 to 1.
    pub volume: f64,
    pub muted: bool,
    pub loops: bool,
    /// Milliseconds cut from its beginning and from its end.
    pub cut: [f64; 2],
    /// Goes back to its first image when it ends.
    pub rewinds: bool,
    /// Seen only while it plays.
    pub hides: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Play {
    /// What happens by itself when the slide comes in.
    pub start: Vec<Act>,
    /// What happens with each click.
    pub clicks: Vec<Vec<Act>>,
    pub reels: Vec<Reel>,
    /// Something of it is not played here.
    pub still: bool,
}

impl Play {
    pub fn is_empty(&self) -> bool {
        *self == Play::default()
    }
}

/// Every shape of the slide by the name that the drawing gives it, with what a number stands for.
#[derive(Default)]
struct Shapes {
    seen: HashMap<u32, usize>,
    /// The first with each number, which is the one PowerPoint takes. For a group, what is inside.
    of: HashMap<u32, Vec<ShapeKey>>,
    nodes: Vec<(ShapeKey, Id)>,
}

impl Shapes {
    fn walk(&mut self, doc: &Doc, parent: Id) -> Vec<ShapeKey> {
        let mut all = Vec::new();
        for n in doc.elements(parent) {
            if doc.is(n, Ns::Mc, "AlternateContent") {
                all.extend(alternate(doc, n, false).map(|c| self.walk(doc, c)).unwrap_or_default());
            } else if is_shape(doc, n) {
                let id = shape_id(doc, n).unwrap_or(0);
                let nth = self.seen.entry(id).or_default();
                let key = ShapeKey { id, nth: *nth };
                *nth += 1;
                self.nodes.push((key, n));
                let own = if doc.local(n) == "grpSp" { self.walk(doc, n) } else { vec![key] };
                self.of.entry(id).or_insert_with(|| own.clone());
                all.extend(own);
            }
        }
        all
    }
}

fn number(doc: &Doc, n: Id, name: &str) -> Option<f64> {
    doc.plain(n, name)?.parse().ok().filter(|v: &f64| v.is_finite())
}

/// Milliseconds of the first condition of a time that has them.
fn delay(doc: &Doc, time: Id) -> Option<f64> {
    let list = child(doc, time, "stCondLst")?;
    doc.elements(list).find_map(|c| number(doc, c, "delay"))
}

/// The times inside another one: of each, the node and its `cTn`.
fn times(doc: &Doc, time: Id) -> Vec<(Id, Id)> {
    let list = child(doc, time, "childTnLst");
    list.map(|l| doc.elements(l).filter_map(|n| Some((n, own_time(doc, n)?))).collect()).unwrap_or_default()
}

/// The `cTn` of a time: `par` and `seq` have it, and the rest inside of what they share.
fn own_time(doc: &Doc, n: Id) -> Option<Id> {
    child(doc, n, "cTn").or_else(|| doc.elements(n).find_map(|c| child(doc, c, "cTn")))
}

struct Reader<'d, 'a> {
    doc: &'d Doc<'a>,
    shapes: Shapes,
    reels: Vec<Reel>,
    still: bool,
}

impl Reader<'_, '_> {
    fn target(&self, of: Id) -> Option<Id> {
        self.doc.descendants(of).find(|&n| self.doc.is_element(n) && self.doc.local(n) == "spTgt")
    }

    fn keys(&self, target: Id) -> Vec<ShapeKey> {
        let id = self.doc.plain(target, "spid").and_then(|v| v.parse::<u32>().ok());
        id.and_then(|id| self.shapes.of.get(&id).cloned()).unwrap_or_default()
    }

    /// The effects inside a time, each from when it starts.
    fn effects(&mut self, time: Id, from: f64, out: &mut Vec<Act>) {
        for (node, inner) in times(self.doc, time) {
            let from = from + delay(self.doc, inner).unwrap_or(0.0);
            let effect = self.doc.plain(inner, "presetClass").is_some() || self.doc.plain(inner, "nodeType").is_some_and(|t| t.ends_with("Effect"));
            if effect {
                match self.effect(inner, from) {
                    Some(act) => out.push(act),
                    None => self.still = true,
                }
            } else if matches!(self.doc.local(node), "par" | "seq" | "excl") {
                self.effects(inner, from, out);
            } else {
                self.still = true;
            }
        }
    }

    /// An effect of the pane of animations. None: it is not played.
    fn effect(&mut self, time: Id, from: f64) -> Option<Act> {
        let d = self.doc;
        let target = self.target(time)?;
        let shapes = self.keys(target);
        let steps: Vec<Id> = d.descendants(time).filter(|&n| d.is_element(n)).collect();
        let act = |what, look, dir, ms: f64| Act { shapes: shapes.clone(), paras: None, back: false, what, look, dir, delay: from.clamp(0.0, 3_600_000.0) as u32, ms: ms as u32 };
        if shapes.is_empty() {
            return None;
        }
        if let Some(&cmd) = steps.iter().find(|&&n| d.local(n) == "cmd") {
            let known = self.reels.iter().any(|r| shapes.contains(&ShapeKey { id: r.id, nth: r.nth }));
            let say = d.plain(cmd, "cmd").filter(|_| known && d.plain(cmd, "type").is_none_or(|t| t == "call"))?;
            let what = match say.split('(').next().unwrap_or_default() {
                "playFrom" | "play" => What::Play,
                "togglePause" | "resume" => What::Toggle,
                "pause" => What::Pause,
                "stop" => What::Stop,
                _ => return None,
            };
            return Some(act(what, Look::None, 'l', 0.0));
        }
        // Whether it comes or goes: its class, or what it does with whether it can be seen.
        let seen = |to: &str| {
            steps.iter().any(|&n| d.local(n) == "set" && d.descendants(n).any(|t| d.is_element(t) && d.local(t) == "strVal" && d.plain(t, "val").is_some_and(|v| v == to)))
        };
        let what = match d.plain(time, "presetClass").as_deref() {
            Some("entr") => What::In,
            Some("exit") => What::Out,
            Some(_) => return None,
            None if seen("visible") => What::In,
            None if seen("hidden") => What::Out,
            None => return None,
        };
        // How long all that moves takes.
        let moves = |n: &&Id| matches!(d.local(**n), "animEffect" | "anim" | "animScale" | "animRot" | "animMotion" | "animClr");
        let ms = steps.iter().filter(moves).filter_map(|&n| own_time(d, n)).map(|t| delay(d, t).unwrap_or(0.0) + number(d, t, "dur").unwrap_or(0.0)).fold(0.0, f64::max);
        let filter = steps.iter().filter(|&&n| d.local(n) == "animEffect").find_map(|&n| d.plain(n, "filter")).unwrap_or_default().into_owned();
        let side = filter.strip_prefix("wipe(").and_then(|s| s.chars().next()).filter(|c| "lrud".contains(*c));
        let look = match side {
            _ if ms <= 1.0 => Look::None,
            Some(_) => Look::Wipe,
            None => Look::Fade,
        };
        let mut done = act(what, look, side.unwrap_or('l'), ms.min(f64::from(LONGEST)));
        for part in d.elements(target) {
            match d.local(part) {
                "bg" => done.back = true,
                "txEl" => {
                    // By letters it is all the text.
                    done.paras = Some(match child(d, part, "pRg").and_then(|r| Some([number(d, r, "st")? as usize, number(d, r, "end")? as usize])) {
                        Some(range) => range,
                        None => [0, usize::from(u16::MAX)],
                    });
                }
                // Pieces of a chart, a diagram or an object come all with the first one.
                _ => self.still = true,
            }
        }
        Some(done)
    }
}

/// A transition takes as much. What is longer than this keeps a room waiting.
const LONGEST: u32 = 700;

/// The videos and sounds of a slide, with nothing of the times yet.
fn reels(doc: &Doc, part: &str, rels: &[Rel], shapes: &Shapes) -> Vec<Reel> {
    let mut out = Vec::new();
    for &(key, node) in &shapes.nodes {
        let Some(props) = shapes::nv(doc, node).and_then(|v| child(doc, v, "nvPr")) else { continue };
        let file = doc.elements(props).find(|&c| matches!(doc.local(c), "videoFile" | "audioFile" | "wavAudioFile" | "quickTimeFile" | "audioCd"));
        let today = path(doc, props, &["extLst"]).and_then(|l| doc.descendants(l).find(|&n| doc.is_element(n) && doc.local(n) == "media"));
        let Some(kind) = file.map(|f| doc.local(f)).or(today.map(|_| "videoFile")) else { continue };
        let named = |n: Id| doc.attrs(n).iter().filter(|a| a.ns == Ns::R).find_map(|a| rels.iter().find(|r| r.id == doc.attr_value(a)));
        let rel = today.and_then(named).or_else(|| file.and_then(named));
        let trim = today.and_then(|t| child(doc, t, "trim"));
        let cut = ["st", "end"].map(|n| trim.and_then(|t| number(doc, t, n)).unwrap_or(0.0).max(0.0));
        out.push(Reel {
            id: key.id,
            nth: key.nth,
            video: matches!(kind, "videoFile" | "quickTimeFile") && !rel.is_some_and(|r| rel_kind(&r.rel_type) == "audio"),
            part: rel.filter(|r| !r.external).map(|r| resolve_target(part, &r.target)),
            link: rel.filter(|r| r.external).map(|r| r.target.clone()),
            volume: 0.5,
            muted: false,
            loops: false,
            cut,
            rewinds: false,
            hides: false,
        });
    }
    out
}

/// `rels`: those of the part of the slide.
pub(crate) fn play(doc: &Doc, part: &str, rels: impl FnOnce() -> Vec<Rel>) -> Play {
    let media = ["File", ":media"].iter().any(|w| doc.src.contains(w));
    // Most slides have nothing of this, and they are read with each letter.
    if !media && !doc.src.contains(":timing") {
        return Play::default();
    }
    let root = doc.root().unwrap_or(0);
    let timing = child(doc, root, "timing");
    let mut shapes = Shapes::default();
    if let Some(tree) = path(doc, root, &["cSld", "spTree"]) {
        shapes.walk(doc, tree);
    }
    let found = if media { reels(doc, part, &rels(), &shapes) } else { Vec::new() };
    let mut reader = Reader { doc, shapes, reels: found, still: false };
    let mut out = Play::default();
    let first = timing.and_then(|t| path(doc, t, &["tnLst", "par", "cTn"]));
    for (node, time) in first.map(|t| times(doc, t)).unwrap_or_default() {
        match (doc.local(node), doc.plain(time, "nodeType").as_deref()) {
            ("seq", Some("mainSeq")) => {
                for (_, group) in times(doc, time) {
                    // A click that is waited for has no end. What comes by itself also says what it comes after.
                    let conditions: Vec<Id> = child(doc, group, "stCondLst").map(|l| doc.elements(l).collect()).unwrap_or_default();
                    let alone = conditions.iter().any(|&c| doc.plain(c, "evt").is_some()) || !conditions.iter().any(|&c| doc.plain(c, "delay").is_some_and(|v| v == "indefinite"));
                    let mut acts = Vec::new();
                    reader.effects(group, 0.0, &mut acts);
                    match (alone, out.clicks.last_mut()) {
                        (true, None) => out.start.extend(acts),
                        (true, Some(last)) => last.extend(acts),
                        // A click for something that is not played would do nothing.
                        (false, _) if !acts.is_empty() => out.clicks.push(acts),
                        _ => {}
                    }
                }
            }
            ("seq", Some("interactiveSeq")) => {
                // A click on a video or a sound, which it always takes, is the only trigger that is played.
                let on = child(doc, time, "stCondLst").and_then(|l| reader.target(l)).map(|t| reader.keys(t)).unwrap_or_default();
                let mut acts = Vec::new();
                reader.effects(time, 0.0, &mut acts);
                let own = |a: &Act| matches!(a.what, What::Play | What::Toggle | What::Pause | What::Stop) && a.shapes == on;
                reader.still |= !acts.iter().all(own);
            }
            ("video" | "audio", _) => {
                let Some(media) = child(doc, node, "cMediaNode") else { continue };
                let keys = reader.target(media).map(|t| reader.keys(t)).unwrap_or_default();
                for reel in reader.reels.iter_mut().filter(|r| keys.contains(&ShapeKey { id: r.id, nth: r.nth })) {
                    reel.volume = (number(doc, media, "vol").unwrap_or(50_000.0) / 100_000.0).clamp(0.0, 1.0);
                    reel.muted = flag(doc, media, "mute");
                    reel.hides = doc.plain(media, "showWhenStopped").is_some_and(|v| v == "0" || v == "false");
                    reel.loops = doc.plain(time, "repeatCount").is_some_and(|v| v == "indefinite");
                    reel.rewinds = doc.plain(time, "fill").is_some_and(|v| v == "remove");
                }
            }
            _ => reader.still = true,
        }
    }
    out.reels = reader.reels;
    out.still = reader.still;
    out
}

impl Deck {
    /// The videos and sounds of a slide.
    pub fn reels(&self, index: usize) -> Result<Vec<Reel>> {
        let order = self.order()?;
        let part = &order.get(index).ok_or_else(|| Error::Invalid("no such slide".into()))?.1;
        let text = self.text(part)?;
        Ok(self.play(part, &crate::deck::parse(part, &text)?).reels)
    }

    pub(crate) fn play(&self, part: &str, doc: &Doc) -> Play {
        play(doc, part, || self.rels(part))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str, slide: usize) -> Play {
        let file = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
        let deck = Deck::open(std::fs::read(file).unwrap()).unwrap();
        let part = format!("ppt/slides/slide{slide}.xml");
        let text = deck.text(&part).unwrap();
        deck.play(&part, &Doc::parse(&text).unwrap())
    }

    const HEAD: &str = r#"<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree>"#;

    fn shape(id: u32) -> String {
        format!(r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>"#)
    }

    /// As PowerPoint writes an effect, in its three times.
    fn effect(starts: &str, wait: u32, class: &str, id: u32, filter: &str, ms: u32) -> String {
        let (way, to) = if class == "exit" { ("out", "hidden") } else { ("in", "visible") };
        format!(
            r#"<p:par><p:cTn id="3" fill="hold"><p:stCondLst>{starts}</p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="{wait}"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="5" presetID="22" presetClass="{class}" nodeType="clickEffect"><p:stCondLst><p:cond delay="100"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="6" dur="1"/><p:tgtEl><p:spTgt spid="{id}"/></p:tgtEl></p:cBhvr><p:to><p:strVal val="{to}"/></p:to></p:set><p:animEffect transition="{way}" filter="{filter}"><p:cBhvr><p:cTn id="7" dur="{ms}"/><p:tgtEl><p:spTgt spid="{id}"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>"#
        )
    }

    fn read(shapes: &str, effects: &str) -> Play {
        let text = format!(
            r#"{HEAD}{shapes}</p:spTree></p:cSld><p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst><p:seq><p:cTn id="2" nodeType="mainSeq"><p:childTnLst>{effects}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>"#
        );
        play(&Doc::parse(&text).unwrap(), "ppt/slides/slide1.xml", Vec::new)
    }

    const CLICK: &str = r#"<p:cond delay="indefinite"/>"#;
    const ALONE: &str = r#"<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>"#;

    #[test]
    fn paragraphs_come_with_each_click() {
        let first = fixture("07-motion.pptx", 1);
        let paras: Vec<_> = first.clicks.iter().map(|c| (c[0].paras, c[0].what, c[0].look, c[0].ms)).collect();
        assert_eq!(paras, [0, 1, 2].map(|n| (Some([n, n]), What::In, Look::Fade, 500)));
        // It also has an emphasis, and the second slide a path. Neither is played, and a path alone is no click.
        assert!(first.still);
        let second = fixture("07-motion.pptx", 2);
        assert!(second.still && second.clicks.is_empty() && second.start.is_empty());
        assert!(fixture("07-motion.pptx", 3).is_empty());
    }

    #[test]
    fn videos_and_sounds_are_told_with_how_they_play() {
        let play = fixture("06-media.pptx", 1);
        assert!(!play.still && play.clicks.is_empty() && play.start.is_empty());
        let [video, sound] = &play.reels[..] else { panic!("{:?}", play.reels) };
        assert_eq!((video.id, video.video, video.part.as_deref(), video.volume), (9, true, Some("ppt/media/media1.mp4"), 0.8));
        assert_eq!((sound.id, sound.video, sound.part.as_deref(), sound.link.as_deref()), (10, false, Some("ppt/media/media2.wav"), None));
    }

    #[test]
    fn what_comes_by_itself_is_apart_from_what_waits_for_a_click() {
        let play = read(&(shape(2) + &shape(3)), &(effect(ALONE, 0, "entr", 2, "wipe(left)", 300) + &effect(CLICK, 500, "exit", 3, "box(in)", 9000)));
        assert!(!play.still);
        let [come] = &play.start[..] else { panic!("{:?}", play.start) };
        assert_eq!((come.what, come.look, come.dir, come.delay, come.ms), (What::In, Look::Wipe, 'l', 100, 300));
        // Any other look is a fade, and none keeps a room waiting.
        let [go] = &play.clicks[0][..] else { panic!("{:?}", play.clicks) };
        assert_eq!((go.what, go.look, go.delay, go.ms), (What::Out, Look::Fade, 600, LONGEST));
    }

    #[test]
    fn a_group_moves_with_all_that_it_holds() {
        let group = format!(r#"<p:grpSp><p:nvGrpSpPr><p:cNvPr id="7" name=""/></p:nvGrpSpPr>{}{}</p:grpSp>"#, shape(2), shape(2));
        let play = read(&group, &(effect(CLICK, 0, "entr", 7, "fade", 500) + &effect(CLICK, 0, "entr", 99, "fade", 500)));
        assert_eq!(play.clicks.len(), 1);
        assert_eq!(play.clicks[0][0].shapes, [ShapeKey { id: 2, nth: 0 }, ShapeKey { id: 2, nth: 1 }]);
        // The shape of the second is not there.
        assert!(play.still);
    }
}
