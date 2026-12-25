//! Text of shapes, as HTML that the page lays out with [`crate::STYLE`].

use std::cell::Cell;
use std::rc::Rc;

use crate::canvas::{num, on, Canvas, Src};
use crate::color::Color;
use crate::dom::{child, path};
use crate::fonts::{self, Metrics};
use crate::paint::{px, Fill, Way};
use crate::place::Place;
use crate::xml::{escape_text, Id};

#[derive(Clone)]
pub struct Run {
    pub size: f64,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub caps: Option<String>,
    pub baseline: f64,
    pub spacing: f64,
    /// From which size its letters come closer when their shapes allow it. Without one, or with zero, never.
    pub kern: Option<f64>,
    pub color: Option<Color>,
    pub highlight: Option<Color>,
    /// What it has behind, for the text that is black or white as it is best read.
    pub ground: Option<Color>,
    pub font: Rc<Family>,
    /// Colors along the text, instead of one.
    pub shade: Option<Rc<String>>,
    /// Whatever else is said of it, as CSS.
    pub more: String,
}

pub struct Family {
    /// As the page writes it.
    pub css: String,
    /// The one that is drawn.
    pub name: String,
    pub metrics: Metrics,
    /// It is not the one that was asked for, because this PC does not have it.
    pub similar: bool,
    /// The deck says it carries it. PowerPoint then draws its letters without bringing them closer.
    pub carried: bool,
    /// Its name says so, whatever the text says.
    pub bold: bool,
    pub italic: bool,
    /// Some text has it.
    pub used: Cell<bool>,
}

/// A bit of a paragraph with its look. A line break is `\n`.
pub(crate) struct Piece {
    pub run: Run,
    pub text: String,
    pub link: String,
    /// HTML to put instead of the text.
    pub whole: Option<String>,
}

#[derive(Clone)]
pub enum Bullet {
    None,
    Char(String),
    Number(String, usize),
}

#[derive(Clone)]
pub struct Para {
    pub align: String,
    pub left: f64,
    pub indent: f64,
    /// Percent when positive, points when negative.
    pub line: f64,
    pub before: f64,
    pub after: f64,
    pub bullet: Bullet,
    pub bullet_color: Option<Color>,
    pub bullet_size: f64,
    pub bullet_font: Option<Rc<Family>>,
    /// Tab stops of its own: place and side.
    pub tabs: Vec<(f64, char)>,
    /// How far apart the usual ones are.
    pub tab: f64,
    pub run: Run,
}

