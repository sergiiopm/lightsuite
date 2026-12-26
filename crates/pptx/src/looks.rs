//! What makes some letters look as they do, behind a key. The page puts the key on each letter, so the look goes with
//! it when its line is split, joined, cut, pasted or undone, also to another slide or another deck.
//!
//! Bold, italic and links are not part of it, because the page says them by themselves. Neither is the language. That
//! letters are not bold where everything else is, is.

use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;
use std::sync::{LazyLock, Mutex};

use serde::Serialize;

use crate::para::{attribute, attributes, children, prefix};

/// Every look that was ever seen, of all the decks. The key comes from the look, so it is the same in all of them, and
/// one from another day is not taken for another one.
static KNOWN: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);

/// Said apart, or only for PowerPoint while it writes.
const APART: [&str; 9] = ["b", "i", "lang", "altLang", "dirty", "err", "smtClean", "smtId", "bmk"];

/// What the page needs to know of a look to show it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Look {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// Points.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    /// Only when they are not, where everything else is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strike: Option<bool>,
    /// As in `format::Letters`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Percent of a line, above or below it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub baseline: Option<f64>,
}

/// The attributes and the children that count, with the prefix `a:` whatever the file uses.
fn parts(props: &str) -> (Vec<(String, String)>, Vec<(String, String)>) {
    let mut attrs: Vec<(String, String)> =
        attributes(props).into_iter().filter(|(n, v)| (!APART.contains(n) || is_off(n, v)) && !n.starts_with("xmlns")).map(|(n, v)| (n.to_string(), if is_off(n, v) { "0" } else { v }.to_string())).collect();
    attrs.sort();
    let own = prefix(props);
    let inner = children(props).into_iter().filter(|(n, _)| !n.starts_with("hlink")).map(|(n, raw)| (n, renamed(&raw, &own, "a:"))).collect();
    (attrs, inner)
}

/// Not bold, or not italic, said aloud.
fn is_off(name: &str, value: &str) -> bool {
    matches!((name, value), ("b" | "i", "0" | "false"))
}

/// An element with another prefix for its names.
fn renamed(raw: &str, from: &str, to: &str) -> String {
    if from == to {
        return raw.to_string();
    }
    let mut out = String::with_capacity(raw.len());
    for (i, piece) in raw.split('<').enumerate() {
        if i == 0 {
            out.push_str(piece);
            continue;
        }
        let (slash, name) = piece.strip_prefix('/').map_or(("", piece), |p| ("/", p));
        let tag = name.split(['>', '/', ' ', '\t', '\n', '\r']).next().unwrap_or_default();
        out.push('<');
        out.push_str(slash);
        match name.strip_prefix(from) {
            Some(rest) if !from.is_empty() || !tag.contains(':') => {
                out.push_str(to);
                out.push_str(rest);
            }
            _ => out.push_str(name),
        }
    }
    out
}

/// Whether an element can go to another part: it names no relationship, nor a prefix that it does not declare.
fn travels(raw: &str) -> bool {
    let mut names = raw.split('<').skip(1).map(|t| t.trim_start_matches('/')).flat_map(|t| {
        let tag = t.split('>').next().unwrap_or_default();
        let (name, rest) = tag.split_once(char::is_whitespace).unwrap_or((tag, ""));
        let attrs = rest.split('=').filter_map(|a| a.rsplit(char::is_whitespace).next());
        std::iter::once(name).chain(attrs).filter_map(|n| n.split_once(':')).map(|n| n.0).collect::<Vec<_>>()
    });
    names.all(|p| matches!(p, "a" | "xmlns" | "xml") || p != "r" && raw.contains(&format!("xmlns:{p}=")))
}

