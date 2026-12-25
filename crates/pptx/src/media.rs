//! Pictures: their bytes in the package, and the `p:pic` that shows them.

use std::sync::Arc;

use serde::Serialize;

use crate::deck::{child, parse, path, Deck};
use crate::error::{Error, Result};
use crate::ns::rel_kind;
use crate::package::{parse_rels, rels_path, resolve_target, ContentTypes, RelTable, CONTENT_TYPES};
use crate::shapes;
use crate::xml::{escape_attr, Doc, Id, Patch};

/// `svgBlip`, as PowerPoint writes it next to a PNG for those that cannot read it.
const SVG: &str = "{96DAC541-7B7A-43D3-8B79-37D633B846F1}";
const SVG_NS: &str = "http://schemas.microsoft.com/office/drawing/2016/SVG/main";
/// Ours: how many lines of the script are above the picture. Without it, all of them.
const LINE: &str = "{5B2C8F0E-6B0D-4C57-9E3A-2D1F7A94C3B1}";
const LINE_NS: &str = "https://github.com/lightsuite/slidelight/2026/script";

/// Bytes that arrived and are not on any slide yet.
#[derive(Debug, Clone)]
pub struct Media {
    pub bytes: Arc<[u8]>,
    pub ext: &'static str,
    pub size: (u32, u32),
    /// The drawing itself when `bytes` is its PNG.
    pub svg: Option<Arc<[u8]>>,
}

impl Media {
    /// Tells the format by the bytes, never by a name. `svg` comes with the PNG that stands for it.
    pub fn new(bytes: Vec<u8>, svg: Option<Vec<u8>>) -> Result<Media> {
        let (ext, size) = format(&bytes).ok_or_else(|| Error::Invalid("not a picture that a deck can hold".into()))?;
        if size.0 == 0 || size.1 == 0 {
            return Err(Error::Invalid("an empty picture".into()));
        }
        if let Some(s) = &svg {
            let text = std::str::from_utf8(s).map_err(|_| Error::Invalid("an SVG that is not text".into()))?;
            if ext != "png" || Doc::parse(text).ok().and_then(|d| d.root().map(|r| d.local(r) == "svg")) != Some(true) {
                return Err(Error::Invalid("not an SVG".into()));
            }
        }
        Ok(Media { bytes: bytes.into(), ext, size, svg: svg.map(Into::into) })
    }
}

/// Extension and size in pixels of the formats that every PowerPoint reads.
pub(crate) fn format(b: &[u8]) -> Option<(&'static str, (u32, u32))> {
    let be = |at: usize| Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?));
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some(("png", (be(16)?, be(20)?)));
    }
    if b.starts_with(b"GIF8") {
        let le = |at: usize| Some(u32::from(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?)));
        return Some(("gif", (le(6)?, le(8)?)));
    }
    if b.starts_with(&[0xFF, 0xD8]) {
        let mut at = 2;
        loop {
            while *b.get(at)? != 0xFF {
                at += 1;
            }
            while *b.get(at)? == 0xFF {
                at += 1;
            }
            let mark = b[at];
            let two = |at: usize| Some(u32::from(u16::from_be_bytes(b.get(at..at + 2)?.try_into().ok()?)));
            if matches!(mark, 0xC0..=0xCF) && !matches!(mark, 0xC4 | 0xC8 | 0xCC) {
                return Some(("jpeg", (two(at + 6)?, two(at + 4)?)));
            }
            at += 1 + if matches!(mark, 0x01 | 0xD0..=0xD9) { 0 } else { two(at + 1)? as usize };
        }
    }
    None
}

/// What the page has to know of a picture to change it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    pub id: u32,
    pub nth: usize,
    /// Its line in the script, when it has one.
    pub line: Option<u32>,
    pub name: String,
    pub alt: String,
    /// Part with its bytes, or nothing when it is linked from outside.
    pub part: Option<String>,
    /// Fractions cut from left, top, right and bottom. Below zero there is air around it.
    pub crop: [f64; 4],
    /// Width of its place over its height.
    pub ratio: f64,
}

