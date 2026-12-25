//! Preset and custom geometries: the guide formulas of DrawingML as SVG paths.

use std::collections::HashMap;
use std::sync::OnceLock;

use crate::deck::child;
use crate::xml::{Doc, Id};

const PRESETS: &str = include_str!("../assets/presetShapeDefinitions.xml");

pub struct Piece {
    pub d: String,
    /// `norm`, `none`, `lighten`, `darken`...
    pub fill: String,
    pub stroke: bool,
}

pub struct Outline {
    pub pieces: Vec<Piece>,
    /// Text rectangle: left, top, right, bottom.
    pub text: [f64; 4],
}

fn presets() -> &'static HashMap<&'static str, &'static str> {
    static ALL: OnceLock<HashMap<&'static str, &'static str>> = OnceLock::new();
    ALL.get_or_init(|| {
        let Ok(doc) = Doc::parse(PRESETS) else { return HashMap::new() };
        doc.root().map(|r| doc.elements(r).map(|e| (doc.local(e), &PRESETS[doc.span(e)])).collect()).unwrap_or_default()
    })
}

#[cfg(test)]
pub fn preset_names() -> impl Iterator<Item = &'static str> {
    presets().keys().copied()
}

/// Outline of a preset shape. `adjust` is its `avLst` in the document.
pub fn preset(name: &str, w: f64, h: f64, adjust: Option<(&Doc, Id)>) -> Option<Outline> {
    let doc = Doc::parse(presets().get(name)?).ok()?;
    Some(outline(&doc, doc.root()?, w, h, adjust))
}

pub fn custom(doc: &Doc, geom: Id, w: f64, h: f64) -> Outline {
    outline(doc, geom, w, h, None)
}

/// Where connectors join a preset shape. The order is the one files number them by.
pub fn sites(name: &str, w: f64, h: f64, adjust: Option<(&Doc, Id)>) -> Option<Vec<(f64, f64)>> {
    let doc = Doc::parse(presets().get(name)?).ok()?;
    let root = doc.root()?;
    let mut g = Guides::new(w, h);
    g.read(&doc, child(&doc, root, "avLst"));
    if let Some((d, list)) = adjust {
        g.read(d, Some(list));
    }
    g.read(&doc, child(&doc, root, "gdLst"));
    let at = |c: Id| {
        let pos = child(&doc, c, "pos")?;
        Some((g.get(&doc.plain(pos, "x")?), g.get(&doc.plain(pos, "y")?)))
    };
    Some(doc.elements(child(&doc, root, "cxnLst")?).filter_map(at).collect())
}

struct Guides {
    values: HashMap<String, f64>,
}

impl Guides {
    fn new(w: f64, h: f64) -> Guides {
        let ss = w.min(h);
        let mut values = HashMap::new();
        for (n, v) in [("w", w), ("h", h), ("l", 0.0), ("t", 0.0), ("r", w), ("b", h), ("hc", w / 2.0), ("vc", h / 2.0)] {
            values.insert(n.to_string(), v);
        }
        values.insert("ss".into(), ss);
        values.insert("ls".into(), w.max(h));
        for (n, v) in [("cd2", 180.0), ("cd4", 90.0), ("cd8", 45.0), ("3cd4", 270.0), ("3cd8", 135.0), ("5cd8", 225.0), ("7cd8", 315.0)] {
            values.insert(n.into(), v * 60_000.0);
        }
        for d in [2, 3, 4, 5, 6, 8, 10, 12, 16, 32] {
            values.insert(format!("wd{d}"), w / f64::from(d));
            values.insert(format!("hd{d}"), h / f64::from(d));
            values.insert(format!("ssd{d}"), ss / f64::from(d));
        }
        Guides { values }
    }

    fn get(&self, name: &str) -> f64 {
        self.values.get(name).copied().or_else(|| name.parse().ok()).unwrap_or(0.0)
    }

    fn eval(&self, formula: &str) -> f64 {
        let mut it = formula.split_ascii_whitespace();
        let op = it.next().unwrap_or_default();
        let mut arg = || it.next().map_or(0.0, |a| self.get(a));
        let (x, y, z) = (arg(), arg(), arg());
        let rad = |a: f64| (a / 60_000.0).to_radians();
        match op {
            "val" => x,
            "*/" => div(x * y, z),
            "+-" => x + y - z,
            "+/" => div(x + y, z),
            "?:" => {
                if x > 0.0 {
                    y
                } else {
                    z
                }
            }
            "abs" => x.abs(),
            "sqrt" => x.max(0.0).sqrt(),
            "min" => x.min(y),
            "max" => x.max(y),
            "mod" => (x * x + y * y + z * z).sqrt(),
            "pin" => {
                if y < x {
                    x
                } else if y > z {
                    z
                } else {
                    y
                }
            }
            "sin" => x * rad(y).sin(),
            "cos" => x * rad(y).cos(),
            "tan" => x * rad(y).tan(),
            "at2" => y.atan2(x).to_degrees() * 60_000.0,
            "cat2" => x * z.atan2(y).cos(),
            "sat2" => x * z.atan2(y).sin(),
            _ => 0.0,
        }
    }

