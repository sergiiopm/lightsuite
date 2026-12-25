//! Text of a shape: reading it, and replacing it by touching the fewest runs.

use crate::deck::{a_prefix, bind, child};
use crate::error::{Error, Result};
use crate::xml::{escape_text, Doc, Id, Patch};

/// Stands for inline content without text of its own, such as an equation.
pub const OBJECT: char = '\u{fffc}';

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Run,
    Break,
    Field,
    Opaque,
}

struct Item {
    node: Id,
    kind: Kind,
    text: Vec<char>,
}

fn items(doc: &Doc, p: Id) -> Vec<Item> {
    let mut out = Vec::new();
    for n in doc.elements(p) {
        let text = || child(doc, n, "t").map(|t| doc.text_of(t).chars().collect()).unwrap_or_default();
        let (kind, text) = match doc.local(n) {
            "pPr" | "endParaRPr" => continue,
            "r" => (Kind::Run, text()),
            "fld" => (Kind::Field, text()),
            "br" => (Kind::Break, vec!['\u{b}']),
            _ => (Kind::Opaque, vec![OBJECT]),
        };
        out.push(Item { node: n, kind, text });
    }
    out
}

fn paragraphs(doc: &Doc, body: Id) -> Vec<Id> {
    doc.elements(body).filter(|&p| doc.local(p) == "p").collect()
}

fn line(doc: &Doc, p: Id) -> Vec<char> {
    items(doc, p).into_iter().flat_map(|i| i.text).collect()
}

pub fn plain(doc: &Doc, body: Id) -> String {
    paragraphs(doc, body).iter().map(|&p| line(doc, p).into_iter().collect::<String>()).collect::<Vec<_>>().join("\n")
}

fn common<T: PartialEq>(a: &[T], b: &[T]) -> (usize, usize) {
    let head = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let tail = a[head..].iter().rev().zip(b[head..].iter().rev()).take_while(|(x, y)| x == y).count();
    (head, tail)
}

pub fn replace(doc: &Doc, patch: &mut Patch, body: Id, new: &str) -> Result<()> {
    let paras = paragraphs(doc, body);
    let old: Vec<Vec<char>> = paras.iter().map(|&p| line(doc, p)).collect();
    let new: Vec<Vec<char>> = new.replace('\r', "").split('\n').map(|l| l.chars().collect()).collect();
    let (head, tail) = common(&old, &new);
    let (old_mid, new_mid) = (head..old.len() - tail, &new[head..new.len() - tail]);
    let empty = |i: &Item| i.kind == Kind::Field && i.text.is_empty();
    if !old_mid.is_empty() && !new_mid.is_empty() && old_mid.len().max(new_mid.len()) > 1 && !old_mid.clone().any(|i| items(doc, paras[i]).iter().any(empty)) {
        // Lines were split or joined.
        let xml = crate::para::rearrange(doc, &paras[old_mid.clone()], new_mid, &a_prefix(doc));
        let xml = xml.ok_or_else(|| Error::Invalid("the text holds an object that cannot be removed here".into()))?;
        patch.replace(doc.span(paras[head]), bind(doc, xml));
        for i in old_mid.skip(1) {
            patch.remove(paras[i]);
        }
        return Ok(());
    }
    let both = old_mid.len().min(new_mid.len());
    for (i, want) in new_mid.iter().enumerate().take(both) {
        edit(doc, patch, paras[head + i], want)?;
    }
    for i in head + both..old_mid.end {
        if old[i].contains(&OBJECT) {
            return Err(Error::Invalid("the text holds an object that cannot be removed here".into()));
        }
        patch.remove(paras[i]);
    }
    if new_mid.len() > both {
        // New paragraphs look like the one before them.
        let model = paras[(head + both).saturating_sub(1).min(paras.len() - 1)];
        let at = if head + both == 0 { doc.span(model).start } else { doc.span(model).end };
        let a = a_prefix(doc);
        let mut xml = String::new();
        for want in &new_mid[both..] {
            let ppr = child(doc, model, "pPr").map_or("", |n| &doc.src[doc.span(n)]);
            // The mark at the end may keep another size than the text people see.
            let end = child(doc, model, "endParaRPr");
            let run = items(doc, model).into_iter().rev().find(|i| i.kind == Kind::Run);
            let props = run.map_or(end, |i| child(doc, i.node, "rPr"));
            let props = run_props(doc, props, &a);
            // Without letters, it says how those to come will be.
            let end = if want.is_empty() { props.replace("rPr", "endParaRPr") } else { String::new() };
            xml.push_str(&format!("<{a}p>{ppr}{}{end}</{a}p>", runs(want, &props, &a)?));
        }
        patch.replace(at..at, bind(doc, xml));
    }
    Ok(())
}

