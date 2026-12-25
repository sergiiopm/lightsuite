//! The simplest drawing of a slide that can be put next to PowerPoint's own: its background, the shapes of its
//! master, its layout and its own, and its tables. `crates/drawing` draws what is not only of presentations.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;

use drawing::canvas::{num, on};
use drawing::color::Palette;
use drawing::paint::{px, Fill, Line, PX};
use drawing::text::{gradient_css, Para};
use drawing::{fonts, geometry, metafile, Canvas, Host, Src};

use crate::deck::{child, parse, path, Deck};
use crate::error::Result;
use crate::ns::Ns;
use crate::package::{resolve_target, Rel};
use crate::shapes::{self, placeholder, Place, Space};
use crate::xml::{escape_attr, escape_text, Doc, Id};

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
    /// Kinds of the charts and other objects shown as an empty box, one for each. Also `layout`, `theme`, `picture` and `linked`,
    /// which are not in the file.
    pub objects: Vec<String>,
}

/// What a slide gives to its shapes.
pub(crate) struct Slide<'a> {
    deck: &'a Deck,
    /// The slide, its layout and its master.
    pub(crate) srcs: Vec<Src<'a>>,
    pub(crate) main: Src<'a>,
    /// Table styles: those of the file, and those it only names.
    tables: [Src<'a>; 2],
    number: usize,
    size: (f64, f64),
    back: RefCell<Fill>,
    /// Prefix of the addresses of pictures. Without it they are files next to the page.
    base: Option<&'a str>,
    /// Drawing the slide itself, and not what it takes from its layout and master.
    own: Cell<bool>,
    /// Parts of the pictures, with their file names.
    media: RefCell<Vec<(String, String)>>,
    /// Shapes drawn with each id, to name the ones that repeat it.
    seen: RefCell<HashMap<u32, usize>>,
    /// Kinds of the pictures that are not in the file.
    gone: RefCell<Vec<String>>,
}

impl Deck {
    /// A slide as a page of its own.
    pub fn render(&self, index: usize) -> Result<Rendered> {
        let (section, media, _) = self.draw(index, None)?;
        let lower = section.to_lowercase();
        let used = |rule: &str| rule.split('\'').nth(1).is_some_and(|name| lower.contains(&format!("'{name}'")));
        let faces = fonts::local_faces() + &fonts::office_faces(|_, file| fonts::file_address(file));
        let faces: String = faces.split_inclusive('}').filter(|rule| used(rule)).collect();
        let html = format!("<!doctype html><meta charset=\"utf-8\"><title>Slide {}</title><style>{faces}body{{margin:0}}{STYLE}</style>\n{section}\n", index + 1);
        let media = media.into_iter().filter_map(|(part, name)| Some((name, metafile::drawable(self.bytes(&part).ok()??, String::new()).0))).collect();
        Ok(Rendered { html, media })
    }

    /// A slide as a `section`, to be styled with [`STYLE`]. Pictures are at `base` and the name of their part.
    pub fn section(&self, index: usize, base: &str) -> Result<String> {
        Ok(self.draw(index, Some(base))?.0)
    }

    pub fn lacks(&self, index: usize) -> Result<Lacks> {
        Ok(self.draw(index, Some(""))?.2)
    }

