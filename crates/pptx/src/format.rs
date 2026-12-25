//! The format of letters and paragraphs: what they look like with all that they inherit, and changes to it.
//!
//! A change touches the properties of the runs it is about and nothing else. A run that is only half of it is split.

use std::collections::BTreeMap;
use std::ops::Range;
use std::rc::Rc;

use drawing::canvas::{num, on};
use drawing::color::Palette;
use drawing::dom::path;
use drawing::{Host, Src};
use serde::{Deserialize, Serialize};

use crate::deck::{a_prefix, bind, child, Deck};
use crate::error::{Error, Result};
use crate::find::paragraphs;
use crate::looks;
use crate::para::{attribute, children, end_props, is_on, prefix, run_props, set_attribute, set_flag, with_link, without_link, Looks, Para, Run};
use crate::paint::Painted;
use crate::render::{regions, Slide};
use crate::shapes::{self, placeholder, ShapeKey};
use crate::text::OBJECT;
use crate::xml::{escape_attr, Doc, Id, Patch};
use crate::List;

/// What to change in some letters. What is not said stays.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Letters {
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub strike: Option<bool>,
    /// Percent of a line, above or below it.
    pub baseline: Option<f64>,
    /// `+mj-lt` and `+mn-lt` are the ones of the theme.
    pub font: Option<String>,
    /// Points.
    pub size: Option<f64>,
    /// `accent1`, `accent1 75000`, `accent1 40000 60000` or `RRGGBB`: a name of the theme, how much of its light
    /// stays and how much comes.
    pub color: Option<String>,
    /// First of all, nothing of their own.
    pub clear: bool,
    /// First of all, the look of other letters.
    pub wear: Option<Wear>,
    /// What letters there are without saying anything. Taking it off has to be said.
    pub given: Vec<String>,
}

/// Bold, italic and the key of the rest, see `looks.rs`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Wear {
    pub bold: bool,
    pub italic: bool,
    pub look: Option<String>,
}

/// What to change in whole paragraphs.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Block {
    /// `l`, `ctr`, `r` or `just`.
    pub align: Option<String>,
    pub list: Option<List>,
    /// Levels more, or fewer.
    pub step: i8,
    /// Times a line.
    pub line: Option<f64>,
    /// Points.
    pub before: Option<f64>,
    pub after: Option<f64>,
}

/// Where a change goes. Without a paragraph it is all of the shape, and without an end all of the paragraph.
#[derive(Debug, Clone, Deserialize)]
pub struct Dress {
    pub slide: u32,
    pub id: u32,
    #[serde(default)]
    pub nth: usize,
    pub para: Option<usize>,
    /// In UTF-16 units, as the page counts them.
    pub from: Option<usize>,
    pub to: Option<usize>,
    pub letters: Option<Letters>,
    pub block: Option<Block>,
}

/// How letters look where they are, with everything they inherit.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Style {
    pub font: String,
    pub size: f64,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub baseline: f64,
    /// As in [`Letters`]. None is what the master leaves to PowerPoint, or a filling that is not one color.
    pub color: Option<String>,
    /// What a text that shrinks to fit its box leaves of the sizes.
    pub scale: f64,
}

/// One paragraph of a slide, as the bar has to show it.
#[derive(Debug, Clone, Serialize)]
pub struct Styled {
    pub id: u32,
    pub nth: usize,
    /// Which one of the shape, those of its cells too.
    pub para: usize,
    /// Row and column, in a table.
    pub cell: Option<[usize; 2]>,
    /// Its line in the script.
    pub line: Option<u32>,
    pub title: bool,
    pub align: String,
    pub list: List,
    pub level: u8,
    /// Times a line. None when it is so many points.
    pub spacing: Option<f64>,
    /// Points.
    pub before: f64,
    pub after: f64,
    /// Of letters that say nothing.
    pub base: Style,
    pub runs: Vec<Run>,
    /// What letters would be like where there are none.
    pub end: Wear,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Styles {
    pub paras: Vec<Styled>,
    pub looks: BTreeMap<String, looks::Look>,
    /// Colors of the theme by the names that shapes use, as this slide sees them.
    pub colors: Vec<(String, String)>,
    /// Those of titles and of text.
    pub fonts: [String; 2],
    pub shapes: Vec<Painted>,
}

// ---------------------------------------------------------------- what is said of some letters

const RUN_ORDER: &[&[&str]] = &[
    &["ln"], &["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"], &["effectLst", "effectDag"], &["highlight"], &["uLnTx", "uLn"], &["uFillTx", "uFill"],
    &["latin"], &["ea"], &["cs"], &["sym"], &["hlinkClick"], &["hlinkMouseOver"], &["rtl"], &["extLst"],
];
const PARA_ORDER: &[&[&str]] = &[
    &["lnSpc"], &["spcBef"], &["spcAft"], &["buClrTx", "buClr"], &["buSzTx", "buSzPct", "buSzPts"], &["buFontTx", "buFont"], &["buNone", "buAutoNum", "buChar", "buBlip"], &["tabLst"], &["defRPr"], &["extLst"],
];

/// An element with others of its children in the place of those with some names. The rest is as it was.
pub(crate) fn put(props: &str, order: &[&[&str]], names: &[&str], new: &str) -> String {
    let old = children(props);
    let had: String = old.iter().filter(|c| names.contains(&c.0.as_str())).map(|c| c.1.as_str()).collect();
    if had == new {
        return props.to_string();
    }
    let rank = |n: &str| order.iter().position(|g| g.contains(&n)).unwrap_or(order.len());
    let at = names.iter().map(|n| rank(n)).min().unwrap_or(0);
    let left: Vec<&(String, String)> = old.iter().filter(|c| !names.contains(&c.0.as_str())).collect();
    let (before, after): (Vec<&&(String, String)>, Vec<&&(String, String)>) = left.iter().partition(|c| rank(&c.0) < at);
    let inner: String = before.iter().map(|c| c.1.as_str()).chain([new]).chain(after.iter().map(|c| c.1.as_str())).collect();
    let open = &props[..tag_end(props)];
    let open = open.strip_suffix('/').unwrap_or(open);
    let name = props[1..].split(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>').next().unwrap_or_default();
    if inner.is_empty() { format!("{open}/>") } else { format!("{open}>{inner}</{name}>") }
}

/// Where the first tag ends, before its `>`. One inside quotes does not count.
fn tag_end(xml: &str) -> usize {
    let mut quote = None;
    for (i, c) in xml.char_indices() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if c == '"' || c == '\'' => quote = Some(c),
            None if c == '>' => return i,
            None => {}
        }
    }
    xml.len()
}

