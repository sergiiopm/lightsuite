//! Styles, numbering, sections and settings: reading, and patching the
//! original parts where the document model changed.

use std::collections::{BTreeMap, HashMap};

use crate::elem::{arrange, insert_point, leftovers, merge_kids, render, value_alias, E};
use crate::model::*;
use crate::ns::Ns;
use crate::props::{
    int_attr, is_on, paragraph_elements, read_paragraph, read_run, read_style_run, read_table_style, run_elements, str_val,
    table_style_elements, to_map,
};
use crate::read::{flag, value};
use crate::theme::Theme;
use crate::xml::{escape_attr, Doc, Id, Patch};

fn non_empty<T: serde::Serialize>(v: T) -> Option<T> {
    (!to_map(&v).is_empty()).then_some(v)
}

fn group(name: &'static str, kids: Vec<E>) -> Option<E> {
    (!kids.is_empty()).then_some(E { name, attrs: Vec::new(), kids })
}

fn joined(parent: &str, new: &[E], old: &[E], doc: &Doc, holder: Id, strict: bool) -> String {
    arrange(parent, merge_kids(parent, new, old, doc, holder, strict))
}

fn plain(parent: &str, new: &[E], strict: bool) -> String {
    render(parent, new, "", strict, |_| Vec::new(), Vec::new())
}

// Styles

/// Level of a style whose `w:numPr` only names the list: the level linked to
/// the style.
pub type StyleLevels = HashMap<(String, String), i64>;

pub fn read_styles(doc: &Doc, theme: &Theme, levels: &StyleLevels) -> StyleSheet {
    let mut sheet = StyleSheet { defaults: plain_letters(Defaults::default()), ..StyleSheet::default() };
    let Some(root) = doc.root() else { return sheet };
    if let Some(d) = doc.wchild(root, "docDefaults") {
        sheet.defaults = read_defaults(doc, d, theme);
    }
    for s in doc.elements(root).filter(|&s| doc.w(s) == Some("style")) {
        let style = read_style(doc, s, theme, levels);
        if style.id.is_empty() {
            continue;
        }
        if style.kind == "paragraph" && doc.wattr(s, "default").is_some_and(|d| !crate::elem::is_false(&d)) {
            sheet.default_paragraph_style = style.id.clone();
        }
        sheet.styles.entry(style.id.clone()).or_insert(style);
    }
    if sheet.default_paragraph_style.is_empty() {
        sheet.default_paragraph_style = "Normal".into();
    }
    sheet
}

/// Word neither kerns nor joins letters unless the file says so.
pub fn plain_letters(mut defaults: Defaults) -> Defaults {
    defaults.run.kern.get_or_insert(0);
    defaults.run.ligatures.get_or_insert(false);
    defaults
}

fn read_defaults(doc: &Doc, d: Id, theme: &Theme) -> Defaults {
    let run = doc.wchild(d, "rPrDefault").and_then(|r| doc.wchild(r, "rPr")).map(|r| read_style_run(doc, r, theme));
    let paragraph = doc.wchild(d, "pPrDefault").and_then(|p| doc.wchild(p, "pPr")).map(|p| read_paragraph(doc, p, theme));
    plain_letters(Defaults { run: run.unwrap_or_default(), paragraph: paragraph.unwrap_or_default() })
}

/// Level of the built-in headings, which Word takes from the name alone, whatever the style says.
fn heading_level(name: &str) -> Option<i64> {
    let digit = name.trim().to_ascii_lowercase().strip_prefix("heading ").and_then(|n| n.parse::<u8>().ok().filter(|v| v.to_string() == n))?;
    (1..=9).contains(&digit).then(|| i64::from(digit) - 1)
}

fn read_style(doc: &Doc, s: Id, theme: &Theme, levels: &StyleLevels) -> Style {
    let id = doc.wattr(s, "styleId").unwrap_or_default().into_owned();
    let kind = doc.wattr(s, "type").map_or("paragraph".to_string(), |t| t.into_owned());
    let ppr = doc.wchild(s, "pPr");
    let mut paragraph = ppr.map(|p| read_paragraph(doc, p, theme));
    if let Some(Some(Some(n))) = paragraph.as_mut().map(|p| p.numbering.as_mut()) {
        let explicit = ppr.and_then(|p| doc.wchild(p, "numPr")).and_then(|n| doc.wchild(n, "ilvl")).is_some();
        if let (false, Some(level)) = (explicit, levels.get(&(n.num_id.clone(), id.clone()))) {
            n.level = *level;
        }
    }
    let name = value(doc, s, "name");
    if let Some(level) = name.as_deref().filter(|_| kind == "paragraph").and_then(heading_level) {
        paragraph.get_or_insert_default().outline_level = Some(level);
    }
    Style {
        name: name.unwrap_or_else(|| id.clone()),
        based_on: value(doc, s, "basedOn"),
        next: value(doc, s, "next"),
        quick: flag(doc, s, "qFormat").then_some(true),
        hidden: (flag(doc, s, "semiHidden") || flag(doc, s, "hidden")).then_some(true),
        run: doc.wchild(s, "rPr").map(|r| read_style_run(doc, r, theme)).and_then(non_empty),
        paragraph: paragraph.and_then(non_empty),
        table: (kind == "table").then(|| read_table_style(doc, s, theme)).and_then(non_empty),
        dirty: None,
        id,
        kind,
    }
}

