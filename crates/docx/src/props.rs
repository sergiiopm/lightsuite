//! Reading and canonical writing of run, paragraph and table properties.

use std::collections::BTreeMap;

use serde::de::DeserializeOwned;
use serde_json::{json, Map, Value};

use crate::elem::{element_name, is_false, leftovers, render, value_alias, E};
use crate::model::*;
use crate::ns::Ns;
use crate::theme::Theme;
use crate::xml::{escape_attr, local_name, Doc, Id};

pub fn is_on(doc: &Doc, id: Id) -> bool {
    !doc.val(id).is_some_and(|v| is_false(&v))
}

fn on(doc: &Doc, holder: Id, name: &str) -> Option<bool> {
    doc.wchild(holder, name).map(|c| is_on(doc, c))
}

/// A length in twips: a plain number or a universal measure such as `12pt`.
pub fn twips(v: &str) -> Option<i64> {
    measure(v, 20.0)
}

/// A number, or a universal measure converted to `per_point` units.
fn measure(v: &str, per_point: f64) -> Option<i64> {
    let v = v.trim();
    let digits = v.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let n: f64 = digits.parse().ok().filter(|n: &f64| n.is_finite())?;
    let factor = match &v[digits.len()..] {
        "" => 1.0,
        "pt" => per_point,
        "pc" | "pi" => 12.0 * per_point,
        "in" => 72.0 * per_point,
        "cm" => 72.0 / 2.54 * per_point,
        "mm" => 7.2 / 2.54 * per_point,
        _ => return None,
    };
    Some((n * factor).round().clamp(-1e9, 1e9) as i64)
}

pub fn int_attr(doc: &Doc, id: Id, name: &str) -> Option<i64> {
    doc.wattr(id, name).and_then(|v| twips(&v))
}

fn int_val(doc: &Doc, holder: Id, name: &str) -> Option<i64> {
    doc.wchild(holder, name).and_then(|c| int_attr(doc, c, "val"))
}

pub fn str_val(doc: &Doc, holder: Id, name: &str) -> Option<String> {
    doc.wchild(holder, name).and_then(|c| doc.val(c)).map(|v| v.into_owned())
}

fn color_value(v: &str) -> String {
    if v.eq_ignore_ascii_case("auto") {
        "auto".into()
    } else {
        v.to_ascii_uppercase()
    }
}

/// A color attribute, falling back to its theme color.
fn color_attr(doc: &Doc, id: Id, name: &str, theme_name: &str, theme: &Theme) -> Option<String> {
    let direct = doc.wattr(id, name).map(|v| color_value(&v));
    if let Some(v) = direct.as_ref().filter(|v| *v != "auto") {
        return Some(v.clone());
    }
    let (tint, shade) = if theme_name == "themeFill" { ("themeFillTint", "themeFillShade") } else { ("themeTint", "themeShade") };
    let themed =
        doc.wattr(id, theme_name).and_then(|c| theme.word_color(&c, doc.wattr(id, tint).as_deref(), doc.wattr(id, shade).as_deref()));
    themed.or(direct)
}

fn shading(doc: &Doc, holder: Id, theme: &Theme) -> Option<String> {
    let shd = doc.wchild(holder, "shd")?;
    if doc.val(shd).as_deref() == Some("solid") {
        return color_attr(doc, shd, "color", "themeColor", theme);
    }
    Some(color_attr(doc, shd, "fill", "themeFill", theme).unwrap_or_else(|| "auto".into()))
}

fn shading_e(fill: &str) -> E {
    E::val("shd", "clear").attr("color", "auto").attr("fill", fill)
}

// Run properties

pub fn read_run(doc: &Doc, rpr: Id, theme: &Theme) -> RunProps {
    let mut p = RunProps::default();
    for c in doc.elements(rpr) {
        let Some(name) = doc.w(c) else { continue };
        match name {
            "b" => p.bold = Some(is_on(doc, c)),
            "i" => p.italic = Some(is_on(doc, c)),
            "strike" => p.strike = Some(is_on(doc, c)),
            "dstrike" => p.double_strike = Some(is_on(doc, c)),
            "caps" => p.caps = Some(is_on(doc, c)),
            "smallCaps" => p.small_caps = Some(is_on(doc, c)),
            "vanish" => p.hidden = Some(is_on(doc, c)),
            "u" => {
                p.underline = doc
                    .val(c)
                    .map(|style| Underline { style: style.into_owned(), color: color_attr(doc, c, "color", "themeColor", theme) });
            }
            "color" => p.color = color_attr(doc, c, "val", "themeColor", theme),
            "highlight" => p.highlight = doc.val(c).map(|v| v.into_owned()),
            "shd" => p.shading = shading(doc, rpr, theme),
            "rFonts" => p.font = font(doc, c, theme),
            "sz" => p.size = doc.val(c).and_then(|v| measure(&v, 2.0)),
            "vertAlign" => p.vert_align = doc.val(c).filter(|v| matches!(v.as_ref(), "superscript" | "subscript")).map(|v| v.into_owned()),
            "spacing" => p.letter_spacing = int_attr(doc, c, "val"),
            "lang" => p.lang = doc.val(c).map(|v| v.into_owned()),
            _ => {}
        }
    }
    p
}

/// The formatting of a style or of the document defaults, with the kerning and the
/// ligatures that runs keep raw.
pub fn read_style_run(doc: &Doc, rpr: Id, theme: &Theme) -> RunProps {
    let ligatures = doc.elements(rpr).find(|&c| doc.ns(c) == Ns::W14 && doc.local(c) == "ligatures");
    RunProps {
        kern: doc.wchild(rpr, "kern").and_then(|c| doc.val(c)).and_then(|v| measure(&v, 2.0)),
        ligatures: ligatures.map(|c| {
            let kinds = doc.attrs(c).iter().find(|a| local_name(a.name) == "val").map(|a| doc.attr_value(a));
            kinds.is_some_and(|v| v == "all" || v.starts_with("standard"))
        }),
        ..read_run(doc, rpr, theme)
    }
}

fn font(doc: &Doc, id: Id, theme: &Theme) -> Option<String> {
    let themed = |name: &str| doc.wattr(id, name).and_then(|v| theme.font(&v).map(str::to_string));
    let direct = |name: &str| doc.wattr(id, name).filter(|v| !v.is_empty()).map(|v| v.into_owned());
    themed("asciiTheme").or_else(|| direct("ascii")).or_else(|| themed("hAnsiTheme")).or_else(|| direct("hAnsi"))
}