/// The element of a color written as in [`Letters`].
pub(crate) fn color_xml(color: &str, a: &str) -> Option<String> {
    let mut words = color.split(' ');
    let name = words.next().filter(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric()))?;
    if name.len() == 6 && name.chars().all(|c| c.is_ascii_hexdigit()) {
        return Some(format!("<{a}srgbClr val=\"{}\"/>", name.to_ascii_uppercase()));
    }
    let light: String = ["lumMod", "lumOff"].iter().zip(words).filter(|(_, v)| v.parse::<u32>().is_ok()).map(|(n, v)| format!("<{a}{n} val=\"{v}\"/>")).collect();
    Some(if light.is_empty() { format!("<{a}schemeClr val=\"{name}\"/>") } else { format!("<{a}schemeClr val=\"{name}\">{light}</{a}schemeClr>") })
}

/// What a filling of one color says, as in [`Letters`]. What else is done to a color of the theme is left out.
pub(crate) fn color_of(fill: &str) -> Option<String> {
    let (kind, c) = children(fill).into_iter().next()?;
    match kind.as_str() {
        "srgbClr" => attribute(&c, "val").map(str::to_ascii_uppercase),
        "sysClr" => attribute(&c, "lastClr").map(str::to_ascii_uppercase),
        "schemeClr" => {
            let inner = children(&c);
            let light = |n: &str| inner.iter().find(|i| i.0 == n).and_then(|i| attribute(&i.1, "val"));
            let name = attribute(&c, "val")?;
            Some(match (light("lumMod"), light("lumOff")) {
                (Some(keep), Some(more)) => format!("{name} {keep} {more}"),
                (Some(keep), None) => format!("{name} {keep}"),
                _ => name.to_string(),
            })
        }
        _ => None,
    }
}

impl Letters {
    /// The properties of a run after this change.
    pub(crate) fn on(&self, props: &str, a: &str, looks: Looks) -> String {
        let a = if props.is_empty() { a.to_string() } else { prefix(props) };
        let mut out = if props.is_empty() { format!("<{a}rPr/>") } else { props.to_string() };
        if self.clear {
            out = plain(&out, &a);
        }
        if let Some(w) = &self.wear {
            let look = w.look.as_deref().and_then(looks);
            out = looks::dress(&out, look.as_deref(), w.bold, w.italic, &a);
        }
        let given = |n: &str| self.given.iter().any(|g| g == n);
        for (name, attr, want) in [("bold", "b", self.bold), ("italic", "i", self.italic)] {
            if let Some(want) = want {
                let value = if want { Some("1") } else { given(name).then_some("0") };
                if want != is_on(&out, attr) || !want {
                    out = set(&out, attr, value, &a);
                }
            }
        }
        for (name, attr, want, yes, no) in [("underline", "u", self.underline, "sng", "none"), ("strike", "strike", self.strike, "sngStrike", "noStrike")] {
            if let Some(want) = want {
                let now = attribute(&out, attr).is_some_and(|v| v != no);
                if !want {
                    out = set(&out, attr, given(name).then_some(no), &a);
                } else if !now {
                    out = set(&out, attr, Some(yes), &a);
                }
            }
        }
        if let Some(b) = self.baseline {
            let value = ((b * 1000.0).round() as i64).to_string();
            out = set(&out, "baseline", (b != 0.0 || given("baseline")).then_some(&value), &a);
        }
        if let Some(size) = self.size {
            out = set(&out, "sz", Some(&((size.clamp(1.0, 4000.0) * 100.0).round() as i64).to_string()), &a);
        }
        if let Some(font) = &self.font {
            let one = |slot: &str, name: &str| format!("<{a}{slot} typeface=\"{}\"/>", escape_attr(name));
            let of_theme = font.strip_suffix("-lt").filter(|f| f.starts_with('+'));
            let (east, other) = of_theme.map_or((String::new(), one("cs", font)), |t| (one("ea", &format!("{t}-ea")), one("cs", &format!("{t}-cs"))));
            out = put(&out, RUN_ORDER, &["latin"], &one("latin", font));
            if of_theme.is_some() {
                out = put(&out, RUN_ORDER, &["ea"], &east);
            }
            out = put(&out, RUN_ORDER, &["cs"], &other);
        }
        if let Some(c) = self.color.as_deref().and_then(|c| color_xml(c, &a)) {
            out = put(&out, RUN_ORDER, RUN_ORDER[1], &format!("<{a}solidFill>{c}</{a}solidFill>"));
        }
        if props.is_empty() && out == format!("<{a}rPr/>") { String::new() } else { out }
    }
}