    /// Everything a slide takes its look from, for who draws it or asks about it.
    pub(crate) fn with_slide<T>(&self, index: usize, base: Option<&str>, work: impl for<'s> FnOnce(&'s Slide<'s>, Canvas<'s>) -> Result<T>) -> Result<T> {
        let slide = self.slides()?.into_iter().nth(index).ok_or(crate::Error::Invalid("no such slide".into()))?;
        let parts = self.chain(&slide);
        let texts = self.chain_texts(&parts)?;
        let docs = parts.iter().zip(&texts).map(|(p, t)| parse(p, t)).collect::<Result<Vec<_>>>()?;
        if docs[0].root().and_then(|r| path(&docs[0], r, &["cSld", "spTree"])).is_none() {
            return Err(crate::Error::Invalid("a slide without shapes".into()));
        }
        let srcs: Vec<Src> = docs.iter().zip(&parts).map(|(doc, part)| Src { doc, part }).collect();
        let theme_part = parts.last().and_then(|p| self.related(p, "theme")).unwrap_or_default();
        let read = |part: &str| if self.sound(part) { self.text(part) } else { Ok("<none/>".into()) };
        let theme_text = if self.sound(&theme_part) { self.text(&theme_part)? } else { crate::template::theme() };
        let theme = parse(&theme_part, &theme_text)?;
        let main_text = self.text(&self.main)?;
        let main = parse(&self.main, &main_text)?;
        let tables_part = self.related(&self.main, "tableStyles").unwrap_or_default();
        let tables_text = read(&tables_part)?;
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
        let slide = Slide {
            deck: self,
            srcs,
            main: Src { doc: &main, part: &self.main },
            tables: [Src { doc: &tables, part: &tables_part }, Src { doc: &known, part: "" }],
            number: index + 1,
            size: (w, h),
            back: RefCell::new(Fill::None),
            base,
            own: Cell::new(false),
            media: RefCell::default(),
            seen: RefCell::default(),
            gone: RefCell::default(),
        };
        // Several slides can be on one page.
        let mut canvas = Canvas::new(&slide, Src { doc: &theme, part: &theme_part }, Palette::new(&theme, &maps), format!("i{}", index + 1));
        canvas.embedded = embedded(&main);
        // What PowerPoint has of its own when the deck says nothing.
        canvas.kern = if main.root().is_some_and(|r| child(&main, r, "defaultTextStyle").is_some()) { None } else { Some(12.0) };
        work(&slide, canvas)
    }

    /// The drawing, the parts of its pictures with their file names, and what it does not show as it is.
    fn draw(&self, index: usize, base: Option<&str>) -> Result<(String, Vec<(String, String)>, Lacks)> {
        self.with_slide(index, base, |slide, canvas| {
            let (w, h) = slide.size;
            let mut body = String::new();
            let back = slide.background(&canvas);
            if !matches!(back, Fill::None) {
                let whole = geometry::preset("rect", w, h, None);
                body.extend(whole.map(|o| canvas.draw(&o, &back, &Line::default(), w, h, "")));
            }
            slide.back.replace(back);
            let shows = |s: &Src| !s.doc.root().and_then(|r| s.doc.plain(r, "showMasterSp")).is_some_and(|v| v == "0" || v == "false");
            let shapes = |s: &Src, body: &mut String| {
                if let Some(tree) = s.doc.root().and_then(|r| path(s.doc, r, &["cSld", "spTree"])) {
                    canvas.tree(*s, tree, Space::PAGE, &None, body);
                }
            };
            let layout = slide.srcs.get(1);
            if shows(&slide.srcs[0]) {
                if let Some(m) = slide.srcs.get(2).filter(|_| layout.is_none_or(shows)) {
                    shapes(m, &mut body);
                }
                if let Some(l) = layout {
                    shapes(l, &mut body);
                }
            }
            slide.own.set(true);
            shapes(&slide.srcs[0], &mut body);
            let section = format!("<section style=\"width:{}px;height:{}px\">{body}</section>", px(w), px(h));
            let lacks = canvas.lacks();
            // What is missing in the file itself goes first.
            let mut objects = Vec::new();
            let (layout, master) = (slide.srcs[1].part, slide.srcs[2].part);
            if !self.sound(layout) || self.related(layout, "slideMaster").is_none_or(|m| !self.sound(&m)) {
                objects.push("layout".into());
            } else if !self.related(master, "theme").is_some_and(|t| self.sound(&t)) {
                objects.push("theme".into());
            }
            objects.extend(slide.gone.take());
            objects.extend(lacks.objects);
            Ok((section, slide.media.take(), Lacks { fonts: lacks.fonts, objects }))
        })
    }
}

/// How a slide is drawn. The page uses the same text, so what is measured there is what is drawn here.
pub const STYLE: &str = concat!(include_str!("../../drawing/assets/objects.css"), include_str!("../assets/slide.css"));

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

