//! Canonical property elements and their merge with the original XML.
//!
//! Known properties are turned into small [`E`] trees. When reading, an
//! element that is not exactly its canonical form is also kept raw. When
//! writing, the raw element wins while its value is unchanged; otherwise only
//! the attributes that changed are replaced, so nothing unknown is lost.

use crate::ns::Ns;
use crate::xml::{escape_attr, local_name, Doc, Id};

#[derive(Debug, Clone, Default, PartialEq)]
pub struct E {
    pub name: &'static str,
    pub attrs: Vec<(&'static str, String)>,
    pub kids: Vec<E>,
}

impl E {
    pub fn new(name: &'static str) -> E {
        E { name, ..E::default() }
    }

    pub fn val(name: &'static str, value: impl ToString) -> E {
        E::new(name).attr("val", value)
    }

    pub fn on(name: &'static str, on: bool) -> E {
        if on {
            E::new(name)
        } else {
            E::val(name, 0)
        }
    }

    pub fn attr(mut self, name: &'static str, value: impl ToString) -> E {
        self.attrs.push((name, value.to_string()));
        self
    }

    pub fn opt(self, name: &'static str, value: Option<impl ToString>) -> E {
        match value {
            Some(v) => self.attr(name, v),
            None => self,
        }
    }

    pub fn kid(mut self, e: E) -> E {
        self.kids.push(e);
        self
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(n, _)| *n == name).map(|(_, v)| v.as_str())
    }

    pub fn write(&self, parent: &str, strict: bool, out: &mut String) {
        let name = out_element(parent, self.name, strict);
        out.push_str("<w:");
        out.push_str(name);
        for (n, v) in &self.attrs {
            push_attr(out, self.name, n, v, strict);
        }
        if self.kids.is_empty() {
            out.push_str("/>");
            return;
        }
        out.push('>');
        for k in &self.kids {
            k.write(self.name, strict, out);
        }
        out.push_str(&format!("</w:{name}>"));
    }

    pub fn xml(&self, parent: &str, strict: bool) -> String {
        let mut out = String::new();
        self.write(parent, strict, &mut out);
        out
    }
}

fn push_attr(out: &mut String, el: &str, name: &str, value: &str, strict: bool) {
    let (name, value) = if strict {
        let name = match (el, name) {
            ("ind", "left") => "start",
            ("ind", "right") => "end",
            _ => name,
        };
        let value = match (el, value) {
            ("jc" | "tab" | "lvlJc", "left") => "start",
            ("jc" | "tab" | "lvlJc", "right") => "end",
            _ => value,
        };
        (name, value)
    } else {
        (name, value)
    };
    out.push_str(" w:");
    out.push_str(name);
    out.push_str("=\"");
    out.push_str(&escape_attr(value));
    out.push('"');
}

/// Parents whose sides are `start`/`end` in strict documents.
fn has_logical_sides(parent: &str) -> bool {
    matches!(parent, "tblBorders" | "tcBorders" | "tblCellMar" | "tcMar")
}

fn out_element<'a>(parent: &str, name: &'a str, strict: bool) -> &'a str {
    if strict && has_logical_sides(parent) {
        match name {
            "left" => return "start",
            "right" => return "end",
            _ => {}
        }
    }
    name
}

/// Element name with the strict side names folded into the transitional ones.
pub fn element_name<'a>(doc: &Doc<'a>, id: Id) -> &'a str {
    let name = doc.local(id);
    if matches!(name, "start" | "end") && has_logical_sides(doc.local(doc.parent(id))) {
        return if name == "start" { "left" } else { "right" };
    }
    name
}

fn attr_alias<'a>(el: &str, name: &'a str) -> &'a str {
    if el == "ind" {
        return match name {
            "start" => "left",
            "end" => "right",
            "startChars" => "leftChars",
            "endChars" => "rightChars",
            n => n,
        };
    }
    name
}

pub fn value_alias<'a>(el: &str, value: &'a str) -> &'a str {
    if matches!(el, "jc" | "tab" | "lvlJc") {
        return match value {
            "start" => "left",
            "end" => "right",
            v => v,
        };
    }
    value
}

pub fn is_false(v: &str) -> bool {
    matches!(v, "0" | "false" | "off")
}