fn style_elements(s: &Style) -> Vec<E> {
    let mut out = vec![E::val("name", &s.name)];
    out.extend(s.based_on.as_ref().map(|v| E::val("basedOn", v)));
    out.extend(s.next.as_ref().map(|v| E::val("next", v)));
    if s.hidden == Some(true) {
        out.push(E::new("semiHidden"));
    }
    if s.quick == Some(true) {
        out.push(E::new("qFormat"));
    }
    out.extend(s.paragraph.as_ref().and_then(|p| group("pPr", paragraph_elements(None, p, Vec::new()))));
    out.extend(s.run.as_ref().and_then(|r| group("rPr", run_elements(None, r))));
    out.extend(s.table.iter().flat_map(table_style_elements));
    out
}

fn same_style(a: &Style, b: &Style) -> bool {
    let norm = |s: &Style| {
        let flag = |v: Option<bool>| v.filter(|v| *v);
        Style {
            dirty: None,
            quick: flag(s.quick),
            hidden: flag(s.hidden),
            run: s.run.clone().and_then(non_empty),
            paragraph: s.paragraph.clone().and_then(non_empty),
            table: s.table.clone().and_then(non_empty),
            ..s.clone()
        }
    };
    norm(a) == norm(b)
}

/// The styles part with the changes applied, or `None` when there are none.
pub fn write_styles(doc: &Doc, old: &StyleSheet, new: &StyleSheet, theme: &Theme, levels: &StyleLevels, strict: bool) -> Option<String> {
    let root = doc.root()?;
    let mut patch = Patch::new(doc);
    if new.defaults != old.defaults {
        let mut body = String::new();
        let holder = doc.wchild(root, "docDefaults");
        for (outer, inner, kids, before) in [
            ("rPrDefault", "rPr", run_elements(None, &new.defaults.run), run_elements(None, &old.defaults.run)),
            (
                "pPrDefault",
                "pPr",
                paragraph_elements(None, &new.defaults.paragraph, Vec::new()),
                paragraph_elements(None, &old.defaults.paragraph, Vec::new()),
            ),
        ] {
            let source = holder.and_then(|h| doc.wchild(h, outer)).and_then(|o| doc.wchild(o, inner));
            let content = match source {
                Some(s) => joined(inner, &kids, &before, doc, s, strict),
                None => plain(inner, &kids, strict),
            };
            body.push_str(&format!("<w:{outer}><w:{inner}>{content}</w:{inner}></w:{outer}>"));
        }
        match holder {
            Some(h) => patch.set_inner(h, &body),
            None => {
                let at = doc.elements(root).next().map_or(doc.inner(root).end, |c| doc.span(c).start);
                patch.replace(at..at, format!("<w:docDefaults>{body}</w:docDefaults>"));
            }
        }
    }
    for s in doc.elements(root).filter(|&s| doc.w(s) == Some("style")) {
        let id = doc.wattr(s, "styleId").unwrap_or_default();
        let Some(before) = old.styles.get(id.as_ref()) else { continue };
        match new.styles.get(id.as_ref()) {
            Some(after) if same_style(before, after) => {}
            Some(after) => {
                let own = read_style(doc, s, theme, levels);
                patch.set_inner(s, &joined("style", &style_elements(after), &style_elements(&own), doc, s, strict));
            }
            // An empty sheet is a caller that did not send the styles.
            None if new.styles.is_empty() => {}
            None => patch.remove(s),
        }
    }
    let mut added = String::new();
    for (id, s) in new.styles.iter().filter(|(id, _)| !old.styles.contains_key(*id)) {
        let kind = if s.kind.is_empty() { "paragraph" } else { &s.kind };
        added.push_str(&format!(
            "<w:style w:type=\"{}\" w:customStyle=\"1\" w:styleId=\"{}\">{}</w:style>",
            escape_attr(kind),
            escape_attr(id),
            plain("style", &style_elements(s), strict)
        ));
    }
    if !added.is_empty() {
        patch.append(root, &added);
    }
    (!patch.is_empty()).then(|| patch.finish())
}

// Numbering

const LEVELS: usize = 9;

struct Lists<'d, 'a> {
    doc: &'d Doc<'a>,
    abstracts: HashMap<String, Id>,
    /// `(numId, w:num)` in order.
    nums: Vec<(String, Id)>,
}

