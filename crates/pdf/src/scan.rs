//! Pages that are only a picture, and what a reader of pictures says of them. Which pages those are, the language of what is
//! read, the order of its lines and the place of each word on the page. Whoever reads the picture is outside, because it is of
//! Windows, and gives [`Read`].

use crate::layer::{Layer, Line, Word};
use crate::pdfium::{Ptr, Reader, Rect};
use crate::Result;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::ffi::{c_int, c_ulong};

/// What a page is made of, to know whether it is a scan.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Paper {
    /// Letters that are seen.
    pub letters: usize,
    /// All of them are at the edges of the page, as the stamp that an office puts on what it receives.
    pub edge: bool,
    /// It has text that is not seen, which some other program recognised.
    pub hidden: bool,
    /// The part of the page that pictures cover, from 0 to 1.
    pub covered: f32,
}

impl Paper {
    /// A number of page or a stamp do not make text of a picture.
    pub fn is_scan(&self) -> bool {
        !self.hidden && self.covered >= COVERED && next_to_none(self.letters, self.edge)
    }
}
/// The part of a page that a picture covers when the page is that picture.
pub(crate) const COVERED: f32 = 0.6;
/// Letters over a picture that are only a number or a stamp. `edge`: all of them are at the edges of the page.
pub(crate) fn next_to_none(letters: usize, edge: bool) -> bool {
    letters <= 20 || edge && letters <= 600
}
/// Whether a place is at the edge of a page. Both in parts of it, from 0 to 1.
pub(crate) fn at_edge(x: f64, y: f64) -> bool {
    !(0.09..=0.91).contains(&x) || !(0.09..=0.91).contains(&y)
}

/// Cells on each side, to add up pictures that come in strips or one over the other.
const CELLS: usize = 40;
/// Objects of a page that are looked at. A scan has a few.
const OBJECTS: usize = 20_000;

impl Reader<'_> {
    pub fn paper(&self, number: usize) -> Result<Paper> {
        const TEXT: c_int = 1;
        const PICTURE: c_int = 3;
        const FORM: c_int = 5;
        const UNSEEN: c_int = 3;
        let facts = self.facts(number)?;
        let [l, b, r, t] = facts.area;
        let (w, h) = ((r - l).max(0.01), (t - b).max(0.01));
        let mut paper = Paper { edge: true, ..Paper::default() };
        for (c, place) in facts.text.chars().zip(facts.boxes.as_chunks::<4>().0) {
            if c.is_whitespace() || c.is_control() || place[2] <= place[0] {
                continue;
            }
            paper.letters += 1;
            let (x, y) = ((f64::from(place[0] + place[2]) / 2.0 - l) / w, (f64::from(place[1] + place[3]) / 2.0 - b) / h);
            paper.edge &= at_edge(x, y);
        }
        let page = self.page(number)?;
        let api = self.api;
        let mut cells = vec![false; CELLS * CELLS];
        let mut left = OBJECTS;
        // SAFETY: the objects are used while their page is open.
        unsafe {
            /// What is inside a form: whether there is a picture, and text that is not seen.
            unsafe fn inside(api: &crate::pdfium::Api, form: Ptr, depth: usize, left: &mut usize) -> (bool, bool) {
                let mut found = (false, false);
                for n in 0..(api.FPDFFormObj_CountObjects)(form).max(0) {
                    if *left == 0 || depth > 8 {
                        break;
                    }
                    *left -= 1;
                    let object = (api.FPDFFormObj_GetObject)(form, n as c_ulong);
                    let has = match (api.FPDFPageObj_GetType)(object) {
                        PICTURE => (true, false),
                        TEXT => (false, (api.FPDFTextObj_GetTextRenderMode)(object) == UNSEEN),
                        FORM => inside(api, object, depth + 1, left),
                        _ => (false, false),
                    };
                    found = (found.0 || has.0, found.1 || has.1);
                }
                found
            }
            for n in 0..(api.FPDFPage_CountObjects)(page.1).max(0) {
                if left == 0 {
                    break;
                }
                left -= 1;
                let object = (api.FPDFPage_GetObject)(page.1, n);
                let (picture, unseen) = match (api.FPDFPageObj_GetType)(object) {
                    PICTURE => (true, false),
                    TEXT => (false, (api.FPDFTextObj_GetTextRenderMode)(object) == UNSEEN),
                    FORM => inside(api, object, 0, &mut left),
                    _ => continue,
                };
                paper.hidden |= unseen;
                let [mut x0, mut y0, mut x1, mut y1] = [0f32; 4];
                if !picture || (api.FPDFPageObj_GetBounds)(object, &mut x0, &mut y0, &mut x1, &mut y1) == 0 {
                    continue;
                }
                for (at, cell) in cells.iter_mut().enumerate() {
                    let x = l + w * ((at % CELLS) as f64 + 0.5) / CELLS as f64;
                    let y = b + h * ((at / CELLS) as f64 + 0.5) / CELLS as f64;
                    *cell |= x >= f64::from(x0) && x <= f64::from(x1) && y >= f64::from(y0) && y <= f64::from(y1);
                }
            }
        }
        paper.hidden &= paper.letters > 0;
        paper.covered = cells.iter().filter(|c| **c).count() as f32 / cells.len() as f32;
        Ok(paper)
    }
}