/// A relationship that a piece of XML needs, to take it to another slide.
#[derive(Debug, Clone)]
pub(crate) struct Link {
    pub id: String,
    pub kind: String,
    pub target: String,
    pub external: bool,
    /// The bytes, for when nobody else in the deck has them any more.
    pub data: Option<(Arc<[u8]>, String)>,
}

/// A `p:pic` away from its slide.
#[derive(Debug, Clone)]
pub(crate) struct Pic {
    pub raw: String,
    pub links: Vec<Link>,
    pub size: Option<(u32, u32)>,
    /// It has never been on a slide, so nobody has cut it.
    fresh: bool,
}

/// Where a picture goes when it is arranged.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Spot {
    /// A placeholder of the layout, by number, and its size.
    Hole(u32, [i64; 4]),
    /// A place of its own, in pixels.
    Free([i64; 4]),
}

impl Spot {
    fn rect(&self) -> [i64; 4] {
        match self {
            Spot::Hole(_, r) | Spot::Free(r) => *r,
        }
    }
}

/// The cut that fills a place of this shape with the middle of a picture, or shows it whole with some air.
pub(crate) fn crop_for(size: (u32, u32), place: [i64; 4], whole: bool, center: (f64, f64)) -> [f64; 4] {
    let (w, h) = (f64::from(size.0), f64::from(size.1));
    let (pw, ph) = (place[2] as f64, place[3] as f64);
    if whole {
        // Room around it, so that it does not touch the text nor the edge.
        let air = 48f64.min(pw.min(ph) * 0.08);
        let k = ((pw - 2.0 * air) / w).min((ph - 2.0 * air) / h);
        let (x, y) = ((pw / k - w) / 2.0 / w, (ph / k - h) / 2.0 / h);
        return [-x, -y, -x, -y];
    }
    let k = (pw / w).max(ph / h);
    let (sw, sh) = ((pw / k / w).min(1.0), (ph / k / h).min(1.0));
    let l = (center.0 - sw / 2.0).clamp(0.0, 1.0 - sw);
    let t = (center.1 - sh / 2.0).clamp(0.0, 1.0 - sh);
    [l, t, 1.0 - sw - l, 1.0 - sh - t]
}

fn rect_xml(tag: &str, crop: [f64; 4]) -> String {
    let attrs: String = ["l", "t", "r", "b"]
        .iter()
        .zip(crop)
        .map(|(n, v)| (n, (v * 100_000.0).round() as i64))
        .filter(|(_, v)| *v != 0)
        .map(|(n, v)| format!(" {n}=\"{v}\""))
        .collect();
    format!("<{tag}{attrs}/>")
}

fn blip_fill<'a>(doc: &Doc<'a>, pic: Id) -> Option<Id> {
    child(doc, pic, "blipFill")
}

pub(crate) fn crop_of(doc: &Doc, pic: Id) -> [f64; 4] {
    let rect = blip_fill(doc, pic).and_then(|b| child(doc, b, "srcRect"));
    ["l", "t", "r", "b"].map(|n| rect.and_then(|r| drawing::color::number_of(&doc.plain(r, n)?)).unwrap_or(0.0) / 100_000.0)
}

/// A picture that is only a picture: videos and sounds show one too.
pub(crate) fn is_picture(doc: &Doc, n: Id) -> bool {
    let media = |c: Id| matches!(doc.local(c), "videoFile" | "audioFile" | "quickTimeFile" | "wavAudioFile" | "audioCd" | "media");
    doc.local(n) == "pic" && path(doc, n, &["nvPicPr", "nvPr"]).is_some_and(|p| !doc.descendants(p).any(|c| doc.is_element(c) && media(c)))
}

fn line_mark(doc: &Doc, pic: Id) -> Option<Id> {
    let list = path(doc, pic, &["nvPicPr", "nvPr", "extLst"])?;
    doc.elements(list).find(|&e| doc.plain(e, "uri").is_some_and(|u| u == LINE))
}

/// Lines above it, when it says so.
pub(crate) fn after_of(doc: &Doc, pic: Id) -> Option<usize> {
    let mark = line_mark(doc, pic)?;
    doc.elements(mark).next().and_then(|e| doc.plain(e, "after"))?.parse().ok()
}

