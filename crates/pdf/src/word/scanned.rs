//! Pages whose text is the one that a recogniser put over a picture.
//!
//! Each of its lines has the height that its letters have in the picture, so "como" is lower than "hágalo", and it leans as the
//! paper did. Here the lines of the same print get the same size, and all of them lie straight on their places. A page that went
//! through the scanner on its side is turned.

use super::model::family;
use super::read::{Area, Letter, Look, Page};
use crate::layer::FONT;
use crate::scan::{at_edge, next_to_none, COVERED};
use std::collections::BTreeMap;
use std::ops::Range;

/// Of a usual print, in parts of its size: tall letters, low ones, and what hangs under the line.
const TALL: f32 = 0.70;
const LOW: f32 = 0.48;
const HANGS: f32 = 0.21;
/// The sizes that people choose.
const SIZES: [f32; 18] = [6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0, 14.0, 16.0, 18.0, 20.0, 24.0, 28.0, 32.0, 36.0, 48.0, 60.0, 72.0];

/// Whether what is read on the page is the text of a recogniser and not what is seen. What our own put there always is, also
/// when a card of three lines has a stamp with more letters than the card.
fn is(page: &Page) -> bool {
    let (unseen, seen): (Vec<&Letter>, Vec<&Letter>) = page.letters.iter().filter(|l| !l.made && !l.code.is_whitespace()).partition(|l| hidden(page, l));
    if unseen.is_empty() {
        return false;
    }
    let ours = family(FONT).name;
    let covered = page.pictures.iter().map(|p| (p.area[2] - p.area[0]) * (p.area[3] - p.area[1])).sum::<f32>() >= COVERED * page.width * page.height;
    seen.len() * 4 < unseen.len() || unseen.iter().any(|l| page.looks[l.look as usize].font == ours) || covered && (seen.len() <= unseen.len() || few(page, &seen))
}

/// Whether these letters are only a number of page or a stamp.
pub fn few(page: &Page, letters: &[&Letter]) -> bool {
    let edge = |l: &&Letter| at_edge(f64::from((l.area[0] + l.area[2]) / 2.0 / page.width), f64::from((l.area[1] + l.area[3]) / 2.0 / page.height));
    next_to_none(letters.len(), letters.iter().all(edge))
}

fn hidden(page: &Page, letter: &Letter) -> bool {
    page.looks.get(letter.look as usize).is_some_and(|k| k.hidden)
}

struct Line {
    page: usize,
    letters: Range<usize>,
    count: usize,
    /// What the size of its print seems to be.
    size: f32,
    /// How much lower it stands.
    down: f32,
}

pub fn even(pages: &mut [Option<Page>]) {
    let mut lines = Vec::new();
    for (n, page) in pages.iter_mut().enumerate() {
        if let Some(page) = page.as_mut().filter(|p| is(p)) {
            page.scan = true;
            turn(page);
            straighten(page);
            lines.extend(in_lines(page).into_iter().map(|letters| measure(page, n, letters)));
        }
    }
    let print = |lines: &mut dyn Iterator<Item = &Line>| middle(&mut lines.map(|l| (l.size, l.count)).collect::<Vec<_>>());
    let Some(common) = print(&mut lines.iter()) else { return };
    // Papers of different prints can be in one file, so each page has its own, unless it is nearly that of the rest.
    let own: BTreeMap<usize, f32> = lines
        .chunk_by(|a, b| a.page == b.page)
        .filter_map(|page| print(&mut page.iter()).map(|size| (page[0].page, if (0.93..1.07).contains(&(size / common)) { common } else { size })))
        .collect();
    let chosen = |size: f32| SIZES.into_iter().min_by(|a, b| (a / size).ln().abs().total_cmp(&(b / size).ln().abs())).unwrap_or(size);
    for line in lines {
        let usual = own.get(&line.page).copied().unwrap_or(common);
        let part = line.size / usual;
        // A short line says little of its size.
        let least = if line.count < 20 { 0.65 } else { 0.84 };
        let size = chosen(if (least..1.2).contains(&part) { usual } else { line.size });
        let page = pages[line.page].as_mut().expect("it has lines");
        let look = page.looks.iter().position(|k| k.hidden && k.size == size && k.font.is_empty()).unwrap_or_else(|| {
            page.looks.push(Look { size, hidden: true, ..Look::default() });
            page.looks.len() - 1
        });
        let mut places: Vec<(f32, usize)> = page.letters[line.letters.clone()].iter().map(|l| (l.y, 1)).collect();
        let y = middle(&mut places).unwrap_or(0.0) + line.down;
        for letter in &mut page.letters[line.letters] {
            let by = y - letter.y;
            letter.y = y;
            letter.area[1] += by;
            letter.area[3] += by;
            letter.look = look as u32;
        }
    }
}