/// Fonts that travel in the file, which nobody reads yet.
fn embedded(main: &Doc) -> Vec<String> {
    let list = main.root().and_then(|r| child(main, r, "embeddedFontLst"));
    let name = |f| Some(main.plain(child(main, f, "font")?, "typeface")?.to_lowercase());
    list.map(|l| main.elements(l).filter_map(name).collect()).unwrap_or_default()
}

/// Regions of a table style that a cell is in, from the most specific one to the whole table.
pub(crate) fn regions(s: Src, tbl: Id, [row, column]: [usize; 2], bottom: bool, right: bool) -> Vec<&'static str> {
    let pr = child(s.doc, tbl, "tblPr");
    let has = |n: &str| pr.and_then(|p| on(s, p, n)).unwrap_or(false);
    let band = |i: usize, first: bool| (i - usize::from(first && i > 0)).is_multiple_of(2);
    [
        (has("firstRow") && row == 0, "firstRow"),
        (has("lastRow") && bottom, "lastRow"),
        (has("firstCol") && column == 0, "firstCol"),
        (has("lastCol") && right, "lastCol"),
        (has("bandRow"), if band(row, has("firstRow")) { "band1H" } else { "band2H" }),
        (has("bandCol"), if band(column, has("firstCol")) { "band1V" } else { "band2V" }),
        (true, "wholeTbl"),
    ]
    .into_iter()
    .filter_map(|(is, name)| is.then_some(name))
    .collect()
}

