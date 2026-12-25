//! One paragraph as a line of the script: its characters, each with the
//! properties of the run it came from. Rewriting keeps every property that the
//! script does not show, such as a colour, a language or a link.

use std::rc::Rc;

use serde::{Deserialize, Serialize};

use crate::deck::child;
use crate::links::Links;
use crate::looks;
use crate::text::OBJECT;
use crate::xml::{escape_text, unescape, Doc, Id};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Run {
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    /// An address, or `#` and the number of a slide.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// Everything else that makes these letters look as they do, see `looks.rs`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum List {
    #[default]
    None,
    Bullet,
    Number,
}

/// Looks by their key, those of the part that is being written before all others.
pub type Looks<'l> = &'l dyn Fn(&str) -> Option<Rc<str>>;

/// Bold, italic and the look of the properties asked last, because the letters of a run have the same ones.
#[derive(Default)]
struct Keys(Option<(Rc<str>, bool, bool, Option<String>)>);

impl Keys {
    fn of(&mut self, props: &Rc<str>) -> (bool, bool, Option<&str>) {
        if !self.0.as_ref().is_some_and(|k| Rc::ptr_eq(&k.0, props) || k.0 == *props) {
            self.0 = Some((props.clone(), is_on(props, "b"), is_on(props, "i"), looks::key(props)));
        }
        self.0.as_ref().map_or((false, false, None), |k| (k.1, k.2, k.3.as_deref()))
    }
}

/// A field or an object, written back as it came while all of it is there.
#[derive(Debug, PartialEq)]
struct Solid {
    raw: String,
    letters: usize,
}

#[derive(Debug, Clone)]
struct Letter {
    c: char,
    props: Rc<str>,
    solid: Option<Rc<Solid>>,
    /// Where it goes, when the script can say it.
    link: Option<Rc<str>>,
}

#[derive(Debug, Clone, Default)]
pub struct Para {
    a: String,
    /// `pPr`, or nothing.
    ppr: String,
    letters: Vec<Letter>,
    /// `endParaRPr`, or nothing.
    end: String,
    /// Size, in hundredths of a point, of the number that opens the line.
    pub big: Option<u32>,
}

const HEAD_FONT: &str = "latin typeface=\"+mj-lt\"/>";

impl Para {
    pub fn read(doc: &Doc, p: Id, a: &str) -> Para {
        Para::take(doc, p, a, true)
    }

    /// `undress`: a number that opens the line and is larger than the rest is only a number.
    fn take(doc: &Doc, p: Id, a: &str, undress: bool) -> Para {
        let raw = |id: Id| doc.src[doc.span(id)].to_string();
        let mut out = Para { a: a.to_string(), ..Para::default() };
        // The first runs, when all have a size of their own and a break follows, are a dressed number.
        let mut sizes = Vec::new();
        let mut broken = None;
        for n in doc.elements(p) {
            let props = || Rc::<str>::from(child(doc, n, "rPr").map(raw).unwrap_or_default());
            let text = || child(doc, n, "t").map(|t| doc.text_of(t).into_owned()).unwrap_or_default();
            match doc.local(n) {
                "pPr" => out.ppr = raw(n),
                "endParaRPr" => out.end = raw(n),
                "r" => {
                    let props = props();
                    if broken.is_none() {
                        sizes.push(attribute(&props, "sz").and_then(|v| v.parse::<u32>().ok()));
                    }
                    out.letters.extend(text().chars().map(|c| Letter { c, props: props.clone(), solid: None, link: None }));
                }
                "br" => {
                    broken = broken.or(Some(out.letters.len()));
                    out.letters.push(Letter { c: '\u{b}', props: props(), solid: None, link: None });
                }
                kind => {
                    let text = if kind == "fld" { text() } else { OBJECT.to_string() };
                    let solid = Rc::new(Solid { raw: raw(n), letters: text.chars().count() });
                    sizes.push(None);
                    out.letters.extend(text.chars().map(|c| Letter { c, props: props(), solid: Some(solid.clone()), link: None }));
                }
            }
        }
        if let (true, Some(at), Some(&Some(size))) = (undress, broken, sizes.first()) {
            let mut undressed = out.letters.clone();
            undressed[at].c = ' ';
            let text: String = undressed.iter().map(|l| l.c).collect();
            if sizes.iter().all(|s| *s == Some(size)) && number(&text) == Some(at) {
                for l in &mut undressed[..=at] {
                    l.props = plain_props(&l.props, a);
                }
                out.letters = undressed;
                out.big = Some(size);
            }
        }
        out
    }