/// The value that has as much weight under it as over it.
fn middle(values: &mut [(f32, usize)]) -> Option<f32> {
    values.sort_by(|a, b| a.0.total_cmp(&b.0));
    let half = values.iter().map(|v| v.1).sum::<usize>() / 2;
    let mut sum = 0;
    values.iter().find(|v| {
        sum += v.1;
        sum > half
    }).map(|v| v.0)
}

/// Puts the letters of a recogniser line after line, from left to right, before those that are seen. PDFium gives them by their
/// place on the paper, which in a crooked one mixes the lines. Those that it made up are of that order, and go.
fn in_lines(page: &mut Page) -> Vec<Range<usize>> {
    let looks = &page.looks;
    let unseen = |l: &Letter| looks.get(l.look as usize).is_some_and(|k| k.hidden);
    let mut seen = Vec::new();
    let mut own: BTreeMap<u32, Vec<Letter>> = BTreeMap::new();
    let mut last = false;
    for letter in std::mem::take(&mut page.letters) {
        if letter.made {
            if last {
                seen.push(letter);
            }
            continue;
        }
        last = !unseen(&letter);
        if last {
            seen.push(letter);
        } else {
            own.entry(letter.look).or_default().push(letter);
        }
    }
    // The words of a line have the same size and stand at the same height.
    let mut rows: Vec<Vec<Letter>> = Vec::new();
    for (look, mut letters) in own {
        let near = 0.15 * page.looks[look as usize].size;
        letters.sort_by(|a, b| a.y.total_cmp(&b.y));
        let first = rows.len();
        for letter in letters {
            match rows[first..].last_mut() {
                Some(row) if letter.y - row[row.len() - 1].y < near && letter.angle == row[0].angle => row.push(letter),
                _ => rows.push(vec![letter]),
            }
        }
    }
    rows.iter_mut().for_each(|r| r.sort_by(|a, b| a.x.total_cmp(&b.x)));
    rows.sort_by(|a, b| a[0].y.total_cmp(&b[0].y));
    let mut out = Vec::new();
    for row in rows {
        let from = page.letters.len();
        page.letters.extend(row);
        out.push(from..page.letters.len());
    }
    page.letters.extend(seen);
    out
}

fn measure(page: &Page, number: usize, letters: Range<usize>) -> Line {
    let own = &page.letters[letters.clone()];
    let look = &page.looks[own[0].look as usize];
    let count = own.iter().filter(|l| !l.code.is_whitespace()).count();
    let mut line = Line { page: number, letters: letters.clone(), count, size: look.size.max(1.0), down: 0.0 };
    if look.font != family(FONT).name {
        return line;
    }
    // The height is from the top of the words to their bottom, without the one that goes out the most (see `scan::layer`).
    let words: Vec<String> = own.split(|l| l.code.is_whitespace()).filter(|w| !w.is_empty()).map(|w| w.iter().map(|l| l.code).collect()).collect();
    let with = |has: fn(char) -> bool| words.iter().filter(|w| w.contains(has)).count();
    let at = |part: f32| ((words.len().max(1) - 1) as f32 * part).round() as usize;
    let tall = with(|c| c.is_uppercase() || c.is_numeric() || "bdfhijklt/()[]{}|!?\"'%&€$ñáéíóúàèìòùüïâêîôûäëö".contains(c)) > at(0.15);
    let hangs = with(|c| "gjpqyç,;()[]{}|/Q".contains(c)) >= words.len().max(1) - at(0.85);
    let height = line.size;
    line.size = height / (if tall { TALL } else { LOW } + if hangs { HANGS } else { 0.0 });
    line.down = 0.2 * height - if hangs { HANGS * line.size } else { 0.0 };
    line
}

/// Text that goes up or down the page, or is upside down, is put as it is read. What else the page has is not of the text.
fn turn(page: &mut Page) {
    let mut sides = [0usize; 4];
    for letter in page.letters.iter().filter(|l| !l.made && !l.code.is_whitespace() && hidden(page, l)) {
        sides[(f32::from(letter.angle).rem_euclid(360.0) / 90.0).round() as usize % 4] += 1;
    }
    let side = (0..4).max_by_key(|&n| sides[n]).unwrap_or(0);
    if side == 0 || sides[side] * 10 < sides.iter().sum::<usize>() * 9 {
        return;
    }
    let (w, h) = (page.width, page.height);
    let place = |x: f32, y: f32| match side {
        1 => (y, w - x),
        2 => (w - x, h - y),
        _ => (h - y, x),
    };
    for letter in &mut page.letters {
        (letter.x, letter.y) = place(letter.x, letter.y);
        let ((ax, ay), (bx, by)) = (place(letter.area[0], letter.area[1]), place(letter.area[2], letter.area[3]));
        letter.area = [ax.min(bx), ay.min(by), ax.max(bx), ay.max(by)];
        letter.angle = near(f32::from(letter.angle) - 90.0 * side as f32);
    }
    let area = |a: &mut Area| {
        let ((ax, ay), (bx, by)) = (place(a[0], a[1]), place(a[2], a[3]));
        *a = [ax.min(bx), ay.min(by), ax.max(bx), ay.max(by)];
    };
    page.links.iter_mut().for_each(|l| area(&mut l.area));
    page.fields.iter_mut().for_each(|f| area(&mut f.area));
    page.rules.clear();
    page.fills.clear();
    page.drawings.clear();
    page.pictures.clear();
    if side != 2 {
        (page.width, page.height) = (h, w);
    }
}