impl Pic {
    pub fn new(media: &Media, name: &str, alt: &str, p: &str, a: &str) -> Pic {
        let image = |id: &str, part: &str, data: &Arc<[u8]>, kind: &str| Link {
            id: id.into(),
            kind: "image".into(),
            target: part.into(),
            external: false,
            data: Some((data.clone(), kind.into())),
        };
        let mut links = vec![image("rId1", &format!("ppt/media/image1.{}", media.ext), &media.bytes, &format!("image/{}", media.ext))];
        let mut blip = format!("<{a}blip r:embed=\"rId1\"/>");
        if let Some(svg) = &media.svg {
            links.push(image("rId2", "ppt/media/image1.svg", svg, "image/svg+xml"));
            blip = format!("<{a}blip r:embed=\"rId1\"><{a}extLst><{a}ext uri=\"{SVG}\"><asvg:svgBlip xmlns:asvg=\"{SVG_NS}\" r:embed=\"rId2\"/></{a}ext></{a}extLst></{a}blip>");
        }
        let raw = format!(
            "<{p}pic><{p}nvPicPr><{p}cNvPr id=\"0\" name=\"{}\" descr=\"{}\"/><{p}cNvPicPr><{a}picLocks noChangeAspect=\"1\"/></{p}cNvPicPr><{p}nvPr/></{p}nvPicPr><{p}blipFill>{blip}<{a}stretch><{a}fillRect/></{a}stretch></{p}blipFill><{p}spPr/></{p}pic>",
            escape_attr(name),
            escape_attr(alt)
        );
        Pic { raw, links, size: Some(media.size), fresh: true }
    }

    /// Changes something of the XML. Nothing happens when it cannot be read.
    fn patch(&mut self, edit: impl FnOnce(&Doc, &mut Patch, Id)) {
        let Ok(doc) = Doc::fragment(&self.raw) else { return };
        let Some(root) = doc.root() else { return };
        let mut patch = Patch::new(&doc);
        edit(&doc, &mut patch, root);
        if !patch.is_empty() {
            self.raw = patch.finish();
        }
    }

    pub fn set_id(&mut self, id: u32) {
        self.patch(|doc, patch, pic| {
            if let Some(c) = path(doc, pic, &["nvPicPr", "cNvPr"]) {
                patch.set_attr(c, "id", &id.to_string());
            }
        });
    }

    fn crop(&self) -> [f64; 4] {
        let Ok(doc) = Doc::fragment(&self.raw) else { return [0.0; 4] };
        doc.root().map_or([0.0; 4], |r| crop_of(&doc, r))
    }

    /// Whether it is shown whole. A photograph fills its place; a drawing or a screenshot would lose what it says.
    fn whole(&self, fresh: bool) -> bool {
        if fresh {
            return !self.links.first().is_some_and(|l| l.target.ends_with(".jpeg") || l.target.ends_with(".jpg"));
        }
        self.crop().iter().any(|v| *v < -0.0005)
    }