const TOGGLES: &[&str] = &[
    "b",
    "bCs",
    "i",
    "iCs",
    "caps",
    "smallCaps",
    "strike",
    "dstrike",
    "vanish",
    "keepNext",
    "keepLines",
    "pageBreakBefore",
    "widowControl",
    "contextualSpacing",
    "cantSplit",
    "tblHeader",
    "titlePg",
    "qFormat",
    "semiHidden",
    "trackRevisions",
    "evenAndOddHeaders",
];

/// Complex-script twins, written along with their Latin property.
fn is_twin(name: &str) -> bool {
    matches!(name, "bCs" | "iCs" | "szCs")
}

/// Whether the source element says exactly what `e` says.
pub fn same(e: &E, doc: &Doc, id: Id) -> bool {
    if doc.ns(id) != Ns::W || element_name(doc, id) != e.name {
        return false;
    }
    let mut seen = 0;
    for a in doc.attrs(id) {
        if a.ns != Ns::W && a.ns != Ns::None {
            return false;
        }
        let value = doc.attr_value(a);
        let name = attr_alias(e.name, local_name(a.name));
        if TOGGLES.contains(&e.name) && name == "val" {
            if is_false(&value) != e.get("val").is_some() {
                return false;
            }
            seen += e.attrs.len();
            continue;
        }
        let value = value_alias(e.name, &value);
        match e.get(name) {
            Some(v)
                if v == value
                    || matches!(name, "color" | "fill") && v.eq_ignore_ascii_case(value)
                    || e.name == "color" && v.eq_ignore_ascii_case(value) =>
            {
                seen += 1
            }
            _ => return false,
        }
    }
    if seen != e.attrs.len() {
        return false;
    }
    let mut kids: Vec<&E> = e.kids.iter().collect();
    for c in doc.elements(id) {
        match kids.iter().position(|k| same(k, doc, c)) {
            Some(i) => {
                kids.remove(i);
            }
            None => return false,
        }
    }
    kids.iter().all(|k| is_twin(k.name))
}

/// The children of `holder` that `canon` does not fully express, verbatim.
pub fn leftovers(canon: &[E], doc: &Doc, holder: Id, skip: &[&str]) -> String {
    let mut out = String::new();
    for c in doc.elements(holder) {
        let known = doc.ns(c) == Ns::W;
        if known && skip.contains(&doc.local(c)) {
            continue;
        }
        if known && canon.iter().any(|e| same(e, doc, c)) {
            continue;
        }
        // An empty mark formatting says nothing.
        if doc.w(c) == Some("rPr") && doc.elements(c).next().is_none() {
            continue;
        }
        out.push_str(&doc.raw(c));
    }
    out
}

/// Attribute whose value makes `name` meaningful: a theme color is only valid
/// next to the color it was computed for.
fn base_attr<'a>(el: &str, name: &'a str) -> &'a str {
    match (el, name) {
        ("rFonts", "asciiTheme") => "ascii",
        ("rFonts", "hAnsiTheme") => "hAnsi",
        ("rFonts", "cstheme") => "cs",
        ("color", "themeColor" | "themeTint" | "themeShade") => "val",
        ("shd", _) => "fill",
        (_, "themeColor" | "themeTint" | "themeShade") => "color",
        ("spacing", "beforeAutospacing" | "beforeLines") => "before",
        ("spacing", "afterAutospacing" | "afterLines") => "after",
        ("ind", "leftChars") => "left",
        ("ind", "rightChars") => "right",
        ("ind", "firstLineChars" | "hangingChars" | "hanging") => "firstLine",
        ("tblLook", _) => "val",
        ("pgSz", "code") => "w",
        _ => name,
    }
}

fn differs(new: Option<&E>, old: Option<&E>, name: &str) -> bool {
    let get = |e: Option<&E>, n: &str| e.and_then(|e| e.get(n)).map(str::to_string);
    if name == "firstLine" {
        return get(new, "firstLine") != get(old, "firstLine") || get(new, "hanging") != get(old, "hanging");
    }
    get(new, name) != get(old, name)
}