    /// A paragraph below another one, with its look but without its bullet or its number.
    pub fn after(model: Option<&Para>, a: &str, props: &str) -> Para {
        let mut out = Para { a: a.to_string(), end: end_props(props), ..Para::default() };
        if let Some(m) = model {
            out.ppr = m.ppr.clone();
            let last = m.letters.last().map(|l| without_link(&l.props)).filter(|p| !p.is_empty());
            // What was typed bold above does not spread to the line below.
            let last = last.map(|p| set_flag(&set_flag(&p, "b", false), "i", false));
            out.end = end_props(last.as_deref().unwrap_or(props));
        }
        out
    }

    /// Several paragraphs as one, with a character between them. The first one gives its look.
    pub fn join(paras: Vec<Para>, between: char, a: &str) -> Para {
        let mut out = Para { a: a.to_string(), ..Para::default() };
        for (i, p) in paras.into_iter().enumerate() {
            if i == 0 {
                out.ppr = p.ppr;
            } else {
                // It looks like what is around it, so nothing splits there.
                let props = p.letters.first().or(out.letters.last()).map_or_else(|| run_props(&p.end).into(), |l| Rc::<str>::from(without_link(&l.props)));
                out.letters.push(Letter { c: between, props, solid: None, link: None });
            }
            out.letters.extend(p.letters);
            if out.end.is_empty() {
                out.end = p.end;
            }
        }
        out
    }

    /// The pieces between a character, all with the look of the whole.
    pub fn split(&self, at: char) -> Vec<Para> {
        self.letters.split(|l| l.c == at).map(|letters| Para { letters: letters.to_vec(), big: None, ..self.clone() }).collect()
    }

    /// `pPr`, or nothing.
    pub fn look(&self) -> &str {
        &self.ppr
    }

    pub fn set_look(&mut self, ppr: String) {
        self.ppr = ppr;
    }

    /// Size of all its letters, in hundredths of a point; none leaves it to where they are.
    pub fn set_size(&mut self, size: Option<u32>) {
        let size = size.map(|s| s.to_string());
        let mut done: Option<(Rc<str>, Rc<str>)> = None;
        for l in &mut self.letters {
            if let Some((_, new)) = done.as_ref().filter(|(old, _)| Rc::ptr_eq(old, &l.props) || *old == l.props) {
                l.props = new.clone();
                continue;
            }
            let new: Rc<str> = if attribute(&l.props, "sz") == size.as_deref() { l.props.clone() } else { set_attribute(&l.props, "sz", size.as_deref(), &self.a).into() };
            done = Some((l.props.clone(), new.clone()));
            l.props = new;
        }
        if attribute(&self.end, "sz") != size.as_deref() {
            let end = if self.end.is_empty() { format!("<{}endParaRPr/>", self.a) } else { self.end.clone() };
            self.end = set_attribute(&end, "sz", size.as_deref(), &self.a);
        }
    }

    /// Bold and, over the color of the text, one of the theme.
    pub fn dress(&mut self, color: Option<&str>) {
        let a = self.a.clone();
        self.each(|p| {
            let p = if p.is_empty() { format!("<{a}rPr/>") } else { p.to_string() };
            let p = set_flag(&p, "b", true);
            match color {
                Some(c) if !p.contains("Fill") => first_child(&p, &scheme_fill(c, &a)),
                _ => p,
            }
        });
    }

    /// Undoes [`Para::dress`], when every letter has it.
    pub fn undress(&mut self, color: &str) -> bool {
        if self.letters.is_empty() || !self.letters.iter().all(|l| is_on(&l.props, "b")) {
            return false;
        }
        let fill = scheme_fill(color, &self.a);
        self.each(|p| no_content(&set_flag(p, "b", false).replace(&fill, "")));
        true
    }

    /// Changes the properties of every letter, and those of what will be typed.
    fn each(&mut self, change: impl Fn(&str) -> String) {
        for l in &mut self.letters {
            l.props = change(&l.props).into();
        }
        self.end = end_props(&change(&run_props(&self.end)));
    }

    pub fn is_empty(&self) -> bool {
        self.letters.is_empty()
    }

    /// The properties of what would be typed where there are no letters.
    pub(crate) fn end_run(&self) -> String {
        run_props(&self.end)
    }

    pub fn text(&self) -> String {
        self.letters.iter().map(|l| l.c).collect()
    }

    pub fn runs(&self) -> Vec<Run> {
        let mut out: Vec<Run> = Vec::new();
        let mut keys = Keys::default();
        for l in &self.letters {
            let (bold, italic, look) = keys.of(&l.props);
            match out.last_mut() {
                Some(r) if r.bold == bold && r.italic == italic && r.link.as_deref() == l.link.as_deref() && r.look.as_deref() == look => r.text.push(l.c),
                _ => out.push(Run { text: l.c.into(), bold, italic, link: l.link.as_deref().map(String::from), look: look.map(String::from) }),
            }
        }
        out
    }

