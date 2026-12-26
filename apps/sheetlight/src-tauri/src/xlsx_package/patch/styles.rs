//! Adds formats to `styles.xml`.
//!
//! The engine does not model all of a format (gradients, rotation, indents, protection, exact
//! sizes…), so every format it loads carries a mark that says which one of the file it was. A new
//! format is written as that one with only what the user changed.

use std::collections::HashMap;

use ironcalc_base::types::{Alignment, Border, BorderItem, BorderStyle, Color, Font, HorizontalAlignment, Style, Styles, VerticalAlignment};

use crate::xlsx_package::xml::{self, Elem};

use super::cells::number;
use super::rewrite::Edits;

/// The mark goes above the font family, a number under 1000 that nothing shows.
const MARK: i32 = 1000;

/// Marks every format of a workbook just loaded.
pub fn mark(styles: &mut Styles) {
    let marked: Vec<Font> = styles
        .cell_xfs
        .iter()
        .enumerate()
        .map(|(i, xf)| {
            let mut font = styles.fonts.get(xf.font_id as usize).cloned().unwrap_or_default();
            font.family = font.family.rem_euclid(MARK) + MARK * (i as i32 + 1);
            font
        })
        .collect();
    let first = styles.fonts.len() as i32;
    styles.fonts.extend(marked);
    for (i, xf) in styles.cell_xfs.iter_mut().enumerate() {
        xf.font_id = first + i as i32;
    }
}

/// Which format of the file a style comes from.
pub fn origin(style: &Style) -> Option<usize> {
    usize::try_from(style.font.family / MARK - 1).ok()
}

/// A style that goes to another workbook.
pub fn unmark(style: &mut Style) {
    style.font.family = style.font.family.rem_euclid(MARK);
}

/// Marks a style that came from another workbook as based on the default format.
pub fn adopt(style: &mut Style, base: &Style) {
    unmark(style);
    if base.font.family >= MARK {
        style.font.family += MARK;
    }
}

struct List {
    items: Vec<String>,
    old: usize,
}

impl List {
    fn index_of(&mut self, item: String) -> usize {
        match self.items.iter().position(|i| *i == item) {
            Some(at) => at,
            None => {
                self.items.push(item);
                self.items.len() - 1
            }
        }
    }
}

pub struct StyleWriter<'a> {
    text: &'a str,
    /// Formats of the file as the engine read them.
    file: &'a Styles,
    prefix: String,
    fonts: List,
    fills: List,
    borders: List,
    formats: List,
    xfs: List,
    /// Engine index → index in the file, for the new ones.
    done: HashMap<i32, u32>,
}

const LISTS: [&str; 5] = ["fonts", "fills", "borders", "numFmts", "cellXfs"];

impl<'a> StyleWriter<'a> {
    pub fn new(text: &'a str, file: &'a Styles) -> Self {
        let elems = xml::elements_upto(text, 2);
        let list = |name: &str| {
            let items: Vec<String> = elems
                .iter()
                .find(|e| e.local() == name && e.depth == 1)
                .map(|l| xml::children(&elems, l).map(|e| e.text(text).to_string()).collect())
                .unwrap_or_default();
            List { old: items.len(), items }
        };
        let prefix = xml::root(&elems).and_then(|r| r.prefix()).map(|p| format!("{p}:")).unwrap_or_default();
        StyleWriter { text, file, prefix, fonts: list(LISTS[0]), fills: list(LISTS[1]), borders: list(LISTS[2]), formats: list(LISTS[3]), xfs: list(LISTS[4]), done: HashMap::new() }
    }

    /// The index in the file of style `index` of `styles`, adding it when it is new.
    pub fn index(&mut self, index: i32, styles: &Styles) -> u32 {
        if (index as usize) < self.file.cell_xfs.len() {
            return index.max(0) as u32;
        }
        if let Some(done) = self.done.get(&index) {
            return *done;
        }
        let written = crate::engine::workbook::style_at(styles, index).map_or(0, |style| self.add(&style));
        self.done.insert(index, written);
        written
    }