    /// Gives it a place, with the cut that the place asks for.
    /// Where it is when it is shown as it is, inside of a place.
    pub fn inside(&self, [x, y, w, h]: [i64; 4]) -> Option<[i64; 4]> {
        let size = self.size?;
        let [l, t, r, b] = self.crop().map(|c| c.max(0.0));
        let (sw, sh) = (f64::from(size.0) * (1.0 - l - r), f64::from(size.1) * (1.0 - t - b));
        let k = (w as f64 / sw).min(h as f64 / sh);
        let (nw, nh) = ((sw * k).round() as i64, (sh * k).round() as i64);
        Some([x + (w - nw) / 2, y + (h - nh) / 2, nw.max(1), nh.max(1)])
    }
    pub fn arrange(&mut self, spot: Spot) {
        let fresh = std::mem::take(&mut self.fresh);
        let (whole, [l, t, r, b]) = (self.whole(fresh), self.crop());
        let center = if fresh || whole { (0.5, 0.5) } else { ((l + 1.0 - r) / 2.0, (t + 1.0 - b) / 2.0) };
        let mut place = spot.rect();
        let crop = match (self.size, spot) {
            // Alone it is as it is, inside its place.
            (Some(_), Spot::Free(room)) => {
                place = self.inside(room).unwrap_or(place);
                [l.max(0.0), t.max(0.0), r.max(0.0), b.max(0.0)]
            }
            (Some(size), Spot::Hole(..)) => crop_for(size, place, whole, center),
            (None, _) => [0.0; 4],
        };
        self.set_crop(crop);
        self.patch(|doc, patch, pic| {
            let (p, a) = prefixes(doc, pic);
            if let Some(pr) = path(doc, pic, &["nvPicPr", "nvPr"]) {
                let ph = child(doc, pr, "ph");
                let new = match spot {
                    Spot::Hole(idx, _) => format!("<{p}ph type=\"pic\" idx=\"{idx}\"/>"),
                    Spot::Free(_) => String::new(),
                };
                match ph {
                    Some(old) => patch.replace(doc.span(old), new),
                    None if new.is_empty() => {}
                    None if doc.self_closed(pr) => patch.set_inner(pr, &new),
                    None => patch.replace(doc.inner(pr).start..doc.inner(pr).start, new),
                }
            }
            if let Some(locks) = path(doc, pic, &["nvPicPr", "cNvPicPr", "picLocks"]) {
                patch.set_attr(locks, "noGrp", if matches!(spot, Spot::Hole(..)) { "1" } else { "0" });
            }
            let Some(sp) = child(doc, pic, "spPr") else { return };
            let old = child(doc, sp, "xfrm");
            let geometry = child(doc, sp, "prstGeom").or_else(|| child(doc, sp, "custGeom"));
            let new = match spot {
                Spot::Hole(..) => String::new(),
                Spot::Free(_) => {
                    let [x, y, w, h] = place.map(|v| v * 9525);
                    let shape = if geometry.is_none() { format!("<{a}prstGeom prst=\"rect\"><{a}avLst/></{a}prstGeom>") } else { String::new() };
                    format!("<{a}xfrm><{a}off x=\"{x}\" y=\"{y}\"/><{a}ext cx=\"{w}\" cy=\"{h}\"/></{a}xfrm>{shape}")
                }
            };
            match old {
                Some(x) => patch.replace(doc.span(x), new),
                None if new.is_empty() => {}
                None if doc.self_closed(sp) => patch.set_inner(sp, &new),
                None => patch.replace(doc.inner(sp).start..doc.inner(sp).start, new),
            }
        });
    }

    pub fn set_crop(&mut self, crop: [f64; 4]) {
        self.patch(|doc, patch, pic| set_crop(doc, patch, pic, crop));
    }

    /// Lines above it; nothing when it comes after all of them.
    pub fn set_after(&mut self, after: Option<usize>) {
        self.patch(|doc, patch, pic| {
            let (p, _) = prefixes(doc, pic);
            let old = line_mark(doc, pic);
            let new = after.map(|n| format!("<{p}ext uri=\"{LINE}\"><sl:line xmlns:sl=\"{LINE_NS}\" after=\"{n}\"/></{p}ext>"));
            let Some(pr) = path(doc, pic, &["nvPicPr", "nvPr"]) else { return };
            let list = child(doc, pr, "extLst");
            match (old, new, list) {
                (Some(o), Some(n), _) if after != after_of(doc, pic) => patch.replace(doc.span(o), n),
                (Some(_), Some(_), _) | (None, None, _) => {}
                (Some(o), None, Some(l)) if doc.elements(l).count() == 1 => {
                    let _ = o;
                    patch.remove(l);
                }
                (Some(o), None, _) => patch.remove(o),
                (None, Some(n), Some(l)) => patch.append(l, &n),
                (None, Some(n), None) => patch.append(pr, &format!("<{p}extLst>{n}</{p}extLst>")),
            }
        });
    }
}

fn prefixes(doc: &Doc, pic: Id) -> (String, String) {
    let of = |id: Id| crate::deck::qualified(doc, id).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
    let a = doc.descendants(pic).find(|&n| doc.is_element(n) && matches!(doc.local(n), "blip" | "stretch" | "picLocks"));
    (of(pic), a.map_or("a:".into(), of))
}