/// Canonical elements for run properties.
pub fn run_elements(style: Option<&str>, p: &RunProps) -> Vec<E> {
    let mut out = Vec::new();
    if let Some(s) = style {
        out.push(E::val("rStyle", s));
    }
    if let Some(f) = &p.font {
        out.push(E::new("rFonts").attr("ascii", f).attr("hAnsi", f).attr("cs", f));
    }
    let mut toggle = |name, twin: Option<&'static str>, v: Option<bool>| {
        if let Some(v) = v {
            out.push(E::on(name, v));
            out.extend(twin.map(|t| E::on(t, v)));
        }
    };
    toggle("b", Some("bCs"), p.bold);
    toggle("i", Some("iCs"), p.italic);
    toggle("caps", None, p.caps);
    toggle("smallCaps", None, p.small_caps);
    toggle("strike", None, p.strike);
    toggle("dstrike", None, p.double_strike);
    toggle("vanish", None, p.hidden);
    out.extend(p.color.as_ref().map(|v| E::val("color", v)));
    out.extend(p.letter_spacing.map(|v| E::val("spacing", v)));
    out.extend(p.kern.map(|v| E::val("kern", v)));
    if let Some(v) = p.size {
        out.push(E::val("sz", v));
        out.push(E::val("szCs", v));
    }
    out.extend(p.highlight.as_ref().map(|v| E::val("highlight", v)));
    out.extend(p.underline.as_ref().map(|u| E::val("u", &u.style).opt("color", u.color.as_ref())));
    out.extend(p.shading.as_ref().map(|v| shading_e(v)));
    out.extend(p.vert_align.as_ref().map(|v| E::val("vertAlign", v)));
    out.extend(p.lang.as_ref().map(|v| E::val("lang", v)));
    out.extend(p.ligatures.map(|v| E::new("w14:ligatures").attr("w14:val", if v { "standardContextual" } else { "none" })));
    out
}

/// Marks for a run, including `charStyle`, `rawRPr` and `formatChange`.
pub fn run_marks(doc: &Doc, rpr: Id, theme: &Theme) -> Vec<Mark> {
    let p = read_run(doc, rpr, theme);
    let style = str_val(doc, rpr, "rStyle");
    let raw = leftovers(&run_elements(style.as_deref(), &p), doc, rpr, &["rPrChange"]);
    let mut marks = Vec::new();
    marks.extend(style.map(|s| Mark::new("charStyle").with("styleId", s)));
    marks.extend(props_marks(&p));
    if !raw.is_empty() {
        marks.push(Mark::new("rawRPr").with("xml", raw));
    }
    if let Some(c) = doc.wchild(rpr, "rPrChange") {
        let mut mark = Mark::new("formatChange");
        mark.attrs = change_attrs(doc, c, true);
        if let Some(b) = doc.wchild(c, "rPr") {
            let mut before = to_map(&read_run(doc, b, theme));
            before.extend(str_val(doc, b, "rStyle").map(|s| ("charStyle".to_string(), s.into())));
            mark.attrs.insert("before".into(), before.into());
        }
        marks.push(mark);
    }
    marks
}

fn props_marks(p: &RunProps) -> Vec<Mark> {
    let mut out = Vec::new();
    for (name, v) in [
        ("bold", p.bold),
        ("italic", p.italic),
        ("strike", p.strike),
        ("doubleStrike", p.double_strike),
        ("caps", p.caps),
        ("smallCaps", p.small_caps),
        ("hidden", p.hidden),
    ] {
        out.extend(v.map(|v| Mark::new(name).with("on", v)));
    }
    out.extend(p.underline.as_ref().map(|u| Mark::new("underline").with("style", u.style.as_str()).with("color", u.color.clone())));
    out.extend(p.font.as_ref().map(|v| Mark::new("font").with("name", v.as_str())));
    for (name, v) in
        [("color", &p.color), ("highlight", &p.highlight), ("shading", &p.shading), ("vertAlign", &p.vert_align), ("lang", &p.lang)]
    {
        out.extend(v.as_ref().map(|v| Mark::new(name).with("value", v.as_str())));
    }
    out.extend(p.size.map(|v| Mark::new("size").with("value", v)));
    out.extend(p.letter_spacing.map(|v| Mark::new("letterSpacing").with("value", v)));
    out
}

/// `(properties, character style, raw)` back from marks.
pub fn marks_run(marks: &[Mark]) -> (RunProps, Option<&str>, &str) {
    let mut p = RunProps::default();
    let mut style = None;
    let mut raw = "";
    for m in marks {
        let on = || Some(m.attrs.get("on").and_then(Value::as_bool).unwrap_or(true));
        let value = || m.str("value").map(str::to_string);
        let number = || m.attrs.get("value").and_then(as_int);
        match m.kind.as_str() {
            "bold" => p.bold = on(),
            "italic" => p.italic = on(),
            "strike" => p.strike = on(),
            "doubleStrike" => p.double_strike = on(),
            "caps" => p.caps = on(),
            "smallCaps" => p.small_caps = on(),
            "hidden" => p.hidden = on(),
            "underline" => {
                p.underline =
                    Some(Underline { style: m.str("style").unwrap_or("single").to_string(), color: m.str("color").map(str::to_string) })
            }
            "font" => p.font = m.str("name").map(str::to_string),
            "color" => p.color = value(),
            "highlight" => p.highlight = value(),
            "shading" => p.shading = value(),
            "vertAlign" => p.vert_align = value(),
            "lang" => p.lang = value(),
            "size" => p.size = number(),
            "letterSpacing" => p.letter_spacing = number(),
            "charStyle" => style = m.str("styleId"),
            "rawRPr" => raw = m.str("xml").unwrap_or(""),
            _ => {}
        }
    }
    (p, style, raw)
}

/// `w:rPrChange` for a tracked formatting change made in the editor.
fn format_change(m: &Mark, theme: &Theme, strict: bool) -> String {
    if let Some(raw) = m.str("raw").filter(|r| !r.is_empty()) {
        return raw.to_string();
    }
    let before = m.attrs.get("before").and_then(Value::as_object).cloned().unwrap_or_default();
    let style = before.get("charStyle").and_then(Value::as_str);
    let inner = render_run(style, &lenient(&before), "", Vec::new(), theme, strict);
    change_record("rPrChange", "rPr", &m.attrs, &inner)
}

fn change_record(name: &str, holder: &str, change: &Attrs, inner: &str) -> String {
    let get = |k: &str| {
        change.get(k).and_then(|v| v.as_str().map(str::to_string).or_else(|| as_int(v).map(|n| n.to_string()))).unwrap_or_default()
    };
    let date = get("date");
    let date = if date.is_empty() { String::new() } else { format!(" w:date=\"{}\"", escape_attr(&date)) };
    format!(
        "<w:{name} w:id=\"{}\" w:author=\"{}\"{date}><w:{holder}>{inner}</w:{holder}></w:{name}>",
        escape_attr(&get("id")),
        escape_attr(&get("author"))
    )
}

/// Content of `w:rPr` for a set of marks.
pub fn render_marks(marks: &[Mark], theme: &Theme, strict: bool) -> String {
    let (p, style, raw) = marks_run(marks);
    let extra = marks
        .iter()
        .filter(|m| m.kind == "formatChange")
        .map(|m| ("rPrChange".to_string(), format_change(m, theme, strict)))
        .take(1)
        .collect();
    render_run(style, &p, raw, extra, theme, strict)
}