    fn add(&mut self, style: &Style) -> u32 {
        let from = origin(style).filter(|i| *i < self.xfs.old).unwrap_or(0);
        let Some(source) = self.xfs.items.get(from).cloned() else { return 0 };
        let Some(base) = crate::engine::workbook::style_at(self.file, from as i32) else { return 0 };
        let elems = xml::elements(&source);
        let Some(root) = xml::root(&elems) else { return 0 };
        let mut tag = source[root.start..root.open_end].to_string();
        let id = |name: &str| root.attr(name).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
        let set = |tag: &mut String, name: &str, value: String, apply: &str| {
            *tag = xml::set_attr(&xml::set_attr(tag, name, &value), apply, "1");
        };

        let mut font = style.font.clone();
        font.family = base.font.family;
        if font != base.font {
            let old = self.fonts.items.get(id("fontId")).cloned().unwrap_or_else(|| "<font/>".to_string());
            let at = self.fonts.index_of(font_xml(&old, &base.font, &font));
            set(&mut tag, "fontId", at.to_string(), "applyFont");
        }
        if style.fill != base.fill {
            let p = &self.prefix;
            let at = match color_attrs(&style.fill.color) {
                None => 0,
                Some(color) => self.fills.index_of(format!("<{p}fill><{p}patternFill patternType=\"solid\"><{p}fgColor {color}/><{p}bgColor indexed=\"64\"/></{p}patternFill></{p}fill>")),
            };
            set(&mut tag, "fillId", at.to_string(), "applyFill");
        }
        if style.border != base.border {
            let old = self.borders.items.get(id("borderId")).cloned().unwrap_or_else(|| "<border/>".to_string());
            let at = self.borders.index_of(border_xml(&old, &base.border, &style.border));
            set(&mut tag, "borderId", at.to_string(), "applyBorder");
        }
        if !style.num_fmt.eq_ignore_ascii_case(&base.num_fmt) {
            let format = self.number_format(&style.num_fmt);
            set(&mut tag, "numFmtId", format.to_string(), "applyNumberFormat");
        }
        if style.quote_prefix != base.quote_prefix {
            tag = if style.quote_prefix { xml::set_attr(&tag, "quotePrefix", "1") } else { xml::remove_attr(&tag, "quotePrefix") };
        }

        let old_alignment = xml::children(&elems, &root).find(|e| e.local() == "alignment").copied();
        let mut children: String = xml::children(&elems, &root).filter(|e| e.local() != "alignment").map(|e| e.text(&source)).collect();
        let (new, old) = (style.alignment.clone().unwrap_or_default(), base.alignment.clone().unwrap_or_default());
        let mut alignment = old_alignment.map(|e| e.text(&source).to_string()).unwrap_or_default();
        if new != old {
            alignment = alignment_xml(&alignment, &old, &new, &self.prefix);
            tag = xml::set_attr(&tag, "applyAlignment", "1");
        }
        // The alignment goes first.
        children.insert_str(0, &alignment);
        let open = tag.trim_end_matches('>').trim_end_matches('/').trim_end();
        let xf = if children.is_empty() { format!("{open}/>") } else { format!("{open}>{children}</{}>", root.name) };
        self.xfs.index_of(xf) as u32
    }

    fn number_format(&mut self, code: &str) -> u32 {
        if code.eq_ignore_ascii_case("general") {
            return 0;
        }
        if let Some(id) = built_in(code) {
            return id;
        }
        let entry = |item: &String| {
            let elems = xml::elements(item);
            let root = xml::root(&elems)?;
            Some((root.attr("numFmtId")?.parse::<u32>().ok()?, root.attr("formatCode")?.into_owned()))
        };
        let known: Vec<(u32, String)> = self.formats.items.iter().filter_map(entry).collect();
        if let Some((id, _)) = known.iter().find(|(_, c)| c == code) {
            return *id;
        }
        let id = known.iter().map(|k| k.0).max().unwrap_or(0).max(163) + 1;
        self.formats.items.push(format!("<{}numFmt numFmtId=\"{id}\" formatCode=\"{}\"/>", self.prefix, xml::escape(code)));
        id
    }

    /// The part with the new formats, or `None` when there are none.
    pub fn finish(self) -> Option<String> {
        let lists = [&self.fonts, &self.fills, &self.borders, &self.formats, &self.xfs];
        if lists.iter().all(|l| l.items.len() == l.old) {
            return None;
        }
        let elems = xml::elements_upto(self.text, 1);
        let root = xml::root(&elems)?;
        let mut edits = Edits::default();
        for (name, list) in LISTS.iter().zip(lists) {
            if list.items.len() == list.old {
                continue;
            }
            let new = list.items[list.old..].concat();
            let count = list.items.len().to_string();
            match elems.iter().find(|e| e.local() == *name) {
                Some(e) if e.close_start != e.end => {
                    edits.push(e.start, e.open_end, xml::set_attr(&self.text[e.start..e.open_end], "count", &count));
                    edits.push(e.close_start, e.close_start, new);
                }
                Some(e) => edits.push(e.start, e.end, format!("<{0}{name} count=\"{count}\">{new}</{0}{name}>", self.prefix)),
                // Only the number formats can be missing, and they go first.
                None => edits.push(root.open_end, root.open_end, format!("<{0}{name} count=\"{count}\">{new}</{0}{name}>", self.prefix)),
            }
        }
        Some(edits.apply(self.text))
    }
}

