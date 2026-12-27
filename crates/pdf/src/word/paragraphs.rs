//! From letters to words, lines and paragraphs. Only numbers: no PDFium.

use super::model::*;
use super::read::Area;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Glyph {
    pub code: char,
    pub format: u32,
    pub x0: f32,
    pub x1: f32,
}

/// Letters without a space between them, on the same line and of the same size.
#[derive(Clone, Debug, PartialEq)]
pub struct Word {
    pub glyphs: Vec<Glyph>,
    pub x0: f32,
    pub x1: f32,
    /// Where its letters stand.
    pub base: f32,
    pub size: f32,
    /// There was a space after it.
    pub spaced: bool,
    /// PDFium guesses that there was one.
    pub guessed: bool,
}

impl Word {
    pub fn top(&self) -> f32 {
        self.base - 0.8 * self.size
    }

    pub fn bottom(&self) -> f32 {
        self.base + 0.2 * self.size
    }

    pub fn text(&self) -> String {
        self.glyphs.iter().map(|g| g.code).collect()
    }

    pub fn middle(&self) -> [f32; 2] {
        [(self.x0 + self.x1) / 2.0, self.base - 0.3 * self.size]
    }

    /// The letters of a word that is read from the right, in the order that they are read, whatever the one of the file.
    pub fn from_the_right(&mut self) {
        if self.glyphs.iter().all(|g| g.code.is_alphabetic() || !g.code.is_alphanumeric()) && self.rtl() && !self.glyphs.iter().any(|g| g.code.is_ascii_alphabetic()) {
            self.glyphs.sort_by(|a, b| b.x0.total_cmp(&a.x0));
        }
    }

    fn rtl(&self) -> bool {
        self.glyphs.iter().any(|g| from_right(g.code))
    }
}

/// A letter that is written from right to left.
pub fn from_right(code: char) -> bool {
    matches!(code, '\u{590}'..='\u{8FF}' | '\u{FB1D}'..='\u{FDFF}' | '\u{FE70}'..='\u{FEFF}')
}

pub fn inside(p: [f32; 2], a: &Area) -> bool {
    p[0] >= a[0] && p[0] <= a[2] && p[1] >= a[1] && p[1] <= a[3]
}

fn overlap(a: (f32, f32), b: (f32, f32)) -> f32 {
    (a.1.min(b.1) - a.0.max(b.0)).max(0.0)
}

/// Words of one line with no wide gap between them.
#[derive(Clone, Debug, PartialEq)]
pub struct Segment {
    pub words: Vec<Word>,
    pub x0: f32,
    pub x1: f32,
    pub base: f32,
    pub size: f32,
}

impl Segment {
    fn of(mut words: Vec<Word>) -> Segment {
        if words.iter().filter(|w| w.rtl()).count() * 2 > words.len() {
            from_the_right(&mut words);
        }
        let x0 = words.iter().map(|w| w.x0).fold(f32::MAX, f32::min);
        let x1 = words.iter().map(|w| w.x1).fold(f32::MIN, f32::max);
        let (size, base) = main_line(words.iter());
        Segment { words, x0, x1, base, size }
    }

    pub fn top(&self) -> f32 {
        self.base - 0.8 * self.size
    }

    pub fn bottom(&self) -> f32 {
        self.base + 0.2 * self.size
    }

    pub fn text(&self) -> String {
        let mut out = String::new();
        for (n, word) in self.words.iter().enumerate() {
            out += &word.text();
            if self.words.get(n + 1).is_some_and(|next| apart(word, next)) {
                out.push(' ');
            }
        }
        out
    }
}

/// The same with the words of a line. Those of the other direction keep theirs when several are together.
fn from_the_right(words: &mut [Word]) {
    words.sort_by(|a, b| b.x0.total_cmp(&a.x0));
    let mut n = 0;
    while n < words.len() {
        let end = words[n..].iter().position(Word::rtl).map_or(words.len(), |at| n + at);
        words[n..end].reverse();
        n = end + 1;
    }
    // The space of the file was after the word that was drawn before, which may be another one now.
    let last = words.len() - 1;
    words[..last].iter_mut().for_each(|w| w.guessed = true);
}

/// The size and the place of the letters that make most of a line.
fn main_line<'a>(words: impl Iterator<Item = &'a Word>) -> (f32, f32) {
    let mut sizes: Vec<(f32, f32, usize)> = Vec::new();
    for w in words {
        match sizes.iter_mut().find(|s| (s.0 - w.size).abs() < 0.3 && (s.1 - w.base).abs() < 0.12 * w.size) {
            Some(s) => s.2 += w.glyphs.len(),
            None => sizes.push((w.size, w.base, w.glyphs.len())),
        }
    }
    sizes.into_iter().max_by(|a, b| (a.2 as f32 * a.0).total_cmp(&(b.2 as f32 * b.0))).map_or((10.0, 0.0), |s| (s.0, s.1))
}

/// Whether there is a space between two words that are one after the other on a line.
fn apart(a: &Word, b: &Word) -> bool {
    let gap = (b.x0 - a.x1).max(a.x0 - b.x1);
    a.spaced && gap > -0.1 * a.size || a.guessed && gap > 0.09 * a.size || gap > 0.17 * a.size.max(b.size)
}

