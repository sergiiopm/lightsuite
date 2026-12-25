//! The text that Word writes inside a shape: paragraphs with the styles of the document, lists and tables.

use std::collections::HashMap;

use super::{drawn, Page};
use crate::canvas::{Canvas, Src};
use crate::color::Color;
use crate::dom::{child, path};
use crate::ns::Ns;
use crate::paint::{px, PX};
use crate::text::{lay_out, number, run_css, Para, Piece, Run};
use crate::xml::{escape_attr, escape_text, Id};

/// EMU in a twentieth of a point.
pub(super) const TWIP: f64 = 635.0;
/// A chain of styles longer than this goes in circles.
const MOST_STYLES: usize = 12;
/// Tables in the cells of tables.
const DEEPEST: usize = 8;

pub(super) struct Words<'c, 'p, 'a> {
    pub page: &'c Page<'p>,
    pub canvas: &'c Canvas<'a>,
    /// The color of the text of the shape, for what has none.
    pub base: Option<Color>,
    /// What the text is over.
    pub ground: Option<Color>,
    /// EMU that a line can take out of the room of the text before it breaks.
    pub slack: f64,
}

/// How the lines of a paragraph are.
#[derive(Clone, Copy)]
enum Lines {
    /// As many times what the letters take.
    Times(f64),
    /// Points.
    Exact(f64),
    Least(f64),
}

#[derive(Clone)]
struct Look {
    para: Para,
    lines: Lines,
    /// Points, with those that Word chooses by itself apart.
    before: f64,
    after: f64,
    right: f64,
    /// Nothing between it and another of its style.
    joined: bool,
    style: String,
    list: Option<(String, usize)>,
    css: String,
    ground: Option<Color>,
}

type Counts = HashMap<String, Vec<usize>>;

/// A field that is open.
struct Field {
    instruction: String,
    /// How its beginning looks, for a field without a result.
    run: Run,
    /// The first piece of its result. None while it is still its instruction.
    result: Option<usize>,
}

/// The fields that whoever shows the drawing can bring up to date, in capitals.
const LIVE: [&str; 27] = [
    "PAGE", "NUMPAGES", "SECTIONPAGES", "SECTION", "DATE", "TIME", "STYLEREF", "FILENAME", "AUTHOR", "TITLE", "SUBJECT", "KEYWORDS", "COMMENTS", "LASTSAVEDBY",
    "CREATEDATE", "SAVEDATE", "PRINTDATE", "DOCPROPERTY", "INFO", "NUMCHARS", "NUMWORDS", "REVNUM", "FILESIZE", "EDITTIME", "TEMPLATE", "USERNAME", "USERINITIALS",
];

/// Puts the result of a field, from the piece `from`, in one element that says its instruction.
fn mark_field(instruction: &str, from: usize, run: &Run, out: &mut Vec<Piece>) {
    let instruction = instruction.split_whitespace().collect::<Vec<_>>().join(" ");
    let name = instruction.split(' ').next().unwrap_or_default().to_uppercase();
    let result = out.get(from..).unwrap_or_default();
    if !LIVE.contains(&name.as_str()) || result.iter().any(|p| p.whole.is_some()) {
        return;
    }
    // One element cannot be cut by a tab.
    let text = result.iter().map(|p| p.text.replace(['\t', '\n'], " ")).collect();
    let mut one = Piece { run: result.first().map_or(run, |p| &p.run).clone(), text, link: String::new(), whole: None };
    one.link = format!(" data-field=\"{}\"", escape_attr(&instruction));
    out.truncate(from);
    out.push(one);
}