/// Attributes of a `<color>`.
pub fn color_attrs(color: &Color) -> Option<String> {
    match color {
        Color::None => None,
        Color::Rgb(rgb) => Some(format!("rgb=\"FF{}\"", rgb.trim_start_matches('#').to_ascii_uppercase())),
        Color::Theme(theme, tint) if *tint == 0.0 => Some(format!("theme=\"{theme}\"")),
        Color::Theme(theme, tint) => Some(format!("theme=\"{theme}\" tint=\"{}\"", number(*tint))),
    }
}

/// Splits an element into its start tag and its children.
#[allow(clippy::type_complexity)]
fn open<'t>(text: &'t str, elems: &[Elem<'t>]) -> Option<(String, String, Vec<(String, String)>)> {
    let root = xml::root(elems)?;
    let tag = text[root.start..root.open_end].trim_end_matches('>').trim_end_matches('/').trim_end().to_string();
    let children = xml::children(elems, &root).map(|e| (e.local().to_string(), e.text(text).to_string())).collect();
    Some((tag, root.name.to_string(), children))
}

/// Puts `new` (or nothing) in the place of child `name`, keeping the order of `order`.
fn replace(children: &mut Vec<(String, String)>, order: &[&str], name: &str, new: Option<String>) {
    children.retain(|(n, _)| n != name);
    let Some(new) = new else { return };
    let rank = |n: &str| order.iter().position(|o| *o == n).unwrap_or(order.len());
    let at = children.iter().position(|(n, _)| rank(n) > rank(name)).unwrap_or(children.len());
    children.insert(at, (name.to_string(), new));
}

fn font_xml(old: &str, base: &Font, font: &Font) -> String {
    const ORDER: [&str; 15] = ["b", "i", "strike", "condense", "extend", "outline", "shadow", "u", "vertAlign", "sz", "color", "name", "family", "charset", "scheme"];
    let elems = xml::elements(old);
    let Some((tag, name, mut children)) = open(old, &elems) else { return old.to_string() };
    let p = name.split_once(':').map(|(p, _)| format!("{p}:")).unwrap_or_default();
    let mut flag = |element: &str, was: bool, is: bool| {
        if was != is {
            replace(&mut children, &ORDER, element, is.then(|| format!("<{p}{element}/>")));
        }
    };
    flag("b", base.b, font.b);
    flag("i", base.i, font.i);
    flag("strike", base.strike, font.strike);
    flag("u", base.u, font.u);
    if font.sz != base.sz {
        replace(&mut children, &ORDER, "sz", Some(format!("<{p}sz val=\"{}\"/>", font.sz)));
    }
    if font.color != base.color {
        replace(&mut children, &ORDER, "color", color_attrs(&font.color).map(|c| format!("<{p}color {c}/>")));
    }
    if font.name != base.name {
        replace(&mut children, &ORDER, "name", Some(format!("<{p}name val=\"{}\"/>", xml::escape(&font.name))));
        // They described the other font.
        for gone in ["family", "charset", "scheme"] {
            replace(&mut children, &ORDER, gone, None);
        }
    }
    let inner: String = children.into_iter().map(|(_, x)| x).collect();
    format!("{tag}>{inner}</{name}>")
}

fn line_name(style: &BorderStyle) -> &'static str {
    match style {
        BorderStyle::Thin => "thin",
        BorderStyle::Medium => "medium",
        BorderStyle::Thick => "thick",
        BorderStyle::Double => "double",
        BorderStyle::Dotted => "dotted",
        BorderStyle::SlantDashDot => "slantDashDot",
        BorderStyle::MediumDashed => "mediumDashed",
        BorderStyle::MediumDashDotDot => "mediumDashDotDot",
        BorderStyle::MediumDashDot => "mediumDashDot",
    }
}

