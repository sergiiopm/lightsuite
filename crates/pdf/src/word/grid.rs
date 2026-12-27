//! Tables with lines: from loose lines and fills to rows, columns and merged cells.

use super::model::{Edge, Edges};
use super::paragraphs::{inside, Word};
use super::read::{Area, Fill, Rule};

/// How far two ends can be and still touch.
const NEAR: f32 = 2.2;
/// The small squares that Word draws where two borders meet. They are of no line, and leave a gap in both.
const CORNER: f32 = 3.3;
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
        let same = out[start..].iter_mut().find(|o| (o.at - line.at).abs() <= 1.0 && line.from <= o.to + CORNER && line.to >= o.from - CORNER);
        match same {
            Some(o) => {
                if (line.from - o.to).abs() <= CORNER && line.to - line.from > 4.0 {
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
            Some((at, count)) if n - *at <= 3.6 => {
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

/// Word paints a cell in pieces: a strip at each side as tall as the cell, and between them one piece for each line.
fn whole_cells(mut fills: Vec<Fill>) -> Vec<Fill> {
    let near = |a: f32, b: f32| (a - b).abs() < 0.8;
    let strip = |f: &Fill| f.area[2] - f.area[0] < 9.0 && f.area[3] - f.area[1] > 6.0;
    if fills.len() > 4000 {
        return fills;
    }
    fills.sort_by(|a, b| a.area[0].total_cmp(&b.area[0]).then(a.area[1].total_cmp(&b.area[1])));
    let mut gone = vec![false; fills.len()];
    let mut out = Vec::new();
    for n in 0..fills.len() {
        let first = fills[n];
        if gone[n] || !strip(&first) {
            continue;
        }
        let [_, top, x, low] = first.area;
        let inner = |m: usize, f: &Fill| m != n && !gone[m] && f.color == first.color && near(f.area[0], x) && f.area[1] > top - 0.8 && f.area[3] < low + 0.8 && !strip(f);
        let middle: Vec<usize> = (0..fills.len()).filter(|&m| inner(m, &fills[m])).collect();
        let Some(end) = middle.iter().map(|&m| fills[m].area[2]).reduce(f32::max) else { continue };
        let last = (0..fills.len()).find(|&m| !gone[m] && m != n && fills[m].color == first.color && strip(&fills[m]) && near(fills[m].area[0], end) && near(fills[m].area[1], top) && near(fills[m].area[3], low));
        gone[n] = true;
        middle.iter().chain(&last).for_each(|&m| gone[m] = true);
        out.push(Fill { area: [first.area[0], top, last.map_or(end, |m| fills[m].area[2]), low], ..first });
    }
    out.extend(fills.iter().zip(&gone).filter(|(_, gone)| !**gone).map(|(f, _)| *f));
    out
}

/// The color of the paragraphs of a cell, over the same color of the cell, is not seen.
fn seen(mut fills: Vec<Fill>) -> Vec<Fill> {
    if fills.len() > 4000 {
        return fills;
    }
    let within = |a: &Area, b: &Area| a[0] > b[0] - 0.3 && a[1] > b[1] - 0.3 && a[2] < b[2] + 0.3 && a[3] < b[3] + 0.3;
    let mut n = 0;
    while n < fills.len() {
        let under = fills[..n].iter().rev().find(|f| within(&fills[n].area, &f.area));
        if under.is_some_and(|f| f.color == fills[n].color) {
            fills.remove(n);
        } else {
            n += 1;
        }
    }
    fills
}

/// Under a row with a color, those without any whose words keep to its columns. As lines that nobody draws.
fn rows_under(flat: &[&Line], tall: &[&Line], all: &[(f32, f32)], words: &[Word]) -> Vec<Line> {
    let xs = places(tall.iter().map(|l| l.at).collect());
    if xs.len() < 4 || tall.iter().any(|l| l.edge.is_some()) {
        return vec![];
    }
    let (from, to) = (xs[0], xs[xs.len() - 1]);
    let end = tall.iter().map(|l| l.to).fold(f32::MIN, f32::max);
    let start = tall.iter().filter(|l| l.to > end - 2.0).map(|l| l.from).fold(f32::MIN, f32::max);
    let high = end - start;
    if !(6.0..=60.0).contains(&high) || flat.iter().any(|l| l.at > end + 2.0) {
        return vec![];
    }
    let limit = all.iter().filter(|(at, top)| *top > end + 1.0 && *at > from - 2.0 && *at < to + 2.0).map(|l| l.1).fold(f32::MAX, f32::min);
    let mut under: Vec<&Word> = words.iter().filter(|w| w.middle()[1] > end && w.base < limit && w.x1 > from && w.x0 < to).collect();
    under.sort_by(|a, b| a.base.total_cmp(&b.base));
    let (mut y, mut out) = (end, Vec::new());
    for row in under.chunk_by(|a, b| b.base - a.base < 1.5) {
        let filled = xs.windows(2).filter(|x| row.iter().any(|w| w.middle()[0] > x[0] && w.middle()[0] < x[1])).count();
        let crossed = row.iter().any(|w| w.x0 < from - 1.0 || w.x1 > to + 1.0 || xs[1..xs.len() - 1].iter().any(|x| w.x0 < x - 1.0 && w.x1 > x + 1.0));
        if crossed || filled < 2.max((xs.len() - 1).div_ceil(2)) || row[0].base > y + 1.4 * high || out.len() > 500 {
            break;
        }
        y = (y + high).max(row[0].base + 0.3 * row[0].size);
        out.push(Line { at: y, from, to, edge: None, joints: vec![], objects: vec![] });
    }
    out
}

/// Pairs of groups to join.
fn striped(flat: &[Line], tall: &[Line], of: &mut [usize], words: &[Word]) -> Vec<(usize, usize)> {
    let mut bands: std::collections::BTreeMap<usize, (Vec<f32>, f32, f32, bool)> = Default::default();
    for (m, v) in tall.iter().enumerate() {
        let band = bands.entry(find(of, flat.len() + m)).or_insert((vec![], f32::MAX, f32::MIN, true));
        band.0.push(v.at);
        (band.1, band.2, band.3) = (band.1.min(v.from), band.2.max(v.to), band.3 && v.edge.is_none());
    }
    let mut bands: Vec<(usize, Vec<f32>, f32, f32)> = bands.into_iter().filter(|b| b.1 .3).map(|(n, b)| (n, places(b.0), b.1, b.2)).filter(|b| b.1.len() > 2).collect();
    bands.sort_by(|a, b| a.2.total_cmp(&b.2));
    let mut out = Vec::new();
    for pair in bands.windows(2) {
        let ((n, xs, top, end), (m, others, start, low)) = (&pair[0], &pair[1]);
        let same = xs.len() == others.len() && xs.iter().zip(others).all(|(a, b)| (a - b).abs() < 2.0);
        // As much as two rows more.
        if !same || start - end > 2.2 * (end - top).max(low - start) || start < end {
            continue;
        }
        let between: Vec<&Word> = words.iter().filter(|w| w.middle()[1] > *end && w.middle()[1] < *start && w.x1 > xs[0] && w.x0 < xs[xs.len() - 1]).collect();
        let crossed = between.iter().any(|w| xs[1..xs.len() - 1].iter().any(|x| w.x0 < x - 1.0 && w.x1 > x + 1.0));
        let columns = xs.windows(2).filter(|x| between.iter().any(|w| w.middle()[0] > x[0] && w.middle()[0] < x[1])).count();
        if !crossed && (columns > 1 || start - end < 3.0 && between.is_empty()) {
            out.push((*n, *m));
        }
    }
    out
}

/// Lines alone that close a row without color, over or under the rows of a table that have one.
fn closing(flat: &[Line], tall: &[Line], alone: &[usize], of: &mut [usize], words: &[Word]) -> Vec<(usize, usize)> {
    let mut bands: std::collections::BTreeMap<usize, (Vec<f32>, f32, f32)> = Default::default();
    for (m, v) in tall.iter().enumerate() {
        let band = bands.entry(find(of, flat.len() + m)).or_insert((vec![], f32::MAX, f32::MIN));
        band.0.push(v.at);
        (band.1, band.2) = (band.1.min(v.from), band.2.max(v.to));
    }
    let bands: Vec<(usize, Vec<f32>, f32, f32)> = bands.into_iter().map(|(n, b)| (n, places(b.0), b.1, b.2)).filter(|b| b.1.len() > 2).collect();
    let mut out = Vec::new();
    for &n in alone {
        let line = &flat[n];
        for (group, xs, top, low) in &bands {
            let (from, to) = (xs[0], xs[xs.len() - 1]);
            let (start, end) = if line.at < *top { (line.at, *top) } else { (*low, line.at) };
            if (line.from - from).abs() > 3.0 || (line.to - to).abs() > 3.0 || !(6.0..45.0).contains(&(end - start)) {
                continue;
            }
            let between: Vec<&Word> = words.iter().filter(|w| w.middle()[1] > start && w.middle()[1] < end && w.x1 > from && w.x0 < to).collect();
            let crossed = between.iter().any(|w| xs[1..xs.len() - 1].iter().any(|x| w.x0 < x - 1.0 && w.x1 > x + 1.0));
            let columns = xs.windows(2).filter(|x| between.iter().any(|w| w.middle()[0] > x[0] && w.middle()[0] < x[1])).count();
            if !crossed && columns > 1 {
                out.push((n, *group));
                break;
            }
        }
    }
    out
}

pub fn grids(rules: Vec<Rule>, fills: Vec<Fill>, words: &[Word]) -> Found {
    let fills = whole_cells(seen(fills));
    let mut found = Found::default();
    let (mut flat, mut tall) = (Vec::new(), Vec::new());
    let corner = |a: &Area| a[2] - a[0] <= CORNER && a[3] - a[1] <= CORNER;
    for r in rules.iter().filter(|r| !corner(&r.area)) {
        let [l, t, rr, b] = r.area;
        let edge = Some(Edge { thick: r.thick, color: r.color });
        let line = |at, from, to| Line { at, from, to, edge, joints: vec![], objects: vec![r.object] };
        if r.flat() {
            flat.push(line((t + b) / 2.0, l, rr));
        } else {
            tall.push(line((l + rr) / 2.0, t, b));
        }
    }
    for f in fills.iter().filter(|f| !corner(&f.area)) {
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
        // With another table between them, one ends a table and the other starts the next one.
        let parted = tall.iter().any(|v| v.from > a.at - 1.0 && v.to < b.at + 1.0 && v.at > a.from - 3.0 && v.at < a.to + 3.0);
        // Nor do two lines with nothing between them make a row.
        let empty = b.at - a.at > 30.0 && !words.iter().any(|w| w.middle()[1] > a.at && w.middle()[1] < b.at);
        if !parted && !empty && (a.from - b.from).abs() < 3.0 && (a.to - b.to).abs() < 3.0 && b.at - a.at < 250.0 {
            let (a, b) = (find(&mut of, w[0]), find(&mut of, w[1]));
            of[a] = b;
        }
    }
    // Rows with a color, with others between them that have none: one table, if their columns are the same.
    for (a, b) in striped(&flat, &tall, &mut of, words) {
        let (a, b) = (find(&mut of, a), find(&mut of, b));
        of[a] = b;
    }
    for (a, b) in closing(&flat, &tall, &alone, &mut of, words) {
        let (a, b) = (find(&mut of, a), find(&mut of, b));
        of[a] = b;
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
    let all_tall: Vec<(f32, f32)> = tall.iter().map(|l| (l.at, l.from)).collect();
    let mut left: std::collections::HashSet<u32> = Default::default();
    for (mut flat, tall) in groups.into_values() {
        let more = rows_under(&flat, &tall, &all_tall, words);
        flat.extend(&more);
        let objects: Vec<u32> = flat.iter().chain(&tall).flat_map(|l| l.objects.iter().copied()).collect();
        let area = [
            flat.iter().map(|l| l.from).chain(tall.iter().map(|l| l.at)).fold(f32::MAX, f32::min),
            tall.iter().map(|l| l.from).chain(flat.iter().map(|l| l.at)).fold(f32::MAX, f32::min),
            flat.iter().map(|l| l.to).chain(tall.iter().map(|l| l.at)).fold(f32::MIN, f32::max),
            tall.iter().map(|l| l.to).chain(flat.iter().map(|l| l.at)).fold(f32::MIN, f32::max),
        ];
        let own: Vec<&Word> = words.iter().filter(|w| inside(w.middle(), &area)).collect();
        // Text that goes on past the ends of two loose lines was not put between them.
        let level = |w: &Word| w.middle()[1] > area[1] && w.middle()[1] < area[3];
        let past = |w: &Word| (area[0] > w.x0 + 1.5 && area[0] < w.x1 + 0.6 * w.size) || (area[2] < w.x1 - 1.5 && area[2] > w.x0 - 0.6 * w.size);
        if tall.is_empty() && words.iter().any(|w| level(w) && past(w)) {
            left.extend(objects);
            continue;
        }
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
    if xs.len() == 2 {
        let joints = places(flat.iter().flat_map(|l| l.joints.iter().copied()).collect());
        let times = |x: f32| flat.iter().filter(|l| l.joints.iter().any(|j| (j - x).abs() < 3.0)).count();
        soft = joints.into_iter().filter(|x| times(*x) * 2 >= flat.len() && *x > area[0] + 6.0 && *x < area[2] - 6.0).collect();
        // One row alone needs its lines to say it.
        if soft.is_empty() && ys.len() > 2 {
            soft = gaps(words, area);
        }
        soft.retain(|x| words.iter().filter(|w| w.x0 < x - 1.0 && w.x1 > x + 1.0).count() * 10 <= words.len());
        xs = places(xs.into_iter().chain(soft.iter().copied()).collect());
    }
    if soft.is_empty() && tall.is_empty() {
        return None;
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
    // Between rows with a color, one without any has the same columns, and nothing that says so.
    let ruled = tall.iter().any(|l| l.edge.is_some());
    let bare = |r: usize| !ruled && soft.is_empty() && !tall.iter().any(|l| l.from < ys[r + 1] - 3.0 && l.to > ys[r] + 3.0);
    // Also when only some cells of the row have a color, if the row over it or under it is cut there.
    let clear = |x0: f32, x1: f32, y: f32| !fills.iter().any(|f| f.color != [255; 3] && inside([(x0 + x1) / 2.0, y], &f.area));
    let half = |r: usize, c: usize| {
        let y = (ys[r] + ys[r + 1]) / 2.0;
        let cut = |r: usize| covers(tall, xs[c + 1], ys[r], ys[r + 1]).0;
        !ruled && soft.is_empty() && clear(xs[c], xs[c + 1], y) && clear(xs[c + 1], xs[c + 2], y) && (r > 0 && cut(r - 1) || r + 1 < rows && cut(r + 1))
    };
    let crossed = |x: f32, top: f32, bottom: f32| words.iter().any(|w| w.x0 < x - 1.0 && w.x1 > x + 1.0 && w.middle()[1] > top && w.middle()[1] < bottom);
    for r in 0..rows {
        for c in 0..columns {
            let (x, y) = (xs[c + 1], ys[r + 1]);
            if c + 1 < columns {
                let open = !covers(tall, x, ys[r], y).0;
                let gap = (bare(r) || half(r, c) || soft.iter().any(|s| (s - x).abs() < 3.0)) && !crossed(x, ys[r], y);
                if open && !gap {
                    let (a, b) = (find(&mut of, r * columns + c), find(&mut of, r * columns + c + 1));
                    of[a.max(b)] = a.min(b);
                }
            }
            // The color of a paragraph has a piece for each line.
            let tint = |y: f32| fills.iter().rev().find(|f| inside([(xs[c] + x) / 2.0, y], &f.area)).map(|f| f.color);
            let (covered, edge) = covers(flat, y, xs[c], x);
            let same = columns == 1 && covered && edge.is_none() && tint(y - 2.0) == tint(y + 2.0);
            if r + 1 < rows && (!covered || same) {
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
        Word { x0: x, x1: x + text.len() as f32 * 5.0, glyphs, base, size: 10.0, spaced: true, guessed: false }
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
    fn the_pieces_of_a_shaded_cell_are_one() {
        let fill = |l, r| Fill { area: [l, 0.0, r, 20.0], color: [200; 3], object: 1 };
        let fills = [0.0, 100.0].iter().flat_map(|x| [fill(*x, x + 5.4), fill(x + 5.4, x + 94.6), fill(x + 94.6, x + 100.0)]).collect();
        let found = grids(vec![], fills, &[word(10.0, 14.0, "a"), word(110.0, 14.0, "b")]);
        assert_eq!(found.grids[0].rooms.len(), 2);
        assert_eq!(found.grids[0].rooms[1].behind, Some([200; 3]));
    }

    #[test]
    fn the_color_of_a_paragraph_in_its_cell_makes_no_column() {
        let fill = |l, r| Fill { area: [l, 0.0, r, 20.0], color: [200; 3], object: 1 };
        let found = grids(vec![], vec![fill(0.0, 100.0), fill(5.4, 94.6), fill(100.0, 200.0), fill(105.4, 194.6)], &[word(10.0, 14.0, "a"), word(110.0, 14.0, "b")]);
        assert_eq!(found.grids[0].rooms.len(), 2);
    }

    #[test]
    fn rows_with_a_color_and_without_are_one_table() {
        let fill = |x: f32, y: f32| Fill { area: [x, y, x + 100.0, y + 20.0], color: [200; 3], object: 1 };
        let fills = [0.0, 40.0].iter().flat_map(|y| [fill(0.0, *y), fill(100.0, *y)]).collect();
        let words: Vec<Word> = (0..3).flat_map(|n| [word(10.0, n as f32 * 20.0 + 14.0, "a"), word(110.0, n as f32 * 20.0 + 14.0, "b")]).collect();
        let found = grids(vec![], fills, &words);
        assert_eq!(found.grids.len(), 1);
        assert_eq!((found.grids[0].ys.len(), found.grids[0].rooms.len()), (4, 6));
    }

    #[test]
    fn rows_under_a_row_with_a_color_are_of_its_table() {
        let fills = [0.0, 100.0, 200.0].iter().map(|x| Fill { area: [*x, 0.0, x + 100.0, 20.0], color: [200; 3], object: 1 }).collect();
        let row = |y: f32| [word(10.0, y, "a"), word(110.0, y, "b"), word(210.0, y, "c")];
        let words: Vec<Word> = [row(14.0), row(34.0), row(54.0)].concat().into_iter().chain([word(10.0, 90.0, "text that crosses the sides of the columns")]).collect();
        let found = grids(vec![], fills, &words);
        assert_eq!((found.grids[0].ys.len(), found.grids[0].rooms.len()), (4, 9));
    }

    #[test]
    fn two_loose_lines_shorter_than_the_text_between_them_are_not_a_table() {
        let two = || vec![rule(60.0, 10.0, 120.0, 10.0), rule(60.0, 60.0, 120.0, 60.0)];
        let words = [word(40.0, 30.0, "one"), word(57.0, 30.0, "sentence"), word(100.0, 30.0, "wider"), word(130.0, 30.0, "than")];
        let found = grids(two(), vec![], &words);
        assert_eq!((found.grids.len(), found.rules.len()), (0, 2));
        assert!(grids(two(), vec![], &[word(70.0, 30.0, "inside")]).grids.is_empty());
    }

    #[test]
    fn a_line_over_the_first_color_closes_the_row_of_titles() {
        let fill = |l: f32, r: f32| Fill { area: [l, 30.0, r, 44.0], color: [200; 3], object: 2 };
        let words = [word(15.0, 24.0, "zone"), word(65.0, 24.0, "total"), word(15.0, 40.0, "north"), word(65.0, 40.0, "12")];
        let found = grids(vec![rule(10.0, 14.0, 110.0, 14.0)], vec![fill(10.0, 60.0), fill(60.0, 110.0)], &words);
        assert_eq!(found.grids.len(), 1);
        assert_eq!((found.grids[0].ys.len(), found.grids[0].rooms.len()), (3, 4));
    }

    #[test]
    fn the_line_that_ends_a_table_does_not_join_the_one_after_the_next() {
        let fill = |top: f32, l: f32, r: f32| Fill { area: [l, top, r, top + 14.0], color: [200; 3], object: 2 };
        let row = |base: f32| [word(15.0, base, "zone"), word(65.0, base, "total")];
        // A row without color and one with it, three times, with a line at each end of the first and the last.
        let rules = [14.0, 60.0, 214.0, 260.0].map(|y| rule(10.0, y, 110.0, y)).to_vec();
        let fills = [30.0, 130.0, 230.0].iter().flat_map(|y| [fill(*y, 10.0, 60.0), fill(*y, 60.0, 110.0)]).collect();
        let words: Vec<Word> = [24.0, 40.0, 55.0, 140.0, 224.0, 240.0, 255.0].into_iter().flat_map(row).collect();
        let found = grids(rules, fills, &words);
        assert_eq!(found.grids.len(), 3);
    }

    #[test]
    fn a_line_alone_is_not_a_table() {
        let found = grids(vec![rule(0.0, 20.0, 150.0, 20.0)], vec![], &[word(5.0, 14.0, "a")]);
        assert!(found.grids.is_empty());
        assert_eq!(found.rules.len(), 1);
    }
}
