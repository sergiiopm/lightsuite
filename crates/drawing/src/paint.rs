//! Fills and lines as SVG. What PowerPoint does with angles, paths, dashes and arrow heads was measured on its pictures.

use crate::color::Color;
use crate::geometry::Outline;
use crate::xml::escape_attr;

pub const PX: f64 = 9525.0;
/// Heads of lines thinner than two points are as large as those of two points.
const THINNEST_HEAD: f64 = 25_400.0;
/// A thinner line is still seen.
const THINNEST_LINE: f64 = 6_700.0;

/// How the colors of a gradient go over the shape.
#[derive(Clone, Copy)]
pub enum Way {
    /// Degrees, if it says so. `scaled`: they are those of a square that is then stretched to the shape.
    Line { angle: Option<f64>, scaled: bool },
    /// From a rectangle, given as what it leaves at each side, out to the circle around the second one, which is usually the shape.
    Circle([f64; 4], [f64; 4]),
    /// The same, out to the edges.
    Rect([f64; 4]),
}

#[derive(Clone)]
pub enum Fill {
    None,
    Solid(Color),
    /// `over`: left, top, width and height of what the colors go over, when it is not the shape.
    Gradient { stops: Vec<(f64, Color)>, way: Way, over: Option<[f64; 4]> },
    /// `effect`: what an SVG filter does to the picture.
    Image { href: String, crop: [f64; 4], into: [f64; 4], alpha: f64, effect: String },
}

#[derive(Clone, Copy)]
pub struct Head {
    pub kind: HeadKind,
    /// As multiples of the width of the line.
    pub width: f64,
    pub length: f64,
}
#[derive(Clone, Copy, PartialEq)]
pub enum HeadKind {
    Triangle,
    Stealth,
    Oval,
    Diamond,
    Arrow,
}

#[derive(Clone, Default)]
pub struct Line {
    pub fill: Option<Fill>,
    pub width: Option<f64>,
    /// Lengths as multiples of the width.
    pub dash: Vec<f64>,
    /// Two lines. Only tables draw it.
    pub double: bool,
    pub round: bool,
    pub join: Option<&'static str>,
    pub head: Option<Head>,
    pub tail: Option<Head>,
}

/// Lengths of the dashes that have a name.
pub fn dash(name: &str) -> Vec<f64> {
    match name {
        "dot" => vec![1.0, 3.0],
        "dash" => vec![4.0, 3.0],
        "lgDash" => vec![8.0, 3.0],
        "dashDot" => vec![4.0, 3.0, 1.0, 3.0],
        "lgDashDot" => vec![8.0, 3.0, 1.0, 3.0],
        "lgDashDotDot" => vec![8.0, 3.0, 1.0, 3.0, 1.0, 3.0],
        "sysDash" => vec![3.0, 1.0],
        "sysDot" => vec![1.0, 1.0],
        "sysDashDot" => vec![3.0, 1.0, 1.0, 1.0],
        "sysDashDotDot" => vec![3.0, 1.0, 1.0, 1.0, 1.0, 1.0],
        _ => Vec::new(),
    }
}

