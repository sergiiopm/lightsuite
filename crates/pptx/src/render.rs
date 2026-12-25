//! The simplest drawing of a slide that can be put next to PowerPoint's own:
//! boxes placed by us, outlines in SVG, text laid out by the browser.
//! Charts are in `charts.rs`.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use crate::color::{number_of, Color, Palette};
use crate::deck::{child, parse, path, Deck};
use crate::error::Result;
use crate::fonts::{self, Metrics};
use crate::geometry::{self, Outline};
use crate::ns::{rel_kind, Ns};
use crate::package::resolve_target;
use crate::paint::{self, px, PX, Fill, Head, HeadKind, Line, Way};
use crate::shapes::{self, Place, Space};
use crate::xml::{escape_attr, escape_text, Doc, Id};

#[path = "charts.rs"]
mod charts;

/// A page of its own. Pictures are files next to it.
pub struct Rendered {
    pub html: String,
    pub media: Vec<(String, Vec<u8>)>,
}

/// What a slide shows otherwise than PowerPoint, for a notice.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Lacks {
    /// Fonts with text that this PC does not have. A similar one is drawn.
    pub fonts: Vec<String>,
    /// Charts and other objects shown as an empty box.
    pub objects: usize,
}

/// A document and the part it comes from, to follow its relationships.
#[derive(Clone, Copy)]
struct Src<'a> {
    doc: &'a Doc<'a>,
    part: &'a str,
}

#[derive(Clone)]
struct Run {
    size: f64,
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    caps: Option<String>,
    baseline: f64,
    spacing: f64,
    /// From which size its letters come closer when their shapes allow it. Without one, or with zero, never.
    kern: Option<f64>,
    color: Option<Color>,
    highlight: Option<Color>,
    font: Rc<Family>,
    /// Colors along the text, instead of one.
    shade: Option<Rc<String>>,
}

struct Family {
    /// As the page writes it.
    css: String,
    /// The one that is drawn.
    name: String,
    metrics: Metrics,
    /// It is not the one that was asked for, because this PC does not have it.
    similar: bool,
    /// The deck says it carries it. PowerPoint then draws its letters without bringing them closer.
    carried: bool,
    /// Its name says so, whatever the text says.
    bold: bool,
    italic: bool,
    /// Some text has it.
    used: Cell<bool>,
}

/// A bit of a paragraph with its look. A line break is `\n`.
struct Piece {
    run: Run,
    text: String,
    link: String,
}

#[derive(Clone)]
enum Bullet {
    None,
    Char(String),
    Number(String, usize),
}

#[derive(Clone)]
struct Para {
    align: String,
    left: f64,
    indent: f64,
    /// Percent when positive, points when negative.
    line: f64,
    before: f64,
    after: f64,
    bullet: Bullet,
    bullet_color: Option<Color>,
    bullet_size: f64,
    bullet_font: Option<Rc<Family>>,
    /// Tab stops of its own: place and side.
    tabs: Vec<(f64, char)>,
    /// How far apart the usual ones are.
    tab: f64,
    run: Run,
}

struct Ctx<'a> {
    deck: &'a Deck,
    theme: Src<'a>,
    master: Option<Src<'a>>,
    main: Src<'a>,
    /// Table styles: those of the file, and those it only names.
    tables: [Src<'a>; 2],
    /// A chart can bring its own.
    palette: RefCell<Rc<Palette>>,
    /// Fonts for the titles and for the rest, when a chart brings them.
    chart_fonts: RefCell<[Option<String>; 2]>,
    /// Fonts the deck says it carries, in lower case.
    embedded: Vec<String>,
    number: usize,
    size: (f64, f64),
    back: Fill,
    /// Prefix of the addresses of pictures. Without it they are files next to the page.
    base: Option<&'a str>,
    /// Drawing the slide itself, and not what it takes from its layout and master.
    own: Cell<bool>,
    /// Those already looked for, by name.
    families: RefCell<HashMap<String, Rc<Family>>>,
    out: RefCell<Out>,
}

#[derive(Default)]
struct Out {
    media: Vec<(String, String)>,
    ids: usize,
    /// Shapes drawn with each id, to name the ones that repeat it.
    seen: HashMap<u32, usize>,
    /// Objects that are not drawn.
    undrawn: usize,
    /// Fonts with text that are not here.
    absent: Vec<String>,
}

impl Deck {
    /// A slide as a page of its own.
    pub fn render(&self, index: usize) -> Result<Rendered> {
        let (section, Out { media, .. }) = self.draw(index, None)?;
        let lower = section.to_lowercase();
        let used = |rule: &str| rule.split('\'').nth(1).is_some_and(|name| lower.contains(&format!("'{name}'")));
        let faces = fonts::local_faces() + &fonts::office_faces(|_, file| address(file));
        let faces: String = faces.split_inclusive('}').filter(|rule| used(rule)).collect();
        let html = format!("<!doctype html><meta charset=\"utf-8\"><title>Slide {}</title><style>{faces}body{{margin:0}}{STYLE}</style>\n{section}\n", index + 1);
        let media = media.into_iter().filter_map(|(part, name)| Some((name, crate::metafile::drawable(self.bytes(&part).ok()??, String::new()).0))).collect();
        Ok(Rendered { html, media })
    }

    /// A slide as a `section`, to be styled with [`STYLE`]. Pictures are at `base` and the name of their part.
    pub fn section(&self, index: usize, base: &str) -> Result<String> {
        Ok(self.draw(index, Some(base))?.0)
    }

    pub fn lacks(&self, index: usize) -> Result<Lacks> {
        let out = self.draw(index, Some(""))?.1;
        Ok(Lacks { fonts: out.absent, objects: out.undrawn })
    }

    /// The drawing, and what was learned while making it: among others the parts of its pictures with their file names.
    fn draw(&self, index: usize, base: Option<&str>) -> Result<(String, Out)> {
        let slide = self.slides()?.into_iter().nth(index).ok_or(crate::Error::Invalid("no such slide".into()))?;
        let parts = self.chain(&slide);
        let texts = parts.iter().map(|p| self.text(p)).collect::<Result<Vec<_>>>()?;
        let docs = parts.iter().zip(&texts).map(|(p, t)| parse(p, t)).collect::<Result<Vec<_>>>()?;
        let srcs: Vec<Src> = docs.iter().zip(&parts).map(|(doc, part)| Src { doc, part }).collect();
        let theme_part = parts.last().and_then(|p| self.related(p, "theme")).unwrap_or_default();
        let theme_text = self.text(&theme_part).unwrap_or_else(|_| "<theme/>".into());
        let theme = parse(&theme_part, &theme_text)?;
        let main_text = self.text(&self.main)?;
        let main = parse(&self.main, &main_text)?;
        let tables_part = self.related(&self.main, "tableStyles").unwrap_or_default();
        let tables_text = self.text(&tables_part).unwrap_or_else(|_| "<none/>".into());
        let tables = parse(&tables_part, &tables_text)?;
        let known_text = known_tables(&texts[0]);
        let known = parse("", &known_text)?;

        let mut maps = Vec::new();
        for d in &docs {
            let root = d.root().unwrap_or(0);
            maps.extend(path(d, root, &["clrMapOvr", "overrideClrMapping"]).or_else(|| child(d, root, "clrMap")).map(|m| (d, m)));
        }
        let (w, h) = self.size()?;
        let (w, h) = (w as f64, h as f64);
        let mut ctx = Ctx {
            deck: self,
            theme: Src { doc: &theme, part: &theme_part },
            master: srcs.get(2).copied(),
            main: Src { doc: &main, part: &self.main },
            tables: [Src { doc: &tables, part: &tables_part }, Src { doc: &known, part: "" }],
            palette: RefCell::new(Rc::new(Palette::new(&theme, &maps))),
            chart_fonts: RefCell::default(),
            number: index + 1,
            size: (w, h),
            back: Fill::None,
            embedded: embedded(&main),
            base,
            own: Cell::new(false),
            families: RefCell::default(),
            out: RefCell::default(),
        };
        ctx.back = ctx.background(&srcs);
        let mut body = String::new();
        if !matches!(ctx.back, Fill::None) {
            let whole = geometry::preset("rect", w, h, None);
            body.extend(whole.map(|o| ctx.draw(&o, &ctx.back, &Line::default(), w, h, "")));
        }
        let shows = |s: &Src| !s.doc.root().and_then(|r| s.doc.plain(r, "showMasterSp")).is_some_and(|v| v == "0" || v == "false");
        let layout = srcs.get(1);
        if shows(&srcs[0]) {
            if layout.is_none_or(shows) {
                if let Some(m) = srcs.get(2) {
                    ctx.tree(&[*m], None, Space::SLIDE, true, &None, &mut body);
                }
            }
            if let Some(l) = layout {
                ctx.tree(&[*l], None, Space::SLIDE, true, &None, &mut body);
            }
        }
        ctx.own.set(true);
        ctx.tree(&srcs, None, Space::SLIDE, false, &None, &mut body);
        let section = format!("<section style=\"width:{}px;height:{}px\">{body}</section>", px(w), px(h));
        let mut out = ctx.out.into_inner();
        out.absent = ctx.families.into_inner().into_iter().filter(|(_, f)| f.similar && f.used.get()).map(|(name, _)| name).collect();
        out.absent.sort();
        Ok((section, out))
    }
}