    fn read(&mut self, doc: &Doc, list: Option<Id>) {
        let Some(list) = list else { return };
        for g in doc.elements(list) {
            if let (Some(n), Some(f)) = (doc.plain(g, "name"), doc.plain(g, "fmla")) {
                let v = self.eval(&f);
                self.values.insert(n.into_owned(), v);
            }
        }
    }
}

fn div(a: f64, b: f64) -> f64 {
    if b == 0.0 {
        0.0
    } else {
        a / b
    }
}

fn outline(doc: &Doc, geom: Id, w: f64, h: f64, adjust: Option<(&Doc, Id)>) -> Outline {
    let mut g = Guides::new(w, h);
    g.read(doc, child(doc, geom, "avLst"));
    if let Some((d, list)) = adjust {
        g.read(d, Some(list));
    }
    g.read(doc, child(doc, geom, "gdLst"));
    let mut pieces = Vec::new();
    for p in child(doc, geom, "pathLst").into_iter().flat_map(|l| doc.elements(l).collect::<Vec<_>>()) {
        let size = |n: &str| doc.plain(p, n).and_then(|v| v.parse::<f64>().ok()).filter(|v| *v > 0.0);
        let (sx, sy) = (size("w").map_or(1.0, |v| w / v), size("h").map_or(1.0, |v| h / v));
        pieces.push(Piece {
            d: path_data(doc, p, &g, sx, sy),
            fill: doc.plain(p, "fill").map_or_else(|| "norm".into(), |v| v.into_owned()),
            stroke: !doc.plain(p, "stroke").is_some_and(|v| v == "0" || v == "false"),
        });
    }
    let text = child(doc, geom, "rect")
        .map_or([0.0, 0.0, w, h], |r| [("l", 0.0), ("t", 0.0), ("r", w), ("b", h)].map(|(n, d)| doc.plain(r, n).map_or(d, |v| g.get(&v))));
    Outline { pieces, text }
}

fn path_data(doc: &Doc, path: Id, g: &Guides, sx: f64, sy: f64) -> String {
    let mut out = String::new();
    let mut at = (0.0, 0.0);
    for c in doc.elements(path) {
        let points: Vec<(f64, f64)> = doc
            .elements(c)
            .map(|p| (g.get(&doc.plain(p, "x").unwrap_or_default()) * sx, g.get(&doc.plain(p, "y").unwrap_or_default()) * sy))
            .collect();
        let letter = match doc.local(c) {
            "moveTo" => 'M',
            "lnTo" => 'L',
            "quadBezTo" => 'Q',
            "cubicBezTo" => 'C',
            "close" => {
                out.push('Z');
                continue;
            }
            "arcTo" => {
                let get = |n: &str| g.get(&doc.plain(c, n).unwrap_or_default());
                at = arc(&mut out, at, (get("wR"), get("hR")), (sx, sy), get("stAng"), get("swAng"));
                continue;
            }
            _ => continue,
        };
        out.push(letter);
        for p in &points {
            out.push_str(&format!("{:.2} {:.2} ", p.0, p.1));
        }
        at = points.last().copied().unwrap_or(at);
    }
    out
}

/// An arc from the current point. Angles are the ones seen on the ellipse, not
/// its parameter, before the drawing is stretched to its shape. Quarter turns keep SVG from having to choose a side.
fn arc(out: &mut String, at: (f64, f64), (w, h): (f64, f64), (sx, sy): (f64, f64), start: f64, sweep: f64) -> (f64, f64) {
    let param = |a: f64| {
        let turns = (a / 21_600_000.0).floor();
        let a = ((a / 60_000.0).rem_euclid(360.0)).to_radians();
        let t = (w * a.sin()).atan2(h * a.cos());
        t.rem_euclid(std::f64::consts::TAU) + turns * std::f64::consts::TAU
    };
    let (rx, ry) = (w * sx, h * sy);
    let (t0, t1) = (param(start), param(start + sweep));
    let (cx, cy) = (at.0 - rx * t0.cos(), at.1 - ry * t0.sin());
    let steps = ((t1 - t0).abs() / std::f64::consts::FRAC_PI_2).ceil().max(1.0);
    let mut end = at;
    for i in 1..=steps as u32 {
        let t = t0 + (t1 - t0) * f64::from(i) / steps;
        end = (cx + rx * t.cos(), cy + ry * t.sin());
        out.push_str(&format!("A{rx:.2} {ry:.2} 0 0 {} {:.2} {:.2} ", u8::from(sweep > 0.0), end.0, end.1));
    }
    end
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_preset_evaluates_to_finite_numbers() {
        let mut n = 0;
        for name in preset_names() {
            for (w, h) in [(300.0, 200.0), (50.0, 400.0), (0.0, 100.0)] {
                let o = preset(name, w, h, None).unwrap();
                assert!(!o.pieces.is_empty(), "{name}");
                assert!(o.pieces.iter().all(|p| !p.d.contains("NaN") && !p.d.contains("inf")), "{name}");
            }
            n += 1;
        }
        assert!(n >= 186, "{n}");
    }

    #[test]
    fn a_rounded_rectangle() {
        let o = preset("roundRect", 600.0, 600.0, None).unwrap();
        assert!(o.pieces[0].d.starts_with("M0.00 100.00 A100.00 100.00 0 0 1 100.00"), "{}", o.pieces[0].d);
    }
}