fn set(props: &str, name: &str, value: Option<&str>, a: &str) -> String {
    if attribute(props, name) == value { props.to_string() } else { set_attribute(props, name, value, a) }
}

/// Without what gives a look. The language, the links and what nobody here knows stay.
fn plain(props: &str, a: &str) -> String {
    let mut out = props.to_string();
    for name in ["sz", "b", "i", "u", "strike", "kern", "cap", "spc", "normalizeH", "baseline"] {
        out = set(&out, name, None, a);
    }
    let names: Vec<&str> = RUN_ORDER[..10].iter().flat_map(|g| g.iter().copied()).collect();
    put(&out, RUN_ORDER, &names, "")
}

/// Some letters after a change, for who has them on the page and not here.
pub fn relook(now: &Wear, change: &Letters) -> Wear {
    let look = now.look.as_deref().and_then(looks::known);
    let props = change.on(&looks::dress("", look.as_deref(), now.bold, now.italic, "a:"), "a:", &looks::known);
    wear_of(&props)
}
fn wear_of(props: &str) -> Wear {
    Wear { bold: is_on(props, "b"), italic: is_on(props, "i"), look: looks::key(props) }
}

// ---------------------------------------------------------------- the runs of a paragraph

/// Changes the properties of some letters of a paragraph. `ranges` are in UTF-16 units and in order.
pub(crate) fn restyle(doc: &Doc, patch: &mut Patch, p: Id, a: &str, ranges: &[(Range<usize>, &dyn Fn(&str) -> String)]) {
    let mut at = 0;
    for n in doc.elements(p) {
        let kind = doc.local(n);
        if matches!(kind, "pPr" | "endParaRPr") {
            continue;
        }
        let words = matches!(kind, "r" | "fld").then(|| child(doc, n, "t").map(|t| doc.text_of(t).into_owned()).unwrap_or_default());
        let long = words.as_ref().map_or(1, |w| crate::find::wide(w));
        let own = at..at + long;
        at = own.end;
        let mine: Vec<&(Range<usize>, &dyn Fn(&str) -> String)> = ranges.iter().filter(|r| r.0.start < own.end && r.0.end > own.start).collect();
        if mine.is_empty() || !matches!(kind, "r" | "fld" | "br") {
            continue;
        }
        let rpr = child(doc, n, "rPr");
        let props = rpr.map_or("", |r| &doc.src[doc.span(r)]);
        let whole = mine[0].0.start <= own.start && mine[0].0.end >= own.end;
        if whole || kind != "r" {
            let new = mine[0].1(props);
            match rpr {
                _ if new == props => {}
                Some(r) => patch.replace(doc.span(r), new),
                None if doc.self_closed(n) => patch.append(n, &bind(doc, new)),
                None => patch.replace(doc.inner(n).start..doc.inner(n).start, bind(doc, new)),
            }
            continue;
        }
        // Pieces of it, each with its look.
        let letters: Vec<u16> = words.unwrap_or_default().encode_utf16().collect();
        let mut cuts = vec![own.start, own.end];
        cuts.extend(mine.iter().flat_map(|r| [r.0.start, r.0.end]).filter(|c| own.contains(c)));
        cuts.sort_unstable();
        cuts.dedup();
        let mut out = String::new();
        for pair in cuts.windows(2) {
            let text = String::from_utf16_lossy(&letters[pair[0] - own.start..pair[1] - own.start]);
            let new = mine.iter().find(|r| r.0.start <= pair[0] && r.0.end >= pair[1]).map(|r| r.1(props));
            out.push_str(&format!("<{a}r>{}<{a}t>{}</{a}t></{a}r>", new.as_deref().unwrap_or(props), crate::xml::escape_text(&text)));
        }
        patch.replace(doc.span(n), bind(doc, out));
    }
}