fn border_xml(old: &str, base: &Border, border: &Border) -> String {
    const ORDER: [&str; 9] = ["start", "left", "end", "right", "top", "bottom", "diagonal", "vertical", "horizontal"];
    let elems = xml::elements(old);
    let Some((tag, name, mut children)) = open(old, &elems) else { return old.to_string() };
    let p = name.split_once(':').map(|(p, _)| format!("{p}:")).unwrap_or_default();
    let sides: [(&str, &Option<BorderItem>, &Option<BorderItem>); 4] =
        [("left", &base.left, &border.left), ("right", &base.right, &border.right), ("top", &base.top, &border.top), ("bottom", &base.bottom, &border.bottom)];
    for (side, was, is) in sides {
        if was == is {
            continue;
        }
        let new = match is {
            None => format!("<{p}{side}/>"),
            Some(item) => {
                let color = color_attrs(&item.color).unwrap_or_else(|| "auto=\"1\"".to_string());
                format!("<{p}{side} style=\"{}\"><{p}color {color}/></{p}{side}>", line_name(&item.style))
            }
        };
        replace(&mut children, &ORDER, side, Some(new));
    }
    let inner: String = children.into_iter().map(|(_, x)| x).collect();
    format!("{tag}>{inner}</{name}>")
}

fn alignment_xml(old: &str, base: &Alignment, new: &Alignment, prefix: &str) -> String {
    let mut tag = if old.is_empty() { format!("<{prefix}alignment/>") } else { old.to_string() };
    if new.horizontal != base.horizontal {
        tag = match new.horizontal {
            HorizontalAlignment::General => xml::remove_attr(&tag, "horizontal"),
            ref h => xml::set_attr(&tag, "horizontal", &h.to_string()),
        };
        // An indent only goes with the sides.
        if !matches!(new.horizontal, HorizontalAlignment::Left | HorizontalAlignment::Right | HorizontalAlignment::Distributed) {
            tag = xml::remove_attr(&tag, "indent");
        }
    }
    if new.vertical != base.vertical {
        tag = match new.vertical {
            VerticalAlignment::Bottom => xml::remove_attr(&tag, "vertical"),
            ref v => xml::set_attr(&tag, "vertical", &v.to_string()),
        };
    }
    if new.wrap_text != base.wrap_text {
        tag = if new.wrap_text { xml::set_attr(&tag, "wrapText", "1") } else { xml::remove_attr(&tag, "wrapText") };
    }
    if tag.contains('=') {
        tag
    } else {
        String::new()
    }
}

/// Formats every Excel knows by number (ECMA-376 Part 1, 18.8.30). Those of dates and currency follow the
/// region of who opens the file only by their number: with this code written they would be always American.
fn built_in(code: &str) -> Option<u32> {
    const CODES: [(u32, &str); 35] = [
        (1, "0"), (2, "0.00"), (3, "#,##0"), (4, "#,##0.00"), (9, "0%"), (10, "0.00%"), (11, "0.00E+00"), (12, "# ?/?"), (13, "# ??/??"), (18, "h:mm AM/PM"),
        (19, "h:mm:ss AM/PM"), (20, "h:mm"), (21, "h:mm:ss"), (49, "@"), (5, "$#,##0_);($#,##0)"), (6, "$#,##0_);[Red]($#,##0)"), (7, "$#,##0.00_);($#,##0.00)"),
        (8, "$#,##0.00_);[Red]($#,##0.00)"), (14, "mm-dd-yy"), (15, "d-mmm-yy"), (16, "d-mmm"), (17, "mmm-yy"), (22, "m/d/yy h:mm"),
        (37, "#,##0_);(#,##0)"), (38, "#,##0_);[Red](#,##0)"), (39, "#,##0.00_);(#,##0.00)"), (40, "#,##0.00_);[Red](#,##0.00)"),
        (41, "_(* #,##0_);_(* \\(#,##0\\);_(* \"-\"_);_(@_)"), (42, "_(\"$\"* #,##0_);_(\"$\"* \\(#,##0\\);_(\"$\"* \"-\"_);_(@_)"),
        (43, "_(* #,##0.00_);_(* \\(#,##0.00\\);_(* \"-\"??_);_(@_)"), (44, "_(\"$\"* #,##0.00_);_(\"$\"* \\(#,##0.00\\);_(\"$\"* \"-\"??_);_(@_)"),
        (45, "mm:ss"), (46, "[h]:mm:ss"), (47, "mmss.0"), (48, "##0.0E+0"),
    ];
    CODES.iter().find(|(_, c)| *c == code).map(|(id, _)| *id)
}

#[cfg(test)]
mod tests {
    use super::*;

    const STYLES: &str = r#"<styleSheet xmlns="x"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><u val="double"/><sz val="10.5"/><color theme="1"/><name val="Arial"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border diagonalUp="1"><left style="hair"><color auto="1"/></left><right/><top/><bottom/><diagonal style="thin"/></border></borders><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"><alignment horizontal="left" indent="3" textRotation="45"/><protection locked="0"/></xf></cellXfs></styleSheet>"#;