/// Joins words in lines, and breaks those lines at wide gaps.
pub fn segments(words: Vec<Word>) -> Vec<Segment> {
    let mut runs: Vec<Vec<Word>> = Vec::new();
    for word in words {
        if let Some(last) = runs.last().and_then(|r| r.last()) {
            let shared = overlap((last.top(), last.bottom()), (word.top(), word.bottom()));
            let gap = (word.x0 - last.x1).max(last.x0 - word.x1);
            let size = last.size.max(word.size);
            let most = if last.spaced { 1.9 } else { 0.9 } * size;
            // Backwards only when it is written from right to left.
            let forward = word.x0 >= last.x1 - 0.5 * size || last.rtl() || word.rtl();
            if shared > 0.5 * last.size.min(word.size) && gap < most && forward {
                runs.last_mut().expect("just seen").push(word);
                continue;
            }
        }
        runs.push(vec![word]);
    }
    let mut out: Vec<Segment> = runs.into_iter().map(Segment::of).collect();
    out.sort_by(|a, b| a.base.total_cmp(&b.base).then(a.x0.total_cmp(&b.x0)));
    // What the file has in another order, as a small number over the line.
    let mut n = 0;
    while n < out.len() {
        let near = (n + 1..out.len()).take_while(|&m| out[m].top() < out[n].bottom()).find(|&m| {
            let (a, b) = (&out[n], &out[m]);
            // A letter as tall as several lines is of none of them yet.
            if a.size.max(b.size) > 1.9 * a.size.min(b.size) {
                return false;
            }
            let gap = (b.x0 - a.x1).max(a.x0 - b.x1);
            overlap((a.top(), a.bottom()), (b.top(), b.bottom())) > 0.45 * a.size.min(b.size) && gap > -0.3 * a.size.min(b.size) && gap < 0.75 * a.size.max(b.size)
        });
        match near {
            Some(m) => {
                let other = out.remove(m);
                let mut words = std::mem::take(&mut out[n].words);
                if other.x0 < out[n].x0 {
                    words.splice(0..0, other.words);
                } else {
                    words.extend(other.words);
                }
                out[n] = Segment::of(words);
            }
            None => n += 1,
        }
    }
    // And what it draws later between the words of a line, as the commas of some lists.
    let mut n = 0;
    while n < out.len() {
        let own = &out[n];
        let found = (n + 1..out.len()).take_while(|&m| out[m].top() < own.bottom()).find_map(|m| {
            let other = &out[m];
            let (least, most) = (own.size.min(other.size), own.size.max(other.size));
            let level = overlap((own.top(), own.bottom()), (other.top(), other.bottom())) > 0.45 * least && most < 1.9 * least;
            if !level || overlap((own.x0, own.x1), (other.x0, other.x1)) == 0.0 {
                return None;
            }
            let mut words: Vec<&Word> = own.words.iter().chain(&other.words).collect();
            words.sort_by(|a, b| a.x0.total_cmp(&b.x0));
            let free = words.windows(2).all(|w| w[1].x0 > w[0].x1 - 0.15 * least) && !words.iter().any(|w| w.rtl());
            free.then(|| (m, words.into_iter().cloned().collect()))
        });
        match found {
            Some((m, words)) => {
                out[n] = Segment::of(words);
                out.remove(m);
            }
            None => n += 1,
        }
    }
    out
}

/// Words of a justified line can be far from each other, and all of them the same.
fn even_gaps(row: &[Segment]) -> bool {
    let gaps: Vec<f32> = row.windows(2).map(|w| w[1].x0 - w[0].x1).collect();
    let all = row.iter().flat_map(|s| s.words.windows(2).map(|w| w[1].x0 - w[0].x1)).chain(gaps.iter().copied());
    let real = row[..row.len() - 1].iter().all(|s| s.words.last().is_some_and(|w| w.spaced));
    // One gap alone says nothing.
    if row.iter().map(|s| s.words.len()).sum::<usize>() < 4 {
        return false;
    }
    let (least, most) = all.fold((f32::MAX, f32::MIN), |m, g| (m.0.min(g), m.1.max(g)));
    real && most - least < 0.12 * row[0].size && most < 9.0 * row[0].size
}

/// A letter as tall as several lines, at the start of a paragraph, is the first one of its first line.
pub fn lower_capitals(segments: &mut Vec<Segment>) {
    let mut n = 0;
    while n < segments.len() {
        let big = &segments[n];
        let letters: usize = big.words.iter().map(|w| w.glyphs.len()).sum();
        let (x1, size, top, low) = (big.x1, big.size, big.top(), big.bottom());
        let capital = letters <= 2 && size > 18.0 && big.words[0].glyphs.iter().all(|g| g.code.is_uppercase());
        let beside: Vec<usize> = (0..segments.len())
            .filter(|&m| m != n && capital && segments[m].size < 0.55 * size && segments[m].x0 > x1 - 0.1 * size && segments[m].x0 < x1 + 0.6 * size && segments[m].base > top && segments[m].base < low + 0.1 * size)
            .collect();
        let Some(&first) = beside.iter().min_by(|a, b| segments[**a].base.total_cmp(&segments[**b].base)).filter(|_| beside.len() > 1) else {
            n += 1;
            continue;
        };
        let left = segments[n].x0;
        let mut words = std::mem::take(&mut segments[n].words);
        let (base, own) = (segments[first].base, segments[first].size);
        for w in &mut words {
            (w.base, w.size, w.spaced, w.guessed) = (base, own, false, false);
            w.x1 = segments[first].x0;
            w.x0 = left;
            let next = segments[first].words[0].glyphs[0].format;
            w.glyphs.iter_mut().for_each(|g| g.format = next);
        }
        segments[first].words.splice(0..0, words);
        beside.iter().for_each(|&m| segments[m].x0 = left);
        segments.remove(n);
    }
}

/// What stands on the same line, from left to right.
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub parts: Vec<Segment>,
    pub x0: f32,
    pub x1: f32,
    pub base: f32,
    pub size: f32,
}

impl Line {
    pub fn of(mut parts: Vec<Segment>) -> Line {
        parts.sort_by(|a, b| a.x0.total_cmp(&b.x0));
        let (size, base) = main_line(parts.iter().flat_map(|p| &p.words));
        let x1 = parts.iter().map(|p| p.x1).fold(f32::MIN, f32::max);
        Line { x0: parts.first().map_or(0.0, |p| p.x0), x1, parts, base, size }
    }

    pub fn top(&self) -> f32 {
        self.base - 0.8 * self.size
    }

    pub fn bottom(&self) -> f32 {
        self.base + 0.2 * self.size
    }

    pub fn words(&self) -> impl Iterator<Item = &Word> {
        self.parts.iter().flat_map(|p| &p.words)
    }

    pub fn text(&self) -> String {
        self.parts.iter().map(Segment::text).collect::<Vec<_>>().join("\t")
    }

    fn first_word(&self) -> f32 {
        self.words().next().map_or(0.0, |w| w.x1 - w.x0)
    }

    fn middle(&self) -> f32 {
        (self.x0 + self.x1) / 2.0
    }

    fn rtl(&self) -> bool {
        let count = self.words().filter(|w| w.rtl()).count();
        count * 2 > self.words().count()
    }