/// Changes what will be typed where a paragraph ends.
fn restyle_end(doc: &Doc, patch: &mut Patch, p: Id, a: &str, change: &dyn Fn(&str) -> String) {
    let old = child(doc, p, "endParaRPr");
    let empty = !doc.elements(p).any(|e| !matches!(doc.local(e), "pPr" | "endParaRPr"));
    if old.is_none() && !empty {
        return;
    }
    let raw = old.map_or("", |e| &doc.src[doc.span(e)]);
    let new = end_props(&change(&run_props(raw)));
    match old {
        _ if new == raw => {}
        Some(e) => patch.replace(doc.span(e), new),
        None => {
            // `bind` knows the elements that open a text.
            let uri = if bind(doc, format!("<{a}r>")) == format!("<{a}r>") { new } else { new.replacen("endParaRPr", "endParaRPr xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"", 1) };
            patch.append(p, &uri);
        }
    }
}

/// Gives a paragraph the runs that the page has, when its letters are already the same.
pub(crate) fn rerun(doc: &Doc, patch: &mut Patch, p: Id, a: &str, now: &Para, want: &[Run], element: &mut dyn FnMut(&str) -> Option<String>, looks: Looks) {
    let old = now.runs();
    if old == want || old.iter().map(|r| r.text.as_str()).collect::<String>() != want.iter().map(|r| r.text.as_str()).collect::<String>() {
        return;
    }
    let cut = |runs: &[Run]| -> Vec<usize> {
        runs.iter().scan(0, |at, r| { *at += crate::find::wide(&r.text); Some(*at) }).collect()
    };
    let (ends_old, ends_new) = (cut(&old), cut(want));
    let mut cuts: Vec<usize> = ends_old.iter().chain(&ends_new).copied().collect();
    cuts.sort_unstable();
    cuts.dedup();
    let mut from = 0;
    let mut todo: Vec<(Range<usize>, Box<dyn Fn(&str) -> String>)> = Vec::new();
    for to in cuts {
        let at = |ends: &[usize]| ends.iter().position(|&e| e > from).unwrap_or(0);
        let (was, is) = (&old[at(&ends_old)], &want[at(&ends_new)]);
        let same = was.bold == is.bold && was.italic == is.italic && was.link == is.link && was.look == is.look;
        if !same && to > from && !is.text.contains(OBJECT) {
            let look = (was.look != is.look).then(|| is.look.as_deref().and_then(looks));
            let made = (was.link != is.link).then(|| is.link.as_deref().and_then(&mut *element));
            let (bold, italic, prefix) = (is.bold, is.italic, a.to_string());
            todo.push((from..to, Box::new(move |props: &str| {
                let mut out = match &look {
                    Some(look) => looks::dress(props, look.as_deref(), bold, italic, &prefix),
                    None => set_flag(&set_flag(props, "b", bold), "i", italic),
                };
                if let Some(made) = &made {
                    out = without_link(&out);
                    if let Some(e) = made {
                        out = with_link(&out, e);
                    }
                }
                out
            })));
        }
        from = to;
    }
    let ranges: Vec<(Range<usize>, &dyn Fn(&str) -> String)> = todo.iter().map(|(r, f)| (r.clone(), &**f)).collect();
    restyle(doc, patch, p, a, &ranges);
}

// ---------------------------------------------------------------- paragraphs

/// What a paragraph takes from its place at each level: whether it has a mark, its margin and its indent.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Given {
    list: List,
    left: f64,
    indent: f64,
}

impl Block {
    /// `given`: what each level of its place gives.
    fn on(&self, props: &str, a: &str, given: &[Given; 9]) -> String {
        let mut out = if props.is_empty() { format!("<{a}pPr/>") } else { props.to_string() };
        if let Some(align) = self.align.as_deref().filter(|v| matches!(*v, "l" | "ctr" | "r" | "just")) {
            out = set(&out, "algn", Some(align), a);
        }
        let was = attribute(&out, "lvl").and_then(|v| v.parse::<i8>().ok()).unwrap_or(0).clamp(0, 8);
        let level = (was + self.step).clamp(0, 8);
        if level != was {
            out = set(&out, "lvl", (level > 0).then(|| level.to_string()).as_deref(), a);
            // One with a margin of its own moves as much as its place would move it.
            if let Some(left) = attribute(&out, "marL").and_then(|v| v.parse::<f64>().ok()) {
                let step = given[level as usize].left - given[was as usize].left;
                let step = if step != 0.0 { step } else { f64::from(level - was) * if attribute(&out, "indent") == Some("-285750") { 285_750.0 } else { 457_200.0 } };
                out = set(&out, "marL", Some(&((left + step).max(0.0) as i64).to_string()), a);
            }
        }
        if let Some(list) = self.list {
            let place = given[level as usize];
            let marks: Vec<&str> = PARA_ORDER[5].iter().chain(PARA_ORDER[6]).copied().collect();
            let has = own_list(&out).unwrap_or(place.list);
            if has != list {
                if list == place.list && list != List::Number {
                    // As its place wants it.
                    out = put(&out, PARA_ORDER, &marks, "");
                    out = set(&set(&out, "marL", None, a), "indent", None, a);
                } else {
                    let mark = match list {
                        List::None => format!("<{a}buNone/>"),
                        List::Bullet => format!("<{a}buFont typeface=\"Arial\"/><{a}buChar char=\"•\"/>"),
                        List::Number => format!("<{a}buFont typeface=\"+mj-lt\"/><{a}buAutoNum type=\"arabicPeriod\"/>"),
                    };
                    out = put(&out, PARA_ORDER, &marks, &mark);
                    let own = attribute(&out, "indent").and_then(|v| v.parse::<f64>().ok()).unwrap_or(place.indent);
                    if list == List::None {
                        out = set(&set(&out, "marL", Some("0"), a), "indent", Some("0"), a);
                    } else if own >= 0.0 {
                        // Room for the mark.
                        let left = attribute(&out, "marL").and_then(|v| v.parse::<f64>().ok()).unwrap_or(place.left);
                        out = set(&set(&out, "marL", Some(&((left + 285_750.0) as i64).to_string()), a), "indent", Some("-285750"), a);
                    }
                }
            }
        }
        for (name, value) in [("lnSpc", self.line.map(|v| ("spcPct", v * 100_000.0))), ("spcBef", self.before.map(|v| ("spcPts", v * 100.0))), ("spcAft", self.after.map(|v| ("spcPts", v * 100.0)))] {
            if let Some((unit, v)) = value {
                out = put(&out, PARA_ORDER, &[name], &format!("<{a}{name}><{a}{unit} val=\"{}\"/></{a}{name}>", v.round() as i64));
            }
        }
        if props.is_empty() && out == format!("<{a}pPr/>") { String::new() } else { out }
    }
}

fn own_list(ppr: &str) -> Option<List> {
    children(ppr).iter().find_map(|(n, _)| mark_of(n))
}
fn mark_of(name: &str) -> Option<List> {
    match name {
        "buNone" => Some(List::None),
        "buAutoNum" => Some(List::Number),
        "buChar" | "buBlip" => Some(List::Bullet),
        _ => None,
    }
}

// ---------------------------------------------------------------- what everything looks like

#[derive(Clone)]
struct Flow {
    style: Style,
    align: String,
    given: Given,
    line: Option<f64>,
    /// Points, or a part of the size.
    before: (f64, bool),
    after: (f64, bool),
}

impl Flow {
    fn new() -> Flow {
        let style = Style { font: "+mn-lt".into(), size: 18.0, bold: false, italic: false, underline: false, strike: false, baseline: 0.0, color: None, scale: 1.0 };
        Flow { style, align: "l".into(), given: Given::default(), line: Some(1.0), before: (0.0, false), after: (0.0, false) }
    }

    fn run(&mut self, s: Src, r: Id) {
        let (d, st) = (s.doc, &mut self.style);
        st.size = num(s, r, "sz").map_or(st.size, |v| v / 100.0);
        st.bold = on(s, r, "b").unwrap_or(st.bold);
        st.italic = on(s, r, "i").unwrap_or(st.italic);
        st.underline = d.plain(r, "u").map_or(st.underline, |v| v != "none");
        st.strike = d.plain(r, "strike").map_or(st.strike, |v| v != "noStrike");
        st.baseline = num(s, r, "baseline").map_or(st.baseline, |v| v / 1000.0);
        for c in d.elements(r) {
            match d.local(c) {
                "solidFill" => st.color = color_of(&d.src[d.span(c)]),
                "gradFill" | "noFill" | "pattFill" | "blipFill" => st.color = None,
                "latin" => st.font = d.plain(c, "typeface").map_or(st.font.clone(), |f| f.into_owned()),
                _ => {}
            }
        }
    }

    fn para(&mut self, s: Src, p: Id) {
        let d = s.doc;
        if let Some(v) = d.plain(p, "algn") {
            self.align = v.into_owned();
        }
        self.given.left = num(s, p, "marL").unwrap_or(self.given.left);
        self.given.indent = num(s, p, "indent").unwrap_or(self.given.indent);
        for c in d.elements(p) {
            let space = || {
                let e = d.elements(c).next()?;
                let v = num(s, e, "val")?;
                Some(if d.local(e) == "spcPct" { (v / 100_000.0, true) } else { (v / 100.0, false) })
            };
            match d.local(c) {
                "lnSpc" => self.line = space().map_or(self.line, |(v, part)| part.then_some(v)),
                "spcBef" => self.before = space().unwrap_or(self.before),
                "spcAft" => self.after = space().unwrap_or(self.after),
                "defRPr" => self.run(s, c),
                n => self.given.list = mark_of(n).unwrap_or(self.given.list),
            }
        }
    }

    fn level(&mut self, s: Src, list: Option<Id>, level: usize) {
        let Some(list) = list else { return };
        for name in ["defPPr".to_string(), format!("lvl{}pPr", level + 1)] {
            if let Some(p) = child(s.doc, list, &name) {
                self.para(s, p);
            }
        }
    }
}

/// What the place of a paragraph gives it at a level, before what it says itself.
fn given(slide: &Slide, line: &[(Src, Id)], p: Id, level: usize) -> Flow {
    let mut flow = Flow::new();
    let (s, node) = line[0];
    let main = |flow: &mut Flow| flow.level(slide.main, slide.main.doc.root().and_then(|r| child(slide.main.doc, r, "defaultTextStyle")), level);
    if let Some((tbl, row, cell)) = cell_of(s.doc, p) {
        main(&mut flow);
        if let Some((t, style)) = slide.table_style(s, tbl) {
            let (rows, columns) = sizes(s.doc, tbl);
            let span = |n| num(s, cell.0, n).unwrap_or(1.0) as usize;
            let (bottom, right) = (row + span("rowSpan") >= rows, cell.1 + span("gridSpan") >= columns);
            for n in regions(s, tbl, [row, cell.1], bottom, right).iter().rev() {
                let Some(look) = path(t.doc, style, &[n, "tcTxStyle"]) else { continue };
                flow.style.bold = on(t, look, "b").unwrap_or(flow.style.bold);
                flow.style.italic = on(t, look, "i").unwrap_or(flow.style.italic);
                flow.style.color = color_of(&t.doc.src[t.doc.span(look)]).or(flow.style.color.take());
                if let Some(font) = child(t.doc, look, "fontRef").and_then(|f| t.doc.plain(f, "idx")) {
                    flow.style.font = if font == "major" { "+mj-lt".into() } else { "+mn-lt".into() };
                }
            }
        }
        flow.level(s, child(s.doc, s.doc.parent(p), "lstStyle"), level);
        return flow;
    }
    // As `text_box` in `crates/drawing` does.
    let style = match placeholder(s.doc, node).as_ref().map(|p| p.0.as_str()) {
        Some("title" | "ctrTitle") => Some("titleStyle"),
        Some("dt" | "ftr" | "sldNum") => Some("otherStyle"),
        Some(_) => Some("bodyStyle"),
        None => None,
    };
    if matches!(style, None | Some("otherStyle")) {
        main(&mut flow);
    }
    if let (Some(m), Some(style)) = (slide.srcs.get(2), style) {
        flow.level(*m, m.doc.root().and_then(|r| path(m.doc, r, &["txStyles", style])), level);
    }
    if let Some(c) = path(s.doc, node, &["style", "fontRef"]).and_then(|f| color_of(&s.doc.src[s.doc.span(f)])) {
        flow.style.color = Some(c);
    }
    for i in (0..line.len()).rev().filter(|&i| slide.gives_text(line, i)) {
        let (s, n) = line[i];
        flow.level(s, path(s.doc, n, &["txBody", "lstStyle"]), level);
    }
    let fit = (0..line.len()).filter(|&i| slide.gives_text(line, i)).find_map(|i| {
        let (s, n) = line[i];
        let body = path(s.doc, n, &["txBody", "bodyPr"])?;
        s.doc.elements(body).find(|&c| matches!(s.doc.local(c), "normAutofit" | "spAutoFit" | "noAutofit")).map(|c| (s, c))
    });
    flow.style.scale = fit.filter(|(s, c)| s.doc.local(*c) == "normAutofit").and_then(|(s, c)| num(s, c, "fontScale")).map_or(1.0, |v| v / 100_000.0);
    flow
}

/// The table of a paragraph, its row, and its cell with its column.
fn cell_of(doc: &Doc, p: Id) -> Option<(Id, usize, (Id, usize))> {
    let cell = doc.parent(doc.parent(p));
    if doc.local(cell) != "tc" {
        return None;
    }
    let row = doc.parent(cell);
    let tbl = doc.parent(row);
    let nth = |parent: Id, tag: &str, node: Id| doc.elements(parent).filter(|&e| doc.local(e) == tag).position(|e| e == node);
    Some((tbl, nth(tbl, "tr", row)?, (cell, nth(row, "tc", cell)?)))
}
fn sizes(doc: &Doc, tbl: Id) -> (usize, usize) {
    let count = |parent: Id, tag: &str| doc.elements(parent).filter(|&e| doc.local(e) == tag).count();
    (count(tbl, "tr"), child(doc, tbl, "tblGrid").map_or(0, |g| count(g, "gridCol")))
}

impl Slide<'_> {
    /// The shapes of the slide with what each inherits from.
    pub(crate) fn line_of(&self, node: Id) -> Vec<(Src<'_>, Id)> {
        let docs: Vec<&Doc> = self.srcs.iter().map(|s| s.doc).collect();
        shapes::lineage(&docs, node).into_iter().map(|(i, n)| (self.srcs[i], n)).collect()
    }
}