impl<'d, 'a> Lists<'d, 'a> {
    fn new(doc: &'d Doc<'a>) -> Self {
        let mut out = Lists { doc, abstracts: HashMap::new(), nums: Vec::new() };
        for c in doc.root().into_iter().flat_map(|r| doc.elements(r)) {
            match doc.w(c) {
                Some("abstractNum") => out.abstracts.extend(doc.wattr(c, "abstractNumId").map(|i| (i.into_owned(), c))),
                Some("num") => out.nums.extend(doc.wattr(c, "numId").map(|i| (i.into_owned(), c))),
                _ => {}
            }
        }
        out
    }

    /// The definition holding the levels, following `w:numStyleLink`.
    fn definition(&self, abstract_id: &str, style_lists: &HashMap<String, String>) -> Option<Id> {
        let mut id = *self.abstracts.get(abstract_id)?;
        for _ in 0..4 {
            let Some(link) = value(self.doc, id, "numStyleLink") else { break };
            let num = style_lists.get(&link).and_then(|n| self.nums.iter().find(|(i, _)| i == n))?;
            id = *self.abstracts.get(&value(self.doc, num.1, "abstractNumId")?)?;
        }
        Some(id)
    }

    fn levels_of(&self, holder: Id) -> impl Iterator<Item = (usize, Id)> + '_ {
        self.doc
            .elements(holder)
            .filter(|&l| self.doc.w(l) == Some("lvl"))
            .filter_map(|l| Some((int_attr(self.doc, l, "ilvl")? as usize, l)))
            .filter(|(i, _)| *i < LEVELS)
    }

    /// Source of each level of a list, overrides applied.
    fn sources(&self, num: Id, definition: Option<Id>) -> [(Option<Id>, Option<i64>); LEVELS] {
        let mut out = [(None, None); LEVELS];
        for (i, l) in definition.into_iter().flat_map(|d| self.levels_of(d)) {
            out[i].0 = Some(l);
        }
        for o in self.doc.elements(num).filter(|&o| self.doc.w(o) == Some("lvlOverride")) {
            let Some(i) = int_attr(self.doc, o, "ilvl").map(|i| i as usize).filter(|i| *i < LEVELS) else { continue };
            if let Some(s) = self.doc.wchild(o, "startOverride").and_then(|s| int_attr(self.doc, s, "val")) {
                out[i].1 = Some(s);
            }
            if let Some(l) = self.doc.wchild(o, "lvl") {
                out[i].0 = Some(l);
            }
        }
        out
    }
}

fn read_level(doc: &Doc, l: Id, theme: &Theme) -> NumberingLevel {
    // Newer number formats sit in an AlternateContent with a plain fallback.
    let format = doc.wchild(l, "numFmt").or_else(|| doc.find(l, Ns::Mc, "Fallback").and_then(|f| doc.wchild(f, "numFmt")));
    NumberingLevel {
        format: format.and_then(|f| doc.val(f)).map_or("decimal".into(), |v| v.into_owned()),
        text: value(doc, l, "lvlText").unwrap_or_default(),
        start: doc.wchild(l, "start").and_then(|s| int_attr(doc, s, "val")).unwrap_or(0),
        start_override: None,
        restart_after: doc.wchild(l, "lvlRestart").and_then(|s| int_attr(doc, s, "val")),
        legal: flag(doc, l, "isLgl").then_some(true),
        suffix: value(doc, l, "suff").unwrap_or_else(|| "tab".into()),
        align: value(doc, l, "lvlJc").map_or("left".into(), |v| value_alias("lvlJc", &v).to_string()),
        paragraph: doc.wchild(l, "pPr").map(|p| read_paragraph(doc, p, theme)).and_then(non_empty),
        run: doc.wchild(l, "rPr").map(|r| read_run(doc, r, theme)).and_then(non_empty),
    }
}

fn level_elements(l: &NumberingLevel) -> Vec<E> {
    let mut out = vec![E::val("start", l.start), E::val("numFmt", &l.format)];
    out.extend(l.restart_after.map(|v| E::val("lvlRestart", v)));
    if l.legal == Some(true) {
        out.push(E::new("isLgl"));
    }
    if !matches!(l.suffix.as_str(), "" | "tab") {
        out.push(E::val("suff", &l.suffix));
    }
    out.push(E::val("lvlText", &l.text));
    out.push(E::val("lvlJc", if l.align.is_empty() { "left" } else { &l.align }));
    out.extend(l.paragraph.as_ref().and_then(|p| group("pPr", paragraph_elements(None, p, Vec::new()))));
    out.extend(l.run.as_ref().and_then(|r| group("rPr", run_elements(None, r))));
    out
}

