//! Charts, as SVG. Where everything goes was measured on what PowerPoint draws and says about its own charts: the
//! margins, the marks of an axis, when labels turn or wrap. Everything here is in points.

use std::collections::HashMap;
use std::rc::Rc;

use crate::canvas::{num, on, Canvas, Src};
use crate::color::{Color, Palette};
use crate::dom::{child, parse, path};
use crate::fonts;
use crate::geometry::{Outline, Piece as Outlined};
use crate::ns::{rel_kind, Ns};
use crate::numbers;
use crate::package::resolve_target;
use crate::paint::{px, Fill, Line};
use crate::place::Place;
use crate::text::Run;
use crate::xml::{escape_attr, escape_text, Doc, Id};

/// Between the edge of a chart and its title or its legend.
const EDGE: f64 = 6.0;
/// Around the plot.
const MARGIN: f64 = 11.0;
/// What the title and the names of the axes take besides their letters.
const TITLE_PAD: f64 = 3.0;
/// Between two rows of a legend.
const ROW_PAD: f64 = 5.87;
/// The key of a line in a legend, with the space at its sides.
const LONG_KEY: f64 = 24.0;
/// Most intervals of an axis when nobody says how many.
const MOST_STEPS: f64 = 10.0;
/// Between what a label is of and its box.
const LABEL_GAP: f64 = 3.0;
const POINT: f64 = 12_700.0;
/// Of a line that says nothing about itself, in EMU.
const THIN: f64 = 9525.0;
const SERIES_LINE: f64 = 28_575.0;

#[derive(Clone, Copy, Default, Debug)]
struct Rect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// Text in lines, each made of runs.
#[derive(Clone, Default)]
struct Words {
    lines: Vec<Vec<(Run, String)>>,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Bar,
    Line,
    Area,
    Pie,
    Doughnut,
    Scatter,
}

struct Series {
    /// Where its color comes from.
    idx: usize,
    name: String,
    cats: Vec<String>,
    /// Of categories that are numbers or dates, and of the horizontal axis of a scatter.
    xs: Vec<Option<f64>>,
    values: Vec<Option<f64>>,
    /// The file has its values, or says that there are none.
    saved: bool,
    code: String,
    /// The format of `xs`.
    across: String,
    fill: Option<Fill>,
    line: Line,
    marker: Option<Marker>,
    points: HashMap<usize, (Option<Fill>, Line, Option<f64>, Option<Marker>)>,
    explosion: f64,
    smooth: bool,
    invert: bool,
    labels: Option<Id>,
    ranges: HashMap<usize, String>,
}

#[derive(Clone)]
struct Marker {
    shape: String,
    size: f64,
    fill: Option<Fill>,
    line: Line,
}

