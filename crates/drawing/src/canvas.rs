//! Shapes, groups, SmartArt and charts of an Office file as boxes with SVG, whatever the file is of. What only one
//! kind of file has is asked to its [`Host`].

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use crate::color::{number_of, Color, Palette};
use crate::dom::{child, parse, path};
use crate::error::Result;
use crate::geometry::{self, Outline};
use crate::ns::Ns;
use crate::package::{resolve_target, Rel};
use crate::paint::{self, px, Fill, Head, HeadKind, Line, Way};
use crate::simpler;
use crate::place::{self, Place, Space};
use crate::text::{Family, Para};
use crate::xml::{escape_attr, Doc, Id};

/// A document and the part it comes from, to follow its relationships.
#[derive(Clone, Copy)]
pub struct Src<'a> {
    pub doc: &'a Doc<'a>,
    pub part: &'a str,
}

/// The file an object is in. Only the first three are needed; the rest is what a kind of file adds to its shapes.
pub trait Host {
    /// The XML of a part.
    fn text(&self, part: &str) -> Result<String>;
    fn rels(&self, part: &str) -> Vec<Rel>;
    /// The address the page finds a picture at. Without it, it is not drawn.
    fn picture(&self, part: &str) -> Option<String>;

    /// The part with the drawing of a SmartArt, from the one with its data, when no relationship of its own says it.
    fn diagram(&self, _data: &str) -> Option<String> {
        None
    }
    /// Where a link goes, given its relationship and its action.
    fn link(&self, _part: &str, _rel: &str, _action: Option<&str>) -> Option<String> {
        None
    }
    /// The language of the program, as `es` or `en-US`, for the titles that Office writes on its own.
    fn language(&self) -> &str {
        "en"
    }
    /// The text of a field, when it is not the one written in it.
    fn field(&self, _kind: &str) -> Option<String> {
        None
    }
    /// The shapes this one takes from what it does not say, closest first.
    fn above<'s>(&'s self, _s: Src<'s>, _shape: Id) -> Vec<(Src<'s>, Id)> {
        Vec::new()
    }
    /// It is there, but not to be drawn.
    fn skips(&self, _s: Src, _shape: Id) -> bool {
        false
    }
    /// Attributes for the box of a shape. All are asked, also the hidden ones.
    fn name(&self, _s: Src, _shape: Id) -> String {
        String::new()
    }
    /// What the page has behind a shape, for those that are holes.
    fn behind(&self, _place: &Place) -> Fill {
        Fill::None
    }
    /// Something else over a shape. `line`: the shape and those above it.
    fn over(&self, _line: &[(Src, Id)]) -> String {
        String::new()
    }
    /// A table in a frame. None when it cannot.
    fn table(&self, _canvas: &Canvas, _line: &[(Src, Id)], _table: Id) -> Option<String> {
        None
    }
    /// How the text of a shape is before its own styles say.
    fn text_look(&self, _canvas: &Canvas, _line: &[(Src, Id)], _level: usize, _para: &mut Para) {}
    /// Text that is not DrawingML, as what goes in the box of the shape. `rect`: left, top, right and bottom of its room.
    /// `colors`: the one its style gives to the text, and the one it is written over.
    fn words(&self, _canvas: &Canvas, _s: Src, _shape: Id, _rect: [f64; 4], _place: &Place, _colors: [Option<Color>; 2]) -> String {
        String::new()
    }
    /// Whether a chart that says nothing about its area has a white one with a border.
    fn framed(&self) -> bool {
        false
    }
    /// The prefixes of `mc:Choice` that are drawn better than their fallback.
    fn known(&self) -> &[&str] {
        &[]
    }
    /// Whether the text takes something from the shape `nth` of `line`.
    fn gives_text(&self, _line: &[(Src, Id)], _nth: usize) -> bool {
        true
    }
}