fn set_crop(doc: &Doc, patch: &mut Patch, pic: Id, crop: [f64; 4]) {
    let Some(fill) = blip_fill(doc, pic) else { return };
    let (_, a) = prefixes(doc, pic);
    let same = crop_of(doc, pic).iter().zip(crop).all(|(a, b)| (a - b).abs() < 0.000_005);
    if same {
        return;
    }
    let new = if crop.iter().all(|v| v.abs() < 0.000_005) { String::new() } else { rect_xml(&format!("{a}srcRect"), crop) };
    match child(doc, fill, "srcRect") {
        Some(old) => patch.replace(doc.span(old), new),
        None => {
            let at = child(doc, fill, "blip").map_or(doc.inner(fill).start, |b| doc.span(b).end);
            patch.replace(at..at, new);
        }
    }
}

/// Attributes that name a relationship, whatever they are called.
fn rel_attrs<'d>(doc: &'d Doc, node: Id) -> impl Iterator<Item = (Id, String, String)> + 'd {
    std::iter::once(node).chain(doc.descendants(node)).filter(|&n| doc.is_element(n)).flat_map(move |n| {
        doc.attrs(n)
            .iter()
            .filter(|a| a.name.split_once(':').is_some_and(|(p, l)| p == "r" && matches!(l, "embed" | "link" | "id" | "pict")))
            .map(move |a| (n, a.name.to_string(), doc.attr_value(a).into_owned()))
    })
}

impl Deck {
    /// Takes a picture of a slide as something that can go to another.
    pub(crate) fn lift(&self, part: &str, doc: &Doc, node: Id) -> Pic {
        let rels = self.rels(part);
        let mut links: Vec<Link> = Vec::new();
        for (_, _, id) in rel_attrs(doc, node) {
            let Some(r) = rels.iter().find(|r| r.id == id).filter(|_| !links.iter().any(|l| l.id == id)) else { continue };
            let target = if r.external { r.target.clone() } else { resolve_target(part, &r.target) };
            links.push(Link { id, kind: r.rel_type.clone(), target, external: r.external, data: None });
        }
        Pic { raw: doc.src[doc.span(node)].to_string(), links, size: None, fresh: false }
    }

    /// Takes also its bytes, for when its slide lets them go.
    pub(crate) fn hold(&self, pic: &mut Pic) {
        for link in pic.links.iter_mut().filter(|l| !l.external && l.data.is_none()) {
            let Ok(Some(data)) = self.shared(&link.target) else { continue };
            link.data = Some((data, self.kind_of(&link.target).unwrap_or_default()));
        }
    }

    /// Size in pixels of what a picture shows.
    pub(crate) fn measure(&self, pic: &Pic) -> Option<(u32, u32)> {
        let doc = Doc::fragment(&pic.raw).ok()?;
        let blip = path(&doc, doc.root()?, &["blipFill", "blip"])?;
        let id = doc.attrs(blip).iter().find(|a| a.name.ends_with(":embed")).map(|a| doc.attr_value(a))?;
        let link = pic.links.iter().find(|l| l.id == id && !l.external)?;
        let bytes = link.data.as_ref().map(|d| d.0.clone()).or_else(|| self.shared(&link.target).ok().flatten())?;
        format(&bytes).map(|f| f.1)
    }

    pub(crate) fn kind_of(&self, part: &str) -> Option<String> {
        ContentTypes::parse(self.text(CONTENT_TYPES).ok()?).ok()?.of(part).map(str::to_string)
    }

    /// Links what a lifted picture needs from a slide, and gives it back with the ids it has there.
    pub(crate) fn settle(&mut self, part: &str, mut pic: Pic) -> Result<Pic> {
        if pic.links.is_empty() {
            return Ok(pic);
        }
        let name = rels_path(part);
        let old = self.text(&name)?;
        let mut names: Vec<(String, String)> = Vec::new();
        for link in &mut pic.links {
            if let Some((data, kind)) = &link.data {
                let have = self.exists(&link.target) && self.shared(&link.target)?.is_some_and(|d| d == *data);
                if !have {
                    link.target = self.add_media(&link.target, data.clone(), kind)?;
                }
            }
        }
        let mut table = RelTable::new(part, parse_rels(&old), false);
        for link in &mut pic.links {
            let id = if link.external { table.link_external(&link.kind, &link.target) } else { table.link_part(&link.kind, &link.target) };
            names.push((link.id.clone(), id.clone()));
            link.id = id;
        }
        if table.changed() {
            self.put(&name, table.write(Some(&old)))?;
        }
        pic.patch(|doc, patch, root| {
            for (n, attr, id) in rel_attrs(doc, root) {
                if let Some((_, new)) = names.iter().find(|(o, new)| *o == id && o != new) {
                    patch.set_attr(n, &attr, new);
                }
            }
        });
        Ok(pic)
    }

