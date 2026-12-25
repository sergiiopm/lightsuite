//! What is drawn, but simpler than Office draws it, so that nobody takes the drawing for the whole truth. Whoever draws
//! one of these takes it out of here.

use crate::canvas::{num, on, Src};
use crate::dom::child;
use crate::ns::Ns;
use crate::place;
use crate::xml::Id;

/// The kinds under `n`, each one once. `known`: what the host draws of what a choice can ask for.
pub fn look(s: Src, n: Id, known: &[&str], out: &mut Vec<String>) {
    walk(s, n, known, false, out);
}

fn walk(s: Src, n: Id, known: &[&str], text: bool, out: &mut Vec<String>) {
    let d = s.doc;
    if d.is(n, Ns::Mc, "AlternateContent") {
        if let Some(c) = place::choice(d, n, known) {
            walk(s, c, known, text, out);
        }
        return;
    }
    let name = d.local(n);
    let text = text || matches!(name, "rPr" | "defRPr" | "endParaRPr");
    if let Some(kind) = kind(s, n, name, text) {
        if !out.iter().any(|k| k == kind) {
            out.push(kind.into());
        }
    }
    for c in d.elements(n) {
        walk(s, c, known, text, out);
    }
}

fn kind(s: Src, n: Id, name: &str, text: bool) -> Option<&'static str> {
    let d = s.doc;
    let says = |attr: &str| d.plain(n, attr).map(|v| v.to_ascii_lowercase()).unwrap_or_default();
    let effect = if text { "textEffect" } else { "effect" };
    let is = |yes: bool, kind| yes.then_some(kind);
    // In `w14` what is said as nothing is an element too.
    let some = |n: Id| child(d, n, "noFill").is_none();
    match name {
        _ if name.ends_with("3DChart") => Some("3d"),
        "dTable" => Some("dataTable"),
        "trendline" => Some("trendline"),
        "errBars" => Some("errorBars"),
        "upDownBars" | "hiLowLines" | "dropLines" | "serLines" => Some("chartLines"),
        "dispUnits" => Some("displayUnits"),
        "pattFill" => Some("pattern"),
        "tile" => is(d.local(d.parent(n)) == "blipFill", "tile"),
        "glow" | "reflection" | "fillOverlay" => Some(effect),
        "blur" => is(num(s, n, "rad").unwrap_or(0.0) > 0.0, effect),
        "outerShdw" | "innerShdw" | "prstShdw" => is(text, effect),
        "shadow" => is(text && d.ns(n) != Ns::W, effect),
        "textOutline" => is(some(n), effect),
        "textFill" => is(child(d, n, "gradFill").is_some(), effect),
        "props3d" => is(d.elements(n).any(|c| matches!(d.local(c), "bevelT" | "bevelB")) || num(s, n, "extrusionH").unwrap_or(0.0) > 0.0, effect),
        // Of a letter. Those of the shapes are drawn.
        "ln" => if text { is(some(n) && d.elements(n).next().is_some(), effect) } else { is(!matches!(says("cmpd").as_str(), "" | "sng"), "doubleLine") },
        "sp3d" => is(d.elements(n).any(|c| matches!(d.local(c), "bevelT" | "bevelB")) || num(s, n, "extrusionH").unwrap_or(0.0) > 0.0, "3d"),
        "camera" => is(!matches!(says("prst").as_str(), "" | "orthographicfront"), "3d"),
        "prstTxWarp" => is(!matches!(says("prst").as_str(), "" | "textnoshape" | "textplain"), "wordArt"),
        // VML.
        "extrusion" => is(on(s, n, "on") == Some(true) || says("on") == "t", "3d"),
        "stroke" => is(!matches!(says("linestyle").as_str(), "" | "single"), "doubleLine"),
        "fill" => match says("type").as_str() {
            "pattern" => Some("pattern"),
            "tile" => Some("tile"),
            _ => None,
        },
        "polyline" | "arc" | "curve" => is(says("style").contains("width"), "shape"),
        _ => None,
    }
}