/// The value of `fill` or `stroke`. `id` gives a new name each time.
fn paint(fill: &Fill, w: f64, h: f64, defs: &mut String, id: &dyn Fn() -> String) -> String {
    let (stops, way, over) = match fill {
        Fill::None | Fill::Image { .. } => return "none".into(),
        Fill::Solid(c) => return c.css(),
        Fill::Gradient { stops, .. } if stops.is_empty() => return "none".into(),
        Fill::Gradient { stops, way, over } => (stops, way, over),
    };
    let [left, top, w, h] = over.unwrap_or([0.0, 0.0, w, h]);
    let name = id();
    let list: String = stops.iter().map(|(p, c)| format!("<stop offset=\"{p:.4}\" stop-color=\"{}\"/>", c.css())).collect();
    let (cx, cy) = (left + w / 2.0, top + h / 2.0);
    // Where the colors begin, from what is left at each side.
    let inner = |[l, t, r, b]: [f64; 4]| {
        let between = |from: f64, size: f64, a: f64, b: f64| match (from + size * a, from + size * (1.0 - b)) {
            (a, b) if a <= b => (a, b),
            (a, b) => ((a + b) / 2.0, (a + b) / 2.0),
        };
        let ((l, r), (t, b)) = (between(left, w, l, r), between(top, h, t, b));
        [l, t, r, b]
    };
    match *way {
        Way::Line { angle, scaled } => {
            let (sin, cos) = angle.unwrap_or(0.0).to_radians().sin_cos();
            let (x, y) = if scaled && w > 0.0 && h > 0.0 { (cos * h, sin * w) } else { (cos, sin) };
            let long = x.hypot(y).max(f64::MIN_POSITIVE);
            let (x, y) = (x / long, y / long);
            let half = (w * x.abs() + h * y.abs()) / 2.0;
            defs.push_str(&format!(
                "<linearGradient id=\"{name}\" gradientUnits=\"userSpaceOnUse\" x1=\"{:.0}\" y1=\"{:.0}\" x2=\"{:.0}\" y2=\"{:.0}\">{list}</linearGradient>",
                cx - x * half, cy - y * half, cx + x * half, cy + y * half
            ));
        }
        Way::Circle(rect, [tl, tt, tr, tb]) => {
            let [l, t, r, b] = inner(rect);
            let (cx, cy) = (left + w * (1.0 + tl - tr) / 2.0, top + h * (1.0 + tt - tb) / 2.0);
            let (w, h) = (w * (1.0 - tl - tr), h * (1.0 - tt - tb));
            defs.push_str(&format!(
                "<radialGradient id=\"{name}\" gradientUnits=\"userSpaceOnUse\" cx=\"{cx:.0}\" cy=\"{cy:.0}\" r=\"{:.0}\" fx=\"{:.0}\" fy=\"{:.0}\">{list}</radialGradient>",
                w.hypot(h) / 2.0, (l + r) / 2.0, (t + b) / 2.0
            ));
        }
        Way::Rect(rect) => {
            // A side goes from its edge to the rectangle where the colors begin.
            let [l, t, r, b] = inner(rect);
            let (x0, y0, x1, y1) = (left, top, left + w, top + h);
            let sides = [
                ([(x0, y0), (x1, y0), (r, t), (l, t)], (0.0, t, 0.0, y0)),
                ([(x1, y0), (x1, y1), (r, b), (r, t)], (r, 0.0, x1, 0.0)),
                ([(x1, y1), (x0, y1), (l, b), (r, b)], (0.0, b, 0.0, y1)),
                ([(x0, y1), (x0, y0), (l, t), (l, b)], (l, 0.0, x0, 0.0)),
            ];
            let mut body = format!("<rect x=\"{x0:.0}\" y=\"{y0:.0}\" width=\"{w:.0}\" height=\"{h:.0}\" fill=\"{}\"/>", stops[0].1.css());
            for (points, (ax, ay, bx, by)) in sides {
                if ax == bx && ay == by {
                    continue;
                }
                let side = id();
                defs.push_str(&format!("<linearGradient id=\"{side}\" gradientUnits=\"userSpaceOnUse\" x1=\"{ax:.0}\" y1=\"{ay:.0}\" x2=\"{bx:.0}\" y2=\"{by:.0}\">{list}</linearGradient>"));
                let points: String = points.iter().map(|(x, y)| format!("{x:.0},{y:.0} ")).collect();
                body.push_str(&format!("<polygon points=\"{points}\" fill=\"url(#{side})\"/>"));
            }
            defs.push_str(&format!("<pattern id=\"{name}\" patternUnits=\"userSpaceOnUse\" x=\"{x0:.0}\" y=\"{y0:.0}\" width=\"{w:.0}\" height=\"{h:.0}\"><g transform=\"translate({:.0} {:.0})\" shape-rendering=\"crispEdges\">{body}</g></pattern>", -x0, -y0));
        }
    }
    format!("url(#{name})")
}

