//! Namespaces, with the strict and transitional URIs folded together.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Ns {
    None,
    W,
    R,
    Wp,
    A,
    Pic,
    Wps,
    Wpg,
    Wpc,
    Mc,
    V,
    O,
    M,
    W14,
    W15,
    Chart,
    Dgm,
    Xml,
    /// Package relationships and content types.
    Pkg,
    Other,
}

const OOXML: &str = "http://schemas.openxmlformats.org/";
const STRICT: &str = "http://purl.oclc.org/ooxml/";
const MS: &str = "http://schemas.microsoft.com/office/";

/// Prefixes as Word writes them. Raw fragments rely on these bindings without
/// repeating them; anything else is declared on the fragment itself.
const CANONICAL: &[(&str, &str)] = &[
    ("w", "http://schemas.openxmlformats.org/wordprocessingml/2006/main"),
    ("r", "http://schemas.openxmlformats.org/officeDocument/2006/relationships"),
    ("wp", "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"),
    ("a", "http://schemas.openxmlformats.org/drawingml/2006/main"),
    ("pic", "http://schemas.openxmlformats.org/drawingml/2006/picture"),
    ("mc", "http://schemas.openxmlformats.org/markup-compatibility/2006"),
    ("m", "http://schemas.openxmlformats.org/officeDocument/2006/math"),
    ("c", "http://schemas.openxmlformats.org/drawingml/2006/chart"),
    ("dgm", "http://schemas.openxmlformats.org/drawingml/2006/diagram"),
    ("v", "urn:schemas-microsoft-com:vml"),
    ("o", "urn:schemas-microsoft-com:office:office"),
    ("w10", "urn:schemas-microsoft-com:office:word"),
    ("wps", "http://schemas.microsoft.com/office/word/2010/wordprocessingShape"),
    ("wpg", "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"),
    ("wpc", "http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"),
    ("wpi", "http://schemas.microsoft.com/office/word/2010/wordprocessingInk"),
    ("wp14", "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing"),
    ("wne", "http://schemas.microsoft.com/office/word/2006/wordml"),
    ("w14", "http://schemas.microsoft.com/office/word/2010/wordml"),
    ("w15", "http://schemas.microsoft.com/office/word/2012/wordml"),
    ("w16", "http://schemas.microsoft.com/office/word/2018/wordml"),
    ("w16cid", "http://schemas.microsoft.com/office/word/2016/wordml/cid"),
    ("w16cex", "http://schemas.microsoft.com/office/word/2018/wordml/cex"),
    ("w16se", "http://schemas.microsoft.com/office/word/2015/wordml/symex"),
    ("w16sdtdh", "http://schemas.microsoft.com/office/word/2020/wordml/sdtdatahash"),
    ("w16sdtfl", "http://schemas.microsoft.com/office/word/2024/wordml/sdtformatlock"),
    ("w16du", "http://schemas.microsoft.com/office/word/2023/wordml/word16du"),
    ("cx", "http://schemas.microsoft.com/office/drawing/2014/chartex"),
    ("cx1", "http://schemas.microsoft.com/office/drawing/2015/9/8/chartex"),
    ("cx2", "http://schemas.microsoft.com/office/drawing/2015/10/21/chartex"),
    ("cx3", "http://schemas.microsoft.com/office/drawing/2016/5/9/chartex"),
    ("cx4", "http://schemas.microsoft.com/office/drawing/2016/5/10/chartex"),
    ("cx5", "http://schemas.microsoft.com/office/drawing/2016/5/11/chartex"),
    ("cx6", "http://schemas.microsoft.com/office/drawing/2016/5/12/chartex"),
    ("cx7", "http://schemas.microsoft.com/office/drawing/2016/5/13/chartex"),
    ("cx8", "http://schemas.microsoft.com/office/drawing/2016/5/14/chartex"),
    ("aink", "http://schemas.microsoft.com/office/drawing/2016/ink"),
    ("am3d", "http://schemas.microsoft.com/office/drawing/2017/model3d"),
    ("oel", "http://schemas.microsoft.com/office/2019/extlst"),
    ("a14", "http://schemas.microsoft.com/office/drawing/2010/main"),
    ("sl", "http://schemas.openxmlformats.org/schemaLibrary/2006/main"),
];

/// Extension prefixes old readers must skip, listed in `mc:Ignorable`.
const IGNORABLE: &[&str] = &["w14", "w15", "w16", "w16cid", "w16cex", "w16se", "w16sdtdh", "w16sdtfl", "w16du", "wp14"];

pub fn is_ignorable(prefix: &str) -> bool {
    IGNORABLE.contains(&prefix)
}

pub fn canonical_uri(prefix: &str) -> Option<&'static str> {
    CANONICAL.iter().find(|(p, _)| *p == prefix).map(|(_, u)| *u)
}