    fn all(&self, formats: &Formats, is: impl Fn(&Format) -> bool) -> bool {
        self.words().flat_map(|w| &w.glyphs).all(|g| is(formats.get(g.format)))
    }
}

pub fn lines(segments: Vec<Segment>) -> Vec<Line> {
    let mut rows: Vec<Vec<Segment>> = Vec::new();
    for s in segments {
        let place = rows.iter_mut().rev().take(6).find(|row| {
            let main = row.iter().max_by(|a, b| a.size.total_cmp(&b.size)).expect("never empty");
            overlap((main.top(), main.bottom()), (s.top(), s.bottom())) > 0.55 * main.size.min(s.size)
                && row.iter().all(|r| overlap((r.x0, r.x1), (s.x0, s.x1)) < 0.5 * (s.x1 - s.x0).min(r.x1 - r.x0).max(0.1))
        });
        match place {
            Some(row) => row.push(s),
            None => rows.push(vec![s]),
        }
    }
    let merged = rows.into_iter().map(|mut row| {
        row.sort_by(|a, b| a.x0.total_cmp(&b.x0));
        if row.len() > 1 && even_gaps(&row) {
            row = vec![Segment::of(row.into_iter().flat_map(|s| s.words).collect())];
        }
        row
    });
    let mut out: Vec<Line> = merged.map(Line::of).collect();
    out.sort_by(|a, b| a.base.total_cmp(&b.base));
    out
}

/// Where some text can be: its left and its right.
#[derive(Clone, Copy, Debug)]
pub struct Room {
    pub left: f32,
    pub right: f32,
    pub page: usize,
}

/// What is known of the whole document before cutting its paragraphs.
#[derive(Clone, Debug)]
pub struct Habits {
    /// From line to line, for each point of size.
    pub lead: f32,
    /// Words divided at the end of a line are joined again.
    pub divides: bool,
    /// Words of the document, in lower case.
    pub words: std::collections::HashSet<String>,
}

impl Default for Habits {
    fn default() -> Habits {
        Habits { lead: 1.22, divides: true, words: Default::default() }
    }
}

const HYPHENS: [char; 4] = ['\u{2}', '\u{FFFE}', '\u{AD}', '-'];

/// The bullets that word processors use, also with the codes of Symbol and Wingdings.
pub fn bullet(word: &str) -> Option<&'static str> {
    let mut chars = word.chars();
    let (Some(c), None) = (chars.next(), chars.next()) else { return None };
    Some(match c {
        '\u{2022}' | '\u{F0B7}' | '\u{B7}' | '\u{25CF}' | '\u{2219}' | '\u{F06C}' | '\u{26AB}' => "\u{2022}",
        '\u{25E6}' | '\u{25CB}' | '\u{F06F}' => "o",
        '\u{25AA}' | '\u{25A0}' | '\u{F0A7}' | '\u{F06E}' | '\u{25FE}' => "\u{25AA}",
        '\u{F0D8}' | '\u{27A2}' | '\u{25B8}' | '\u{25BA}' | '\u{203A}' => "\u{27A2}",
        '\u{F0FC}' | '\u{2713}' | '\u{2714}' => "\u{2713}",
        '\u{F076}' | '\u{2756}' => "\u{2756}",
        '\u{2013}' | '\u{2014}' | '\u{2212}' => "\u{2013}",
        '\u{2023}' | '\u{2043}' => "\u{2023}",
        '\u{2192}' | '\u{F0E0}' | '\u{F0E8}' => "\u{2192}",
        '-' => "-",
        'o' => "o",
        _ => return None,
    })
}

pub fn roman(text: &str) -> Option<i64> {
    let value = |c: char| Some(match c { 'i' => 1, 'v' => 5, 'x' => 10, 'l' => 50, 'c' => 100, _ => return None });
    let digits: Vec<i64> = text.chars().map(value).collect::<Option<_>>()?;
    let total = digits.iter().enumerate().map(|(n, d)| if digits.get(n + 1).is_some_and(|next| next > d) { -d } else { *d }).sum();
    (!digits.is_empty() && to_roman(total) == text).then_some(total)
}

pub fn to_roman(mut n: i64) -> String {
    let mut out = String::new();
    for (value, text) in [(100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] {
        while n >= value && out.len() < 20 {
            out += text;
            n -= value;
        }
    }
    out
}

/// What a first word says if it is the number of a list. A letter can also be a Roman number: the sequence decides.
pub fn labels(word: &str) -> Vec<Label> {
    if let Some(b) = bullet(word) {
        return vec![Label { kind: "bullet", before: b.into(), after: String::new(), path: vec![] }];
    }
    let before = if word.starts_with('(') { "(" } else { "" };
    let rest = &word[before.len()..];
    let core = rest.trim_end_matches(['.', ')', ':', 'º', 'ª']);
    let after = &rest[core.len()..];
    if core.is_empty() || core.len() > 14 || !matches!(after, "." | ")" | ".)" | "" | ".º" | "º" | ".-") {
        return vec![];
    }
    let label = |kind, path| Label { kind, before: before.into(), after: after.into(), path };
    let numbers: Option<Vec<i64>> = core.split('.').map(|p| if p.len() <= 3 { p.parse().ok() } else { None }).collect();
    if let Some(path) = numbers {
        // A number alone is a number.
        return if (path.len() == 1 && after.is_empty()) || path.len() > 6 || path.contains(&0) && path.len() == 1 { vec![] } else { vec![label("decimal", path)] };
    }
    if after.is_empty() {
        return vec![];
    }
    let mut out = Vec::new();
    let mut chars = core.chars();
    if let (Some(c), None) = (chars.next(), chars.next()) {
        match c {
            'a'..='z' => out.push(label("lowerLetter", vec![c as i64 - 'a' as i64 + 1])),
            'A'..='Z' => out.push(label("upperLetter", vec![c as i64 - 'A' as i64 + 1])),
            _ => {}
        }
    }
    if let Some(n) = roman(core) {
        out.push(label("lowerRoman", vec![n]));
    } else if let Some(n) = roman(&core.to_lowercase()).filter(|_| core.chars().all(char::is_uppercase)) {
        out.push(label("upperRoman", vec![n]));
    }
    out
}

/// The label of a line, if it has one with a gap after it as a list does: where its text starts.
fn marked(line: &Line) -> Option<(Label, f32)> {
    let mut words = line.words();
    let first = words.next()?;
    let next = words.next()?;
    let gap = next.x0 - first.x1;
    let found = labels(&first.text()).into_iter().next()?;
    let common = matches!(first.glyphs[0].code, '-' | '\u{2013}' | '\u{2014}' | 'o' | '\u{2212}');
    // A long number fills the space that its list left for it.
    let long = found.kind == "upperRoman" && first.glyphs.len() > 3;
    let least = if long { 0.02 } else if found.kind == "bullet" && !common || found.path.len() > 1 && found.after == "." { 0.15 } else { 0.4 };
    (gap > least * line.size && first.base - line.base < 0.4 * line.size).then_some((found, next.x0))
}

pub struct Maker<'a> {
    pub formats: &'a mut Formats,
    pub habits: &'a Habits,
}