/// The marker of an arrow head, and how much of the line it takes the place of.
fn head(h: &Head, width: f64, stroke: &str, name: &str) -> (String, f64) {
    let size = width.max(THINNEST_HEAD);
    let (w, l) = (h.width * size, h.length * size);
    let (cut, body) = match h.kind {
        HeadKind::Triangle => (l * 0.9, format!("<path d=\"M{:.0} {:.0}L0 0L{:.0} {:.0}Z\" fill=\"{stroke}\"/>", -l, -w / 2.0, -l, w / 2.0)),
        HeadKind::Stealth => (l * 0.6, format!("<path d=\"M{:.0} {:.0}L0 0L{:.0} {:.0}L{:.0} 0Z\" fill=\"{stroke}\"/>", -l, -w / 2.0, -l, w / 2.0, -l * 0.65)),
        HeadKind::Oval => (0.0, format!("<ellipse rx=\"{:.0}\" ry=\"{:.0}\" fill=\"{stroke}\"/>", l / 2.0, w / 2.0)),
        HeadKind::Diamond => (0.0, format!("<path d=\"M{0:.0} 0L0 {1:.0}L{2:.0} 0L0 {3:.0}Z\" fill=\"{stroke}\"/>", -l / 2.0, -w / 2.0, l / 2.0, w / 2.0)),
        HeadKind::Arrow => {
            // The outside of the corner is at the end of the line.
            let tip = width / 2.0 * (l.hypot(w / 2.0) / (w / 2.0));
            let body = format!(
                "<path d=\"M{0:.0} {1:.0}L{2:.0} 0L{0:.0} {3:.0}\" fill=\"none\" stroke=\"{stroke}\" stroke-width=\"{width:.0}\" stroke-linecap=\"round\" stroke-linejoin=\"miter\"/>",
                -l - tip / 2.0, -w / 2.0, -tip, w / 2.0
            );
            (tip, body)
        }
    };
    let marker = format!("<marker id=\"{name}\" markerUnits=\"userSpaceOnUse\" overflow=\"visible\" markerWidth=\"{l:.0}\" markerHeight=\"{w:.0}\" refX=\"{:.0}\" refY=\"0\" orient=\"auto-start-reverse\">{body}</marker>", -cut);
    (marker, cut)
}

/// A path without a bit of its start and of its end, where the arrow heads go. Only ends that are straight or curves of
/// Bézier are cut; an arc keeps its length.
fn shorten(d: &str, start: f64, end: f64) -> String {
    let mut steps: Vec<(char, Vec<f64>)> = Vec::new();
    for part in d.split_inclusive(|c: char| c.is_ascii_alphabetic()) {
        let (numbers, letter) = match part.char_indices().last() {
            Some((at, c)) if c.is_ascii_alphabetic() => (&part[..at], Some(c)),
            _ => (part, None),
        };
        if let Some(last) = steps.last_mut() {
            last.1 = numbers.split_ascii_whitespace().filter_map(|n| n.parse().ok()).collect();
        }
        steps.extend(letter.map(|c| (c, Vec::new())));
    }
    if steps.len() < 2 || steps.iter().any(|(c, n)| !matches!(c, 'M' | 'L' | 'C' | 'Q') || n.len() < 2) || steps.iter().filter(|s| s.0 == 'M').count() != 1 {
        return d.into();
    }
    let toward = |from: (f64, f64), to: (f64, f64), by: f64| {
        let long = (to.0 - from.0).hypot(to.1 - from.1);
        let k = if long > 0.0 { (by / long).min(0.95) } else { 0.0 };
        (from.0 + (to.0 - from.0) * k, from.1 + (to.1 - from.1) * k)
    };
    if start > 0.0 {
        let next = (steps[1].1[0], steps[1].1[1]);
        let at = toward((steps[0].1[0], steps[0].1[1]), next, start);
        steps[0].1 = vec![at.0, at.1];
    }
    if end > 0.0 {
        let (at, n) = (steps.len() - 1, steps[steps.len() - 1].1.len());
        let before = if n >= 4 { (steps[at].1[n - 4], steps[at].1[n - 3]) } else { let b = &steps[at - 1].1; (b[b.len() - 2], b[b.len() - 1]) };
        let to = toward((steps[at].1[n - 2], steps[at].1[n - 1]), before, end);
        steps[at].1[n - 2] = to.0;
        steps[at].1[n - 1] = to.1;
    }
    steps.iter().map(|(c, n)| format!("{c}{}", n.iter().map(|v| format!("{v:.2} ")).collect::<String>())).collect()
}