/// Content of `w:rPr`.
pub fn render_run(style: Option<&str>, p: &RunProps, raw: &str, extra: Vec<(String, String)>, theme: &Theme, strict: bool) -> String {
    render("rPr", &run_elements(style, p), raw, strict, |d| run_elements(str_val(d, 0, "rStyle").as_deref(), &read_run(d, 0, theme)), extra)
}

/// `{id, author, date, raw}` of a revision element. `raw` appears when the
/// element says more than that: its whole source for property changes, only its
/// start tag for insertions and deletions.
pub fn change_attrs(doc: &Doc, id: Id, whole: bool) -> Attrs {
    let mut m = Map::new();
    for name in ["id", "author", "date"] {
        if let Some(v) = doc.wattr(id, name) {
            m.insert(name.into(), v.into_owned().into());
        }
    }
    if whole {
        m.insert("raw".into(), doc.raw(id).into());
    } else if !matches!(doc.w(id), Some("ins" | "del")) || doc.attrs(id).len() != m.len() {
        // A bare start tag, closed.
        let raw = doc.raw(id);
        let tag = raw[..raw.find('>').unwrap_or(raw.len() - 1)].trim_end_matches('/').to_string();
        m.insert("raw".into(), format!("{tag}/>").into());
    }
    m
}

/// Element name a tracked change is written with.
pub fn change_element(change: &Attrs, insertion: bool) -> &'static str {
    let raw = change.get("raw").and_then(Value::as_str).unwrap_or("");
    let name = raw.split([' ', '/', '>']).next().unwrap_or("");
    match (insertion, name.rsplit([':', '<']).next().unwrap_or("")) {
        (true, "moveTo") => "moveTo",
        (true, _) => "ins",
        (false, "moveFrom") => "moveFrom",
        (false, _) => "del",
    }
}

fn change_e(change: &Value, insertion: bool) -> Option<E> {
    let m = change.as_object()?;
    let get = |k: &str| m.get(k).and_then(|v| v.as_str().map(str::to_string).or_else(|| as_int(v).map(|n| n.to_string())));
    Some(E::new(change_element(m, insertion)).opt("id", get("id")).opt("author", get("author")).opt("date", get("date")))
}

/// The `ins`/`del` markers of a paragraph mark or table row.
pub fn change_elements(change: Option<&Value>) -> Vec<E> {
    let Some(change) = change else { return Vec::new() };
    let one = |k: &str, ins| change.get(k).and_then(|c| change_e(c, ins));
    one("insertion", true).into_iter().chain(one("deletion", false)).collect()
}

/// Reads `insertion`, `deletion` and `format` changes below a properties
/// element.
pub fn read_change(doc: &Doc, holder: Option<Id>, format: Option<Id>) -> Option<Value> {
    let mut out = Map::new();
    for c in holder.into_iter().flat_map(|h| doc.elements(h)) {
        let key = match doc.w(c) {
            Some("ins" | "moveTo") => "insertion",
            Some("del" | "moveFrom") => "deletion",
            _ => continue,
        };
        out.insert(key.into(), change_attrs(doc, c, false).into());
    }
    if let Some(f) = format {
        out.insert("format".into(), change_attrs(doc, f, true).into());
    }
    (!out.is_empty()).then_some(Value::Object(out))
}

// Paragraph properties

const ALIGNS: &[(&str, &str)] = &[
    ("left", "left"),
    ("center", "center"),
    ("right", "right"),
    ("both", "justify"),
    ("distribute", "justify"),
    ("thaiDistribute", "justify"),
    ("lowKashida", "justify"),
    ("mediumKashida", "justify"),
    ("highKashida", "justify"),
];

/// Word's automatic (HTML-like) paragraph spacing: 14 pt.
const AUTO_SPACING: i64 = 280;

pub fn read_paragraph(doc: &Doc, ppr: Id, theme: &Theme) -> ParagraphProps {
    let mut p = ParagraphProps::default();
    for c in doc.elements(ppr) {
        let Some(name) = doc.w(c) else { continue };
        match name {
            "jc" => {
                let v = doc.val(c).unwrap_or_default();
                let v = value_alias("jc", &v).to_string();
                p.align = ALIGNS.iter().find(|(w, _)| *w == v).map(|(_, a)| a.to_string());
            }
            "ind" => {
                p.indent_left = int_attr(doc, c, "left").or_else(|| int_attr(doc, c, "start"));
                p.indent_right = int_attr(doc, c, "right").or_else(|| int_attr(doc, c, "end"));
                p.first_line = int_attr(doc, c, "hanging").map(|v| -v).or_else(|| int_attr(doc, c, "firstLine"));
            }
            "spacing" => {
                let auto = |n: &str| doc.wattr(c, n).is_some_and(|v| !is_false(&v));
                p.space_before = if auto("beforeAutospacing") { Some(AUTO_SPACING) } else { int_attr(doc, c, "before") };
                p.space_after = if auto("afterAutospacing") { Some(AUTO_SPACING) } else { int_attr(doc, c, "after") };
                p.line = int_attr(doc, c, "line")
                    .map(|value| Line { value, rule: doc.wattr(c, "lineRule").map_or("auto".into(), |r| r.into_owned()) });
            }
            "contextualSpacing" => p.contextual_spacing = Some(is_on(doc, c)),
            "keepNext" => p.keep_next = Some(is_on(doc, c)),
            "keepLines" => p.keep_lines = Some(is_on(doc, c)),
            "pageBreakBefore" => p.page_break_before = Some(is_on(doc, c)),
            "widowControl" => p.widow_control = Some(is_on(doc, c)),
            "outlineLvl" => p.outline_level = int_attr(doc, c, "val").filter(|v| (0..=8).contains(v)),
            "shd" => p.shading = shading(doc, ppr, theme),
            "pBdr" => {
                p.borders = Some(read_borders(doc, c, &["top", "bottom", "left", "right", "between"], theme)).filter(|b| !b.is_empty())
            }
            "tabs" => p.tabs = Some(doc.elements(c).filter(|&t| doc.w(t) == Some("tab")).filter_map(|t| read_tab(doc, t)).collect()),
            "numPr" => {
                if let Some(num_id) = str_val(doc, c, "numId") {
                    p.numbering = Some((num_id != "0").then(|| NumRef { num_id, level: int_val(doc, c, "ilvl").unwrap_or(0).clamp(0, 8) }));
                }
            }
            _ => {}
        }
    }
    p
}

fn read_tab(doc: &Doc, t: Id) -> Option<TabStop> {
    let align = doc.val(t)?;
    let align = match value_alias("tab", &align) {
        "num" => "left",
        a => a,
    };
    if !matches!(align, "left" | "center" | "right" | "decimal" | "bar" | "clear") {
        return None;
    }
    let leader = doc.wattr(t, "leader").filter(|l| l != "none").map(|l| if l == "heavy" { "underscore".into() } else { l.into_owned() });
    Some(TabStop { pos: int_attr(doc, t, "pos")?, align: align.to_string(), leader })
}

