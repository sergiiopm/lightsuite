//! Text as the outlines of its letters, along a line or between two, as WordArt draws it.

use crate::fonts;

pub type Point = (f64, f64);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Step {
    Move(Point),
    Line(Point),
    Curve(Point, Point, Point),
    Close,
}

/// How the letters of a WordArt are.
#[derive(Debug, Clone, Default)]
pub struct Letters {
    pub font: String,
    pub bold: bool,
    pub italic: bool,
    /// Each one turned, to be read from top to bottom.
    pub upright: bool,
    /// Every one from the base to the top.
    pub tall: bool,
    /// Its room is what fonts say, and not what the letters take.
    pub loose: bool,
    /// Some pairs of letters come closer.
    pub kern: bool,
    /// What each letter takes, as a multiple of what it usually does.
    pub spacing: f64,
}

/// Every how much of a line the outlines can turn, in parts of the size of the letters.
const FINE: f64 = 0.04;
const CURVE: u32 = 6;

pub fn moved(steps: &[Step], f: impl Fn(Point) -> Point) -> Vec<Step> {
    let one = |s: &Step| match *s {
        Step::Move(p) => Step::Move(f(p)),
        Step::Line(p) => Step::Line(f(p)),
        Step::Curve(a, b, c) => Step::Curve(f(a), f(b), f(c)),
        Step::Close => Step::Close,
    };
    steps.iter().map(one).collect()
}

/// As the `d` of a path.
pub fn data(steps: &[Step]) -> String {
    let mut out = String::new();
    for s in steps {
        match s {
            Step::Move(p) => out.push_str(&format!("M{:.0} {:.0} ", p.0, p.1)),
            Step::Line(p) => out.push_str(&format!("L{:.0} {:.0} ", p.0, p.1)),
            Step::Curve(a, b, c) => out.push_str(&format!("C{:.0} {:.0} {:.0} {:.0} {:.0} {:.0} ", a.0, a.1, b.0, b.1, c.0, c.1)),
            Step::Close => out.push('Z'),
        }
    }
    out
}

/// The same with straight lines, each no longer than `most`.
fn straight(steps: &[Step], most: f64) -> Vec<Vec<Point>> {
    let mut out: Vec<Vec<Point>> = Vec::new();
    let line = |to: Point, out: &mut Vec<Vec<Point>>| {
        let Some(part) = out.last_mut() else { return };
        let from = part.last().copied().unwrap_or(to);
        let n = ((to.0 - from.0).hypot(to.1 - from.1) / most).ceil().clamp(1.0, 200.0);
        part.extend((1..=n as u32).map(|i| f64::from(i) / n).map(|t| (from.0 + (to.0 - from.0) * t, from.1 + (to.1 - from.1) * t)));
    };
    for s in steps {
        match *s {
            Step::Move(p) => out.push(vec![p]),
            Step::Line(p) => line(p, &mut out),
            Step::Curve(a, b, c) => {
                let Some(from) = out.last().and_then(|l| l.last()).copied() else { continue };
                for i in 1..=CURVE {
                    let t = f64::from(i) / f64::from(CURVE);
                    let (u, k) = (1.0 - t, |p: f64, a: f64, b: f64, c: f64, t: f64, u: f64| u * u * u * p + 3.0 * u * u * t * a + 3.0 * u * t * t * b + t * t * t * c);
                    line((k(from.0, a.0, b.0, c.0, t, u), k(from.1, a.1, b.1, c.1, t, u)), &mut out);
                }
            }
            Step::Close => {
                if let Some(first) = out.last().and_then(|l| l.first()).copied() {
                    line(first, &mut out);
                }
            }
        }
    }
    out.retain(|l| l.len() > 1);
    out
}

/// A line that text follows, with how far each of its points is.
pub struct Track {
    points: Vec<(f64, Point)>,
}

impl Track {
    /// One for each time that the path begins again.
    pub fn all(steps: &[Step]) -> Vec<Track> {
        let tracks = straight(steps, f64::INFINITY).into_iter().map(|points| {
            let mut long = 0.0;
            let mut last = points[0];
            let points = points.into_iter().map(|p| {
                long += (p.0 - last.0).hypot(p.1 - last.1);
                last = p;
                (long, p)
            });
            Track { points: points.collect() }
        });
        tracks.filter(|t| t.long() > 0.0).collect()
    }

    fn long(&self) -> f64 {
        self.points.last().map_or(0.0, |p| p.0)
    }

    /// The point at a distance, and where the line goes there.
    fn at(&self, far: f64) -> (Point, Point) {
        let i = self.points.partition_point(|p| p.0 < far).clamp(1, self.points.len() - 1);
        let ((a, p), (b, q)) = (self.points[i - 1], self.points[i]);
        let long = (b - a).max(1e-9);
        let way = ((q.0 - p.0) / long, (q.1 - p.1) / long);
        ((p.0 + way.0 * (far - a), p.1 + way.1 * (far - a)), way)
    }
}

struct Line {
    /// The middle of each letter, and its outline.
    letters: Vec<(f64, Vec<Step>)>,
    left: f64,
    right: f64,
    top: f64,
    bottom: f64,
}

