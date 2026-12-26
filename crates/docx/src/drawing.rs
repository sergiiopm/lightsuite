//! Pictures and shapes: DrawingML to node attributes, and back by patching the
//! original drawing.

use serde_json::{json, Value};

use crate::model::{as_int, Attrs, Node};
use crate::ns::Ns;
use crate::package::RelTable;
use crate::theme::Theme;
use crate::xml::{escape_attr, Doc, Id, Patch};

const EMU_PER_POINT: i64 = 12_700;
const URI_PICTURE: &str = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const URI_SHAPE: &str = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";

/// What a `w:drawing` or `mc:AlternateContent` holds.
pub enum Drawing {
    Image(Node),
    /// The shape and its `w:txbxContent`, still to be read.
    Shape(Node, Option<Id>),
    /// Something Doclight keeps without editing it.
    Other(&'static str),
}

fn int(doc: &Doc, id: Id, name: &str) -> Option<i64> {
    doc.plain(id, name).and_then(|v| v.trim().parse().ok())
}

/// The `w:drawing` inside a run child, looking through `mc:AlternateContent`.
fn find_drawing(doc: &Doc, id: Id) -> Option<Id> {
    if doc.is(id, Ns::W, "drawing") {
        return Some(id);
    }
    doc.elements(id).filter(|&c| doc.is(c, Ns::Mc, "Choice")).find_map(|c| doc.wchild(c, "drawing"))
}

pub fn read(doc: &Doc, id: Id, rels: &RelTable, theme: &Theme) -> Drawing {
    let Some(drawing) = find_drawing(doc, id) else {
        return Drawing::Other(if doc.find(id, Ns::V, "textbox").is_some() { "textBox" } else { "drawing" });
    };
    let Some(frame) = doc.elements(drawing).find(|&c| doc.ns(c) == Ns::Wp) else { return Drawing::Other("drawing") };
    let Some(data) = doc.child(frame, Ns::A, "graphic").and_then(|g| doc.child(g, Ns::A, "graphicData")) else {
        return Drawing::Other("drawing");
    };
    let Some(object) = doc.elements(data).next() else { return Drawing::Other("drawing") };
    let extent = doc.child(frame, Ns::Wp, "extent");
    let size = |n: &str| extent.and_then(|e| int(doc, e, n)).unwrap_or(0);
    let (width, height) = (size("cx"), size("cy"));
    let anchor = read_anchor(doc, frame);
    match (doc.ns(object), doc.local(object)) {
        (Ns::Pic, "pic") => {
            let mut node = Node::new("image").with("width", width).with("height", height).with("anchor", anchor);
            let fill = doc.child(object, Ns::Pic, "blipFill");
            let blip = fill.and_then(|f| doc.child(f, Ns::A, "blip"));
            let embed = blip.and_then(|b| doc.attr(b, Ns::R, "embed"));
            node.set("mediaId", embed.and_then(|id| rels.target(&id)));
            let props = doc.child(frame, Ns::Wp, "docPr");
            node.set("alt", props.and_then(|p| doc.plain(p, "descr")).filter(|d| !d.is_empty()).map(|d| d.into_owned()));
            if let Some(src) = fill.and_then(|f| doc.child(f, Ns::A, "srcRect")) {
                let side = |n: &str| int(doc, src, n).unwrap_or(0);
                let crop = [side("l"), side("t"), side("r"), side("b")];
                if crop.iter().any(|v| *v != 0) {
                    node.set("crop", json!({"l": crop[0], "t": crop[1], "r": crop[2], "b": crop[3]}));
                }
            }
            node.set("rotation", rotation(doc, object, Ns::Pic));
            Drawing::Image(node)
        }
        (Ns::Wps, "wsp") => {
            let mut node = Node::new("shape").with("width", width).with("height", height).with("anchor", anchor);
            let props = doc.child(object, Ns::Wps, "spPr");
            let style = doc.child(object, Ns::Wps, "style");
            let geometry = props.and_then(|p| doc.child(p, Ns::A, "prstGeom")).and_then(|g| doc.plain(g, "prst"));
            node.set("geometry", geometry.map_or("custom".to_string(), |g| g.into_owned()));
            let has = |n: &str| props.and_then(|p| doc.child(p, Ns::A, n));
            // A shape without explicit fill takes it from its theme style.
            let reference = |n: &str| style.and_then(|s| doc.child(s, Ns::A, n)).filter(|&r| doc.plain(r, "idx").as_deref() != Some("0"));
            let fill = match has("solidFill") {
                Some(f) => theme.drawing_color(doc, f),
                None if ["noFill", "gradFill", "blipFill", "pattFill", "grpFill"].iter().any(|n| has(n).is_some()) => None,
                None => reference("fillRef").and_then(|r| theme.drawing_color(doc, r)),
            };
            node.set("fill", fill);
            let line = has("ln");
            let explicit = line.and_then(|l| doc.child(l, Ns::A, "solidFill"));
            let none = line.is_some_and(|l| doc.child(l, Ns::A, "noFill").is_some());
            let color = match explicit {
                Some(f) => theme.drawing_color(doc, f),
                None if none => None,
                None => reference("lnRef").and_then(|r| theme.drawing_color(doc, r)),
            };
            let line_width = line.and_then(|l| int(doc, l, "w")).unwrap_or(EMU_PER_POINT * 3 / 4);
            node.set("stroke", color.map(|c| json!({"color": c, "width": line_width})));
            // What the text takes from the shape when it says nothing of its own. Only read.
            node.set("textColor", style.and_then(|s| doc.child(s, Ns::A, "fontRef")).and_then(|r| theme.drawing_color(doc, r)));
            let body = doc.child(object, Ns::Wps, "bodyPr");
            let place = body.and_then(|b| doc.plain(b, "anchor"));
            node.set("textAnchor", place.and_then(|a| match a.as_ref() { "ctr" => Some("middle"), "b" => Some("bottom"), _ => None }));
            let text = doc.child(object, Ns::Wps, "txbx").and_then(|t| doc.wchild(t, "txbxContent"));
            // Word makes it as tall as its text. With the text turned, it is its width that grows.
            let upright = |b: Id| doc.plain(b, "vert").is_none_or(|v| v == "horz");
            if let Some(b) = body.filter(|&b| text.is_some() && upright(b) && doc.child(b, Ns::A, "spAutoFit").is_some()) {
                let side = |n: &str, default: i64| int(doc, b, n).unwrap_or(default);
                node.set("fit", json!({"t": side("tIns", 45_720), "r": side("rIns", 91_440), "b": side("bIns", 45_720), "l": side("lIns", 91_440)}));
            }
            Drawing::Shape(node, text)
        }
        (Ns::Wpg, _) => Drawing::Other("group"),
        (Ns::Wpc, _) => Drawing::Other("canvas"),
        (Ns::Chart, _) => Drawing::Other("chart"),
        (Ns::Dgm, _) => Drawing::Other("smartArt"),
        _ if doc.plain(data, "uri").is_some_and(|u| u.contains("chart")) => Drawing::Other("chart"),
        _ => Drawing::Other("drawing"),
    }
}

/// Degrees, when not zero.
fn rotation(doc: &Doc, object: Id, ns: Ns) -> Option<Value> {
    let xfrm = doc.child(object, ns, "spPr").and_then(|p| doc.child(p, Ns::A, "xfrm"))?;
    let rot = int(doc, xfrm, "rot").filter(|r| *r != 0)?;
    Some(if rot % 60_000 == 0 { json!(rot / 60_000) } else { json!(rot as f64 / 60_000.0) })
}

fn read_anchor(doc: &Doc, frame: Id) -> Option<Value> {
    if doc.local(frame) != "anchor" {
        return None;
    }
    let mut out = Attrs::new();
    let mut wrap = "none";
    for c in doc.elements(frame).filter(|&c| doc.ns(c) == Ns::Wp) {
        match doc.local(c) {
            "wrapSquare" => wrap = "square",
            "wrapTight" => wrap = "tight",
            "wrapThrough" => wrap = "through",
            "wrapTopAndBottom" => wrap = "topAndBottom",
            axis @ ("positionH" | "positionV") => {
                let p = if axis == "positionH" { "h" } else { "v" };
                if let Some(r) = doc.plain(c, "relativeFrom") {
                    out.insert(format!("{p}Rel"), r.into_owned().into());
                }
                if let Some(o) = doc.child(c, Ns::Wp, "posOffset").and_then(|o| doc.text_of(o).trim().parse::<i64>().ok()) {
                    out.insert(format!("{p}Offset"), o.into());
                }
                if let Some(a) = doc.child(c, Ns::Wp, "align") {
                    out.insert(format!("{p}Align"), doc.text_of(a).trim().into());
                }
            }
            _ => {}
        }
    }
    out.insert("wrap".into(), wrap.into());
    out.insert("behind".into(), doc.plain(frame, "behindDoc").is_some_and(|v| v != "0" && v != "false").into());
    let dist = |n: &str| int(doc, frame, n).unwrap_or(0);
    out.insert("dist".into(), json!({"t": dist("distT"), "r": dist("distR"), "b": dist("distB"), "l": dist("distL")}));
    Some(out.into())
}

/// Shared inputs for writing drawings.
pub struct Out<'a> {
    pub rels: &'a mut RelTable,
    pub theme: &'a Theme,
    /// Next free drawing id.
    pub next_id: &'a mut u32,
}