impl Maker<'_> {
    /// Cuts lines, from top to bottom, in paragraphs.
    pub fn paragraphs(&mut self, lines: &[Line], room: Room) -> Vec<Paragraph> {
        let mut out = Vec::new();
        let mut from = 0;
        while from < lines.len() {
            let mut to = from + 1;
            while to < lines.len() && !self.cuts(lines, from, to, room) {
                to += 1;
            }
            out.push(self.paragraph(&lines[from..to], room));
            from = to;
        }
        out
    }

    /// The narrower width that some lines keep, when they show that they keep it.
    fn measure(&self, lines: &[Line], from: usize, room: Room) -> f32 {
        let first = &lines[from];
        let mut end = from + 1;
        while end < lines.len() {
            let (a, b) = (&lines[end - 1], &lines[end]);
            let step = b.base - a.base;
            let usual = lines.get(from + 1).map_or(step, |l| l.base - first.base);
            if (b.size - first.size).abs() > 0.5 || (step - usual).abs() > 0.06 * first.size + 0.3 || b.parts.len() > 1 {
                break;
            }
            end += 1;
        }
        let group = &lines[from..end];
        if group.len() < 3 {
            return room.right;
        }
        let limit = group.iter().map(|l| l.x1).fold(f32::MIN, f32::max);
        // Up to the first line that ends before: that one closes the paragraph.
        let full = group.windows(2).take_while(|w| w[0].x1 + 0.2 * w[0].size + w[1].first_word() > limit).count();
        // Lines that only happen to be as long do not go on with a small letter.
        let goes_on = group[1..].iter().any(|l| l.words().next().and_then(|w| w.glyphs.first()).is_some_and(|g| g.code.is_lowercase()));
        // Ragged lines are always a little narrower than their room. Some word would have fitted in it, if the room were theirs.
        let kept = group.windows(2).take(full).any(|w| w[0].x1 + 0.2 * w[0].size + w[1].first_word() < room.right);
        if kept && goes_on && full >= 2 && (full + 1 == group.len() || full >= 3) && limit < room.right - 1.0 {
            limit
        } else {
            room.right
        }
    }

    fn cuts(&self, lines: &[Line], from: usize, at: usize, room: Room) -> bool {
        let (a, b, first) = (&lines[at - 1], &lines[at], &lines[from]);
        let size = a.size.max(b.size);
        let step = b.base - a.base;
        if (a.size - b.size).abs() > 0.09 * size || step <= 0.3 * size {
            return true;
        }
        // A line with tabs is on its own, unless what follows hangs from its last part.
        if b.parts.len() > 1 && marked(b).is_none() {
            return true;
        }
        if marked(b).is_some_and(|(label, _)| label.kind != "bullet" || label.before != "o" || b.x0 < a.x0 + 0.5) && self.starts_item(lines, from, at, room) {
            return true;
        }
        let hang = marked(first).map(|m| m.1).or_else(|| (first.parts.len() > 1).then(|| first.parts.last().map_or(0.0, |p| p.x0)));
        if first.parts.len() > 1 && marked(first).is_none() && hang.is_none_or(|h| (b.x0 - h).abs() > 1.5 || first.parts.len() > 2) {
            return true;
        }
        // The distance between lines.
        let next = lines.get(at + 1).filter(|c| (c.size - b.size).abs() < 0.3).map(|c| c.base - b.base);
        let loose = 0.07 * size + 0.4;
        if at - from >= 2 {
            let own = (a.base - first.base) / (at - 1 - from) as f32;
            if (step - own).abs() > loose {
                return true;
            }
        } else {
            if next.is_some_and(|n| step > n + loose && n > 0.8 * size) {
                return true;
            }
            let even = next.is_some_and(|n| (n - step).abs() < 0.4);
            if step > self.habits.lead * 1.14 * size && !(even && a.x1 > room.right - 4.0 * size && step < 2.6 * size) {
                return true;
            }
        }
        // A line that ends with a divided word goes on.
        if a.words().last().is_some_and(|w| w.glyphs.last().is_some_and(|g| matches!(g.code, '\u{2}' | '\u{FFFE}' | '\u{AD}'))) {
            return false;
        }
        // A small letter goes on with the sentence, also when the lines are shorter than those around.
        let small = b.words().next().and_then(|w| w.glyphs.first()).is_some_and(|g| g.code.is_lowercase());
        let open = a.words().last().and_then(|w| w.glyphs.last()).is_some_and(|g| g.code.is_alphanumeric() || g.code == ',');
        if small && open && marked(b).is_none() && a.x1 - a.x0 > 0.5 * (room.right - room.left) {
            return false;
        }
        let limit = self.measure(lines, from, room);
        let (gap, word) = (0.22 * size, b.first_word());
        if a.rtl() {
            return a.x0 - gap - word > room.left + 0.5;
        }
        let centered = (a.middle() - b.middle()).abs() < 1.2 && (a.x0 - b.x0).abs() > 1.5;
        let flush = (a.x1 - b.x1).abs() < 0.8 && (a.x0 - b.x0).abs() > 1.5 && a.x0 > room.left + size;
        if centered && (at - from == 1 || (first.middle() - b.middle()).abs() < 1.2) && a.x0 > room.left + 0.6 * size || flush {
            let wide = limit - room.left;
            return a.x1 - a.x0 + gap + word < wide - 0.5;
        }
        if a.x1 + gap + word < limit - 0.5 {
            return true;
        }
        // Where it starts.
        let body = if at - from >= 2 { lines[from + 1].x0 } else { hang.unwrap_or(first.x0) };
        if at - from == 1 && hang.is_none() {
            // The second line can start before (the first has an indent) or after (it hangs), if the third agrees.
            let agrees = lines.get(at + 1).is_none_or(|c| (c.x0 - b.x0).abs() < 1.0);
            return b.x0 > first.x0 + 0.8 * size && !agrees;
        }
        (b.x0 - body).abs() > 0.8 * size
    }

    /// Whether the label at the start of a line makes an item, and is not a number of the sentence that the line cut.
    fn starts_item(&self, lines: &[Line], from: usize, at: usize, room: Room) -> bool {
        let (a, b) = (&lines[at - 1], &lines[at]);
        let Some((label, text)) = marked(b) else { return false };
        // What hangs from the item before is where its text is, and not where its label is.
        let owner = marked(&lines[from]);
        if owner.as_ref().is_some_and(|(_, t)| (b.x0 - t).abs() < 1.0) && label.kind != "bullet" && text - b.x0 < 1.6 * b.size {
            return false;
        }
        // "as in section" and, in the next line, "1.1 says": the sentence goes on.
        let sentence = a.words().last().and_then(|w| w.glyphs.last()).is_some_and(|g| g.code.is_alphanumeric() || g.code == ',');
        let small = b.words().nth(1).and_then(|w| w.glyphs.first()).is_some_and(|g| g.code.is_lowercase());
        if owner.is_none() && label.kind != "bullet" && sentence && small && (b.x0 - a.x0).abs() < 1.0 && a.x1 + 0.22 * a.size + b.first_word() > room.right - 0.5 {
            return false;
        }
        b.parts.len() > 1 || label.kind == "bullet" || owner.is_some() || text - b.words().next().map_or(0.0, |w| w.x1) > 0.5 * b.size || (b.x0 - a.x0).abs() > 1.0
    }

    /// The letters of some lines as text with format, with the words that the lines divided joined again.
    fn inlines(&mut self, lines: &[Line], skip: usize) -> Vec<Inline> {
        let mut out: Vec<Inline> = Vec::new();
        let mut put = |text: &str, format: u32| match out.last_mut() {
            Some(Inline::Text(last, f)) if *f == format => last.push_str(text),
            _ => out.push(Inline::Text(text.to_owned(), format)),
        };
        let mut marks = Vec::new();
        for (n, line) in lines.iter().enumerate() {
            // Each word, whether a tab goes before it, and the size and the place of the letters it stands with: those of its part,
            // unless it is only the mark of a note.
            let words: Vec<(&Word, bool, (f32, f32))> = {
                let with = |p: &Segment| if p.words.len() == 1 && p.words[0].glyphs.len() < 4 { (line.size, line.base) } else { (p.size, p.base) };
                let mut list: Vec<(&Word, bool, (f32, f32))> =
                    line.parts.iter().enumerate().flat_map(|(i, p)| p.words.iter().enumerate().map(move |(j, w)| (w, i > 0 && j == 0, with(p)))).collect();
                if n == 0 {
                    list.drain(..skip.min(list.len()));
                    if let Some(first) = list.first_mut() {
                        first.1 = false;
                    }
                }
                list
            };
            for (i, (word, tab, (size, base))) in words.iter().enumerate() {
                if *tab {
                    marks.push(word.glyphs[0].format);
                    put("\t", word.glyphs[0].format);
                }
                let next = words.get(i + 1);
                let last_word = next.is_none() && n + 1 < lines.len();
                // Word makes them two thirds as large, others not so much.
                let raised = if word.size > 0.9 * size || lines.len() == 1 && words.len() == 1 {
                    Raised::No
                } else if word.base < base - 0.12 * size {
                    Raised::Up
                } else if word.base > base + 0.05 * size {
                    Raised::Down
                } else {
                    Raised::No
                };
                let mut glyphs = word.glyphs.clone();
                let mut joined = false;
                if last_word && glyphs.len() > 1 && glyphs.last().is_some_and(|g| HYPHENS.contains(&g.code)) {
                    joined = true;
                    let follows = lines[n + 1].words().next().map(Word::text).unwrap_or_default();
                    if self.divided(&word.text(), &follows) {
                        glyphs.pop();
                    }
                }
                for g in &glyphs {
                    let mut format = g.format;
                    if raised != Raised::No {
                        let size = (size * 2.0).round() as i64;
                        format = self.formats.with(format, |f| (f.raised, f.size) = (raised, size));
                    }
                    let code = if matches!(g.code, '\u{2}' | '\u{FFFE}') { '-' } else { g.code };
                    put(code.encode_utf8(&mut [0; 4]), format);
                }
                let wide = |c: Option<&Glyph>| c.is_some_and(|g| matches!(g.code, '\u{2E80}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{FF00}'..='\u{FFEF}'));
                let space = match next {
                    Some((next, tab, _)) => !tab && apart(word, next),
                    None => last_word && !joined && !(wide(glyphs.last()) && wide(lines[n + 1].words().next().and_then(|w| w.glyphs.first()))),
                };
                if space {
                    let format = glyphs.last().map_or(word.glyphs[0].format, |g| g.format);
                    // The space after a link or a small number is not part of it.
                    let after = next.map(|n| n.0).or_else(|| lines.get(n + 1).and_then(|l| l.words().next())).map(|w| w.glyphs[0].format);
                    let same = after.is_none_or(|a| {
                        let (a, b) = (self.formats.get(a), self.formats.get(format));
                        a.link == b.link && a.underline == b.underline && a.behind == b.behind && a.strike == b.strike
                    });
                    let format = if same && raised == Raised::No {
                        format
                    } else {
                        let size = (size * 2.0).round() as i64;
                        self.formats.with(format, |f| (f.link, f.underline, f.strike, f.behind, f.raised, f.size) = (None, false, false, None, Raised::No, size))
                    };
                    put(" ", format);
                }
            }
        }
        // A tab is not a letter of the text.
        out.into_iter()
            .flat_map(|i| match i {
                Inline::Text(t, f) if t.contains('\t') => {
                    let mut parts = Vec::new();
                    for (n, piece) in t.split('\t').enumerate() {
                        if n > 0 {
                            parts.push(Inline::Tab(f));
                        }
                        if !piece.is_empty() {
                            parts.push(Inline::Text(piece.to_owned(), f));
                        }
                    }
                    parts
                }
                other => vec![other],
            })
            .collect()
    }

    /// Whether the hyphen at the end of a line only divided the word.
    fn divided(&self, word: &str, next: &str) -> bool {
        let bare = |t: &str| t.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
        let hyphen = word.chars().last();
        let (a, b) = (bare(word), bare(next));
        if hyphen == Some('\u{AD}') {
            return true;
        }
        if a.is_empty() || !next.chars().next().is_some_and(char::is_lowercase) || a.chars().any(|c| c.is_ascii_digit()) {
            return false;
        }
        if self.habits.words.contains(&format!("{a}-{b}")) {
            return false;
        }
        self.habits.words.contains(&format!("{a}{b}")) || self.habits.divides
    }

    pub fn paragraph(&mut self, lines: &[Line], room: Room) -> Paragraph {
        let first = &lines[0];
        let last = &lines[lines.len() - 1];
        let size = first.size;
        let mark = marked(first);
        let rest = &lines[1..];
        let near = |a: f32, b: f32| (a - b).abs() < 1.2;
        let x0 = lines.iter().map(|l| l.x0).fold(f32::MAX, f32::min);
        let x1 = lines.iter().map(|l| l.x1).fold(f32::MIN, f32::max);
        let (width, tabbed) = (room.right - room.left, first.parts.len() > 1 && mark.is_none());
        let center = (room.left + room.right) / 2.0;
        // By its end: Word could need a bit more room for it, and would cut it in two.
        let ends_near = |x: f32, size: f32| (0.0..1.5 * size).contains(&(room.right - x));
        let align = if mark.is_some() || tabbed {
            let even = lines.len() > 2 && lines[..lines.len() - 1].iter().all(|l| near(l.x1, x1));
            if even { Align::Justify } else { Align::Left }
        } else if lines.len() == 1 {
            if (first.middle() - center).abs() < 2.5 && first.x0 > room.left + 0.8 * size && first.x1 < room.right - 0.8 * size {
                Align::Center
            } else if (first.x1 - room.right).abs() < 1.5 && first.x0 > room.left + (0.25 * width).max(2.0 * size) || ends_near(first.x1, size) && first.x0 > room.left + 0.5 * width {
                Align::Right
            } else {
                Align::Left
            }
        } else {
            let lefts = rest.iter().all(|l| near(l.x0, rest[0].x0));
            let rights = lines[..lines.len() - 1].iter().all(|l| near(l.x1, first.x1));
            let middles = lines.iter().all(|l| (l.middle() - first.middle()).abs() < 1.5);
            let same_left = near(first.x0, rest[0].x0) && lefts;
            if middles && !same_left {
                Align::Center
            } else if lines.iter().all(|l| near(l.x1, first.x1)) && !lefts || lines.len() == 2 && near(first.x1, last.x1) && !same_left && first.x0 > room.left + 2.0 * size {
                Align::Right
            } else if lefts && rights && (lines.len() > 2 || (first.x1 - room.right).abs() < 0.8) {
                Align::Justify
            } else {
                Align::Left
            }
        };
        let (mut left, mut right, mut hanging) = (0.0, 0.0, 0.0);
        let body = match &mark {
            Some((_, text)) => rest.first().map_or(*text, |l| l.x0),
            None => rest.iter().map(|l| l.x0).fold(f32::MAX, f32::min).min(if rest.is_empty() { first.x0 } else { f32::MAX }),
        };
        if matches!(align, Align::Left | Align::Justify) {
            left = body - room.left;
            hanging = first.x0 - body;
            let limit = if align == Align::Justify { x1 } else { self.measure(lines, 0, room) };
            right = room.right - limit;
        } else if align == Align::Right {
            right = room.right - x1;
        }
        // What stands beyond the margin, as the number of the page in what a browser prints, stays in its line.
        let beyond = lines.len() == 1 && x1 > room.right + 2.0;
        if beyond {
            right = room.right - x1;
        }
        let snap = |n: f32| if n.abs() < 1.0 { 0.0 } else { n };
        let skip = usize::from(mark.is_some());
        let label = mark.map(|(label, _)| (label, first.words().next().expect("it has a label").glyphs[0].format));
        let tabs = if tabbed { self.tabs(lines, room) } else { Vec::new() };
        let mut lines = lines.to_vec();
        if tabbed {
            lines.iter_mut().for_each(without_dots);
        }
        let inlines = self.inlines(&lines, skip);
        Paragraph {
            inlines,
            align,
            left: snap(left),
            right: if right < 3.0 && !beyond { 0.0 } else { right },
            first: snap(hanging),
            lead: if lines.len() > 1 { (last.base - first.base) / (lines.len() - 1) as f32 } else { 0.0 },
            label,
            tabs,
            place: Place {
                page: room.page,
                area: [x0, first.top(), x1, last.bottom()],
                lines: lines.len(),
                size,
                bases: [first.base, last.base],
                full: last.x1 > room.right - 6.0 * size,
                word: first.first_word(),
                room: room.right - last.x1,
            },
            ..Paragraph::default()
        }
    }

    fn tabs(&self, lines: &[Line], room: Room) -> Vec<Tab> {
        let parts = &lines[0].parts;
        let mut out = Vec::new();
        let mut dots = None;
        for (n, part) in parts.iter().enumerate().skip(1) {
            if is_dots(part) {
                dots = Some(if part.words[0].glyphs[0].code == '-' { '-' } else { '.' });
                continue;
            }
            let free = room.right - part.x1;
            let (at, align) = if free.abs() < 2.0 {
                (room.right, Align::Right)
            } else if lines.len() == 1 && n + 1 == parts.len() && free < 1.5 * part.size {
                // Word could need a bit more room for it, and would cut it in two.
                (part.x1, Align::Right)
            } else {
                (part.x0, Align::Left)
            };
            dots = dots.or(part.words.first().filter(|w| is_dotted(&w.text())).map(|_| '.'));
            out.push(Tab { at: at - room.left, align, dots });
            dots = None;
        }
        out
    }

    pub fn all_bold(&self, line: &Line) -> bool {
        line.all(self.formats, |f| f.bold)
    }
}