/// The same angle, from -180 to 180.
fn near(angle: f32) -> i16 {
    ((angle + 180.0).rem_euclid(360.0) - 180.0).round() as i16
}

/// A page that went crooked through the scanner.
fn straighten(page: &mut Page) {
    let looks = &page.looks;
    let unseen = |l: &Letter| l.made || looks.get(l.look as usize).is_some_and(|k| k.hidden);
    // How each word leans, by how long it is.
    let mut slopes: Vec<(f32, usize)> = Vec::new();
    for word in page.letters.chunk_by(|a, b| a.object == b.object && !a.made && !b.made).filter(|w| w.len() > 2 && unseen(&w[0])) {
        let (first, last) = (&word[0], &word[word.len() - 1]);
        let long = last.x - first.x;
        if long > 5.0 {
            slopes.push(((last.y - first.y) / long, long as usize));
        }
    }
    let Some(slope) = middle(&mut slopes) else { return };
    // Less than this is noise, and more is not a paper that went crooked.
    if !(0.0005..0.2).contains(&slope.abs()) {
        return;
    }
    let angle = slope.atan();
    let (sin, cos) = angle.sin_cos();
    let (cx, cy) = (page.width / 2.0, page.height / 2.0);
    for letter in page.letters.iter_mut().filter(|l| unseen(l)) {
        let (dx, dy) = (letter.x - cx, letter.y - cy);
        let (x, y) = (cx + dx * cos + dy * sin, cy - dx * sin + dy * cos);
        let (bx, by) = (x - letter.x, y - letter.y);
        (letter.x, letter.y) = (x, y);
        letter.area = [letter.area[0] + bx, letter.area[1] + by, letter.area[2] + bx, letter.area[3] + by];
        letter.angle = near(f32::from(letter.angle) - angle.to_degrees());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A line as `scan::layer` writes it: from the top of its words to their bottom, without the one that goes out the most, and
    /// standing at a fifth of that.
    fn put(page: &mut Page, text: &str, base: f32, size: f32, slope: f32) {
        let words: Vec<&str> = text.split(' ').collect();
        let part = |mut values: Vec<f32>, at: f32| {
            values.sort_by(f32::total_cmp);
            values[((values.len() - 1) as f32 * at).round() as usize]
        };
        let top = part(words.iter().map(|w| base - if w.contains(|c: char| c.is_uppercase() || "bdfhklti".contains(c)) { TALL } else { LOW } * size).collect(), 0.15);
        let bottom = part(words.iter().map(|w| base + if w.contains(|c: char| "gjpqy".contains(c)) { HANGS * size } else { 0.0 }).collect(), 0.85);
        let height = bottom - top;
        page.looks.push(Look { font: family(FONT).name, size: height, hidden: true, ..Look::default() });
        let look = page.looks.len() as u32 - 1;
        let mut object = page.letters.last().map_or(0, |l| l.object) + 1;
        for (n, code) in text.chars().enumerate() {
            object += u32::from(code == ' ');
            let x = 70.0 + n as f32 * 0.5 * size;
            let y = bottom - 0.2 * height + (x - page.width / 2.0) * slope;
            page.letters.push(Letter { code, look, object, x, y, area: [x, y - 5.0, x + 0.5 * size, y], ..Letter::default() });
        }
    }

    #[test]
    fn a_page_on_its_side_is_turned() {
        for (angle, place) in [(90, (|x, y| (595.0 - y, x)) as fn(f32, f32) -> (f32, f32)), (180, |x, y| (595.0 - x, 842.0 - y)), (-90, |x, y| (y, 842.0 - x))] {
            let mut one = page();
            put(&mut one, "hagamos que quepa todo y no se pierda", 100.0, 11.0, 0.0);
            let straight = one.letters.clone();
            for letter in &mut one.letters {
                (letter.x, letter.y) = place(letter.x, letter.y);
                let ((ax, ay), (bx, by)) = (place(letter.area[0], letter.area[1]), place(letter.area[2], letter.area[3]));
                letter.area = [ax.min(bx), ay.min(by), ax.max(bx), ay.max(by)];
                letter.angle = angle;
            }
            turn(&mut one);
            for (letter, was) in one.letters.iter().zip(&straight) {
                assert!((letter.x - was.x).abs() < 0.01 && (letter.y - was.y).abs() < 0.01 && letter.angle == 0, "{angle}: {letter:?} was {was:?}");
            }
        }
    }

    const LONG: &str = "hagamos que quepa todo y no se pierda nada de ello aunque sea largo";

    fn rows(page: &Page) -> Vec<Vec<Letter>> {
        page.letters.chunk_by(|a, b| a.y == b.y).map(<[Letter]>::to_vec).collect()
    }

    fn page() -> Page {
        Page { width: 595.0, height: 842.0, ..Page::default() }
    }

    #[test]
    fn lines_of_the_same_print_have_the_same_size() {
        let mut one = page();
        put(&mut one, "Un aviso", 60.0, 18.0, 0.0);
        for (n, text) in ["como no se ve en una casa sin menos", "hagamos que quepa todo y no se pierda", "una rama es un caso raro en semana"].into_iter().enumerate() {
            put(&mut one, text, 100.0 + 13.4 * n as f32, 11.0, 0.0);
        }
        let mut pages = [Some(one), None];
        even(&mut pages);
        let one = pages[0].as_ref().unwrap();
        let seen: Vec<(f32, f32)> = rows(one).iter().map(|r| (one.looks[r[0].look as usize].size, r[0].y)).collect();
        assert_eq!(seen.len(), 4);
        for ((size, at), (should, place)) in seen.into_iter().zip([(18.0, 60.0), (11.0, 100.0), (11.0, 113.4), (11.0, 126.8)]) {
            assert!(size == should && (at - place).abs() < 0.2, "{size} at {at} for {should} at {place}");
        }
    }

    #[test]
    fn papers_of_two_prints_keep_one_size_each() {
        let paper = |sizes: &[f32]| {
            let mut one = page();
            sizes.iter().enumerate().for_each(|(n, size)| put(&mut one, LONG, 100.0 + 14.0 * n as f32, *size, 0.0));
            Some(one)
        };
        let mut pages = [paper(&[12.0; 9]), paper(&[10.4, 9.8, 10.2, 9.9, 10.3])];
        even(&mut pages);
        let sizes = |page: &Option<Page>| rows(page.as_ref().unwrap()).iter().map(|r| page.as_ref().unwrap().looks[r[0].look as usize].size).collect::<Vec<_>>();
        assert_eq!((sizes(&pages[0]), sizes(&pages[1])), (vec![12.0; 9], vec![10.0; 5]));
    }

    #[test]
    fn a_crooked_page_is_made_straight() {
        let mut one = page();
        for n in 0..6 {
            put(&mut one, LONG, 100.0 + 14.0 * n as f32, 11.0, 0.04);
        }
        // As PDFium gives them, by their place on the paper.
        one.letters.sort_by(|a, b| a.y.total_cmp(&b.y));
        let mut pages = [Some(one)];
        even(&mut pages);
        let one = pages[0].as_ref().unwrap();
        let rows = rows(one);
        assert_eq!(rows.len(), 6);
        assert!(rows.iter().all(|r| r.iter().map(|l| l.code).collect::<String>() == LONG));
    }

    #[test]
    fn a_stamp_over_a_scan_does_not_hide_what_was_read_in_it() {
        let mut card = page();
        put(&mut card, "Carnet de la biblioteca", 300.0, 11.0, 0.0);
        let ours = card.clone();
        for (n, y) in [780.0, 794.0].into_iter().enumerate() {
            put(&mut card, LONG, y, 9.0, 0.0);
            card.looks[n + 1].hidden = false;
        }
        assert!(is(&ours) && is(&card));
        // Text of another recogniser needs the picture to be one.
        card.looks[0].font = "Helvetica".into();
        assert!(!is(&card));
        card.pictures.push(super::super::read::Picture { area: [0.0, 0.0, 595.0, 842.0], object: 9, pixels: [1240, 1754], straight: true });
        assert!(is(&card));
        // And with much more that is seen, all over the page, it is a page with a background.
        for n in 0..30 {
            put(&mut card, LONG, 200.0 + 14.0 * n as f32, 11.0, 0.0);
            card.looks.last_mut().unwrap().hidden = false;
        }
        assert!(!is(&card));
    }

    #[test]
    fn a_page_with_its_own_text_is_left() {
        let mut one = page();
        put(&mut one, "Texto que se ve", 60.0, 12.0, 0.0);
        one.looks[0].hidden = false;
        let before = one.clone();
        let mut pages = [Some(one)];
        even(&mut pages);
        assert_eq!(pages[0].as_ref().unwrap(), &before);
    }
}