/// Position of a child in the schema sequence of its parent.
fn order(parent: &str, name: &str) -> usize {
    let list: &[&str] = match parent {
        "pPr" => &[
            "pStyle",
            "keepNext",
            "keepLines",
            "pageBreakBefore",
            "framePr",
            "widowControl",
            "numPr",
            "suppressLineNumbers",
            "pBdr",
            "shd",
            "tabs",
            "suppressAutoHyphens",
            "kinsoku",
            "wordWrap",
            "overflowPunct",
            "topLinePunct",
            "autoSpaceDE",
            "autoSpaceDN",
            "bidi",
            "adjustRightInd",
            "snapToGrid",
            "spacing",
            "ind",
            "contextualSpacing",
            "mirrorIndents",
            "suppressOverlap",
            "jc",
            "textDirection",
            "textAlignment",
            "textboxTightWrap",
            "outlineLvl",
            "divId",
            "cnfStyle",
            "rPr",
            "sectPr",
            "pPrChange",
        ],
        "rPr" => &[
            "ins",
            "del",
            "moveFrom",
            "moveTo",
            "rStyle",
            "rFonts",
            "b",
            "bCs",
            "i",
            "iCs",
            "caps",
            "smallCaps",
            "strike",
            "dstrike",
            "outline",
            "shadow",
            "emboss",
            "imprint",
            "noProof",
            "snapToGrid",
            "vanish",
            "webHidden",
            "color",
            "spacing",
            "w",
            "kern",
            "position",
            "sz",
            "szCs",
            "highlight",
            "u",
            "effect",
            "bdr",
            "shd",
            "fitText",
            "vertAlign",
            "rtl",
            "cs",
            "em",
            "lang",
            "eastAsianLayout",
            "specVanish",
            "oMath",
        ],
        "tblPr" => &[
            "tblStyle",
            "tblpPr",
            "tblOverlap",
            "bidiVisual",
            "tblStyleRowBandSize",
            "tblStyleColBandSize",
            "tblW",
            "jc",
            "tblCellSpacing",
            "tblInd",
            "tblBorders",
            "shd",
            "tblLayout",
            "tblCellMar",
            "tblLook",
            "tblCaption",
            "tblDescription",
            "tblPrChange",
        ],
        "tcPr" => &[
            "cnfStyle",
            "tcW",
            "gridSpan",
            "hMerge",
            "vMerge",
            "tcBorders",
            "shd",
            "noWrap",
            "tcMar",
            "textDirection",
            "tcFitText",
            "vAlign",
            "hideMark",
            "headers",
            "cellIns",
            "cellDel",
            "cellMerge",
            "tcPrChange",
        ],
        "trPr" => &[
            "cnfStyle",
            "divId",
            "gridBefore",
            "gridAfter",
            "wBefore",
            "wAfter",
            "cantSplit",
            "trHeight",
            "tblHeader",
            "tblCellSpacing",
            "jc",
            "hidden",
            "ins",
            "del",
            "trPrChange",
        ],
        "sectPr" => &[
            "headerReference",
            "footerReference",
            "footnotePr",
            "endnotePr",
            "type",
            "pgSz",
            "pgMar",
            "paperSrc",
            "pgBorders",
            "lnNumType",
            "pgNumType",
            "cols",
            "formProt",
            "vAlign",
            "noEndnote",
            "titlePg",
            "textDirection",
            "bidi",
            "rtlGutter",
            "docGrid",
            "printerSettings",
            "sectPrChange",
        ],
        "style" => &[
            "name",
            "aliases",
            "basedOn",
            "next",
            "link",
            "autoRedefine",
            "hidden",
            "uiPriority",
            "semiHidden",
            "unhideWhenUsed",
            "qFormat",
            "locked",
            "personal",
            "personalCompose",
            "personalReply",
            "rsid",
            "pPr",
            "rPr",
            "tblPr",
            "trPr",
            "tcPr",
            "tblStylePr",
        ],
        "tblStylePr" => &["pPr", "rPr", "tblPr", "trPr", "tcPr"],
        "lvl" => {
            &["start", "numFmt", "lvlRestart", "pStyle", "isLgl", "suff", "lvlText", "lvlPicBulletId", "legacy", "lvlJc", "pPr", "rPr"]
        }
        "tblBorders" | "tcBorders" => &["top", "left", "bottom", "right", "insideH", "insideV", "tl2br", "tr2bl"],
        "pBdr" => &["top", "left", "bottom", "right", "between", "bar"],
        "tblCellMar" | "tcMar" => &["top", "left", "bottom", "right"],
        "numPr" => &["ilvl", "numId", "numberingChange", "ins"],
        "settings" => &[
            "writeProtection",
            "view",
            "zoom",
            "removePersonalInformation",
            "removeDateAndTime",
            "doNotDisplayPageBoundaries",
            "displayBackgroundShape",
            "printPostScriptOverText",
            "printFractionalCharacterWidth",
            "printFormsData",
            "embedTrueTypeFonts",
            "embedSystemFonts",
            "saveSubsetFonts",
            "saveFormsData",
            "mirrorMargins",
            "alignBordersAndEdges",
            "bordersDoNotSurroundHeader",
            "bordersDoNotSurroundFooter",
            "gutterAtTop",
            "hideSpellingErrors",
            "hideGrammaticalErrors",
            "activeWritingStyle",
            "proofState",
            "formsDesign",
            "attachedTemplate",
            "linkStyles",
            "stylePaneFormatFilter",
            "stylePaneSortMethod",
            "documentType",
            "mailMerge",
            "revisionView",
            "trackRevisions",
            "doNotTrackMoves",
            "doNotTrackFormatting",
            "documentProtection",
            "autoFormatOverride",
            "styleLockTheme",
            "styleLockQFSet",
            "defaultTabStop",
            "autoHyphenation",
            "consecutiveHyphenLimit",
            "hyphenationZone",
            "doNotHyphenateCaps",
            "showEnvelope",
            "summaryLength",
            "clickAndTypeStyle",
            "defaultTableStyle",
            "evenAndOddHeaders",
            "bookFoldRevPrinting",
            "bookFoldPrinting",
            "bookFoldPrintingSheets",
            "drawingGridHorizontalSpacing",
            "drawingGridVerticalSpacing",
            "displayHorizontalDrawingGridEvery",
            "displayVerticalDrawingGridEvery",
            "doNotUseMarginsForDrawingGridOrigin",
            "drawingGridHorizontalOrigin",
            "drawingGridVerticalOrigin",
            "doNotShadeFormData",
            "noPunctuationKerning",
            "characterSpacingControl",
            "printTwoOnOne",
            "strictFirstAndLastChars",
            "noLineBreaksAfter",
            "noLineBreaksBefore",
            "savePreviewPicture",
            "doNotValidateAgainstSchema",
            "saveInvalidXml",
            "ignoreMixedContent",
            "alwaysShowPlaceholderText",
            "doNotDemarcateInvalidXml",
            "saveXmlDataOnly",
            "useXSLTWhenSaving",
            "saveThroughXslt",
            "showXMLTags",
            "alwaysMergeEmptyNamespace",
            "updateFields",
            "hdrShapeDefaults",
            "footnotePr",
            "endnotePr",
            "compat",
            "docVars",
            "rsids",
            "mathPr",
            "attachedSchema",
            "themeFontLang",
            "clrSchemeMapping",
            "doNotIncludeSubdocsInStats",
            "doNotAutoCompressPictures",
            "forceUpgrade",
            "captions",
            "readModeInkLockDown",
            "smartTagType",
            "schemaLibrary",
            "shapeDefaults",
            "doNotEmbedSmartTags",
            "decimalSymbol",
            "listSeparator",
        ],
        _ => &[],
    };
    match list.iter().position(|n| *n == name) {
        Some(i) => i,
        // Extension run properties (w14:*) go before the change record.
        None if parent == "rPr" && name == "rPrChange" => usize::MAX,
        None => usize::MAX - 1,
    }
}