pub fn read_borders(doc: &Doc, holder: Id, sides: &[&str], theme: &Theme) -> Borders {
    let mut out = BTreeMap::new();
    for c in doc.elements(holder) {
        let name = element_name(doc, c);
        if doc.ns(c) == Ns::W && sides.contains(&name) {
            out.insert(
                name.to_string(),
                Border {
                    style: doc.val(c).map_or("none".into(), |v| v.into_owned()),
                    size: int_attr(doc, c, "sz").unwrap_or(0),
                    space: int_attr(doc, c, "space"),
                    color: color_attr(doc, c, "color", "themeColor", theme).unwrap_or_else(|| "auto".into()),
                },
            );
        }
    }
    out
}

fn borders_e(name: &'static str, borders: &Borders, sides: &[&'static str]) -> E {
    let mut e = E::new(name);
    for side in sides {
        if let Some(b) = borders.get(*side) {
            let color = if b.color.is_empty() { "auto" } else { &b.color };
            e.kids.push(E::val(side, &b.style).attr("sz", b.size).opt("space", b.space).attr("color", color));
        }
    }
    e
}

pub fn paragraph_elements(style: Option<&str>, p: &ParagraphProps, mark: Vec<E>) -> Vec<E> {
    let mut out = Vec::new();
    out.extend(style.map(|s| E::val("pStyle", s)));
    for (name, v) in [
        ("keepNext", p.keep_next),
        ("keepLines", p.keep_lines),
        ("pageBreakBefore", p.page_break_before),
        ("widowControl", p.widow_control),
    ] {
        out.extend(v.map(|v| E::on(name, v)));
    }
    if let Some(n) = &p.numbering {
        let (id, level) = n.as_ref().map_or(("0", 0), |n| (n.num_id.as_str(), n.level));
        out.push(E::new("numPr").kid(E::val("ilvl", level)).kid(E::val("numId", id)));
    }
    if let Some(b) = p.borders.as_ref().filter(|b| !b.is_empty()) {
        out.push(borders_e("pBdr", b, &["top", "left", "bottom", "right", "between"]));
    }
    out.extend(p.shading.as_ref().map(|v| shading_e(v)));
    if let Some(tabs) = p.tabs.as_ref().filter(|t| !t.is_empty()) {
        let mut e = E::new("tabs");
        let mut tabs = tabs.clone();
        tabs.sort_by_key(|t| t.pos);
        e.kids = tabs.iter().map(|t| E::val("tab", &t.align).opt("leader", t.leader.as_ref()).attr("pos", t.pos)).collect();
        out.push(e);
    }
    if p.space_before.is_some() || p.space_after.is_some() || p.line.is_some() {
        let mut e = E::new("spacing").opt("before", p.space_before).opt("after", p.space_after);
        if let Some(l) = &p.line {
            e = e.attr("line", l.value).attr("lineRule", if l.rule.is_empty() { "auto" } else { &l.rule });
        }
        out.push(e);
    }
    if p.indent_left.is_some() || p.indent_right.is_some() || p.first_line.is_some() {
        let mut e = E::new("ind").opt("left", p.indent_left).opt("right", p.indent_right);
        e = match p.first_line {
            Some(v) if v < 0 => e.attr("hanging", -v),
            v => e.opt("firstLine", v),
        };
        out.push(e);
    }
    out.extend(p.contextual_spacing.map(|v| E::on("contextualSpacing", v)));
    out.extend(p.align.as_ref().map(|a| E::val("jc", if a == "justify" { "both" } else { a })));
    out.extend(p.outline_level.map(|v| E::val("outlineLvl", v)));
    if !mark.is_empty() {
        out.push(E { name: "rPr", attrs: Vec::new(), kids: mark });
    }
    out
}

fn mark_elements(doc: &Doc, ppr: Id, theme: &Theme) -> Vec<E> {
    let Some(r) = doc.wchild(ppr, "rPr") else { return Vec::new() };
    let mut out = change_elements(read_change(doc, Some(r), None).as_ref());
    out.extend(run_elements(None, &read_run(doc, r, theme)));
    out
}

/// Paragraph node attributes, without `sectionId`.
pub fn paragraph_attrs(doc: &Doc, ppr: Id, theme: &Theme) -> Attrs {
    let p = read_paragraph(doc, ppr, theme);
    let style = str_val(doc, ppr, "pStyle");
    let raw = leftovers(&paragraph_elements(style.as_deref(), &p, mark_elements(doc, ppr, theme)), doc, ppr, &["sectPr", "pPrChange"]);
    let mut attrs = to_map(&p);
    // Null would read as "inherited" in a node, so removal is numId "0".
    if p.numbering == Some(None) {
        attrs.insert("numbering".into(), json!({"numId": "0", "level": 0}));
    }
    if let Some(s) = style {
        attrs.insert("styleId".into(), s.into());
    }
    let rpr = doc.wchild(ppr, "rPr");
    if let Some(r) = rpr {
        let run = to_map(&read_run(doc, r, theme));
        if !run.is_empty() {
            attrs.insert("markRun".into(), run.into());
        }
    }
    let format = doc.wchild(ppr, "pPrChange");
    if let Some(mut c) = read_change(doc, rpr, format) {
        if let Some(b) = format.and_then(|f| doc.wchild(f, "pPr")) {
            let mut before = to_map(&read_paragraph(doc, b, theme));
            before.extend(str_val(doc, b, "pStyle").map(|s| ("styleId".to_string(), s.into())));
            c["format"]["before"] = before.into();
        }
        attrs.insert("change".into(), c);
    }
    if !raw.is_empty() {
        attrs.insert("rawPPr".into(), raw.into());
    }
    attrs
}

/// Content of `w:pPr` from paragraph node attributes.
pub fn render_paragraph_attrs(attrs: &Attrs, sect_pr: Option<String>, theme: &Theme, strict: bool) -> String {
    let p: ParagraphProps = lenient(attrs);
    let change = attrs.get("change").filter(|c| !c.is_null());
    let mark: RunProps = attrs.get("markRun").and_then(Value::as_object).map(lenient).unwrap_or_default();
    let mut mark_e = change_elements(change);
    mark_e.extend(run_elements(None, &mark));
    let style = attrs.get("styleId").and_then(Value::as_str);
    let raw = attrs.get("rawPPr").and_then(Value::as_str).unwrap_or("");
    let mut extra: Vec<(String, String)> = sect_pr.into_iter().map(|s| ("sectPr".to_string(), s)).collect();
    if let Some(f) = change.and_then(|c| c.get("format")).and_then(Value::as_object) {
        let xml = f.get("raw").and_then(Value::as_str).filter(|r| !r.is_empty()).map(str::to_string).unwrap_or_else(|| {
            let before = f.get("before").and_then(Value::as_object).cloned().unwrap_or_default();
            let style = before.get("styleId").and_then(Value::as_str);
            let inner = render_paragraph(style, &lenient(&before), Vec::new(), "", Vec::new(), theme, strict);
            change_record("pPrChange", "pPr", f, &inner)
        });
        extra.push(("pPrChange".into(), xml));
    }
    render_paragraph(style, &p, mark_e, raw, extra, theme, strict)
}

