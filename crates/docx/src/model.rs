//! Mirror of `apps/doclight/src/model/document.ts`. Change both together, and
//! only additively.

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

pub type Attrs = Map<String, Value>;

/// ProseMirror node.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Node {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Map::is_empty")]
    pub attrs: Attrs,
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Vec::is_empty")]
    pub content: Vec<Node>,
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// 1-based index of the origin record in the source part; 0 when synthetic.
    #[serde(skip)]
    pub(crate) origin: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Map::is_empty")]
    pub attrs: Attrs,
}

fn nullable<'de, D: Deserializer<'de>, T: Default + Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

/// Integers, accepting the fractions a browser computation can leave behind.
fn num<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
    Ok(Option::<f64>::deserialize(d)?.map(|v| v.round() as i64))
}

fn int<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
    Ok(num(d)?.unwrap_or_default())
}

fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

impl Node {
    pub fn new(kind: &str) -> Node {
        Node { kind: kind.to_string(), ..Node::default() }
    }

    pub fn text(text: impl Into<String>, marks: Vec<Mark>) -> Node {
        Node { kind: "text".into(), text: Some(text.into()), marks, ..Node::default() }
    }

    pub fn with(mut self, key: &str, value: impl Into<Value>) -> Node {
        self.set(key, value);
        self
    }

    /// Sets an attribute; null leaves it absent.
    pub fn set(&mut self, key: &str, value: impl Into<Value>) {
        let value = value.into();
        if !value.is_null() {
            self.attrs.insert(key.to_string(), value);
        }
    }

    pub fn attr(&self, key: &str) -> Option<&Value> {
        self.attrs.get(key).filter(|v| !v.is_null())
    }

    pub fn str(&self, key: &str) -> Option<&str> {
        self.attr(key).and_then(Value::as_str)
    }

    pub fn int(&self, key: &str) -> Option<i64> {
        self.attr(key).and_then(as_int)
    }

    pub fn flag(&self, key: &str) -> bool {
        self.attr(key).and_then(Value::as_bool).unwrap_or(false)
    }

    /// Plain text, with paragraphs separated by newlines.
    pub fn plain_text(&self) -> String {
        let mut out = String::new();
        self.collect_text(&mut out);
        out
    }

    fn collect_text(&self, out: &mut String) {
        match self.kind.as_str() {
            "text" => out.push_str(self.text.as_deref().unwrap_or_default()),
            "tab" => out.push('\t'),
            "hardBreak" => out.push('\n'),
            "noBreakHyphen" => out.push('-'),
            "rawInline" | "rawBlock" => out.push_str(self.str("text").unwrap_or_default()),
            _ => {
                self.content.iter().for_each(|c| c.collect_text(out));
                if self.kind == "paragraph" {
                    out.push('\n');
                }
            }
        }
    }
}

pub(crate) fn as_int(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_f64().filter(|f| f.is_finite()).map(|f| f.round() as i64))
}

impl Mark {
    pub fn new(kind: &str) -> Mark {
        Mark { kind: kind.to_string(), attrs: Attrs::new() }
    }

    pub fn with(mut self, key: &str, value: impl Into<Value>) -> Mark {
        let value = value.into();
        if !value.is_null() {
            self.attrs.insert(key.to_string(), value);
        }
        self
    }