    pub fn list(&self) -> (List, u8) {
        let kind = if self.ppr.contains("buAutoNum ") {
            List::Number
        } else if self.ppr.contains("buChar ") || self.ppr.contains("buBlip") {
            List::Bullet
        } else {
            List::None
        };
        let level = attribute(&self.ppr, "lvl").and_then(|v| v.parse().ok()).unwrap_or(0u8);
        (kind, if kind == List::None { 0 } else { level.min(4) })
    }

    /// Links of a paragraph that goes to another slide would point to that slide's relations.
    pub fn unlink(&mut self) {
        for l in &mut self.letters {
            l.props = without_link(&l.props).into();
            l.link = None;
            if l.solid.as_ref().is_some_and(|s| s.raw.contains("r:")) {
                l.solid = None;
            }
        }
        self.letters.retain(|l| l.c != OBJECT || l.solid.is_some());
    }

    /// Finds out where its links go.
    pub fn find_links(&mut self, links: &Links) {
        let mut last: Option<(Rc<str>, Option<Rc<str>>)> = None;
        for l in self.letters.iter_mut().filter(|l| l.props.contains("hlinkClick")) {
            if last.as_ref().is_none_or(|(p, _)| *p != l.props) {
                let tag = format!("<{}>", link(&l.props).unwrap_or_default());
                let to = attribute(&tag, "r:id").and_then(|id| links.address(&unescape(id), attribute(&tag, "action")));
                last = Some((l.props.clone(), to.map(Rc::from)));
            }
            l.link = last.as_ref().and_then(|l| l.1.clone());
        }
    }

    /// Other letters from one place to another, in UTF-16 units. They look like the first one that goes.
    pub fn splice(&mut self, from: usize, to: usize, with: &str) -> Option<()> {
        let mut places = vec![0];
        for l in &self.letters {
            places.push(places[places.len() - 1] + l.c.len_utf16());
        }
        let (from, to) = (places.iter().position(|&p| p == from)?, places.iter().position(|&p| p == to)?);
        if from > to {
            return None;
        }
        let like = self.letters.get(from).or_else(|| self.letters.last());
        let (props, link) = like.map_or_else(|| (run_props(&self.end).into(), None), |l| (l.props.clone(), l.link.clone()));
        let new: Vec<Letter> = with.chars().filter(|&c| allowed(c)).map(|c| Letter { c, props: props.clone(), solid: None, link: link.clone() }).collect();
        self.letters.splice(from..to, new);
        Some(())
    }

    /// Types: letters that stay keep their properties, new ones take those of their neighbour.
    #[cfg(test)]
    pub fn set_runs(&mut self, runs: &[Run]) {
        self.set_linked(runs, &mut |_| None, &looks::known);
    }

    /// The same, with what makes the element of a link from its address, and what is behind the key of a look.
    pub fn set_linked(&mut self, runs: &[Run], element: &mut dyn FnMut(&str) -> Option<String>, looks: Looks) {
        let want: Vec<(char, &Run)> = runs.iter().flat_map(|r| r.text.chars().filter(|&c| allowed(c)).map(move |c| (c, r))).collect();
        let head = self.letters.iter().zip(&want).take_while(|(l, w)| l.c == w.0).count();
        let tail = self.letters[head..].iter().rev().zip(want[head..].iter().rev()).take_while(|(l, w)| l.c == w.0).count();
        let host = head.checked_sub(1).or((!self.letters.is_empty()).then_some(0)).map(|i| &self.letters[i]);
        let next = self.letters.get(head);
        let (props, inside): (Rc<str>, Option<Rc<str>>) = match host {
            // Between two letters of one link the text joins it, at its edge it does not.
            Some(l) if next.is_some_and(|n| link(&n.props) == link(&l.props)) && head > 0 => (l.props.clone(), l.link.clone()),
            Some(l) => (without_link(&l.props).into(), None),
            None => (run_props(&self.end).into(), None),
        };
        let fresh = want[head..want.len() - tail].iter().filter(|w| w.0 != OBJECT).map(|w| (Letter { c: w.0, props: props.clone(), solid: None, link: inside.clone() }, *w));
        let old = self.letters.len();
        let mut all: Vec<(Letter, (char, &Run))> = self.letters[..head].iter().cloned().zip(want[..head].iter().copied()).collect();
        all.extend(fresh);
        all.extend(self.letters[old - tail..].iter().cloned().zip(want[want.len() - tail..].iter().copied()));
        let a = self.a.clone();
        let mut keys = Keys::default();
        // What it was, what it had to be, and what it is.
        let mut done: Option<(Rc<str>, *const Run, Rc<str>)> = None;
        self.letters = all
            .into_iter()
            .map(|(mut l, (_, run))| {
                if done.as_ref().is_none_or(|d| !std::ptr::eq(d.1, run) || d.0 != l.props) {
                    let (bold, italic, look) = keys.of(&l.props);
                    let mut props = l.props.clone();
                    if look != run.look.as_deref() {
                        let look = run.look.as_deref().and_then(looks);
                        props = looks::dress(&props, look.as_deref(), run.bold, run.italic, &a).into();
                    } else if bold != run.bold || italic != run.italic {
                        props = set_flag(&set_flag(&props, "b", run.bold), "i", run.italic).into();
                    }
                    done = Some((l.props.clone(), run, props));
                }
                if let Some((was, _, props)) = &done {
                    // A field that changes its look is written again as text.
                    if was != props && l.c != OBJECT {
                        l.solid = None;
                    }
                    l.props = props.clone();
                }
                l
            })
            .collect();
        // Links go last, when every letter is in its place.
        let want = runs.iter().flat_map(|r| r.text.chars().filter(|&c| allowed(c)).map(|c| (c, r.link.as_deref()))).filter(|w| w.0 != OBJECT);
        let mut done: Option<(Rc<str>, Option<&str>, Rc<str>, Option<Rc<str>>)> = None;
        for (l, (_, to)) in self.letters.iter_mut().filter(|l| l.c != OBJECT).zip(want) {
            if l.link.as_deref() == to {
                continue;
            }
            if done.as_ref().is_none_or(|d| d.0 != l.props || d.1 != to) {
                let bare = without_link(&l.props);
                let made = to.and_then(&mut *element);
                let link = made.as_ref().and(to).map(Rc::from);
                done = Some((l.props.clone(), to, made.map_or(bare.clone(), |e| with_link(&bare, &e)).into(), link));
            }
            if let Some((_, _, props, link)) = &done {
                (l.props, l.link) = (props.clone(), link.clone());
                l.solid = None;
            }
        }
    }