fn eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    fn norm(v: Option<&Value>) -> Option<Value> {
        match v {
            None | Some(Value::Null) => None,
            Some(Value::Object(m)) => Some(Value::Object(m.iter().filter_map(|(k, v)| Some((k.clone(), norm(Some(v))?))).collect())),
            Some(Value::Number(n)) => n.as_f64().map(|f| json!(f)),
            // Not behind is the default.
            Some(Value::Bool(false)) => None,
            Some(v) => Some(v.clone()),
        }
    }
    norm(a) == norm(b)
}

/// Writes an image or shape. `text` is the rendered text box content when it
/// changed or the shape is new.
pub fn write(node: &Node, raw: Option<&str>, text: Option<&str>, out: &mut Out) -> Option<String> {
    if let Some(raw) = raw {
        if let Some(xml) = patch(node, raw, text, out) {
            return Some(xml);
        }
    }
    create(node, text, out)
}

/// The original drawing with the changed attributes applied.
fn patch(node: &Node, raw: &str, text: Option<&str>, out: &mut Out) -> Option<String> {
    let doc = Doc::fragment(raw).ok()?;
    let id = doc.elements(0).next()?;
    let old = match read(&doc, id, out.rels, out.theme) {
        Drawing::Image(n) if node.kind == "image" => n,
        Drawing::Shape(n, _) if node.kind == "shape" => n,
        _ => return None,
    };
    let changed = |k: &str| !eq(old.attr(k), node.attr(k));
    let frame = find_drawing(&doc, id).and_then(|d| doc.elements(d).find(|&c| doc.ns(c) == Ns::Wp))?;
    let ns = if node.kind == "image" { Ns::Pic } else { Ns::Wps };
    let props = doc.find(frame, ns, "spPr");
    let mut p = Patch::new(&doc);
    if let Some(text) = text {
        // The VML fallback carries a copy of the text.
        let mut end = 0;
        for c in doc.descendants(id).filter(|&c| doc.is(c, Ns::W, "txbxContent")) {
            let span = doc.span(c);
            if span.start >= end {
                end = span.end;
                p.set_inner(c, text);
            }
        }
    }
    let size = |k: &str| node.int(k).unwrap_or(0).max(1).to_string();
    let xfrm = props.and_then(|s| doc.child(s, Ns::A, "xfrm"));
    let mut geometry = false;
    if changed("width") || changed("height") {
        geometry = true;
        for e in [doc.child(frame, Ns::Wp, "extent"), xfrm.and_then(|x| doc.child(x, Ns::A, "ext"))].into_iter().flatten() {
            p.set_attr(e, "cx", &size("width"));
            p.set_attr(e, "cy", &size("height"));
        }
    }
    if changed("rotation") {
        geometry = true;
        if let Some(x) = xfrm {
            p.set_attr(x, "rot", &rot_units(node).to_string());
        }
    }
    if changed("geometry") {
        geometry = true;
        if let Some(g) = props.and_then(|s| doc.child(s, Ns::A, "prstGeom")) {
            p.replace(doc.span(g), geometry_xml(node));
        }
    }
    if changed("fill") || changed("stroke") {
        geometry = true;
        restyle(&doc, props?, node, changed("fill"), changed("stroke"), &mut p);
    }
    if node.kind == "image" {
        if changed("alt") {
            if let Some(d) = doc.child(frame, Ns::Wp, "docPr") {
                p.set_attr(d, "descr", node.str("alt").unwrap_or(""));
            }
        }
        let fill = doc.find(frame, Ns::Pic, "blipFill")?;
        let blip = doc.child(fill, Ns::A, "blip")?;
        if changed("mediaId") {
            let rel = out.rels.link_part("image", node.str("mediaId")?);
            // A vector twin of the old picture would win over the new one.
            p.replace(doc.span(blip), format!("<a:blip r:embed=\"{rel}\"/>"));
        }
        if changed("crop") {
            match doc.child(fill, Ns::A, "srcRect") {
                Some(s) => p.replace(doc.span(s), crop_xml(node)),
                None => {
                    let at = doc.span(blip).end;
                    p.replace(at..at, crop_xml(node));
                }
            }
        }
    }
    if changed("anchor") {
        geometry = true;
        reanchor(&doc, frame, node, out, &mut p);
    }
    if geometry {
        // The fallback would show the old look; readers without DrawingML are rare.
        for c in doc.elements(id).filter(|&c| doc.is(c, Ns::Mc, "Fallback")) {
            p.remove(c);
        }
    }
    Some(if p.is_empty() { raw.to_string() } else { p.finish() })
}