/// Run properties copied from another element, as `rPr`. Links stay behind.
fn run_props(doc: &Doc, from: Option<Id>, a: &str) -> String {
    let Some(from) = from else { return String::new() };
    let mut inner = String::new();
    for c in doc.elements(from).filter(|&c| !doc.local(c).starts_with("hlink")) {
        inner.push_str(&doc.src[doc.span(c)]);
    }
    let attrs: String =
        doc.attrs(from).iter().map(|t| format!(" {}=\"{}\"", t.name, crate::xml::escape_attr(&doc.attr_value(t)))).collect();
    format!("<{a}rPr{attrs}>{inner}</{a}rPr>")
}

fn runs(text: &[char], props: &str, a: &str) -> Result<String> {
    if text.contains(&OBJECT) {
        return Err(Error::Invalid("objects cannot be typed".into()));
    }
    let mut out = String::new();
    for (i, piece) in text.split(|&c| c == '\u{b}').enumerate() {
        if i > 0 {
            out.push_str(&format!("<{a}br>{props}</{a}br>"));
        }
        if !piece.is_empty() {
            out.push_str(&format!("<{a}r>{props}<{a}t>{}</{a}t></{a}r>", escape_text(&piece.iter().collect::<String>())));
        }
    }
    Ok(out)
}