    pub fn set_list(&mut self, list: List, level: u8) {
        if self.list() == (list, level) {
            return;
        }
        let a = &self.a;
        let kept = |n: &&str| !["lvl", "marL", "indent"].contains(n);
        let attrs: String = attributes(&self.ppr).iter().filter(|(n, _)| kept(n)).map(|(n, v)| format!(" {n}=\"{v}\"")).collect();
        let place = match list {
            List::None => String::new(),
            _ => {
                let lvl = if level == 0 { String::new() } else { format!(" lvl=\"{level}\"") };
                format!(" marL=\"{}\" indent=\"-285750\"{lvl}", (i64::from(level) + 1) * 285_750)
            }
        };
        let mark = match list {
            List::None => String::new(),
            List::Bullet => format!("<{a}buFont typeface=\"Arial\"/><{a}buChar char=\"•\"/>"),
            List::Number => format!("<{a}buFont typeface=\"+mj-lt\"/><{a}buAutoNum type=\"arabicPeriod\"/>"),
        };
        let (mut before, mut after) = (String::new(), String::new());
        for (name, raw) in children(&self.ppr) {
            match name.as_str() {
                "lnSpc" | "spcBef" | "spcAft" => before.push_str(&raw),
                n if n.starts_with("bu") => {}
                _ => after.push_str(&raw),
            }
        }
        self.ppr = if attrs.is_empty() && place.is_empty() && mark.is_empty() && before.is_empty() && after.is_empty() {
            String::new()
        } else {
            format!("<{a}pPr{place}{attrs}>{before}{mark}{after}</{a}pPr>")
        };
    }

    /// Letters of the number that opens the line, when it says something about it.
    pub fn number(&self) -> Option<usize> {
        number(&self.text())
    }

    pub fn write(&self) -> String {
        let a = &self.a;
        let mut out = format!("<{a}p>{}", self.ppr);
        let big = self.big.and_then(|size| Some((self.number()?, size)));
        let mut i = 0;
        while i < self.letters.len() {
            let l = &self.letters[i];
            if let Some(s) = &l.solid {
                let whole = i + s.letters <= self.letters.len()
                    && self.letters[i..i + s.letters].iter().all(|o| o.solid.as_ref().is_some_and(|x| Rc::ptr_eq(x, s)))
                    && (i == 0 || !self.letters[i - 1].solid.as_ref().is_some_and(|x| Rc::ptr_eq(x, s)));
                if whole {
                    out.push_str(&s.raw);
                    i += s.letters.max(1);
                    continue;
                }
            }
            let dressed = |i: usize| big.filter(|b| i <= b.0).map(|b| b.1);
            let props = match dressed(i) {
                Some(size) => big_props(&l.props, size, a),
                None => l.props.to_string(),
            };
            if l.c == '\u{b}' || big.is_some_and(|b| b.0 == i) {
                out.push_str(&format!("<{a}br>{props}</{a}br>"));
                i += 1;
                continue;
            }
            let same = |o: &Letter, at: usize| {
                o.c != '\u{b}' && o.props == l.props && big.is_none_or(|b| b.0 != at && (at < b.0) == (i < b.0)) && !starts_solid(&self.letters, at)
            };
            let end = (i + 1..self.letters.len()).find(|&j| !same(&self.letters[j], j)).unwrap_or(self.letters.len());
            let text: String = self.letters[i..end].iter().map(|l| l.c).filter(|&c| c != OBJECT).collect();
            out.push_str(&format!("<{a}r>{props}<{a}t>{}</{a}t></{a}r>", escape_text(&text)));
            i = end;
        }
        out.push_str(&self.end);
        out.push_str(&format!("</{a}p>"));
        out
    }
}

