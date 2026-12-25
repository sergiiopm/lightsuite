//! The date, the footer and the number at the bottom of a slide. PowerPoint keeps them as places of the slide:
//! one that does not have them shows none, whatever its layout says.

use serde::{Deserialize, Serialize};

use crate::deck::{a_prefix, bind, child, parse, path, qualified, Deck};
use crate::error::{Error, Result};
use crate::shapes::{self, placeholder, ShapeKey};
use crate::template::Composition;
use crate::xml::{escape_attr, escape_text, Doc, Id, Patch};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Dated {
    pub text: String,
    /// It is the one of the day it is shown.
    pub auto: bool,
}

/// What a slide has at the bottom.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Footers {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<Dated>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub footer: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub number: bool,
}

const KINDS: [&str; 3] = ["dt", "ftr", "sldNum"];
/// As PowerPoint numbers them in its own layouts.
const PLACES: [&str; 3] = [" type=\"dt\" sz=\"half\" idx=\"10\"", " type=\"ftr\" sz=\"quarter\" idx=\"11\"", " type=\"sldNum\" sz=\"quarter\" idx=\"12\""];
const NAMES: [[&str; 3]; 2] = [["Date", "Footer", "Slide Number"], ["Fecha", "Pie de página", "Número de diapositiva"]];
/// Slides looked at to know whether the others have them.
const NEAR: usize = 12;

impl Footers {
    pub fn is_empty(&self) -> bool {
        *self == Footers::default()
    }

    fn has(&self, kind: usize) -> bool {
        [self.date.is_some(), self.footer.is_some(), self.number][kind]
    }
}

fn kind_of(doc: &Doc, n: Id) -> Option<usize> {
    if doc.local(n) != "sp" {
        return None;
    }
    let kind = placeholder(doc, n)?.0;
    KINDS.iter().position(|k| *k == kind)
}

fn tree(doc: &Doc) -> Option<Id> {
    path(doc, doc.root()?, &["cSld", "spTree"])
}

/// The field of a shape: its type.
fn field(doc: &Doc, n: Id) -> Option<String> {
    let found = doc.descendants(n).find(|&f| doc.is_element(f) && doc.local(f) == "fld")?;
    Some(doc.plain(found, "type")?.into_owned())
}

pub(crate) fn read(doc: &Doc) -> Footers {
    let mut out = Footers::default();
    for n in tree(doc).map(|t| doc.elements(t).collect::<Vec<_>>()).unwrap_or_default() {
        let Some(kind) = kind_of(doc, n) else { continue };
        let text = || child(doc, n, "txBody").map(|b| crate::text::plain(doc, b)).unwrap_or_default();
        match kind {
            0 if out.date.is_none() => out.date = Some(Dated { text: text(), auto: field(doc, n).is_some_and(|f| f.starts_with("datetime")) }),
            1 if out.footer.is_none() => out.footer = Some(text()),
            2 => out.number = true,
            _ => {}
        }
    }
    out
}

/// The short date of a language, for those where it is known how it is written.
pub(crate) fn short_date(lang: &str, [y, m, d]: [u16; 3]) -> Option<String> {
    let lang = lang.to_ascii_lowercase();
    match (lang.split('-').next()?, lang.as_str()) {
        (_, "en-us" | "en") => Some(format!("{m}/{d}/{y}")),
        ("es" | "ca" | "gl" | "fr" | "it" | "pt", _) | (_, "en-gb") if lang != "fr-ca" => Some(format!("{d:02}/{m:02}/{y}")),
        ("de", _) => Some(format!("{d:02}.{m:02}.{y}")),
        _ => None,
    }
}

impl Deck {
    /// Whether it opens the deck or a part of it, where PowerPoint can leave them out.
    pub(crate) fn is_cover(&self, slide: &str) -> bool {
        let Some(layout) = self.related(slide, "slideLayout") else { return false };
        let title = || {
            let text = self.text(&layout).ok()?;
            let doc = parse(&layout, &text).ok()?;
            let is = doc.plain(doc.root()?, "type").map(|t| t == "title");
            is
        };
        title().unwrap_or_else(|| self.composition_of(&layout).is_some_and(|c| c.0 == Composition::Cover))
    }

    fn footers_in(&self, part: &str) -> Footers {
        let read = || Some(read(&parse(part, &self.text(part).ok()?).ok()?));
        read().unwrap_or_default()
    }

    pub(crate) fn has_footers(&self, slide: &str) -> bool {
        !self.footers_in(slide).is_empty()
    }