const COLORS: [&str; 12] = ["tx1", "bg1", "tx2", "bg2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

impl Deck {
    /// How every paragraph of a slide looks. `lines`: its script, as [`Deck::texts`] wants it.
    pub(crate) fn styles(&self, index: usize, part: &str, lines: &[u32]) -> Result<Styles> {
        let links = self.links(part)?;
        self.with_slide(index, Some(""), |slide, canvas| {
            let s = slide.srcs[0];
            let a = a_prefix(s.doc);
            let (title, script) = crate::lines::places(s.doc, lines)?;
            let mut out = Styles::default();
            for shape in shapes::list(&[s.doc]) {
                let Some(&node) = shapes::copies(s.doc, shape.key()).first() else { continue };
                let line = slide.line_of(node);
                for (para, p) in paragraphs(s.doc, node).into_iter().enumerate() {
                    let ppr = child(s.doc, p, "pPr");
                    let level = ppr.and_then(|p| num(s, p, "lvl")).unwrap_or(0.0).clamp(0.0, 8.0);
                    let mut flow = given(slide, &line, p, level as usize);
                    if let Some(ppr) = ppr {
                        flow.para(s, ppr);
                    }
                    let mut read = Para::read(s.doc, p, &a);
                    read.find_links(&links);
                    let points = |(v, part): (f64, bool)| if part { v * flow.style.size * 1.2 } else { v };
                    out.paras.push(Styled {
                        id: shape.id, nth: shape.nth, para, cell: cell_of(s.doc, p).map(|(_, row, (_, column))| [row, column]), title: Some(node) == title,
                        line: script.iter().find(|(n, _)| *n == p || s.doc.span(*n).contains(&s.doc.span(p).start)).map(|l| l.1),
                        align: flow.align.clone(), list: flow.given.list, level: level as u8, spacing: flow.line,
                        before: points(flow.before), after: points(flow.after), base: flow.style.clone(), runs: read.runs(), end: wear_of(&read.end_run()),
                    });
                }
            }
            let keys: std::collections::BTreeSet<&str> = out.paras.iter().flat_map(|p| p.runs.iter().map(|r| &r.look).chain([&p.end.look])).filter_map(|l| l.as_deref()).collect();
            out.looks = looks::describe(keys.into_iter());
            let palette = canvas.palette();
            out.colors = COLORS.iter().filter_map(|n| Some((n.to_string(), hex(&palette, n)?))).collect();
            out.shapes = slide.all_painted();
            out.fonts = self.theme().map(|t| t.fonts).unwrap_or_default();
            Ok(out)
        })
    }

    /// What each place of a shape gives its paragraphs, for lists and levels.
    fn givens(&self, index: usize, key: ShapeKey) -> Result<Vec<[Given; 9]>> {
        self.with_slide(index, Some(""), |slide, _| {
            let s = slide.srcs[0];
            let Some(&node) = shapes::copies(s.doc, key).first() else { return Ok(Vec::new()) };
            let line = slide.line_of(node);
            Ok(paragraphs(s.doc, node).into_iter().map(|p| std::array::from_fn(|level| given(slide, &line, p, level).given)).collect())
        })
    }

    /// Changes the format of some places of one slide.
    pub(crate) fn dress(&mut self, index: usize, places: &[&Dress]) -> Result<()> {
        let mut keys: Vec<ShapeKey> = Vec::new();
        for d in places {
            let key = ShapeKey { id: d.id, nth: d.nth };
            if !keys.contains(&key) {
                keys.push(key);
            }
        }
        for key in keys {
            let mine: Vec<&&Dress> = places.iter().filter(|d| d.id == key.id && d.nth == key.nth).collect();
            let lists = mine.iter().any(|d| d.block.as_ref().is_some_and(|b| b.list.is_some() || b.step != 0));
            let givens = if lists { self.givens(index, key)? } else { Vec::new() };
            self.edit_shape(index, key, |doc, patch, node| {
                let a = a_prefix(doc);
                let all = paragraphs(doc, node);
                if mine.iter().any(|d| d.para.is_some_and(|p| p >= all.len())) {
                    return Err(Error::Invalid("that text is not there any more".into()));
                }
                // The properties of this slide come before those of any other, because they may name something of it.
                let own = own_looks(doc);
                let looks = |key: &str| own.get(key).cloned().or_else(|| looks::known(key));
                for (n, p) in all.into_iter().enumerate() {
                    let here = || mine.iter().filter(|d| d.para.is_none_or(|p| p == n));
                    let long = crate::find::wide(&Para::read(doc, p, &a).text());
                    let changes: Vec<(Range<usize>, &Letters)> = here().filter_map(|d| Some((d.from.unwrap_or(0)..d.to.unwrap_or(long), d.letters.as_ref()?))).collect();
                    let does: Vec<Box<dyn Fn(&str) -> String + '_>> = changes.iter().map(|(_, l)| -> Box<dyn Fn(&str) -> String + '_> { let (a, looks) = (&a, &looks); Box::new(move |props| l.on(props, a, looks)) }).collect();
                    let ranges: Vec<(Range<usize>, &dyn Fn(&str) -> String)> = changes.iter().zip(&does).map(|((r, _), f)| (r.clone(), &**f)).collect();
                    if doc.self_closed(p) {
                        // Nothing in it yet: what will be typed there.
                        let end = ranges.iter().find(|(r, _)| r.start == 0).map(|(_, f)| end_props(&f(""))).unwrap_or_default();
                        let ppr = here().filter_map(|d| d.block.as_ref()).fold(String::new(), |now, b| b.on(&now, &a, givens.get(n).unwrap_or(&[Given::default(); 9])));
                        if !end.is_empty() || !ppr.is_empty() {
                            patch.replace(doc.span(p), bind(doc, format!("<{a}p>{ppr}{end}</{a}p>")));
                        }
                        continue;
                    }
                    restyle(doc, patch, p, &a, &ranges);
                    // Who took all of it means what comes after too.
                    if let Some((_, change)) = ranges.iter().find(|(r, _)| r.start == 0 && r.end >= long) {
                        restyle_end(doc, patch, p, &a, change);
                    }
                    for block in here().filter_map(|d| d.block.as_ref()) {
                        let old = child(doc, p, "pPr");
                        let raw = old.map_or("", |e| &doc.src[doc.span(e)]);
                        let prefix = if raw.is_empty() { a.clone() } else { prefix(raw) };
                        let new = block.on(raw, &prefix, givens.get(n).unwrap_or(&[Given::default(); 9]));
                        match old {
                            _ if new == raw => {}
                            Some(e) => patch.replace(doc.span(e), new),
                            None => patch.replace(doc.inner(p).start..doc.inner(p).start, new),
                        }
                    }
                }
                Ok(())
            })?;
        }
        Ok(())
    }
}