/// List of each numbering style, for `w:numStyleLink`.
pub fn style_lists(styles: Option<&Doc>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Some(doc) = styles else { return out };
    for s in doc.root().into_iter().flat_map(|r| doc.elements(r)).filter(|&s| doc.w(s) == Some("style")) {
        let num = doc.wchild(s, "pPr").and_then(|p| doc.wchild(p, "numPr")).and_then(|n| str_val(doc, n, "numId"));
        if let (Some(id), Some(num)) = (doc.wattr(s, "styleId"), num) {
            out.insert(id.into_owned(), num);
        }
    }
    out
}

pub fn read_numbering(doc: &Doc, theme: &Theme, styles: &HashMap<String, String>) -> (Numbering, StyleLevels) {
    let lists = Lists::new(doc);
    let mut out = Numbering::default();
    let mut linked = StyleLevels::new();
    for (num_id, num) in &lists.nums {
        let Some(abstract_id) = value(doc, *num, "abstractNumId") else { continue };
        let sources = lists.sources(*num, lists.definition(&abstract_id, styles));
        let count = sources.iter().rposition(|s| s.0.is_some()).map_or(0, |i| i + 1);
        let levels = sources[..count]
            .iter()
            .enumerate()
            .map(|(i, (l, start))| {
                let mut level = l.map(|l| read_level(doc, l, theme)).unwrap_or_else(|| NumberingLevel {
                    format: "none".into(),
                    start: 1,
                    suffix: "tab".into(),
                    align: "left".into(),
                    ..NumberingLevel::default()
                });
                level.start_override = *start;
                if let Some(style) = l.and_then(|l| value(doc, l, "pStyle")) {
                    linked.entry((num_id.clone(), style)).or_insert(i as i64);
                }
                level
            })
            .collect();
        out.lists.entry(num_id.clone()).or_insert(NumberingList { abstract_id, levels, dirty: None });
    }
    (out, linked)
}

fn same_level(a: &NumberingLevel, b: &NumberingLevel) -> bool {
    level_elements(a) == level_elements(b)
}

const EMPTY_NUMBERING: &str =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:numbering xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"></w:numbering>";