impl Canvas<'_> {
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
    pub(crate) fn family(&self, name: &str) -> Rc<Family> {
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

    pub fn run_props(&self, s: Src, r: Id, run: &mut Run) {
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

    pub fn para_props(&self, s: Src, p: Id, para: &mut Para) {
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
    pub fn level(&self, s: Src, list: Option<Id>, lvl: usize, para: &mut Para) {
        let Some(list) = list else { return };
        for name in ["defPPr".to_string(), format!("lvl{}pPr", lvl + 1)] {
            if let Some(p) = child(s.doc, list, &name) {
                self.para_props(s, p, para);
            }
        }
    }

    pub fn defaults(&self) -> Para {
        let run = Run {
            size: 18.0,
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            caps: None,
            baseline: 0.0,
            spacing: 0.0,
            kern: self.kern,
            color: None,
            highlight: None,
            ground: None,
            font: self.family("+mn-lt"),
            shade: None,
            more: String::new(),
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

    pub(crate) fn text_box(&self, line: &[(Src, Id)], body: Id, rect: [f64; 4], p: &Place, base: Option<Color>) -> String {
        let s = line[0].0;
        let gives = |i: &usize| self.host.gives_text(line, *i);
        let bodies: Vec<(Src, Id)> = (0..line.len()).filter(gives).filter_map(|i| Some((line[i].0, child(line[i].0.doc, line[i].1, "txBody")?))).collect();
        let props: Vec<(Src, Id)> = bodies.iter().filter_map(|(s, b)| Some((*s, child(s.doc, *b, "bodyPr")?))).collect();
        let get = |n: &str| props.iter().find_map(|(s, b)| s.doc.plain(*b, n).map(|v| v.into_owned()));
        let fit = props.iter().find_map(|(s, b)| {
            s.doc.elements(*b).find(|&c| matches!(s.doc.local(c), "normAutofit" | "spAutoFit" | "noAutofit")).map(|c| (*s, c))
        });
        let (scale, less) = match fit {
            Some((s, f)) if s.doc.local(f) == "normAutofit" => {
                (num(s, f, "fontScale").unwrap_or(100_000.0) / 100_000.0, num(s, f, "lnSpcReduction").unwrap_or(0.0) / 100_000.0)
            }
            _ => (1.0, 0.0),
        };
        let edges = on_text(get("spcFirstLastPara").as_deref());
        let html = self.paragraphs(s, body, edges, |lvl, para| {
            self.host.text_look(self, line, lvl, para);
            if base.is_some() {
                para.run.color = base;
            }
            for (s, b) in bodies.iter().rev() {
                self.level(*s, child(s.doc, *b, "lstStyle"), lvl, para);
            }
        });
        if html.is_empty() {
            return String::new();
        }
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
        text_area(html, &get, edges, (how, &shrunk), rect, p)
    }

    /// `edges`: the space before the first paragraph counts.
    pub fn paragraphs(&self, s: Src, body: Id, edges: bool, base: impl Fn(usize, &mut Para)) -> String {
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
                    "fld" => {
                        let own = d.plain(r, "type").and_then(|t| self.host.field(&t));
                        own.or_else(|| child(d, r, "t").map(|t| d.text_of(t).into_owned())).unwrap_or_default()
                    }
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
                pieces.push(Piece { run, text, link, whole: None });
            }
            let small = pieces.iter().map(|p| p.run.size).fold(f64::INFINITY, f64::min);
            let empty = pieces.is_empty();
            let first = pieces.first().map_or_else(end, |p| p.run.clone());
            // The browser gives no line to a break at the end.
            if pieces.last().is_some_and(|p| p.text.ends_with('\n')) {
                pieces.push(Piece { run: end(), text: "\u{200b}".into(), link: String::new(), whole: None });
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
}

fn on_text(v: Option<&str>) -> bool {
    matches!(v, Some("1" | "true"))
}

/// The box of a text inside its shape. `get`: attributes of `bodyPr`; `fit`: what happens when it does not fit, and the
/// CSS of what already happened.
pub(crate) fn text_area(html: String, get: &dyn Fn(&str) -> Option<String>, edges: bool, (how, shrunk): (&str, &str), rect: [f64; 4], p: &Place) -> String {
    let inset = |n: &str, d: f64| get(n).and_then(|v| v.parse().ok()).unwrap_or(d);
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
    let mut pads = [inset("tIns", 45_720.0), inset("rIns", 91_440.0), inset("bIns", 45_720.0), inset("lIns", 91_440.0)];
    if (turn / 90.0).round() as i64 % 2 != 0 {
        (x, y) = (x + (w - h) / 2.0, y + (h - w) / 2.0);
        (w, h) = (h, w);
        // The margins are those of the shape, whichever way its text runs.
        match get("vert").as_deref() {
            Some("vert270") => pads.rotate_right(1),
            Some("vert" | "eaVert") => pads.rotate_left(1),
            _ => {}
        }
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
        if nowrap.is_empty() { html } else { html.replace(" style=\"--l:", " style=\"white-space:pre;--l:") };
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
        px(pads[0]), px(pads[1]), px(pads[2]), px(pads[3])
    )
}

pub fn gradient_css(stops: &[(f64, Color)], way: &Way) -> String {
    let list: Vec<_> = stops.iter().map(|(p, c)| format!("{} {:.1}%", c.css(), p * 100.0)).collect();
    match way {
        Way::Line { angle, .. } => format!("linear-gradient({}deg,{})", angle.unwrap_or(0.0) + 90.0, list.join(",")),
        _ => format!("radial-gradient({})", list.join(",")),
    }
}

/// The spans of a paragraph. The browser counts tab stops from where the paragraph begins and knows none of its own,
/// so what is before a tab goes in a box that ends at the stop.
pub(crate) fn lay_out(pieces: &[Piece], para: &Para, bullet: bool) -> String {
    let span = |p: &Piece, text: &str| match &p.whole {
        Some(html) => html.clone(),
        None => format!("<span{} style=\"{}\">{}</span>", p.link, run_css(&p.run), escape_text(text)),
    };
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

pub(crate) fn run_css(r: &Run) -> String {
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
    css.push_str(&r.more);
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

pub(crate) fn number(kind: &str, n: usize) -> String {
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