    pub fn str(&self, key: &str) -> Option<&str> {
        self.attrs.get(key).and_then(Value::as_str)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpenedDocument {
    pub id: String,
    pub body: Node,
    pub parts: DocumentParts,
    pub preserved: Vec<PreservedFeature>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DocumentParts {
    pub styles: StyleSheet,
    pub numbering: Numbering,
    pub sections: BTreeMap<String, Section>,
    pub final_section_id: String,
    pub stories: BTreeMap<String, Story>,
    pub footnotes: BTreeMap<String, Node>,
    pub endnotes: BTreeMap<String, Node>,
    pub comments: BTreeMap<String, Comment>,
    pub media: BTreeMap<String, MediaInfo>,
    pub settings: Settings,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Story {
    pub kind: StoryKind,
    pub doc: Node,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StoryKind {
    Header,
    Footer,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StyleSheet {
    pub defaults: Defaults,
    pub styles: BTreeMap<String, Style>,
    pub default_paragraph_style: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Defaults {
    pub run: RunProps,
    pub paragraph: ParagraphProps,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Style {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub based_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quick: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run: Option<RunProps>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paragraph: Option<ParagraphProps>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<TableStyleProps>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dirty: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RunProps {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<Underline>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strike: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub double_strike: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shading: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub size: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vert_align: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caps: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub small_caps: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub letter_spacing: Option<i64>,
    /// Only read in document defaults and styles, like `ligatures`. Elsewhere it stays raw.
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub kern: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ligatures: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Underline {
    pub style: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ParagraphProps {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub indent_left: Option<i64>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub indent_right: Option<i64>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub first_line: Option<i64>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub space_before: Option<i64>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub space_after: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<Line>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contextual_spacing: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keep_next: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keep_lines: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_break_before: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub widow_control: Option<bool>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub outline_level: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shading: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub borders: Option<BTreeMap<String, Border>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tabs: Option<Vec<TabStop>>,
    /// `Some(None)` removes the numbering inherited from the style.
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub numbering: Option<Option<NumRef>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Line {
    #[serde(deserialize_with = "int")]
    pub value: i64,
    pub rule: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct NumRef {
    #[serde(rename = "numId")]
    pub num_id: String,
    #[serde(default, deserialize_with = "int")]
    pub level: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Border {
    pub style: String,
    #[serde(default, deserialize_with = "int")]
    pub size: i64,
    #[serde(default, deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub space: Option<i64>,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TabStop {
    #[serde(deserialize_with = "int")]
    pub pos: i64,
    pub align: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub leader: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CellMargins {
    #[serde(deserialize_with = "int")]
    pub top: i64,
    #[serde(deserialize_with = "int")]
    pub right: i64,
    #[serde(deserialize_with = "int")]
    pub bottom: i64,
    #[serde(deserialize_with = "int")]
    pub left: i64,
}

pub type Borders = BTreeMap<String, Border>;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TableStyleProps {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub borders: Option<Borders>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cell_margins: Option<CellMargins>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shading: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub band_size: Option<BandSize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub regions: Option<BTreeMap<String, TableRegionProps>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct BandSize {
    pub rows: i64,
    pub cols: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TableRegionProps {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run: Option<RunProps>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paragraph: Option<ParagraphProps>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub borders: Option<Borders>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shading: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Numbering {
    pub lists: BTreeMap<String, NumberingList>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NumberingList {
    pub abstract_id: String,
    pub levels: Vec<NumberingLevel>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dirty: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NumberingLevel {
    pub format: String,
    pub text: String,
    #[serde(deserialize_with = "int")]
    pub start: i64,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub start_override: Option<i64>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub restart_after: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub legal: Option<bool>,
    pub suffix: String,
    pub align: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paragraph: Option<ParagraphProps>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run: Option<RunProps>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Section {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub page: Page,
    pub margins: PageMargins,
    pub columns: Columns,
    pub headers: BTreeMap<String, String>,
    pub footers: BTreeMap<String, String>,
    pub title_page: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_numbers: Option<PageNumbers>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub footnotes: Option<NoteNumbering>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endnotes: Option<NoteNumbering>,
    /// The rest of `w:sectPr`, for a section cut from this one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dirty: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Page {
    #[serde(deserialize_with = "int")]
    pub width: i64,
    #[serde(deserialize_with = "int")]
    pub height: i64,
    pub orientation: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PageMargins {
    #[serde(deserialize_with = "int")]
    pub top: i64,
    #[serde(deserialize_with = "int")]
    pub right: i64,
    #[serde(deserialize_with = "int")]
    pub bottom: i64,
    #[serde(deserialize_with = "int")]
    pub left: i64,
    #[serde(deserialize_with = "int")]
    pub header: i64,
    #[serde(deserialize_with = "int")]
    pub footer: i64,
    #[serde(deserialize_with = "int")]
    pub gutter: i64,
}

/// How notes are numbered.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct NoteNumbering {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub start: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart: Option<String>,
    /// Only in the settings.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Columns {
    #[serde(deserialize_with = "int")]
    pub count: i64,
    #[serde(deserialize_with = "int")]
    pub space: i64,
    pub separator: bool,
    /// One per column, when they are not all the same.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub widths: Option<Vec<ColumnWidth>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ColumnWidth {
    #[serde(deserialize_with = "int")]
    pub width: i64,
    #[serde(deserialize_with = "int")]
    pub space: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PageNumbers {
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub start: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Comment {
    pub id: String,
    pub author: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub initials: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    pub resolved: bool,
    pub doc: Node,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MediaInfo {
    pub id: String,
    pub mime: String,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub width: Option<i64>,
    #[serde(deserialize_with = "num", skip_serializing_if = "Option::is_none")]
    pub height: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub track_changes: bool,
    pub even_and_odd_headers: bool,
    #[serde(deserialize_with = "int")]
    pub default_tab_stop: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(deserialize_with = "int")]
    pub compatibility_mode: i64,
    /// For the sections that do not say theirs.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub footnotes: Option<NoteNumbering>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endnotes: Option<NoteNumbering>,
    /// Page borders measured from the text leave the header or the footer out. Read only.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub borders_skip_header: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub borders_skip_footer: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreservedFeature {
    pub kind: String,
    pub count: usize,
}