/// Usual prefix of a namespace, in either family.
pub fn canonical_prefix(uri: &str) -> Option<&'static str> {
    CANONICAL.iter().find(|(p, _)| is_canonical(p, uri)).map(|(p, _)| *p)
}

/// Whether `prefix` bound to `uri` is the binding raw fragments assume.
pub fn is_canonical(prefix: &str, uri: &str) -> bool {
    canonical_uri(prefix).is_some_and(|c| c == uri || (classify(uri) == classify(c) && classify(c) != Ns::Other))
}

/// The strict URI of a transitional namespace, when it has one.
pub fn strict_uri(prefix: &str) -> Option<&'static str> {
    Some(match prefix {
        "w" => "http://purl.oclc.org/ooxml/wordprocessingml/main",
        "r" => "http://purl.oclc.org/ooxml/officeDocument/relationships",
        "wp" => "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
        "a" => "http://purl.oclc.org/ooxml/drawingml/main",
        "pic" => "http://purl.oclc.org/ooxml/drawingml/picture",
        "m" => "http://purl.oclc.org/ooxml/officeDocument/math",
        "c" => "http://purl.oclc.org/ooxml/drawingml/chart",
        "dgm" => "http://purl.oclc.org/ooxml/drawingml/diagram",
        _ => return None,
    })
}

pub fn classify(uri: &str) -> Ns {
    if let Some(rest) = uri.strip_prefix(OOXML) {
        return match rest {
            "wordprocessingml/2006/main" => Ns::W,
            "officeDocument/2006/relationships" => Ns::R,
            "drawingml/2006/wordprocessingDrawing" => Ns::Wp,
            "drawingml/2006/main" => Ns::A,
            "drawingml/2006/picture" => Ns::Pic,
            "markup-compatibility/2006" => Ns::Mc,
            "officeDocument/2006/math" => Ns::M,
            "drawingml/2006/chart" => Ns::Chart,
            "drawingml/2006/diagram" => Ns::Dgm,
            "package/2006/relationships" | "package/2006/content-types" => Ns::Pkg,
            _ => Ns::Other,
        };
    }
    if let Some(rest) = uri.strip_prefix(STRICT) {
        return match rest {
            "wordprocessingml/main" => Ns::W,
            "officeDocument/relationships" => Ns::R,
            "drawingml/wordprocessingDrawing" => Ns::Wp,
            "drawingml/main" => Ns::A,
            "drawingml/picture" => Ns::Pic,
            "officeDocument/math" => Ns::M,
            "drawingml/chart" => Ns::Chart,
            "drawingml/diagram" => Ns::Dgm,
            _ => Ns::Other,
        };
    }
    if let Some(rest) = uri.strip_prefix(MS) {
        return match rest {
            "word/2010/wordml" => Ns::W14,
            "word/2012/wordml" => Ns::W15,
            "word/2010/wordprocessingShape" => Ns::Wps,
            "word/2010/wordprocessingGroup" => Ns::Wpg,
            "word/2010/wordprocessingCanvas" => Ns::Wpc,
            _ => Ns::Other,
        };
    }
    match uri {
        "" => Ns::None,
        "urn:schemas-microsoft-com:vml" => Ns::V,
        "urn:schemas-microsoft-com:office:office" => Ns::O,
        "http://www.w3.org/XML/1998/namespace" => Ns::Xml,
        _ => Ns::Other,
    }
}

pub fn is_strict(uri: &str) -> bool {
    uri.starts_with(STRICT)
}

/// The namespaces and relationship types of a text as a package of the other dialect has them.
pub fn in_dialect(text: &str, strict: bool) -> String {
    let (from, to) = if strict { (OOXML, STRICT) } else { (STRICT, OOXML) };
    let mut pieces = text.split(from);
    let mut out = pieces.next().unwrap_or_default().to_string();
    for piece in pieces {
        // Only `area/2006/name` has a twin, which is `area/name`.
        let area = piece.split('/').next().unwrap_or_default();
        let tail = &piece[area.len()..];
        let twin = match (area, strict) {
            ("drawingml" | "wordprocessingml" | "officeDocument", false) => Some(("/2006", tail)),
            ("drawingml" | "wordprocessingml" | "officeDocument", true) => tail.strip_prefix("/2006").map(|tail| ("", tail)),
            _ => None,
        };
        match twin {
            Some((year, tail)) => [to, area, year, tail].iter().for_each(|s| out.push_str(s)),
            None => [from, piece].iter().for_each(|s| out.push_str(s)),
        }
    }
    out
}

/// Relationship type without its transitional or strict base, e.g. `image`.
pub fn rel_kind(rel_type: &str) -> &str {
    rel_type.rsplit('/').next().unwrap_or(rel_type)
}