    /// Gives a new slide the ones that PowerPoint would, which are those its layout or its master asks for. When they say nothing,
    /// those that most of the slides around have.
    pub(crate) fn follow_footers(&mut self, part: &str, after: Option<u32>) -> Result<()> {
        let chain = self.chain(part);
        let cover = self.is_cover(part);
        let mut want = Footers::default();
        let asked = chain[1..].iter().find_map(|p| {
            let text = self.text(p).ok()?;
            let doc = parse(p, &text).ok()?;
            let hf = child(&doc, doc.root()?, "hf")?;
            Some(KINDS.map(|k| !doc.plain(hf, k).is_some_and(|v| v == "0" || v == "false")))
        });
        if let Some(asked) = asked {
            let main = self.text(&self.main)?;
            if cover && main.contains("showSpecialPlsOnTitleSld=\"0\"") {
                return Ok(());
            }
            let there = self.footers_in(&chain[1]);
            want.date = there.date.filter(|_| asked[0]);
            want.footer = there.footer.filter(|_| asked[1]);
            want.number = there.number && asked[2];
        } else if !cover {
            let ids = self.slide_ids()?;
            let at = ids.iter().position(|s| Some(s.0) == after).unwrap_or(ids.len());
            let mut near: Vec<(usize, &String)> = ids.iter().enumerate().filter(|(_, s)| s.1 != part).map(|(i, s)| (i.abs_diff(at), &s.1)).collect();
            near.sort_by_key(|n| n.0);
            let near: Vec<Footers> = near.iter().filter(|n| self.sound(n.1) && !self.is_cover(n.1)).take(NEAR).map(|n| self.footers_in(n.1)).collect();
            let most = |kind: usize| near.iter().filter(|f| f.has(kind)).count() * 2 > near.len();
            if most(0) {
                want.date = near.iter().find_map(|f| f.date.clone());
            }
            if most(1) {
                want.footer = near.iter().find_map(|f| f.footer.clone());
            }
            want.number = most(2);
        }
        self.set_footers(part, &want)
    }

    /// Leaves a slide with these and no others.
    pub(crate) fn set_footers(&mut self, slide: &str, want: &Footers) -> Result<()> {
        let index = self.slides()?.iter().position(|p| p == slide).ok_or_else(|| Error::Invalid("no such slide".into()))?;
        let text = self.text(slide)?;
        let doc = parse(slide, &text)?;
        let root = tree(&doc).ok_or_else(|| Error::Invalid("a slide without shapes".into()))?;
        let have: Vec<(usize, Id)> = doc.elements(root).filter_map(|n| Some((kind_of(&doc, n)?, n))).collect();

        // What changes in those that stay.
        let a = a_prefix(&doc);
        let lang = self.language();
        let mut patch = Patch::new(&doc);
        for (kind, n) in have.iter().filter(|h| want.has(h.0)) {
            let Some(body) = child(&doc, *n, "txBody") else { continue };
            match kind {
                0 => {
                    let date = want.date.clone().unwrap_or_default();
                    let auto = field(&doc, *n).is_some_and(|f| f.starts_with("datetime"));
                    if auto && date.auto || !auto && !date.auto && crate::text::plain(&doc, body) == date.text {
                        continue;
                    }
                    let paras: Vec<Id> = doc.elements(body).filter(|&p| doc.local(p) == "p").collect();
                    let look = doc.descendants(body).find(|&r| doc.is_element(r) && doc.local(r) == "rPr").map(|r| doc.src[doc.span(r)].to_string());
                    let before = paras.first().and_then(|&p| child(&doc, p, "pPr")).map(|p| doc.src[doc.span(p)].to_string());
                    let new = dated(&a, &date, &look.unwrap_or_else(|| format!("<{a}rPr lang=\"{lang}\"/>")), &before.unwrap_or_default());
                    let new = bind(&doc, new);
                    match paras.split_first() {
                        Some((first, rest)) => {
                            patch.replace(doc.span(*first), new);
                            rest.iter().for_each(|&p| patch.remove(p));
                        }
                        None => patch.append(body, &new),
                    }
                }
                1 => crate::text::replace(&doc, &mut patch, body, want.footer.as_deref().unwrap_or_default())?,
                _ => {}
            }
        }
        let mut seen = std::collections::HashMap::new();
        let gone: Vec<ShapeKey> = shapes::list(&[&doc])
            .iter()
            .filter_map(|s| {
                let nth = seen.entry(s.id).or_insert(0usize);
                let key = ShapeKey { id: s.id, nth: *nth };
                *nth += 1;
                let node = shapes::copies(&doc, key).first().copied()?;
                have.iter().any(|h| h.1 == node && !want.has(h.0)).then_some(key)
            })
            .collect();
        let missing: Vec<usize> = (0..3).filter(|k| want.has(*k) && !have.iter().any(|h| h.0 == *k)).collect();
        let changed = (!patch.is_empty()).then(|| patch.finish());
        if let Some(out) = changed {
            self.put(slide, out)?;
        }
        if !gone.is_empty() {
            self.remove_shapes(index, &gone)?;
        }
        if !missing.is_empty() {
            self.add_footers(slide, index, want, &missing)?;
        }
        Ok(())
    }