fn restyle(doc: &Doc, props: Id, node: &Node, fill: bool, stroke: bool, p: &mut Patch) {
    const FILLS: &[&str] = &["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];
    let kids: Vec<Id> = doc.elements(props).collect();
    // Fill and line follow the geometry in the schema.
    let after = kids
        .iter()
        .rev()
        .find(|&&c| matches!(doc.local(c), "xfrm" | "custGeom" | "prstGeom"))
        .map_or(doc.inner(props).start, |&c| doc.span(c).end);
    let old_fill = kids.iter().copied().find(|&c| FILLS.contains(&doc.local(c)));
    let old_line = kids.iter().copied().find(|&c| doc.local(c) == "ln");
    if fill {
        match old_fill {
            Some(f) => p.replace(doc.span(f), fill_xml(node)),
            None => p.replace(after..after, fill_xml(node)),
        }
    }
    if stroke {
        match old_line {
            Some(l) => p.replace(doc.span(l), stroke_xml(node)),
            None => {
                let at = old_fill.map_or(after, |f| doc.span(f).end);
                p.replace(at..at, stroke_xml(node));
            }
        }
    }
}

fn reanchor(doc: &Doc, frame: Id, node: &Node, out: &mut Out, p: &mut Patch) {
    let keep = |local: &str| doc.child(frame, Ns::Wp, local).map(|c| doc.raw(c)).unwrap_or_default();
    let z = int(doc, frame, "relativeHeight");
    let rest: String = doc.elements(frame).filter(|&c| doc.is(c, Ns::A, "graphic")).map(|c| doc.raw(c)).collect();
    let polygon = doc.find(frame, Ns::Wp, "wrapPolygon").map(|c| doc.raw(c));
    let extent = format!("<wp:extent cx=\"{}\" cy=\"{}\"/>", node.int("width").unwrap_or(0).max(1), node.int("height").unwrap_or(0).max(1));
    let effect = keep("effectExtent");
    let body = format!("{}{}{rest}", keep("docPr"), keep("cNvGraphicFramePr"));
    let (open, close) = frame_xml(node, &extent, &effect, z, polygon.as_deref(), out);
    // Other edits land inside this span, so apply them to the graphic first.
    let sub: Vec<_> = p.take_within(doc.span(frame));
    let mut xml = format!("{open}{body}{close}");
    if !sub.is_empty() {
        let mut inner = Patch::new(doc);
        sub.into_iter().for_each(|(r, s)| inner.replace(r, s));
        let patched = inner.finish();
        if let Ok(d) = Doc::fragment(&patched) {
            if let Some(f) = d.descendants(0).find(|&c| d.ns(c) == Ns::Wp && matches!(d.local(c), "inline" | "anchor")) {
                let part = |local: &str| d.child(f, Ns::Wp, local).map(|c| d.raw(c)).unwrap_or_default();
                let graphic: String = d.elements(f).filter(|&c| d.is(c, Ns::A, "graphic")).map(|c| d.raw(c)).collect();
                xml = format!("{open}{}{}{graphic}{close}", part("docPr"), part("cNvGraphicFramePr"));
            }
        }
    }
    p.replace(doc.span(frame), xml);
}

fn rot_units(node: &Node) -> i64 {
    (node.attr("rotation").and_then(Value::as_f64).unwrap_or(0.0).rem_euclid(360.0) * 60_000.0).round() as i64
}

fn crop_xml(node: &Node) -> String {
    let side = |k: &str| node.attr("crop").and_then(|c| c.get(k)).and_then(as_int).unwrap_or(0);
    if ["l", "t", "r", "b"].iter().all(|k| side(k) == 0) {
        return String::new();
    }
    format!("<a:srcRect l=\"{}\" t=\"{}\" r=\"{}\" b=\"{}\"/>", side("l"), side("t"), side("r"), side("b"))
}

fn geometry_xml(node: &Node) -> String {
    let g = node.str("geometry").filter(|g| !g.is_empty() && *g != "custom").unwrap_or("rect");
    format!("<a:prstGeom prst=\"{}\"><a:avLst/></a:prstGeom>", escape_attr(g))
}

fn color_xml(color: Option<&str>) -> String {
    match color.map(|c| c.trim_start_matches('#')).filter(|c| crate::theme::is_hex(c)) {
        Some(c) => format!("<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>", c.to_ascii_uppercase()),
        None => "<a:noFill/>".into(),
    }
}

fn fill_xml(node: &Node) -> String {
    color_xml(node.str("fill"))
}

fn stroke_xml(node: &Node) -> String {
    let stroke = node.attr("stroke");
    let width = stroke.and_then(|s| s.get("width")).and_then(as_int).unwrap_or(EMU_PER_POINT * 3 / 4).max(0);
    let color = stroke.and_then(|s| s.get("color")).and_then(Value::as_str);
    format!("<a:ln w=\"{width}\">{}</a:ln>", color_xml(color))
}

/// Opening (up to the wrap element) and closing of `wp:inline` or `wp:anchor`.
fn frame_xml(node: &Node, extent: &str, effect: &str, z: Option<i64>, polygon: Option<&str>, out: &mut Out) -> (String, String) {
    let effect = if effect.is_empty() { "<wp:effectExtent l=\"0\" t=\"0\" r=\"0\" b=\"0\"/>" } else { effect };
    let Some(a) = node.attr("anchor").filter(|a| a.is_object()) else {
        return (format!("<wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\">{extent}{effect}"), "</wp:inline>".into());
    };
    let str = |k: &str| a.get(k).and_then(Value::as_str).filter(|s| !s.is_empty());
    let side = |k: &str, default: i64| a.get("dist").and_then(|d| d.get(k)).and_then(as_int).unwrap_or(default).max(0);
    let behind = i32::from(a.get("behind").and_then(Value::as_bool).unwrap_or(false));
    let axis = |tag: &str, p: &str, rel: &str| {
        let from = escape_attr(str(&format!("{p}Rel")).unwrap_or(rel));
        let at = match str(&format!("{p}Align")) {
            Some(al) => format!("<wp:align>{}</wp:align>", escape_attr(al)),
            None => format!("<wp:posOffset>{}</wp:posOffset>", a.get(format!("{p}Offset")).and_then(as_int).unwrap_or(0)),
        };
        format!("<wp:{tag} relativeFrom=\"{from}\">{at}</wp:{tag}>")
    };
    let polygon = polygon.unwrap_or(
        "<wp:wrapPolygon edited=\"0\"><wp:start x=\"0\" y=\"0\"/><wp:lineTo x=\"0\" y=\"21600\"/><wp:lineTo x=\"21600\" y=\"21600\"/><wp:lineTo x=\"21600\" y=\"0\"/><wp:lineTo x=\"0\" y=\"0\"/></wp:wrapPolygon>",
    );
    let wrap = match str("wrap").unwrap_or("none") {
        "square" => "<wp:wrapSquare wrapText=\"bothSides\"/>".to_string(),
        "tight" => format!("<wp:wrapTight wrapText=\"bothSides\">{polygon}</wp:wrapTight>"),
        "through" => format!("<wp:wrapThrough wrapText=\"bothSides\">{polygon}</wp:wrapThrough>"),
        "topAndBottom" => "<wp:wrapTopAndBottom/>".to_string(),
        _ => "<wp:wrapNone/>".to_string(),
    };
    let z = z.unwrap_or_else(|| 251_658_240 + i64::from(*out.next_id));
    let open = format!(
        "<wp:anchor distT=\"{}\" distB=\"{}\" distL=\"{}\" distR=\"{}\" simplePos=\"0\" relativeHeight=\"{z}\" behindDoc=\"{behind}\" locked=\"0\" layoutInCell=\"1\" allowOverlap=\"1\"><wp:simplePos x=\"0\" y=\"0\"/>{}{}{extent}{effect}{wrap}",
        side("t", 0),
        side("b", 0),
        side("l", 114_300),
        side("r", 114_300),
        axis("positionH", "h", "column"),
        axis("positionV", "v", "paragraph"),
    );
    (open, "</wp:anchor>".into())
}

/// A drawing from scratch.
fn create(node: &Node, text: Option<&str>, out: &mut Out) -> Option<String> {
    *out.next_id += 1;
    let id = *out.next_id;
    let (w, h) = (node.int("width").unwrap_or(0).max(1), node.int("height").unwrap_or(0).max(1));
    let extent = format!("<wp:extent cx=\"{w}\" cy=\"{h}\"/>");
    let (open, close) = frame_xml(node, &extent, "", None, None, out);
    let rot = match rot_units(node) {
        0 => String::new(),
        r => format!(" rot=\"{r}\""),
    };
    let xfrm = format!("<a:xfrm{rot}><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{w}\" cy=\"{h}\"/></a:xfrm>");
    if node.kind == "image" {
        let rel = out.rels.link_part("image", node.str("mediaId")?);
        let alt = node.str("alt").map(|a| format!(" descr=\"{}\"", escape_attr(a))).unwrap_or_default();
        return Some(format!(
            "<w:drawing>{open}<wp:docPr id=\"{id}\" name=\"Picture {id}\"{alt}/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri=\"{URI_PICTURE}\"><pic:pic><pic:nvPicPr><pic:cNvPr id=\"{id}\" name=\"Picture {id}\"{alt}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{rel}\"/>{}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr>{xfrm}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>{close}</w:drawing>",
            crop_xml(node)
        ));
    }
    let (kind, content) = match text {
        Some(t) => (" txBox=\"1\"", format!("<wps:txbx><w:txbxContent>{t}</w:txbxContent></wps:txbx>")),
        None => ("", String::new()),
    };
    Some(format!(
        "<mc:AlternateContent><mc:Choice Requires=\"wps\"><w:drawing>{open}<wp:docPr id=\"{id}\" name=\"Shape {id}\"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri=\"{URI_SHAPE}\"><wps:wsp><wps:cNvSpPr{kind}/><wps:spPr>{xfrm}{}{}{}</wps:spPr>{content}<wps:bodyPr rot=\"0\" vert=\"horz\" wrap=\"square\" lIns=\"91440\" tIns=\"45720\" rIns=\"91440\" bIns=\"45720\" anchor=\"t\" anchorCtr=\"0\"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>{close}</w:drawing></mc:Choice></mc:AlternateContent>",
        geometry_xml(node),
        fill_xml(node),
        stroke_xml(node),
    ))
}