pub fn render_paragraph(
    style: Option<&str>,
    p: &ParagraphProps,
    mark: Vec<E>,
    raw: &str,
    extra: Vec<(String, String)>,
    theme: &Theme,
    strict: bool,
) -> String {
    let old = |d: &Doc| paragraph_elements(str_val(d, 0, "pStyle").as_deref(), &read_paragraph(d, 0, theme), mark_elements(d, 0, theme));
    render("pPr", &paragraph_elements(style, p, mark), raw, strict, old, extra)
}

pub fn to_map<T: serde::Serialize>(v: &T) -> Attrs {
    match serde_json::to_value(v) {
        Ok(Value::Object(m)) => m,
        _ => Map::new(),
    }
}

/// Deserializes attributes, ignoring nulls and dropping single bad values
/// rather than failing the save.
pub fn lenient<T: DeserializeOwned + Default>(attrs: &Attrs) -> T {
    let mut m: Attrs = attrs.iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect();
    if let Ok(v) = serde_json::from_value(Value::Object(m.clone())) {
        return v;
    }
    m.retain(|k, v| serde_json::from_value::<T>(json!({ k: v })).is_ok());
    serde_json::from_value(Value::Object(m)).unwrap_or_default()
}

// Tables

const TABLE_SIDES: &[&str] = &["top", "left", "bottom", "right", "insideH", "insideV"];

/// `{value, type}` of a width element.
fn width(doc: &Doc, id: Id) -> Option<(i64, String)> {
    let kind = doc.wattr(id, "type").map_or("dxa".to_string(), |t| t.into_owned());
    let w = doc.wattr(id, "w");
    if let Some(pct) = w.as_deref().and_then(|w| w.trim().strip_suffix('%')) {
        return pct.trim().parse::<f64>().ok().map(|v| ((v * 50.0).round() as i64, "pct".into()));
    }
    let value = w.and_then(|w| twips(&w)).unwrap_or(0);
    Some((value, if kind == "nil" { "auto".into() } else { kind }))
}

fn margins(doc: &Doc, holder: Id, base: &CellMargins) -> CellMargins {
    let mut m = base.clone();
    for c in doc.elements(holder) {
        let Some(v) = int_attr(doc, c, "w") else { continue };
        match element_name(doc, c) {
            "top" => m.top = v,
            "left" => m.left = v,
            "bottom" => m.bottom = v,
            "right" => m.right = v,
            _ => {}
        }
    }
    m
}

/// Word's margins when a table says nothing: 0.19 cm at the sides.
const DEFAULT_MARGINS: CellMargins = CellMargins { top: 0, right: 108, bottom: 0, left: 108 };

fn margins_e(name: &'static str, m: &CellMargins) -> E {
    let side = |n, v: i64| E::new(n).attr("w", v).attr("type", "dxa");
    E::new(name).kid(side("top", m.top)).kid(side("left", m.left)).kid(side("bottom", m.bottom)).kid(side("right", m.right))
}

const LOOK: &[(&str, &str, i64)] =
    &[("firstRow", "firstRow", 0x20), ("lastRow", "lastRow", 0x40), ("firstCol", "firstColumn", 0x80), ("lastCol", "lastColumn", 0x100)];

fn read_look(doc: &Doc, id: Id) -> Vec<String> {
    let bits = doc.val(id).and_then(|v| i64::from_str_radix(&v, 16).ok()).unwrap_or(0);
    let flag = |attr: &str, bit: i64| doc.wattr(id, attr).map_or(bits & bit != 0, |v| !is_false(&v));
    let mut out: Vec<String> = LOOK.iter().filter(|(_, attr, bit)| flag(attr, *bit)).map(|(n, _, _)| n.to_string()).collect();
    if !flag("noHBand", 0x200) {
        out.extend(["band1Horz".into(), "band2Horz".into()]);
    }
    if !flag("noVBand", 0x400) {
        out.extend(["band1Vert".into(), "band2Vert".into()]);
    }
    out
}

fn look_e(look: &[String]) -> E {
    let has = |n: &str| look.iter().any(|l| l == n);
    let no_h = !(has("band1Horz") || has("band2Horz"));
    let no_v = !(has("band1Vert") || has("band2Vert"));
    let bits: i64 = LOOK.iter().filter(|(n, _, _)| has(n)).map(|(_, _, b)| b).sum::<i64>()
        + if no_h { 0x200 } else { 0 }
        + if no_v { 0x400 } else { 0 };
    let mut e = E::val("tblLook", format!("{bits:04X}"));
    for (n, attr, _) in LOOK {
        e = e.attr(attr, i64::from(has(n)));
    }
    e.attr("noHBand", i64::from(no_h)).attr("noVBand", i64::from(no_v))
}

/// Table node attributes from `w:tblPr`, without `grid`.
pub fn table_attrs(doc: &Doc, tblpr: Id, theme: &Theme) -> Attrs {
    let mut m = Map::new();
    if let Some(s) = str_val(doc, tblpr, "tblStyle") {
        m.insert("styleId".into(), s.into());
    }
    if let Some((v, t)) = doc.wchild(tblpr, "tblW").and_then(|w| width(doc, w)) {
        m.insert("width".into(), json!({"value": v, "type": t}));
    }
    if let Some(v) = str_val(doc, tblpr, "jc") {
        m.insert("align".into(), value_alias("jc", &v).into());
    }
    if let Some((v, _)) = doc.wchild(tblpr, "tblInd").and_then(|w| width(doc, w)).filter(|(_, t)| t == "dxa") {
        m.insert("indent".into(), v.into());
    }
    if let Some(l) = doc.wchild(tblpr, "tblLayout").and_then(|l| doc.wattr(l, "type")) {
        m.insert("layout".into(), l.into_owned().into());
    }
    if let Some(b) = doc.wchild(tblpr, "tblBorders") {
        m.insert("borders".into(), json!(read_borders(doc, b, TABLE_SIDES, theme)));
    }
    if let Some(c) = doc.wchild(tblpr, "tblCellMar") {
        m.insert("cellMargins".into(), json!(margins(doc, c, &DEFAULT_MARGINS)));
    }
    if let Some(l) = doc.wchild(tblpr, "tblLook") {
        m.insert("look".into(), json!(read_look(doc, l)));
    }
    let raw = leftovers(&table_elements(&m), doc, tblpr, &[]);
    if !raw.is_empty() {
        m.insert("rawTblPr".into(), raw.into());
    }
    m
}