/// The numbering part with new and changed lists, or `None` without changes.
/// A changed list gets level overrides, so lists sharing its definition keep
/// their look.
pub fn write_numbering(
    source: Option<&str>,
    old: &Numbering,
    new: &Numbering,
    theme: &Theme,
    styles: &HashMap<String, String>,
    strict: bool,
) -> Option<String> {
    let changed: Vec<(&String, &NumberingList)> = new
        .lists
        .iter()
        .filter(|(id, l)| match old.lists.get(*id) {
            Some(o) => {
                o.levels.len() != l.levels.len()
                    || o.levels.iter().zip(&l.levels).any(|(a, b)| !same_level(a, b) || a.start_override != b.start_override)
            }
            None => true,
        })
        .collect();
    if changed.is_empty() {
        return None;
    }
    let source = source.unwrap_or(EMPTY_NUMBERING);
    let doc = Doc::parse(source).ok()?;
    let root = doc.root()?;
    let lists = Lists::new(&doc);
    let mut patch = Patch::new(&doc);
    let mut definitions = String::new();
    let mut nums = String::new();
    let mut next_abstract = lists.abstracts.keys().filter_map(|k| k.parse::<i64>().ok()).max().unwrap_or(-1) + 1;
    // Levels that a definition of the file lacks, by definition. Word ignores them in a list.
    let mut missing: BTreeMap<Id, BTreeMap<usize, String>> = BTreeMap::new();
    // Definitions made in this save, by the editor's id.
    let mut made: HashMap<&str, (i64, &NumberingList)> = HashMap::new();
    for (id, list) in changed {
        let original = lists.nums.iter().find(|(n, _)| n == id);
        let definition = original.and_then(|(_, num)| value(&doc, *num, "abstractNumId")).and_then(|a| lists.definition(&a, styles));
        let sources = original.map(|(_, num)| lists.sources(*num, definition));
        if let (Some((_, num)), Some(before)) = (original, old.lists.get(id)) {
            let mut overrides: BTreeMap<usize, String> = BTreeMap::new();
            for o in doc.elements(*num).filter(|&o| doc.w(o) == Some("lvlOverride")) {
                overrides.insert(int_attr(&doc, o, "ilvl").unwrap_or(0).max(0) as usize, doc.raw(o));
            }
            for (i, level) in list.levels.iter().take(LEVELS).enumerate() {
                let was = before.levels.get(i);
                if was.is_some_and(|w| same_level(w, level) && w.start_override == level.start_override) {
                    continue;
                }
                let raw = sources.as_ref().and_then(|s| s[i].0);
                if let (None, Some(d)) = (raw, definition) {
                    let xml = level_xml(i, level, None, theme, strict);
                    let same = *missing.entry(d).or_default().entry(i).or_insert_with(|| xml.clone()) == xml;
                    if same && level.start_override.is_none() {
                        continue;
                    }
                }
                overrides
                    .insert(i, level_override(i, level, was.is_none_or(|w| !same_level(w, level)), raw.map(|r| (&doc, r)), theme, strict));
            }
            let body: String = overrides.into_values().collect();
            let head = doc.wchild(*num, "abstractNumId").map(|a| doc.raw(a)).unwrap_or_default();
            patch.set_inner(*num, &format!("{head}{body}"));
            continue;
        }
        // A new list over a definition that exists, in the file or made here.
        let known = old.lists.values().find(|l| l.abstract_id == list.abstract_id && !l.levels.is_empty());
        let (target, base) = match (known, made.get(list.abstract_id.as_str())) {
            (Some(k), _) if lists.abstracts.contains_key(&k.abstract_id) => (k.abstract_id.clone(), k),
            (_, Some((n, l))) => (n.to_string(), *l),
            _ => {
                let n = next_abstract;
                next_abstract += 1;
                let kind = if list.levels.iter().any(|l| l.text.matches('%').count() > 1) { "multilevel" } else { "hybridMultilevel" };
                let levels: String =
                    list.levels.iter().take(LEVELS).enumerate().map(|(i, l)| level_xml(i, l, None, theme, strict)).collect();
                definitions.push_str(&format!(
                    "<w:abstractNum w:abstractNumId=\"{n}\"><w:multiLevelType w:val=\"{kind}\"/>{levels}</w:abstractNum>"
                ));
                made.insert(&list.abstract_id, (n, list));
                (n.to_string(), list)
            }
        };
        let mut body = String::new();
        let definition = lists.definition(&target, styles);
        for (i, level) in list.levels.iter().take(LEVELS).enumerate() {
            let mut differs = base.levels.get(i).is_none_or(|b| !same_level(b, level));
            if let (None, Some(d)) = (base.levels.get(i), definition) {
                let xml = level_xml(i, level, None, theme, strict);
                differs = *missing.entry(d).or_default().entry(i).or_insert_with(|| xml.clone()) != xml;
            }
            if differs || level.start_override.is_some() {
                body.push_str(&level_override(i, level, differs, None, theme, strict));
            }
        }
        nums.push_str(&format!(
            "<w:num w:numId=\"{}\"><w:abstractNumId w:val=\"{}\"/>{body}</w:num>",
            escape_attr(id),
            escape_attr(&target)
        ));
    }
    for (definition, mut levels) in missing {
        let mut head = String::new();
        for c in doc.elements(definition) {
            match doc.w(c) {
                Some("lvl") => {
                    levels.insert(int_attr(&doc, c, "ilvl").unwrap_or(0).max(0) as usize, doc.raw(c));
                }
                Some("multiLevelType") if doc.val(c).as_deref() == Some("singleLevel") => {
                    head.push_str("<w:multiLevelType w:val=\"hybridMultilevel\"/>");
                }
                _ => head.push_str(&doc.raw(c)),
            }
        }
        patch.set_inner(definition, &format!("{head}{}", levels.into_values().collect::<String>()));
    }
    // Definitions go before every list, and lists before what follows them.
    let end = doc.inner(root).end;
    if doc.self_closed(root) {
        patch.append(root, &format!("{definitions}{nums}"));
    } else {
        let after = lists.nums.last().map(|(_, n)| doc.span(*n).end);
        let tail = doc.elements(root).find(|&c| doc.w(c) == Some("numIdMacAtCleanup")).map_or(end, |c| doc.span(c).start);
        let first = lists.nums.first().map_or(tail, |(_, n)| doc.span(*n).start);
        let last = after.unwrap_or(tail);
        if !definitions.is_empty() {
            patch.replace(first..first, definitions);
        }
        if !nums.is_empty() {
            patch.replace(last..last, nums);
        }
    }
    Some(patch.finish())
}

fn level_xml(i: usize, level: &NumberingLevel, raw: Option<(&Doc, Id)>, theme: &Theme, strict: bool) -> String {
    let new = level_elements(level);
    let body = match raw {
        Some((doc, l)) => joined("lvl", &new, &level_elements(&read_level(doc, l, theme)), doc, l, strict),
        None => plain("lvl", &new, strict),
    };
    format!("<w:lvl w:ilvl=\"{i}\">{body}</w:lvl>")
}

fn level_override(i: usize, level: &NumberingLevel, redefine: bool, raw: Option<(&Doc, Id)>, theme: &Theme, strict: bool) -> String {
    let start = level.start_override.map(|s| format!("<w:startOverride w:val=\"{s}\"/>")).unwrap_or_default();
    let own = if redefine { level_xml(i, level, raw, theme, strict) } else { String::new() };
    format!("<w:lvlOverride w:ilvl=\"{i}\">{start}{own}</w:lvlOverride>")
}

// Sections