    /// Stores bytes as a part, once however many times they are used in this session.
    pub(crate) fn add_media(&mut self, like: &str, data: Arc<[u8]>, kind: &str) -> Result<String> {
        let same = |d: &Option<Arc<[u8]>>| d.as_ref().is_some_and(|d| Arc::ptr_eq(d, &data) || **d == *data);
        if let Some((name, _)) = self.edits().iter().find(|(n, d)| n.starts_with("ppt/media/") && same(d)) {
            return Ok(name.clone());
        }
        let part = self.free_media(like);
        let mut types = ContentTypes::parse(self.text(CONTENT_TYPES)?)?;
        types.ensure(&part, kind);
        if types.changed() {
            self.put(CONTENT_TYPES, types.write())?;
        }
        self.put_bytes(&part, data);
        Ok(part)
    }

    /// Forgets relations that a slide does not use any more, and the pictures that nobody else shows.
    pub(crate) fn prune(&mut self, part: &str) -> Result<()> {
        let name = rels_path(part);
        let old = self.text(&name)?;
        let text = self.text(part)?;
        let rels = parse_rels(&old);
        let used = |id: &str| text.contains(&format!("\"{id}\"")) || text.contains(&format!("'{id}'"));
        let gone: Vec<_> = rels.iter().filter(|r| rel_kind(&r.rel_type) == "image" && !used(&r.id)).cloned().collect();
        if gone.is_empty() {
            return Ok(());
        }
        let mut table = RelTable::new(part, rels, false);
        table.remove(&gone);
        self.put(&name, table.write(Some(&old)))?;
        let targets: Vec<String> = gone.iter().filter(|r| !r.external).map(|r| resolve_target(part, &r.target)).collect();
        let alive = self.reachable(None);
        for t in targets.iter().filter(|t| !alive.contains(*t)) {
            self.drop_part(t)?;
        }
        Ok(())
    }

    /// The pictures of a slide, wherever they are in it.
    pub(crate) fn pictures(&self, part: &str) -> Result<Vec<Picture>> {
        let texts = self.chain(part).iter().map(|p| self.text(p)).collect::<Result<Vec<_>>>()?;
        let docs = texts.iter().map(|t| parse(part, t)).collect::<Result<Vec<_>>>()?;
        let all = shapes::list(&docs.iter().collect::<Vec<_>>());
        if !all.iter().any(|s| s.kind == "pic") {
            return Ok(Vec::new());
        }
        let doc = &docs[0];
        let rels = self.rels(part);
        let mut out = Vec::new();
        for s in all.iter().filter(|s| s.kind == "pic") {
            let Some(node) = shapes::copies(doc, s.key()).first().copied().filter(|&n| is_picture(doc, n)) else { continue };
            let blip = path(doc, node, &["blipFill", "blip"]);
            let id = blip.and_then(|b| doc.attrs(b).iter().find(|a| a.name.ends_with(":embed")).map(|a| doc.attr_value(a).into_owned()));
            let target = id.and_then(|id| rels.iter().find(|r| r.id == id && !r.external)).map(|r| resolve_target(part, &r.target));
            let alt = path(doc, node, &["nvPicPr", "cNvPr"]).and_then(|c| doc.plain(c, "descr")).unwrap_or_default().into_owned();
            out.push(Picture {
                id: s.id,
                nth: s.nth,
                line: None,
                name: s.name.clone(),
                alt,
                part: target,
                crop: crop_of(doc, node),
                ratio: s.place.filter(|p| p.h > 0.0).map_or(1.0, |p| p.w / p.h),
            });
        }
        Ok(out)
    }