fn table_elements(m: &Attrs) -> Vec<E> {
    let str = |k: &str| m.get(k).and_then(Value::as_str);
    let mut out = Vec::new();
    out.extend(str("styleId").map(|s| E::val("tblStyle", s)));
    if let Some(w) = m.get("width").filter(|w| w.is_object()) {
        out.push(
            E::new("tblW")
                .attr("w", w.get("value").and_then(as_int).unwrap_or(0))
                .attr("type", w.get("type").and_then(Value::as_str).unwrap_or("auto")),
        );
    }
    out.extend(str("align").map(|a| E::val("jc", a)));
    out.extend(m.get("indent").and_then(as_int).map(|v| E::new("tblInd").attr("w", v).attr("type", "dxa")));
    if let Some(b) = from_attr::<Borders>(m, "borders").filter(|b| !b.is_empty()) {
        out.push(borders_e("tblBorders", &b, TABLE_SIDES));
    }
    out.extend(str("layout").map(|l| E::new("tblLayout").attr("type", l)));
    out.extend(from_attr::<CellMargins>(m, "cellMargins").map(|c| margins_e("tblCellMar", &c)));
    out.extend(from_attr::<Vec<String>>(m, "look").map(|l| look_e(&l)));
    out
}

pub fn from_attr<T: DeserializeOwned>(m: &Attrs, key: &str) -> Option<T> {
    m.get(key).filter(|v| !v.is_null()).and_then(|v| T::deserialize(v).ok())
}

pub fn render_table(attrs: &Attrs, theme: &Theme, strict: bool) -> String {
    let raw = attrs.get("rawTblPr").and_then(Value::as_str).unwrap_or("");
    let mut new = table_elements(attrs);
    if !new.iter().any(|e| e.name == "tblW") {
        new.push(E::new("tblW").attr("w", 0).attr("type", "auto"));
    }
    render("tblPr", &new, raw, strict, |d| table_elements(&table_attrs(d, 0, theme)), Vec::new())
}

/// Row attributes from `w:trPr`. `gridBefore`/`gridAfter` become filler cells,
/// so the caller handles them.
pub fn row_attrs(doc: &Doc, trpr: Id) -> Attrs {
    let mut m = Map::new();
    if let Some(h) = doc.wchild(trpr, "trHeight") {
        let rule = doc.wattr(h, "hRule").map_or("atLeast".to_string(), |r| if r == "auto" { "atLeast".into() } else { r.into_owned() });
        m.insert("height".into(), json!({"value": int_attr(doc, h, "val").unwrap_or(0), "rule": rule}));
    }
    if on(doc, trpr, "tblHeader") == Some(true) {
        m.insert("header".into(), true.into());
    }
    if on(doc, trpr, "cantSplit") == Some(true) {
        m.insert("cantSplit".into(), true.into());
    }
    if let Some(c) = read_change(doc, Some(trpr), None) {
        m.insert("change".into(), c);
    }
    let raw = leftovers(&row_elements(&m), doc, trpr, &["gridBefore", "gridAfter"]);
    if !raw.is_empty() {
        m.insert("rawTrPr".into(), raw.into());
    }
    m
}

fn row_elements(m: &Attrs) -> Vec<E> {
    let mut out = Vec::new();
    let flag = |k: &str| m.get(k).and_then(Value::as_bool) == Some(true);
    if flag("cantSplit") {
        out.push(E::new("cantSplit"));
    }
    if let Some(h) = m.get("height").filter(|h| h.is_object()) {
        let e = E::val("trHeight", h.get("value").and_then(as_int).unwrap_or(0));
        // The default rule is left out, as Word does.
        out.push(e.opt("hRule", h.get("rule").and_then(Value::as_str).filter(|r| *r != "atLeast")));
    }
    if flag("header") {
        out.push(E::new("tblHeader"));
    }
    out.extend(change_elements(m.get("change")));
    out
}

pub fn render_row(attrs: &Attrs, before: i64, after: i64, strict: bool) -> (String, String) {
    let raw = attrs.get("rawTrPr").and_then(Value::as_str).unwrap_or("");
    let mut extra = Vec::new();
    for (n, v) in [("gridBefore", before), ("gridAfter", after)] {
        if v > 0 {
            extra.push((n.to_string(), format!("<w:{n} w:val=\"{v}\"/>")));
        }
    }
    // `w:tblPrEx` is a sibling of `w:trPr`; it only travels in the raw value.
    let mut ex = String::new();
    let mut raw = raw.to_string();
    if let Some((e, rest)) = raw.strip_prefix("<w:tblPrEx").and_then(|r| r.split_once("</w:tblPrEx>")) {
        ex = format!("<w:tblPrEx{e}</w:tblPrEx>");
        raw = rest.to_string();
    }
    let old = |d: &Doc| row_elements(&row_attrs(d, 0));
    (ex, render("trPr", &row_elements(attrs), &raw, strict, old, extra))
}

const CELL_SIDES: &[&str] = &["top", "left", "bottom", "right", "insideH", "insideV"];

/// Cell attributes from `w:tcPr`, without the spans.
pub fn cell_attrs(doc: &Doc, tcpr: Id, theme: &Theme) -> Attrs {
    let mut m = Map::new();
    if let Some((v, _)) = doc.wchild(tcpr, "tcW").and_then(|w| width(doc, w)).filter(|(_, t)| t == "dxa") {
        m.insert("width".into(), v.into());
    }
    if let Some(b) = doc.wchild(tcpr, "tcBorders") {
        m.insert("borders".into(), json!(read_borders(doc, b, CELL_SIDES, theme)));
    }
    if let Some(s) = shading(doc, tcpr, theme) {
        m.insert("shading".into(), s.into());
    }
    if let Some(c) = doc.wchild(tcpr, "tcMar") {
        let sides: Attrs =
            doc.elements(c).filter_map(|s| Some((element_name(doc, s).to_string(), int_attr(doc, s, "w")?.into()))).collect();
        m.insert("margins".into(), sides.into());
    }
    if let Some(v) = str_val(doc, tcpr, "vAlign") {
        m.insert("vAlign".into(), v.into());
    }
    let raw = leftovers(&cell_elements(&m), doc, tcpr, &["gridSpan", "vMerge"]);
    if !raw.is_empty() {
        m.insert("rawTcPr".into(), raw.into());
    }
    m
}

fn cell_elements(m: &Attrs) -> Vec<E> {
    let mut out = Vec::new();
    out.extend(m.get("width").and_then(as_int).map(|v| E::new("tcW").attr("w", v).attr("type", "dxa")));
    if let Some(b) = from_attr::<Borders>(m, "borders").filter(|b| !b.is_empty()) {
        out.push(borders_e("tcBorders", &b, CELL_SIDES));
    }
    out.extend(m.get("shading").and_then(Value::as_str).map(shading_e));
    if let Some(sides) = m.get("margins").and_then(Value::as_object) {
        let mut e = E::new("tcMar");
        for side in ["top", "left", "bottom", "right"] {
            e.kids.extend(sides.get(side).and_then(as_int).map(|v| E::new(side).attr("w", v).attr("type", "dxa")));
        }
        if !e.kids.is_empty() {
            out.push(e);
        }
    }
    out.extend(m.get("vAlign").and_then(Value::as_str).map(|v| E::val("vAlign", v)));
    out
}