/// An outline with its fill and line, as an SVG of its own.
pub fn draw(o: &Outline, fill: &Fill, line: &Line, w: f64, h: f64, css: &str, id: &dyn Fn() -> String) -> String {
    let mut defs = String::new();
    let inside = paint(fill, w, h, &mut defs, id);
    let width = line.width.unwrap_or(PX).max(THINNEST_LINE);
    let stroke = line.fill.as_ref().map_or("none".into(), |f| paint(f, w, h, &mut defs, id));
    let (mut marks, mut cuts) = (String::new(), [0.0, 0.0]);
    if stroke != "none" {
        for (end, side, cut) in [(&line.head, "start", 0), (&line.tail, "end", 1)] {
            if let Some(end) = end {
                let name = id();
                let (marker, by) = head(end, width, &stroke, &name);
                defs.push_str(&marker);
                cuts[cut] = by;
                marks.push_str(&format!(" marker-{side}=\"url(#{name})\""));
            }
        }
    }
    let mut dash = String::new();
    if !line.dash.is_empty() {
        // The caps are part of the dash.
        let cap = if line.round { 1.0 } else { 0.0 };
        let list: Vec<String> = line.dash.iter().enumerate().map(|(i, n)| format!("{:.0}", width * if i % 2 == 0 { (n - cap).max(0.0) } else { n + cap })).collect();
        dash = format!(" stroke-dasharray=\"{}\" stroke-dashoffset=\"{:.0}\"", list.join(" "), -cap * width / 2.0);
    }
    if line.round {
        dash.push_str(" stroke-linecap=\"round\"");
    }
    let (mut picture, mut body) = (String::new(), String::new());
    if let Fill::Image { href, crop: [l, t, r, b], into: [il, it, ir, ib], alpha, effect } = fill {
        let d: String = o.pieces.iter().filter(|p| p.fill != "none").map(|p| p.d.as_str()).collect();
        let whole = [l, t, r, b, il, it, ir, ib].iter().all(|v| **v == 0.0) && d == format!("M0.00 0.00 L{w:.2} 0.00 L{w:.2} {h:.2} L0.00 {h:.2} Z");
        let clip = if whole {
            String::new()
        } else {
            let name = id();
            defs.push_str(&format!("<clipPath id=\"{name}\"><path transform=\"scale({})\" d=\"{d}\"/></clipPath>", 1.0 / PX));
            format!(" clip-path=\"url(#{name})\"")
        };
        let filter = if effect.is_empty() {
            String::new()
        } else {
            let filter = id();
            defs.push_str(&format!("<filter id=\"{filter}\" color-interpolation-filters=\"sRGB\" x=\"0\" y=\"0\" width=\"1\" height=\"1\">{effect}</filter>"));
            format!(" filter=\"url(#{filter})\"")
        };
        let (bw, bh) = (w * (1.0 - il - ir), h * (1.0 - it - ib));
        let (iw, ih) = (bw / (1.0 - l - r).max(0.001), bh / (1.0 - t - b).max(0.001));
        // In pixels: Chromium cuts large pictures under a scale as small as the one of the paths.
        picture = format!(
            "<g{clip}><image href=\"{}\" x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" opacity=\"{alpha}\"{filter} preserveAspectRatio=\"none\"/></g>",
            escape_attr(href), px(w * il - l * iw), px(h * it - t * ih), px(iw), px(ih)
        );
    }
    // Lines without a fill go on top of the filled pieces.
    let (lines, filled): (Vec<_>, Vec<_>) = o.pieces.iter().partition(|p| p.fill == "none");
    for p in filled.into_iter().chain(lines) {
        // Bevels and folds are the same paint under some black or white.
        let shade = match p.fill.as_str() {
            "darken" => "rgba(0,0,0,.4)",
            "darkenLess" => "rgba(0,0,0,.2)",
            "lighten" => "rgba(255,255,255,.4)",
            "lightenLess" => "rgba(255,255,255,.2)",
            _ => "none",
        };
        if p.fill != "none" && inside != "none" {
            body.push_str(&format!("<path d=\"{}\" fill=\"{inside}\"/>", p.d));
            if shade != "none" {
                body.push_str(&format!("<path d=\"{}\" fill=\"{shade}\"/>", p.d));
            }
        }
        if p.stroke && stroke != "none" {
            let d = if cuts == [0.0, 0.0] { p.d.clone() } else { shorten(&p.d, cuts[0], cuts[1]) };
            body.push_str(&format!("<path d=\"{d}\" fill=\"none\" stroke=\"{stroke}\" stroke-width=\"{width}\" stroke-linejoin=\"{}\"{dash}{marks}/>", line.join.unwrap_or("round")));
        }
    }
    if body.is_empty() && picture.is_empty() {
        return String::new();
    }
    format!(
        "<svg width=\"{}\" height=\"{}\" style=\"left:0;top:0;{css}\"><defs>{defs}</defs>{picture}<g transform=\"scale({})\" stroke-miterlimit=\"8\">{body}</g></svg>",
        px(w.max(PX)), px(h.max(PX)), 1.0 / PX
    )
}

