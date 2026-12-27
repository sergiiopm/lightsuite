//! Tables with lines: from loose lines and fills to rows, columns and merged cells.

use super::model::{Edge, Edges};
use super::paragraphs::{inside, Word};
use super::read::{Area, Fill, Rule};

/// How far two ends can be and still touch.
const NEAR: f32 = 2.2;
const CELLS: usize = 40_000;

#[derive(Clone, Debug, PartialEq)]
pub struct Room {
    pub row: usize,
    pub column: usize,
    pub down: usize,
    pub span: usize,
    pub area: Area,
    pub edges: Edges,
    pub behind: Option<[u8; 3]>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Grid {
    pub area: Area,
    pub xs: Vec<f32>,
    pub ys: Vec<f32>,
    pub rooms: Vec<Room>,
    /// What it is made of.
    pub objects: Vec<u32>,
}

/// A line in one of both directions: where it is, and from where to where.
#[derive(Clone, Debug)]
struct Line {
    at: f32,
    from: f32,
    to: f32,
    /// None for the side of a fill, which is not drawn.
    edge: Option<Edge>,
    /// Where its pieces met.
    joints: Vec<f32>,
    objects: Vec<u32>,
}

#[derive(Default)]
pub struct Found {
    pub grids: Vec<Grid>,
    /// Lines that make no table.
    pub rules: Vec<Rule>,
    pub fills: Vec<Fill>,
    /// Things made of lines that are not a table, such as a chart of bars.
    pub drawings: Vec<(Area, Vec<u32>)>,
}

/// Pieces of the same line, one after the other, are one.
fn join(mut lines: Vec<Line>) -> Vec<Line> {
    lines.sort_by(|a, b| a.at.total_cmp(&b.at).then(a.from.total_cmp(&b.from)));
    let mut out: Vec<Line> = Vec::new();
    // Those that are near the current one in their place.
    let mut start = 0;
    for line in lines {
        while start < out.len() && out[start].at < line.at - 1.0 {
            start += 1;
        }
        let same = out[start..].iter_mut().find(|o| (o.at - line.at).abs() <= 1.0 && line.from <= o.to + NEAR && line.to >= o.from - NEAR);
        match same {
            Some(o) => {
                if (line.from - o.to).abs() <= NEAR && line.to - line.from > 4.0 {
                    o.joints.push((line.from + o.to) / 2.0);
                }
                o.from = o.from.min(line.from);
                o.to = o.to.max(line.to);
                o.edge = o.edge.or(line.edge);
                o.objects.extend(line.objects);
            }
            None => out.push(line),
        }
    }
    out
}

/// Places that are almost the same are one.
fn places(mut all: Vec<f32>) -> Vec<f32> {
    all.sort_by(f32::total_cmp);
    let mut out: Vec<(f32, usize)> = Vec::new();
    for n in all {
        match out.last_mut() {
            Some((at, count)) if n - *at <= 3.0 => {
                *at = (*at * *count as f32 + n) / (*count + 1) as f32;
                *count += 1;
            }
            _ => out.push((n, 1)),
        }
    }
    out.into_iter().map(|o| o.0).collect()
}

fn find(of: &mut [usize], mut n: usize) -> usize {
    while of[n] != n {
        of[n] = of[of[n]];
        n = of[n];
    }
    n
}

pub fn grids(rules: Vec<Rule>, fills: Vec<Fill>, words: &[Word]) -> Found {
    let mut found = Found::default();
    let (mut flat, mut tall) = (Vec::new(), Vec::new());
    for r in &rules {
        let [l, t, rr, b] = r.area;
        let edge = Some(Edge { thick: r.thick, color: r.color });
        let line = |at, from, to| Line { at, from, to, edge, joints: vec![], objects: vec![r.object] };
        if r.flat() {
            flat.push(line((t + b) / 2.0, l, rr));
        } else {
            tall.push(line((l + rr) / 2.0, t, b));
        }
    }
    for f in &fills {
        let [l, t, r, b] = f.area;
        let line = |at, from, to| Line { at, from, to, edge: None, joints: vec![], objects: vec![f.object] };
        flat.extend([line(t, l, r), line(b, l, r)]);
        tall.extend([line(l, t, b), line(r, t, b)]);
    }
    let (flat, tall) = (join(flat), join(tall));
    let count = flat.len() + tall.len();
    let mut of: Vec<usize> = (0..count).collect();
    for (n, h) in flat.iter().enumerate() {
        for (m, v) in tall.iter().enumerate() {
            if v.at >= h.from - NEAR && v.at <= h.to + NEAR && h.at >= v.from - NEAR && h.at <= v.to + NEAR {
                let (a, b) = (find(&mut of, n), find(&mut of, flat.len() + m));
                of[a] = b;
            }
        }
    }
    // Lines alone, one under the other and as long: a table without vertical lines.
    let alone: Vec<usize> = (0..flat.len()).filter(|&n| (0..count).filter(|&m| find(&mut of, m) == find(&mut of, n)).count() == 1).collect();
    for w in alone.windows(2) {
        let (a, b) = (&flat[w[0]], &flat[w[1]]);
        if (a.from - b.from).abs() < 3.0 && (a.to - b.to).abs() < 3.0 && b.at - a.at < 250.0 {
            let (a, b) = (find(&mut of, w[0]), find(&mut of, w[1]));
            of[a] = b;
        }
    }
    let mut groups: std::collections::BTreeMap<usize, (Vec<&Line>, Vec<&Line>)> = Default::default();
    for n in 0..count {
        let group = groups.entry(find(&mut of, n)).or_default();
        if n < flat.len() {
            group.0.push(&flat[n]);
        } else {
            group.1.push(&tall[n - flat.len()]);
        }
    }
    let mut left: std::collections::HashSet<u32> = Default::default();
    for (flat, tall) in groups.into_values() {
        let objects: Vec<u32> = flat.iter().chain(&tall).flat_map(|l| l.objects.iter().copied()).collect();
        let area = [
            flat.iter().map(|l| l.from).chain(tall.iter().map(|l| l.at)).fold(f32::MAX, f32::min),
            tall.iter().map(|l| l.from).chain(flat.iter().map(|l| l.at)).fold(f32::MAX, f32::min),
            flat.iter().map(|l| l.to).chain(tall.iter().map(|l| l.at)).fold(f32::MIN, f32::max),
            tall.iter().map(|l| l.to).chain(flat.iter().map(|l| l.at)).fold(f32::MIN, f32::max),
        ];
        let own: Vec<&Word> = words.iter().filter(|w| inside(w.middle(), &area)).collect();
        match grid(&flat, &tall, area, &own, &fills) {
            Some(rooms) => found.grids.push(Grid { objects, ..rooms }),
            // Bars, axes and their like.
            None if objects.len() >= 8 && area[2] - area[0] > 40.0 && area[3] - area[1] > 40.0 && !tall.is_empty() => found.drawings.push((area, objects)),
            None => left.extend(objects),
        }
    }
    found.rules = rules.into_iter().filter(|r| left.contains(&r.object)).collect();
    found.fills = fills.into_iter().filter(|r| left.contains(&r.object)).collect();
    found
}

fn grid(flat: &[&Line], tall: &[&Line], area: Area, words: &[&Word], fills: &[Fill]) -> Option<Grid> {
    if words.is_empty() || area[2] - area[0] < 12.0 || area[3] - area[1] < 7.0 {
        return None;
    }
    let ys = places(flat.iter().map(|l| l.at).chain([area[1], area[3]]).collect());
    let mut xs = places(tall.iter().map(|l| l.at).chain([area[0], area[2]]).collect());
    // Without lines between columns, the pieces of the others say where they are. Or the gaps of the text.
    let mut soft = Vec::new();
    if xs.len() == 2 && ys.len() > 2 {
        let joints = places(flat.iter().flat_map(|l| l.joints.iter().copied()).collect());
        let times = |x: f32| flat.iter().filter(|l| l.joints.iter().any(|j| (j - x).abs() < 3.0)).count();
        soft = joints.into_iter().filter(|x| times(*x) * 2 >= flat.len() && *x > area[0] + 6.0 && *x < area[2] - 6.0).collect();
        if soft.is_empty() {
            soft = gaps(words, area);
        }
        soft.retain(|x| words.iter().filter(|w| w.x0 < x - 1.0 && w.x1 > x + 1.0).count() * 10 <= words.len());
        if soft.is_empty() && tall.is_empty() {
            return None;
        }
        xs = places(xs.into_iter().chain(soft.iter().copied()).collect());
    }
    let (columns, rows) = (xs.len() - 1, ys.len() - 1);
    if columns == 0 || rows == 0 || columns * rows > CELLS {
        return None;
    }
    // A letter cut by a line that should be the side of a cell: it is not a table.
    let across = |w: &&&Word| tall.iter().any(|v| v.edge.is_some() && v.at > w.x0 + 1.5 && v.at < w.x1 - 1.5 && v.from < w.base - 0.5 * w.size && v.to > w.base);
    if words.iter().filter(across).count() * 5 > words.len() {
        return None;
    }
    let covers = |lines: &[&Line], at: f32, from: f32, to: f32| {
        let mut covered = 0.0;
        let mut edge = None;
        for l in lines.iter().filter(|l| (l.at - at).abs() <= 3.0) {
            let shared = l.to.min(to) - l.from.max(from);
            if shared > 0.0 {
                covered += shared;
                edge = edge.or(l.edge);
            }
        }
        (covered > 0.6 * (to - from), edge)
    };
    let mut of: Vec<usize> = (0..columns * rows).collect();
    let crossed = |x: f32, top: f32, bottom: f32| words.iter().any(|w| w.x0 < x - 1.0 && w.x1 > x + 1.0 && w.middle()[1] > top && w.middle()[1] < bottom);
    for r in 0..rows {
        for c in 0..columns {
            let (x, y) = (xs[c + 1], ys[r + 1]);
            if c + 1 < columns {
                let open = !covers(tall, x, ys[r], y).0;
                let gap = soft.iter().any(|s| (s - x).abs() < 3.0) && !crossed(x, ys[r], y);
                if open && !gap {
                    let (a, b) = (find(&mut of, r * columns + c), find(&mut of, r * columns + c + 1));
                    of[a.max(b)] = a.min(b);
                }
            }
            if r + 1 < rows && !covers(flat, y, xs[c], x).0 {
                let (a, b) = (find(&mut of, r * columns + c), find(&mut of, (r + 1) * columns + c));
                of[a.max(b)] = a.min(b);
            }
        }
    }
    let mut boxes: std::collections::BTreeMap<usize, [usize; 4]> = Default::default();
    for n in 0..columns * rows {
        let (r, c) = (n / columns, n % columns);
        let b = boxes.entry(find(&mut of, n)).or_insert([r, c, r, c]);
        *b = [b[0].min(r), b[1].min(c), b[2].max(r), b[3].max(c)];
    }
    // What is not a rectangle becomes one, and takes in what it touches.
    let mut boxes: Vec<[usize; 4]> = boxes.into_values().collect();
    while let Some((a, b)) = (0..boxes.len()).flat_map(|a| (a + 1..boxes.len()).map(move |b| (a, b))).find(|&(a, b)| {
        let (a, b) = (boxes[a], boxes[b]);
        a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
    }) {
        let other = boxes.remove(b);
        let b = &mut boxes[a];
        *b = [b[0].min(other[0]), b[1].min(other[1]), b[2].max(other[2]), b[3].max(other[3])];
        if boxes.len() > 3000 {
            return None;
        }
    }
    boxes.sort_unstable();
    let rooms = boxes
        .into_iter()
        .map(|[r0, c0, r1, c1]| {
            let area = [xs[c0], ys[r0], xs[c1 + 1], ys[r1 + 1]];
            let side = |lines, at, from, to| covers(lines, at, from, to).1;
            let edges = [side(flat, area[1], area[0], area[2]), side(tall, area[2], area[1], area[3]), side(flat, area[3], area[0], area[2]), side(tall, area[0], area[1], area[3])];
            let whole = (area[2] - area[0]) * (area[3] - area[1]);
            let behind = fills.iter().rev().find(|f| {
                let (w, h) = (f.area[2].min(area[2]) - f.area[0].max(area[0]), f.area[3].min(area[3]) - f.area[1].max(area[1]));
                w > 0.0 && h > 0.0 && w * h > 0.7 * whole
            });
            Room { row: r0, column: c0, down: r1 - r0 + 1, span: c1 - c0 + 1, area, edges, behind: behind.map(|f| f.color).filter(|c| *c != [255; 3]) }
        })
        .collect();
    Some(Grid { area, xs, ys, rooms, objects: Vec::new() })
}

/// Places between columns of text that no word crosses, in the middle of each gap.
pub fn gaps(words: &[&Word], area: Area) -> Vec<f32> {
    let mut spans: Vec<(f32, f32)> = words.iter().map(|w| (w.x0, w.x1)).collect();
    spans.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = Vec::new();
    let mut end = f32::MAX;
    for (from, to) in spans {
        if end < f32::MAX && from - end > 7.0 && from > area[0] {
            // The text of a column starts at its left more often than it ends at its right.
            out.push(from - 5.4_f32.min((from - end) / 2.0));
        }
        end = if end == f32::MAX { to } else { end.max(to) };
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::word::paragraphs::Glyph;

    fn word(x: f32, base: f32, text: &str) -> Word {
        let glyphs: Vec<Glyph> = text.chars().enumerate().map(|(n, code)| Glyph { code, format: 0, x0: x + n as f32 * 5.0, x1: x + n as f32 * 5.0 + 5.0 }).collect();
        Word { x0: x, x1: x + text.len() as f32 * 5.0, glyphs, base, size: 10.0, spaced: true }
    }

    fn rule(l: f32, t: f32, r: f32, b: f32) -> Rule {
        Rule { area: [l, t, r, b], thick: 0.5, color: [0; 3], object: 1 }
    }

    /// Three rows of 20 and columns at 0, 50 and 150.
    fn lines() -> Vec<Rule> {
        let flat = (0..4).map(|n| rule(0.0, n as f32 * 20.0, 150.0, n as f32 * 20.0));
        flat.chain([0.0, 50.0, 150.0].map(|x| rule(x, 0.0, x, 60.0))).collect()
    }

    #[test]
    fn lines_make_rows_and_columns() {
        let found = grids(lines(), vec![], &[word(5.0, 14.0, "a"), word(55.0, 14.0, "b")]);
        assert_eq!(found.grids.len(), 1);
        assert_eq!((found.grids[0].xs.len(), found.grids[0].ys.len(), found.grids[0].rooms.len()), (3, 4, 6));
        assert!(found.grids[0].rooms.iter().all(|r| r.edges.iter().all(Option::is_some)));
    }

    #[test]
    fn a_line_that_is_missing_merges_cells() {
        let mut rules = lines();
        // The line between both columns starts under the first row.
        rules[5].area[1] = 20.0;
        let found = grids(rules, vec![], &[word(5.0, 14.0, "title")]);
        let first = &found.grids[0].rooms[0];
        assert_eq!((first.span, first.down, found.grids[0].rooms.len()), (2, 1, 5));
    }

    #[test]
    fn only_lines_under_the_rows_are_enough_with_gaps_in_the_text() {
        let rules = (0..4).map(|n| rule(0.0, n as f32 * 20.0, 150.0, n as f32 * 20.0)).collect();
        let words: Vec<Word> = (0..3).flat_map(|n| [word(5.0, n as f32 * 20.0 + 14.0, "name"), word(80.0, n as f32 * 20.0 + 14.0, "value")]).collect();
        let found = grids(rules, vec![], &words);
        assert_eq!((found.grids[0].xs.len(), found.grids[0].rooms.len()), (3, 6));
    }

    #[test]
    fn a_line_alone_is_not_a_table() {
        let found = grids(vec![rule(0.0, 20.0, 150.0, 20.0)], vec![], &[word(5.0, 14.0, "a")]);
        assert!(found.grids.is_empty());
        assert_eq!(found.rules.len(), 1);
    }
}