    /// A picture on a slide without a script: in an empty place that takes one, or in the middle.
    pub(crate) fn place_picture(&mut self, index: usize, mut pic: Pic) -> Result<()> {
        let part = self.slides()?.into_iter().nth(index).ok_or_else(|| Error::Invalid("no such slide".into()))?;
        let shapes = self.shapes(index)?;
        let empty = shapes.iter().find(|s| {
            let kind = s.placeholder.as_ref().map(|p| p.0.as_str());
            let blank = s.text.as_deref().is_none_or(|t| t.trim().is_empty());
            s.kind == "sp" && s.depth == 0 && blank && matches!(kind, Some("pic" | "obj" | "clipArt")) && s.place.is_some()
        });
        let (w, h) = self.size()?;
        let px = |v: f64| (v / 9525.0).round() as i64;
        let place = match empty.and_then(|s| s.place) {
            Some(p) => [p.x, p.y, p.w, p.h].map(px),
            None => {
                let (w, h) = (w as f64, h as f64);
                [w * 0.2, h * 0.2, w * 0.6, h * 0.6].map(px)
            }
        };
        let text = self.text(&part)?;
        let doc = parse(&part, &text)?;
        let tree = doc.root().and_then(|r| path(&doc, r, &["cSld", "spTree"])).ok_or_else(|| Error::Invalid("a slide without shapes".into()))?;
        let ids = doc.descendants(tree).filter(|&n| doc.is_element(n) && doc.local(n) == "cNvPr").filter_map(|n| doc.plain(n, "id")?.parse::<u32>().ok());
        pic.set_id(ids.max().unwrap_or(1) + 1);
        let ph = empty.and_then(|s| s.placeholder.clone());
        let only_picture = ph.as_ref().is_some_and(|p| p.0 == "pic" || p.0 == "clipArt");
        match &ph {
            // A place for pictures cuts it to its shape. Any other one only says where.
            Some((_, idx)) if only_picture => pic.arrange(Spot::Hole(*idx, place)),
            _ => pic.arrange(Spot::Free(place)),
        }
        let mut raw = self.settle(&part, pic)?.raw;
        if let (Some((_, idx)), false) = (&ph, only_picture) {
            raw = raw.replacen("<p:nvPr/>", &format!("<p:nvPr><p:ph idx=\"{idx}\"/></p:nvPr>"), 1);
        }
        let bare = "<p:pic>";
        let spaces = [("p", "http://schemas.openxmlformats.org/presentationml/2006/main"), ("a", "http://schemas.openxmlformats.org/drawingml/2006/main"), ("r", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")];
        let have = doc.root_decls();
        let missing: String = spaces.iter().filter(|(p, _)| !have.iter().any(|h| h.0 == *p)).map(|(p, u)| format!(" xmlns:{p}=\"{u}\"")).collect();
        raw = raw.replacen(bare, &format!("<p:pic{missing}>"), 1);
        let mut patch = Patch::new(&doc);
        match empty.and_then(|s| shapes::copies(&doc, s.key()).first().copied()) {
            Some(node) => patch.replace(doc.span(node), raw),
            None => {
                let end = child(&doc, tree, "extLst").map_or(doc.inner(tree).end, |e| doc.span(e).start);
                patch.replace(end..end, raw);
            }
        }
        let out = patch.finish();
        self.put(&part, out)
    }

    pub(crate) fn set_picture_crop(&mut self, index: usize, shape: shapes::ShapeKey, crop: [f64; 4]) -> Result<()> {
        let sane = crop.iter().all(|v| v.is_finite() && *v > -20.0) && crop[0] + crop[2] < 0.995 && crop[1] + crop[3] < 0.995;
        if !sane {
            return Err(Error::Invalid("a cut that leaves nothing".into()));
        }
        self.edit_shape(index, shape, |doc, patch, node| {
            set_crop(doc, patch, node, crop);
            Ok(())
        })
    }

    /// What people who do not see the slide are told of a shape.
    pub(crate) fn set_alt(&mut self, index: usize, shape: shapes::ShapeKey, text: &str) -> Result<()> {
        let text: String = text.chars().map(|c| if c < ' ' { ' ' } else { c }).collect();
        self.edit_shape(index, shape, |doc, patch, node| {
            let nv = doc.elements(node).find(|&c| doc.local(c).starts_with("nv")).and_then(|v| child(doc, v, "cNvPr"));
            let nv = nv.ok_or_else(|| Error::Invalid("the shape has no properties".into()))?;
            if doc.plain(nv, "descr").unwrap_or_default() != text {
                patch.set_attr(nv, "descr", &text);
            }
            Ok(())
        })
    }

    /// Another picture in the same frame, which keeps its place, its edge and its number.
    pub(crate) fn replace_picture(&mut self, index: usize, shape: shapes::ShapeKey, media: &Media, name: &str, alt: &str) -> Result<()> {
        let part = self.slides()?.into_iter().nth(index).ok_or_else(|| Error::Invalid("no such slide".into()))?;
        let place = self.pictures(&part)?.into_iter().find(|p| p.id == shape.id && p.nth == shape.nth);
        let place = place.ok_or_else(|| Error::Invalid("not a picture".into()))?;
        let fresh = self.settle(&part, Pic::new(media, name, alt, "p:", "a:"))?;
        // What it was cut to says nothing of another picture.
        let whole = fresh.whole(true);
        let crop = crop_for(media.size, [(place.ratio * 1000.0) as i64, 1000, (place.ratio * 1000.0) as i64, 1000], whole, (0.5, 0.5));
        let (blip, blip_a) = {
            let doc = Doc::fragment(&fresh.raw).map_err(|_| Error::Invalid("a picture".into()))?;
            let root = doc.root().unwrap_or(0);
            let blip = path(&doc, root, &["blipFill", "blip"]).ok_or_else(|| Error::Invalid("a picture".into()))?;
            (doc.src[doc.span(blip)].to_string(), "a:")
        };
        self.edit_shape(index, shape, |doc, patch, node| {
            let (_, a) = prefixes(doc, node);
            let old = path(doc, node, &["blipFill", "blip"]).ok_or_else(|| Error::Invalid("a picture without a file".into()))?;
            patch.replace(doc.span(old), blip.replace(&format!("<{blip_a}"), &format!("<{a}")).replace(&format!("</{blip_a}"), &format!("</{a}")));
            set_crop(doc, patch, node, crop);
            if let Some(nv) = path(doc, node, &["nvPicPr", "cNvPr"]) {
                patch.set_attr(nv, "descr", alt);
                // A name with two marks pairs shapes between slides in PowerPoint's Morph.
                if !doc.plain(nv, "name").is_some_and(|old| old.starts_with("!!")) {
                    patch.set_attr(nv, "name", name);
                }
            }
            Ok(())
        })?;
        self.prune(&part)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_are_told_by_their_bytes() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend([0, 0, 2, 0, 0, 0, 1, 0]);
        assert_eq!(format(&png), Some(("png", (512, 256))));
        assert_eq!(format(b"GIF89a\x0a\0\x05\0"), Some(("gif", (10, 5))));
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2, 0xFF, 0xC2, 0, 11, 8, 0, 100, 0, 200, 3];
        assert_eq!(format(&jpeg), Some(("jpeg", (200, 100))));
        for bad in [&b""[..], b"BM", b"\x89PNG\r\n\x1a\n", b"\xFF\xD8\xFF\xE0", b"\xFF\xD8\xFF\xE0\xFF\xFF", b"<svg/>"] {
            assert_eq!(format(bad), None);
        }
        assert!(Media::new(png.clone(), Some(b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec())).is_ok());
        assert!(Media::new(png, Some(b"<html/>".to_vec())).is_err());
    }

    #[test]
    fn a_cut_fills_or_shows_all() {
        // A landscape photograph in the right half keeps its height.
        let c = crop_for((3000, 2000), [640, 0, 640, 720], false, (0.5, 0.5));
        assert!((c[0] - c[2]).abs() < 1e-9 && c[1] == 0.0 && c[3] == 0.0);
        let shown = (1.0 - c[0] - c[2]) * 3000.0 / 2000.0;
        assert!((shown - 640.0 / 720.0).abs() < 1e-9);
        // The part that was chosen stays, as far as there is picture.
        assert_eq!(crop_for((3000, 2000), [0, 0, 640, 720], false, (0.95, 0.5))[2], 0.0);
        let w = crop_for((3000, 1000), [0, 0, 640, 720], true, (0.5, 0.5));
        assert!(w.iter().all(|v| *v < 0.0) && w[1] < w[0]);
    }
}