/// A drawing of [`draw`] under some filters.
pub fn filtered(svg: &str, filters: &str, id: &str) -> String {
    let filter = format!("<defs><filter id=\"{id}\" color-interpolation-filters=\"sRGB\">{filters}</filter>");
    svg.replacen("<defs>", &filter, 1).replacen("</defs>", &format!("</defs><g filter=\"url(#{id})\">"), 1).replacen("</svg>", "</g></svg>", 1)
}

/// The shape loses this much from its edge, half of it before the picture starts to fade.
pub fn soft_edge(rad: f64) -> String {
    format!(
        "<feMorphology in=\"SourceAlpha\" operator=\"erode\" radius=\"{0}\"/><feGaussianBlur stdDeviation=\"{1}\" result=\"edge\"/><feComposite in=\"SourceGraphic\" in2=\"edge\" operator=\"in\"/>",
        px(rad * 0.875),
        px(rad * 0.33)
    )
}

pub fn inner_shadow(x: f64, y: f64, blur: f64, color: Color) -> String {
    format!(
        "<feOffset in=\"SourceAlpha\" dx=\"{}\" dy=\"{}\"/><feGaussianBlur stdDeviation=\"{}\" result=\"away\"/><feFlood flood-color=\"{}\"/><feComposite in2=\"away\" operator=\"out\"/><feComposite in2=\"SourceAlpha\" operator=\"in\" result=\"shade\"/><feMerge><feMergeNode in=\"SourceGraphic\"/><feMergeNode in=\"shade\"/></feMerge>",
        px(x),
        px(y),
        px(blur / 2.0),
        color.css()
    )
}

/// Pixels of the page.
pub fn px(v: f64) -> String {
    let s = format!("{:.2}", v / PX);
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_arrow_takes_the_end_of_the_line() {
        assert_eq!(shorten("M0.00 0.00 L100.00 0.00 ", 10.0, 20.0), "M10.00 0.00 L80.00 0.00 ");
        assert_eq!(shorten("M0.00 0.00 C0.00 50.00 100.00 50.00 100.00 0.00 ", 0.0, 10.0), "M0.00 0.00 C0.00 50.00 100.00 50.00 100.00 10.00 ");
        // Closed, or with an arc: as it was.
        for d in ["M0.00 0.00 L10.00 0.00 Z", "M0.00 0.00 A5.00 5.00 0 0 1 10.00 0.00 "] {
            assert_eq!(shorten(d, 1.0, 1.0), d);
        }
    }
}