struct Group {
    kind: Kind,
    /// It is in 3D, and drawn flat.
    deep: bool,
    /// Bars that lie down.
    flat: bool,
    stacked: bool,
    percent: bool,
    gap: f64,
    overlap: f64,
    hole: f64,
    first: f64,
    vary: bool,
    labels: Option<Id>,
    series: Vec<Series>,
    axes: Vec<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum Side {
    Next,
    Low,
    High,
    None,
}

struct Axis {
    id: String,
    /// Names or dates, and not values.
    names: bool,
    dates: bool,
    gone: bool,
    min: Option<f64>,
    max: Option<f64>,
    major: Option<f64>,
    log: Option<f64>,
    back: bool,
    code: Option<String>,
    /// What its labels are divided by, and its name when it is written.
    unit_of: (f64, Option<String>),
    marks: [String; 2],
    side: Side,
    grid: Option<Line>,
    small_grid: Option<Line>,
    line: Line,
    run: Run,
    turn: Option<f64>,
    title: Option<Id>,
    /// Where this axis cuts the other one.
    crosses: Crosses,
    middle: bool,
    skip: Option<usize>,
    mark_skip: usize,
    unit: String,
    base: Option<String>,
}

#[derive(Clone, Copy)]
enum Crosses {
    Zero,
    Min,
    Max,
    At(f64),
}

#[derive(Clone, Debug, PartialEq)]
struct Scale {
    min: f64,
    max: f64,
    step: f64,
    log: Option<f64>,
}

/// A drawing being made: what is defined and what is drawn.
#[derive(Default)]
struct Pen {
    defs: String,
    out: String,
}

/// A path as absolute points, for `M`, `L`, `C` and `Z`.
#[derive(Default, Clone)]
struct Shape(Vec<(char, Vec<(f64, f64)>)>);

impl Shape {
    fn rect(r: Rect) -> Shape {
        Shape::line(&[(r.x, r.y), (r.x + r.w, r.y), (r.x + r.w, r.y + r.h), (r.x, r.y + r.h)]).close()
    }
    fn line(points: &[(f64, f64)]) -> Shape {
        Shape(points.iter().enumerate().map(|(i, p)| (if i == 0 { 'M' } else { 'L' }, vec![*p])).collect())
    }
    fn close(mut self) -> Shape {
        self.0.push(('Z', Vec::new()));
        self
    }
    /// Goes on along a circle. Angles in degrees, clockwise from the top.
    fn arc(&mut self, center: (f64, f64), r: f64, from: f64, to: f64, join: char) {
        let at = |a: f64| (center.0 + r * a.to_radians().sin(), center.1 - r * a.to_radians().cos());
        self.0.push((join, vec![at(from)]));
        let n = ((to - from).abs() / 90.0).ceil().max(1.0);
        let step = (to - from) / n;
        let k = 4.0 / 3.0 * (step.to_radians() / 4.0).tan() * r;
        for i in 0..n as usize {
            let (a, b) = (from + step * i as f64, from + step * (i + 1) as f64);
            let ((ax, ay), (bx, by)) = (at(a), at(b));
            let ((asin, acos), (bsin, bcos)) = (a.to_radians().sin_cos(), b.to_radians().sin_cos());
            self.0.push(('C', vec![(ax + k * acos, ay + k * asin), (bx - k * bcos, by - k * bsin), (bx, by)]));
        }
    }
    fn data(&self, from: (f64, f64), scale: f64) -> String {
        let mut d = String::new();
        for (c, points) in &self.0 {
            d.push(*c);
            for (x, y) in points {
                d.push_str(&format!("{} {} ", n((x - from.0) * scale), n((y - from.1) * scale)));
            }
        }
        d
    }
    fn bounds(&self) -> Rect {
        let (mut l, mut t, mut r, mut b) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for (x, y) in self.0.iter().flat_map(|p| &p.1) {
            (l, t, r, b) = (l.min(*x), t.min(*y), r.max(*x), b.max(*y));
        }
        if l > r { Rect::default() } else { Rect { x: l, y: t, w: r - l, h: b - t } }
    }
}

fn n(v: f64) -> String {
    let s = format!("{v:.2}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.into() }
}

/// Height of a line of text.
fn tall(run: &Run) -> f64 {
    (run.font.metrics.ascent + run.font.metrics.descent) * run.size
}

fn upper(run: &Run) -> bool {
    run.caps.as_deref() == Some("all")
}

fn wide(text: &str, run: &Run) -> f64 {
    let upper = upper(run).then(|| text.to_uppercase());
    let text = upper.as_deref().unwrap_or(text);
    if text.is_empty() { 0.0 } else { fonts::width(text, &run.font.name, run.bold || run.font.bold, run.italic || run.font.italic) * run.size + run.spacing * text.chars().count() as f64 }
}

impl Words {
    fn plain(text: &str, run: &Run) -> Words {
        Words { lines: text.split('\n').map(|l| vec![(run.clone(), l.to_string())]).collect() }
    }
    fn width(&self) -> f64 {
        self.lines.iter().map(|l| l.iter().map(|(r, t)| wide(t.trim_end(), r)).sum()).fold(0.0, f64::max)
    }
    fn height(&self) -> f64 {
        self.lines.iter().map(|l| line_height(l)).sum()
    }
    /// The same in more lines, none of them longer than `most` unless a word is.
    fn wrapped(&self, most: f64) -> Words {
        if self.width() <= most {
            return self.clone();
        }
        let mut lines = Vec::new();
        for line in &self.lines {
            let mut now: Vec<(Run, String)> = Vec::new();
            let mut length = 0.0;
            for (run, text) in line {
                for word in text.split_inclusive(' ') {
                    if length > 0.0 && length + wide(word.trim_end(), run) > most {
                        lines.push(std::mem::take(&mut now));
                        length = 0.0;
                    }
                    length += wide(word, run);
                    match now.last_mut() {
                        Some(last) if Rc::ptr_eq(&last.0.font, &run.font) && last.0.size == run.size && last.0.bold == run.bold => last.1.push_str(word),
                        _ => now.push((run.clone(), word.to_string())),
                    }
                }
            }
            lines.push(now);
        }
        Words { lines }
    }
}

fn line_height(line: &[(Run, String)]) -> f64 {
    line.iter().map(|(r, _)| tall(r)).fold(0.0, f64::max)
}

fn text_css(r: &Run) -> String {
    r.font.used.set(true);
    let mut css = format!("font:{}{} {}px {};", if r.italic || r.font.italic { "italic " } else { "" }, if r.bold || r.font.bold { 700 } else { 400 }, n(r.size), r.font.css);
    match (r.underline, r.strike) {
        (true, _) => css.push_str("text-decoration:underline;"),
        (_, true) => css.push_str("text-decoration:line-through;"),
        _ => {}
    }
    if upper(r) {
        css.push_str("text-transform:uppercase;");
    }
    if r.spacing != 0.0 {
        css.push_str(&format!("letter-spacing:{}px;", n(r.spacing)));
    }
    if r.kern.is_none_or(|from| from == 0.0 || from > r.size) {
        css.push_str("font-kerning:none;");
    }
    css.push_str(&format!("fill:{};", r.color.map_or("#000".into(), |c| c.css())));
    css
}

impl Pen {
    /// `at`: where the middle, the left (0) or the right (1) of the top of the text goes. `turn`: degrees around `at`.
    fn text(&mut self, words: &Words, at: (f64, f64), side: f64, turn: f64) {
        if words.lines.iter().flatten().all(|(_, t)| t.trim().is_empty()) {
            return;
        }
        let anchor = ["start", "middle", "end"][(side * 2.0) as usize];
        let turned = if turn == 0.0 { String::new() } else { format!(" transform=\"rotate({} {} {})\"", n(turn), n(at.0), n(at.1)) };
        self.out.push_str(&format!("<g text-anchor=\"{anchor}\"{turned}>"));
        let mut top = at.1;
        for line in &words.lines {
            let up = line.iter().map(|(r, _)| r.font.metrics.ascent * r.size).fold(0.0, f64::max);
            let runs = line.iter().filter(|(_, t)| !t.is_empty());
            let spans: Vec<String> = runs.map(|(r, t)| format!("style=\"{}\">{}", escape_attr(&text_css(r)), escape_text(t))).collect();
            let place = format!("x=\"{}\" y=\"{}\"", n(at.0), n(top + up));
            match spans.as_slice() {
                [] => {}
                [one] => self.out.push_str(&format!("<text {place} {one}</text>")),
                many => {
                    let many: String = many.iter().map(|s| format!("<tspan {s}</tspan>")).collect();
                    self.out.push_str(&format!("<text {place}>{many}</text>"));
                }
            }
            top += line_height(line);
        }
        self.out.push_str("</g>");
    }
}

/// Smallest step of 1, 2 or 5 by a power of ten that is not under `least`.
fn nice(least: f64) -> f64 {
    let power = 10f64.powf(least.log10().floor());
    [1.0, 2.0, 5.0].into_iter().map(|m| m * power).find(|s| *s >= least * (1.0 - 1e-9)).unwrap_or(10.0 * power)
}

/// Ends and step of an axis, as Office chooses them. `room`: how many intervals fit.
fn scale(lo: f64, hi: f64, axis: &Axis, percent: bool, deep: bool, room: f64) -> Scale {
    let (mut lo, mut hi) = if lo > hi { (0.0, 1.0) } else { (lo, hi) };
    if let Some(base) = axis.log.filter(|b| *b > 1.0) {
        let power = |v: f64, up: bool| {
            let p = v.max(1e-12).log(base);
            base.powf(if up { (p - 1e-9).ceil() } else { (p + 1e-9).floor() })
        };
        let min = axis.min.filter(|v| *v > 0.0).unwrap_or_else(|| power(lo.min(1.0).max(1e-12), false));
        let max = axis.max.filter(|v| *v > min).unwrap_or_else(|| power(hi, true).max(min * base));
        return Scale { min, max, step: base, log: Some(base) };
    }
    if lo == 0.0 && hi == 0.0 {
        hi = 1.0;
    }
    let largest = lo.abs().max(hi.abs());
    // All of them far from zero and close to each other.
    let far = (lo > 0.0 || hi < 0.0) && lo != hi && (hi - lo) / largest <= 1.0 / 6.0;
    if percent {
        (lo, hi) = (if lo < 0.0 { -1.0 } else { 0.0 }, if hi > 0.0 { 1.0 } else { 0.0 });
    } else if far {
        let d = hi - lo;
        (lo, hi) = if lo > 0.0 { (lo - d / 2.0, hi + d * 0.05) } else { (lo - d * 0.05, hi + d / 2.0) };
    } else {
        (lo, hi) = (lo.min(0.0), hi.max(0.0));
        // Those in 3D go no further than they have to.
        let pad = if deep { 0.0 } else { (hi - lo) * 0.05 };
        (lo, hi) = (if lo < 0.0 { lo - pad } else { 0.0 }, if hi > 0.0 { hi + pad } else { 0.0 });
    }
    lo = axis.min.unwrap_or(lo);
    hi = axis.max.unwrap_or(hi);
    if hi <= lo {
        if axis.max.is_some() && axis.min.is_none() { lo = hi - 1.0 } else { hi = lo + 1.0 }
    }
    let mut step = axis.major.filter(|s| *s > 0.0).unwrap_or_else(|| nice((hi - lo) / room.clamp(1.0, MOST_STEPS)));
    // A damaged file could ask for millions of lines.
    if (hi - lo) / step > 1000.0 {
        step = nice((hi - lo) / MOST_STEPS);
    }
    let min = axis.min.unwrap_or_else(|| (lo / step + 1e-9).floor() * step);
    let max = axis.max.unwrap_or_else(|| (hi / step - 1e-9).ceil() * step);
    Scale { min, max, step, log: None }
}

impl Scale {
    /// From 0 to 1.
    fn at(&self, v: f64) -> f64 {
        match self.log {
            Some(_) => (v.max(1e-300) / self.min).ln() / (self.max / self.min).ln(),
            None => (v - self.min) / (self.max - self.min),
        }
    }
    fn marks(&self) -> Vec<f64> {
        if let Some(base) = self.log {
            let count = ((self.max / self.min).ln() / base.ln() + 1e-9).floor() as usize;
            return (0..=count.min(100)).map(|i| self.min * base.powi(i as i32)).collect();
        }
        let count = ((self.max - self.min) / self.step + 1e-9).floor() as usize;
        // Without the crumbs of adding tenths.
        let digits = 10f64.powi((12.0 - self.step.log10().floor()).clamp(0.0, 15.0) as i32);
        (0..=count).map(|i| ((self.min + self.step * i as f64) * digits).round() / digits).collect()
    }
    /// The marks between those of the labels.
    fn small(&self) -> Vec<f64> {
        if self.log.is_some() {
            return Vec::new();
        }
        let step = self.step / 5.0;
        self.marks().iter().flat_map(|v| (1..5).map(move |i| v + step * f64::from(i))).filter(|v| *v < self.max).collect()
    }
    /// Where the other axis cuts this one.
    fn cut(&self, c: Crosses) -> f64 {
        match c {
            Crosses::Zero => 0f64.clamp(self.min, self.max),
            Crosses::Min => self.min,
            Crosses::Max => self.max,
            Crosses::At(v) => v.clamp(self.min, self.max),
        }
    }
}

/// The area of a chart with round corners.
fn rounded(r: Rect) -> Shape {
    const BY: f64 = 8.0;
    // How far the handles of a quarter of a circle go.
    let (x, y, by, k) = (r.x, r.y, BY.min(r.w / 2.0).min(r.h / 2.0), 0.4477);
    let (e, f) = (x + r.w, y + r.h);
    let k = by * k;
    Shape(vec![
        ('M', vec![(x + by, y)]),
        ('L', vec![(e - by, y)]),
        ('C', vec![(e - k, y), (e, y + k), (e, y + by)]),
        ('L', vec![(e, f - by)]),
        ('C', vec![(e, f - k), (e - k, f), (e - by, f)]),
        ('L', vec![(x + by, f)]),
        ('C', vec![(x + k, f), (x, f - k), (x, f - by)]),
        ('L', vec![(x, y + by)]),
        ('C', vec![(x, y + k), (x + k, y), (x + by, y)]),
        ('Z', vec![]),
    ])
}

/// A curve through all the points.
fn smooth(points: &[(f64, f64)]) -> Shape {
    let Some(last) = points.len().checked_sub(1).filter(|n| *n > 0) else { return Shape::line(points) };
    let slope = |i: usize| {
        let (a, b, k) = match i {
            0 => (points[0], points[1], 1.0),
            i if i == last => (points[last - 1], points[last], 1.0),
            i => (points[i - 1], points[i + 1], 2.0),
        };
        ((b.0 - a.0) / k, (b.1 - a.1) / k)
    };
    let mut path = Shape(vec![('M', vec![points[0]])]);
    for i in 0..last {
        let (a, b, s, e) = (points[i], points[i + 1], slope(i), slope(i + 1));
        path.0.push(('C', vec![(a.0 + s.0 / 3.0, a.1 + s.1 / 3.0), (b.0 - e.0 / 3.0, b.1 - e.1 / 3.0), b]));
    }
    path
}

/// The color of series or point `i` of `count` when nobody chose it: the accents, and once they run out the same ones
/// from darker to lighter.
fn automatic(palette: &Palette, i: usize, count: usize) -> Option<Color> {
    let mut c = palette.named(&format!("accent{}", i % 6 + 1))?;
    let shift = (i / 6 + 1) as f64 / (count / 6 + 2) as f64 * 1.4 - 0.7;
    if shift.abs() > 1e-9 {
        c.rgb = c.rgb.map(|v| {
            let l = if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
            let l = if shift < 0.0 { l * (1.0 + shift) } else { l * (1.0 - shift) + shift };
            if l <= 0.003_130_8 { l * 12.92 } else { 1.055 * l.powf(1.0 / 2.4) - 0.055 }
        });
    }
    Some(c)
}

fn value(s: Src, id: Id, name: &str) -> Option<f64> {
    child(s.doc, id, name).and_then(|e| num(s, e, "val"))
}
fn word(s: Src, id: Id, name: &str) -> Option<String> {
    child(s.doc, id, name).and_then(|e| s.doc.plain(e, "val")).map(|v| v.into_owned())
}
fn say(d: &Doc, id: Id) -> String {
    d.text_of(id).into_owned()
}
/// An empty element means yes.
fn flag(s: Src, id: Id, name: &str) -> Option<bool> {
    child(s.doc, id, name).map(|e| on(s, e, "val").unwrap_or(true))
}

/// What Office writes in a title without words, for the chart and for an axis.
fn unwritten(language: &str) -> [&'static str; 2] {
    match language.split('-').next().unwrap_or_default() {
        "es" => ["Título del gráfico", "Título del eje"],
        _ => ["Chart Title", "Axis Title"],
    }
}

/// How much a unit of an axis is, and what Office calls it.
fn unit(kind: &str, language: &str) -> (f64, &'static str) {
    let spanish = language.starts_with("es");
    let (by, english, other) = match kind {
        "hundreds" => (1e2, "Hundreds", "Cientos"),
        "thousands" => (1e3, "Thousands", "Millares"),
        "tenThousands" => (1e4, "x 10000", "x 10000"),
        "hundredThousands" => (1e5, "x 100000", "x 100000"),
        "millions" => (1e6, "Millions", "Millones"),
        "tenMillions" => (1e7, "x 10000000", "x 10000000"),
        "hundredMillions" => (1e8, "x 100000000", "x 100000000"),
        "billions" => (1e9, "Billions", "Miles de millones"),
        "trillions" => (1e12, "Trillions", "Billones"),
        _ => (1.0, "", ""),
    };
    (by, if spanish { other } else { english })
}

/// The cache of a reference to the workbook, or what is written in its place.
fn cache(s: Src, holder: Id) -> Option<Id> {
    let d = s.doc;
    let inside = d.elements(holder).find(|&e| d.local(e).ends_with("Ref") || d.local(e).ends_with("Lit"))?;
    if d.local(inside).ends_with("Lit") {
        return Some(inside);
    }
    let cache = d.elements(inside).find(|&e| d.local(e).ends_with("Cache"))?;
    // Categories of several levels: the first one is the closest to the axis.
    Some(child(d, cache, "lvl").unwrap_or(cache))
}

/// Points of a cache, by number. There can be holes.
fn points(s: Src, holder: Option<Id>) -> Vec<Option<String>> {
    /// Far more than what can be told apart in a chart.
    const MOST: usize = 20_000;
    let d = s.doc;
    let Some(cache) = holder.and_then(|h| cache(s, h)) else { return Vec::new() };
    let all: Vec<(usize, String)> = d
        .elements(cache)
        .filter(|&e| d.local(e) == "pt")
        .filter_map(|p| Some((num(s, p, "idx")? as usize, say(d, child(d, p, "v")?))))
        .filter(|(i, _)| *i < MOST)
        .collect();
    let declared = holder.and_then(|h| d.descendants(h).find(|&e| d.is_element(e) && d.local(e) == "ptCount")).and_then(|c| num(s, c, "val")).unwrap_or(0.0) as usize;
    let count = all.iter().map(|p| p.0 + 1).max().unwrap_or(0).max(declared.min(MOST));
    let mut out = vec![None; count];
    for (i, text) in all {
        out[i] = Some(text);
    }
    out
}

fn code_of(s: Src, holder: Option<Id>) -> String {
    let cache = holder.and_then(|h| cache(s, h));
    cache.and_then(|c| child(s.doc, c, "formatCode")).map(|c| say(s.doc, c)).unwrap_or_default()
}

impl<'a> Canvas<'a> {
    /// None when it is of a kind that is not drawn here.
    pub(crate) fn chart(&self, s: Src, data: Id, p: &Place) -> Option<String> {
        let rel = s.doc.attr(child(s.doc, data, "chart")?, Ns::R, "id")?;
        let rels = self.host.rels(s.part);
        let part = resolve_target(s.part, &rels.iter().find(|r| r.id == rel)?.target);
        let text = self.host.text(&part).ok()?;
        let doc = parse(&part, &text).ok()?;
        let own = Src { doc: &doc, part: &part };
        let root = doc.root()?;
        // A chart brought from another deck can carry its colors.
        let theme = self.host.rels(&part).iter().find(|r| rel_kind(&r.rel_type) == "themeOverride").map(|r| resolve_target(&part, &r.target));
        let theme = theme.and_then(|t| Some((self.host.text(&t).ok()?, t)));
        let theme = theme.as_ref().and_then(|(text, part)| parse(part, text).ok());
        let map = child(&doc, root, "clrMapOvr").filter(|&m| doc.plain(m, "bg1").is_some());
        let before = self.palette();
        if theme.is_some() || map.is_some() {
            let map: Vec<(&Doc, Id)> = map.iter().map(|m| (&doc, *m)).collect();
            self.repaint(Rc::new(before.over(theme.as_ref(), &map)));
        }
        if let Some(t) = &theme {
            let font = |list| path(t, t.root()?, &["fontScheme", list, "latin"]).and_then(|f| t.plain(f, "typeface")).map(|f| f.into_owned());
            self.chart_fonts.replace(["majorFont", "minorFont"].map(font));
        }
        let html = self.draw_chart(own, root, p.w / POINT, p.h / POINT);
        self.repaint(before);
        self.chart_fonts.take();
        if html.is_some() {
            self.look_over(own, root);
        }
        html
    }

    fn draw_chart(&self, s: Src, root: Id, w: f64, h: f64) -> Option<String> {
        let d = s.doc;
        let chart = child(d, root, "chart")?;
        let area = child(d, chart, "plotArea")?;
        let mut base = self.defaults().run;
        base.size = 10.0;
        let dark = self.host.framed() && style_of(s).is_some_and(|v| (41.0..=48.0).contains(&(v % 100.0)));
        base.color = self.palette().named(if dark { "bg1" } else { "tx1" });
        self.text_props(s, root, &mut base);
        let kinds: Vec<Id> = d.elements(area).filter(|&e| d.local(e).ends_with("Chart")).collect();
        let mut groups = Vec::new();
        for id in kinds {
            let Some(group) = self.group(s, id) else {
                self.unknown.replace(Some(d.local(id).trim_end_matches("Chart").trim_end_matches("3D").into()));
                return None;
            };
            groups.push(group);
        }
        // The cells of a series without saved values are hidden, and Office does not draw it.
        if groups.iter().flat_map(|g| &g.series).any(|x| x.saved) {
            groups.iter_mut().for_each(|g| g.series.retain(|x| x.saved));
        }
        let count: usize = groups.iter().map(|g| g.series.len()).sum();
        for g in &mut groups {
            self.dress(g, count);
        }
        let axes: Vec<Axis> = d.elements(area).filter(|&e| d.local(e).ends_with("Ax")).map(|e| self.axis(s, e, &base)).collect();

        let mut pen = Pen::default();
        let all = Rect { x: 0.0, y: 0.0, w, h };
        let (mut fill, mut line) = (Fill::None, Line { fill: Some(Fill::None), ..Line::default() });
        if self.host.framed() {
            let solid = |c: Option<Color>| c.map_or(Fill::None, Fill::Solid);
            fill = solid(self.palette().named(if dark { "tx1" } else { "bg1" }));
            line = Line { width: Some(0.75 * POINT), fill: Some(solid(self.palette().tinted("tx1", 0.75))), ..Line::default() };
        }
        let (fill, line) = self.look(s, Some(root), fill, line);
        let around = if self.host.framed() && flag(s, root, "roundedCorners").unwrap_or(false) { rounded(all) } else { Shape::rect(all) };
        self.paint(&mut pen, &around, &fill, &line);

        // What goes around the plot takes its room first.
        let mut free = Rect { x: MARGIN, y: MARGIN, w: w - 2.0 * MARGIN, h: h - 2.0 * MARGIN };
        let title = self.title(s, chart, &base, &groups, w);
        let mut top = EDGE;
        let mut placed_title = None;
        if let Some((words, id)) = title {
            let height = words.height() + TITLE_PAD;
            let at = id.and_then(|t| manual(s, t, w, h));
            let r = Rect { x: (w - words.width()) / 2.0 - TITLE_PAD, y: at.map_or(EDGE, |m| m.1), w: words.width() + 2.0 * TITLE_PAD, h: height };
            placed_title = Some((words, Rect { x: at.map_or(r.x, |m| m.0), ..r }, id));
            if !id.and_then(|t| flag(s, t, "overlay")).unwrap_or(false) {
                top = EDGE + height;
                free.h -= top + MARGIN - free.y;
                free.y = top + MARGIN;
                top += EDGE;
            }
        }
        let legend = child(d, chart, "legend").and_then(|id| self.legend(s, id, &groups, &base, (w, h, top), &mut free));

        if groups.iter().any(|g| matches!(g.kind, Kind::Pie | Kind::Doughnut)) {
            self.pies(s, area, &groups, &base, (w, h), free, &mut pen);
        } else if !groups.is_empty() {
            self.plot(s, area, &groups, &axes, &base, (w, h), free, &mut pen);
        }

        if let Some((words, r, id)) = placed_title {
            if let Some(id) = id {
                let (fill, line) = self.look(s, Some(id), Fill::None, Line { fill: Some(Fill::None), ..Line::default() });
                self.paint(&mut pen, &Shape::rect(r), &fill, &line);
            }
            pen.text(&words, (r.x + r.w / 2.0, r.y + TITLE_PAD / 2.0), 0.5, 0.0);
        }
        if let Some(legend) = legend {
            pen.out.push_str(&legend.defs);
            pen.out.push_str(&legend.out);
        }
        let extra = self.on_top(s, root, w, h);
        Some(format!(
            "<svg class=\"chart\" width=\"{0}\" height=\"{1}\" viewBox=\"0 0 {2} {3}\" style=\"left:0;top:0\"><defs>{4}</defs>{5}</svg>{extra}",
            px(w * POINT), px(h * POINT), n(w), n(h), pen.defs, pen.out
        ))
    }

    /// Shapes and texts that someone drew over the chart.
    fn on_top(&self, s: Src, root: Id, w: f64, h: f64) -> String {
        let mut html = String::new();
        let rel = child(s.doc, root, "userShapes").and_then(|u| s.doc.attr(u, Ns::R, "id"));
        let rels = self.host.rels(s.part);
        let Some(part) = rel.and_then(|id| rels.iter().find(|r| r.id == id).map(|r| resolve_target(s.part, &r.target))) else { return html };
        let Ok(text) = self.host.text(&part) else { return html };
        let Ok(doc) = parse(&part, &text) else { return html };
        let own = Src { doc: &doc, part: &part };
        let Some(root) = doc.root() else { return html };
        for anchor in doc.elements(root) {
            let spot = |name: &str| {
                let e = child(&doc, anchor, name)?;
                let read = |n: &str| child(&doc, e, n).and_then(|v| say(&doc, v).trim().parse::<f64>().ok());
                Some((read("x")? * w * POINT, read("y")? * h * POINT))
            };
            let Some(from) = spot("from") else { continue };
            let size = match (spot("to"), child(&doc, anchor, "ext")) {
                (Some(to), _) => (to.0 - from.0, to.1 - from.1),
                (None, Some(e)) => (num(own, e, "cx").unwrap_or(0.0), num(own, e, "cy").unwrap_or(0.0)),
                _ => continue,
            };
            for shape in doc.elements(anchor).filter(|&e| matches!(doc.local(e), "sp" | "cxnSp" | "pic" | "grpSp")) {
                self.over_chart(own, shape, from, size, &mut html);
            }
        }
        html
    }

    fn text_props(&self, s: Src, holder: Id, run: &mut Run) {
        if let Some(r) = path(s.doc, holder, &["txPr", "p", "pPr", "defRPr"]) {
            self.run_props(s, r, run);
        }
    }

    fn look(&self, s: Src, holder: Option<Id>, fill: Fill, line: Line) -> (Fill, Line) {
        let Some(sp) = holder.and_then(|h| child(s.doc, h, "spPr")) else { return (fill, line) };
        let mut line = line;
        if let Some(ln) = child(s.doc, sp, "ln") {
            self.line(s, ln, None, &mut line);
        }
        (self.fill(s, sp, None, &None).unwrap_or(fill), line)
    }

    fn paint(&self, pen: &mut Pen, shape: &Shape, fill: &Fill, line: &Line) {
        let solid = |f: &Fill| match f {
            Fill::None => Some("none".to_string()),
            Fill::Solid(c) => Some(c.css()),
            _ => None,
        };
        let stroke = line.fill.as_ref().map_or(Some("none".into()), solid);
        if let (Some(fill), Some(stroke)) = (solid(fill), stroke) {
            if fill == "none" && stroke == "none" {
                return;
            }
            let mut out = format!("<path d=\"{}\" fill=\"{fill}\"", shape.data((0.0, 0.0), 1.0));
            if stroke != "none" {
                let width = line.width.unwrap_or(THIN).max(6350.0) / POINT;
                out.push_str(&format!(" stroke=\"{stroke}\" stroke-width=\"{}\" stroke-linejoin=\"{}\"", n(width), line.join.unwrap_or("round")));
                if line.round {
                    out.push_str(" stroke-linecap=\"round\"");
                }
                if !line.dash.is_empty() {
                    let cap = if line.round { 1.0 } else { 0.0 };
                    let list: Vec<String> = line.dash.iter().enumerate().map(|(i, v)| n(width * if i % 2 == 0 { (v - cap).max(0.0) } else { v + cap })).collect();
                    out.push_str(&format!(" stroke-dasharray=\"{}\"", list.join(" ")));
                }
            }
            pen.out.push_str(&out);
            pen.out.push_str("/>");
            return;
        }
        let r = shape.bounds();
        let piece = Outlined { d: shape.data((r.x, r.y), POINT), fill: "norm".into(), stroke: true };
        let o = Outline { pieces: vec![piece], text: [0.0; 4] };
        let inside = self.draw(&o, fill, line, r.w * POINT, r.h * POINT, "");
        pen.out.push_str(&format!("<g transform=\"translate({} {}) scale(.75)\">{inside}</g>", n(r.x), n(r.y)));
    }

    fn group(&self, s: Src, id: Id) -> Option<Group> {
        let d = s.doc;
        let kind = match d.local(id) {
            "barChart" | "bar3DChart" => Kind::Bar,
            "lineChart" | "line3DChart" => Kind::Line,
            "areaChart" | "area3DChart" => Kind::Area,
            "pieChart" | "pie3DChart" => Kind::Pie,
            "doughnutChart" => Kind::Doughnut,
            "scatterChart" => Kind::Scatter,
            _ => return None,
        };
        let grouping = word(s, id, "grouping").unwrap_or_default();
        let style = word(s, id, "scatterStyle").unwrap_or_default();
        let marked = flag(s, id, "marker").unwrap_or(false) || (kind == Kind::Scatter && style != "line" && style != "smooth" && style != "none");
        let series = d.elements(id).filter(|&e| d.local(e) == "ser").map(|e| self.series(s, e, kind, marked)).collect();
        Some(Group {
            kind,
            deep: d.local(id).ends_with("3DChart"),
            flat: word(s, id, "barDir").as_deref() == Some("bar"),
            stacked: grouping == "stacked" || grouping == "percentStacked",
            percent: grouping == "percentStacked",
            gap: value(s, id, "gapWidth").unwrap_or(150.0).clamp(0.0, 500.0) / 100.0,
            overlap: value(s, id, "overlap").unwrap_or(0.0).clamp(-100.0, 100.0) / 100.0,
            hole: value(s, id, "holeSize").unwrap_or(10.0).clamp(1.0, 90.0) / 100.0,
            first: value(s, id, "firstSliceAng").unwrap_or(0.0),
            vary: flag(s, id, "varyColors").unwrap_or(false),
            labels: child(d, id, "dLbls"),
            series,
            axes: d.elements(id).filter(|&e| d.local(e) == "axId").filter_map(|e| d.plain(e, "val")).map(|v| v.into_owned()).collect(),
        })
    }

    fn series(&self, s: Src, id: Id, kind: Kind, marked: bool) -> Series {
        let d = s.doc;
        let (cat, val) = if kind == Kind::Scatter { ("xVal", "yVal") } else { ("cat", "val") };
        let (cat, val) = (child(d, id, cat), child(d, id, val));
        let names = points(s, cat);
        let xs = names.iter().map(|v| v.as_ref()?.trim().parse().ok()).collect();
        let numbers = cat.and_then(|c| cache(s, c)).is_some_and(|c| d.local(c).starts_with("num"));
        let code = code_of(s, cat);
        let cats = names.into_iter().map(|v| v.unwrap_or_default());
        let cats: Vec<String> = cats.map(|v| match v.trim().parse() {
            Ok(x) if numbers => numbers::format(x, &code),
            _ => v,
        }).collect();
        let name = child(d, id, "tx").map(|t| match child(d, t, "v") {
            Some(v) => say(d, v),
            None => points(s, Some(t)).into_iter().flatten().collect::<Vec<_>>().join(" "),
        });
        let idx = value(s, id, "idx").unwrap_or(0.0) as usize;
        let sp = child(d, id, "spPr");
        let mut line = Line::default();
        if let Some(ln) = sp.and_then(|sp| child(d, sp, "ln")) {
            self.line(s, ln, None, &mut line);
        }
        let point = |e: Id| {
            let mut line = Line::default();
            let sp = child(d, e, "spPr");
            if let Some(ln) = sp.and_then(|sp| child(d, sp, "ln")) {
                self.line(s, ln, None, &mut line);
            }
            let look = (sp.and_then(|sp| self.fill(s, sp, None, &None)), line, value(s, e, "explosion"), child(d, e, "marker").and_then(|m| self.marker(s, m)));
            Some((value(s, e, "idx")? as usize, look))
        };
        // Labels that take their text from other cells.
        let range = d.descendants(id).find(|&e| d.is_element(e) && d.local(e) == "dlblRangeCache");
        let ranges = range.map(|c| d.elements(c).filter(|&p| d.local(p) == "pt").filter_map(|p| Some((num(s, p, "idx")? as usize, say(d, child(d, p, "v")?)))).collect());
        Series {
            idx,
            name: name.unwrap_or_else(|| format!("Series{}", idx + 1)),
            cats,
            xs,
            across: code,
            values: points(s, val).into_iter().map(|v| v?.trim().parse().ok().filter(|v: &f64| v.is_finite())).collect(),
            saved: val.is_none_or(|v| cache(s, v).is_some()),
            code: code_of(s, val),
            fill: sp.and_then(|sp| self.fill(s, sp, None, &None)),
            line,
            marker: match child(d, id, "marker") {
                Some(m) => self.marker(s, m),
                None if marked => Some(Marker { shape: String::new(), size: 7.0, fill: None, line: Line::default() }),
                None => None,
            },
            points: d.elements(id).filter(|&e| d.local(e) == "dPt").filter_map(point).collect(),
            explosion: value(s, id, "explosion").unwrap_or(0.0) / 100.0,
            smooth: flag(s, id, "smooth").unwrap_or(true),
            invert: flag(s, id, "invertIfNegative").unwrap_or(true),
            labels: child(d, id, "dLbls"),
            ranges: ranges.unwrap_or_default(),
        }
    }

    fn marker(&self, s: Src, id: Id) -> Option<Marker> {
        let shape = word(s, id, "symbol").unwrap_or_default();
        if shape == "none" {
            return None;
        }
        let sp = child(s.doc, id, "spPr");
        let mut line = Line::default();
        if let Some(ln) = sp.and_then(|sp| child(s.doc, sp, "ln")) {
            self.line(s, ln, None, &mut line);
        }
        Some(Marker { shape, size: value(s, id, "size").unwrap_or(5.0), fill: sp.and_then(|sp| self.fill(s, sp, None, &None)), line })
    }

    /// Gives its automatic look to what has none of its own.
    fn dress(&self, g: &mut Group, count: usize) {
        const SHAPES: [&str; 9] = ["diamond", "square", "triangle", "x", "star", "circle", "plus", "dot", "dash"];
        let palette = self.palette();
        let vary = g.vary && (matches!(g.kind, Kind::Pie | Kind::Doughnut) || g.series.len() == 1);
        for x in &mut g.series {
            let own = automatic(&palette, x.idx, count).map_or(Fill::None, Fill::Solid);
            if vary {
                let points = x.values.len();
                for i in 0..points {
                    let (fill, ..) = x.points.entry(i).or_insert((None, Line::default(), None, None));
                    if fill.is_none() && x.fill.is_none() {
                        *fill = automatic(&palette, i, points).map(Fill::Solid);
                    }
                }
            }
            let lines = matches!(g.kind, Kind::Line | Kind::Scatter);
            if lines {
                if x.line.fill.is_none() {
                    x.line.fill = Some(own.clone());
                    x.line.round = true;
                }
                x.line.width.get_or_insert(SERIES_LINE);
                if let Some(m) = &mut x.marker {
                    if m.shape.is_empty() || m.shape == "auto" {
                        m.shape = SHAPES[x.idx % SHAPES.len()].into();
                    }
                    m.fill.get_or_insert(own.clone());
                    if m.line.fill.is_none() {
                        m.line.fill = Some(own.clone());
                    }
                }
            }
            x.fill.get_or_insert(own);
        }
    }

    fn axis(&self, s: Src, id: Id, base: &Run) -> Axis {
        let d = s.doc;
        let local = d.local(id);
        let color = if of_2010(s) || of_2007(s) { self.palette().tinted("tx1", 0.75) } else { self.palette().named("tx1") }.map(Fill::Solid);
        let usual = || Line { fill: color.clone(), width: Some(THIN), ..Line::default() };
        let grid = |name: &str| child(d, id, name).map(|g| self.look(s, Some(g), Fill::None, usual()).1);
        let mut run = base.clone();
        self.text_props(s, id, &mut run);
        let scaling = child(d, id, "scaling");
        let limit = |name: &str| scaling.and_then(|c| value(s, c, name));
        let format = child(d, id, "numFmt");
        let linked = format.and_then(|f| on(s, f, "sourceLinked")).unwrap_or(false);
        Axis {
            id: word(s, id, "axId").unwrap_or_default(),
            names: local != "valAx",
            dates: local == "dateAx",
            gone: flag(s, id, "delete").unwrap_or(false),
            min: limit("min"),
            max: limit("max"),
            major: value(s, id, "majorUnit"),
            log: limit("logBase"),
            back: scaling.and_then(|c| word(s, c, "orientation")).as_deref() == Some("maxMin"),
            code: format.filter(|_| !linked).and_then(|f| d.plain(f, "formatCode")).map(|c| c.into_owned()),
            unit_of: child(d, id, "dispUnits").map_or((1.0, None), |u| {
                let kind = word(s, u, "builtInUnit").unwrap_or_default();
                let (by, name) = unit(&kind, self.host.language());
                let by = value(s, u, "custUnit").filter(|v| *v > 0.0).unwrap_or(by);
                let name = if name.is_empty() { format!("x {by}") } else { name.into() };
                (by, child(d, u, "dispUnitsLbl").map(|_| name))
            }),
            marks: ["majorTickMark", "minorTickMark"].map(|m| word(s, id, m).unwrap_or(if m.starts_with("major") { "cross".into() } else { "none".into() })),
            side: match word(s, id, "tickLblPos").as_deref() {
                Some("none") => Side::None,
                Some("low") => Side::Low,
                Some("high") => Side::High,
                _ => Side::Next,
            },
            grid: grid("majorGridlines"),
            small_grid: grid("minorGridlines"),
            line: self.look(s, Some(id), Fill::None, usual()).1,
            run,
            turn: path(d, id, &["txPr", "bodyPr"]).and_then(|b| num(s, b, "rot")).map(|r| r / 60_000.0).filter(|r| r.abs() <= 90.0),
            title: child(d, id, "title"),
            crosses: match (value(s, id, "crossesAt"), word(s, id, "crosses").as_deref()) {
                (Some(v), _) => Crosses::At(v),
                (None, Some("max")) => Crosses::Max,
                (None, Some("min")) => Crosses::Min,
                _ => Crosses::Zero,
            },
            middle: word(s, id, "crossBetween").as_deref() == Some("midCat"),
            skip: value(s, id, "tickLblSkip").map(|v| v.max(1.0) as usize),
            mark_skip: value(s, id, "tickMarkSkip").map_or(1, |v| v.max(1.0) as usize),
            unit: word(s, id, "majorTimeUnit").unwrap_or_default(),
            base: word(s, id, "baseTimeUnit"),
        }
    }

    /// Text written by hand, with the look of each of its runs. `fields`: what a field stands for.
    fn rich(&self, s: Src, rich: Id, base: &Run, fields: &dyn Fn(&str, String) -> String) -> Words {
        let d = s.doc;
        let mut lines = Vec::new();
        for p in d.elements(rich).filter(|&e| d.local(e) == "p") {
            let mut run = base.clone();
            if let Some(r) = path(d, p, &["pPr", "defRPr"]) {
                self.run_props(s, r, &mut run);
            }
            let mut line = Vec::new();
            for piece in d.elements(p) {
                let mut own = run.clone();
                if let Some(r) = child(d, piece, "rPr") {
                    self.run_props(s, r, &mut own);
                }
                match d.local(piece) {
                    "br" => lines.push(std::mem::take(&mut line)),
                    "r" | "fld" => {
                        let text = child(d, piece, "t").map(|t| say(d, t)).unwrap_or_default();
                        let text = d.plain(piece, "type").map_or(text.clone(), |kind| fields(&kind, text));
                        line.push((own, text));
                    }
                    "endParaRPr" if line.is_empty() => {
                        self.run_props(s, piece, &mut own);
                        line.push((own, String::new()));
                    }
                    _ => {}
                }
            }
            lines.push(line);
        }
        Words { lines }
    }

    /// The title of a chart or of an axis: written by hand, or of the only series.
    fn caption(&self, s: Src, id: Id, base: &Run, automatic: Option<&str>) -> Option<Words> {
        let mut run = base.clone();
        run.bold = true;
        self.text_props(s, id, &mut run);
        if let Some(rich) = path(s.doc, id, &["tx", "rich"]) {
            // The text of a title whose paragraph says nothing takes nothing of the chart either.
            let says = s.doc.elements(rich).any(|p| path(s.doc, p, &["pPr", "defRPr"]).is_some());
            let bare = || Run { font: self.family("Arial"), color: self.palette().named("tx1"), ..self.defaults().run };
            return Some(self.rich(s, rich, &if says { run } else { bare() }, &|_, t| t));
        }
        let cells = child(s.doc, id, "tx").map(|t| points(s, Some(t)).into_iter().flatten().collect::<Vec<_>>().join(" "));
        cells.filter(|t| !t.is_empty()).or_else(|| automatic.map(Into::into)).map(|t| Words::plain(&t, &run))
    }

    fn title(&self, s: Src, chart: Id, base: &Run, groups: &[Group], w: f64) -> Option<(Words, Option<Id>)> {
        let mut run = base.clone();
        // Without a size anywhere, the charts that say a style of 2010 have a large title, and the others a small one.
        let mut sized = Run { size: f64::NAN, ..base.clone() };
        self.text_props(s, s.doc.root()?, &mut sized);
        run.size = match (sized.size.is_nan(), of_2010(s)) {
            (true, true) => 18.0,
            (true, false) => run.size,
            _ => run.size * 1.2,
        };
        let only = match groups {
            [g] => g.series.first().filter(|_| g.series.len() == 1).map(|x| x.name.as_str()),
            _ => None,
        };
        let id = child(s.doc, chart, "title");
        let words = match id {
            Some(id) => self.caption(s, id, &run, only.or(Some(unwritten(self.host.language())[0])))?,
            None if flag(s, chart, "autoTitleDeleted").unwrap_or(false) => return None,
            None => {
                run.bold = true;
                Words::plain(only?, &run)
            }
        };
        Some((words.wrapped(w * 0.8 - 2.0 * TITLE_PAD), id))
    }

    /// Where the legend goes and its drawing. `size`: that of the chart and how far down the title comes.
    fn legend(&self, s: Src, id: Id, groups: &[Group], base: &Run, (w, h, top): (f64, f64, f64), free: &mut Rect) -> Option<Pen> {
        // By their place among the entries that would be seen.
        let hidden: Vec<usize> = s.doc.elements(id).filter(|&e| s.doc.local(e) == "legendEntry" && flag(s, e, "delete").unwrap_or(false)).filter_map(|e| Some(value(s, e, "idx")? as usize)).collect();
        let d = s.doc;
        let mut run = base.clone();
        self.text_props(s, id, &mut run);
        let place = word(s, id, "legendPos").unwrap_or("r".into());
        let beside = place != "t" && place != "b";
        let mut entries: Vec<Entry> = Vec::new();
        for g in groups {
            let mut own = Vec::new();
            let round = matches!(g.kind, Kind::Pie | Kind::Doughnut);
            if g.vary && (round || g.series.len() == 1 && g.kind == Kind::Bar) {
                let x = g.series.first()?;
                for (i, name) in x.cats.iter().enumerate().take(x.values.len().max(1)) {
                    let point = x.points.get(&i);
                    let fill = point.and_then(|p| p.0.clone()).or(x.fill.clone()).unwrap_or(Fill::None);
                    let line = point.map(|p| p.1.clone()).filter(|l| l.fill.is_some()).unwrap_or(x.line.clone());
                    own.push(Entry { words: Words::plain(name, &run), fill, line, marker: None, long: false });
                }
            } else {
                for x in &g.series {
                    let long = matches!(g.kind, Kind::Line | Kind::Scatter);
                    own.push(Entry { words: Words::plain(&x.name, &run), fill: x.fill.clone().unwrap_or(Fill::None), line: x.line.clone(), marker: x.marker.clone(), long });
                }
                // In the order in which they are seen.
                let up = if g.flat { !g.stacked } else { g.stacked && beside };
                if up {
                    own.reverse();
                }
            }
            entries.extend(own);
        }
        let mut number = 0;
        entries.retain(|_| {
            number += 1;
            !hidden.contains(&(number - 1))
        });
        if entries.is_empty() {
            return None;
        }
        let line = tall(&run);
        let side = line * 0.45;
        let long = entries.iter().any(|e| e.long);
        let key = if long { LONG_KEY } else { side * 2.0 };
        let row = line + ROW_PAD;
        let spot = child(d, id, "layout").and_then(|_| manual(s, id, w, h));
        let over = flag(s, id, "overlay").unwrap_or(false);
        let hand = spot.and_then(|m| Some((m.0, m.1, m.2?, m.3?)));

        let widest = |all: &[Entry]| all.iter().map(|e| e.words.width()).fold(0.0, f64::max) + key;
        let (columns, r, gap);
        if beside && hand.is_none_or(|(_, _, w, _)| w < 2.0 * widest(&entries)) {
            let most = hand.map_or(w / 3.0, |m| m.2) - key - TITLE_PAD;
            for e in &mut entries {
                e.words = e.words.wrapped(most.max(1.0));
            }
            let height: f64 = entries.iter().map(|e| e.words.height() + ROW_PAD).sum();
            let most = h - 2.0 * EDGE - (top - EDGE);
            let height = if height > most && hand.is_none() { (most / row).floor().max(1.0) * row } else { height };
            let size = (widest(&entries) + EDGE, height);
            let x = if place == "l" { EDGE } else { w - EDGE - size.0 };
            let middle = (h + top - EDGE) / 2.0;
            if place == "tr" && !over {
                (free.y, free.h) = (free.y + EDGE, free.h - EDGE);
            }
            let y = if place == "tr" { top + EDGE } else { middle - size.1 / 2.0 };
            r = Rect { x, y, w: size.0, h: size.1 };
            (columns, gap) = (1, 0.0);
        } else {
            let room = hand.map_or(w * 0.9, |m| m.2);
            let sum: f64 = entries.iter().map(|e| e.words.width() + key).sum();
            let count = entries.len();
            if sum <= room || count == 1 {
                let total = (sum * 1.2).min(room.max(sum));
                gap = (total - sum) / (count + 1) as f64;
                r = Rect { x: (w - total) / 2.0, y: 0.0, w: total, h: row };
                columns = 0;
            } else {
                let each = widest(&entries);
                let fit = ((room / each).floor() as usize).clamp(1, count);
                let rows = count.div_ceil(fit);
                columns = count.div_ceil(rows);
                let total = (each * columns as f64).min(room);
                gap = 0.0;
                // In several rows the plot gives it the height it has by hand, wherever it is. In one row it does not.
                let high = hand.map_or((rows as f64 * row).min(h * 0.35), |m| m.3);
                r = Rect { x: (w - total) / 2.0, y: 0.0, w: total, h: high };
            }
        }
        let r = if place == "t" { Rect { y: top, ..r } } else if place == "b" { Rect { y: h - EDGE - r.h, ..r } } else { r };
        if !over {
            match place.as_str() {
                "b" => free.h = r.y - MARGIN - free.y,
                "t" => (free.h, free.y) = (free.y + free.h - (r.y + r.h + MARGIN), r.y + r.h + MARGIN),
                "l" => (free.w, free.x) = (free.x + free.w - (r.x + r.w + MARGIN), r.x + r.w + MARGIN),
                _ => free.w = r.x - MARGIN - free.x,
            }
        }
        let r = match spot {
            Some((x, y, w, h)) => Rect { x, y, w: w.unwrap_or(r.w), h: h.unwrap_or(r.h) },
            None => r,
        };

        let mut pen = Pen::default();
        let (fill, border) = self.look(s, Some(id), Fill::None, Line { fill: Some(Fill::None), ..Line::default() });
        self.paint(&mut pen, &Shape::rect(r), &fill, &border);
        // Rows spread over the height that somebody gave to the legend.
        let total: f64 = if columns == 1 { entries.iter().map(|e| e.words.height() + ROW_PAD).sum() } else { row * entries.len().div_ceil(columns.max(1)) as f64 };
        let count = if columns == 0 { 1 } else { entries.len().div_ceil(columns) };
        let spread = if hand.is_some() && columns != 0 { (r.h - total) / count as f64 } else { 0.0 };
        let sum: f64 = entries.iter().map(|e| e.words.width() + key).sum();
        let gap = if columns == 0 { (r.w - sum) / (entries.len() + 1) as f64 } else if columns == 1 && !beside { ((r.w - widest(&entries)) / 2.0).max(0.0) } else { gap };
        let (mut x, mut y) = (r.x + if columns == 1 && beside { TITLE_PAD / 2.0 } else { gap }, r.y);
        if columns == 0 {
            y += (r.h - row) / 2.0;
        }
        for (i, e) in entries.iter().enumerate() {
            let height = e.words.height() + ROW_PAD + spread;
            // What does not fit is not drawn.
            if y + height > r.y + r.h + 2.5 && i > 0 && hand.is_none() {
                break;
            }
            let top = y + (height - e.words.height()) / 2.0;
            let middle = top + line / 2.0;
            self.key(&mut pen, (x, middle), side, long, e);
            pen.text(&e.words, (x + key, top), 0.0, 0.0);
            if columns == 0 {
                x += e.words.width() + key + gap;
            } else if columns > 1 && (i + 1) % columns != 0 {
                x += r.w / columns as f64;
            } else {
                x = r.x + if columns == 1 && beside { TITLE_PAD / 2.0 } else { gap };
                y += height;
            }
        }
        Some(pen)
    }

    /// What tells a series in a legend. `long`: there are lines among them.
    fn key(&self, pen: &mut Pen, (x, middle): (f64, f64), side: f64, long: bool, e: &Entry) {
        if e.long {
            self.paint(pen, &Shape::line(&[(x + 3.5, middle), (x + LONG_KEY - 1.6, middle)]), &Fill::None, &e.line);
            if let Some(m) = &e.marker {
                self.mark(pen, m, (x + LONG_KEY / 2.0 + 1.0, middle));
            }
        } else {
            let (x, w) = if long { (x + 3.0, LONG_KEY - 5.0) } else { (x + side / 2.0, side) };
            self.paint(pen, &Shape::rect(Rect { x, y: middle - side / 2.0, w, h: side }), &e.fill, &e.line);
        }
    }

    /// The table with the values that goes under a chart.
    fn table(&self, s: Src, id: Id, p: &Pair, base: &Run) -> Table {
        let mut run = base.clone();
        self.text_props(s, id, &mut run);
        let says = |name: &str| flag(s, id, name).unwrap_or(false);
        let head: Vec<Words> = p.categories().iter().map(|t| Words::plain(t, &run)).collect();
        let mut rows = Vec::new();
        for g in &p.groups {
            let from = rows.len();
            for x in &g.series {
                let long = matches!(g.kind, Kind::Line | Kind::Scatter);
                let entry = Entry { words: Words::plain(&x.name, &run), fill: x.fill.clone().unwrap_or(Fill::None), line: x.line.clone(), marker: x.marker.clone(), long };
                let mut cells = vec![Words::default(); head.len()];
                for (i, v) in x.values.iter().enumerate() {
                    if let (Some(cell), Some(v)) = (p.index(x, i).and_then(|at| cells.get_mut(at)), v) {
                        *cell = Words::plain(&numbers::format(*v, &x.code), &run);
                    }
                }
                rows.push((entry, cells));
            }
            // As in a legend at a side.
            if if g.flat { !g.stacked } else { g.stacked } {
                rows[from..].reverse();
            }
        }
        let line = tall(&run);
        let long = rows.iter().any(|r| r.0.long);
        let key = if !says("showKeys") { 0.0 } else if long { LONG_KEY - 1.5 } else { line * 0.805 };
        let side = rows.iter().map(|r| r.0.words.width()).fold(0.0, f64::max) + key + 5.0;
        let usual = Line { fill: self.palette().tinted("tx1", 0.75).map(Fill::Solid), width: Some(THIN), ..Line::default() };
        Table { head, rows, line, key, long, side, flat: p.flat, look: self.look(s, Some(id), Fill::None, usual), across: says("showHorzBorder"), down: says("showVertBorder"), around: says("showOutline") }
    }

    /// `top`: where it begins. `back`: from the last category to the first.
    fn put_table(&self, pen: &mut Pen, t: &Table, r: Rect, top: f64, flat: bool, back: bool) {
        let (left, right, first) = (r.x - t.side, r.x + r.w, top + t.top());
        let bottom = top + t.height();
        let row = t.line + Table::PAD;
        let slot = r.w / t.head.len().max(1) as f64;
        let mut rule = |a: (f64, f64), b: (f64, f64)| self.paint(pen, &Shape::line(&[a, b]), &Fill::None, &t.look.1);
        if t.around {
            if flat {
                rule((r.x, top), (right, top));
            }
            for (a, b) in [((left, first), (right, first)), ((left, bottom), (right, bottom)), ((left, first), (left, bottom)), ((r.x, top), (r.x, bottom)), ((right, top), (right, bottom))] {
                rule(a, b);
            }
        }
        if t.across {
            for i in if t.around { 1 } else { 0 }..t.rows.len() {
                let y = first + row * i as f64;
                rule((left, y), (right, y));
            }
        }
        if t.down {
            for i in 1..t.head.len() {
                let x = r.x + slot * i as f64;
                rule((x, top), (x, bottom));
            }
        }
        let middle = |i: usize| r.x + slot * (if back { t.head.len() - 1 - i } else { i } as f64 + 0.5);
        for (i, words) in t.head.iter().enumerate() {
            pen.text(words, (middle(i), top + (t.top() - words.height()) / 2.0), 0.5, 0.0);
        }
        for (n, (entry, cells)) in t.rows.iter().enumerate() {
            let y = first + row * n as f64 + Table::PAD / 2.0;
            if t.key > 0.0 {
                self.key(pen, (left, y + t.line / 2.0), t.line * 0.45, t.long, entry);
            }
            pen.text(&entry.words, (left + 2.0 + t.key, y), 0.0, 0.0);
            for (i, words) in cells.iter().enumerate() {
                pen.text(words, (middle(i), y), 0.5, 0.0);
            }
        }
    }

    fn mark(&self, pen: &mut Pen, m: &Marker, (x, y): (f64, f64)) {
        let r = m.size / 2.0;
        let cross = |pen: &mut Pen, lines: &[[(f64, f64); 2]]| {
            for [a, b] in lines {
                self.paint(pen, &Shape::line(&[(x + a.0 * r, y + a.1 * r), (x + b.0 * r, y + b.1 * r)]), &Fill::None, &m.line);
            }
        };
        let shape = match m.shape.as_str() {
            "square" => Shape::rect(Rect { x: x - r, y: y - r, w: m.size, h: m.size }),
            "diamond" => Shape::line(&[(x, y - r), (x + r, y), (x, y + r), (x - r, y)]).close(),
            "triangle" => Shape::line(&[(x, y - r), (x + r, y + r), (x - r, y + r)]).close(),
            "dash" => Shape::rect(Rect { x: x - r, y: y - r / 4.0, w: m.size, h: r / 2.0 }),
            "dot" => Shape::rect(Rect { x: x - r / 2.0, y: y - r / 4.0, w: r, h: r / 2.0 }),
            "x" => return cross(pen, &[[(-1.0, -1.0), (1.0, 1.0)], [(-1.0, 1.0), (1.0, -1.0)]]),
            "plus" => return cross(pen, &[[(-1.0, 0.0), (1.0, 0.0)], [(0.0, -1.0), (0.0, 1.0)]]),
            "star" => return cross(pen, &[[(-1.0, -1.0), (1.0, 1.0)], [(-1.0, 1.0), (1.0, -1.0)], [(0.0, -1.0), (0.0, 1.0)]]),
            _ => {
                let mut c = Shape::default();
                c.arc((x, y), r, 0.0, 360.0, 'M');
                c.close()
            }
        };
        self.paint(pen, &shape, m.fill.as_ref().unwrap_or(&Fill::None), &m.line);
    }

    /// What the label of a point says, how it looks and where it is, if it has one.
    fn label(&self, s: Src, g: &Group, x: &Series, i: usize, share: Option<f64>, base: &Run) -> Option<Label> {
        let d = s.doc;
        let own = x.labels.and_then(|l| d.elements(l).find(|&e| d.local(e) == "dLbl" && value(s, e, "idx") == Some(i as f64)));
        // From the closest to the farthest.
        let levels: Vec<Id> = [own, x.labels, g.labels].into_iter().flatten().collect();
        let first = *levels.first()?;
        if flag(s, first, "delete").unwrap_or(false) {
            return None;
        }
        let mut run = base.clone();
        for &l in levels.iter().rev() {
            self.text_props(s, l, &mut run);
        }
        let find = |name: &str| levels.iter().find_map(|&l| child(d, l, name));
        let shows = |name: &str| levels.iter().find_map(|&l| flag(s, l, name)).unwrap_or(false);
        let format = find("numFmt");
        let linked = format.and_then(|f| on(s, f, "sourceLinked")).unwrap_or(false);
        let code = format.filter(|_| !linked).and_then(|f| d.plain(f, "formatCode")).map(|c| c.into_owned());
        let amount = numbers::format(x.values.get(i).copied().flatten()?, code.as_deref().unwrap_or(&x.code));
        let percent = share.map(|_| {
            let code = code.as_deref().filter(|_| !shows("showVal")).filter(|c| c.contains('%')).unwrap_or("0%");
            let digits = code.split_once('.').map_or(0, |(_, d)| d.chars().take_while(|c| matches!(c, '0' | '#')).count());
            numbers::format(even(&x.values, digits as i32).get(i).copied().unwrap_or(0.0), code)
        });
        let cat = x.cats.get(i).cloned().unwrap_or_default();
        let range = x.ranges.get(&i).cloned();
        let words = match own.and_then(|l| path(d, l, &["tx", "rich"])) {
            Some(rich) => self.rich(s, rich, &run, &|kind, text| match kind {
                "CELLRANGE" => range.clone().unwrap_or(text),
                "VALUE" | "YVALUE" => amount.clone(),
                "CATEGORYNAME" | "XVALUE" => cat.clone(),
                "SERIESNAME" => x.name.clone(),
                "PERCENTAGE" => percent.clone().unwrap_or(text),
                _ => text,
            }),
            None => {
                let ranged = levels.iter().any(|&l| d.descendants(l).any(|e| d.is_element(e) && d.local(e) == "showDataLabelsRange" && on(s, e, "val").unwrap_or(false)));
                let parts = [
                    range.filter(|_| ranged),
                    shows("showSerName").then(|| x.name.clone()),
                    shows("showCatName").then_some(cat),
                    shows("showVal").then_some(amount),
                    percent.filter(|_| shows("showPercent")),
                ];
                let parts: Vec<String> = parts.into_iter().flatten().collect();
                if parts.is_empty() {
                    return None;
                }
                let with = find("separator").map(|e| say(d, e)).unwrap_or(if shows("showPercent") { "\n".into() } else { ", ".into() });
                Words::plain(&parts.join(&with), &run)
            }
        };
        let body = find("txPr").and_then(|t| child(d, t, "bodyPr"));
        let inset = |name: &str, usual: f64| body.and_then(|b| num(s, b, name)).map_or(usual, |v| v / POINT);
        let sp = levels.iter().copied().find(|&l| child(d, l, "spPr").is_some());
        let (fill, line) = self.look(s, sp, Fill::None, Line { fill: Some(Fill::None), ..Line::default() });
        let moved = own.and_then(|l| child(d, l, "layout")).and_then(|l| child(d, l, "manualLayout"));
        Some(Label {
            words,
            pad: (inset("lIns", 3.0), inset("tIns", 1.5)),
            fill,
            line,
            place: levels.iter().find_map(|&l| word(s, l, "dLblPos")).unwrap_or_default(),
            moved: moved.map(|m| (value(s, m, "x").unwrap_or(0.0), value(s, m, "y").unwrap_or(0.0))),
            size: own.and_then(|l| {
                let m = d.descendants(l).find(|&e| d.is_element(e) && d.local(e) == "layout" && path(d, e, &["manualLayout", "w"]).is_some())?;
                let m = child(d, m, "manualLayout")?;
                Some((value(s, m, "w")?, value(s, m, "h")?))
            }),
            leader: moved.and(x.labels).filter(|&l| d.descendants(l).any(|e| d.is_element(e) && d.local(e) == "showLeaderLines" && on(s, e, "val").unwrap_or(true))).map(|l| {
                let line = d.descendants(l).find(|&e| d.is_element(e) && d.local(e) == "leaderLines");
                self.look(s, line, Fill::None, Line { fill: self.palette().named("tx1").map(Fill::Solid), ..Line::default() }).1
            }),
            turn: body.and_then(|b| num(s, b, "rot")).map(|r| r / 60_000.0).filter(|r| r.abs() <= 90.0).unwrap_or(0.0),
        })
    }

    fn put(&self, pen: &mut Pen, l: &Label, center: (f64, f64), (w, h): (f64, f64)) {
        let (dx, dy) = l.moved.map_or((0.0, 0.0), |m| (m.0 * w, m.1 * h));
        let (x, y) = (center.0 + dx, center.1 + dy);
        let (tw, th) = (l.words.width(), l.words.height());
        if let Some(line) = &l.leader {
            // To the closest edge of the label, when it is far enough to need it.
            let half = (tw / 2.0 + 2.0, th / 2.0);
            let end = (center.0.clamp(x - half.0, x + half.0), center.1.clamp(y - half.1, y + half.1));
            let end = if end.0 == center.0 || (end.1 - y).abs() < half.1 { end } else { (end.0, y) };
            if (end.0 - center.0).hypot(end.1 - center.1) > 12.0 {
                self.paint(pen, &Shape::line(&[center, end]), &Fill::None, line);
            }
        }
        self.paint(pen, &Shape::rect(Rect { x: x - tw / 2.0 - l.pad.0, y: y - th / 2.0 - l.pad.1, w: tw + 2.0 * l.pad.0, h: th + 2.0 * l.pad.1 }), &l.fill, &l.line);
        if l.turn == 0.0 {
            pen.text(&l.words, (x, y - th / 2.0), 0.5, 0.0);
        } else {
            let (sin, cos) = l.turn.to_radians().sin_cos();
            pen.text(&l.words, (x + sin * th / 2.0, y - cos * th / 2.0), 0.5, l.turn);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn pies(&self, s: Src, area: Id, groups: &[Group], base: &Run, (w, h): (f64, f64), free: Rect, pen: &mut Pen) {
        let by_hand = manual(s, area, w, h);
        let room = match by_hand {
            Some((x, y, Some(w), Some(h))) => Rect { x, y, w, h },
            _ => free,
        };
        let mut size = room.w.min(room.h).max(0.0);
        let Some(g) = groups.iter().find(|g| matches!(g.kind, Kind::Pie | Kind::Doughnut)) else { return };
        let share = |x: &Series, i: usize| {
            let total: f64 = x.values.iter().flatten().map(|v| v.abs()).sum();
            Some(x.values.get(i).copied().flatten()?.abs() / total).filter(|v| v.is_finite())
        };
        let label = |x: &Series, i: usize| self.label(s, g, x, i, Some(share(x, i)?), base);
        let first = g.series.first().and_then(|x| (0..x.values.len()).find_map(|i| label(x, i)));
        if by_hand.is_none() && first.is_some_and(|l| g.kind == Kind::Doughnut || !matches!(l.place.as_str(), "ctr" | "inEnd")) {
            size -= 2.0 * (1.4 + 0.0624 * size);
        }
        let (fill, line) = self.look(s, child(s.doc, area, "spPr").map(|_| area), Fill::None, Line { fill: Some(Fill::None), ..Line::default() });
        self.paint(pen, &Shape::rect(room), &fill, &line);
        let center = (room.x + room.w / 2.0, room.y + room.h / 2.0);
        let mut radius = size / 2.0;
        let rings = if g.kind == Kind::Doughnut { g.series.len().max(1) } else { 1 };
        radius /= 1.0 + g.series.iter().take(rings).map(|x| x.explosion).fold(0.0, f64::max);
        let hole = if g.kind == Kind::Doughnut { radius * g.hole } else { 0.0 };
        let thick = (radius - hole) / rings as f64;
        let mut labels = Vec::new();
        for (ring, x) in g.series.iter().take(rings).enumerate() {
            let (inner, outer) = (hole + thick * ring as f64, hole + thick * (ring + 1) as f64);
            let mut from = g.first;
            for i in 0..x.values.len() {
                let Some(part) = share(x, i).filter(|v| *v > 0.0) else { continue };
                let turn = part * 360.0;
                let middle = (from + turn / 2.0).to_radians();
                let point = x.points.get(&i);
                let away = point.and_then(|p| p.2).map_or(x.explosion, |e| e / 100.0) * radius;
                let c = (center.0 + away * middle.sin(), center.1 - away * middle.cos());
                let mut slice = Shape::default();
                slice.arc(c, outer, from, from + turn, 'M');
                if inner > 0.0 {
                    slice.arc(c, inner, from + turn, from, if part < 1.0 { 'L' } else { 'M' });
                } else if part < 1.0 {
                    slice.0.push(('L', vec![c]));
                }
                let slice = slice.close();
                let fill = point.and_then(|p| p.0.as_ref()).or(x.fill.as_ref()).unwrap_or(&Fill::None);
                let line = point.map(|p| &p.1).filter(|l| l.fill.is_some()).unwrap_or(&x.line);
                self.paint(pen, &slice, fill, line);
                if let Some(mut l) = label(x, i) {
                    l.words = l.words.wrapped((w * 0.2 - 6.0).max(20.0));
                    let half = (l.words.width() / 2.0 + l.pad.0 + 2.0, l.words.height() / 2.0 + l.pad.1 + 1.6);
                    let half = l.size.map_or(half, |m| (m.0 * w / 2.0, m.1 * h / 2.0));
                    let (sin, cos) = middle.sin_cos();
                    // How far the box of the label comes towards the center or the edge.
                    let reach = sin.abs() * half.0 + cos.abs() * half.1;
                    let fits = turn.to_radians() * (outer - reach) >= half.0.min(half.1) * 2.0 && reach < outer;
                    // Outside, the box goes around the edge of the circle as it turns.
                    let out = (outer * sin + (sin * 3.3).clamp(-1.0, 1.0) * (half.0 + 1.5), -outer * cos - (cos * 1.2).clamp(-1.0, 1.0) * (half.1 + 1.0));
                    let away = match l.place.as_str() {
                        _ if inner > 0.0 || g.kind == Kind::Doughnut => (inner + outer) / 2.0,
                        "ctr" => outer / 2.0,
                        "outEnd" => f64::NAN,
                        "inEnd" => outer - reach,
                        _ if fits => outer - reach,
                        _ => f64::NAN,
                    };
                    let at = if away.is_nan() { out } else { (away * sin, -away * cos) };
                    labels.push((l, (c.0 + at.0, c.1 + at.1)));
                }
                from += turn;
            }
        }
        for (l, at) in &labels {
            self.put(pen, l, *at, (w, h));
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn plot(&self, s: Src, area: Id, groups: &[Group], axes: &[Axis], base: &Run, (w, h): (f64, f64), free: Rect, pen: &mut Pen) {
        // Groups that share their axes go together. There are two pairs at most.
        let mut pairs: Vec<Pair> = Vec::new();
        for g in groups {
            let mine: Vec<&Axis> = g.axes.iter().filter_map(|id| axes.iter().find(|a| a.id == *id)).collect();
            let y = mine.iter().rev().find(|a| !a.names).copied();
            let x = mine.iter().find(|a| y.is_none_or(|y| !std::ptr::eq(**a, y))).copied();
            let (Some(x), Some(y)) = (x, y) else { continue };
            match pairs.iter_mut().find(|p| std::ptr::eq(p.x, x) && std::ptr::eq(p.y, y)) {
                Some(p) => p.groups.push(g),
                None => pairs.push(Pair::new(x, y, g)),
            }
        }
        let Some(first) = pairs.first() else { return };
        let flat = first.flat;
        let by_hand = manual(s, area, w, h);
        let layout = path(s.doc, area, &["layout", "manualLayout"]);
        let inside = layout.and_then(|m| word(s, m, "layoutTarget")).as_deref() == Some("inner");
        let mut outer = free;
        if let Some((x, y, Some(w), Some(h))) = by_hand {
            outer = Rect { x, y, w, h };
        }

        // The names of the axes, next to the edge that their axis is on.
        let mut names = Vec::new();
        for p in &pairs {
            for (axis, upright) in [(p.x, flat), (p.y, !flat)] {
                let Some(id) = axis.title else { continue };
                let Some(words) = self.caption(s, id, base, Some(unwritten(self.host.language())[1])) else { continue };
                let size = words.height() + TITLE_PAD;
                let far = p.far(axis);
                let spot = manual(s, id, w, h);
                let turn = path(s.doc, id, &["tx", "rich", "bodyPr"]).or(path(s.doc, id, &["txPr", "bodyPr"])).and_then(|b| num(s, b, "rot")).map(|r| r / 60_000.0).filter(|r| r.abs() <= 90.0);
                let turn = turn.unwrap_or(if upright { -90.0 } else { 0.0 });
                let size = if upright && turn == 0.0 { words.width() + TITLE_PAD } else { size };
                let auto = by_hand.is_none() && !flag(s, id, "overlay").unwrap_or(false);
                let at = match (upright, far) {
                    // Where somebody put the plot, they go after it.
                    (true, false) if by_hand.is_some() => outer.x - size,
                    (true, true) if by_hand.is_some() => outer.x + outer.w,
                    (false, false) if by_hand.is_some() => outer.y + outer.h,
                    (false, true) if by_hand.is_some() => outer.y - size,
                    (true, false) => outer.x,
                    (true, true) => outer.x + outer.w - size,
                    (false, false) => outer.y + outer.h - size,
                    (false, true) => outer.y,
                };
                if auto {
                    match (upright, far) {
                        (true, false) => (outer.x, outer.w) = (outer.x + size + EDGE, outer.w - size - EDGE),
                        (true, true) => outer.w -= size + EDGE,
                        (false, false) => outer.h -= size + EDGE,
                        (false, true) => (outer.y, outer.h) = (outer.y + size + EDGE, outer.h - size - EDGE),
                    }
                }
                names.push((words, Some(id), upright, at + size / 2.0, spot, turn, far));
            }
            // The unit of the values, at the end of their axis.
            for (axis, upright) in [(p.x, flat), (p.y, !flat)] {
                let Some(name) = axis.unit_of.1.as_ref().filter(|_| !axis.gone) else { continue };
                let words = Words::plain(name, &Run { bold: true, ..axis.run.clone() });
                let size = words.height() + TITLE_PAD;
                let far = p.far(axis);
                let apart = if by_hand.is_none() { 0.0 } else { size };
                let at = match (upright, far) {
                    (true, false) => outer.x - apart,
                    (true, true) => outer.x + outer.w - size + apart,
                    (false, false) => outer.y + outer.h - size + apart,
                    (false, true) => outer.y - apart,
                };
                if by_hand.is_none() {
                    match (upright, far) {
                        (true, false) => (outer.x, outer.w) = (outer.x + size + EDGE, outer.w - size - EDGE),
                        (true, true) => outer.w -= size + EDGE,
                        (false, false) => outer.h -= size + EDGE,
                        (false, true) => (outer.y, outer.h) = (outer.y + size + EDGE, outer.h - size - EDGE),
                    }
                }
                names.push((words, None, upright, at + size / 2.0, None, if upright { -90.0 } else { 0.0 }, far));
            }
        }
        let mut taken = 0.0;
        // A table with the values goes where the labels of the categories would, or under a chart of bars that lie down.
        let mut table = child(s.doc, area, "dTable").filter(|_| !first.scatter()).map(|id| self.table(s, id, &pairs[0], base));
        if let Some(t) = &mut table {
            // It can go under the name of the axis of the values.
            taken = outer.x - free.x;
            if !flat && by_hand.is_none() {
                (outer.x, outer.w, outer.h) = (outer.x + EDGE, outer.w - EDGE, outer.h + EDGE);
            }
            t.wrap((outer.w - t.side) / pairs[0].count() as f64);
        }
        pairs[0].table = table.is_some();

        // The scales, with a guess of how long their axes will be.
        for p in &mut pairs {
            let line = tall(&p.x.run);
            let under = table.as_ref().map_or(0.0, |t| t.height());
            let length = if flat { outer.w } else if table.is_some() { outer.h - under } else { outer.h - if p.x.gone { 0.0 } else { line * 1.52 - 4.48 } };
            let size = p.y.run.size;
            let room = if flat { (outer.w / (3.8 * size)).floor() } else { (length / (1.2 * size)).floor() - 1.0 };
            let (lo, hi) = p.range();
            p.scale = scale(lo, hi, p.y, p.percent(), p.groups.iter().any(|g| g.deep), room);
            if p.scatter() {
                let (lo, hi) = p.across();
                p.wide = scale(lo, hi, p.x, false, false, (outer.w / (3.8 * p.x.run.size)).floor());
            }
        }

        let mut inner = outer;
        // Labels that go out of the plot take their room.
        let (mut l, mut t, mut r, mut b) = (0f64, 0f64, 0f64, 0f64);
        if !(by_hand.is_some() && inside) {
            for p in &pairs {
                let texts = p.value_texts();
                let widest = texts.iter().map(|t| wide(t, &p.y.run)).fold(0.0, f64::max);
                let line = tall(&p.y.run);
                if p.y.shown() {
                    let need = if flat { line * 1.52 - 4.48 } else { widest + line * 0.763 - 4.48 };
                    let at = p.value_side();
                    // Turned axes swap sides.
                    match (flat, at) {
                        (false, false) => l = l.max(need),
                        (false, true) => r = r.max(need),
                        (true, false) => b = b.max(need),
                        (true, true) => t = t.max(need),
                    }
                    if flat {
                        let last = wide(texts.last().map_or("", |t| t), &p.y.run) / 2.0;
                        let start = wide(texts.first().map_or("", |t| t), &p.y.run) / 2.0;
                        let (start, last) = if p.y.back { (last, start) } else { (start, last) };
                        (l, r) = (l.max(start), r.max(last));
                    } else {
                        let over = (line / 2.0 - MARGIN + 5.0).max(0.0);
                        (t, b) = (t.max(over), b.max(over));
                    }
                }
            }
            if let Some(table) = &table {
                l = l.max(table.side - taken);
                b = if flat { b + table.height() + tall(&pairs[0].y.run) * 0.82 } else { table.height() };
            }
            (inner.x, inner.y, inner.w, inner.h) = (outer.x + l, outer.y + t, outer.w - l - r, outer.h - t - b);
            // Those of the categories need to know how wide each one is.
            for p in &mut pairs {
                if !p.x.shown() || p.table && !flat {
                    continue;
                }
                let line = tall(&p.x.run);
                let high = p.category_side();
                // Axes that cross in the middle keep their labels inside.
                let cut = p.scale.at(p.scale.cut(p.x.crosses));
                let cut = if p.y.back { 1.0 - cut } else { cut };
                let within = if p.x.side == Side::Next { if high { 1.0 - cut } else { cut } } else { 0.0 };
                if flat {
                    // Only of the labels that are seen.
                    let skip = p.skip(inner.h);
                    let texts: Vec<Words> = p.categories().iter().step_by(skip).map(|t| Words::plain(t, &p.x.run).wrapped(outer.w * 0.47)).collect();
                    p.widest = texts.iter().map(Words::width).fold(0.0, f64::max);
                    let need = (p.widest + line * 0.763 - 4.48 - within * inner.w).max(0.0);
                    if high {
                        inner.w -= (need - r).max(0.0);
                    } else {
                        let more = (need - l).max(0.0);
                        (inner.x, inner.w) = (inner.x + more, inner.w - more);
                    }
                } else {
                    if p.scatter() || p.centered() {
                        let texts = p.categories();
                        let half = |t: Option<&String>| t.map_or(0.0, |t| wide(t, &p.x.run) / 2.0);
                        let (start, last) = (half(texts.first()), half(texts.last()));
                        let (start, last) = if p.x.back { (last, start) } else { (start, last) };
                        let more = (start - l).max(0.0);
                        (inner.x, inner.w) = (inner.x + more, inner.w - more - (last - r).max(0.0));
                    }
                    let height = p.fold(inner.w, outer.h);
                    if p.turn < 0.0 && p.turn > -89.0 {
                        // The first label starts inside the chart.
                        let slot = p.slot(inner);
                        let more = (height - 2.0 - inner.x - slot / 2.0).max(0.0);
                        (inner.x, inner.w) = (inner.x + more, inner.w - more);
                    }
                    let need = (height + line * 0.52 - 4.48 - within * inner.h).max(0.0);
                    if high {
                        let more = (need - t).max(0.0);
                        (inner.y, inner.h) = (inner.y + more, inner.h - more);
                    } else {
                        inner.h -= (need - b).max(0.0);
                    }
                }
            }
        } else {
            for p in &mut pairs {
                if flat {
                    p.widest = inner.x.max(20.0);
                    if p.x.shown() && p.x.side == Side::Next && !p.category_side() {
                        // The plot gives way to labels that would go out of the chart.
                        let texts = p.categories().iter().step_by(p.skip(inner.h)).map(|t| Words::plain(t, &p.x.run).wrapped(w * 0.47).width()).fold(0.0, f64::max);
                        let more = texts + tall(&p.x.run) * 0.763 - inner.x;
                        if more > 0.0 {
                            let last = p.value_texts().last().filter(|_| p.y.shown()).map_or(0.0, |t| wide(t, &p.y.run) / 2.0 + 2.0);
                            let end = (inner.x + inner.w).min(w - last);
                            (inner.x, inner.w, p.widest) = (inner.x + more, end - inner.x - more, texts);
                        }
                    }
                } else {
                    p.high = p.fold(inner.w, h);
                }
            }
        }
        inner.w = inner.w.max(1.0);
        inner.h = inner.h.max(1.0);

        let (fill, line) = self.look(s, Some(area), Fill::None, Line { fill: Some(Fill::None), ..Line::default() });
        self.paint(pen, &Shape::rect(inner), &fill, &line);
        for p in &pairs {
            self.grid(pen, p, inner);
        }
        // What the ends of the axes leave out is not seen.
        let clip = self.id();
        pen.defs.push_str(&format!("<clipPath id=\"{clip}\"><path d=\"{}\"/></clipPath>", Shape::rect(inner).data((0.0, 0.0), 1.0)));
        let mut labels = Vec::new();
        for kind in [Kind::Area, Kind::Bar, Kind::Line, Kind::Scatter] {
            if kind == Kind::Line {
                // Over the areas and the bars, and under the lines.
                pairs.iter().for_each(|p| self.ruler(pen, p, inner));
            }
            for p in &pairs {
                for g in p.groups.iter().filter(|g| g.kind == kind) {
                    let cut = matches!(kind, Kind::Bar | Kind::Area);
                    if cut {
                        pen.out.push_str(&format!("<g clip-path=\"url(#{clip})\">"));
                    }
                    if kind == Kind::Bar { self.bars(s, p, g, base, inner, pen, &mut labels) } else { self.lines(s, p, g, base, inner, pen, &mut labels) }
                    if cut {
                        pen.out.push_str("</g>");
                    }
                }
            }
        }
        for (l, at) in &labels {
            self.put(pen, l, *at, (w, h));
        }
                if let Some(t) = &table {
            let top = inner.y + inner.h + if flat { tall(&pairs[0].y.run) * 2.034 } else { 0.0 };
            self.put_table(pen, t, inner, top, flat, pairs[0].x.back && !flat);
        }
        // The labels are out of a plot that was measured without them.
        let around = |upright: bool, far: bool| {
            let labels = |p: &Pair| {
                let (value, line) = (upright != flat, tall(if upright != flat { &p.y.run } else { &p.x.run }));
                let axis = if value { p.y } else { p.x };
                if !axis.shown() || p.far(axis) != far {
                    return 0.0;
                }
                match (value, upright) {
                    (true, true) => p.value_texts().iter().map(|t| wide(t, &p.y.run)).fold(0.0, f64::max) + line * 0.763,
                    (true, false) => line * 1.52,
                    (false, true) => p.widest + line * 0.763,
                    (false, false) => p.high + line * 0.52,
                }
            };
            if by_hand.is_none() || !inside { 0.0 } else { pairs.iter().map(labels).fold(0.0, f64::max) * if upright == far { 1.0 } else { -1.0 } }
        };
        for (words, id, upright, at, spot, turn, far) in names {
            let at = at + if upright { around(true, far) } else { around(false, far) };
            let half = if id.is_some() { [inner.h / 2.0, inner.w / 2.0] } else { [words.width() / 2.0, inner.w - words.width() / 2.0] };
            let center = if upright { (at, inner.y + half[0]) } else { (inner.x + half[1], at) };
            let (tw, th) = (words.width() + 2.0 * TITLE_PAD, words.height() + TITLE_PAD);
            let (bw, bh) = if turn.abs() == 90.0 { (th, tw) } else { (tw, th) };
            let center = spot.map_or(center, |m| (m.0 + bw / 2.0, m.1 + bh / 2.0));
            let (fill, line) = self.look(s, id, Fill::None, Line { fill: Some(Fill::None), ..Line::default() });
            self.paint(pen, &Shape::rect(Rect { x: center.0 - bw / 2.0, y: center.1 - bh / 2.0, w: bw, h: bh }), &fill, &line);
            let (sin, cos) = turn.to_radians().sin_cos();
            let half = words.height() / 2.0;
            pen.text(&words, (center.0 + sin * half, center.1 - cos * half), 0.5, turn);
        }
    }

    fn grid(&self, pen: &mut Pen, p: &Pair, r: Rect) {
        let mut draw = |line: &Line, at: f64, upright: bool| {
            let shape = if upright { [(at, r.y), (at, r.y + r.h)] } else { [(r.x, at), (r.x + r.w, at)] };
            self.paint(pen, &Shape::line(&shape), &Fill::None, line);
        };
        if let Some(line) = &p.y.small_grid {
            for v in p.scale.small() {
                draw(line, p.value(v, r), p.flat);
            }
        }
        if let Some(line) = &p.y.grid {
            for v in p.scale.marks() {
                draw(line, p.value(v, r), p.flat);
            }
        }
        if let Some(line) = &p.x.grid {
            for at in p.stops(r) {
                draw(line, at, !p.flat);
            }
        }
    }

    /// The axes of a pair, with their marks and their labels.
    fn ruler(&self, pen: &mut Pen, p: &Pair, r: Rect) {
        const MARK: f64 = 3.0;
        const SMALL: f64 = 1.5;
        // Along the values, where the axis of the categories is, and the other way round.
        let zero = p.value(p.scale.cut(p.x.crosses), r);
        let start = p.start(r);
        let mut cross = |axis: &Axis, upright: bool, at: f64, stops: [&[f64]; 2], outside: f64| {
            if axis.gone {
                return;
            }
            let line = if upright { [(at, r.y), (at, r.y + r.h)] } else { [(r.x, at), (r.x + r.w, at)] };
            self.paint(pen, &Shape::line(&line), &Fill::None, &axis.line);
            for (kind, stops, long) in [(&axis.marks[0], stops[0], MARK), (&axis.marks[1], stops[1], SMALL)] {
                let (out, inside) = match kind.as_str() {
                    "out" => (long, 0.0),
                    "in" => (0.0, long),
                    "cross" => (long, long),
                    _ => continue,
                };
                for &v in stops {
                    let (a, b) = (at + outside * out, at - outside * inside);
                    let mark = if upright { [(a, v), (b, v)] } else { [(v, a), (v, b)] };
                    self.paint(pen, &Shape::line(&mark), &Fill::None, &axis.line);
                }
            }
        };
        let values: Vec<f64> = p.scale.marks().iter().map(|v| p.value(*v, r)).collect();
        // Away from the plot: down or to the left, unless it is on the other side.
        let away = |upright: bool, far: bool| if upright == far { 1.0 } else { -1.0 };
        let flat = p.flat;
        let stops = p.stops(r);
        let small = |scale: &Scale| scale.small().iter().map(|v| if std::ptr::eq(scale, &p.scale) { p.value(*v, r) } else { p.along(*v, r) }).collect::<Vec<_>>();
        // Between two categories there is one.
        let halves = if p.scatter() { small(&p.wide) } else { stops.windows(2).map(|w| (w[0] + w[1]) / 2.0).collect() };
        cross(p.y, !flat, start, [&values, &small(&p.scale)], away(!flat, p.value_side()));
        cross(p.x, flat, zero, [&stops, &halves], away(flat, p.category_side()));

        if p.y.shown() {
            let run = &p.y.run;
            let line = tall(run);
            let far = p.value_side();
            let edge = match (p.y.side, flat) {
                (Side::Next, _) => start,
                (_, false) => if far { r.x + r.w } else { r.x },
                (_, true) => if far { r.y } else { r.y + r.h },
            };
            for (text, at) in p.value_texts().iter().zip(&values) {
                let words = Words::plain(text, run);
                if flat {
                    pen.text(&words, (*at, if far { edge - line * 1.52 } else { edge + line * 0.52 }), 0.5, 0.0);
                } else {
                    let gap = line * 0.763;
                    pen.text(&words, (if far { edge + gap } else { edge - gap }, at - line / 2.0), if far { 0.0 } else { 1.0 }, 0.0);
                }
            }
        }
        if !p.x.shown() || p.table && !flat {
            return;
        }
        let run = &p.x.run;
        let line = tall(run);
        let far = p.category_side();
        let edge = match (p.x.side, flat) {
            (Side::Next, _) => zero,
            (_, false) => if far { r.y } else { r.y + r.h },
            (_, true) => if far { r.x + r.w } else { r.x },
        };
        let texts = p.categories();
        let places = p.places(r);
        if flat {
            let slot = r.h / texts.len().max(1) as f64;
            let skip = p.skip(r.h);
            let gap = line * 0.763;
            let most = (slot * skip as f64 / line).floor().max(1.0) as usize;
            for (text, at) in texts.iter().zip(&places).step_by(skip) {
                let mut words = Words::plain(text, run).wrapped(p.widest + 0.5);
                words.lines.truncate(most);
                let half = words.width() / 2.0;
                let x = if far { edge + gap + half } else { edge - gap - half };
                pen.text(&words, (x, at - words.height() / 2.0), 0.5, 0.0);
            }
            return;
        }
        let gap = line * 0.52;
        for (i, (words, at)) in p.folded.iter().zip(&places).enumerate() {
            if i % p.every != 0 {
                continue;
            }
            let top = if far { edge - gap } else { edge + gap };
            match p.turn {
                t if t == 0.0 => pen.text(words, (*at, if far { top - words.height() } else { top }), 0.5, 0.0),
                turn => {
                    let (sin, cos) = turn.to_radians().sin_cos();
                    // The end of the text that is closer to the axis goes under its category.
                    let high = words.height();
                    let at = (at + sin * high / 2.0 + cos * high * 0.32 * -turn.signum(), if far { top - cos * high } else { top });
                    pen.text(words, at, if (turn < 0.0) != far { 1.0 } else { 0.0 }, turn);
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn bars(&self, s: Src, p: &Pair, g: &Group, base: &Run, r: Rect, pen: &mut Pen, labels: &mut Vec<(Label, (f64, f64))>) {
        let places = p.places(r);
        let slot = p.slot(r);
        let count = if g.stacked { 1 } else { g.series.len().max(1) };
        let thick = slot / (count as f64 - (count - 1) as f64 * g.overlap + g.gap);
        let whole = thick * (count as f64 - (count - 1) as f64 * g.overlap);
        let zero = p.scale.cut(if p.scale.log.is_some() { Crosses::Min } else { Crosses::Zero });
        let mut sums = vec![(0.0, 0.0); places.len()];
        for (at, x) in g.series.iter().enumerate() {
            let row = if g.stacked { 0 } else { at };
            for (i, v) in x.values.iter().enumerate() {
                let (Some(v), Some(place)) = (*v, p.index(x, i).and_then(|i| places.get(i).map(|at| (i, *at)))) else { continue };
                let (slot_at, middle) = place;
                let (from, to) = if g.stacked {
                    let v = if g.percent { v / total(g, i) } else { v };
                    let sum = &mut sums[slot_at];
                    let sum = if v < 0.0 { &mut sum.1 } else { &mut sum.0 };
                    let from = *sum;
                    *sum += v;
                    (from, *sum)
                } else {
                    (zero, v)
                };
                let step = thick * (1.0 - g.overlap) * row as f64;
                // Bars that lie down go up, as their axis does.
                let forward = p.flat == p.x.back;
                let side = if forward { middle - whole / 2.0 + step } else { middle + whole / 2.0 - step - thick };
                let (a, b) = (p.value(from, r), p.value(to, r));
                let bar = if p.flat { Rect { x: a.min(b), y: side, w: (a - b).abs(), h: thick } } else { Rect { x: side, y: a.min(b), w: thick, h: (a - b).abs() } };
                let point = x.points.get(&i);
                let mut fill = point.and_then(|p| p.0.clone()).or(x.fill.clone()).unwrap_or(Fill::None);
                let mut line = point.map(|p| &p.1).filter(|l| l.fill.is_some()).unwrap_or(&x.line).clone();
                if v < 0.0 && x.invert && matches!(fill, Fill::Solid(_)) {
                    fill = self.palette().named("bg1").map_or(Fill::None, Fill::Solid);
                    line.fill.get_or_insert(self.palette().named("tx1").map_or(Fill::None, Fill::Solid));
                }
                line.join.get_or_insert("miter");
                self.paint(pen, &Shape::rect(bar), &fill, &line);
                let Some(l) = self.label(s, g, x, i, None, base) else { continue };
                let along = if p.flat { l.words.width() / 2.0 + l.pad.0 + LABEL_GAP } else { l.words.height() / 2.0 + l.pad.1 + LABEL_GAP };
                let out = if b < a || (b == a && !p.flat) { -1.0 } else { 1.0 };
                let end = match l.place.as_str() {
                    "ctr" => (a + b) / 2.0,
                    "inBase" => a + out * along,
                    "inEnd" => b - out * along,
                    "outEnd" => b + out * along,
                    _ if g.stacked => (a + b) / 2.0,
                    _ => b + out * along,
                };
                let across = side + thick / 2.0;
                labels.push((l, if p.flat { (end, across) } else { (across, end) }));
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn lines(&self, s: Src, p: &Pair, g: &Group, base: &Run, r: Rect, pen: &mut Pen, labels: &mut Vec<(Label, (f64, f64))>) {
        let places = p.places(r);
        let mut sums = vec![0.0; places.len()];
        let mut below: Vec<(f64, f64)> = Vec::new();
        let ground = p.value(p.scale.cut(Crosses::Zero), r);
        let mut over = String::new();
        for x in &g.series {
            // Broken where a value is missing.
            let mut runs: Vec<Vec<(usize, (f64, f64))>> = vec![Vec::new()];
            for (i, v) in x.values.iter().enumerate() {
                // On a pile, what is missing is nothing.
                let spot = v.or((g.kind == Kind::Area && g.stacked).then_some(0.0)).and_then(|v| {
                    if g.kind == Kind::Scatter {
                        let across = x.xs.get(i).copied().flatten().unwrap_or((i + 1) as f64);
                        return Some((p.along(across, r), p.value(v, r)));
                    }
                    let at = p.index(x, i)?;
                    let v = if g.percent { v / total(g, i) } else { v };
                    let v = if g.stacked {
                        *sums.get_mut(at)? += v;
                        sums[at]
                    } else {
                        v
                    };
                    Some((*places.get(at)?, p.value(v, r)))
                });
                match spot {
                    Some(at) => runs.last_mut().into_iter().for_each(|r| r.push((i, at))),
                    None => runs.push(Vec::new()),
                }
            }
            if g.kind == Kind::Area {
                let top: Vec<(f64, f64)> = runs.concat().into_iter().map(|p| p.1).collect();
                let (Some(first), Some(last)) = (top.first(), top.last()) else { continue };
                let mut shape = top.clone();
                if g.stacked && !below.is_empty() {
                    shape.extend(below.iter().rev());
                } else {
                    shape.extend([(last.0, ground), (first.0, ground)]);
                }
                self.paint(pen, &Shape::line(&shape).close(), x.fill.as_ref().unwrap_or(&Fill::None), &x.line);
                below = top;
                continue;
            }
            for run in runs.iter().filter(|r| r.len() > 1) {
                let points: Vec<(f64, f64)> = run.iter().map(|p| p.1).collect();
                self.paint(pen, &if x.smooth { smooth(&points) } else { Shape::line(&points) }, &Fill::None, &x.line);
            }
            let mut marks = Pen::default();
            for (i, at) in runs.concat() {
                let own = x.points.get(&i).and_then(|p| p.3.as_ref());
                let mark = match (own, &x.marker) {
                    (Some(own), Some(all)) => {
                        let shape = if own.shape.is_empty() || own.shape == "auto" { all.shape.clone() } else { own.shape.clone() };
                        Some(Marker { shape, size: own.size, fill: own.fill.clone().or(all.fill.clone()), line: if own.line.fill.is_some() { own.line.clone() } else { all.line.clone() } })
                    }
                    (Some(own), None) => Some(own.clone()),
                    (None, all) => all.clone(),
                };
                if let Some(m) = &mark {
                    self.mark(&mut marks, m, at);
                }
                let Some(l) = self.label(s, g, x, i, None, base) else { continue };
                // Without a marker there is room for the usual one.
                let size = LABEL_GAP + mark.map_or(5.0, |m| m.size) / 2.0;
                let (dx, dy) = (l.words.width() / 2.0 + l.pad.0 + size, l.words.height() / 2.0 + l.pad.1 + size);
                let at = match l.place.as_str() {
                    "t" => (at.0, at.1 - dy),
                    "b" => (at.0, at.1 + dy),
                    "l" => (at.0 - dx, at.1),
                    "ctr" => at,
                    _ => (at.0 + dx, at.1),
                };
                labels.push((l, at));
            }
            over.push_str(&marks.defs);
            pen.out.push_str(&marks.out);
        }
        pen.defs.push_str(&over);
    }
}

/// Parts of the whole rounded so that they still add up to it, as Office does: what is left over goes to those that
/// lose the most.
fn even(values: &[Option<f64>], digits: i32) -> Vec<f64> {
    let unit = 100.0 * 10f64.powi(digits);
    let sum: f64 = values.iter().flatten().map(|v| v.abs()).sum();
    let exact: Vec<f64> = values.iter().map(|v| v.map_or(0.0, f64::abs) / if sum > 0.0 { sum } else { 1.0 } * unit).collect();
    let mut out: Vec<f64> = exact.iter().map(|v| (v + 1e-9).round()).collect();
    let left = if sum > 0.0 { (unit - out.iter().sum::<f64>()).round() } else { 0.0 };
    // What is left over or missing goes to those that were rounded the most that way, and of equal ones to the largest.
    let mut order: Vec<usize> = (0..exact.len()).collect();
    let off = |i: usize| ((exact[i] - out[i]) * left.signum() * 1e6).round();
    order.sort_by(|&a, &b| off(b).total_cmp(&off(a)).then((exact[b] * 1e6).round().total_cmp(&(exact[a] * 1e6).round())));
    order.into_iter().take(left.abs() as usize).for_each(|i| out[i] += left.signum());
    out.into_iter().map(|v| v / unit).collect()
}

/// Whether the chart says its style as PowerPoint does since 2010, from 101 to 148. Its usual look is then another.
fn of_2010(s: Src) -> bool {
    style_of(s).is_some_and(|v| v > 100.0)
}

/// Since Office 2010 all of them say it.
fn of_2007(s: Src) -> bool {
    s.doc.root().is_some_and(|r| child(s.doc, r, "roundedCorners").is_none())
}

/// The number of its style. From 101, those of 2010.
fn style_of(s: Src) -> Option<f64> {
    let root = s.doc.root()?;
    let style = |e: Id| s.doc.elements(e).find(|&e| s.doc.local(e) == "style");
    let chosen = s.doc.elements(root).filter(|&e| s.doc.local(e) == "AlternateContent").find_map(|a| style(child(s.doc, a, "Choice")?));
    chosen.or_else(|| style(root)).and_then(|e| num(s, e, "val"))
}

fn total(g: &Group, i: usize) -> f64 {
    let sum: f64 = g.series.iter().filter_map(|x| x.values.get(i).copied().flatten()).map(f64::abs).sum();
    if sum > 0.0 { sum } else { 1.0 }
}

struct Label {
    words: Words,
    /// At its sides, and over and under it.
    pad: (f64, f64),
    fill: Fill,
    line: Line,
    place: String,
    /// From where it would be, in parts of the chart.
    moved: Option<(f64, f64)>,
    /// The size that somebody gave to its box, also in parts of the chart.
    size: Option<(f64, f64)>,
    /// From a label that was moved to what it is about.
    leader: Option<Line>,
    turn: f64,
}

type Spot = (f64, f64, Option<f64>, Option<f64>);

/// Where somebody put it.
fn manual(s: Src, holder: Id, w: f64, h: f64) -> Option<Spot> {
    let m = path(s.doc, holder, &["layout", "manualLayout"])?;
    let (x, y) = (value(s, m, "x")?, value(s, m, "y")?);
    let ends = |mode: &str| word(s, m, mode).as_deref() == Some("edge");
    // Sizes, or the other edge.
    let wide = value(s, m, "w").map(|v| (if ends("wMode") { v - x } else { v }) * w);
    let tall = value(s, m, "h").map(|v| (if ends("hMode") { v - y } else { v }) * h);
    // Without a mode it is how far it was moved, which only labels do.
    (ends("xMode") && ends("yMode") || wide.is_some()).then_some((x * w, y * h, wide, tall))
}

/// Two axes and what is drawn between them. `x` is the one of the categories, also when bars lie down.
struct Table {
    head: Vec<Words>,
    rows: Vec<(Entry, Vec<Words>)>,
    line: f64,
    key: f64,
    long: bool,
    /// Width of the names of the series.
    side: f64,
    flat: bool,
    look: (Fill, Line),
    across: bool,
    down: bool,
    around: bool,
}

impl Table {
    /// What a row has besides its letters.
    const PAD: f64 = 3.35;

    fn wrap(&mut self, slot: f64) {
        self.head.iter_mut().for_each(|w| *w = w.wrapped(slot));
    }
    fn top(&self) -> f64 {
        self.head.iter().map(Words::height).fold(self.line, f64::max) + if self.flat { 0.0 } else { 3.7 }
    }
    fn height(&self) -> f64 {
        self.top() + (self.line + Table::PAD) * self.rows.len() as f64
    }
}

/// A series as a legend shows it.
struct Entry {
    words: Words,
    fill: Fill,
    line: Line,
    marker: Option<Marker>,
    long: bool,
}

struct Pair<'a> {
    x: &'a Axis,
    y: &'a Axis,
    groups: Vec<&'a Group>,
    flat: bool,
    scale: Scale,
    /// Of the horizontal axis of a scatter.
    wide: Scale,
    /// Width of the labels of bars that lie down.
    widest: f64,
    /// Height of those of the others.
    high: f64,
    /// The values are in a table under it.
    table: bool,
    /// Labels of the categories, in lines or cut, and how they are turned.
    folded: Vec<Words>,
    turn: f64,
    every: usize,
    /// First date and how many there are.
    dates: Option<(i64, usize)>,
}

impl<'a> Pair<'a> {
    fn new(x: &'a Axis, y: &'a Axis, g: &'a Group) -> Pair<'a> {
        let none = || Scale { min: 0.0, max: 1.0, step: 1.0, log: None };
        let mut p = Pair { x, y, groups: vec![g], flat: g.flat, scale: none(), wide: none(), widest: 0.0, high: 0.0, table: false, folded: Vec::new(), turn: 0.0, every: 1, dates: None };
        if x.dates {
            /// More days than that would not be seen.
            const MOST: i64 = 40_000;
            let days = |p: &Pair| p.groups[0].series.iter().flat_map(|x| x.xs.iter().flatten().map(|v| p.date(*v))).collect::<Vec<_>>();
            let all = days(&p);
            if let (Some(a), Some(b)) = (all.iter().min(), all.iter().max()) {
                p.dates = (b - a < MOST).then_some((*a, (b - a) as usize + 1));
            }
        }
        p
    }

    /// Number of its day, month or year.
    fn date(&self, serial: f64) -> i64 {
        let (y, m, _) = numbers::day(serial);
        match self.unit() {
            "years" => y,
            "months" => y * 12 + i64::from(m) - 1,
            _ => serial.floor() as i64,
        }
    }
    fn unit(&self) -> &str {
        if let Some(base) = &self.x.base {
            return base;
        }
        // The longest one that keeps the dates apart.
        let Some(x) = self.groups[0].series.first() else { return "days" };
        let mut days: Vec<f64> = x.xs.iter().flatten().copied().collect();
        days.sort_by(f64::total_cmp);
        let least = days.windows(2).map(|w| w[1] - w[0]).filter(|v| *v > 0.0).fold(f64::MAX, f64::min);
        if least >= 365.0 && least < f64::MAX { "years" } else if least >= 28.0 && least < f64::MAX { "months" } else { "days" }
    }

    fn scatter(&self) -> bool {
        self.groups.iter().any(|g| g.kind == Kind::Scatter)
    }
    fn percent(&self) -> bool {
        self.groups.iter().all(|g| g.percent)
    }
    /// Whether the first category is on the axis, and not half a place after it.
    fn centered(&self) -> bool {
        self.y.middle && !self.table && !self.groups.iter().any(|g| g.kind == Kind::Bar)
    }

    /// Smallest and largest of what is drawn.
    fn range(&self) -> (f64, f64) {
        let (mut lo, mut hi) = (f64::MAX, f64::MIN);
        let mut see = |v: f64| (lo, hi) = (lo.min(v), hi.max(v));
        for g in &self.groups {
            if g.percent {
                see(0.0);
                g.series.iter().flat_map(|x| x.values.iter().flatten()).for_each(|v| see(v.signum()));
            } else if g.stacked {
                let count = g.series.iter().map(|x| x.values.len()).max().unwrap_or(0);
                for i in 0..count {
                    let (mut up, mut down) = (0.0, 0.0);
                    for v in g.series.iter().filter_map(|x| x.values.get(i).copied().flatten()) {
                        *if v < 0.0 && g.kind == Kind::Bar { &mut down } else { &mut up } += v;
                        see(up);
                        see(down);
                    }
                }
            } else {
                g.series.iter().flat_map(|x| x.values.iter().flatten()).for_each(|v| see(*v));
            }
        }
        (lo, hi)
    }
    fn across(&self) -> (f64, f64) {
        let mut all = Vec::new();
        for x in self.groups.iter().flat_map(|g| &g.series) {
            all.extend((0..x.values.len()).map(|i| x.xs.get(i).copied().flatten().unwrap_or((i + 1) as f64)));
        }
        all.iter().fold((f64::MAX, f64::MIN), |(lo, hi), v| (lo.min(*v), hi.max(*v)))
    }

    fn value_texts(&self) -> Vec<String> {
        let code = self.y.code.clone().unwrap_or_else(|| {
            if self.percent() {
                return "0%".into();
            }
            self.groups.iter().flat_map(|g| &g.series).map(|x| x.code.clone()).next().unwrap_or_default()
        });
        self.scale.marks().iter().map(|v| numbers::format(*v / self.y.unit_of.0, &code)).collect()
    }

    fn count(&self) -> usize {
        if let Some((_, count)) = self.dates {
            return count;
        }
        self.groups.iter().flat_map(|g| &g.series).map(|x| x.values.len().max(x.cats.len())).max().unwrap_or(0).max(1)
    }

    /// Which place on the axis the point `i` of a series has.
    fn index(&self, x: &Series, i: usize) -> Option<usize> {
        match self.dates {
            Some((from, _)) => usize::try_from(self.date((*x.xs.get(i)?)?) - from).ok(),
            None => Some(i),
        }
    }

    fn categories(&self) -> Vec<String> {
        if self.scatter() {
            // Its own format, or that of its cells.
            let code = self.x.code.clone().or_else(|| self.groups.iter().flat_map(|g| &g.series).map(|x| x.across.clone()).next()).unwrap_or_default();
            return self.wide.marks().iter().map(|v| numbers::format(*v / self.x.unit_of.0, &code)).collect();
        }
        let series = self.groups.iter().flat_map(|g| &g.series).max_by_key(|x| x.cats.len());
        let Some(x) = series else { return Vec::new() };
        let mut all = vec![String::new(); self.count()];
        if let Some((from, count)) = self.dates {
            let code = self.x.code.clone();
            // Every date has its label, also those without a value.
            for (i, slot) in all.iter_mut().enumerate().take(count) {
                let day = from + i as i64;
                let serial = match self.unit() {
                    "years" => first_day(day, 1),
                    "months" => first_day(day.div_euclid(12), day.rem_euclid(12) + 1),
                    _ => day as f64,
                };
                *slot = code.as_ref().map(|c| numbers::format(serial, c)).unwrap_or_default();
            }
            for (i, name) in x.cats.iter().enumerate() {
                if let Some(slot) = self.index(x, i).and_then(|at| all.get_mut(at)) {
                    if code.is_none() {
                        *slot = name.clone();
                    }
                }
            }
            return all;
        }
        for (i, slot) in all.iter_mut().enumerate() {
            *slot = match (x.cats.get(i), &self.x.code, x.xs.get(i).copied().flatten()) {
                (Some(_), Some(code), Some(v)) if !code.is_empty() && code != "General" => numbers::format(v, code),
                (Some(name), ..) => name.clone(),
                _ if x.cats.is_empty() => (i + 1).to_string(),
                _ => String::new(),
            };
        }
        all
    }

    /// Whether the labels of the values are at the right, or over the plot.
    fn value_side(&self) -> bool {
        let far = matches!(self.y.crosses, Crosses::Max);
        let far = far != self.x.back;
        match self.y.side {
            Side::Low => self.x.back,
            Side::High => !self.x.back,
            _ => far,
        }
    }
    /// The same of the categories: over the plot, or at the right.
    fn category_side(&self) -> bool {
        match self.x.side {
            Side::Low => self.y.back,
            Side::High => !self.y.back,
            _ => matches!(self.x.crosses, Crosses::Max) != self.y.back,
        }
    }
    fn far(&self, axis: &Axis) -> bool {
        if std::ptr::eq(axis, self.y) { self.value_side() } else { self.category_side() }
    }

    fn value(&self, v: f64, r: Rect) -> f64 {
        let at = self.scale.at(v).clamp(-10.0, 10.0);
        let at = if self.y.back { 1.0 - at } else { at };
        if self.flat { r.x + r.w * at } else { r.y + r.h * (1.0 - at) }
    }
    fn along(&self, v: f64, r: Rect) -> f64 {
        let at = self.wide.at(v).clamp(-10.0, 10.0);
        r.x + r.w * if self.x.back { 1.0 - at } else { at }
    }
    /// Where the axis of the values stands.
    fn start(&self, r: Rect) -> f64 {
        if self.scatter() {
            return self.along(self.wide.cut(self.y.crosses), r);
        }
        let far = matches!(self.y.crosses, Crosses::Max) != self.x.back;
        match (self.flat, far) {
            (false, false) => r.x,
            (false, true) => r.x + r.w,
            (true, false) => r.y + r.h,
            (true, true) => r.y,
        }
    }
    fn slot(&self, r: Rect) -> f64 {
        let n = self.count() as f64;
        (if self.flat { r.h } else { r.w }) / if self.centered() { (n - 1.0).max(1.0) } else { n }
    }
    /// Middle of each category.
    fn places(&self, r: Rect) -> Vec<f64> {
        if self.scatter() {
            return self.wide.marks().iter().map(|v| self.along(*v, r)).collect();
        }
        let (n, slot) = (self.count(), self.slot(r));
        let half = if self.centered() { 0.0 } else { 0.5 };
        let at = |i: usize| slot * (i as f64 + half);
        (0..n)
            .map(|i| match (self.flat, self.x.back) {
                (false, false) => r.x + at(i),
                (false, true) => r.x + r.w - at(i),
                (true, false) => r.y + r.h - at(i),
                (true, true) => r.y + at(i),
            })
            .collect()
    }
    /// Between a category and the next one.
    fn stops(&self, r: Rect) -> Vec<f64> {
        if self.scatter() || self.centered() {
            return self.places(r);
        }
        let slot = self.slot(r);
        let from = if self.flat { r.y } else { r.x };
        (0..=self.count()).step_by(self.x.mark_skip).map(|i| from + slot * i as f64).collect()
    }

    /// Puts the labels under their categories: in lines, turned, or cut. Returns the height they take.
    /// One of how many labels is seen on an upright axis.
    fn skip(&self, height: f64) -> usize {
        let slot = height / self.count() as f64;
        self.x.skip.unwrap_or(((tall(&self.x.run) / slot).ceil() as usize).max(1))
    }

    fn fold(&mut self, width: f64, room: f64) -> f64 {
        let run = &self.x.run;
        let line = tall(run);
        let texts = self.categories();
        let plain: Vec<Words> = texts.iter().map(|t| Words::plain(t, run)).collect();
        let tallest = |all: &[Words]| all.iter().map(Words::height).fold(line, f64::max);
        if self.scatter() {
            self.folded = plain;
            return line;
        }
        let slot = self.slot(Rect { x: 0.0, y: 0.0, w: width, h: width });
        if let (Some((_, count)), Some(step)) = (self.dates, self.x.major) {
            // So many months are counted in months, and a year is twelve of them.
            let step = step * match (self.unit(), self.x.unit.as_str()) {
                ("months", "years") => 12.0,
                ("days", "months") => 30.0,
                ("days", "years") => 365.0,
                _ => 1.0,
            };
            self.every = (step as usize).clamp(1, count);
        } else if let Some(skip) = self.x.skip {
            self.every = skip;
        }
        let set = self.x.skip.is_some() || self.dates.is_some() && self.x.major.is_some();
        let space = slot * self.every as f64;
        let longest = texts.iter().step_by(self.every).flat_map(|t| t.split_whitespace()).map(|w| wide(w, run)).fold(0.0, f64::max);
        let widest = texts.iter().step_by(self.every).map(|t| wide(t, run)).fold(0.0, f64::max);
        let whole = widest <= space;
        if self.x.turn == Some(0.0) || self.x.turn.is_none() && (whole || longest <= space) {
            if self.x.turn == Some(0.0) && longest > space && !set {
                self.every = ((longest / slot).ceil() as usize).max(1);
            }
            let space = slot * self.every as f64;
            self.folded = plain.iter().map(|w| w.wrapped(space)).collect();
            // Dates and numbers are not broken in lines.
            return tallest(&self.folded).min(room * 0.5);
        }
        let turn = self.x.turn.unwrap_or(if space >= line * std::f64::consts::SQRT_2 { -45.0 } else { -90.0 });
        self.turn = turn;
        if !set {
            self.every = ((line / turn.to_radians().sin().abs().max(0.1) / slot * 0.98).ceil() as usize).max(1);
        }
        let (sin, cos) = turn.to_radians().sin_cos();
        // None takes more than a part of the chart.
        let most = (room * 0.44 - line * cos) / sin.abs().max(0.1);
        self.folded = texts.iter().map(|t| Words::plain(&cut(t, most, run), run)).collect();
        self.folded.iter().map(Words::width).fold(0.0, f64::max) * sin.abs() + if cos > 0.01 { line * cos } else { 0.0 }
    }
}

/// The text without what does not fit, and three dots that say so.
fn cut(text: &str, most: f64, run: &Run) -> String {
    if wide(text, run) <= most {
        return text.into();
    }
    let mut short: Vec<char> = text.chars().collect();
    while short.len() > 1 {
        short.pop();
        // At the end of a word when there is one.
        if text.contains(' ') && short.contains(&' ') && short.last() != Some(&' ') {
            continue;
        }
        let now = format!("{}…", short.iter().collect::<String>().trim_end());
        if wide(&now, run) <= most {
            return now;
        }
    }
    "…".into()
}

/// Serial number of the first day of a month.
fn first_day(year: i64, month: i64) -> f64 {
    let y = year - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146_097 + doe - 719_468 + 25_569) as f64
}

impl Axis {
    fn shown(&self) -> bool {
        !self.gone && self.side != Side::None
    }
}