fn bounds(steps: &[Step]) -> Option<[f64; 4]> {
    let all: Vec<Point> = straight(steps, f64::INFINITY).into_iter().flatten().collect();
    let edge = |f: fn(f64, f64) -> f64, of: fn(&Point) -> f64| all.iter().map(of).reduce(f);
    Some([edge(f64::min, |p| p.0)?, edge(f64::min, |p| p.1)?, edge(f64::max, |p| p.0)?, edge(f64::max, |p| p.1)?])
}

fn line(text: &str, look: &Letters) -> Option<Line> {
    // Between two letters when they go one under another, and what a space takes.
    const BETWEEN: f64 = 0.4;
    const SPACE: f64 = 0.2;
    let pairs = if look.kern { fonts::kerning(&look.font, look.bold, look.italic) } else { Default::default() };
    let mut last = None;
    let mut letters = Vec::new();
    let mut at = 0.0;
    for c in text.chars() {
        let mut shape = fonts::letter(c, &look.font, look.bold, look.italic)?;
        let mut wide = fonts::width(&c.to_string(), &look.font, look.bold, look.italic);
        if look.upright {
            wide = SPACE;
            if let Some([left, top, right, bottom]) = bounds(&shape) {
                shape = moved(&shape, |(x, y)| (y - top, (left + right) / 2.0 - x));
                wide = bottom - top;
            }
            wide += BETWEEN;
        } else if look.tall {
            if let Some([_, top, _, bottom]) = bounds(&shape) {
                shape = moved(&shape, |(x, y)| (x, (y - bottom) / (bottom - top).max(1e-6)));
            }
        }
        if let Some(near) = last.replace(c).and_then(|l| pairs.get(&(l, c))) {
            at += near;
        }
        letters.push((at + wide / 2.0, moved(&shape, |(x, y)| (x + at, y))));
        at += wide * look.spacing;
    }
    let whole: Vec<Step> = letters.iter().flat_map(|l| l.1.iter().copied()).collect();
    let [left, top, right, bottom] = bounds(&whole)?;
    if look.upright {
        // Their middle is where the others have their base.
        let letters = letters.into_iter().map(|(m, l)| (m, moved(&l, |(x, y)| (x, y - bottom)))).collect();
        return Some(Line { letters, left, right, top: top - bottom, bottom: 0.0 });
    }
    if look.loose {
        let m = fonts::metrics(&look.font);
        return Some(Line { letters, left: 0.0, right: at, top: -m.ascent, bottom: m.descent });
    }
    Some(Line { letters, left, right, top, bottom })
}

/// The outlines of a text on its tracks: each pair holds a line of it from its highest to its lowest letter, and a line of
/// it goes along one alone. None when the letters cannot be read.
pub fn text(lines: &[&str], look: &Letters, steps: &[Step]) -> Option<Vec<Step>> {
    /// From the base of a line to the next one.
    const LEADING: f64 = 1.2;
    let tracks = Track::all(steps);
    let blank = |l: &&&str| !l.trim().is_empty();
    let all: Vec<Line> = lines.iter().filter(blank).map(|l| line(l, look)).collect::<Option<_>>()?;
    if tracks.is_empty() || all.is_empty() {
        return None;
    }
    let pairs = tracks.len().is_multiple_of(2);
    let rooms: Vec<&[Track]> = tracks.chunks(if pairs { 2 } else { 1 }).collect();
    // The lines that do not have a place of their own share the last one.
    let last = rooms.len() - 1;
    let mut out = Vec::new();
    for (r, room) in rooms.iter().enumerate() {
        let of: Vec<&Line> = if r == last { all.iter().skip(r).collect() } else { all.iter().skip(r).take(1).collect() };
        let Some(first) = of.first() else { break };
        let widest = of.iter().map(|l| l.right - l.left).fold(0.0, f64::max).max(1e-6);
        let base = |i: usize| LEADING * i as f64;
        let (top, bottom) = (first.top, base(of.len() - 1));
        let under = bottom + of.last().map_or(0.0, |l| l.bottom);
        for (i, l) in of.iter().enumerate() {
            let begin = l.left - (widest - (l.right - l.left)) / 2.0;
            if let [up, down] = room {
                for (_, letter) in &l.letters {
                    for part in straight(letter, FINE) {
                        let place = |&(x, y): &Point| {
                            let (u, v) = ((x - begin) / widest, (y + base(i) - top) / (under - top).max(1e-6));
                            let (a, b) = (up.at(u * up.long()).0, down.at(u * down.long()).0);
                            (a.0 + (b.0 - a.0) * v, a.1 + (b.1 - a.1) * v)
                        };
                        out.extend(part.iter().enumerate().map(|(n, p)| if n == 0 { Step::Move(place(p)) } else { Step::Line(place(p)) }));
                        out.push(Step::Close);
                    }
                }
            } else {
                let size = room[0].long() / widest;
                // It goes through the middle of the size of the letters, counted from the lowest one.
                let down = 0.5 - fonts::metrics(&look.font).descent;
                for (middle, letter) in &l.letters {
                    let (at, way) = room[0].at((middle - begin) * size);
                    out.extend(moved(letter, |(x, y)| {
                        let (x, y) = ((x - middle) * size, (y + base(i) - bottom + down) * size);
                        (at.0 + x * way.0 - y * way.1, at.1 + x * way.1 + y * way.0)
                    }));
                }
            }
        }
    }
    Some(out)
}