pub fn read_section(doc: &Doc, sect: Option<Id>, id: &str) -> Section {
    let mut s = Section {
        id: id.to_string(),
        kind: "nextPage".into(),
        page: Page { width: 12240, height: 15840, orientation: "portrait".into() },
        margins: PageMargins { top: 1440, right: 1440, bottom: 1440, left: 1440, header: 720, footer: 720, gutter: 0 },
        columns: Columns { count: 1, space: 720, separator: false, widths: None },
        ..Section::default()
    };
    let Some(sect) = sect else { return s };
    for c in doc.elements(sect) {
        let int = |n: &str, default: i64| int_attr(doc, c, n).unwrap_or(default);
        match doc.w(c) {
            Some(name @ ("headerReference" | "footerReference")) => {
                let kind = doc.wattr(c, "type").map_or("default".to_string(), |t| t.into_owned());
                if let Some(rel) = doc.attr(c, Ns::R, "id") {
                    let map = if name == "headerReference" { &mut s.headers } else { &mut s.footers };
                    map.insert(kind, rel.into_owned());
                }
            }
            Some("type") => s.kind = doc.val(c).map_or("nextPage".into(), |v| v.into_owned()),
            Some("pgSz") => {
                s.page.width = int("w", s.page.width);
                s.page.height = int("h", s.page.height);
                if doc.wattr(c, "orient").as_deref() == Some("landscape") {
                    s.page.orientation = "landscape".into();
                }
            }
            Some("pgMar") => {
                let m = &mut s.margins;
                for (n, v) in [
                    ("top", &mut m.top),
                    ("right", &mut m.right),
                    ("bottom", &mut m.bottom),
                    ("left", &mut m.left),
                    ("header", &mut m.header),
                    ("footer", &mut m.footer),
                    ("gutter", &mut m.gutter),
                ] {
                    *v = int(n, *v);
                }
            }
            Some("cols") => {
                let cols: Vec<Id> = doc.elements(c).filter(|&k| doc.w(k) == Some("col")).collect();
                s.columns.count = int("num", cols.len().max(1) as i64).max(1);
                s.columns.space =
                    int_attr(doc, c, "space").or_else(|| cols.first().and_then(|&k| int_attr(doc, k, "space"))).unwrap_or(720);
                s.columns.separator = doc.wattr(c, "sep").is_some_and(|v| !crate::elem::is_false(&v));
                let equal = doc.wattr(c, "equalWidth").is_none_or(|v| !crate::elem::is_false(&v));
                if !equal && cols.len() > 1 && cols.len() as i64 == s.columns.count {
                    let size = |k, n| int_attr(doc, k, n).unwrap_or(0);
                    s.columns.widths = Some(cols.iter().map(|&k| ColumnWidth { width: size(k, "w"), space: size(k, "space") }).collect());
                }
            }
            Some("titlePg") => s.title_page = is_on(doc, c),
            Some("footnotePr") => s.footnotes = read_note_numbering(doc, c, false),
            Some("endnotePr") => s.endnotes = read_note_numbering(doc, c, false),
            Some("pgNumType") => {
                let n = PageNumbers { start: int_attr(doc, c, "start"), format: doc.wattr(c, "fmt").map(|f| f.into_owned()) };
                s.page_numbers = non_empty(n);
            }
            _ => {}
        }
    }
    // Printer settings are a part of their own, and their relationship has one owner.
    let skip = ["headerReference", "footerReference", "sectPrChange", "printerSettings"];
    s.raw = Some(leftovers(&section_elements(&s), doc, sect, &skip)).filter(|r| !r.is_empty());
    s
}

fn read_note_numbering(doc: &Doc, id: Id, position: bool) -> Option<NoteNumbering> {
    non_empty(NoteNumbering {
        format: value(doc, id, "numFmt"),
        start: doc.wchild(id, "numStart").and_then(|c| int_attr(doc, c, "val")),
        restart: value(doc, id, "numRestart"),
        position: value(doc, id, "pos").filter(|_| position),
    })
}

fn note_numbering_e(name: &'static str, n: &NoteNumbering) -> Option<E> {
    let kids = [
        n.position.as_ref().map(|v| E::val("pos", v)),
        n.format.as_ref().map(|v| E::val("numFmt", v)),
        n.start.map(|v| E::val("numStart", v)),
        n.restart.as_ref().map(|v| E::val("numRestart", v)),
    ];
    group(name, kids.into_iter().flatten().collect())
}