/// How a slide is drawn. The page uses the same file, so what is measured there is what is drawn here.
pub const STYLE: &str = include_str!("../assets/slide.css");

/// The styles every Office has, of those that a slide names. Files leave them out sometimes.
fn known_tables(slide: &str) -> String {
    const ALL: &str = include_str!("../assets/tableStyles.xml");
    let mut out = String::from("<a:tblStyleLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">");
    let mut done: Vec<&str> = Vec::new();
    for name in slide.split("<a:tableStyleId>").skip(1).filter_map(|t| t.split('<').next()) {
        let id = name.trim_matches(['{', '}']);
        if id.len() != 36 || done.contains(&id) {
            continue;
        }
        done.push(id);
        let Some(line) = ALL.lines().find(|l| l.contains(id)) else { continue };
        let Some((head, body)) = line.split_once("\">") else { continue };
        let accent = head.split(id).nth(1).and_then(|t| t.as_bytes().get(1)).map_or(0, |b| b - b'0');
        let body = body.replace("ACC", &format!("accent{accent}")).replace("SEC", &format!("accent{}", accent + 1));
        out.push_str(&format!("<a:tblStyle styleId=\"{name}\">{body}"));
    }
    out + "</a:tblStyleLst>"
}

/// Of a file of this PC, for a page that is a file too.
fn address(file: &std::path::Path) -> String {
    let text = file.to_string_lossy();
    format!("file:///{}", text.trim_start_matches(r"\\?\").replace('\\', "/").replace('#', "%23"))
}

/// Fonts that travel in the file, which nobody reads yet.
fn embedded(main: &Doc) -> Vec<String> {
    let list = main.root().and_then(|r| child(main, r, "embeddedFontLst"));
    let name = |f| Some(main.plain(child(main, f, "font")?, "typeface")?.to_lowercase());
    list.map(|l| main.elements(l).filter_map(name).collect()).unwrap_or_default()
}

fn num(s: Src, id: Id, name: &str) -> Option<f64> {
    number_of(&s.doc.plain(id, name)?)
}

fn on(s: Src, id: Id, name: &str) -> Option<bool> {
    s.doc.plain(id, name).map(|v| v == "1" || v == "true" || v == "on")
}

impl<'a> Ctx<'a> {
    fn id(&self) -> String {
        let mut out = self.out.borrow_mut();
        out.ids += 1;
        // Several slides can be on one page.
        format!("i{}-{}", self.number, out.ids)
    }

    /// Name of the file a picture relationship is written to.
    fn image(&self, s: Src, rel: &str) -> Option<String> {
        let rels = self.deck.rels(s.part);
        let r = rels.iter().find(|r| r.id == rel && !r.external)?;
        let part = resolve_target(s.part, &r.target);
        let name = part.rsplit('/').next()?.to_string();
        if let Some(base) = self.base {
            return Some(format!("{base}{part}"));
        }
        let mut out = self.out.borrow_mut();
        if !out.media.iter().any(|(p, _)| *p == part) {
            out.media.push((part, name.clone()));
        }
        Some(format!("media/{name}"))
    }

    /// Where a link goes, for a PDF and for who presents: an address, or `#` and the number of a slide.
    fn link(&self, s: Src, click: Id) -> String {
        let to = s.doc.attr(click, Ns::R, "id").and_then(|id| self.deck.links(s.part).ok()?.address(&id, s.doc.plain(click, "action").as_deref()));
        to.map(|to| format!(" data-link=\"{}\"", escape_attr(&to))).unwrap_or_default()
    }

    // Fills and lines.

    fn palette(&self) -> Rc<Palette> {
        self.palette.borrow().clone()
    }

    /// The fill written inside `holder`, if it says anything about it.
    fn fill(&self, s: Src, holder: Id, ph: Option<Color>, group: &Option<Fill>) -> Option<Fill> {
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
    fn theme_fill(&self, s: Src, r: Id) -> Option<Fill> {
        let idx = num(s, r, "idx")? as usize;
        let (list, i) = if idx > 1000 { ("bgFillStyleLst", idx - 1001) } else { ("fillStyleLst", idx.checked_sub(1)?) };
        let t = self.theme;
        let list = path(t.doc, t.doc.root()?, &["themeElements", "fmtScheme", list])?;
        let f = t.doc.elements(list).nth(i)?;
        self.fill_of(t, f, self.palette().of(s.doc, r, None), &None)
    }

    /// Line number `idx` of the theme.
    fn theme_line(&self, s: Src, r: Id) -> Option<Line> {
        let t = self.theme;
        let list = path(t.doc, t.doc.root()?, &["themeElements", "fmtScheme", "lnStyleLst"])?;
        let ln = t.doc.elements(list).nth((num(s, r, "idx")? as usize).checked_sub(1)?)?;
        let mut line = Line::default();
        self.line(t, ln, self.palette().of(s.doc, r, None), &mut line);
        Some(line)
    }

    fn line(&self, s: Src, ln: Id, ph: Option<Color>, into: &mut Line) {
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

    fn draw(&self, o: &Outline, fill: &Fill, line: &Line, w: f64, h: f64, css: &str) -> String {
        paint::draw(o, fill, line, w, h, css, &|| self.id())
    }

    /// The background of a slide: its own, or the one of its layout or master.
    fn background(&self, srcs: &[Src]) -> Fill {
        for s in srcs {
            let Some(bg) = s.doc.root().and_then(|r| path(s.doc, r, &["cSld", "bg"])) else { continue };
            return match child(s.doc, bg, "bgRef") {
                Some(r) => self.theme_fill(*s, r),
                None => child(s.doc, bg, "bgPr").and_then(|p| self.fill(*s, p, None, &None)),
            }
            .unwrap_or(Fill::None);
        }
        Fill::None
    }

    /// What of the background is behind a shape, to fill it as if it were a hole.
    fn behind(&self, p: &Place) -> Fill {
        let (w, h) = self.size;
        let mut fill = self.back.clone();
        match &mut fill {
            Fill::Gradient { over, .. } => *over = Some([-p.x, -p.y, w, h]),
            Fill::Image { into, .. } if p.w > 0.0 && p.h > 0.0 => {
                let [l, t, r, b] = *into;
                *into = [(l * w - p.x) / p.w, (t * h - p.y) / p.h, (r * w - (w - p.x - p.w)) / p.w, (b * h - (h - p.y - p.h)) / p.h];
            }
            _ => {}
        }
        fill
    }

    // Shapes.

    fn tree(&self, srcs: &[Src<'a>], parent: Option<Id>, space: Space, no_ph: bool, group: &Option<Fill>, out: &mut String) {
        let d = srcs[0].doc;
        let parent = parent.or_else(|| path(d, d.root()?, &["cSld", "spTree"])).or_else(|| child(d, d.root()?, "spTree"));
        let Some(parent) = parent else { return };
        for n in d.elements(parent) {
            if d.is(n, Ns::Mc, "AlternateContent") {
                if let Some(c) = shapes::alternate(d, n, true) {
                    self.tree(srcs, Some(c), space, no_ph, group, out);
                }
            } else if d.local(n) == "grpSp" {
                self.key(d, n);
                if path(d, n, &["nvGrpSpPr", "cNvPr"]).and_then(|c| on(srcs[0], c, "hidden")) == Some(true) {
                    d.descendants(n).filter(|&c| shapes::is_shape(d, c)).for_each(|c| {
                        self.key(d, c);
                    });
                    continue;
                }
                let own = child(d, n, "grpSpPr").and_then(|p| self.fill(srcs[0], p, None, group));
                self.tree(srcs, Some(n), shapes::group_space(d, n, space), no_ph, &own, out);
            } else if shapes::is_shape(d, n) && !(no_ph && shapes::placeholder(d, n).is_some()) {
                self.shape(srcs, n, space, group, out);
            }
        }
    }

    /// The name of a shape of the slide. All are counted, also the ones that are not drawn.
    fn key(&self, d: &Doc, n: Id) -> Option<(u32, usize)> {
        self.own.get().then(|| {
            let id = shapes::shape_id(d, n).unwrap_or(0);
            let mut state = self.out.borrow_mut();
            let nth = state.seen.entry(id).or_default();
            *nth += 1;
            (id, *nth - 1)
        })
    }

    fn shape(&self, srcs: &[Src<'a>], n: Id, space: Space, group: &Option<Fill>, out: &mut String) {
        let key = self.key(srcs[0].doc, n);
        let docs: Vec<&Doc> = srcs.iter().map(|s| s.doc).collect();
        let d = docs[0];
        let hidden =
            d.elements(n).find(|&c| d.local(c).starts_with("nv")).and_then(|v| child(d, v, "cNvPr")).and_then(|c| on(srcs[0], c, "hidden"));
        if hidden == Some(true) {
            return;
        }
        let line: Vec<(Src, Id)> = shapes::lineage(&docs, n).into_iter().map(|(i, m)| (srcs[i], m)).collect();
        let place = line
            .iter()
            .enumerate()
            .find_map(|(i, (s, m))| shapes::read_place(s.doc, shapes::xfrm(s.doc, *m)?, if i == 0 { space } else { Space::SLIDE }));
        let Some(p) = place else { return };
        let inner = match d.local(n) {
            "graphicFrame" => self.frame(srcs, n, &p, out),
            _ => self.figure(srcs, &line, n, &p, group),
        };
        // The table of our composition is measured in the room its layout gives it.
        let inner = match line.get(1).filter(|_| shapes::placeholder(d, n).is_some_and(|p| p.1 == crate::template::TABLE)) {
            Some((s, m)) if inner.starts_with("<table") => {
                let room = shapes::xfrm(s.doc, *m).and_then(|x| shapes::read_place(s.doc, x, Space::SLIDE)).map_or(0.0, |p| p.h);
                inner.replacen("<table", &format!("<table data-room=\"{}\"", px(room)), 1)
            }
            _ => inner,
        };
        if inner.is_empty() {
            return;
        }
        let rot = if p.rot == 0.0 { String::new() } else { format!(";transform:rotate({:.3}deg)", p.rot) };
        let name = match key {
            Some((id, nth)) => format!(" data-id=\"{id}\" data-nth=\"{nth}\""),
            None => String::new(),
        };
        out.push_str(&format!(
            "\n<div class=\"s\"{name} style=\"left:{}px;top:{}px;width:{}px;height:{}px{rot}\">{inner}</div>",
            px(p.x),
            px(p.y),
            px(p.w),
            px(p.h)
        ));
    }

    fn figure(&self, srcs: &[Src<'a>], line: &[(Src<'a>, Id)], n: Id, p: &Place, group: &Option<Fill>) -> String {
        let s = srcs[0];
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
            _ if on(s, n, "useBgFill") == Some(true) => self.behind(p),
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
        let effect = props(0).and_then(|(s, pr)| self.inner_effect(s, child(s.doc, pr, "effectLst")?));
        out.push_str(&match effect {
            Some(effect) => paint::filtered(&drawn, &effect, &self.id()),
            None => drawn,
        });
        if self.own.get() && d.local(n) == "sp" {
            out.push_str(&self.hint(line));
        }
        if let Some(body) = child(d, n, "txBody") {
            // SmartArt drawings say where the text goes.
            let own = child(d, n, "txXfrm").and_then(|x| shapes::read_place(d, x, Space::SLIDE));
            let from = shapes::xfrm(d, n).and_then(|x| shapes::read_place(d, x, Space::SLIDE));
            let rect = match (own, from) {
                (Some(t), Some(f)) => [t.x - f.x, t.y - f.y, t.x - f.x + t.w, t.y - f.y + t.h],
                _ => outline.text,
            };
            let base = self.palette().style_color(d, style, "fontRef");
            out.push_str(&self.text_box(s, line, body, rect, p, base));
        }
        out
    }

    /// The name of an empty place, for who edits. [`STYLE`] hides it, so it is not on the slide.
    fn hint(&self, line: &[(Src<'a>, Id)]) -> String {
        let (s, n) = line[0];
        let Some((kind, _)) = shapes::placeholder(s.doc, n) else { return String::new() };
        let written = child(s.doc, n, "txBody").is_some_and(|b| !crate::text::plain(s.doc, b).trim().is_empty());
        if written || matches!(kind.as_str(), "dt" | "ftr" | "sldNum") {
            return String::new();
        }
        let text = line.get(1).and_then(|(s, m)| child(s.doc, *m, "txBody").map(|b| crate::text::plain(s.doc, b))).unwrap_or_default();
        let first = text.lines().next().unwrap_or_default();
        format!("<div class=\"hint\" data-kind=\"{}\">{}</div>", escape_attr(&kind), escape_text(first))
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

    fn frame(&self, srcs: &[Src<'a>], n: Id, p: &Place, out: &mut String) -> String {
        let s = srcs[0];
        let kind = shapes::frame_kind(s.doc, n);
        let data = path(s.doc, n, &["graphic", "graphicData"]);
        match (kind.as_str(), data) {
            ("table", Some(data)) => return child(s.doc, data, "tbl").map(|t| self.table(s, t)).unwrap_or_default(),
            ("diagram", Some(data)) => {
                if let Some(html) = self.diagram(s, data, p) {
                    out.push_str(&html);
                    return String::new();
                }
            }
            ("ole", Some(data)) => {
                if let Some(pic) = s.doc.descendants(data).filter(|&c| s.doc.is_element(c) && s.doc.local(c) == "pic").last() {
                    // The picture fills the frame, wherever it says it is.
                    let own = shapes::xfrm(s.doc, pic).and_then(|x| shapes::read_place(s.doc, x, Space::SLIDE));
                    let space = own.and_then(|q| Space::between(&q, p)).unwrap_or(Space::SLIDE);
                    self.shape(srcs, pic, space, &None, out);
                    return String::new();
                }
            }
            ("chart", Some(data)) => {
                if let Some(html) = self.chart(s, data, p) {
                    return html;
                }
            }
            _ => {}
        }
        self.out.borrow_mut().undrawn += 1;
        format!("<div class=\"x0\">{}</div>", escape_text(&kind))
    }

    /// PowerPoint keeps the drawing of a SmartArt next to its data.
    fn diagram(&self, s: Src<'a>, data: Id, p: &Place) -> Option<String> {
        let ids = child(s.doc, data, "relIds")?;
        let rels = self.deck.rels(s.part);
        let part = |id: &str| rels.iter().find(|r| r.id == id).map(|r| resolve_target(s.part, &r.target));
        let model_part = part(&s.doc.attr(ids, Ns::R, "dm")?)?;
        let model = self.deck.text(&model_part).ok()?;
        let model = parse(&model_part, &model).ok()?;
        let ext = model.descendants(0).find(|&e| model.is_element(e) && model.local(e) == "dataModelExt")?;
        let drawing_part = part(&model.plain(ext, "relId")?)?;
        debug_assert!(rels.iter().any(|r| rel_kind(&r.rel_type) == "diagramDrawing"));
        let text = self.deck.text(&drawing_part).ok()?;
        let doc = parse(&drawing_part, &text).ok()?;
        let mut html = String::new();
        self.nested(Src { doc: &doc, part: &drawing_part }, &mut html);
        let at = format!(
            "<div class=\"s\" style=\"left:{}px;top:{}px;width:{}px;height:{}px\">{html}</div>",
            px(p.x),
            px(p.y),
            px(p.w),
            px(p.h)
        );
        Some(at)
    }

    /// A shape of a chart, which is placed in parts of it.
    fn over_chart<'b>(&'b self, s: Src<'b>, n: Id, from: (f64, f64), size: (f64, f64), out: &mut String) {
        let ctx: &Ctx<'b> = self;
        let Some(mut p) = shapes::placeless(size.0, size.1) else { return };
        let own = shapes::xfrm(s.doc, n).and_then(|x| shapes::read_place(s.doc, x, Space::SLIDE));
        (p.rot, p.flip_h, p.flip_v) = own.map_or((0.0, false, false), |o| (o.rot, o.flip_h, o.flip_v));
        let rot = p.rot;
        let inner = ctx.figure(&[s], &[(s, n)], n, &p, &None);
        let turn = if rot == 0.0 { String::new() } else { format!(";transform:rotate({rot:.3}deg)") };
        out.push_str(&format!("<div class=\"s\" style=\"left:{}px;top:{}px;width:{}px;height:{}px{turn}\">{inner}</div>", px(from.0), px(from.1), px(size.0), px(size.1)));
    }

    /// Draws a document that lives shorter than the slide.
    fn nested(&self, s: Src, out: &mut String) {
        let ctx: &Ctx = self;
        ctx.tree_in(s, out);
    }

    fn tree_in<'b>(&'b self, s: Src<'b>, out: &mut String) {
        // The slide's documents outlive this one, so shorten them to match.
        let ctx: &Ctx<'b> = self;
        ctx.tree(&[s], None, Space::SLIDE, false, &None, out);
    }

    // Text.

    fn font(&self, name: &str) -> String {
        let (list, slot) = match name {
            "+mj-lt" => ("majorFont", "latin"),
            "+mn-lt" => ("minorFont", "latin"),
            "+mj-ea" => ("majorFont", "ea"),
            "+mn-ea" => ("minorFont", "ea"),
            n => return n.to_string(),
        };
        if let Some(own) = self.chart_fonts.borrow()[usize::from(list == "minorFont")].as_ref().filter(|_| slot == "latin") {
            return own.clone();
        }
        let t = self.theme.doc;
        let font = t.root().and_then(|r| path(t, r, &["themeElements", "fontScheme", list, slot]));
        font.and_then(|f| t.plain(f, "typeface")).unwrap_or_default().into_owned()
    }

    /// A font as the page writes it: the one PowerPoint draws when this PC does not have it. The name itself is not
    /// written then, because the browser may find something with it, such as `Segoe UI Regular`.
    fn family(&self, name: &str) -> Rc<Family> {
        // What the list of fonts of PowerPoint adds to the ones of the theme, written by other programs.
        let name = self.font(name.trim_end_matches(" (Headings)").trim_end_matches(" (Body)"));
        if let Some(known) = self.families.borrow().get(&name) {
            return known.clone();
        }
        let embedded = self.embedded.contains(&name.to_lowercase());
        let (whole, look) = (name.clone(), fonts::face(&name, embedded));
        let (name, bold, italic) = look.unwrap_or((name, false, false));
        let clean = name.replace(['\'', '"', '<', '&', '\\'], "");
        let other = fonts::stand_in(&name, embedded);
        let css = match other {
            Some(other) if fonts::is_here(other) => format!("'{other}'"),
            Some(other) => format!("'{other}','Arial'"),
            None => format!("'{clean}'"),
        };
        let family = Rc::new(Family { css, name: other.unwrap_or(&name).into(), metrics: fonts::metrics(other.unwrap_or(&name)), similar: other.is_some() && !name.trim().is_empty(), carried: other.is_some() && embedded, bold, italic, used: Cell::new(false) });
        self.families.borrow_mut().insert(whole, family.clone());
        family
    }

    fn run_props(&self, s: Src, r: Id, run: &mut Run) {
        let d = s.doc;
        if let Some(v) = num(s, r, "sz") {
            run.size = v / 100.0;
        }
        run.bold = on(s, r, "b").unwrap_or(run.bold);
        run.italic = on(s, r, "i").unwrap_or(run.italic);
        if let Some(u) = d.plain(r, "u") {
            run.underline = u != "none";
        }
        if let Some(v) = d.plain(r, "strike") {
            run.strike = v != "noStrike";
        }
        if let Some(v) = d.plain(r, "cap") {
            run.caps = Some(v.into_owned());
        }
        if let Some(v) = num(s, r, "baseline") {
            run.baseline = v / 100_000.0;
        }
        if let Some(v) = num(s, r, "spc") {
            run.spacing = v / 100.0;
        }
        if let Some(v) = num(s, r, "kern") {
            run.kern = Some(v / 100.0);
        }
        match self.fill(s, r, None, &None) {
            Some(Fill::Solid(c)) => (run.color, run.shade) = (Some(c), None),
            Some(Fill::Gradient { stops, way, .. }) => {
                run.color = stops.first().map(|s| s.1);
                run.shade = Some(Rc::new(gradient_css(&stops, &way)));
            }
            _ => {}
        }
        if let Some(h) = child(d, r, "highlight") {
            run.highlight = self.palette().of(d, h, None);
        }
        if let Some(f) = child(d, r, "latin").and_then(|f| d.plain(f, "typeface")) {
            run.font = self.family(&f);
        }
    }

    fn para_props(&self, s: Src, p: Id, para: &mut Para) {
        let d = s.doc;
        if let Some(v) = d.plain(p, "algn") {
            para.align = v.into_owned();
        }
        para.left = num(s, p, "marL").unwrap_or(para.left);
        para.indent = num(s, p, "indent").unwrap_or(para.indent);
        para.tab = num(s, p, "defTabSz").filter(|v| *v > 0.0).unwrap_or(para.tab);
        for c in d.elements(p) {
            // Percent of a line, or points as negative numbers.
            let space = || {
                let e = d.elements(c).next()?;
                let v = num(s, e, "val")?;
                Some(if d.local(e) == "spcPct" { v / 100_000.0 } else { -v / 100.0 })
            };
            match d.local(c) {
                "lnSpc" => para.line = space().unwrap_or(para.line),
                "spcBef" => para.before = space().unwrap_or(para.before),
                "spcAft" => para.after = space().unwrap_or(para.after),
                "buNone" | "buBlip" => para.bullet = Bullet::None,
                "buChar" => para.bullet = Bullet::Char(d.plain(c, "char").unwrap_or_default().into_owned()),
                "buAutoNum" => {
                    let start = num(s, c, "startAt").unwrap_or(1.0) as usize;
                    para.bullet = Bullet::Number(d.plain(c, "type").unwrap_or_default().into_owned(), start);
                }
                "buClr" => para.bullet_color = self.palette().of(d, c, None),
                "buClrTx" => para.bullet_color = None,
                "buSzPct" => para.bullet_size = num(s, c, "val").unwrap_or(100_000.0) / 100_000.0,
                "buSzTx" => para.bullet_size = 1.0,
                "buFont" => para.bullet_font = d.plain(c, "typeface").map(|f| self.family(&f)),
                "buFontTx" => para.bullet_font = None,
                "tabLst" => {
                    let stop = |t| Some((num(s, t, "pos")?, d.plain(t, "algn").and_then(|a| a.chars().next()).unwrap_or('l')));
                    para.tabs = d.elements(c).filter_map(stop).collect();
                    para.tabs.sort_by(|a, b| a.0.total_cmp(&b.0));
                }
                "defRPr" => self.run_props(s, c, &mut para.run),
                _ => {}
            }
        }
    }

    /// Level `lvl` of a list of styles such as `lstStyle` or `bodyStyle`.
    fn level(&self, s: Src, list: Option<Id>, lvl: usize, para: &mut Para) {
        let Some(list) = list else { return };
        for name in ["defPPr".to_string(), format!("lvl{}pPr", lvl + 1)] {
            if let Some(p) = child(s.doc, list, &name) {
                self.para_props(s, p, para);
            }
        }
    }

    fn defaults(&self) -> Para {
        let run = Run {
            size: 18.0,
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            caps: None,
            baseline: 0.0,
            spacing: 0.0,
            // What PowerPoint has of its own when the deck says nothing.
            kern: if self.main.doc.root().is_some_and(|r| child(self.main.doc, r, "defaultTextStyle").is_some()) { None } else { Some(12.0) },
            color: None,
            highlight: None,
            font: self.family("+mn-lt"),
            shade: None,
        };
        Para {
            align: "l".into(),
            left: 0.0,
            indent: 0.0,
            line: 1.0,
            before: 0.0,
            after: 0.0,
            bullet: Bullet::None,
            bullet_color: None,
            bullet_size: 1.0,
            bullet_font: None,
            tabs: Vec::new(),
            tab: 914_400.0,
            run,
        }
    }

    fn text_box(&self, s: Src<'a>, line: &[(Src<'a>, Id)], body: Id, rect: [f64; 4], p: &Place, base: Option<Color>) -> String {
        // A place the layout does not have takes nothing from the box of the master, unless it says it lost its layout.
        const LOST: u32 = u32::MAX;
        let known = shapes::placeholder(line[0].0.doc, line[0].1).is_some_and(|(_, idx)| idx == LOST);
        let orphan = |s: &Src| !known && line.len() == 2 && !line[0].0.part.contains("/slideLayouts/") && self.master.is_some_and(|m| m.part == s.part);
        let bodies: Vec<(Src, Id)> = line.iter().filter(|(s, _)| !orphan(s)).filter_map(|(s, m)| Some((*s, child(s.doc, *m, "txBody")?))).collect();
        let props: Vec<(Src, Id)> = bodies.iter().filter_map(|(s, b)| Some((*s, child(s.doc, *b, "bodyPr")?))).collect();
        let get = |n: &str| props.iter().find_map(|(s, b)| s.doc.plain(*b, n));
        let inset = |n: &str, d: f64| get(n).and_then(|v| v.parse().ok()).unwrap_or(d);
        let fit = props.iter().find_map(|(s, b)| {
            s.doc.elements(*b).find(|&c| matches!(s.doc.local(c), "normAutofit" | "spAutoFit" | "noAutofit")).map(|c| (*s, c))
        });
        let (scale, less) = match fit {
            Some((s, f)) if s.doc.local(f) == "normAutofit" => {
                (num(s, f, "fontScale").unwrap_or(100_000.0) / 100_000.0, num(s, f, "lnSpcReduction").unwrap_or(0.0) / 100_000.0)
            }
            _ => (1.0, 0.0),
        };
        let kind = shapes::placeholder(line[0].0.doc, line[0].1).map(|p| p.0);
        let edges = on_text(get("spcFirstLastPara").as_deref());
        let paragraphs = self.paragraphs(s, body, edges, |lvl, para| {
            // Titles and bodies take their defaults from the master alone; the
            // rest starts from the ones of the presentation.
            let style = match kind.as_deref() {
                Some("title" | "ctrTitle") => Some("titleStyle"),
                Some("dt" | "ftr" | "sldNum") => Some("otherStyle"),
                Some(_) => Some("bodyStyle"),
                None => None,
            };
            if matches!(style, None | Some("otherStyle")) {
                let main = self.main;
                self.level(main, main.doc.root().and_then(|r| child(main.doc, r, "defaultTextStyle")), lvl, para);
            }
            if let (Some(m), Some(style)) = (self.master, style) {
                self.level(m, m.doc.root().and_then(|r| path(m.doc, r, &["txStyles", style])), lvl, para);
            }
            if base.is_some() {
                para.run.color = base;
            }
            for (s, b) in bodies.iter().rev() {
                self.level(*s, child(s.doc, *b, "lstStyle"), lvl, para);
            }
        });
        if paragraphs.is_empty() {
            return String::new();
        }
        let (mut x, mut y, mut w, mut h) = (rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]);
        let mut turn = get("rot").and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) / 60_000.0;
        match get("vert").as_deref() {
            Some("vert" | "eaVert") => turn += 90.0,
            Some("vert270") => turn += 270.0,
            _ => {}
        }
        if p.flip_v {
            turn += 180.0;
        }
        if (turn / 90.0).round() as i64 % 2 != 0 {
            (x, y) = (x + (w - h) / 2.0, y + (h - w) / 2.0);
            (w, h) = (h, w);
        }
        let anchor = match get("anchor").as_deref() {
            Some("ctr") => "center",
            Some("b") => "flex-end",
            _ => "flex-start",
        };
        let nowrap = if get("wrap").as_deref() == Some("none") { ";white-space:nowrap;--w:pre" } else { "" };
        let center = if on_text(get("anchorCtr").as_deref()) { ";align-items:center" } else { "" };
        let turn = if turn == 0.0 { String::new() } else { format!(";transform:rotate({turn}deg)") };
        let html =
            if nowrap.is_empty() { paragraphs } else { paragraphs.replace(" style=\"--l:", " style=\"white-space:pre;--l:") };
        let how = fit.map_or("none", |(s, f)| match s.doc.local(f) {
            "normAutofit" => "text",
            "spAutoFit" => "shape",
            _ => "none",
        });
        let shrunk = match (scale, less) {
            (1.0, 0.0) => String::new(),
            (1.0, r) => format!(";--r:{r}"),
            (k, r) => format!(";--k:{k};--r:{r};--q:1"),
        };
        let columns = get("numCol").and_then(|v| v.parse::<u32>().ok()).unwrap_or(1);
        let html = if columns > 1 {
            let gap = px(inset("spcCol", 0.0));
            format!("<div style=\"flex:1;min-height:0;column-fill:auto;column-count:{columns};column-gap:{gap}px\">{html}</div>")
        } else {
            html
        };
        format!(
            "<div class=\"t{}\" data-fit=\"{how}\" style=\"left:{}px;top:{}px;width:{}px;height:{}px;padding:{}px {}px {}px {}px;justify-content:{anchor}{center}{turn}{shrunk}\">{html}</div>",
            if edges { " e1" } else { "" }, px(x), px(y), px(w), px(h),
            px(inset("tIns", 45_720.0)), px(inset("rIns", 91_440.0)), px(inset("bIns", 45_720.0)), px(inset("lIns", 91_440.0))
        )
    }

    /// `edges`: the space before the first paragraph counts.
    fn paragraphs(&self, s: Src, body: Id, edges: bool, base: impl Fn(usize, &mut Para)) -> String {
        let d = s.doc;
        let mut out = String::new();
        let mut any = false;
        let mut counts: Vec<(usize, String, usize)> = Vec::new();
        for (i, p) in d.elements(body).filter(|&p| d.local(p) == "p").enumerate() {
            let ppr = child(d, p, "pPr");
            let lvl = ppr.and_then(|p| num(s, p, "lvl")).unwrap_or(0.0) as usize;
            let mut para = self.defaults();
            base(lvl, &mut para);
            if let Some(ppr) = ppr {
                self.para_props(s, ppr, &mut para);
            }
            let mut pieces: Vec<Piece> = Vec::new();
            // Of the text of a link, for the bullet before it.
            let mut beside: Option<Color> = None;
            // Without text at the end, the line after the last break is as tall as what would be written there.
            let end = || {
                let mut run = para.run.clone();
                if let Some(e) = child(d, p, "endParaRPr") {
                    self.run_props(s, e, &mut run);
                }
                run
            };
            for r in d.elements(p) {
                let text = match d.local(r) {
                    "r" => child(d, r, "t").map(|t| d.text_of(t).into_owned()).unwrap_or_default(),
                    "fld" if d.plain(r, "type").is_some_and(|t| t == "slidenum") => self.number.to_string(),
                    "fld" => child(d, r, "t").map(|t| d.text_of(t).into_owned()).unwrap_or_default(),
                    "br" => "\n".into(),
                    _ => continue,
                };
                if text.is_empty() {
                    continue;
                }
                let mut run = para.run.clone();
                let mut plain = None;
                let mut link = String::new();
                if let Some(rpr) = child(d, r, "rPr") {
                    self.run_props(s, rpr, &mut run);
                    if let Some(click) = child(d, rpr, "hlinkClick") {
                        link = self.link(s, click);
                        run.underline = path(d, rpr, &["uFill", "noFill"]).is_none();
                        // Some keep the color of the text.
                        let own = d.descendants(click).any(|e| d.is_element(e) && d.local(e) == "hlinkClr" && d.plain(e, "val").as_deref() == Some("tx"));
                        plain = Some(run.color);
                        if !own {
                            run.color = self.palette().style_link().or(run.color);
                        }
                    }
                }
                if !text.trim().is_empty() {
                    any = true;
                    run.font.used.set(true);
                }
                // A break adds nothing to the height of a line with text.
                if text == "\n" {
                    if let Some(before) = pieces.last().filter(|p| !p.text.ends_with('\n')) {
                        run = before.run.clone();
                    }
                }
                if pieces.is_empty() {
                    beside = plain.flatten();
                }
                pieces.push(Piece { run, text, link });
            }
            let small = pieces.iter().map(|p| p.run.size).fold(f64::INFINITY, f64::min);
            let empty = pieces.is_empty();
            let first = pieces.first().map_or_else(end, |p| p.run.clone());
            // The browser gives no line to a break at the end.
            if pieces.last().is_some_and(|p| p.text.ends_with('\n')) {
                pieces.push(Piece { run: end(), text: "\u{200b}".into(), link: String::new() });
            }
            let small = small.min(pieces.last().map_or(small, |p| p.run.size));
            counts.retain(|c| c.0 < lvl || (c.0 == lvl && matches!(&para.bullet, Bullet::Number(k, _) if *k == c.1)));
            let mark = match &para.bullet {
                Bullet::Char(c) => Some(c.clone()),
                Bullet::Number(kind, start) => {
                    let n = match counts.iter_mut().find(|c| c.0 == lvl) {
                        Some(c) => {
                            c.2 += usize::from(!empty);
                            c.2
                        }
                        None => {
                            counts.push((lvl, kind.clone(), *start));
                            *start
                        }
                    };
                    Some(number(kind, n))
                }
                Bullet::None => None,
            };
            let mut bullet = String::new();
            if let Some(mark) = mark.filter(|_| !empty) {
                let mut run = first.clone();
                run.size *= para.bullet_size;
                run.color = para.bullet_color.or(beside).or(run.color);
                run.underline = false;
                run.font = para.bullet_font.clone().filter(|_| matches!(para.bullet, Bullet::Char(_))).unwrap_or(run.font);
                run.shade = None;
                bullet = format!(
                    "<span class=\"b\" contenteditable=\"false\" style=\"min-width:{}px;{}\">{}</span>",
                    px((-para.indent).max(0.0)),
                    run_css(&run),
                    escape_text(&mark)
                );
            }
            // The paragraph takes the smallest size, or its larger letters would push every line apart.
            let ratio = if empty { 1.0 } else { first.size / small };
            let mut own = first.clone();
            own.size /= ratio;
            // These would reach every run.
            (own.shade, own.highlight, own.underline, own.strike) = (None, None, false, false);
            // A percent is of the letters, also when they shrink. Points stay.
            let gap = |v: f64| if v >= 0.0 { format!("{:.3}em", v * 1.2 * ratio) } else { format!("{:.3}px", -v * 4.0 / 3.0) };
            let before = if i == 0 && !edges { "0".into() } else { gap(para.before) };
            let class = match (para.line > 0.0, empty) {
                (true, false) => "p",
                (true, true) => "p e",
                (false, false) => "p x",
                (false, true) => "p x e",
            };
            let align = match para.align.as_str() {
                "ctr" => "center",
                "r" => "right",
                "just" | "dist" => "justify",
                _ => "left",
            };
            let mut spans = lay_out(&pieces, &para, !bullet.is_empty());
            // Spaces at the end do not count for where the line goes.
            if matches!(align, "center" | "right") {
                if let Some(text) = spans.strip_suffix("</span>").filter(|t| t.ends_with(' ')) {
                    let kept = text.trim_end_matches(' ').len();
                    if !text[..kept].ends_with('>') {
                        spans = format!("{}<span class=\"z\">{}</span></span>", &text[..kept], &text[kept..]);
                    }
                }
            }
            let Metrics { ascent, descent, .. } = first.font.metrics;
            out.push_str(&format!(
                "<div class=\"{class}\" style=\"--l:{:.4};--a:{:.3};--b:{:.3};{}margin:{before} 0 {} {}px;text-indent:{}px;text-align:{align};{}\">{bullet}{spans}{}</div>",
                para.line.abs(), (ascent - descent) / 2.0, 1.2 * ascent / (ascent + descent), if ratio == 1.0 { String::new() } else { format!("--f:{ratio:.4};") }, gap(para.after), px(para.left), px(para.indent), run_css(&own), if empty { "\u{200b}" } else { "" }
            ));
        }
        if any {
            out
        } else {
            String::new()
        }
    }

    // Tables.

    fn table(&self, s: Src<'a>, tbl: Id) -> String {
        let d = s.doc;
        let pr = child(d, tbl, "tblPr");
        let has = |n: &str| pr.and_then(|p| on(s, p, n)).unwrap_or(false);
        let style = pr.and_then(|p| child(d, p, "tableStyleId")).map(|i| d.text_of(i).into_owned());
        let style = self.tables.iter().find_map(|&t| {
            let root = t.doc.root()?;
            let found = t.doc.elements(root).find(|&e| t.doc.plain(e, "styleId").map(|v| v.into_owned()) == style)?;
            Some((t, found))
        });
        let cols: Vec<f64> = child(d, tbl, "tblGrid").map(|g| d.elements(g).filter_map(|c| num(s, c, "w")).collect()).unwrap_or_default();
        let rows: Vec<Id> = d.elements(tbl).filter(|&r| d.local(r) == "tr").collect();
        let mut out = format!("<table style=\"left:0;top:0;width:{}px\"><colgroup>", px(cols.iter().sum()));
        cols.iter().for_each(|w| out.push_str(&format!("<col style=\"width:{}px\">", px(*w))));
        out.push_str("</colgroup>");
        // Lines after each cell and under it. Those before it and over it are of its neighbors.
        let mut after: HashMap<(usize, usize), [Option<Line>; 2]> = HashMap::new();
        for (ri, &row) in rows.iter().enumerate() {
            out.push_str(&format!("<tr style=\"height:{}px\">", px(num(s, row, "h").unwrap_or(0.0))));
            for (ci, tc) in d.elements(row).filter(|&c| d.local(c) == "tc").enumerate() {
                if on(s, tc, "hMerge") == Some(true) || on(s, tc, "vMerge") == Some(true) {
                    continue;
                }
                let span = |n| num(s, tc, n).unwrap_or(1.0) as usize;
                let (cs, rs) = (span("gridSpan"), span("rowSpan"));
                let (top, left) = (ri == 0, ci == 0);
                let (bottom, right) = (ri + rs >= rows.len(), ci + cs >= cols.len());
                // From the most specific region of the style to the whole table.
                let regions_at = |ri: usize, ci: usize, bottom: bool, right: bool| -> Vec<&'static str> {
                    let band = |i: usize, first: bool| (i - usize::from(first && i > 0)).is_multiple_of(2);
                    [
                        (has("firstRow") && ri == 0, "firstRow"),
                        (has("lastRow") && bottom, "lastRow"),
                        (has("firstCol") && ci == 0, "firstCol"),
                        (has("lastCol") && right, "lastCol"),
                        (has("bandRow"), if band(ri, has("firstRow")) { "band1H" } else { "band2H" }),
                        (has("bandCol"), if band(ci, has("firstCol")) { "band1V" } else { "band2V" }),
                        (true, "wholeTbl"),
                    ]
                    .into_iter()
                    .filter_map(|(is, name)| is.then_some(name))
                    .collect()
                };
                let regions = regions_at(ri, ci, bottom, right);
                let under = regions_at(ri + rs, ci, ri + rs + 1 >= rows.len(), right);
                let next = regions_at(ri, ci + cs, bottom, ci + cs + 1 >= cols.len());
                let region = |n: &str| style.and_then(|(t, st)| Some((t, child(t.doc, st, n)?)));
                let tcpr = child(d, tc, "tcPr");
                let fill = tcpr.and_then(|p| self.fill(s, p, None, &None)).or_else(|| {
                    regions.iter().find_map(|n| {
                        let (t, r) = region(n)?;
                        let st = child(t.doc, r, "tcStyle")?;
                        match child(t.doc, st, "fillRef") {
                            Some(f) => self.theme_fill(t, f),
                            None => self.fill(t, child(t.doc, st, "fill")?, None, &None),
                        }
                    })
                });
                let mut css = match &fill {
                    Some(Fill::Solid(c)) => format!("background:{};", c.css()),
                    Some(Fill::Gradient { stops, way, .. }) => {
                        format!("background:{};", gradient_css(stops, way))
                    }
                    Some(Fill::Image { href, .. }) => format!("background:url({href}) 0 0/100% 100%;"),
                    _ => String::new(),
                };
                let line_of = |own: &str, edge: bool, name: &str, inside: &str| -> Option<Line> {
                    let mut line = Line::default();
                    if let Some(ln) = tcpr.and_then(|p| child(d, p, own)) {
                        self.line(s, ln, None, &mut line);
                        return Some(line);
                    }
                    // The region on the other side also has a say, as with the line over the row of totals.
                    let (beyond, facing) = if edge { (&regions, name) } else if name == "bottom" { (&under, "top") } else { (&next, "left") };
                    const ORDER: [&str; 9] = ["firstRow", "lastRow", "firstCol", "lastCol", "band1H", "band2H", "band1V", "band2V", "wholeTbl"];
                    let (t, b) = ORDER.iter().find_map(|n| {
                        let (t, r) = region(n)?;
                        let borders = path(t.doc, r, &["tcStyle", "tcBdr"])?;
                        let own = regions.contains(n).then(|| child(t.doc, borders, if edge || *n != "wholeTbl" { name } else { inside })).flatten();
                        Some((t, own.or_else(|| child(t.doc, borders, facing).filter(|_| *n != "wholeTbl" && beyond.contains(n)))?))
                    })?;
                    if let Some(ln) = child(t.doc, b, "ln") {
                        self.line(t, ln, None, &mut line);
                    } else if let Some(r) = child(t.doc, b, "lnRef") {
                        line = self.theme_line(t, r).unwrap_or_default();
                    }
                    Some(line)
                };
                let lines = [
                    if left { line_of("lnL", true, "left", "insideV") } else { after.get(&(ri, ci - 1)).and_then(|l| l[0].clone()) },
                    line_of("lnR", right, "right", "insideV"),
                    if top { line_of("lnT", true, "top", "insideH") } else { after.get(&(ri - 1, ci)).and_then(|l| l[1].clone()) },
                    line_of("lnB", bottom, "bottom", "insideH"),
                ];
                for r in ri..ri + rs.max(1) {
                    for c in ci..ci + cs.max(1) {
                        after.insert((r, c), [lines[1].clone(), lines[3].clone()]);
                    }
                }
                let mut wide = [0.0; 4];
                for ((side, line), wide) in ["left", "right", "top", "bottom"].into_iter().zip(&lines).zip(&mut wide) {
                    if let Some(Line { fill: Some(Fill::Solid(c)), width, dash, double, .. }) = line {
                        // The browser draws whole pixels, and puts them between the cells.
                        *wide = (width.unwrap_or(12_700.0) / PX).max(1.0).floor() * PX;
                        let kind = match dash.first() {
                            // Two thirds of it are lines. Thinner than three pixels there is no room between them.
                            None if *double && *wide >= 3.0 * PX => "double",
                            None => "solid",
                            Some(n) if *n <= 1.0 => "dotted",
                            _ => "dashed",
                        };
                        css.push_str(&format!("border-{side}:{}px {kind} {};", px(*wide), c.css()));
                    }
                }
                // In PowerPoint lines take no room, so the margins give theirs.
                let ins = |n: &str, v: f64, line: f64| tcpr.and_then(|p| num(s, p, n)).unwrap_or(v) - line / 2.0;
                let (mt, mr) = (ins("marT", 45_720.0, wide[2]), ins("marR", 91_440.0, wide[1]));
                let (mb, ml) = (ins("marB", 45_720.0, wide[3]), ins("marL", 91_440.0, wide[0]));
                css.push_str(&format!("padding:{}px {}px {}px {}px;", px(mt.max(0.0)), px(mr.max(0.0)), px(mb.max(0.0)), px(ml.max(0.0))));
                let short = mt.min(0.0) + mb.min(0.0);
                css.push_str(match tcpr.and_then(|p| d.plain(p, "anchor")).as_deref() {
                    Some("ctr") => "vertical-align:middle",
                    Some("b") => "vertical-align:bottom",
                    _ => "vertical-align:top",
                });
                let text = child(d, tc, "txBody").map(|b| {
                    self.paragraphs(s, b, false, |lvl, para| {
                        let main = self.main;
                        self.level(main, main.doc.root().and_then(|r| child(main.doc, r, "defaultTextStyle")), lvl, para);
                        for n in regions.iter().rev() {
                            let Some((t, st)) = region(n).and_then(|(t, r)| Some((t, child(t.doc, r, "tcTxStyle")?))) else { continue };
                            para.run.bold = on(t, st, "b").unwrap_or(para.run.bold);
                            para.run.italic = on(t, st, "i").unwrap_or(para.run.italic);
                            para.run.color = self.palette().of(t.doc, st, None).or(para.run.color);
                        }
                        self.level(s, child(d, b, "lstStyle"), lvl, para);
                    })
                });
                let text = text.unwrap_or_default();
                let text = if short < 0.0 { format!("<div style=\"display:flow-root\">{text}</div><div style=\"margin-top:{}px\"></div>", px(short)) } else { text };
                out.push_str(&format!("<td colspan=\"{cs}\" rowspan=\"{rs}\" style=\"{css}\">{text}</td>"));
            }
            out.push_str("</tr>");
        }
        out + "</table>"
    }
}

fn on_text(v: Option<&str>) -> bool {
    matches!(v, Some("1" | "true"))
}

fn gradient_css(stops: &[(f64, Color)], way: &Way) -> String {
    let list: Vec<_> = stops.iter().map(|(p, c)| format!("{} {:.1}%", c.css(), p * 100.0)).collect();
    match way {
        Way::Line { angle, .. } => format!("linear-gradient({}deg,{})", angle.unwrap_or(0.0) + 90.0, list.join(",")),
        _ => format!("radial-gradient({})", list.join(",")),
    }
}

/// The spans of a paragraph. The browser counts tab stops from where the paragraph begins and knows none of its own,
/// so what is before a tab goes in a box that ends at the stop.
fn lay_out(pieces: &[Piece], para: &Para, bullet: bool) -> String {
    let span = |p: &Piece, text: &str| format!("<span{} style=\"{}\">{}</span>", p.link, run_css(&p.run), escape_text(text));
    if !pieces.iter().any(|p| p.text.contains('\t')) {
        return pieces.iter().map(|p| span(p, &p.text)).collect();
    }
    let edge = para.left;
    let begin = if bullet { edge.max(edge + para.indent) } else { edge + para.indent };
    let (mut out, mut open) = (String::new(), String::new());
    // Where the box began, and about where its text ends.
    let (mut from, mut at) = (begin, begin);
    for (i, p) in pieces.iter().enumerate() {
        let wide = |text: &str| if text.is_empty() { 0.0 } else { fonts::width(text, &p.run.font.name, p.run.bold || p.run.font.bold, p.run.italic || p.run.font.italic) } * p.run.size * 12_700.0 + p.run.spacing * 12_700.0 * text.chars().count() as f64;
        let mut parts = p.text.split_inclusive(['\t', '\n']).peekable();
        while let Some(part) = parts.next() {
            at += wide(part.trim_end_matches(['\t', '\n']));
            open.push_str(&span(p, part));
            if part.ends_with('\n') {
                out.push_str(&std::mem::take(&mut open));
                (from, at) = (edge, edge);
            } else if part.ends_with('\t') && (parts.clone().any(|t| !t.trim().is_empty()) || pieces[i + 1..].iter().any(|p| !p.text.trim().is_empty())) {
                let own = para.tabs.iter().copied().find(|(place, _)| *place > at + 1.0);
                // The left edge of the text is a stop for its first line.
                let hang = (edge > at + 1.0).then_some((edge, 'l'));
                let usual = || (((at + 1.0) / para.tab).floor() + 1.0) * para.tab;
                let (mut stop, side) = match (own, hang) {
                    (Some(o), Some(h)) => if o.0 < h.0 { o } else { h },
                    (one, other) => one.or(other).unwrap_or_else(|| (usual(), 'l')),
                };
                if side != 'l' {
                    // What comes after, until the next tab, ends at the stop or is around it.
                    let rest: String = parts.peek().iter().map(|t| t.to_string()).chain(pieces[i + 1..].iter().map(|p| p.text.clone())).collect();
                    let next = wide(rest.split(['\t', '\n']).next().unwrap_or_default());
                    stop = (stop - if side == 'c' { next / 2.0 } else { next }).max(at);
                }
                // What is about as long as a line has to break where the line ends.
                const LONG: f64 = 500.0 * 12_700.0;
                let least = if at - from > LONG { format!("min({}px,100%)", px(stop - from)) } else { format!("{}px", px(stop - from)) };
                out.push_str(&format!("<span class=\"w\" style=\"min-width:{least}\">{}</span>", std::mem::take(&mut open)));
                (from, at) = (stop, stop);
            }
        }
    }
    out + &open
}

fn run_css(r: &Run) -> String {
    let small = r.baseline != 0.0;
    let size = r.size * if small { 2.0 / 3.0 } else { 1.0 };
    let mut css = format!("font-family:{};--z:{size:.4};", r.font.css);
    css.push_str(if r.bold || r.font.bold { "font-weight:700;" } else { "font-weight:400;" });
    if r.italic || r.font.italic {
        css.push_str("font-style:italic;");
    }
    match (r.underline, r.strike) {
        (true, true) => css.push_str("text-decoration:underline line-through;"),
        (true, false) => css.push_str("text-decoration:underline;"),
        (false, true) => css.push_str("text-decoration:line-through;"),
        _ => {}
    }
    match r.caps.as_deref() {
        Some("all") => css.push_str("text-transform:uppercase;"),
        Some("small") => css.push_str("font-variant-caps:small-caps;"),
        _ => {}
    }
    if small {
        css.push_str(&format!("vertical-align:{:.3}em;", r.baseline * 1.5));
    }
    if r.spacing != 0.0 {
        css.push_str(&format!("letter-spacing:{:.2}px;", r.spacing * 4.0 / 3.0));
    }
    if r.font.carried || r.kern.is_none_or(|from| from == 0.0 || from > r.size) {
        css.push_str("font-kerning:none;");
    }
    if let Some(shade) = &r.shade {
        css.push_str(&format!("background:{shade};background-clip:text;color:transparent;"));
        return css;
    }
    if let Some(c) = r.color {
        css.push_str(&format!("color:{};", c.css()));
    }
    if let Some(c) = r.highlight {
        css.push_str(&format!("background:{};", c.css()));
    }
    css
}

fn number(kind: &str, n: usize) -> String {
    let letters = || {
        let c = char::from(b'a' + ((n.max(1) - 1) % 26) as u8);
        c.to_string().repeat((n.max(1) - 1) / 26 + 1)
    };
    let roman = || {
        let mut n = n;
        let mut out = String::new();
        for (v, s) in [(100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] {
            while n >= v {
                out.push_str(s);
                n -= v;
            }
        }
        out
    };
    let text = match kind {
        k if k.starts_with("alphaLc") => letters(),
        k if k.starts_with("alphaUc") => letters().to_uppercase(),
        k if k.starts_with("romanLc") => roman(),
        k if k.starts_with("romanUc") => roman().to_uppercase(),
        _ => n.to_string(),
    };
    match kind {
        k if k.ends_with("ParenBoth") => format!("({text})"),
        k if k.ends_with("ParenR") => format!("{text})"),
        k if k.ends_with("Period") => format!("{text}."),
        _ => text,
    }
}