/// The XML of some paragraphs once their text is another one. Letters that stay are moved with all they have, so
/// splitting and joining lines loses nothing. New ones look like the one before them. Nothing when an object would go or come.
pub(crate) fn rearrange(doc: &Doc, old: &[Id], want: &[Vec<char>], a: &str) -> Option<String> {
    const LINE: char = '\n';
    let old: Vec<Para> = old.iter().map(|&p| Para::take(doc, p, a, false)).collect();
    // Every letter with its paragraph, and nothing where one ends.
    let mut had: Vec<(usize, Option<&Letter>)> = Vec::new();
    for (i, p) in old.iter().enumerate() {
        if i > 0 {
            had.push((i, None));
        }
        had.extend(p.letters.iter().map(|l| (i, Some(l))));
    }
    let new: Vec<char> = want.iter().enumerate().flat_map(|(i, line)| (i > 0).then_some(LINE).into_iter().chain(line.iter().copied())).collect();
    let is = |l: &(usize, Option<&Letter>), c: char| l.1.map_or(LINE, |l| l.c) == c;
    let head = had.iter().zip(&new).take_while(|(l, &c)| is(l, c)).count();
    let tail = had[head..].iter().rev().zip(new[head..].iter().rev()).take_while(|(l, &c)| is(l, c)).count();
    let gone = &had[head..had.len() - tail];
    if gone.iter().any(|l| is(l, OBJECT)) || new[head..new.len() - tail].contains(&OBJECT) {
        return None;
    }
    // Where the change is: the paragraph whose look the new lines take, and the letters at both sides.
    let host = if head > 0 { had[head - 1].0 } else { 0 };
    let (before, after) = (head.checked_sub(1).and_then(|i| had[i].1), had.get(had.len() - tail).and_then(|l| l.1));
    let inside = before.zip(after).filter(|(b, n)| b.props == n.props).map(|(b, _)| b.props.clone());
    let near = before.or(gone.first().and_then(|l| l.1)).or(after);
    let props: Rc<str> = inside.unwrap_or_else(|| near.map_or_else(|| run_props(&old[host].end), |l| without_link(&l.props)).into());
    let mut out = String::new();
    let mut at = 0usize;
    for line in want {
        let kept = |at: usize| if at < head { had.get(at) } else { (at + tail >= new.len()).then(|| had.get(at + had.len() - new.len())).flatten() };
        // The mark before the line says whose it was.
        let whose = match at.checked_sub(1) {
            None => Some(0),
            Some(mark) => kept(mark).map(|l| l.0),
        };
        let letters: Vec<Letter> = line.iter().enumerate().map(|(i, &c)| match kept(at + i) {
            Some((_, Some(l))) => (*l).clone(),
            _ => Letter { c, props: props.clone(), solid: None, link: None },
        }).collect();
        // Its end is the one of the paragraph it ends in.
        let last = kept(at + line.len()).map_or(if at + line.len() == new.len() { old.len() - 1 } else { host }, |l| l.0 - usize::from(l.1.is_none()));
        let end = if letters.is_empty() { end_props(&without_link(&props)) } else { old[last].end.clone() };
        out.push_str(&Para { a: a.to_string(), ppr: old[whose.unwrap_or(host)].ppr.clone(), letters, end, big: None }.write());
        at += line.len() + 1;
    }
    Some(out)
}

fn starts_solid(letters: &[Letter], i: usize) -> bool {
    letters[i].solid.is_some()
}

/// XML takes no control characters. A break inside a line is the only one with a meaning.
fn allowed(c: char) -> bool {
    c >= ' ' && !matches!(c, '\u{fffe}' | '\u{ffff}') || matches!(c, '\u{b}' | '\t')
}