fn section_elements(s: &Section) -> Vec<E> {
    let m = &s.margins;
    let mut size = E::new("pgSz").attr("w", s.page.width).attr("h", s.page.height);
    if s.page.orientation == "landscape" {
        size = size.attr("orient", "landscape");
    }
    let mut cols = E::new("cols");
    if s.columns.count > 1 {
        cols = cols.attr("num", s.columns.count);
    }
    if s.columns.separator {
        cols = cols.attr("sep", 1);
    }
    let notes =
        |name, n: &Option<NoteNumbering>| n.as_ref().and_then(|n| note_numbering_e(name, &NoteNumbering { position: None, ..n.clone() }));
    let mut out: Vec<E> = notes("footnotePr", &s.footnotes).into_iter().chain(notes("endnotePr", &s.endnotes)).collect();
    out.extend([
        E::val("type", &s.kind),
        size,
        E::new("pgMar")
            .attr("top", m.top)
            .attr("right", m.right)
            .attr("bottom", m.bottom)
            .attr("left", m.left)
            .attr("header", m.header)
            .attr("footer", m.footer)
            .attr("gutter", m.gutter),
    ]);
    if let Some(n) = s.page_numbers.as_ref().filter(|n| n.start.is_some() || n.format.is_some()) {
        out.push(E::new("pgNumType").opt("fmt", n.format.as_ref()).opt("start", n.start));
    }
    cols = cols.attr("space", s.columns.space);
    // Widths left over from another number of columns say nothing.
    if let Some(widths) = s.columns.widths.as_ref().filter(|w| w.len() > 1 && w.len() as i64 == s.columns.count) {
        cols = cols.attr("equalWidth", 0);
        cols.kids = widths.iter().map(|w| E::new("col").attr("w", w.width).attr("space", w.space)).collect();
    }
    out.push(cols);
    if s.title_page {
        out.push(E::new("titlePg"));
    }
    out
}

pub fn same_section(a: &Section, b: &Section) -> bool {
    section_elements(a) == section_elements(b) && a.headers == b.headers && a.footers == b.footers
}

/// `w:sectPr` for a section. Story ids must already be relationship ids.
pub fn write_section(new: &Section, source: Option<(&Doc, Id)>, strict: bool) -> String {
    let mut refs = Vec::new();
    for (tag, map) in [("headerReference", &new.headers), ("footerReference", &new.footers)] {
        for kind in ["even", "default", "first"] {
            if let Some(id) = map.get(kind) {
                refs.push((tag.to_string(), format!("<w:{tag} w:type=\"{kind}\" r:id=\"{}\"/>", escape_attr(id))));
            }
        }
    }
    let elements = section_elements(new);
    let merged = |doc: &Doc, sect: Id| -> Vec<(String, String)> {
        let mut old = section_elements(&read_section(doc, Some(sect), ""));
        // Values the XML does not say are written: it may come from another section.
        old.retain(|e| source.is_some() || doc.wchild(sect, e.name).is_some());
        merge_kids("sectPr", &elements, &old, doc, sect, strict)
            .into_iter()
            .filter(|(n, _)| !matches!(n.as_str(), "headerReference" | "footerReference"))
            .collect()
    };
    let raw = Doc::fragment(new.raw.as_deref().unwrap_or("")).ok();
    let mut items = match (source, &raw) {
        (Some((doc, sect)), _) => merged(doc, sect),
        (None, Some(doc)) => merged(doc, 0),
        (None, None) => elements.iter().map(|e| (e.name.to_string(), e.xml("sectPr", strict))).collect(),
    };
    refs.append(&mut items);
    // The original attributes (revision ids) stay on the element.
    let open = source.map_or("<w:sectPr>".to_string(), |(doc, sect)| {
        let raw = doc.raw(sect);
        format!("{}>", raw[..raw.find('>').unwrap_or(0)].trim_end_matches('/'))
    });
    let name = open[1..].split([' ', '>']).next().unwrap_or("w:sectPr").to_string();
    format!("{open}{}</{name}>", arrange("sectPr", refs))
}

// Settings

pub fn read_settings(doc: Option<&Doc>, styles: &StyleSheet) -> Settings {
    let mut s =
        Settings { default_tab_stop: 720, compatibility_mode: 12, language: styles.defaults.run.lang.clone(), ..Settings::default() };
    // Where the text says no language, Word takes that of the theme.
    let normal = styles.styles.get(&styles.default_paragraph_style).and_then(|s| s.run.as_ref()).and_then(|r| r.lang.clone());
    let said = normal.or_else(|| styles.defaults.run.lang.clone()).filter(|l| !l.is_empty());
    s.language.clone_from(&said);
    let Some((doc, root)) = doc.and_then(|d| Some((d, d.root()?))) else { return s };
    let notes = |name| doc.wchild(root, name).and_then(|n| read_note_numbering(doc, n, true));
    s.footnotes = notes("footnotePr");
    s.endnotes = notes("endnotePr");
    s.track_changes = flag(doc, root, "trackRevisions");
    s.even_and_odd_headers = flag(doc, root, "evenAndOddHeaders");
    s.borders_skip_header = flag(doc, root, "bordersDoNotSurroundHeader");
    s.borders_skip_footer = flag(doc, root, "bordersDoNotSurroundFooter");
    if let Some(v) = doc.wchild(root, "defaultTabStop").and_then(|c| int_attr(doc, c, "val")) {
        s.default_tab_stop = v;
    }
    if let Some(l) = doc.wchild(root, "themeFontLang").and_then(|l| doc.val(l)).filter(|l| said.is_none() && !l.is_empty()) {
        s.language = Some(l.into_owned());
    }
    if let Some(v) = compat_mode(doc, root).and_then(|c| int_attr(doc, c, "val")) {
        s.compatibility_mode = v;
    }
    s
}