impl Words<'_, '_, '_> {
    pub fn story(&self, s: Src, body: Id) -> String {
        self.blocks(s, body, &mut Counts::new(), 0, self.ground)
    }

    fn blocks(&self, s: Src, body: Id, counts: &mut Counts, depth: usize, ground: Option<Color>) -> String {
        let d = s.doc;
        let mut blocks = Vec::new();
        unwrap(s, body, &mut blocks);
        let looks: Vec<Option<Look>> = blocks.iter().map(|&b| (d.local(b) == "p").then(|| self.look(s, b))).collect();
        let mut out = String::new();
        // What the paragraph before leaves under it. The larger of both spaces is the one that counts.
        let mut left = 0.0;
        for (i, (&b, look)) in blocks.iter().zip(&looks).enumerate() {
            match look {
                Some(look) => {
                    let near = |j: Option<usize>| j.and_then(|j| looks.get(j)?.as_ref()).filter(|o| o.style == look.style);
                    let mut look = look.clone();
                    look.ground = look.ground.or(ground);
                    if look.joined && near(i.checked_sub(1)).is_some() {
                        look.before = 0.0;
                    }
                    if look.joined && near(Some(i + 1)).is_some() {
                        look.after = 0.0;
                    }
                    look.before = (look.before - left).max(0.0);
                    left = look.after;
                    self.paragraph(s, b, look, counts, &mut out);
                }
                None => {
                    left = 0.0;
                    if depth < DEEPEST {
                        self.table(s, b, counts, depth, ground, &mut out);
                    }
                }
            }
        }
        out
    }

    // Styles.

    fn style<'d>(&'d self, id: &str) -> Option<(Src<'d>, Id)> {
        let doc = (self.page.styles)()?;
        let found = doc.elements(doc.root()?).find(|&e| doc.local(e) == "style" && doc.wattr(e, "styleId").as_deref() == Some(id))?;
        Some((Src { doc, part: "" }, found))
    }

    fn usual(&self, kind: &str) -> Option<String> {
        let doc = (self.page.styles)()?;
        let is = |e: &Id| doc.local(*e) == "style" && doc.wattr(*e, "type").as_deref() == Some(kind) && matches!(doc.wattr(*e, "default").as_deref(), Some("1" | "true"));
        doc.elements(doc.root()?).find(is).and_then(|e| doc.wattr(e, "styleId")).map(|v| v.into_owned())
    }

    /// A style and those it is based on, from the farthest.
    fn chain<'d>(&'d self, id: Option<String>) -> Vec<(Src<'d>, Id)> {
        let mut out = Vec::new();
        let mut next = id;
        while let Some((s, e)) = next.and_then(|id| self.style(&id)).filter(|_| out.len() < MOST_STYLES) {
            out.push((s, e));
            next = child(s.doc, e, "basedOn").and_then(|b| s.doc.val(b)).map(|v| v.into_owned());
        }
        out.reverse();
        out
    }

    fn look(&self, s: Src, p: Id) -> Look {
        let d = s.doc;
        let mut para = self.canvas.defaults();
        para.run.size = 10.0;
        para.run.font = self.canvas.family("Times New Roman");
        para.run.color = self.base;
        para.run.kern = None;
        para.tab = self.page.tab;
        let mut look =
            Look { para, lines: Lines::Times(1.0), before: 0.0, after: 0.0, right: 0.0, joined: false, style: String::new(), list: None, css: String::new(), ground: None };
        let defaults = (self.page.styles)().and_then(|d| Some((d, child(d, d.root()?, "docDefaults")?)));
        if let Some((styles, defaults)) = defaults {
            let own = Src { doc: styles, part: "" };
            if let Some(r) = path(styles, defaults, &["rPrDefault", "rPr"]) {
                self.run(own, r, &mut look.para.run);
            }
            if let Some(p) = path(styles, defaults, &["pPrDefault", "pPr"]) {
                self.para(own, p, &mut look);
            }
        }
        let ppr = child(d, p, "pPr");
        let id = ppr.and_then(|p| child(d, p, "pStyle")).and_then(|e| d.val(e)).map(|v| v.into_owned());
        let id = id.filter(|id| self.style(id).is_some()).or_else(|| self.usual("paragraph"));
        for (s, e) in self.chain(id.clone()) {
            if let Some(r) = child(s.doc, e, "rPr") {
                self.run(s, r, &mut look.para.run);
            }
            if let Some(p) = child(s.doc, e, "pPr") {
                self.para(s, p, &mut look);
            }
        }
        look.style = id.unwrap_or_default();
        if let Some(p) = ppr {
            // Where a list is comes before what the paragraph says of itself.
            let list = child(d, p, "numPr").map(|n| self.list_of(s, n, &look));
            if let Some(list) = list {
                look.list = list;
            }
            self.indent_of_list(&mut look);
            self.para(s, p, &mut look);
        } else {
            self.indent_of_list(&mut look);
        }
        look
    }

    fn list_of(&self, s: Src, numbers: Id, before: &Look) -> Option<(String, usize)> {
        let of = |n: &str| child(s.doc, numbers, n).and_then(|e| s.doc.val(e)).map(|v| v.into_owned());
        let id = of("numId").or_else(|| before.list.as_ref().map(|l| l.0.clone()))?;
        let level = of("ilvl").and_then(|v| v.parse().ok()).or(before.list.as_ref().map(|l| l.1)).unwrap_or(0);
        (id != "0").then_some((id, level))
    }

    /// The level of a list, what it is called and what replaces its beginning.
    fn level<'d>(&'d self, list: &(String, usize)) -> Option<(Src<'d>, Id, String, Option<usize>)> {
        let doc = (self.page.numbering)()?;
        let s = Src { doc, part: "" };
        let root = doc.root()?;
        let of = |kind: &str, attr: &str, id: &str| doc.elements(root).find(|&e| doc.local(e) == kind && doc.wattr(e, attr).as_deref() == Some(id));
        let number = of("num", "numId", &list.0)?;
        let name = doc.val(child(doc, number, "abstractNumId")?)?.into_owned();
        let same = |e: &Id, kind: &str| doc.local(*e) == kind && doc.wattr(*e, "ilvl").and_then(|v| v.parse::<usize>().ok()) == Some(list.1);
        let own = doc.elements(number).find(|e| same(e, "lvlOverride"));
        let start = own.and_then(|o| child(doc, o, "startOverride")).and_then(|e| doc.val(e)?.parse().ok());
        let level = own.and_then(|o| child(doc, o, "lvl")).or_else(|| {
            let levels = of("abstractNum", "abstractNumId", &name)?;
            doc.elements(levels).find(|e| same(e, "lvl"))
        })?;
        Some((s, level, name, start))
    }

    fn indent_of_list(&self, look: &mut Look) {
        let Some((s, level, ..)) = look.list.clone().and_then(|l| self.level(&l)) else { return };
        if let Some(p) = child(s.doc, level, "pPr") {
            self.para(s, p, look);
        }
    }

    fn para(&self, s: Src, p: Id, look: &mut Look) {
        let d = s.doc;
        let twips = |e: Id, n: &str| d.wattr(e, n).and_then(|v| v.parse::<f64>().ok()).map(|v| v * TWIP);
        for e in d.elements(p) {
            let val = d.val(e);
            let yes = !matches!(val.as_deref(), Some("0" | "false" | "off" | "none"));
            match d.local(e) {
                "jc" => look.para.align = val.unwrap_or_default().into_owned(),
                "ind" => {
                    look.para.left = twips(e, "left").or(twips(e, "start")).unwrap_or(look.para.left);
                    look.right = twips(e, "right").or(twips(e, "end")).unwrap_or(look.right);
                    let first = twips(e, "hanging").map(|v| -v).or(twips(e, "firstLine"));
                    look.para.indent = first.unwrap_or(look.para.indent);
                }
                "spacing" => {
                    let auto = |n: &str| matches!(d.wattr(e, n).as_deref(), Some("1" | "true" | "on"));
                    let points = |n: &str| twips(e, n).map(|v| v / 12_700.0);
                    look.before = if auto("beforeAutospacing") { 14.0 } else { points("before").unwrap_or(look.before) };
                    look.after = if auto("afterAutospacing") { 14.0 } else { points("after").unwrap_or(look.after) };
                    let rule = d.wattr(e, "lineRule");
                    if let Some(v) = points("line") {
                        look.lines = match rule.as_deref() {
                            Some("exact") => Lines::Exact(v),
                            Some("atLeast") => Lines::Least(v),
                            _ => Lines::Times(v / 12.0),
                        };
                    }
                }
                "contextualSpacing" => look.joined = yes,
                "numPr" => look.list = self.list_of(s, e, look),
                "tabs" => {
                    for t in d.elements(e) {
                        let Some(at) = twips(t, "pos") else { continue };
                        look.para.tabs.retain(|(place, _)| (place - at).abs() > 1.0);
                        match d.val(t).as_deref() {
                            Some("clear" | "bar") => {}
                            side => look.para.tabs.push((at, match side { Some("center") => 'c', Some("right" | "end" | "decimal") => 'r', _ => 'l' })),
                        }
                    }
                    look.para.tabs.sort_by(|a, b| a.0.total_cmp(&b.0));
                }
                "shd" => {
                    look.ground = fill(s, e).or(look.ground);
                    look.css.push_str(&shade(s, e).map(|c| format!("background:{c};")).unwrap_or_default());
                }
                "pBdr" => {
                    for side in d.elements(e) {
                        if let (name @ ("top" | "bottom" | "left" | "right"), Some(line)) = (d.local(side), border(s, side)) {
                            let space = d.wattr(side, "space").and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) * 4.0 / 3.0;
                            look.css.push_str(&format!("border-{name}:{line};padding-{name}:{space:.1}px;"));
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn run(&self, s: Src, r: Id, run: &mut Run) {
        let d = s.doc;
        for e in d.elements(r) {
            let val = d.val(e);
            let yes = !matches!(val.as_deref(), Some("0" | "false" | "off" | "none"));
            let number = || val.as_deref().and_then(|v| v.parse::<f64>().ok());
            // What came with Word 2010 has other names for the same things.
            if d.ns(e) != Ns::W {
                continue;
            }
            match d.local(e) {
                "rFonts" => {
                    let theme = d.wattr(e, "asciiTheme").or_else(|| d.wattr(e, "hAnsiTheme"));
                    let name = match theme.as_deref() {
                        Some(t) if t.starts_with("major") => Some("+mj-lt".to_string()),
                        Some(_) => Some("+mn-lt".to_string()),
                        None => d.wattr(e, "ascii").or_else(|| d.wattr(e, "hAnsi")).map(|v| v.into_owned()),
                    };
                    if let Some(name) = name {
                        run.font = self.canvas.family(&name);
                    }
                }
                "sz" => run.size = number().map_or(run.size, |v| v / 2.0),
                "b" => run.bold = yes,
                "i" => run.italic = yes,
                "u" => run.underline = val.is_some() && yes,
                "strike" | "dstrike" => run.strike = yes,
                "caps" => run.caps = yes.then(|| "all".into()),
                "smallCaps" => run.caps = yes.then(|| "small".into()),
                "color" => {
                    // The value next to a color of the theme is what it was with the theme it had.
                    let mixed = d.wattr(e, "themeTint").is_some() || d.wattr(e, "themeShade").is_some();
                    let theme = d.wattr(e, "themeColor").and_then(|name| self.canvas.palette().named(theme_name(&name)));
                    let hex = val.as_deref().and_then(Color::hex);
                    run.color = if mixed { hex.or(theme) } else { theme.or(hex) }.or(self.base);
                }
                "highlight" => run.highlight = val.as_deref().and_then(marker),
                "shd" => {
                    run.ground = fill(s, e);
                    run.highlight = run.ground.or(run.highlight);
                }
                "vertAlign" => {
                    run.baseline = match val.as_deref() {
                        Some("superscript") => 0.35,
                        Some("subscript") => -0.14,
                        _ => 0.0,
                    }
                }
                "position" => run.more.push_str(&format!("position:relative;top:{:.2}px;", -number().unwrap_or(0.0) * 2.0 / 3.0)),
                "spacing" => run.spacing = number().map_or(0.0, |v| v / 20.0),
                "kern" => run.kern = number().map(|v| v / 2.0),
                "vanish" => run.more.push_str(if yes { "display:none;" } else { "display:inline;" }),
                _ => {}
            }
        }
    }

    // Paragraphs.

    fn paragraph(&self, s: Src, p: Id, look: Look, counts: &mut Counts, out: &mut String) {
        let d = s.doc;
        let mut mark = look.para.run.clone();
        if let Some(r) = path(d, p, &["pPr", "rPr"]) {
            self.run(s, r, &mut mark);
        }
        let mut pieces = Vec::new();
        self.runs(s, p, &look, &mut Vec::new(), &mut pieces);
        let bullet = self.mark(&look, &mark, counts, pieces.is_empty()).unwrap_or_default();
        let empty = pieces.iter().all(|p| p.text.is_empty() && p.whole.is_none());
        // The browser gives no line to a break at the end.
        if empty || pieces.last().is_some_and(|p| p.text.ends_with('\n')) {
            pieces.push(Piece { run: mark.clone(), text: "\u{200b}".into(), link: String::new(), whole: None });
        }
        for piece in &mut pieces {
            if !piece.text.trim().is_empty() {
                piece.run.font.used.set(true);
            }
            piece.run.more.push_str(&line_css(look.lines, &piece.run));
            seen(&mut piece.run, look.ground);
        }
        let shift = pieces.iter().filter(|p| p.whole.is_none()).map(|p| &p.run).max_by(|a, b| a.size.total_cmp(&b.size)).map_or(0.0, |r| shift(look.lines, r));
        // The line begins as tall as its smallest letters, or they would push it.
        let mut own = pieces.iter().map(|p| &p.run).min_by(|a, b| a.size.total_cmp(&b.size)).unwrap_or(&mark).clone();
        (own.shade, own.highlight, own.underline, own.strike) = (None, None, false, false);
        let align = match look.para.align.as_str() {
            "center" => "center",
            "right" | "end" => "right",
            "both" | "distribute" => "justify",
            _ => "left",
        };
        let (left, right) = match align {
            "center" => (self.slack / 2.0, self.slack / 2.0),
            "right" => (self.slack, 0.0),
            _ => (0.0, self.slack),
        };
        out.push_str(&format!(
            "<div class=\"wp\" style=\"margin:{:.2}px {}px {:.2}px {}px;text-indent:{}px;text-align:{align};top:{shift:.2}px;{}{}\">{bullet}{}</div>",
            look.before * 4.0 / 3.0, px(look.right - right), look.after * 4.0 / 3.0, px(look.para.left - left), px(look.para.indent),
            run_css(&own), look.css, lay_out(&pieces, &look.para, !bullet.is_empty())
        ));
    }

    /// The number or the bullet of a paragraph of a list.
    fn mark(&self, look: &Look, mark: &Run, counts: &mut Counts, empty: bool) -> Option<String> {
        let list = look.list.as_ref()?;
        let (s, level, name, start) = self.level(list)?;
        let d = s.doc;
        let of = |level: Id, n: &str| child(d, level, n).and_then(|e| d.val(e)).map(|v| v.into_owned());
        let first = |level: Id| of(level, "start").and_then(|v| v.parse().ok()).unwrap_or(1);
        let known = counts.entry(name).or_default();
        if known.len() <= list.1 {
            for i in known.len()..=list.1 {
                let first = self.level(&(list.0.clone(), i)).map_or(1, |l| if i == list.1 { start.unwrap_or(first(l.1)) } else { first(l.1) });
                known.push(first - usize::from(i == list.1 && first > 0));
            }
        }
        known.truncate(list.1 + 1);
        if !empty {
            known[list.1] += 1;
        }
        let mut text = of(level, "lvlText").unwrap_or_default();
        for (i, n) in known.iter().enumerate() {
            let kind = self.level(&(list.0.clone(), i)).and_then(|l| of(l.1, "numFmt")).unwrap_or_default();
            let kind = match kind.as_str() {
                "lowerLetter" => "alphaLc",
                "upperLetter" => "alphaUc",
                "lowerRoman" => "romanLc",
                "upperRoman" => "romanUc",
                _ => "",
            };
            text = text.replace(&format!("%{}", i + 1), &number(kind, *n));
        }
        let mut run = mark.clone();
        run.underline = false;
        if let Some(r) = child(d, level, "rPr") {
            self.run(s, r, &mut run);
        }
        run.more.push_str(&line_css(look.lines, &run));
        seen(&mut run, look.ground);
        run.font.used.set(!text.trim().is_empty());
        let wide = if of(level, "suff").as_deref().is_none_or(|s| s == "tab") { (-look.para.indent).max(0.0) } else { 0.0 };
        Some(format!("<span class=\"b\" style=\"min-width:{}px;{}\">{}</span>", px(wide), run_css(&run), escape_text(&text)))
    }

    /// `fields`: those that are open.
    fn runs(&self, s: Src, parent: Id, look: &Look, fields: &mut Vec<Field>, out: &mut Vec<Piece>) {
        let d = s.doc;
        for r in d.elements(parent) {
            match d.local(r) {
                "r" => {}
                "fldSimple" => {
                    let from = out.len();
                    self.runs(s, r, look, fields, out);
                    if !fields.iter().any(|f| f.result.is_none()) {
                        mark_field(&d.wattr(r, "instr").unwrap_or_default(), from, &look.para.run, out);
                    }
                    continue;
                }
                "hyperlink" | "ins" | "smartTag" | "moveTo" | "dir" | "bdo" => {
                    let from = out.len();
                    self.runs(s, r, look, fields, out);
                    let to = d.attr(r, Ns::R, "id").and_then(|id| self.canvas.host.link(s.part, &id, None));
                    if let Some(to) = to {
                        out[from..].iter_mut().for_each(|p| p.link.push_str(&format!(" data-link=\"{}\"", escape_attr(&to))));
                    }
                    continue;
                }
                "sdt" => {
                    if let Some(c) = child(d, r, "sdtContent") {
                        self.runs(s, c, look, fields, out);
                    }
                    continue;
                }
                _ => continue,
            }
            let mut run = look.para.run.clone();
            if let Some(p) = child(d, r, "rPr") {
                let style = child(d, p, "rStyle").and_then(|e| d.val(e)).map(|v| v.into_owned());
                for (s, e) in self.chain(style) {
                    if let Some(r) = child(s.doc, e, "rPr") {
                        self.run(s, r, &mut run);
                    }
                }
                self.run(s, p, &mut run);
            }
            for e in d.elements(r) {
                let mut whole = None;
                let text = match d.local(e) {
                    "fldChar" => {
                        match d.wattr(e, "fldCharType").as_deref() {
                            Some("begin") => fields.push(Field { instruction: String::new(), run: run.clone(), result: None }),
                            // From here it is what is seen.
                            Some("separate") => fields.last_mut().into_iter().for_each(|f| f.result = Some(out.len())),
                            _ => {
                                let done = fields.pop();
                                if let Some(f) = done.filter(|_| !fields.iter().any(|f| f.result.is_none())) {
                                    mark_field(&f.instruction, f.result.unwrap_or(out.len()), &f.run, out);
                                }
                            }
                        }
                        continue;
                    }
                    "instrText" => {
                        if let Some(f) = fields.last_mut().filter(|f| f.result.is_none()) {
                            f.instruction.push_str(&d.text_of(e));
                        }
                        continue;
                    }
                    _ if fields.iter().any(|f| f.result.is_none()) => continue,
                    "t" => d.text_of(e).into_owned(),
                    "tab" | "ptab" => "\t".into(),
                    "br" | "cr" => "\n".into(),
                    "noBreakHyphen" => "\u{2011}".into(),
                    "sym" => {
                        if let Some(font) = d.wattr(e, "font") {
                            run.font = self.canvas.family(&font);
                        }
                        d.wattr(e, "char").and_then(|c| char::from_u32(u32::from_str_radix(&c, 16).ok()?)).map(String::from).unwrap_or_default()
                    }
                    "drawing" | "pict" | "object" | "AlternateContent" => {
                        // The canvas lives as long as the page, and this part of it is shorter.
                        let canvas: &Canvas = self.canvas;
                        let Some((html, w, h)) = inside(canvas, s, e) else { continue };
                        whole = Some(format!("<span class=\"o\" style=\"width:{:.2}px;height:{:.2}px\">{html}</span>", w / PX, h / PX));
                        String::new()
                    }
                    _ => continue,
                };
                if !text.is_empty() || whole.is_some() {
                    out.push(Piece { run: run.clone(), text, link: String::new(), whole });
                }
            }
        }
    }

    // Tables.

    fn table(&self, s: Src, t: Id, counts: &mut Counts, depth: usize, ground: Option<Color>, out: &mut String) {
        let d = s.doc;
        let style = path(d, t, &["tblPr", "tblStyle"]).and_then(|e| d.val(e)).map(|v| v.into_owned()).or_else(|| self.usual("table"));
        let mut holders: Vec<(Src, Id)> = self.chain(style).into_iter().filter_map(|(s, e)| Some((s, child(s.doc, e, "tblPr")?))).collect();
        holders.extend(child(d, t, "tblPr").map(|p| (s, p)));
        let find = |names: &[&str]| holders.iter().rev().find_map(|(s, p)| path(s.doc, *p, names).map(|e| (*s, e)));
        let line = |side: &str| find(&["tblBorders", side]).and_then(|(s, e)| border(s, e));
        let margin = |side: &str, other: &str, usual: f64| find(&["tblCellMar", side]).or_else(|| find(&["tblCellMar", other])).and_then(|(s, e)| s.doc.wattr(e, "w")?.parse::<f64>().ok()).unwrap_or(usual) * TWIP;
        let pad = [margin("top", "top", 0.0), margin("right", "end", 108.0), margin("bottom", "bottom", 0.0), margin("left", "start", 108.0)];
        let twips = |e: Id, n: &str| d.wattr(e, n).and_then(|v| v.parse::<f64>().ok()).map(|v| v * TWIP);
        let cols: Vec<f64> = child(d, t, "tblGrid").map(|g| d.elements(g).filter_map(|c| twips(c, "w")).collect()).unwrap_or_default();
        let mut rows = Vec::new();
        unwrap(s, t, &mut rows);
        rows.retain(|&r| d.local(r) == "tr");
        let left = path(d, t, &["tblPr", "tblInd"]).and_then(|e| twips(e, "w")).unwrap_or(0.0) - if self.page.outdent || depth > 0 { pad[3] } else { 0.0 };
        let place = match path(d, t, &["tblPr", "jc"]).and_then(|e| d.val(e)).as_deref() {
            Some("center") => "margin:0 auto".into(),
            Some("right" | "end") => "margin:0 0 0 auto".into(),
            _ => format!("margin-left:{}px", px(left)),
        };
        out.push_str(&format!("<table class=\"g\" style=\"width:{}px;{place}\"><colgroup>", px(cols.iter().sum())));
        cols.iter().for_each(|w| out.push_str(&format!("<col style=\"width:{}px\">", px(*w))));
        out.push_str("</colgroup>");
        for (ri, &row) in rows.iter().enumerate() {
            let height = path(d, row, &["trPr", "trHeight"]).and_then(|e| twips(e, "val")).unwrap_or(0.0);
            out.push_str(&format!("<tr style=\"height:{}px\">", px(height)));
            let mut cells = Vec::new();
            unwrap(s, row, &mut cells);
            cells.retain(|&c| d.local(c) == "tc");
            let mut at = 0;
            for cell in cells {
                let props = child(d, cell, "tcPr");
                let of = |n: &str| props.and_then(|p| child(d, p, n));
                let span = of("gridSpan").and_then(|e| d.val(e)?.parse().ok()).unwrap_or(1usize);
                let mut css = String::new();
                let edges = [("top", "insideH", ri == 0), ("right", "insideV", at + span >= cols.len()), ("bottom", "insideH", ri + 1 == rows.len()), ("left", "insideV", at == 0)];
                for (side, inner, edge) in edges {
                    let own = of("tcBorders").and_then(|b| child(d, b, side));
                    let line = match own {
                        Some(e) => border(s, e),
                        None => line(if edge { side } else { inner }),
                    };
                    css.push_str(&line.map(|l| format!("border-{side}:{l};")).unwrap_or_default());
                }
                css.push_str(&of("shd").and_then(|e| shade(s, e)).map(|c| format!("background:{c};")).unwrap_or_default());
                css.push_str(match of("vAlign").and_then(|e| d.val(e)).as_deref() {
                    Some("center") => "vertical-align:middle;",
                    Some("bottom") => "vertical-align:bottom;",
                    _ => "vertical-align:top;",
                });
                let inner = self.blocks(s, cell, counts, depth + 1, of("shd").and_then(|e| fill(s, e)).or(ground));
                out.push_str(&format!("<td colspan=\"{span}\" style=\"padding:{}px {}px {}px {}px;{css}\">{inner}</td>", px(pad[0]), px(pad[1]), px(pad[2]), px(pad[3])));
                at += span;
            }
            out.push_str("</tr>");
        }
        out.push_str("</table>");
    }
}

fn inside<'b>(canvas: &'b Canvas<'b>, s: Src<'b>, e: Id) -> Option<(String, f64, f64)> {
    drawn(canvas, s, e)
}

/// What is in `parent`, without the wrappers that are not seen.
fn unwrap(s: Src, parent: Id, out: &mut Vec<Id>) {
    for e in s.doc.elements(parent) {
        match s.doc.local(e) {
            "sdt" => {
                if let Some(c) = child(s.doc, e, "sdtContent") {
                    unwrap(s, c, out);
                }
            }
            "customXml" | "ins" | "moveTo" => unwrap(s, e, out),
            "p" | "tbl" | "tr" | "tc" => out.push(e),
            _ => {}
        }
    }
}

fn line_css(lines: Lines, run: &Run) -> String {
    let m = run.font.metrics;
    let one = m.ascent + m.descent + m.gap;
    match lines {
        Lines::Times(times) => format!("line-height:{:.4};", one * times),
        Lines::Exact(points) => format!("line-height:{:.2}px;", points * 4.0 / 3.0),
        Lines::Least(points) => format!("line-height:{:.2}px;", (one * run.size).max(points) * 4.0 / 3.0),
    }
}

/// How far from the middle of its line Word puts the text, in pixels.
fn shift(lines: Lines, run: &Run) -> f64 {
    let m = run.font.metrics;
    let one = (m.ascent + m.descent + m.gap) * run.size;
    let points = match lines {
        // What is left over goes under the text,
        Lines::Times(times) => -one * (times - 1.0).max(0.0) / 2.0,
        // or over it,
        Lines::Least(points) => (points - one).max(0.0) / 2.0,
        // or the text stands at four fifths.
        Lines::Exact(points) => points * 0.3 - (m.ascent - m.descent) * run.size / 2.0,
    };
    points * 4.0 / 3.0
}

/// As drawings call it.
fn theme_name(name: &str) -> &str {
    match name {
        "text1" => "tx1",
        "text2" => "tx2",
        "background1" => "bg1",
        "background2" => "bg2",
        "dark1" => "dk1",
        "dark2" => "dk2",
        "light1" => "lt1",
        "light2" => "lt2",
        "hyperlink" => "hlink",
        "followedHyperlink" => "folHlink",
        _ => name,
    }
}

fn fill(s: Src, e: Id) -> Option<Color> {
    s.doc.wattr(e, "fill").as_deref().and_then(Color::hex)
}

fn shade(s: Src, e: Id) -> Option<String> {
    fill(s, e).map(|c| c.css())
}

/// Text without a color is black, or white over what is dark. A highlighter does not count.
fn seen(run: &mut Run, ground: Option<Color>) {
    let dark = run.ground.or(ground).is_some_and(Color::is_dark);
    run.color = run.color.or(Some(if dark { Color::WHITE } else { Color::BLACK }));
}

/// A border as CSS. None when it says there is none.
fn border(s: Src, e: Id) -> Option<String> {
    let d = s.doc;
    let kind = match d.val(e)?.as_ref() {
        "nil" | "none" => return None,
        "double" | "triple" => "double",
        "dotted" => "dotted",
        "dashed" | "dashSmallGap" | "dotDash" | "dotDotDash" => "dashed",
        _ => "solid",
    };
    let eighths = d.wattr(e, "sz").and_then(|v| v.parse::<f64>().ok()).unwrap_or(4.0);
    let color = d.wattr(e, "color").as_deref().and_then(Color::hex).map_or("#000".into(), |c| c.css());
    Some(format!("{:.2}px {kind} {color}", (eighths / 6.0).max(1.0)))
}

fn marker(name: &str) -> Option<Color> {
    Color::hex(match name {
        "yellow" => "FFFF00",
        "green" => "00FF00",
        "cyan" => "00FFFF",
        "magenta" => "FF00FF",
        "blue" => "0000FF",
        "red" => "FF0000",
        "darkBlue" => "000080",
        "darkCyan" => "008080",
        "darkGreen" => "008000",
        "darkMagenta" => "800080",
        "darkRed" => "800000",
        "darkYellow" => "808000",
        "darkGray" => "808080",
        "lightGray" => "C0C0C0",
        "black" => "000000",
        "white" => "FFFFFF",
        _ => return None,
    })
}