fn is_dotted(text: &str) -> bool {
    text.chars().count() > 3 && text.chars().all(|c| matches!(c, '.' | '\u{2026}' | '\u{B7}'))
}

/// The words of a line go on at the other side of a picture.
pub fn around(line: Line, pictures: &[Area]) -> Line {
    let mut parts: Vec<Segment> = Vec::new();
    for part in line.parts {
        let between = parts.last().is_some_and(|last| {
            let (left, right, y) = (last.x1, part.x0, part.base - 0.3 * part.size);
            pictures.iter().any(|a| (a[0] > left - 2.0 && a[2] < right + 2.0 && a[2] - a[0] > 0.4 * (right - left) || right - left > 2.0 * part.size && a[3] - a[1] > 4.0 * part.size && overlap((a[0], a[2]), (left, right)) > 0.75 * (right - left)) && a[1] - 1.6 * part.size < y && a[3] + 0.8 * part.size > y)
        });
        if between {
            let last = parts.pop().expect("just seen");
            let mut words = last.words;
            words.last_mut().expect("never empty").spaced = true;
            words.extend(part.words);
            parts.push(Segment::of(words));
        } else {
            parts.push(part);
        }
    }
    Line::of(parts)
}

/// Points that lead the eye to the number at the end.
pub fn is_dots(part: &Segment) -> bool {
    let all = |is: fn(char) -> bool| part.words.iter().all(|w| w.glyphs.iter().all(|g| is(g.code)));
    (all(|c| matches!(c, '.' | '\u{2026}' | '\u{B7}')) || all(|c| c == '-')) && part.words.iter().map(|w| w.glyphs.len()).sum::<usize>() > 2
}