// ---------------------------------------------------------------- what was read

/// A word in the picture, once it is straight: left, top, width and height in pixels.
#[derive(Clone, Debug, PartialEq)]
pub struct Spot {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Read {
    pub lines: Vec<Vec<Spot>>,
    /// How much the text of the picture is turned, in degrees clockwise around its center.
    pub angle: f64,
}

impl Read {
    pub fn words(&self) -> impl Iterator<Item = &str> + '_ {
        self.lines.iter().flatten().map(|s| s.text.as_str())
    }
}

/// Words that are in every text of a language, and that say which one it is.
const COMMON: [(&str, &str); 9] = [
    ("es", "de la que el en y los del se las por un para con no una su al lo como más pero sus le ya este sí porque esta entre cuando muy sin sobre también hasta hay donde desde todo durante según el/la"),
    ("en", "the of and to in is that it was for on are as with his they at be this have from or had by not but what all were we when your can said there an each which she do how their if will"),
    ("ca", "de la que i el en a per un els les amb una del al és no es dels més com ha són aquest aquesta seva pel també però o són han ser entre sobre fins només molt això quan"),
    ("gl", "de a que o e do da en os un para unha as no por con non se na dos das ao como máis pola polo seu súa é nos nas foi esta este tamén ou ata moi pero sobre entre cando"),
    ("eu", "eta da ez bat du ere dira izan dute zen egin baina hau dago edo beste bere zuen diren hori den behar arte egiteko dituzte batean baino bezala lehen horrek izango gabe artean"),
    ("fr", "de la le et les des en un du une que est pour qui dans a par plus pas au sur ne se ce il sont avec ou son aux d'un cette d'une ont ses mais comme nous été sans leur"),
    ("pt", "de a o que e do da em um para é com não uma os no se na por mais as dos como mas foi ao ele das tem à seu sua ou ser quando muito há nos já está eu também só pelo pela até"),
    ("it", "di e il la che in a per un è del non sono una con le si da i della nel dei al come più ha alla anche gli delle o ma dal se questo essere stato nella sul tra ed loro"),
    ("de", "der die und in den von zu das mit sich des auf für ist im dem nicht ein eine als auch es an werden aus er hat dass sie nach wird bei einer um am sind noch wie einem über"),
];

fn plain_word(word: &str) -> String {
    word.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()
}

/// The part of the words that are of those a language always has.
pub fn sounds<'a>(language: &str, words: impl Iterator<Item = &'a str>) -> f64 {
    let own = language.split('-').next().unwrap_or(language);
    let common: HashSet<&str> = COMMON.iter().filter(|(name, _)| *name == own).flat_map(|(_, words)| words.split(' ')).collect();
    let (mut all, mut hits) = (0usize, 0usize);
    for word in words.map(plain_word).filter(|w| w.chars().any(char::is_alphabetic)) {
        all += 1;
        hits += usize::from(common.contains(word.as_str()));
    }
    hits as f64 / all.max(1) as f64
}