    fn add_footers(&mut self, slide: &str, index: usize, want: &Footers, kinds: &[usize]) -> Result<()> {
        let lang = self.language();
        let es = usize::from(lang.to_ascii_lowercase().starts_with("es"));
        let (w, h) = self.size()?;
        let chain = self.chain(slide);
        let texts = self.chain_texts(&chain)?;
        let doc = parse(slide, &texts[0])?;
        let above = [parse(&chain[1], &texts[1])?, parse(&chain[2], &texts[2])?];
        let root = tree(&doc).ok_or_else(|| Error::Invalid("a slide without shapes".into()))?;
        let a = a_prefix(&doc);
        let p = qualified(&doc, doc.root().unwrap_or(0)).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
        let mut id = doc.descendants(root).filter(|&n| doc.is_element(n) && doc.local(n) == "cNvPr").filter_map(|n| doc.plain(n, "id")?.parse::<u32>().ok()).max().unwrap_or(1);
        let mut out = String::new();
        for &kind in kinds {
            id += 1;
            let of = |d: &Doc| tree(d).and_then(|t| d.elements(t).find(|&n| kind_of(d, n) == Some(kind)));
            let [layout, master] = [of(&above[0]), of(&above[1])];
            let nv = layout.and_then(|n| child(&above[0], n, "nvSpPr"));
            let ph = nv.and_then(|v| path(&above[0], v, &["nvPr", "ph"])).map(|ph| {
                above[0].attrs(ph).iter().filter(|x| x.name != "hasCustomPrompt").map(|x| format!(" {}=\"{}\"", x.name, escape_attr(&above[0].attr_value(x)))).collect()
            });
            let ph: String = ph.unwrap_or_else(|| PLACES[kind].into());
            // Without a place in the layout it has its own: the one of the master, or where PowerPoint has them.
            let place = layout.is_none().then(|| {
                let of_master = master.and_then(|n| shapes::read_place(&above[1], shapes::xfrm(&above[1], n)?, shapes::Space::PAGE));
                let (left, wide) = [(0.05, 0.225), (0.33125, 0.3375), (0.725, 0.225)][kind];
                let [x, y, cx, cy] = of_master.map_or([w as f64 * left, h as f64 * 0.927, w as f64 * wide, h as f64 * 0.0532], |q| [q.x, q.y, q.w, q.h]).map(f64::round);
                format!("<{a}xfrm><{a}off x=\"{x}\" y=\"{y}\"/><{a}ext cx=\"{cx}\" cy=\"{cy}\"/></{a}xfrm><{a}prstGeom prst=\"rect\"><{a}avLst/></{a}prstGeom>")
            });
            let plain = layout.is_none() && master.is_none();
            let (body, list) = if plain {
                let side = ["l", "ctr", "r"][kind];
                (
                    format!("<{a}bodyPr lIns=\"0\" tIns=\"0\" rIns=\"0\" bIns=\"0\" anchor=\"ctr\"/>"),
                    format!("<{a}lstStyle><{a}lvl1pPr algn=\"{side}\"><{a}defRPr sz=\"1200\"/></{a}lvl1pPr></{a}lstStyle>"),
                )
            } else {
                (format!("<{a}bodyPr/>"), format!("<{a}lstStyle/>"))
            };
            let look = format!("<{a}rPr lang=\"{lang}\"/>");
            let para = match kind {
                0 => dated(&a, &want.date.clone().unwrap_or_default(), &look, ""),
                1 => want.footer.as_deref().unwrap_or_default().split('\n').map(|l| format!("<{a}p>{}</{a}p>", run(&a, l, &look))).collect(),
                _ => format!("<{a}p><{a}fld id=\"{{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}}\" type=\"slidenum\">{look}<{a}t>{}</{a}t></{a}fld></{a}p>", index + 1),
            };
            let name = nv.and_then(|v| child(&above[0], v, "cNvPr")).and_then(|c| above[0].plain(c, "name")).map_or_else(|| format!("{} {id}", NAMES[es][kind]), |n| n.into_owned());
            out.push_str(&format!(
                "<{p}sp><{p}nvSpPr><{p}cNvPr id=\"{id}\" name=\"{}\"/><{p}cNvSpPr><{a}spLocks noGrp=\"1\"/></{p}cNvSpPr><{p}nvPr><{p}ph{ph}/></{p}nvPr></{p}nvSpPr><{p}spPr>{}</{p}spPr><{p}txBody>{body}{list}{para}</{p}txBody></{p}sp>",
                escape_attr(&name),
                place.unwrap_or_default()
            ));
        }
        let mut patch = Patch::new(&doc);
        let end = child(&doc, root, "extLst").map_or(doc.inner(root).end, |e| doc.span(e).start);
        let bound = doc.root_decls().iter().any(|(_, u)| crate::ns::classify(u) == crate::ns::Ns::A);
        if !bound {
            out = out.replace(&format!("<{p}sp>"), &format!("<{p}sp xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">"));
        }
        patch.replace(end..end, out);
        let out = patch.finish();
        self.put(slide, out)
    }
}

fn run(a: &str, text: &str, look: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    format!("<{a}r>{look}<{a}t>{}</{a}t></{a}r>", escape_text(text))
}

fn dated(a: &str, date: &Dated, look: &str, before: &str) -> String {
    let inner = if date.auto {
        format!("<{a}fld id=\"{{5BCAD085-E8A6-8845-BD4E-CB4CCA059FC4}}\" type=\"datetime1\">{look}<{a}t>{}</{a}t></{a}fld>", escape_text(&date.text))
    } else {
        run(a, &date.text, look)
    };
    format!("<{a}p>{before}{inner}</{a}p>")
}