/// Sorts loose `(name, xml)` pieces into schema order.
pub fn arrange(parent: &str, mut items: Vec<(String, String)>) -> String {
    items.sort_by_key(|(n, _)| order(parent, n));
    items.into_iter().map(|(_, x)| x).collect()
}

/// Where to insert a new child so that the sequence stays valid: before the
/// first existing sibling that must follow it.
pub fn insert_point(doc: &Doc, holder: Id, parent: &str, name: &str) -> Option<usize> {
    let at = order(parent, name);
    doc.elements(holder).find(|&c| order(parent, doc.local(c)) > at).map(|c| doc.span(c).start)
}

/// Merges the wanted children of `parent` with raw originals. `old` is the
/// canonical reading of those originals.
pub fn merge_kids(parent: &str, new: &[E], old: &[E], doc: &Doc, holder: Id, strict: bool) -> Vec<(String, String)> {
    let mut items: Vec<(String, String)> = Vec::new();
    let mut raw: Vec<Id> = doc.elements(holder).collect();
    // Table style regions are the only repeated element, told apart by type.
    let region = |e: &E| (e.name == "tblStylePr").then(|| e.get("type").unwrap_or("").to_string());
    let region_of = |c: Id| (doc.local(c) == "tblStylePr").then(|| doc.wattr(c, "type").unwrap_or_default().into_owned());
    for e in new {
        let found = raw.iter().position(|&c| doc.ns(c) == Ns::W && element_name(doc, c) == e.name && region(e) == region_of(c));
        let before = old.iter().find(|o| o.name == e.name && region(o) == region(e));
        let xml = match found {
            // Implied by the original rather than written in it.
            None if before == Some(e) => continue,
            None => e.xml(parent, strict),
            Some(i) => {
                let id = raw.remove(i);
                if before == Some(e) || is_twin(e.name) {
                    doc.raw(id)
                } else {
                    merge_element(parent, Some(e), before, doc, id, strict).unwrap_or_default()
                }
            }
        };
        items.push((e.name.to_string(), xml));
    }
    for id in raw {
        let name = element_name(doc, id);
        let known = (doc.ns(id) == Ns::W).then(|| old.iter().find(|o| o.name == name && region(o) == region_of(id))).flatten();
        let xml = match known {
            // Present before, absent now: the user removed it.
            Some(o) => merge_element(parent, None, Some(o), doc, id, strict),
            None => Some(doc.raw(id)),
        };
        items.extend(xml.map(|x| (name.to_string(), x)));
    }
    items
}