/// What is shown otherwise than Office does.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Lacks {
    /// Fonts with text that this PC does not have. A similar one is drawn.
    pub fonts: Vec<String>,
    /// Kinds of the objects shown as an empty box, one for each. Those of charts are `radar`, `stock`, `surface`...
    pub objects: Vec<String>,
    /// What is drawn, but simpler than Office does, each kind once: `3d`, `textEffect`, `pattern`... See `simpler.rs`.
    pub simpler: Vec<String>,
}

pub struct Canvas<'a> {
    pub(crate) host: &'a dyn Host,
    pub(crate) theme: Src<'a>,
    /// A chart can bring its own.
    palette: RefCell<Rc<Palette>>,
    /// Fonts for the titles and for the rest, when a chart brings them.
    pub(crate) chart_fonts: RefCell<[Option<String>; 2]>,
    /// Goes before every id, so that several drawings can be on one page.
    prefix: String,
    /// Fonts the file says it carries, in lower case.
    pub embedded: Vec<String>,
    /// From which size letters come closer when nobody says it.
    pub kern: Option<f64>,
    /// Those already looked for, by name.
    pub(crate) families: RefCell<HashMap<String, Rc<Family>>>,
    ids: Cell<usize>,
    undrawn: RefCell<Vec<String>>,
    simpler: RefCell<Vec<String>>,
    /// The kind of the last chart that was not drawn.
    pub(crate) unknown: RefCell<Option<String>>,
    /// Colors of the text of a SmartArt that its drawing leaves out, by the id of the shape.
    letters: RefCell<HashMap<String, Color>>,
}

pub fn num(s: Src, id: Id, name: &str) -> Option<f64> {
    number_of(&s.doc.plain(id, name)?)
}

pub fn on(s: Src, id: Id, name: &str) -> Option<bool> {
    s.doc.plain(id, name).map(|v| v == "1" || v == "true" || v == "on")
}