fn compat_mode(doc: &Doc, root: Id) -> Option<Id> {
    let compat = doc.wchild(root, "compat")?;
    doc.elements(compat).find(|&c| doc.w(c) == Some("compatSetting") && doc.wattr(c, "name").as_deref() == Some("compatibilityMode"))
}

pub const EMPTY_SETTINGS: &str =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:settings xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"></w:settings>";

/// The settings part with the changes applied, or `None` without changes.
/// `notes` adds the separator declarations of a new notes part.
pub fn write_settings(source: Option<&str>, old: &Settings, new: &Settings, notes: &[&str]) -> Option<String> {
    let doc = Doc::parse(source.unwrap_or(EMPTY_SETTINGS)).ok()?;
    let root = doc.root()?;
    let mut patch = Patch::new(&doc);
    let mut put = |name: &str, xml: Option<String>| match (doc.wchild(root, name), xml) {
        (Some(c), xml) => patch.replace(doc.span(c), xml.unwrap_or_default()),
        (None, Some(xml)) => match insert_point(&doc, root, "settings", name) {
            Some(at) => patch.replace(at..at, xml),
            None => patch.append(root, &xml),
        },
        (None, None) => {}
    };
    if new.track_changes != old.track_changes {
        put("trackRevisions", new.track_changes.then(|| "<w:trackRevisions/>".into()));
    }
    if new.default_tab_stop != old.default_tab_stop && new.default_tab_stop > 0 {
        put("defaultTabStop", Some(format!("<w:defaultTabStop w:val=\"{}\"/>", new.default_tab_stop)));
    }
    if new.even_and_odd_headers != old.even_and_odd_headers {
        put("evenAndOddHeaders", new.even_and_odd_headers.then(|| "<w:evenAndOddHeaders/>".into()));
    }
    for (name, new, old) in [("footnotePr", &new.footnotes, &old.footnotes), ("endnotePr", &new.endnotes, &old.endnotes)] {
        let note = name.trim_end_matches("Pr");
        let source = doc.wchild(root, name);
        // A new notes part comes with its separators.
        let separators = notes.contains(&note) && source.is_none();
        if new == old && !separators {
            continue;
        }
        let kids = |n: &Option<NoteNumbering>| n.as_ref().and_then(|n| note_numbering_e(name, n)).map_or(Vec::new(), |e| e.kids);
        let mut inner = match source {
            Some(s) => joined(name, &kids(new), &kids(old), &doc, s, false),
            None => plain(name, &kids(new), false),
        };
        if separators {
            inner.push_str(&format!("<w:{note} w:id=\"-1\"/><w:{note} w:id=\"0\"/>"));
        }
        put(name, (!inner.is_empty()).then(|| format!("<w:{name}>{inner}</w:{name}>")));
    }
    if new.compatibility_mode != old.compatibility_mode && new.compatibility_mode > 0 {
        let entry = format!(
            "<w:compatSetting w:name=\"compatibilityMode\" w:uri=\"http://schemas.microsoft.com/office/word\" w:val=\"{}\"/>",
            new.compatibility_mode
        );
        match (compat_mode(&doc, root), doc.wchild(root, "compat")) {
            (Some(c), _) => patch.set_attr(c, "w:val", &new.compatibility_mode.to_string()),
            (None, Some(c)) => patch.append(c, &entry),
            (None, None) => match insert_point(&doc, root, "settings", "compat") {
                Some(at) => patch.replace(at..at, format!("<w:compat>{entry}</w:compat>")),
                None => patch.append(root, &format!("<w:compat>{entry}</w:compat>")),
            },
        }
    }
    if let Some(lang) = new.language.as_ref().filter(|_| new.language != old.language) {
        match (doc.wchild(root, "themeFontLang"), insert_point(&doc, root, "settings", "themeFontLang")) {
            (Some(c), _) => patch.set_attr(c, "w:val", lang),
            (None, Some(at)) => patch.replace(at..at, format!("<w:themeFontLang w:val=\"{}\"/>", escape_attr(lang))),
            (None, None) => patch.append(root, &format!("<w:themeFontLang w:val=\"{}\"/>", escape_attr(lang))),
        }
    }
    (!patch.is_empty()).then(|| patch.finish())
}