/// The key of the look of some letters. None when it is the one of their place.
pub fn key(props: &str) -> Option<String> {
    let (attrs, inner) = parts(props);
    if attrs.is_empty() && inner.is_empty() {
        return None;
    }
    // FNV-1a.
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    let words = attrs.iter().flat_map(|(n, v)| [n.as_str(), "=", v.as_str(), "\0"]).chain(inner.iter().map(|c| c.1.as_str()));
    for b in words.flat_map(str::bytes) {
        hash = (hash ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    let key = format!("{hash:016x}");
    let mut known = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    if !known.contains_key(&key) {
        let attrs: String = attrs.iter().map(|(n, v)| format!(" {n}=\"{v}\"")).collect();
        let inner: String = inner.iter().filter(|c| travels(&c.1)).map(|c| c.1.as_str()).collect();
        known.insert(key.clone(), format!("<a:rPr{attrs}>{inner}</a:rPr>"));
    }
    Some(key)
}

/// The properties behind a key, for a part that never had them.
pub fn known(key: &str) -> Option<Rc<str>> {
    KNOWN.lock().unwrap_or_else(|e| e.into_inner()).get(key).map(|p| Rc::from(p.as_str()))
}

/// `now` with the look of other properties, or with the one of its place. Its language and its link stay.
pub fn dress(now: &str, look: Option<&str>, bold: bool, italic: bool, a: &str) -> String {
    let mut attrs: String = attributes(now).iter().filter(|(n, _)| matches!(*n, "lang" | "altLang")).map(|(n, v)| format!(" {n}=\"{v}\"")).collect();
    for (name, on) in [("b", bold), ("i", italic)] {
        let off = look.and_then(|l| attribute(l, name)).is_some_and(|v| is_off(name, v));
        if on || off {
            attrs.push_str(&format!(" {name}=\"{}\"", u8::from(on)));
        }
    }
    let mut inner = String::new();
    let mut end = String::new();
    let links: String = children(now).into_iter().filter(|c| c.0.starts_with("hlink")).map(|c| c.1).collect();
    if let Some(look) = look {
        attrs.extend(attributes(look).iter().filter(|(n, _)| !APART.contains(n)).map(|(n, v)| format!(" {n}=\"{v}\"")));
        let own = prefix(look);
        for (name, raw) in children(look).into_iter().filter(|c| !c.0.starts_with("hlink")) {
            // What goes after a link.
            let to = if matches!(name.as_str(), "rtl" | "extLst") { &mut end } else { &mut inner };
            to.push_str(&renamed(&raw, &own, a));
        }
    }
    let inner = inner + &links + &end;
    if inner.is_empty() { format!("<{a}rPr{attrs}/>") } else { format!("<{a}rPr{attrs}>{inner}</{a}rPr>") }
}

/// What the page needs to know of these keys.
pub fn describe<'k>(keys: impl Iterator<Item = &'k str>) -> BTreeMap<String, Look> {
    keys.filter_map(|k| Some((k.to_string(), read(&known(k)?)))).collect()
}

fn read(props: &str) -> Look {
    let mut out = Look::default();
    for (name, value) in attributes(props) {
        match name {
            "sz" => out.size = value.parse::<f64>().ok().map(|v| v / 100.0),
            "b" if is_off(name, value) => out.bold = Some(false),
            "i" if is_off(name, value) => out.italic = Some(false),
            "u" => out.underline = Some(value != "none"),
            "strike" => out.strike = Some(value != "noStrike"),
            "baseline" => out.baseline = value.trim_end_matches('%').parse::<f64>().ok().map(|v| if value.ends_with('%') { v } else { v / 1000.0 }),
            _ => {}
        }
    }
    for (name, raw) in children(props) {
        match name.as_str() {
            "latin" => out.font = attribute(&raw, "typeface").map(|f| crate::xml::unescape(f).into_owned()),
            "solidFill" => {
                out.color = crate::format::color_of(&raw);
            }
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const RED: &str = "<a:solidFill><a:srgbClr val=\"FF0000\"/></a:solidFill>";

    #[test]
    fn a_key_says_the_look_and_nothing_else() {
        assert_eq!(key("<a:rPr lang=\"es-ES\" b=\"1\" dirty=\"0\"><a:hlinkClick r:id=\"rId2\"/></a:rPr>"), None);
        assert_eq!(key(""), None);
        let red = key(&format!("<a:rPr lang=\"es-ES\" sz=\"2400\" u=\"sng\">{RED}</a:rPr>")).unwrap();
        assert_eq!(key(&format!("<a:rPr u=\"sng\" i=\"1\" sz=\"2400\" lang=\"en-US\" err=\"1\">{RED}</a:rPr>")).unwrap(), red);
        assert_eq!(key(&format!("<rPr u=\"sng\" sz=\"2400\">{}</rPr>", RED.replace("a:", ""))).unwrap(), red);
        assert_ne!(key(&format!("<a:rPr sz=\"2400\">{RED}</a:rPr>")).unwrap(), red);
        let seen = &describe([red.as_str()].into_iter())[&red];
        assert_eq!(*seen, Look { size: Some(24.0), underline: Some(true), color: Some("FF0000".into()), ..Look::default() });
    }

    #[test]
    fn letters_that_are_not_bold_say_it() {
        let off = key("<a:rPr b=\"0\" i=\"1\"/>").unwrap();
        assert_eq!(key("<a:rPr b=\"false\"/>").unwrap(), off);
        assert_eq!(key("<a:rPr b=\"1\"/>"), None);
        assert_eq!(dress("<a:rPr/>", known(&off).as_deref(), false, true, "a:"), "<a:rPr b=\"0\" i=\"1\"/>");
        assert_eq!(dress("<a:rPr/>", known(&off).as_deref(), true, false, "a:"), "<a:rPr b=\"1\"/>");
    }

    #[test]
    fn a_look_is_put_on_and_taken_off() {
        let now = "<a:rPr lang=\"es-ES\" b=\"1\" sz=\"900\" dirty=\"0\"><a:latin typeface=\"X\"/><a:hlinkClick r:id=\"rId2\"/></a:rPr>";
        let look = format!("<x:rPr lang=\"fr-FR\" u=\"sng\">{}<x:extLst/></x:rPr>", RED.replace("a:", "x:"));
        assert_eq!(dress(now, Some(&look), true, false, "a:"), format!("<a:rPr lang=\"es-ES\" b=\"1\" u=\"sng\">{RED}<a:hlinkClick r:id=\"rId2\"/><a:extLst/></a:rPr>"));
        assert_eq!(dress(now, None, true, false, "a:"), "<a:rPr lang=\"es-ES\" b=\"1\"><a:hlinkClick r:id=\"rId2\"/></a:rPr>");
        assert_eq!(dress("", None, false, false, "a:"), "<a:rPr/>");
    }

    #[test]
    fn what_belongs_to_a_part_does_not_leave_it() {
        let picture = "<a:rPr><a:blipFill><a:blip r:embed=\"rId7\"/></a:blipFill><a:latin typeface=\"X\"/></a:rPr>";
        assert_eq!(&*known(&key(picture).unwrap()).unwrap(), "<a:rPr><a:latin typeface=\"X\"/></a:rPr>");
        assert!(travels("<a:extLst><a:ext uri=\"{1}\"><z:y xmlns:z=\"urn:z\" z:b=\"1\"/></a:ext></a:extLst>"));
        assert!(!travels("<a:extLst><a:ext uri=\"{1}\"><z:y/></a:ext></a:extLst>"));
    }
}