/// Content of `w:tcPr`. `merge` is the `w:vMerge` value, `width` replaces the
/// stored width when the user resized the column.
pub fn render_cell(attrs: &Attrs, span: i64, merge: Option<&str>, width: Option<i64>, theme: &Theme, strict: bool) -> String {
    let mut attrs = attrs.clone();
    if let Some(w) = width {
        attrs.insert("width".into(), w.into());
    }
    // Merges come from the spans, and a percentage or automatic width would
    // otherwise win over the new one.
    let raw: String = match Doc::fragment(attrs.get("rawTcPr").and_then(Value::as_str).unwrap_or("")) {
        Ok(d) => d
            .elements(0)
            .filter(|&c| {
                !matches!(d.w(c), Some("vMerge" | "gridSpan" | "dlMerged" | "dlSkip")) && !(width.is_some() && d.w(c) == Some("tcW"))
            })
            .map(|c| d.raw(c))
            .collect(),
        Err(_) => String::new(),
    };
    let mut extra = Vec::new();
    if span > 1 {
        extra.push(("gridSpan".to_string(), format!("<w:gridSpan w:val=\"{span}\"/>")));
    }
    if let Some(m) = merge {
        extra.push(("vMerge".to_string(), if m == "restart" { "<w:vMerge w:val=\"restart\"/>".into() } else { "<w:vMerge/>".to_string() }));
    }
    render("tcPr", &cell_elements(&attrs), &raw, strict, |d| cell_elements(&cell_attrs(d, 0, theme)), extra)
}

// Table styles

const REGIONS: &[&str] = &[
    "firstRow",
    "lastRow",
    "firstCol",
    "lastCol",
    "band1Vert",
    "band2Vert",
    "band1Horz",
    "band2Horz",
    "neCell",
    "nwCell",
    "seCell",
    "swCell",
];

pub fn read_table_style(doc: &Doc, style: Id, theme: &Theme) -> TableStyleProps {
    let mut t = TableStyleProps::default();
    if let Some(p) = doc.wchild(style, "tblPr") {
        t.borders = doc.wchild(p, "tblBorders").map(|b| read_borders(doc, b, TABLE_SIDES, theme));
        t.cell_margins = doc.wchild(p, "tblCellMar").map(|c| margins(doc, c, &DEFAULT_MARGINS));
        let (rows, cols) = (int_val(doc, p, "tblStyleRowBandSize"), int_val(doc, p, "tblStyleColBandSize"));
        if rows.is_some() || cols.is_some() {
            t.band_size = Some(BandSize { rows: rows.unwrap_or(1), cols: cols.unwrap_or(1) });
        }
    }
    t.shading = doc.wchild(style, "tcPr").and_then(|p| shading(doc, p, theme));
    let mut regions = BTreeMap::new();
    for r in doc.elements(style).filter(|&r| doc.w(r) == Some("tblStylePr")) {
        let Some(kind) = doc.wattr(r, "type") else { continue };
        if !REGIONS.contains(&kind.as_ref()) {
            continue;
        }
        let tc = doc.wchild(r, "tcPr");
        let mut props = TableRegionProps {
            run: doc.wchild(r, "rPr").map(|p| read_run(doc, p, theme)),
            paragraph: doc.wchild(r, "pPr").map(|p| read_paragraph(doc, p, theme)),
            borders: tc.and_then(|p| doc.wchild(p, "tcBorders")).map(|b| read_borders(doc, b, CELL_SIDES, theme)),
            shading: tc.and_then(|p| shading(doc, p, theme)),
        };
        if props.borders.is_none() {
            props.borders =
                doc.wchild(r, "tblPr").and_then(|p| doc.wchild(p, "tblBorders")).map(|b| read_borders(doc, b, TABLE_SIDES, theme));
        }
        regions.insert(kind.into_owned(), props);
    }
    t.regions = (!regions.is_empty()).then_some(regions);
    t
}