/// The language that a text seems to be of, if it is enough text to say.
pub fn language_of<'a>(words: impl Iterator<Item = &'a str> + Clone) -> Option<&'static str> {
    if words.clone().filter(|w| w.chars().any(char::is_alphabetic)).count() < 25 {
        return None;
    }
    let mut each: Vec<(f64, &str)> = COMMON.iter().map(|(name, _)| (sounds(name, words.clone()), *name)).collect();
    each.sort_by(|a, b| b.0.total_cmp(&a.0));
    (each[0].0 > 0.15 && each[0].0 > each[1].0 * 1.15).then_some(each[0].1)
}

/// Of a language, without those of one letter, which any noise gives.
fn common_of(own: &str) -> HashSet<&'static str> {
    COMMON.iter().filter(|(name, _)| *name == own).flat_map(|(_, words)| words.split(' ')).filter(|w| w.chars().count() > 1).collect()
}

/// Whether a page was surely read the right way up, so that its other sides need not be tried. Text upside down gives words that
/// look like words, and hardly any of those that every text has.
pub fn upright(read: &Read, language: &str) -> bool {
    let common = common_of(language.split('-').next().unwrap_or(language));
    let hits = read.words().filter(|w| common.contains(plain_word(w).as_str())).count();
    hits >= 3 && hits * 6 >= read.words().count()
}

/// How much a page looks as text that somebody wrote, to know whether it was read the right way up. Picture noise and
/// letters upside down give short pieces with signs among them.
pub fn sense(read: &Read, language: &str) -> f64 {
    let own = language.split('-').next().unwrap_or(language);
    let common = common_of(own);
    read.words()
        .map(|word| {
            let plain = plain_word(word);
            let (letters, count) = (plain.chars().filter(|c| c.is_alphabetic()).count(), word.chars().count());
            let vowels = plain.chars().filter(|c| "aeiouyáéíóúàèìòùâêîôûäëïöüãõ".contains(*c)).count();
            if common.contains(plain.as_str()) {
                3.0
            } else if letters >= 4 && letters + 1 >= count && vowels * 5 >= letters && vowels < letters {
                1.0
            } else if count >= 2 && plain.chars().all(|c| c.is_ascii_digit()) {
                0.5
            } else {
                -0.25
            }
        })
        .sum()
}

// ---------------------------------------------------------------- the order of the lines

fn middle(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    values.get(values.len() / 2).copied().unwrap_or(0.0)
}

/// A gap between two words that may be between two columns. Books leave little there, and text that fills its lines leaves as
/// much between some words, which is why the gap has to be in the same place in many lines.
const WIDE: f64 = 0.8;

/// Words of one line that go together, with the number of the line.
#[derive(Clone)]
struct Piece {
    line: usize,
    words: Vec<Spot>,
}

impl Piece {
    fn left(&self) -> f64 {
        self.words.iter().map(|w| w.x).fold(f64::MAX, f64::min)
    }
    fn right(&self) -> f64 {
        self.words.iter().map(|w| w.x + w.w).fold(f64::MIN, f64::max)
    }
    fn y(&self) -> f64 {
        middle(self.words.iter().map(|w| w.y + w.h / 2.0).collect())
    }
}

/// Puts the lines as one reads them: the columns of a page one after the other, and what crosses them in its place. The cells of
/// a table stay in their rows, because they are short and columns of text are not.
pub fn in_order(lines: Vec<Vec<Spot>>) -> Vec<Vec<Spot>> {
    let tall = middle(lines.iter().flatten().map(|w| w.h).collect()).max(1.0);
    let mut pieces = Vec::new();
    for (line, mut words) in lines.into_iter().enumerate() {
        words.retain(|w| w.w > 0.0 && w.h > 0.0);
        words.sort_by(|a, b| a.x.total_cmp(&b.x));
        for word in words {
            match pieces.last_mut() {
                Some(Piece { line: same, words }) if *same == line && words.last().is_some_and(|l: &Spot| word.x - (l.x + l.w) < WIDE * tall) => words.push(word),
                _ => pieces.push(Piece { line, words: vec![word] }),
            }
        }
    }
    let mut out = Vec::new();
    arrange(pieces, tall, 0, &mut out);
    // What was cut and still goes together is one line again.
    let mut lines: Vec<Piece> = Vec::new();
    for piece in out {
        match lines.last_mut() {
            Some(last) if last.line == piece.line && last.right() <= piece.left() => last.words.extend(piece.words),
            _ => lines.push(piece),
        }
    }
    lines.into_iter().map(|p| p.words).collect()
}