    fn file() -> Styles {
        let fonts = vec![Font { name: "Calibri".into(), sz: 11, ..Font::default() }, Font { name: "Arial".into(), sz: 11, u: true, color: Color::Theme(1, 0.0), scheme: ironcalc_base::types::FontScheme::None, ..Font::default() }];
        let mut styles = Styles { fonts, ..Styles::default() };
        styles.borders = vec![Border { left: Some(BorderItem { style: BorderStyle::Thin, color: Color::None }), diagonal_up: true, ..Border::default() }];
        let second = ironcalc_base::types::CellXfs { font_id: 1, alignment: Some(Alignment { horizontal: HorizontalAlignment::Left, ..Alignment::default() }), ..styles.cell_xfs[0].clone() };
        styles.cell_xfs.push(second);
        mark(&mut styles);
        styles
    }

    #[test]
    fn a_new_format_keeps_what_the_engine_does_not_know() {
        let file = file();
        let mut now = file.clone();
        let mut style = crate::engine::workbook::style_at(&now, 1).unwrap();
        assert_eq!(origin(&style), Some(1));
        style.font.b = true;
        style.fill.color = Color::Rgb("#ffcc00".into());
        style.num_fmt = "0.000".into();
        style.border.top = Some(BorderItem { style: BorderStyle::Medium, color: Color::Rgb("#FF0000".into()) });
        let new = now.create_new_style(&style);
        let mut writer = StyleWriter::new(STYLES, &file);
        assert_eq!(writer.index(1, &now), 1);
        assert_eq!(writer.index(new, &now), 2);
        let text = writer.finish().unwrap();
        for part in [
            r#"<numFmts count="1"><numFmt numFmtId="164" formatCode="0.000"/></numFmts><fonts count="3">"#,
            r#"<font><b/><u val="double"/><sz val="10.5"/><color theme="1"/><name val="Arial"/><family val="2"/></font></fonts>"#,
            r#"<fill><patternFill patternType="solid"><fgColor rgb="FFFFCC00"/><bgColor indexed="64"/></patternFill></fill></fills>"#,
            r#"<border diagonalUp="1"><left style="hair"><color auto="1"/></left><right/><top style="medium"><color rgb="FFFF0000"/></top><bottom/><diagonal style="thin"/></border></borders>"#,
            r#"<xf numFmtId="164" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment horizontal="left" indent="3" textRotation="45"/><protection locked="0"/></xf></cellXfs>"#,
        ] {
            assert!(text.contains(part), "{part}\n{text}");
        }
    }

    /// Excel shows them with the region of the PC only when the file has the number and no code.
    #[test]
    fn the_formats_of_excel_are_saved_by_their_number() {
        let file = file();
        for id in (1..=22).chain(37..=49) {
            let code = ironcalc_base::number_format::get_num_fmt(id, &file.num_fmts);
            let mut now = file.clone();
            let mut style = crate::engine::workbook::style_at(&now, 0).unwrap();
            style.num_fmt = code.clone();
            let new = now.create_new_style(&style);
            let mut writer = StyleWriter::new(STYLES, &file);
            writer.index(new, &now);
            let text = writer.finish().unwrap();
            assert!(text.contains(&format!("<xf numFmtId=\"{id}\" ")) && !text.contains("<numFmt "), "{id} {code}\n{text}");
        }
    }

    #[test]
    fn a_change_undone_by_hand_adds_nothing() {
        let file = file();
        let mut now = file.clone();
        let style = crate::engine::workbook::style_at(&now, 1).unwrap();
        let again = now.create_new_style(&style);
        let mut writer = StyleWriter::new(STYLES, &file);
        assert_eq!(writer.index(again, &now), 1);
        assert!(writer.finish().is_none());
    }

    #[test]
    fn alignment_changes_one_thing_at_a_time() {
        let base = Alignment { horizontal: HorizontalAlignment::Left, ..Alignment::default() };
        let old = r#"<alignment horizontal="left" indent="3" textRotation="45"/>"#;
        let center = Alignment { horizontal: HorizontalAlignment::Center, ..base.clone() };
        assert_eq!(alignment_xml(old, &base, &center, ""), r#"<alignment horizontal="center" textRotation="45"/>"#);
        let wrap = Alignment { wrap_text: true, ..base.clone() };
        assert_eq!(alignment_xml(old, &base, &wrap, ""), r#"<alignment horizontal="left" indent="3" textRotation="45" wrapText="1"/>"#);
        assert_eq!(alignment_xml(r#"<alignment horizontal="left"/>"#, &base, &Alignment::default(), ""), "");
    }
}