impl Deck {
    /// Replaces a text, and gives its letters the looks that the page has for them. `cell`: row and column, in a table.
    pub(crate) fn write_text(&mut self, index: usize, key: ShapeKey, cell: Option<[usize; 2]>, text: &str, runs: Option<&[Vec<Run>]>) -> Result<()> {
        let part = self.slide(index)?.1;
        let moving = self.moving(&part)?;
        let body_of = |doc: &Doc, node: Id| -> Result<Id> {
            let body = match cell {
                None => child(doc, node, "txBody"),
                Some([row, column]) => path(doc, node, &["graphic", "graphicData", "tbl"]).and_then(|tbl| {
                    let nth = |parent: Id, tag: &str, n: usize| doc.elements(parent).filter(|&e| doc.local(e) == tag).nth(n);
                    child(doc, nth(nth(tbl, "tr", row)?, "tc", column)?, "txBody")
                }),
            };
            body.ok_or_else(|| Error::Invalid("the shape has no text".into()))
        };
        let mut own = std::collections::HashMap::new();
        if runs.is_some() {
            let source = self.text(&part)?;
            own = own_looks(&crate::deck::parse(&part, &source)?);
        }
        self.edit_shape(index, key, |doc, patch, node| crate::text::replace(doc, patch, body_of(doc, node)?, text))?;
        if let Some(runs) = runs {
            let looks = |key: &str| own.get(key).cloned().or_else(|| looks::known(key));
            let mut links = self.links(&part)?;
            self.edit_shape(index, key, |doc, patch, node| {
                let a = a_prefix(doc);
                let body = body_of(doc, node)?;
                for (p, want) in doc.elements(body).filter(|&p| doc.local(p) == "p").zip(runs) {
                    let mut now = Para::read(doc, p, &a);
                    now.find_links(&links);
                    rerun(doc, patch, p, &a, &now, want, &mut |to| links.element(to, &a), &looks);
                }
                Ok(())
            })?;
            self.keep_links(&links)?;
        }
        self.keep_moving(&part, moving)
    }
}

/// The properties of the runs of a part, by the key of their look.
pub(crate) fn own_looks(doc: &Doc) -> std::collections::HashMap<String, Rc<str>> {
    doc.descendants(0).filter(|&n| doc.is_element(n) && matches!(doc.local(n), "rPr" | "endParaRPr")).filter_map(|n| {
        let raw = &doc.src[doc.span(n)];
        Some((looks::key(raw)?, Rc::from(run_props(raw))))
    }).collect()
}

fn hex(palette: &Palette, name: &str) -> Option<String> {
    palette.named(name).map(|c| c.css().trim_start_matches('#').to_ascii_uppercase())
}