fn arrange(mut pieces: Vec<Piece>, tall: f64, depth: usize, out: &mut Vec<Piece>) {
    if let Some(gutter) = (depth < 6).then(|| gutter(&pieces, tall)).flatten() {
        let crosses = |p: &Piece| p.left() < gutter && p.right() > gutter;
        let mut walls: Vec<f64> = pieces.iter().filter(|p| crosses(p)).map(Piece::y).collect();
        walls.sort_by(f64::total_cmp);
        walls.push(f64::MAX);
        let mut rest = pieces;
        for wall in walls {
            let (here, after): (Vec<Piece>, Vec<Piece>) = rest.into_iter().partition(|p| !crosses(p) && p.y() < wall);
            let (left, right): (Vec<Piece>, Vec<Piece>) = here.into_iter().partition(|p| p.right() <= gutter);
            arrange(left, tall, depth + 1, out);
            arrange(right, tall, depth + 1, out);
            let (now, after): (Vec<Piece>, Vec<Piece>) = after.into_iter().partition(|p| crosses(p) && p.y() <= wall);
            out.extend(now);
            rest = after;
        }
        return;
    }
    // By rows: pieces of a line that the reader gave whole share its height.
    pieces.sort_by(|a, b| a.y().total_cmp(&b.y()));
    let mut rows: Vec<(f64, Vec<Piece>)> = Vec::new();
    for piece in pieces {
        let y = piece.y();
        match rows.last_mut() {
            Some((last, row)) if y - *last < 0.45 * tall && row.iter().all(|p| p.right() <= piece.left() || p.left() >= piece.right()) => row.push(piece),
            _ => rows.push((y, vec![piece])),
        }
    }
    for (_, mut row) in rows {
        row.sort_by(|a, b| a.left().total_cmp(&b.left()));
        out.extend(row);
    }
}

/// Where two columns part: a height of the page that few lines cross, with long lines at both sides, one beside the other.
fn gutter(pieces: &[Piece], tall: f64) -> Option<f64> {
    let mut edges: Vec<f64> = pieces.iter().map(Piece::left).collect();
    edges.sort_by(f64::total_cmp);
    edges.dedup_by(|a, b| *a - *b < tall * 0.5);
    let mut best: Option<(usize, f64)> = None;
    for edge in edges {
        let at = edge - tall * 0.3;
        let left: Vec<&Piece> = pieces.iter().filter(|p| p.right() <= at).collect();
        let right: Vec<&Piece> = pieces.iter().filter(|p| p.left() >= at).collect();
        let crossing = pieces.len() - left.len() - right.len();
        if left.len() < 4 || right.len() < 4 || crossing * 4 > pieces.len() {
            continue;
        }
        let long = |side: &[&Piece]| {
            let mut lines: HashMap<usize, (f64, f64)> = HashMap::new();
            for p in side {
                let own = lines.entry(p.line).or_insert((f64::MAX, f64::MIN));
                *own = (own.0.min(p.left()), own.1.max(p.right()));
            }
            // Not all: a page of columns has formulas and small tables too.
            let long = lines.values().filter(|(a, b)| b - a > 9.0 * tall).count();
            long >= 4 && long * 3 >= lines.len()
        };
        let span = |side: &[&Piece]| side.iter().map(|p| p.y()).fold((f64::MAX, f64::MIN), |(a, b), y| (a.min(y), b.max(y)));
        let (a, b) = (span(&left), span(&right));
        let beside = a.1.min(b.1) - a.0.max(b.0);
        if long(&left) && long(&right) && beside > 3.0 * tall && best.is_none_or(|(few, _)| crossing < few) {
            best = Some((crossing, at));
        }
    }
    best.map(|(_, at)| at)
}

// ---------------------------------------------------------------- the place on the page

/// How the picture that was read was taken.
#[derive(Clone, Copy, Debug)]
pub struct Taken {
    /// The part of the page that is seen, in points.
    pub area: Rect,
    /// Degrees clockwise from the page as it is written to the picture.
    pub turn: i64,
    pub width: f64,
    pub height: f64,
}