impl Slide<'_> {
    /// The background of a slide: its own, or the one of its layout or master.
    fn background(&self, canvas: &Canvas) -> Fill {
        for s in &self.srcs {
            let Some(bg) = s.doc.root().and_then(|r| path(s.doc, r, &["cSld", "bg"])) else { continue };
            return match child(s.doc, bg, "bgRef") {
                Some(r) => canvas.theme_fill(*s, r),
                None => child(s.doc, bg, "bgPr").and_then(|p| canvas.fill(*s, p, None, &None)),
            }
            .unwrap_or(Fill::None);
        }
        Fill::None
    }

    /// What a picture has instead of its image: nothing, or one that is out of the file.
    fn without_picture(&self, s: Src, shape: Id) -> Option<&'static str> {
        let blip = path(s.doc, shape, &["blipFill", "blip"]).filter(|_| s.doc.local(shape) == "pic")?;
        let nv = child(s.doc, shape, "nvPicPr").and_then(|n| child(s.doc, n, "cNvPr"));
        if nv.and_then(|n| on(s, n, "hidden")) == Some(true) {
            return None;
        }
        let there = |rel: &str| self.deck.rels(s.part).iter().any(|r| r.id == rel && !r.external && self.deck.exists(&resolve_target(s.part, &r.target)));
        match s.doc.attr(blip, Ns::R, "embed") {
            Some(rel) => (!there(&rel)).then_some("picture"),
            None => s.doc.attr(blip, Ns::R, "link").map(|_| "linked"),
        }
    }

    /// The name of an empty place, for who edits. [`STYLE`] hides it, so it is not on the slide.
    fn hint(&self, line: &[(Src, Id)]) -> String {
        let (s, n) = line[0];
        let Some((kind, _)) = placeholder(s.doc, n) else { return String::new() };
        let written = child(s.doc, n, "txBody").is_some_and(|b| !crate::text::plain(s.doc, b).trim().is_empty());
        if written || matches!(kind.as_str(), "dt" | "ftr" | "sldNum") {
            return String::new();
        }
        let text = line.get(1).and_then(|(s, m)| child(s.doc, *m, "txBody").map(|b| crate::text::plain(s.doc, b))).unwrap_or_default();
        let first = text.lines().next().unwrap_or_default();
        format!("<div class=\"hint\" data-kind=\"{}\">{}</div>", escape_attr(&kind), escape_text(first))
    }

    /// The style that a table names, of the file or of every Office.
    pub(crate) fn table_style(&self, s: Src, tbl: Id) -> Option<(Src<'_>, Id)> {
        let id = path(s.doc, tbl, &["tblPr", "tableStyleId"]).map(|i| s.doc.text_of(i).into_owned());
        self.tables.iter().find_map(|&t| {
            let root = t.doc.root()?;
            let found = t.doc.elements(root).find(|&e| t.doc.plain(e, "styleId").map(|v| v.into_owned()) == id)?;
            Some((t, found))
        })
    }

    fn draw_table(&self, canvas: &Canvas, s: Src, tbl: Id) -> String {
        let d = s.doc;
        let style = self.table_style(s, tbl);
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
                let regions_at = |ri: usize, ci: usize, bottom: bool, right: bool| regions(s, tbl, [ri, ci], bottom, right);
                let regions = regions_at(ri, ci, bottom, right);
                let under = regions_at(ri + rs, ci, ri + rs + 1 >= rows.len(), right);
                let next = regions_at(ri, ci + cs, bottom, ci + cs + 1 >= cols.len());
                let region = |n: &str| style.and_then(|(t, st)| Some((t, child(t.doc, st, n)?)));
                let tcpr = child(d, tc, "tcPr");
                let fill = tcpr.and_then(|p| canvas.fill(s, p, None, &None)).or_else(|| {
                    regions.iter().find_map(|n| {
                        let (t, r) = region(n)?;
                        let st = child(t.doc, r, "tcStyle")?;
                        match child(t.doc, st, "fillRef") {
                            Some(f) => canvas.theme_fill(t, f),
                            None => canvas.fill(t, child(t.doc, st, "fill")?, None, &None),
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
                        canvas.line(s, ln, None, &mut line);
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
                        canvas.line(t, ln, None, &mut line);
                    } else if let Some(r) = child(t.doc, b, "lnRef") {
                        line = canvas.theme_line(t, r).unwrap_or_default();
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
                    canvas.paragraphs(s, b, false, |lvl, para| {
                        let main = self.main;
                        canvas.level(main, main.doc.root().and_then(|r| child(main.doc, r, "defaultTextStyle")), lvl, para);
                        for n in regions.iter().rev() {
                            let Some((t, st)) = region(n).and_then(|(t, r)| Some((t, child(t.doc, r, "tcTxStyle")?))) else { continue };
                            para.run.bold = on(t, st, "b").unwrap_or(para.run.bold);
                            para.run.italic = on(t, st, "i").unwrap_or(para.run.italic);
                            para.run.color = canvas.palette().of(t.doc, st, None).or(para.run.color);
                        }
                        canvas.level(s, child(d, b, "lstStyle"), lvl, para);
                    })
                });
                let text = text.unwrap_or_default();
                let text = if short < 0.0 { format!("<div style=\"display:flow-root\">{text}</div><div style=\"margin-top:{}px\"></div>", px(short)) } else { text };
                out.push_str(&format!("<td data-cell=\"{ri},{ci}\" colspan=\"{cs}\" rowspan=\"{rs}\" style=\"{css}\">{text}</td>"));
            }
            out.push_str("</tr>");
        }
        out + "</table>"
    }
}