/// The points go away: the tab draws them.
fn without_dots(line: &mut Line) {
    line.parts.retain(|p| !is_dots(p));
}

/// Parts a line where a row of points leads to something, as in a table of contents.
pub fn part_at_dots(segment: Segment) -> Vec<Segment> {
    let total: Vec<char> = segment.words.iter().flat_map(|w| w.glyphs.iter().map(|g| g.code)).collect();
    let filled = |c: char| total.windows(5).any(|w| w.iter().all(|o| *o == c));
    // Hyphens, only when they lead to something.
    let led = total.first().is_some_and(|c| *c != '-') && total.last().is_some_and(|c| *c != '-');
    let Some(point) = (if filled('.') { Some('.') } else { Some('-').filter(|c| filled(*c) && led) }) else {
        return vec![segment];
    };
    let mut groups: Vec<(bool, Vec<Word>)> = Vec::new();
    for word in segment.words {
        let mut pieces: Vec<(bool, Vec<Glyph>)> = Vec::new();
        for (n, g) in word.glyphs.iter().enumerate() {
            let run = |step: &dyn Fn(usize) -> Option<usize>| std::iter::successors(step(n), |m| step(*m)).take_while(|m| word.glyphs.get(*m).is_some_and(|g| g.code == point)).count();
            let dot = g.code == point && run(&|m| m.checked_sub(1)) + run(&|m| Some(m + 1)) >= 3 || g.code == point && point == '.' && word.glyphs.len() == 1;
            match pieces.last_mut() {
                Some(p) if p.0 == dot => p.1.push(*g),
                _ => pieces.push((dot, vec![*g])),
            }
        }
        for (dot, glyphs) in pieces {
            let piece = Word { x0: glyphs[0].x0, x1: glyphs[glyphs.len() - 1].x1, glyphs, ..word };
            match groups.last_mut() {
                Some(g) if g.0 == dot => g.1.push(piece),
                _ => groups.push((dot, vec![piece])),
            }
        }
    }
    groups.into_iter().map(|g| Segment::of(g.1)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A line of letters as wide as half their size, each word where it is said.
    fn line(formats: &mut Formats, base: f32, words: &[(f32, &str)]) -> Vec<Word> {
        let format = formats.put(Format { font: "Arial".into(), size: 20, ..Format::default() });
        words
            .iter()
            .flat_map(|(x, text)| {
                let mut at = *x;
                text.split(' ')
                    .map(|word| {
                        let x0 = at;
                        let glyphs: Vec<Glyph> = word.chars().enumerate().map(|(n, code)| Glyph { code, format, x0: x0 + n as f32 * 5.0, x1: x0 + n as f32 * 5.0 + 5.0 }).collect();
                        at += glyphs.len() as f32 * 5.0 + 3.0;
                        Word { x0, x1: at - 3.0, glyphs, base, size: 10.0, spaced: true, guessed: false }
                    })
                    .collect::<Vec<_>>()
            })
            .collect()
    }

    fn cut(rows: &[(f32, &[(f32, &str)])], right: f32) -> Vec<(String, Paragraph)> {
        let mut formats = Formats::default();
        let words = rows.iter().flat_map(|(base, words)| line(&mut formats, *base, words)).collect();
        let lines = lines(segments(words));
        let habits = Habits::default();
        let mut maker = Maker { formats: &mut formats, habits: &habits };
        let found = maker.paragraphs(&lines, Room { left: 50.0, right, page: 0 });
        found.into_iter().map(|p| (text(&p), p)).collect()
    }

    fn text(p: &Paragraph) -> String {
        p.inlines.iter().map(|i| match i { Inline::Text(t, _) => t.as_str(), Inline::Tab(_) => "\t", _ => "" }).collect()
    }

    #[test]
    fn a_short_line_ends_the_paragraph() {
        let got = cut(&[(100.0, &[(50.0, "one two three four")]), (112.0, &[(50.0, "five")]), (124.0, &[(50.0, "another paragraph is")]), (136.0, &[(50.0, "here")])], 150.0);
        let texts: Vec<&str> = got.iter().map(|g| g.0.as_str()).collect();
        assert_eq!(texts, ["one two three four five", "another paragraph is here"]);
    }

    #[test]
    fn text_goes_on_after_a_picture_in_its_line() {
        let mut formats = Formats::default();
        let row = lines(segments(line(&mut formats, 100.0, &[(50.0, "before"), (200.0, "after")]))).remove(0);
        assert_eq!(row.parts.len(), 2);
        assert_eq!(around(row.clone(), &[[90.0, 60.0, 190.0, 160.0]]).text(), "before after");
        assert_eq!(around(row, &[[90.0, 160.0, 190.0, 260.0]]).parts.len(), 2);
    }

    #[test]
    fn what_is_drawn_later_between_two_words_goes_there() {
        let mut formats = Formats::default();
        let mut words = line(&mut formats, 100.0, &[(50.0, "Ed."), (73.0, "and"), (96.0, "Ed."), (65.0, ","), (88.0, "1")]);
        words[0].spaced = false;
        let got = segments(words);
        assert_eq!(got.iter().map(Segment::text).collect::<Vec<_>>(), ["Ed., and 1 Ed."]);
    }

    #[test]
    fn hebrew_drawn_from_the_left_is_read_from_the_right() {
        let mut formats = Formats::default();
        let mut words = line(&mut formats, 100.0, &[(50.0, "\u{5D3}\u{5D2}"), (70.0, "\u{5D1}\u{5D0}")]);
        words.iter_mut().for_each(Word::from_the_right);
        assert_eq!(segments(words)[0].text(), "\u{5D0}\u{5D1} \u{5D2}\u{5D3}");
    }

    #[test]
    fn a_wider_gap_ends_the_paragraph() {
        let got = cut(&[(100.0, &[(50.0, "one two three four")]), (112.0, &[(50.0, "five six seven eight")]), (134.0, &[(50.0, "nine ten eleven")])], 150.0);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].1.lead, 12.0);
    }

    #[test]
    fn a_divided_word_is_whole_again() {
        let got = cut(&[(100.0, &[(50.0, "one two three fo\u{2}")]), (112.0, &[(50.0, "ur five")])], 150.0);
        assert_eq!(got[0].0, "one two three four five");
    }

    #[test]
    fn labels_make_items_and_stay_out_of_the_text() {
        let got = cut(&[(100.0, &[(60.0, "\u{2022}"), (72.0, "first of them all")]), (112.0, &[(72.0, "goes on")]), (124.0, &[(60.0, "\u{2022}"), (72.0, "second")])], 160.0);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].0, "first of them all goes on");
        assert_eq!((got[0].1.left, got[0].1.first), (22.0, -12.0));
        assert_eq!(got[1].1.label.as_ref().unwrap().0.kind, "bullet");
    }

    #[test]
    fn a_number_that_the_line_cut_from_its_sentence_makes_no_item() {
        let rows: &[(f32, &[(f32, &str)])] = &[(100.0, &[(50.0, "it is said in the section")]), (112.0, &[(50.0, "1.1"), (72.0, "that it goes on")])];
        assert_eq!(cut(rows, 180.0).len(), 1);
    }

    #[test]
    fn numbers_of_lists_are_read_in_every_way() {
        let kinds = |w: &str| labels(w).into_iter().map(|l| (l.kind, l.path)).collect::<Vec<_>>();
        assert_eq!(kinds("1."), [("decimal", vec![1])]);
        assert_eq!(kinds("2.3."), [("decimal", vec![2, 3])]);
        assert_eq!(kinds("iv)"), [("lowerRoman", vec![4])]);
        assert_eq!(kinds("(b)"), [("lowerLetter", vec![2])]);
        assert_eq!(kinds("i."), [("lowerLetter", vec![9]), ("lowerRoman", vec![1])]);
        assert!(kinds("2024").is_empty() && kinds("word.").is_empty() && kinds("3").is_empty());
    }

    #[test]
    fn centered_lines_are_centered() {
        let got = cut(&[(100.0, &[(75.0, "one two th")])], 150.0);
        assert_eq!(got[0].1.align, Align::Center);
    }

    #[test]
    fn parts_far_from_each_other_have_a_tab() {
        let got = cut(&[(100.0, &[(50.0, "name"), (120.0, "value")])], 250.0);
        assert_eq!(got[0].0, "name\tvalue");
        assert_eq!(got[0].1.tabs, [Tab { at: 70.0, align: Align::Left, dots: None }]);
    }

    #[test]
    fn what_ends_near_the_margin_is_placed_by_its_end() {
        let got = cut(&[(100.0, &[(50.0, "name"), (201.0, "2026-0147")]), (130.0, &[(206.0, "date 1/2")])], 250.0);
        assert_eq!(got[0].1.tabs, [Tab { at: 196.0, align: Align::Right, dots: None }]);
        assert_eq!((got[1].1.align, got[1].1.left, got[1].1.right), (Align::Right, 0.0, 6.0));
        let got = cut(&[(100.0, &[(50.0, "address"), (240.0, "1/3")])], 250.0);
        assert_eq!((got[0].1.tabs[0].at, got[0].1.tabs[0].align, got[0].1.right), (205.0, Align::Right, -5.0));
    }

    #[test]
    fn a_smaller_part_beside_a_title_is_not_under_it() {
        let mut formats = Formats::default();
        let mut words = line(&mut formats, 100.0, &[(50.0, "Workshop"), (150.0, "Invoice 2026")]);
        (words[0].size, words[0].base) = (20.0, 98.0);
        let mut note = line(&mut formats, 200.0, &[(50.0, "text"), (75.0, "3")]);
        (note[1].size, note[1].base) = (6.0, 196.0);
        words.extend(note);
        let lines = lines(segments(words));
        let habits = Habits::default();
        let mut maker = Maker { formats: &mut formats, habits: &habits };
        let found = maker.paragraphs(&lines, Room { left: 50.0, right: 400.0, page: 0 });
        let raised: Vec<(String, Raised)> = found.iter().flat_map(|p| &p.inlines).filter_map(|i| match i { Inline::Text(t, f) => Some((t.clone(), formats.get(*f).raised)), _ => None }).collect();
        assert_eq!(raised, [("Workshop".to_owned(), Raised::No), ("Invoice 2026".to_owned(), Raised::No), ("text ".to_owned(), Raised::No), ("3".to_owned(), Raised::Up)]);
    }
}