/// "42 stalls open" opens with a number of 2 letters.
pub fn number(text: &str) -> Option<usize> {
    let mut chars = text.chars().peekable();
    let mut n = 0;
    if !chars.peek()?.is_ascii_digit() {
        return None;
    }
    while chars.next_if(|c| c.is_ascii_digit() || matches!(c, '.' | ',')).is_some() {
        n += 1;
    }
    let sign = |c: char| matches!(c, '%' | '€' | '$' | '£' | 'º' | '°');
    let mut ahead = chars.clone();
    if matches!(ahead.next(), Some(' ' | '\u{a0}')) && ahead.next().is_some_and(sign) {
        chars.next();
        chars.next();
        n += 2;
    } else if chars.next_if(|&c| sign(c)).is_some() {
        n += 1;
    }
    let ends = matches!(text.chars().nth(n - 1), Some('.' | ','));
    (!ends && chars.next() == Some(' ') && chars.next().is_some_and(|c| c.is_alphabetic())).then_some(n)
}

// Properties are kept as the text they had; these read and change that text.

/// Name and raw value of the attributes of the first tag.
pub(crate) fn attributes(xml: &str) -> Vec<(&str, &str)> {
    let Some(start) = xml.find(|c: char| c.is_ascii_whitespace()).filter(|&i| i < xml.find('>').unwrap_or(0)) else { return Vec::new() };
    let mut rest = &xml[start..];
    let mut out = Vec::new();
    loop {
        rest = rest.trim_start();
        if rest.starts_with(['>', '/']) {
            return out;
        }
        let Some((name, after)) = rest.split_once('=') else { return out };
        let after = after.trim_start();
        let Some(quote) = after.chars().next() else { return out };
        let Some((value, next)) = after[1..].split_once(quote) else { return out };
        out.push((name.trim(), value));
        rest = next;
    }
}

pub(crate) fn attribute<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    attributes(xml).into_iter().find(|(n, _)| *n == name).map(|(_, v)| v)
}

pub(crate) fn is_on(props: &str, name: &str) -> bool {
    matches!(attribute(props, name), Some("1" | "true"))
}

/// Raw children of an element, with their local names.
pub(crate) fn children(xml: &str) -> Vec<(String, String)> {
    if xml.is_empty() {
        return Vec::new();
    }
    let Ok(doc) = Doc::fragment(xml) else { return Vec::new() };
    let Some(root) = doc.root() else { return Vec::new() };
    doc.elements(root).map(|e| (doc.local(e).to_string(), doc.src[doc.span(e)].to_string())).collect()
}