impl Taken {
    /// A point of the picture on the page.
    pub fn place(&self, x: f64, y: f64) -> [f64; 2] {
        let [l, b, r, t] = self.area;
        let (u, v) = (x / self.width, y / self.height);
        match self.turn.rem_euclid(360) {
            90 => [l + v * (r - l), b + u * (t - b)],
            180 => [r - u * (r - l), b + v * (t - b)],
            270 => [r - v * (r - l), t - u * (t - b)],
            _ => [l + u * (r - l), t - v * (t - b)],
        }
    }
}

/// The text of a page at its place. `there`: boxes of letters that the page already has as text, which are not said again.
pub fn layer(page: usize, read: Read, taken: Taken, there: &[f32]) -> Layer {
    let (sin, cos) = read.angle.to_radians().sin_cos();
    let (cx, cy) = (taken.width / 2.0, taken.height / 2.0);
    // The boxes are of the picture made straight, so they go back to how it was.
    let place = |x: f64, y: f64| taken.place(cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos);
    let already = |w: &Spot| {
        let [x, y] = place(w.x + w.w / 2.0, w.y + w.h / 2.0).map(|n| n as f32);
        there.as_chunks::<4>().0.iter().any(|b| b[2] > b[0] && x > b[0] && x < b[2] && y > b[1] && y < b[3])
    };
    let mut lines = Vec::new();
    for mut words in in_order(read.lines) {
        words.retain(|w| !already(w));
        if words.is_empty() {
            continue;
        }
        // One letter that goes out of the line does not make all of it taller.
        let part = |mut values: Vec<f64>, at: f64| {
            values.sort_by(f64::total_cmp);
            values[((values.len() - 1) as f64 * at).round() as usize]
        };
        let top = part(words.iter().map(|w| w.y).collect(), 0.15);
        let bottom = part(words.iter().map(|w| w.y + w.h).collect(), 0.85).max(top + 1.0);
        let on = bottom - 0.2 * (bottom - top);
        let ([ax, ay], [bx, by]) = (place(0.0, top), place(0.0, bottom));
        lines.push(Line {
            tall: (ax - bx).hypot(ay - by),
            words: words.into_iter().map(|w| Word { from: place(w.x, on), to: place(w.x + w.w, on), text: w.text }).collect(),
        });
    }
    Layer { page, lines }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(x: f64, y: f64, text: &str) -> Vec<Spot> {
        let mut at = x;
        text.split(' ')
            .map(|word| {
                let w = word.chars().count() as f64 * 10.0;
                let spot = Spot { text: word.into(), x: at, y, w, h: 20.0 };
                at += w + 8.0;
                spot
            })
            .collect()
    }

    fn said(lines: Vec<Vec<Spot>>) -> Vec<String> {
        in_order(lines).iter().map(|l| l.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ")).collect()
    }

    #[test]
    fn columns_are_read_one_after_the_other() {
        // The reader gave the two columns as one line each time.
        let mut lines = vec![line(100.0, 0.0, "a heading that goes over both of the columns of this page and beyond")];
        for n in 0..6 {
            let mut whole = line(0.0, 100.0 + 30.0 * f64::from(n), &format!("left{n} column has quite some words"));
            whole.extend(line(400.0, 100.0 + 30.0 * f64::from(n), &format!("right{n} column has quite some words")));
            lines.push(whole);
        }
        let out = said(lines);
        assert!(out[0].starts_with("a heading"));
        assert!(out[1..7].iter().enumerate().all(|(n, l)| l.starts_with(&format!("left{n}"))), "{out:?}");
        assert!(out[7..].iter().enumerate().all(|(n, l)| l.starts_with(&format!("right{n}"))), "{out:?}");
    }

    #[test]
    fn columns_may_be_near_and_have_wide_gaps_in_their_lines() {
        let mut lines = Vec::new();
        for n in 0..8 {
            let y = 30.0 * f64::from(n);
            let mut whole = line(0.0, y, &format!("left{n} column has quite some words"));
            // Somewhere else in each line, as wide as what is between the columns.
            let at = 1 + n as usize % 5;
            whole[at..].iter_mut().for_each(|w| w.x += 14.0);
            let end = whole.last().map(|w| w.x + w.w).unwrap();
            whole.last_mut().unwrap().w += 330.0 - end;
            whole.extend(line(350.0, y, &format!("right{n} column has quite some words")));
            lines.push(whole);
        }
        let out = said(lines);
        assert_eq!(out.len(), 16);
        assert!(out[..8].iter().enumerate().all(|(n, l)| *l == format!("left{n} column has quite some words")), "{out:?}");
    }

    #[test]
    fn columns_with_formulas_and_a_wide_line_between_are_columns() {
        let block = |from: u32| {
            (from..from + 6).map(|n| {
                let y = 30.0 * f64::from(n);
                let right = if n % 2 == 0 { line(520.0, y, &format!("a={n}")) } else { line(400.0, y, &format!("right{n} column has quite some words")) };
                [line(0.0, y, &format!("left{n} column has quite some words")), right].concat()
            })
        };
        let wide = line(0.0, 180.0, "a figure that goes over both of the columns of this page and beyond it");
        let out = said(block(0).chain([wide]).chain(block(7)).collect());
        let at = |what: &str| out.iter().position(|l| l.starts_with(what)).unwrap_or_else(|| panic!("{what}: {out:?}"));
        assert!(at("left5") < at("a=0") && at("right5") < at("a figure"), "{out:?}");
        assert!(at("a figure") < at("left7") && at("left12") < at("right7"), "{out:?}");
    }

    #[test]
    fn a_table_keeps_its_rows() {
        let row = |n: u32| {
            let y = 30.0 * f64::from(n);
            [line(0.0, y, "Concepto"), line(300.0, y, "12,50"), line(500.0, y, &format!("fila{n}"))].concat()
        };
        assert_eq!(said((0..6).map(row).collect())[3], "Concepto 12,50 fila3");
    }

    #[test]
    fn a_text_says_its_language() {
        let es = "el contrato que se firma en la ciudad de Sevilla entre las partes y con los anexos que se unen al final para su lectura en voz alta por el notario";
        let en = "the contract that is signed in the city by both of the parties and with the annexes that are joined at the end of it for them to be read by all";
        assert_eq!(language_of(es.split(' ')), Some("es"));
        assert_eq!(language_of(en.split(' ')), Some("en"));
        assert!(sounds("es-ES", es.split(' ')) > sounds("en-US", es.split(' ')));
    }

    #[test]
    fn text_upside_down_is_not_taken_for_text() {
        let read = |text: &str| Read { lines: vec![line(0.0, 0.0, text)], angle: 0.0 };
        assert!(upright(&read("El resto della concluían sayo de velarte, calzas de velludo para las fiestas"), "es-ES"));
        assert!(!upright(&read("p mund opol ap yseo anb 'msnô K uoo 'sey.1011eqeo ap so.lq!l e eqep as 'oye pp un sol que useq oood"), "es-ES"));
    }

    #[test]
    fn a_turned_picture_goes_to_its_page() {
        let taken = |turn, width, height| Taken { area: [10.0, 20.0, 110.0, 220.0], turn, width, height };
        // The upper left corner of what is seen.
        assert_eq!(taken(0, 100.0, 200.0).place(0.0, 0.0), [10.0, 220.0]);
        assert_eq!(taken(90, 200.0, 100.0).place(0.0, 0.0), [10.0, 20.0]);
        assert_eq!(taken(180, 100.0, 200.0).place(0.0, 0.0), [110.0, 20.0]);
        assert_eq!(taken(270, 200.0, 100.0).place(0.0, 0.0), [110.0, 220.0]);
        assert_eq!(taken(90, 200.0, 100.0).place(200.0, 100.0), [110.0, 220.0]);
    }

    #[test]
    fn a_stamp_does_not_make_text_of_a_scan() {
        let scan = Paper { covered: 1.0, ..Paper::default() };
        assert!(scan.is_scan());
        assert!(Paper { letters: 200, edge: true, ..scan }.is_scan());
        assert!(!Paper { letters: 200, ..scan }.is_scan());
        assert!(!Paper { letters: 1, hidden: true, ..scan }.is_scan());
        assert!(!Paper { covered: 0.2, ..scan }.is_scan());
    }
}