fn merge_element(parent: &str, new: Option<&E>, old: Option<&E>, doc: &Doc, id: Id, strict: bool) -> Option<String> {
    let name = element_name(doc, id);
    if name == "tabs" || (name == "cols" && differs(new, old, "num")) {
        return new.map(|e| e.xml(parent, strict));
    }
    let has_kids = doc.elements(id).next().is_some();
    if new.is_none() && !matches!(name, "rFonts" | "lang") && !has_kids {
        return None;
    }
    let mut out = format!("<w:{}", out_element(parent, name, strict));
    let head = out.len();
    let mut kept: Vec<&str> = Vec::new();
    for a in doc.attrs(id) {
        let value = doc.attr_value(a);
        if a.ns != Ns::W && a.ns != Ns::None {
            let prefix = a.name.split_once(':').map_or("", |(p, _)| p);
            if crate::ns::canonical_uri(prefix).is_some() {
                out.push_str(&format!(" {}=\"{}\"", a.name, escape_attr(&value)));
            }
            continue;
        }
        let local = attr_alias(name, local_name(a.name));
        let own = old.and_then(|e| e.get(local)).is_some() || new.and_then(|e| e.get(local)).is_some();
        let base = base_attr(name, local);
        if (own || base != local) && differs(new, old, base) || own && differs(new, old, local) {
            continue;
        }
        kept.push(local);
        push_attr(&mut out, name, local, &value, strict);
    }
    if let Some(e) = new {
        for (n, v) in &e.attrs {
            if !kept.contains(n) && (differs(new, old, n) || differs(new, old, base_attr(name, n))) {
                push_attr(&mut out, name, n, v, strict);
            }
        }
    }
    let kids = |e: Option<&E>| e.map(|e| e.kids.clone()).unwrap_or_default();
    let body = arrange(name, merge_kids(name, &kids(new), &kids(old), doc, id, strict));
    if new.is_none() && out.len() == head && body.is_empty() {
        return None;
    }
    if body.is_empty() {
        out.push_str("/>");
    } else {
        out.push_str(&format!(">{body}</w:{}>", out_element(parent, name, strict)));
    }
    Some(out)
}

/// Children of `parent` as XML, from the wanted canonical elements and the raw
/// leftovers kept in the document model.
pub fn render(parent: &str, new: &[E], raw: &str, strict: bool, read_old: impl Fn(&Doc) -> Vec<E>, extra: Vec<(String, String)>) -> String {
    let mut items = match Doc::fragment(raw) {
        Ok(doc) if !raw.is_empty() => {
            let old = read_old(&doc);
            merge_kids(parent, new, &old, &doc, 0, strict)
        }
        _ => new.iter().map(|e| (e.name.to_string(), e.xml(parent, strict))).collect(),
    };
    items.extend(extra);
    arrange(parent, items)
}