/// Changes one paragraph. Runs outside the changed characters are not touched,
/// and new characters join the run they were typed in or after.
fn edit(doc: &Doc, patch: &mut Patch, p: Id, new: &[char]) -> Result<()> {
    let items = items(doc, p);
    let old: Vec<char> = items.iter().flat_map(|i| i.text.iter().copied()).collect();
    if old == new {
        return Ok(());
    }
    let (from, tail) = common(&old, new);
    let to = old.len() - tail;
    let inserted = &new[from..new.len() - tail];
    let a = a_prefix(doc);
    if items.is_empty() {
        let end = child(doc, p, "endParaRPr");
        let xml = runs(inserted, &run_props(doc, end, &a), &a)?;
        match end {
            Some(e) => patch.replace(doc.span(e).start..doc.span(e).start, bind(doc, xml)),
            None => patch.append(p, &bind(doc, xml)),
        }
        return Ok(());
    }
    // Where the new characters go: a run being changed, or else the run that
    // ends there, or the one that starts there.
    let mut spans = Vec::new();
    let mut at = 0;
    for i in &items {
        spans.push(at..at + i.text.len());
        at += i.text.len();
    }
    let run = |i: &usize| items[*i].kind == Kind::Run;
    let all = 0..items.len();
    let host = all
        .clone()
        .filter(run)
        .find(|&i| spans[i].start < to && spans[i].end > from)
        .or_else(|| all.clone().filter(run).find(|&i| spans[i].end == from))
        .or_else(|| all.clone().filter(run).find(|&i| spans[i].start == to));
    let mut done = inserted.is_empty();
    for (i, item) in items.iter().enumerate() {
        let s = spans[i].clone();
        let touched = s.start < to && s.end > from;
        if !touched && host != Some(i) {
            // No run to join: the text goes in one of its own.
            if !done && host.is_none() && s.start >= from {
                let props = child(doc, item.node, "rPr").or_else(|| child(doc, p, "endParaRPr"));
                let xml = runs(inserted, &run_props(doc, props, &a), &a)?;
                patch.replace(doc.span(item.node).start..doc.span(item.node).start, bind(doc, xml));
                done = true;
            }
            continue;
        }
        if item.kind == Kind::Opaque {
            return Err(Error::Invalid("the text holds an object that cannot be removed here".into()));
        }
        let mut keep: Vec<char> = old[s.start..s.end.min(from).max(s.start)].to_vec();
        if host == Some(i) {
            keep.extend(inserted);
            done = true;
        }
        keep.extend(&old[s.start.max(to).min(s.end)..s.end]);
        if keep == item.text {
            continue;
        }
        if keep.is_empty() {
            patch.remove(item.node);
        } else if item.kind == Kind::Run && !keep.contains(&'\u{b}') {
            if let Some(t) = child(doc, item.node, "t") {
                patch.set_inner(t, &escape_text(&keep.iter().collect::<String>()));
            }
        } else {
            // A field typed over becomes text, and a break splits its run.
            let props = child(doc, item.node, "rPr").map_or("", |n| &doc.src[doc.span(n)]);
            patch.replace(doc.span(item.node), bind(doc, runs(&keep, props, &a)?));
        }
    }
    if !done {
        let props = child(doc, p, "endParaRPr").or_else(|| items.last().and_then(|i| child(doc, i.node, "rPr")));
        let xml = runs(inserted, &run_props(doc, props, &a), &a)?;
        let at = items.last().map_or(doc.inner(p).end, |i| doc.span(i.node).end);
        patch.replace(at..at, bind(doc, xml));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"";

    fn change(body: &str, new: &str) -> Result<String> {
        let src = format!("<b {A}>{body}</b>");
        let doc = Doc::parse(&src).unwrap();
        let root = doc.root().unwrap();
        let mut patch = Patch::new(&doc);
        replace(&doc, &mut patch, root, new)?;
        let out = patch.finish();
        let doc = Doc::parse(&out).unwrap();
        assert_eq!(plain(&doc, doc.root().unwrap()), new, "{out}");
        Ok(out[src.find('>').unwrap() + 1..out.len() - 4].to_string())
    }

    const TWO: &str = "<a:p><a:r><a:rPr b=\"1\"/><a:t>Bold</a:t></a:r><a:r><a:rPr/><a:t> plain</a:t></a:r></a:p>";

    #[test]
    fn typing_only_touches_its_run() {
        assert_eq!(change(TWO, "Bold plainer").unwrap(), TWO.replace(" plain", " plainer"));
        assert_eq!(change(TWO, "Bolder plain").unwrap(), TWO.replace("Bold<", "Bolder<"));
        assert_eq!(change(TWO, "Bold").unwrap(), "<a:p><a:r><a:rPr b=\"1\"/><a:t>Bold</a:t></a:r></a:p>");
        assert_eq!(change(TWO, "Bold plain").unwrap(), TWO);
        assert_eq!(change(TWO, "Bo-ain").unwrap(), TWO.replace("Bold", "Bo-").replace(" plain", "ain"));
    }

    #[test]
    fn paragraphs_come_and_go() {
        let list = "<a:p><a:pPr lvl=\"1\"/><a:r><a:t>a</a:t></a:r></a:p><a:p><a:r><a:t>b</a:t></a:r></a:p>";
        assert_eq!(change(list, "b").unwrap(), "<a:p><a:r><a:t>b</a:t></a:r></a:p>");
        let more = change(list, "a\nnew & <x>\nb").unwrap();
        assert!(more.contains("<a:p><a:pPr lvl=\"1\"/><a:r><a:t>new &amp; &lt;x&gt;</a:t></a:r></a:p>"), "{more}");
        change(list, "").unwrap();
        change(list, "x\u{b}y\nb").unwrap();
        change("<a:p/>", "hello").unwrap();
        change("<a:p><a:endParaRPr lang=\"es\" sz=\"900\"/></a:p>", "hi").unwrap();
    }

    #[test]
    fn fields_breaks_and_objects() {
        let p = "<a:p><a:fld id=\"{1}\" type=\"slidenum\"><a:rPr/><a:t>4</a:t></a:fld><a:br/><a:r><a:t>x</a:t></a:r></a:p>";
        assert!(change(p, "4\u{b}xy").unwrap().contains("<a:fld"));
        assert!(!change(p, "45\u{b}x").unwrap().is_empty());
        change(p, "x").unwrap();
        let eq = "<a:p><a:r><a:t>x</a:t></a:r><a:m>?</a:m></a:p>";
        change(eq, "xy\u{fffc}").unwrap();
        assert!(change(eq, "x").is_err());
    }
}