impl Host for Slide<'_> {
    fn text(&self, part: &str) -> Result<String> {
        self.deck.text(part)
    }

    fn rels(&self, part: &str) -> Vec<Rel> {
        self.deck.rels(part)
    }

    fn picture(&self, part: &str) -> Option<String> {
        if let Some(base) = self.base {
            return Some(format!("{base}{part}"));
        }
        let name = part.rsplit('/').next()?.to_string();
        let mut media = self.media.borrow_mut();
        if !media.iter().any(|(p, _)| p == part) {
            media.push((part.into(), name.clone()));
        }
        Some(format!("media/{name}"))
    }

    /// An address, or `#` and the number of a slide.
    fn link(&self, part: &str, rel: &str, action: Option<&str>) -> Option<String> {
        self.deck.links(part).ok()?.address(rel, action)
    }

    fn field(&self, kind: &str) -> Option<String> {
        match kind {
            "slidenum" => Some(self.number.to_string()),
            "datetime1" | "datetimeFigureOut" => crate::footers::short_date(&self.deck.language(), self.deck.today?),
            _ => None,
        }
    }

    /// Placeholders take what they do not say from the ones of the layout and the master.
    fn above<'s>(&'s self, s: Src<'s>, shape: Id) -> Vec<(Src<'s>, Id)> {
        if s.part != self.srcs[0].part {
            return Vec::new();
        }
        let docs: Vec<&Doc> = self.srcs.iter().map(|s| s.doc).collect();
        shapes::lineage(&docs, shape).into_iter().skip(1).map(|(i, m)| (self.srcs[i], m)).collect()
    }

    /// The slide has its own copy of the placeholders it uses.
    fn skips(&self, s: Src, shape: Id) -> bool {
        self.srcs[1..].iter().any(|m| m.part == s.part) && placeholder(s.doc, shape).is_some()
    }

    /// The name of a shape of the slide, see `ShapeKey`.
    fn name(&self, s: Src, shape: Id) -> String {
        if !self.own.get() {
            return String::new();
        }
        let id = shapes::shape_id(s.doc, shape).unwrap_or(0);
        let mut seen = self.seen.borrow_mut();
        let nth = seen.entry(id).or_default();
        *nth += 1;
        let lacks = self.without_picture(s, shape).map(|kind| {
            self.gone.borrow_mut().push(kind.into());
            format!(" data-lacks=\"{kind}\"")
        });
        format!(" data-id=\"{id}\" data-nth=\"{}\"{}", *nth - 1, lacks.unwrap_or_default())
    }

    fn behind(&self, p: &Place) -> Fill {
        let (w, h) = self.size;
        let mut fill = self.back.borrow().clone();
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

    fn over(&self, line: &[(Src, Id)]) -> String {
        let (s, n) = line[0];
        if self.own.get() && s.doc.local(n) == "sp" { self.hint(line) } else { String::new() }
    }

    fn table(&self, canvas: &Canvas, line: &[(Src, Id)], table: Id) -> Option<String> {
        let html = self.draw_table(canvas, line[0].0, table);
        // The table of our composition is measured in the room its layout gives it.
        Some(match line.get(1).filter(|_| placeholder(line[0].0.doc, line[0].1).is_some_and(|p| p.1 == crate::template::TABLE)) {
            Some((s, m)) => {
                let room = shapes::xfrm(s.doc, *m).and_then(|x| shapes::read_place(s.doc, x, Space::PAGE)).map_or(0.0, |p| p.h);
                html.replacen("<table", &format!("<table data-room=\"{}\"", px(room)), 1)
            }
            None => html,
        })
    }

    fn text_look(&self, canvas: &Canvas, line: &[(Src, Id)], lvl: usize, para: &mut Para) {
        // Titles and bodies take their defaults from the master alone; the
        // rest starts from the ones of the presentation.
        let style = match placeholder(line[0].0.doc, line[0].1).as_ref().map(|p| p.0.as_str()) {
            Some("title" | "ctrTitle") => Some("titleStyle"),
            Some("dt" | "ftr" | "sldNum") => Some("otherStyle"),
            Some(_) => Some("bodyStyle"),
            None => None,
        };
        if matches!(style, None | Some("otherStyle")) {
            let main = self.main;
            canvas.level(main, main.doc.root().and_then(|r| child(main.doc, r, "defaultTextStyle")), lvl, para);
        }
        if let (Some(m), Some(style)) = (self.srcs.get(2), style) {
            canvas.level(*m, m.doc.root().and_then(|r| path(m.doc, r, &["txStyles", style])), lvl, para);
        }
    }

    /// A place the layout does not have takes nothing from the box of the master, unless it says it lost its layout.
    fn gives_text(&self, line: &[(Src, Id)], nth: usize) -> bool {
        const LOST: u32 = u32::MAX;
        let (s, n) = line[0];
        line.len() != 2
            || s.part.contains("/slideLayouts/")
            || self.srcs.get(2).is_none_or(|m| m.part != line[nth].0.part)
            || placeholder(s.doc, n).is_some_and(|(_, idx)| idx == LOST)
    }
}