pub(crate) fn set_attribute(props: &str, name: &str, value: Option<&str>, a: &str) -> String {
    let props = if props.is_empty() { format!("<{a}rPr/>") } else { props.to_string() };
    let tag_end = props.find(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>').unwrap_or(props.len());
    // The end of the first tag, past any quoted `>`.
    let mut quote = None;
    let close = props
        .char_indices()
        .find(|&(_, c)| match quote {
            Some(q) => {
                if c == q {
                    quote = None;
                }
                false
            }
            None => {
                if c == '"' || c == '\'' {
                    quote = Some(c);
                }
                c == '>'
            }
        })
        .map_or(props.len() - 1, |(i, _)| i);
    let old = attributes(&props);
    let mut attrs: String = old.iter().filter_map(|(n, v)| Some(format!(" {n}=\"{}\"", if *n == name { value? } else { v }))).collect();
    if let Some(v) = value.filter(|_| !old.iter().any(|a| a.0 == name)) {
        attrs.push_str(&format!(" {name}=\"{v}\""));
    }
    let slash = if props[..close].ends_with('/') { "/" } else { "" };
    format!("{}{attrs}{slash}{}", &props[..tag_end], &props[close..])
}

fn scheme_fill(color: &str, a: &str) -> String {
    format!("<{a}solidFill><{a}schemeClr val=\"{color}\"/></{a}solidFill>")
}

/// Puts an element first in another, after its outline.
fn first_child(props: &str, element: &str) -> String {
    if let Some(open) = props.strip_suffix("/>").filter(|_| !props.contains("</")) {
        return format!("{open}>{element}</{}>", props[1..].split([' ', '/', '>']).next().unwrap_or_default());
    }
    let line = children(props).into_iter().find(|c| c.0 == "ln").and_then(|c| Some(props.find(&c.1)? + c.1.len()));
    match line.or(props.find('>').map(|i| i + 1)) {
        Some(i) => format!("{}{element}{}", &props[..i], &props[i..]),
        None => props.to_string(),
    }
}

/// `<a></a>` as `<a/>`.
fn no_content(props: &str) -> String {
    match props.split_once("></") {
        Some((open, _)) if !open.contains('>') => format!("{open}/>"),
        _ => props.to_string(),
    }
}

pub(crate) fn prefix(props: &str) -> String {
    let name = props.trim_start_matches('<').split(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>').next().unwrap_or_default();
    name.split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"))
}

pub(crate) fn set_flag(props: &str, name: &str, on: bool) -> String {
    if is_on(props, name) == on {
        return props.to_string();
    }
    let a = if props.is_empty() { "a:".to_string() } else { prefix(props) };
    set_attribute(props, name, on.then_some("1"), &a)
}

fn link(props: &str) -> Option<&str> {
    let at = props.find("hlinkClick")?;
    props[at..].find('>').map(|e| &props[at..at + e])
}

pub(crate) fn without_link(props: &str) -> String {
    if !props.contains("hlink") {
        return props.to_string();
    }
    let mut out = props.to_string();
    for (name, raw) in children(props) {
        if name.starts_with("hlink") {
            out = out.replace(&raw, "");
        }
    }
    out
}

/// Puts the element of a link in its place among the others.
pub(crate) fn with_link(props: &str, element: &str) -> String {
    let a = if props.is_empty() { prefix(element) } else { prefix(props) };
    let props = if props.is_empty() { format!("<{a}rPr/>") } else { props.to_string() };
    if let Some(open) = props.strip_suffix("/>").filter(|_| children(&props).is_empty()) {
        return format!("{open}>{element}</{a}rPr>");
    }
    let after = children(&props).into_iter().find(|c| matches!(c.0.as_str(), "rtl" | "extLst")).and_then(|c| props.rfind(&c.1));
    match after.or_else(|| props.rfind("</")) {
        Some(at) => format!("{}{element}{}", &props[..at], &props[at..]),
        None => props,
    }
}

fn big_props(props: &str, size: u32, a: &str) -> String {
    let out = set_attribute(props, "sz", Some(&size.to_string()), a);
    match out.strip_suffix("/>") {
        Some(open) if !out.contains("</") => format!("{open}><{a}{HEAD_FONT}</{a}rPr>"),
        _ => out,
    }
}

/// Undoes [`big_props`].
fn plain_props(props: &str, a: &str) -> Rc<str> {
    let out = set_attribute(props, "sz", None, a);
    let out = out.replace(&format!("<{a}{HEAD_FONT}"), "");
    let empty = format!("></{a}rPr>");
    match out.strip_suffix(&empty) {
        Some(open) => format!("{open}/>").into(),
        None => out.into(),
    }
}

/// `endParaRPr` that says the same as a run, and back.
pub(crate) fn end_props(props: &str) -> String {
    props.replace("rPr", "endParaRPr")
}

pub(crate) fn run_props(end: &str) -> String {
    without_link(&end.replace("endParaRPr", "rPr"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";

    fn read(p: &str) -> Para {
        let src = format!("<b {A}>{p}</b>");
        let doc = Doc::parse(&src).unwrap();
        let p = doc.elements(doc.root().unwrap()).next().unwrap();
        Para::read(&doc, p, "a:")
    }

    fn run(text: &str, bold: bool) -> Run {
        Run { text: text.into(), bold, italic: false, link: None, look: None }
    }

    /// The first run of [`RICH`].
    fn red() -> Run {
        let red = read(RICH).runs().remove(0);
        assert!(red.look.is_some());
        red
    }

    const RICH: &str = "<a:p><a:pPr algn=\"ctr\"/><a:r><a:rPr lang=\"es-ES\" b=\"1\"><a:solidFill><a:srgbClr val=\"FF0000\"/></a:solidFill></a:rPr><a:t>Red</a:t></a:r><a:r><a:rPr lang=\"es-ES\"/><a:t> and &lt;black&gt;</a:t></a:r><a:endParaRPr lang=\"es-ES\"/></a:p>";

    #[test]
    fn what_is_not_touched_comes_back_as_it_was() {
        assert_eq!(read(RICH).write(), RICH);
        let red = red();
        assert_eq!(read(RICH).runs(), [red.clone(), run(" and <black>", false)]);
        let field = "<a:p><a:fld id=\"{1}\" type=\"slidenum\"><a:rPr/><a:t>14</a:t></a:fld><a:br><a:rPr/></a:br><a:r><a:t>x</a:t></a:r></a:p>";
        assert_eq!(read(field).write(), field);
        let mut p = read(field);
        p.set_runs(&[run("14\u{b}xy", false)]);
        assert_eq!(p.write(), field.replace(">x<", ">xy<"));
        p.set_runs(&[run("1\u{b}xy", false)]);
        assert!(!p.write().contains("fld"));
    }

    #[test]
    fn typing_keeps_the_look_around() {
        let mut p = read(RICH);
        p.set_runs(&[Run { text: "Reds".into(), ..red() }, run(" and <black>", false)]);
        assert_eq!(p.write(), RICH.replace(">Red<", ">Reds<"));
        p.set_runs(&[Run { text: "Reds and <black>".into(), bold: false, ..red() }]);
        assert!(p.write().contains("<a:rPr lang=\"es-ES\"><a:solidFill>"), "{}", p.write());
        // Said without a look, it has the one of its place.
        p.set_runs(&[run("Reds", false)]);
        assert_eq!(p.write(), "<a:p><a:pPr algn=\"ctr\"/><a:r><a:rPr lang=\"es-ES\"/><a:t>Reds</a:t></a:r><a:endParaRPr lang=\"es-ES\"/></a:p>");
        let mut empty = read("<a:p><a:endParaRPr lang=\"es-ES\" sz=\"900\"/></a:p>");
        empty.set_runs(&[run("a", false), run("b\u{1}", true)]);
        assert_eq!(empty.write(), "<a:p><a:r><a:rPr lang=\"es-ES\"/><a:t>a</a:t></a:r><a:r><a:rPr lang=\"es-ES\" b=\"1\"/><a:t>b</a:t></a:r><a:endParaRPr lang=\"es-ES\" sz=\"900\"/></a:p>");
    }

    #[test]
    fn a_line_below_starts_without_the_bold_of_the_one_above() {
        let mut above = read(RICH);
        above.set_runs(&[red()]);
        let mut p = Para::after(Some(&above), "a:", "<a:rPr lang=\"es-ES\"/>");
        assert!(p.end.contains("solidFill") && !p.end.contains("b=\"1\""), "{}", p.end);
        p.set_runs(&[run("below", false)]);
        assert_eq!(p.runs(), [run("below", false)]);
        p.set_runs(&[Run { bold: false, ..red() }]);
        assert!(!p.write().contains("b=\"1\"") && p.write().contains("solidFill"));
    }

    #[test]
    fn a_number_is_dressed_and_undressed() {
        let mut p = read("<a:p><a:r><a:rPr lang=\"es-ES\"/><a:t>42 stalls open</a:t></a:r></a:p>");
        let plain = p.write();
        p.big = Some(7200);
        let dressed = p.write();
        assert_eq!(dressed, "<a:p><a:r><a:rPr lang=\"es-ES\" sz=\"7200\"><a:latin typeface=\"+mj-lt\"/></a:rPr><a:t>42</a:t></a:r><a:br><a:rPr lang=\"es-ES\" sz=\"7200\"><a:latin typeface=\"+mj-lt\"/></a:rPr></a:br><a:r><a:rPr lang=\"es-ES\"/><a:t>stalls open</a:t></a:r></a:p>");
        let mut again = read(&dressed);
        assert_eq!((again.text().as_str(), again.big), ("42 stalls open", Some(7200)));
        assert_eq!(again.write(), dressed);
        again.set_runs(&[run("421 stalls open", false)]);
        assert!(again.write().contains(">421<") && again.write().contains(">stalls open<"));
        again.set_runs(&[run("42", false)]);
        assert!(!again.write().contains("sz="), "{}", again.write());
        again.set_runs(&[run("42 stalls open", false)]);
        again.big = None;
        assert_eq!(again.write(), plain);
    }

    #[test]
    fn numbers_that_say_something() {
        for (text, n) in [("42 stalls", Some(2)), ("38 % less", Some(4)), ("38% less", Some(3)), ("168.350 € in all", Some(9)), ("3", None), ("2026", None), ("1. First", None), ("a 3 b", None), ("9-10 h", None), ("3 5", None)] {
            assert_eq!(number(text), n, "{text}");
        }
    }

    #[test]
    fn lists_come_and_go() {
        let mut p = read(RICH);
        p.set_list(List::Bullet, 1);
        assert_eq!(p.list(), (List::Bullet, 1));
        assert!(p.write().contains("<a:pPr marL=\"571500\" indent=\"-285750\" lvl=\"1\" algn=\"ctr\"><a:buFont typeface=\"Arial\"/><a:buChar char=\"•\"/></a:pPr>"), "{}", p.write());
        p.set_list(List::Number, 0);
        assert_eq!(p.list(), (List::Number, 0));
        p.set_list(List::None, 0);
        assert_eq!(p.write(), RICH.replace("<a:pPr algn=\"ctr\"/>", "<a:pPr algn=\"ctr\"></a:pPr>"));
    }

    #[test]
    fn a_line_of_a_link_is_not_part_of_it() {
        let src = "<a:p><a:r><a:rPr><a:hlinkClick r:id=\"rId2\"/></a:rPr><a:t>here</a:t></a:r></a:p>";
        let mut p = read(src);
        p.set_runs(&[run("here!", false)]);
        assert!(p.write().contains("<a:t>here</a:t></a:r><a:r><a:rPr></a:rPr><a:t>!</a:t>"), "{}", p.write());
        p.set_runs(&[run("he-re!", false)]);
        assert!(p.write().contains("<a:t>he-re</a:t>"), "{}", p.write());
        p.unlink();
        assert!(!p.write().contains("hlink"));
    }
}