/// Table style children: `tblPr`, `tcPr` and one `tblStylePr` per region.
pub fn table_style_elements(t: &TableStyleProps) -> Vec<E> {
    let mut out = Vec::new();
    let mut tbl = E::new("tblPr");
    if let Some(b) = &t.band_size {
        tbl.kids.push(E::val("tblStyleRowBandSize", b.rows));
        tbl.kids.push(E::val("tblStyleColBandSize", b.cols));
    }
    tbl.kids.extend(t.borders.as_ref().filter(|b| !b.is_empty()).map(|b| borders_e("tblBorders", b, TABLE_SIDES)));
    tbl.kids.extend(t.cell_margins.as_ref().map(|m| margins_e("tblCellMar", m)));
    if !tbl.kids.is_empty() {
        out.push(tbl);
    }
    out.extend(t.shading.as_ref().map(|s| E::new("tcPr").kid(shading_e(s))));
    for name in REGIONS {
        let Some(r) = t.regions.as_ref().and_then(|r| r.get(*name)) else { continue };
        let mut e = E::new("tblStylePr").attr("type", name);
        if let Some(p) = &r.paragraph {
            e.kids.push(E { name: "pPr", attrs: Vec::new(), kids: paragraph_elements(None, p, Vec::new()) });
        }
        if let Some(p) = &r.run {
            e.kids.push(E { name: "rPr", attrs: Vec::new(), kids: run_elements(None, p) });
        }
        let mut tc = E::new("tcPr");
        tc.kids.extend(r.borders.as_ref().filter(|b| !b.is_empty()).map(|b| borders_e("tcBorders", b, CELL_SIDES)));
        tc.kids.extend(r.shading.as_ref().map(|s| shading_e(s)));
        if !tc.kids.is_empty() {
            e.kids.push(tc);
        }
        e.kids.retain(|k| !k.kids.is_empty());
        out.push(e);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn theme() -> Theme {
        Theme { minor: "Aptos".into(), ..Theme::default() }
    }

    fn round(ppr: &str) -> (Attrs, String) {
        let doc = Doc::fragment(ppr).unwrap();
        let attrs = paragraph_attrs(&doc, 0, &theme());
        let out = render_paragraph_attrs(&attrs, None, &theme(), false);
        (attrs, out)
    }

    #[test]
    fn paragraph_properties_round_trip_in_schema_order() {
        for x in [
            r#"<w:pStyle w:val="Heading1"/><w:keepNext/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="4"/></w:numPr><w:spacing w:before="240" w:after="0" w:line="259" w:lineRule="auto"/><w:ind w:left="720" w:hanging="360"/><w:jc w:val="both"/>"#,
            r#"<w:framePr w:w="100"/><w:spacing w:before="100" w:beforeAutospacing="1" w:line="240"/><w:ind w:firstLineChars="200" w:firstLine="420"/><w:jc w:val="distribute"/><w:outlineLvl w:val="9"/><w:cnfStyle w:val="1"/><w:rPr><w:ins w:id="3" w:author="A" w:date="2020-01-01T00:00:00Z"/><w:rStyle w:val="X"/><w:rFonts w:asciiTheme="minorHAnsi"/><w:b/></w:rPr>"#,
            r#"<w:tabs><w:tab w:val="clear" w:pos="708"/><w:tab w:val="right" w:leader="dot" w:pos="9016"/></w:tabs><w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>"#,
            r#"<w:pBdr><w:top w:val="single" w:sz="4" w:space="1" w:color="4472C4" w:themeColor="accent1"/><w:bar w:val="single"/></w:pBdr><w:shd w:val="pct10" w:color="auto" w:fill="FF0000"/>"#,
        ] {
            assert_eq!(round(x).1, x);
        }
        let (a, _) = round(r#"<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>"#);
        assert_eq!(a["numbering"], json!({"numId": "0", "level": 0}));
        assert!(!a.contains_key("rawPPr"));
    }

    #[test]
    fn changing_a_value_keeps_the_unknown_attributes() {
        let (mut a, _) = round(
            r#"<w:spacing w:before="100" w:beforeAutospacing="1" w:after="80" w:afterLines="33"/><w:pBdr><w:top w:val="single" w:sz="4" w:color="4472C4" w:themeColor="accent1" w:shadow="1"/></w:pBdr>"#,
        );
        a.insert("spaceBefore".into(), json!(0));
        a["borders"]["top"]["color"] = json!("FF0000");
        let out = render_paragraph_attrs(&a, None, &theme(), false);
        assert_eq!(
            out,
            r#"<w:pBdr><w:top w:val="single" w:sz="4" w:shadow="1" w:color="FF0000"/></w:pBdr><w:spacing w:after="80" w:afterLines="33" w:before="0"/>"#
        );
        a.remove("spaceBefore");
        a.insert("spaceAfter".into(), Value::Null);
        assert!(!render_paragraph_attrs(&a, None, &theme(), false).contains("spacing"));
    }

    #[test]
    fn run_marks_round_trip() {
        let src = r#"<w:rStyle w:val="Strong"/><w:rFonts w:asciiTheme="minorHAnsi" w:eastAsia="MS Mincho"/><w:b w:val="0"/><w:color w:val="4472C4" w:themeColor="accent1"/><w:kern w:val="2"/><w:sz w:val="22"/><w:u w:val="single"/><w:lang w:val="es-ES" w:eastAsia="ja-JP"/><w14:ligatures w14:val="all"/>"#;
        let doc = Doc::fragment(src).unwrap();
        let mut marks = run_marks(&doc, 0, &theme());
        let render = |marks: &[Mark]| {
            let (p, s, raw) = marks_run(marks);
            render_run(s, &p, raw, Vec::new(), &theme(), false)
        };
        assert_eq!(render(&marks), src);
        assert_eq!(marks.iter().find(|m| m.kind == "font").unwrap().str("name"), Some("Aptos"));
        for m in &mut marks {
            match m.kind.as_str() {
                "font" => m.attrs["name"] = json!("Arial"),
                "color" => m.attrs["value"] = json!("00FF00"),
                _ => {}
            }
        }
        let out = render(&marks);
        assert!(out.contains(r#"<w:rFonts w:eastAsia="MS Mincho" w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>"#), "{out}");
        assert!(out.contains(r#"<w:color w:val="00FF00"/>"#), "{out}");
    }

    #[test]
    fn complex_script_twins_follow_only_the_user() {
        let round = |src: &str, edit: &dyn Fn(&mut Vec<Mark>)| {
            let mut marks = run_marks(&Doc::fragment(src).unwrap(), 0, &theme());
            edit(&mut marks);
            render_marks(&marks, &theme(), false)
        };
        for src in [
            r#"<w:b/><w:i/><w:sz w:val="22"/>"#,
            r#"<w:b/><w:bCs w:val="0"/><w:sz w:val="22"/><w:szCs w:val="40"/>"#,
            r#"<w:bCs/><w:iCs/><w:szCs w:val="30"/>"#,
            r#"<w:b/><w:bCs/><w:i w:val="0"/><w:sz w:val="22"/><w:szCs w:val="22"/>"#,
        ] {
            assert_eq!(round(src, &|_| {}), src);
        }
        let without = |kind: &'static str| move |marks: &mut Vec<Mark>| marks.retain(|m| m.kind != kind);
        assert_eq!(round(r#"<w:b/><w:i/>"#, &without("bold")), r#"<w:i/>"#);
        let bigger = |marks: &mut Vec<Mark>| marks.iter_mut().filter(|m| m.kind == "size").for_each(|m| m.attrs["value"] = json!(30));
        assert_eq!(round(r#"<w:sz w:val="22"/>"#, &bigger), r#"<w:sz w:val="30"/><w:szCs w:val="30"/>"#);
        assert_eq!(round("<w:i/>", &|marks| marks.push(Mark::new("bold").with("on", true))), "<w:b/><w:bCs/><w:i/>");
    }

    #[test]
    fn strict_names_and_measures() {
        let doc = Doc::fragment(r#"<w:jc w:val="start"/><w:ind w:start="36pt" w:end="1in"/>"#).unwrap();
        let a = paragraph_attrs(&doc, 0, &theme());
        assert_eq!((a["align"].as_str(), a["indentLeft"].as_i64(), a["indentRight"].as_i64()), (Some("left"), Some(720), Some(1440)));
        let mut b = Attrs::new();
        b.insert("align".into(), json!("right"));
        b.insert("indentLeft".into(), json!(100.4));
        assert_eq!(render_paragraph_attrs(&b, None, &theme(), true), r#"<w:ind w:start="100"/><w:jc w:val="end"/>"#);
    }

    #[test]
    fn cell_and_table_properties() {
        let src = r#"<w:tcW w:w="2500" w:type="pct"/><w:tcBorders><w:top w:val="nil"/><w:tl2br w:val="single" w:sz="4" w:color="auto"/></w:tcBorders><w:shd w:val="clear" w:color="auto" w:fill="D9E2F3" w:themeFill="accent1" w:themeFillTint="33"/><w:noWrap/><w:vAlign w:val="center"/>"#;
        let doc = Doc::fragment(src).unwrap();
        let a = cell_attrs(&doc, 0, &theme());
        assert_eq!(render_cell(&a, 1, None, None, &theme(), false), src);
        assert!(render_cell(&a, 2, Some("restart"), Some(900), &theme(), false)
            .starts_with(r#"<w:tcW w:w="900" w:type="dxa"/><w:gridSpan w:val="2"/><w:vMerge w:val="restart"/><w:tcBorders>"#));
        let src = r#"<w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>"#;
        let doc = Doc::fragment(src).unwrap();
        let a = table_attrs(&doc, 0, &theme());
        assert_eq!(a["look"], json!(["firstRow", "firstCol", "band1Horz", "band2Horz"]));
        assert_eq!(render_table(&a, &theme(), false), src);
    }
}