impl<'a> Canvas<'a> {
    /// `prefix`: letters and numbers that no other drawing of the page has.
    pub fn new(host: &'a dyn Host, theme: Src<'a>, palette: Palette, prefix: String) -> Canvas<'a> {
        Canvas {
            host,
            theme,
            palette: RefCell::new(Rc::new(palette)),
            chart_fonts: RefCell::default(),
            prefix,
            embedded: Vec::new(),
            kern: None,
            families: RefCell::default(),
            ids: Cell::new(0),
            undrawn: RefCell::default(),
            simpler: RefCell::default(),
            unknown: RefCell::default(),
            letters: RefCell::default(),
        }
    }

    /// Whether some text already drawn is in a font that is not its own.
    pub(crate) fn makes_do(&self) -> bool {
        self.families.borrow().values().any(|f| f.similar && f.used.get())
    }

    /// Once all is drawn.
    pub fn lacks(self) -> Lacks {
        let families = self.families.into_inner().into_iter();
        let mut fonts: Vec<String> = families.filter(|(_, f)| f.similar && f.used.get()).map(|(name, _)| name).collect();
        fonts.sort();
        Lacks { fonts, objects: self.undrawn.into_inner(), simpler: self.simpler.into_inner() }
    }

    /// Notes what is under `n` that will be drawn simpler than Office does. Charts and SmartArt are looked at on their own.
    pub fn look_over(&self, s: Src, n: Id) {
        simpler::look(s, n, self.host.known(), &mut self.simpler.borrow_mut());
    }

    pub(crate) fn id(&self) -> String {
        self.ids.set(self.ids.get() + 1);
        format!("{}-{}", self.prefix, self.ids.get())
    }

    /// The address of a picture, from its relationship.
    pub(crate) fn image(&self, s: Src, rel: &str) -> Option<String> {
        let rels = self.host.rels(s.part);
        let r = rels.iter().find(|r| r.id == rel && !r.external)?;
        self.host.picture(&resolve_target(s.part, &r.target))
    }

    /// Where a link goes, for a PDF and for who presents.
    pub(crate) fn link(&self, s: Src, click: Id) -> String {
        let to = s.doc.attr(click, Ns::R, "id").and_then(|id| self.host.link(s.part, &id, s.doc.plain(click, "action").as_deref()));
        to.map(|to| format!(" data-link=\"{}\"", escape_attr(&to))).unwrap_or_default()
    }

    // Fills and lines.

    pub fn palette(&self) -> Rc<Palette> {
        self.palette.borrow().clone()
    }

    /// Draws with other colors until the ones given back are put again.
    pub(crate) fn repaint(&self, palette: Rc<Palette>) -> Rc<Palette> {
        self.palette.replace(palette)
    }

    /// The fill written inside `holder`, if it says anything about it.
    pub fn fill(&self, s: Src, holder: Id, ph: Option<Color>, group: &Option<Fill>) -> Option<Fill> {
        s.doc.elements(holder).find_map(|f| self.fill_of(s, f, ph, group))
    }

    fn fill_of(&self, s: Src, f: Id, ph: Option<Color>, group: &Option<Fill>) -> Option<Fill> {
        let d = s.doc;
        Some(match d.local(f) {
            "noFill" => Fill::None,
            "grpFill" => group.clone().unwrap_or(Fill::None),
            "solidFill" => self.palette().of(d, f, ph).map_or(Fill::None, Fill::Solid),
            "gradFill" => {
                let list = child(d, f, "gsLst")?;
                let mut stops: Vec<(f64, Color)> = d
                    .elements(list)
                    .filter_map(|g| Some((num(s, g, "pos").unwrap_or(0.0) / 100_000.0, self.palette().of(d, g, ph)?)))
                    .collect();
                stops.sort_by(|a, b| a.0.total_cmp(&b.0));
                // Two colors alone, from edge to edge, mix as light does along a bell. Otherwise each pair mixes as numbers.
                if let [(from @ ..0.001, a), (to @ 0.999.., b)] = stops[..] {
                    const STEPS: u8 = 16;
                    // The normal distribution from -2 to 2.
                    const BELL: [f64; 17] = [
                        0.0, 0.0181, 0.0462, 0.0869, 0.1424, 0.2136, 0.2994, 0.3966, 0.5000, 0.6034, 0.7006, 0.7864, 0.8576, 0.9131, 0.9538, 0.9819, 1.0,
                    ];
                    stops = (0..=STEPS).map(|i| f64::from(i) / f64::from(STEPS)).map(|t| (from + (to - from) * t, a.toward(b, BELL[(t * 16.0).round() as usize]))).collect();
                }
                let way = match (child(d, f, "path"), child(d, f, "lin")) {
                    (Some(p), _) => {
                        let rect = |e: Option<Id>| ["l", "t", "r", "b"].map(|n| e.and_then(|e| num(s, e, n)).unwrap_or(0.0) / 100_000.0);
                        let to = rect(child(d, p, "fillToRect"));
                        if d.plain(p, "path").as_deref() == Some("circle") { Way::Circle(to, rect(child(d, f, "tileRect"))) } else { Way::Rect(to) }
                    }
                    (None, Some(l)) => Way::Line { angle: num(s, l, "ang").map(|a| a / 60_000.0), scaled: on(s, l, "scaled").unwrap_or(false) },
                    // The one of the theme that the shape refers to, see `figure`.
                    (None, None) => Way::Line { angle: None, scaled: false },
                };
                Fill::Gradient { stops, way, over: None }
            }
            "pattFill" => {
                let c = child(d, f, "fgClr").and_then(|c| self.palette().of(d, c, ph))?;
                let b = child(d, f, "bgClr").and_then(|c| self.palette().of(d, c, ph)).unwrap_or(c);
                Fill::Solid(Color { rgb: [0, 1, 2].map(|i| (c.rgb[i] + b.rgb[i]) / 2.0), a: 1.0 })
            }
            "blipFill" => {
                let blip = child(d, f, "blip")?;
                // PowerPoint shows the drawing. The picture next to it is for older versions, and can be tiny.
                let svg = d.descendants(blip).find(|&e| d.is_element(e) && d.local(e) == "svgBlip").and_then(|e| d.attr(e, Ns::R, "embed"));
                let href = svg.and_then(|r| self.image(s, &r)).or_else(|| self.image(s, &d.attr(blip, Ns::R, "embed")?))?;
                let rect = |e: Option<Id>| ["l", "t", "r", "b"].map(|n| e.and_then(|e| num(s, e, n)).unwrap_or(0.0) / 100_000.0);
                let alpha = child(d, blip, "alphaModFix").and_then(|a| num(s, a, "amt")).unwrap_or(100_000.0) / 100_000.0;
                Fill::Image { href, crop: rect(child(d, f, "srcRect")), into: rect(path(d, f, &["stretch", "fillRect"])), alpha, effect: String::new() }
            }
            _ => return None,
        })
    }

    /// Fill number `idx` of the theme, colored with the color of the reference.
    pub fn theme_fill(&self, s: Src, r: Id) -> Option<Fill> {
        let idx = num(s, r, "idx")? as usize;
        let (list, i) = if idx > 1000 { ("bgFillStyleLst", idx - 1001) } else { ("fillStyleLst", idx.checked_sub(1)?) };
        let t = self.theme;
        let list = path(t.doc, t.doc.root()?, &["themeElements", "fmtScheme", list])?;
        let f = t.doc.elements(list).nth(i)?;
        self.fill_of(t, f, self.palette().of(s.doc, r, None), &None)
    }

    /// Line number `idx` of the theme.
    pub fn theme_line(&self, s: Src, r: Id) -> Option<Line> {
        let t = self.theme;
        let list = path(t.doc, t.doc.root()?, &["themeElements", "fmtScheme", "lnStyleLst"])?;
        let ln = t.doc.elements(list).nth((num(s, r, "idx")? as usize).checked_sub(1)?)?;
        let mut line = Line::default();
        self.line(t, ln, self.palette().of(s.doc, r, None), &mut line);
        Some(line)
    }

    pub fn line(&self, s: Src, ln: Id, ph: Option<Color>, into: &mut Line) {
        let d = s.doc;
        if let Some(w) = num(s, ln, "w") {
            into.width = Some(w);
        }
        if let Some(kind) = d.plain(ln, "cmpd") {
            into.double = kind == "dbl";
        }
        if let Some(f) = self.fill(s, ln, ph, &None) {
            into.fill = Some(f);
        }
        for c in d.elements(ln) {
            let head = || {
                let kind = match d.plain(c, "type").as_deref() {
                    Some("triangle") => HeadKind::Triangle,
                    Some("stealth") => HeadKind::Stealth,
                    Some("oval") => HeadKind::Oval,
                    Some("diamond") => HeadKind::Diamond,
                    Some("arrow") => HeadKind::Arrow,
                    _ => return None,
                };
                let [width, length] = ["w", "len"].map(|n| match d.plain(c, n).as_deref() {
                    Some("sm") => 2.0,
                    Some("lg") => 5.0,
                    _ => 3.0,
                });
                Some(Head { kind, width, length })
            };
            match d.local(c) {
                "prstDash" => into.dash = paint::dash(&d.plain(c, "val").unwrap_or_default()),
                "custDash" => {
                    into.dash = d.elements(c).flat_map(|p| ["d", "sp"].map(|n| num(s, p, n).unwrap_or(100_000.0) / 100_000.0)).collect();
                }
                "round" => into.join = Some("round"),
                "bevel" => into.join = Some("bevel"),
                "miter" => into.join = Some("miter"),
                "headEnd" => into.head = head(),
                "tailEnd" => into.tail = head(),
                _ => {}
            }
        }
        if let Some(cap) = d.plain(ln, "cap") {
            into.round = cap == "rnd";
        }
    }

    /// An outline with its paint.
    pub fn draw(&self, o: &Outline, fill: &Fill, line: &Line, w: f64, h: f64, css: &str) -> String {
        paint::draw(o, fill, line, w, h, css, &|| self.id())
    }

    // Shapes.

    /// All the shapes in `parent`, in the box or the group whose space is `space`.
    pub fn tree(&self, s: Src<'a>, parent: Id, space: Space, group: &Option<Fill>, out: &mut String) {
        let d = s.doc;
        for n in d.elements(parent) {
            if d.is(n, Ns::Mc, "AlternateContent") {
                if let Some(c) = place::choice(d, n, self.host.known()) {
                    self.tree(s, c, space, group, out);
                }
            } else if matches!(d.local(n), "grpSp" | "wgp") {
                self.host.name(s, n);
                if path(d, n, &["nvGrpSpPr", "cNvPr"]).and_then(|c| on(s, c, "hidden")) == Some(true) {
                    d.descendants(n).filter(|&c| place::is_shape(d, c)).for_each(|c| {
                        self.host.name(s, c);
                    });
                    continue;
                }
                let own = child(d, n, "grpSpPr").and_then(|p| self.fill(s, p, None, group));
                self.tree(s, n, place::group_space(d, n, space), &own, out);
            } else if place::is_shape(d, n) && !self.host.skips(s, n) {
                self.shape(s, n, space, group, out);
            }
        }
    }

    fn shape(&self, s: Src<'a>, n: Id, space: Space, group: &Option<Fill>, out: &mut String) {
        let name = self.host.name(s, n);
        let d = s.doc;
        if place::nv(d, n).and_then(|v| child(d, v, "cNvPr")).and_then(|c| on(s, c, "hidden")) == Some(true) {
            return;
        }
        let mut line = vec![(s, n)];
        line.extend(self.host.above(s, n));
        let place = line
            .iter()
            .enumerate()
            .find_map(|(i, (s, m))| place::read_place(s.doc, place::xfrm(s.doc, *m)?, if i == 0 { space } else { Space::PAGE }));
        let Some(p) = place else { return };
        let inner = match d.local(n) {
            "graphicFrame" => self.frame(&line, &p, out).unwrap_or_else(|| self.missing(&place::frame_kind(d, n))),
            _ => self.figure(&line, &p, group),
        };
        if inner.is_empty() {
            return;
        }
        let rot = if p.rot == 0.0 { String::new() } else { format!(";transform:rotate({:.3}deg)", p.rot) };
        out.push_str(&format!(
            "\n<div class=\"s\"{name} style=\"left:{}px;top:{}px;width:{}px;height:{}px{rot}\">{inner}</div>",
            px(p.x),
            px(p.y),
            px(p.w),
            px(p.h)
        ));
    }

    /// `line`: the shape and those above it.
    pub fn figure(&self, line: &[(Src, Id)], p: &Place, group: &Option<Fill>) -> String {
        let (s, n) = line[0];
        let d = s.doc;
        let props = |i: usize| line.get(i).and_then(|(s, m)| Some((*s, child(s.doc, *m, "spPr")?)));
        let style = child(d, n, "style");
        // Geometry.
        let geom = (0..line.len()).find_map(|i| {
            let (s, pr) = props(i)?;
            if let Some(c) = child(s.doc, pr, "custGeom") {
                return Some(geometry::custom(s.doc, c, p.w, p.h));
            }
            let g = child(s.doc, pr, "prstGeom")?;
            geometry::preset(&s.doc.plain(g, "prst")?, p.w, p.h, child(s.doc, g, "avLst").map(|a| (s.doc, a)))
        });
        let Some(outline) = geom.or_else(|| geometry::preset("rect", p.w, p.h, None)) else { return String::new() };
        // Paint: the shape, what it inherits, and then its style.
        let fill = if d.local(n) == "pic" { child(d, n, "blipFill").and_then(|b| self.fill_of(s, b, None, group)) } else { None }
            .or_else(|| (0..line.len()).find_map(|i| props(i).and_then(|(s, pr)| self.fill(s, pr, None, group))))
            .or_else(|| self.theme_fill(s, child(d, style?, "fillRef")?))
            .unwrap_or(Fill::None);
        let mut fill = match () {
            _ if d.local(n) == "cxnSp" => Fill::None,
            _ if on(s, n, "useBgFill") == Some(true) => self.host.behind(p),
            _ => fill,
        };
        if let Fill::Gradient { way: way @ Way::Line { angle: None, .. }, .. } = &mut fill {
            // One that says no angle takes the one of the style.
            let of_style = style.and_then(|st| self.theme_fill(s, child(d, st, "fillRef")?));
            *way = match of_style {
                Some(Fill::Gradient { way, .. }) => way,
                _ => *way,
            };
        }
        let mut stroke = Line::default();
        if let Some(line) = style.and_then(|st| child(d, st, "lnRef")).and_then(|r| self.theme_line(s, r)) {
            stroke = line;
        }
        for i in (0..line.len()).rev() {
            if let Some((s, ln)) = props(i).and_then(|(s, pr)| Some((s, child(s.doc, pr, "ln")?))) {
                self.line(s, ln, None, &mut stroke);
            }
        }
        let shadow = props(0).and_then(|(s, pr)| self.shadow(s, child(s.doc, pr, "effectLst")?, None)).or_else(|| {
            if props(0).is_some_and(|(s, pr)| child(s.doc, pr, "effectLst").is_some()) {
                return None;
            }
            let r = child(d, style?, "effectRef")?;
            let t = self.theme;
            let list = path(t.doc, t.doc.root()?, &["themeElements", "fmtScheme", "effectStyleLst"])?;
            let e = t.doc.elements(list).nth((num(s, r, "idx")? as usize).checked_sub(1)?)?;
            self.shadow(t, child(t.doc, e, "effectLst")?, self.palette().of(d, r, None))
        });
        let flip = match (p.flip_h, p.flip_v) {
            (false, false) => "",
            (true, false) => "transform:scaleX(-1);",
            (false, true) => "transform:scaleY(-1);",
            _ => "transform:scale(-1);",
        };
        let mut out = String::new();
        if matches!(fill, Fill::Image { .. }) && d.local(n) == "pic" {
            // What shows through it, and around it when it is whole.
            let under = (0..line.len()).find_map(|i| props(i).and_then(|(s, pr)| self.fill(s, pr, None, group)));
            if let Some(under @ (Fill::Solid(_) | Fill::Gradient { .. })) = under {
                out = self.draw(&outline, &under, &Line::default(), p.w, p.h, flip);
            }
        }
        let drawn = self.draw(&outline, &fill, &stroke, p.w, p.h, &(shadow.unwrap_or_default() + flip));
        // A line has no inside, and a filter over it would hide it.
        let effect = props(0).filter(|_| p.w > 0.0 && p.h > 0.0).and_then(|(s, pr)| self.inner_effect(s, child(s.doc, pr, "effectLst")?));
        out.push_str(&match effect {
            Some(effect) => paint::filtered(&drawn, &effect, &self.id()),
            None => drawn,
        });
        out.push_str(&self.host.over(line));
        let body = child(d, n, "txBody");
        // The room for the text turns over with the shape, and its letters do not.
        let mut room = outline.text;
        if p.flip_h {
            (room[0], room[2]) = (p.w - room[2], p.w - room[0]);
        }
        if p.flip_v {
            (room[1], room[3]) = (p.h - room[3], p.h - room[1]);
        }
        if body.is_none() {
            let base = self.palette().style_color(d, style, "fontRef");
            let ground = match &fill {
                Fill::Solid(c) => Some(*c),
                Fill::Gradient { stops, .. } => stops.first().zip(stops.last()).map(|(a, b)| Color { rgb: [0, 1, 2].map(|i| (a.1.rgb[i] + b.1.rgb[i]) / 2.0), a: 1.0 }),
                _ => None,
            };
            out.push_str(&self.host.words(self, s, n, room, p, [base, ground]));
        }
        if let Some(body) = body {
            // SmartArt drawings say where the text goes.
            let own = child(d, n, "txXfrm").and_then(|x| place::read_place(d, x, Space::PAGE));
            let from = place::xfrm(d, n).and_then(|x| place::read_place(d, x, Space::PAGE));
            let rect = match (own, from) {
                (Some(t), Some(f)) => [t.x - f.x, t.y - f.y, t.x - f.x + t.w, t.y - f.y + t.h],
                _ => room,
            };
            let base = self.palette().style_color(d, style, "fontRef").or_else(|| self.letters.borrow().get(d.plain(n, "modelId")?.as_ref()).copied());
            out.push_str(&self.text_box(line, body, rect, p, base));
        }
        out
    }

    /// What an effect does inside the shape, as SVG filters.
    fn inner_effect(&self, s: Src, effects: Id) -> Option<String> {
        let mut out = String::new();
        if let Some(e) = child(s.doc, effects, "innerShdw") {
            let get = |n| num(s, e, n).unwrap_or(0.0);
            let (sin, cos) = (get("dir") / 60_000.0).to_radians().sin_cos();
            let color = self.palette().of(s.doc, e, None)?;
            out.push_str(&paint::inner_shadow(-cos * get("dist"), -sin * get("dist"), get("blurRad"), color));
        }
        if let Some(rad) = child(s.doc, effects, "softEdge").and_then(|e| num(s, e, "rad")).filter(|r| *r > 0.0) {
            out.push_str(&paint::soft_edge(rad));
        }
        Some(out).filter(|o| !o.is_empty())
    }

    fn shadow(&self, s: Src, effects: Id, ph: Option<Color>) -> Option<String> {
        let e = child(s.doc, effects, "outerShdw")?;
        let c = self.palette().of(s.doc, e, ph)?;
        let get = |n| num(s, e, n).unwrap_or(0.0);
        let (sin, cos) = (get("dir") / 60_000.0).to_radians().sin_cos();
        let dist = get("dist");
        Some(format!("filter:drop-shadow({}px {}px {}px {});", px(cos * dist), px(sin * dist), px(get("blurRad") / 2.0), c.css()))
    }

    /// The box left for what is not drawn. It has no words, because the page knows its language.
    pub(crate) fn missing(&self, kind: &str) -> String {
        let kind = self.unknown.take().unwrap_or_else(|| kind.into());
        let html = format!("<div class=\"x0\" data-lacks=\"{}\"></div>", escape_attr(&kind));
        self.undrawn.borrow_mut().push(kind);
        html
    }

    /// What `graphicData` holds. Without `Some`, it is of a kind that is not drawn.
    pub(crate) fn frame(&self, line: &[(Src<'a>, Id)], p: &Place, out: &mut String) -> Option<String> {
        let (s, n) = line[0];
        let kind = place::frame_kind(s.doc, n);
        let data = path(s.doc, n, &["graphic", "graphicData"])?;
        match kind.as_str() {
            "table" => match child(s.doc, data, "tbl") {
                Some(table) => self.host.table(self, line, table),
                None => Some(String::new()),
            },
            "diagram" => {
                out.push_str(&self.diagram(s, data, p)?);
                Some(String::new())
            }
            "ole" => {
                let pic = s.doc.descendants(data).filter(|&c| s.doc.is_element(c) && s.doc.local(c) == "pic").last()?;
                // The picture fills the frame, wherever it says it is.
                let own = place::xfrm(s.doc, pic).and_then(|x| place::read_place(s.doc, x, Space::PAGE));
                let space = own.and_then(|q| Space::between(&q, p)).unwrap_or(Space::PAGE);
                self.shape(s, pic, space, &None, out);
                Some(String::new())
            }
            "chart" => self.chart(s, data, p),
            _ => None,
        }
    }

    /// Office keeps the drawing of a SmartArt next to its data.
    fn diagram(&self, s: Src, data: Id, p: &Place) -> Option<String> {
        let ids = child(s.doc, data, "relIds")?;
        let rels = self.host.rels(s.part);
        let part = |id: &str| rels.iter().find(|r| r.id == id).map(|r| resolve_target(s.part, &r.target));
        let model_part = part(&s.doc.attr(ids, Ns::R, "dm")?)?;
        let model = self.host.text(&model_part).ok()?;
        let model = parse(&model_part, &model).ok()?;
        let named = || {
            let ext = model.descendants(0).find(|&e| model.is_element(e) && model.local(e) == "dataModelExt")?;
            part(&model.plain(ext, "relId")?)
        };
        let drawing_part = self.host.diagram(&model_part).or_else(named)?;
        let text = self.host.text(&drawing_part).ok()?;
        let doc = parse(&drawing_part, &text).ok()?;
        self.look_over(Src { doc: &doc, part: &drawing_part }, doc.root()?);
        let bare = |e: Id| doc.local(e) == "fontRef" && doc.elements(e).next().is_none();
        if doc.descendants(0).any(|e| doc.is_element(e) && bare(e)) {
            let colors = s.doc.attr(ids, Ns::R, "cs").and_then(|id| part(&id));
            self.letters.replace(colors.and_then(|c| self.text_colors(&model, &c)).unwrap_or_default());
        }
        let mut html = String::new();
        self.nested(Src { doc: &doc, part: &drawing_part }, &mut html);
        self.letters.take();
        let at = format!(
            "<div class=\"s\" style=\"left:{}px;top:{}px;width:{}px;height:{}px\">{html}</div>",
            px(p.x),
            px(p.y),
            px(p.w),
            px(p.h)
        );
        Some(at)
    }

    /// Color of the text of each shape of a SmartArt, from the kind of shape its data says it is.
    fn text_colors(&self, model: &Doc, colors: &str) -> Option<HashMap<String, Color>> {
        let text = self.host.text(colors).ok()?;
        let doc = parse(colors, &text).ok()?;
        let kinds: HashMap<String, Color> = doc
            .elements(doc.root()?)
            .filter(|&e| doc.local(e) == "styleLbl")
            .filter_map(|e| Some((doc.plain(e, "name")?.into_owned(), self.palette().of(&doc, child(&doc, e, "txFillClrLst")?, None)?)))
            .collect();
        let points = path(model, model.root()?, &["ptLst"])?;
        let color = |p: Id| Some((model.plain(p, "modelId")?.into_owned(), *kinds.get(model.plain(child(model, p, "prSet")?, "presStyleLbl")?.as_ref())?));
        Some(model.elements(points).filter_map(color).collect())
    }

    /// A shape of a chart, which is placed in parts of it.
    pub(crate) fn over_chart(&self, s: Src, n: Id, from: (f64, f64), size: (f64, f64), out: &mut String) {
        let Some(mut p) = place::placeless(size.0, size.1) else { return };
        let own = place::xfrm(s.doc, n).and_then(|x| place::read_place(s.doc, x, Space::PAGE));
        (p.rot, p.flip_h, p.flip_v) = own.map_or((0.0, false, false), |o| (o.rot, o.flip_h, o.flip_v));
        let rot = p.rot;
        let inner = self.figure(&[(s, n)], &p, &None);
        let turn = if rot == 0.0 { String::new() } else { format!(";transform:rotate({rot:.3}deg)") };
        out.push_str(&format!("<div class=\"s\" style=\"left:{}px;top:{}px;width:{}px;height:{}px{turn}\">{inner}</div>", px(from.0), px(from.1), px(size.0), px(size.1)));
    }

    /// Draws a document that lives shorter than the page.
    fn nested<'b>(&'b self, s: Src<'b>, out: &mut String) {
        let canvas: &Canvas<'b> = self;
        if let Some(tree) = s.doc.root().and_then(|r| child(s.doc, r, "spTree")) {
            canvas.tree(s, tree, Space::PAGE, &None, out);
        }
    }
}
