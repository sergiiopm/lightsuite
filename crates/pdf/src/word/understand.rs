//! From the pages of a PDF to a document: what is a picture, what is a table, what comes after what, and what repeats on
//! every page. Pure: pages in, document out.

use super::grid::{self, Grid};
use super::model::*;
use super::paragraphs::*;
use super::read::{Area, Fill, Letter, Page, Rule};
use super::scanned::few;
use std::collections::{BTreeMap, HashMap, HashSet};

/// What did not go as editable text, or did not go.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Lost {
    /// The page could not be read at all.
    Unread,
    /// It has no text: it goes as a picture.
    Scan,
    /// A drawing goes as a picture, with the text that it had.
    Drawing,
    /// Text that was turned goes straight.
    Turned,
    /// Text that is not seen on the page, and is not passed.
    Hidden,
    /// A picture or a color behind the text of the whole page.
    Background,
    Equation,
    Notes,
    /// More things than what is read of a page.
    Cut,
    /// The numbers beside the lines, which Word counts by itself.
    LineNumbers,
    /// Letters that did not arrive, found when comparing.
    Letters,
    /// The text is what a recogniser read in the picture of the page, which does not go.
    Recognised,
}

pub type Losses = BTreeMap<Lost, Vec<usize>>;

pub fn say(losses: &mut Losses, what: Lost, page: usize) {
    let pages = losses.entry(what).or_default();
    if !pages.contains(&page) {
        pages.push(page);
    }
}

/// Codes from here on are pictures inside a line: they are private, and what a file has there is not a letter.
const IMAGE: u32 = 0x10_0000;
/// The same for the numbers of the notes at the foot.
const NOTE: u32 = 0x10_8000;

#[derive(Clone, Debug)]
enum Thing {
    Grid(Grid),
    Image(Image),
}

impl Thing {
    fn area(&self) -> Area {
        match self {
            Thing::Grid(g) => g.area,
            Thing::Image(i) => i.area,
        }
    }
}

/// A page once its letters are words and its lines are tables.
#[derive(Default)]
struct Sheet {
    number: usize,
    width: f32,
    height: f32,
    words: Vec<Word>,
    turned: Vec<Vec<Word>>,
    things: Vec<Thing>,
    rules: Vec<Rule>,
}

pub struct Understood {
    pub written: Written,
    pub losses: Losses,
    /// Every letter that has to be in the document, by page.
    pub letters: Vec<String>,
}

/// `pages`: None for one that could not be read.
pub fn understand(pages: &[Option<Page>]) -> Understood {
    let mut written = Written::default();
    let mut losses = Losses::new();
    let mut places: BTreeMap<usize, Vec<(f32, String)>> = BTreeMap::new();
    let mut sheets: Vec<Sheet> = Vec::new();
    for (n, page) in pages.iter().enumerate() {
        match page {
            Some(page) => sheets.push(prepare(n, page, &mut written.formats, &mut losses, &mut places)),
            None => {
                say(&mut losses, Lost::Unread, n);
                let (width, height) = sheets.last().map_or((595.3, 841.9), |s| (s.width, s.height));
                sheets.push(Sheet { number: n, width, height, ..Sheet::default() });
            }
        }
    }
    let habits = habits(&sheets);
    let edges = Edgings::find(&mut sheets);
    // What repeats on every page is once in the document, and is not counted here.
    let letters = sheets.iter().map(|s| s.words.iter().chain(s.turned.iter().flatten()).map(|w| format!("{}\u{1}", w.text())).collect::<String>().chars().filter(|c| (*c as u32) < IMAGE).collect()).collect();
    let mut lists = Vec::new();
    let mut counted = 1;
    for range in edges.ranges(&sheets) {
        let offset = edges.offsets[range.clone()].iter().rev().find_map(|o| *o);
        let first = range.start as i64;
        let mut section = section(&mut sheets[range.clone()], &edges.edgings(range), (offset.unwrap_or(1), &edges), &mut written.formats, &habits, &places, &mut written.notes);
        if let Some(offset) = offset.filter(|o| *o != counted) {
            section.number = Some(offset + first);
            counted = offset;
        }
        lists.push(section);
    }
    written.sections = lists;
    join_pages(&mut written.sections);
    justified(&mut written);
    lists_of(&mut written);
    same_numbers(&mut written);
    headings(&mut written);
    Understood { written, losses, letters }
}

fn contains(outer: &Area, inner: &Area) -> bool {
    let middle = [(inner[0] + inner[2]) / 2.0, (inner[1] + inner[3]) / 2.0];
    inside(middle, outer) && (outer[2] - outer[0]) * (outer[3] - outer[1]) > (inner[2] - inner[0]) * (inner[3] - inner[1])
}

fn size(a: &Area) -> f32 {
    (a[2] - a[0]).max(0.0) * (a[3] - a[1]).max(0.0)
}

fn union(a: Area, b: Area) -> Area {
    [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]
}

fn prepare(number: usize, page: &Page, formats: &mut Formats, losses: &mut Losses, places: &mut BTreeMap<usize, Vec<(f32, String)>>) -> Sheet {
    let whole = page.width * page.height;
    let mut sheet = Sheet { number, width: page.width, height: page.height, ..Sheet::default() };
    let big = |a: &Area| size(a) > 0.65 * whole;
    let hidden = |l: &Letter| page.looks.get(l.look as usize).is_some_and(|k| k.hidden);
    let real = |l: &&Letter| !l.made && !l.code.is_whitespace();
    let unseen = page.letters.iter().filter(real).filter(|l| hidden(l)).count();
    let seen = page.letters.iter().filter(real).count() - unseen;
    // The text that a recogniser put over a scan is the text of the page, with what is seen over it, as a stamp.
    let scan = page.scan;
    if scan {
        say(losses, Lost::Recognised, number);
    }
    if page.cut {
        say(losses, Lost::Cut, number);
    }
    if page.notes > 0 {
        say(losses, Lost::Notes, number);
    }
    if !scan && unseen > 0 {
        say(losses, Lost::Hidden, number);
    }
    let strips: f32 = page.pictures.iter().map(|p| size(&p.area)).sum();
    if seen + unseen == 0 && page.fields.is_empty() && (strips > 0.65 * whole || page.drawings.len() > 200) {
        say(losses, Lost::Scan, number);
        let image = Image { page: number, area: [0.0, 0.0, page.width, page.height], objects: None, scale: 200.0 / 72.0, original: false };
        sheet.things.push(Thing::Image(image));
        return sheet;
    }

    // Letters.
    let mut looks: HashMap<(u32, Option<String>), u32> = HashMap::new();
    let mut angles: BTreeMap<i16, Vec<Letter>> = BTreeMap::new();
    let mut last = 0;
    for letter in &page.letters {
        if letter.made {
            angles.entry(last).or_default().push(*letter);
            continue;
        }
        if !scan && hidden(letter) || letter.x < -5.0 || letter.y < -5.0 || letter.x > page.width + 5.0 || letter.y > page.height + 5.0 {
            continue;
        }
        last = if letter.angle.abs() <= 2 { 0 } else { letter.angle };
        angles.entry(last).or_default().push(*letter);
    }
    // Links look for the letters under them, and the places where they lead get a name.
    let links: Vec<(Area, String)> = page
        .links
        .iter()
        .filter_map(|l| {
            let to = match (&l.url, l.page) {
                (Some(url), _) => url.clone(),
                (None, Some(page_number)) => {
                    let down = l.y.map_or(0.0, |y| (page.height - y).max(0.0));
                    let name = format!("p{}_{}", page_number + 1, down.round() as i64);
                    let list = places.entry(page_number).or_default();
                    if !list.iter().any(|p| p.1 == name) {
                        list.push((down, name.clone()));
                    }
                    format!("#{name}")
                }
                _ => return None,
            };
            Some((l.area, to))
        })
        .collect();
    let mut objects: Vec<Vec<u32>> = Vec::new();
    for (angle, letters) in angles {
        let mut put = |letter: &Letter| {
            let middle = [(letter.area[0] + letter.area[2]) / 2.0, letter.y - 1.0];
            let link = links.iter().find(|l| inside(middle, &l.0)).map(|l| l.1.clone());
            *looks.entry((letter.look, link.clone())).or_insert_with(|| {
                let look = &page.looks[letter.look as usize];
                let own = !(scan && look.hidden);
                let font = if !own || look.font.is_empty() { "Calibri".to_owned() } else { look.font.clone() };
                formats.put(Format {
                    font,
                    size: (look.size * 2.0).round().clamp(2.0, 3276.0) as i64,
                    bold: look.bold && own,
                    italic: look.italic && own,
                    color: if own { look.color } else { [0; 3] },
                    link,
                    ..Format::default()
                })
            })
        };
        if angle == 0 {
            (sheet.words, objects) = words(&letters, page, &mut put);
            sheet.words.iter_mut().for_each(Word::from_the_right);
        } else {
            say(losses, Lost::Turned, number);
            // Straight, as if the page had been turned.
            let (sin, cos) = (-f32::from(angle)).to_radians().sin_cos();
            let turned: Vec<Letter> = letters
                .iter()
                .map(|l| {
                    let (x, y) = (l.x * cos - l.y * sin, l.x * sin + l.y * cos);
                    let long = if angle.rem_euclid(180) == 90 { l.area[3] - l.area[1] } else { page.looks[l.look as usize].size * 0.5 };
                    Letter { x, y, area: [x, y, x + long, y], ..*l }
                })
                .collect();
            sheet.turned.push(words(&turned, page, &mut put).0);
        }
    }
    if line_numbers(&mut sheet.words, &mut objects, page.width) {
        say(losses, Lost::LineNumbers, number);
    }
    for field in &page.fields {
        let format = formats.put(Format { font: "Arial".into(), size: if field.size > 3.0 { (field.size * 2.0) as i64 } else { 20 }, ..Format::default() });
        write_field(field, format, &mut sheet.words);
        objects.resize(sheet.words.len(), vec![]);
    }

    spread_letters(&mut sheet.words, &mut objects);
    let equations = if scan { vec![] } else { equations(&sheet.words, formats, page) };
    let formula = |a: &Area| equations.iter().any(|e| contains(e, a));

    // Lines under and through the letters, and colors behind them.
    let mut rules = Vec::new();
    let many = page.rules.len() + page.fills.len() > 5000;
    for rule in &page.rules {
        if many || formula(&rule.area) || !under_letters(rule, &mut sheet.words, formats) {
            rules.push(*rule);
        }
    }
    let mut fills = Vec::new();
    for fill in &page.fills {
        if size(&fill.area) > 0.8 * whole {
            if fill.color != [255; 3] {
                say(losses, Lost::Background, number);
            }
        } else if many || !behind_letters(fill, &mut sheet.words, formats) {
            fills.push(*fill);
        }
    }

    // Drawings: everything that touches is one.
    let mut pieces: Vec<(Area, u32)> = page.drawings.iter().filter(|d| !d.white).map(|d| (d.area, d.object)).collect();
    if many {
        pieces.extend(rules.drain(..).map(|r| (r.area, r.object)));
        pieces.extend(fills.drain(..).map(|f| (f.area, f.object)));
    }
    let before = pieces.len();
    pieces.retain(|p| size(&p.0) < 0.7 * whole);
    if pieces.len() < before {
        say(losses, Lost::Background, number);
    }
    let mut clusters: Vec<(Area, Vec<u32>)> = cluster(&pieces, page.width, page.height);
    clusters.extend(equations.iter().map(|e| (*e, vec![])));
    // Lines and fills that stand on a drawing are part of it.
    for (area, own) in &mut clusters {
        let near = [area[0] - 2.0, area[1] - 2.0, area[2] + 2.0, area[3] + 2.0];
        rules.retain(|r| {
            let part = r.area[0] >= near[0] && r.area[1] >= near[1] && r.area[2] <= near[2] && r.area[3] <= near[3];
            if part {
                own.push(r.object);
            }
            !part
        });
        fills.retain(|f| {
            let part = f.area[0] >= near[0] && f.area[1] >= near[1] && f.area[2] <= near[2] && f.area[3] <= near[3];
            if part {
                own.push(f.object);
            }
            !part
        });
    }
    let found = grid::grids(rules, fills, &sheet.words);
    sheet.rules = found.rules;
    let mut grids = found.grids;
    clusters.extend(found.drawings);
    // Colors that hold no text are drawings too, if they are big enough to be seen.
    let loose: Vec<(Area, u32)> = found.fills.iter().filter(|f| size(&f.area) > 60.0 && f.color != [255; 3]).map(|f| (f.area, f.object)).collect();
    clusters.extend(cluster(&loose, page.width, page.height));
    let white: Vec<(Area, u32)> = found.fills.iter().filter(|f| f.color == [255; 3]).map(|f| (f.area, f.object)).chain(page.drawings.iter().filter(|d| d.white).map(|d| (d.area, d.object))).collect();
    // A frame around the whole page is not a table.
    let held = |g: &Grid| g.rooms.iter().filter(|r| sheet.words.iter().any(|w| inside(w.middle(), &r.area))).count();
    grids.retain(|g| !(big(&g.area) && (g.rooms.len() == 1 || held(g) < 2)));
    // Bullets that are drawn, as browsers do, are letters again.
    for f in found.fills.iter().filter(|f| f.color != [255; 3] && size(&f.area) <= 60.0) {
        if let Some(word) = drawn_bullet(&f.area, '\u{25AA}', &sheet.words) {
            sheet.words.push(word);
            objects.push(vec![f.object]);
        }
    }
    for (area, mut own) in clusters {
        let hollow = page.drawings.iter().any(|d| d.hollow && own[..] == [d.object]);
        if let Some(word) = drawn_bullet(&area, if hollow { '\u{25E6}' } else { '\u{2022}' }, &sheet.words).filter(|_| own.len() == 1) {
            sheet.words.push(word);
            objects.push(own);
            continue;
        }
        let within: Vec<usize> = (0..sheet.words.len()).filter(|&n| inside(sheet.words[n].middle(), &area)).collect();
        let frame = own.len() <= 3 && within.len() >= 8 || within.len() > 80;
        if area[2] - area[0] < 2.0 && area[3] - area[1] < 2.0 {
            continue;
        }
        let equation = equations.contains(&area);
        if frame && !equation {
            // It is only the frame of a text, which stays as text.
            say(losses, Lost::Background, number);
            continue;
        }
        // White over another color is seen: the box of a form that is not ticked.
        own.extend(white.iter().filter(|w| contains(&area, &w.0)).map(|w| w.1));
        let mut area = [area[0] - 1.0, area[1] - 1.0, area[2] + 1.0, area[3] + 1.0];
        if equation {
            say(losses, Lost::Equation, number);
        } else if !within.is_empty() || size(&area) > 400.0 {
            say(losses, Lost::Drawing, number);
        }
        for &n in within.iter().rev() {
            let word = sheet.words.remove(n);
            own.extend(objects.remove(n));
            area = union(area, [word.x0, word.top(), word.x1, word.bottom()]);
        }
        grids.retain(|g| !(contains(&area, &g.area)));
        own.sort_unstable();
        own.dedup();
        sheet.things.push(Thing::Image(Image { page: number, area, objects: Some(own), scale: 3.0, original: false }));
    }

    // Pictures. One cut in strips is one.
    let mut pictures: Vec<Image> = Vec::new();
    for p in &page.pictures {
        let area = [p.area[0].max(0.0), p.area[1].max(0.0), p.area[2].min(page.width), p.area[3].min(page.height)];
        let (w, h) = (area[2] - area[0], area[3] - area[1]);
        if w < 1.5 || h < 1.5 {
            continue;
        }
        let scale = (p.pixels[0] as f32 / (p.area[2] - p.area[0])).max(p.pixels[1] as f32 / (p.area[3] - p.area[1])).clamp(1.0, 600.0 / 72.0);
        let image = Image { page: number, area, objects: Some(vec![p.object]), scale, original: p.straight && area == p.area };
        let near = |a: f32, b: f32| (a - b).abs() < 1.0;
        let strip = pictures.iter_mut().rev().take(3).find(|o| {
            let (a, b) = (&o.area, &area);
            near(a[0], b[0]) && near(a[2], b[2]) && (near(a[3], b[1]) || near(a[1], b[3])) || near(a[1], b[1]) && near(a[3], b[3]) && (near(a[2], b[0]) || near(a[0], b[2]))
        });
        match strip {
            Some(o) => {
                o.area = union(o.area, area);
                o.objects.get_or_insert_default().push(p.object);
                o.scale = o.scale.max(scale);
                o.original = false;
            }
            None => pictures.push(image),
        }
    }
    // One as large as the page is the scan that was read, or stands behind the text. With no text over it, or only a stamp, it is
    // what the page says.
    pictures.retain(|p| {
        if !big(&p.area) || seen + unseen == 0 {
            return true;
        }
        if scan {
            return false;
        }
        let shown: Vec<&Letter> = page.letters.iter().filter(real).filter(|l| !hidden(l)).collect();
        let over: Vec<&Letter> = shown.iter().copied().filter(|l| inside([(l.area[0] + l.area[2]) / 2.0, (l.area[1] + l.area[3]) / 2.0], &p.area)).collect();
        if !few(page, &over) {
            say(losses, Lost::Background, number);
            return false;
        }
        if few(page, &shown) {
            say(losses, Lost::Scan, number);
        }
        true
    });
    sheet.things.extend(pictures.into_iter().map(Thing::Image));
    sheet.things.extend(grids.into_iter().map(Thing::Grid));
    images_in_lines(&mut sheet);
    sheet
}

/// A small round or square drawing just before the first word of a line.
fn drawn_bullet(area: &Area, code: char, words: &[Word]) -> Option<Word> {
    let (w, h) = (area[2] - area[0], area[3] - area[1]);
    let middle = (area[1] + area[3]) / 2.0;
    if !(1.2..6.5).contains(&w) || (w - h).abs() > 0.8 {
        return None;
    }
    let level = |o: &Word| middle < o.base - 0.08 * o.size && middle > o.base - 0.62 * o.size;
    let next = words.iter().filter(|o| level(o) && h < 0.62 * o.size && (1.5..30.0).contains(&(o.x0 - area[2]))).min_by(|a, b| a.x0.total_cmp(&b.x0))?;
    if words.iter().any(|o| level(o) && o.x0 < area[2] && o.x1 > area[0] - 24.0) {
        return None;
    }
    let glyphs = vec![Glyph { code, format: next.glyphs[0].format, x0: area[0], x1: area[2] }];
    Some(Word { glyphs, x0: area[0], x1: area[2], base: next.base, size: next.size, spaced: true, guessed: false })
}

/// What was measured from the left of the page is measured from the left of its column.
fn shift(blocks: &mut [Block], by: f32) {
    for block in blocks {
        match block {
            Block::Paragraph(p) if matches!(p.align, Align::Left | Align::Justify) => p.left = (p.left - by).max(0.0),
            Block::Table(t) => t.left -= by,
            _ => {}
        }
    }
}

/// Words written with the letters far from each other, as in some titles: each letter came as a word.
fn spread_letters(words: &mut Vec<Word>, objects: &mut Vec<Vec<u32>>) {
    let mut n = 0;
    while n < words.len() {
        let size = words[n].size;
        let step = |a: &Word, b: &Word| (a.glyphs.len() == 1 && b.glyphs.len() == 1 && (a.base - b.base).abs() < 0.1 * size && (a.size - b.size).abs() < 0.1).then_some(b.x0 - a.x1);
        let gaps: Vec<f32> = words[n..].windows(2).map_while(|w| step(&w[0], &w[1]).filter(|g| *g > 0.0 && *g < 2.0 * size)).collect();
        if gaps.len() < 5 {
            n += gaps.len().max(1);
            continue;
        }
        let mut sorted = gaps.clone();
        sorted.sort_by(f32::total_cmp);
        let usual = sorted[sorted.len() / 3];
        let same = gaps.iter().filter(|g| (*g - usual).abs() < 0.08 * size).count();
        let alphabetic = words[n..=n + gaps.len()].iter().filter(|w| w.glyphs[0].code.is_alphabetic()).count();
        if same * 10 < gaps.len() * 7 || alphabetic * 10 < gaps.len() * 8 {
            n += gaps.len();
            continue;
        }
        // From the last one, so that the places before do not move.
        for at in (0..gaps.len()).rev() {
            if gaps[at] < usual + 0.12 * size {
                let next = words.remove(n + at + 1);
                let own = objects.remove(n + at + 1);
                let word = &mut words[n + at];
                (word.x1, word.spaced, word.guessed) = (next.x1, next.spaced, next.guessed);
                word.glyphs.extend(next.glyphs);
                objects[n + at].extend(own);
            } else {
                words[n + at].spaced = true;
            }
        }
        n += 1;
    }
}

/// Where there are formulas on their own, which only keep their form as a picture. Those inside of a sentence stay as text.
fn equations(words: &[Word], formats: &Formats, page: &Page) -> Vec<Area> {
    let math = |w: &Word| w.glyphs.iter().all(|g| formats.get(g.format).font.contains("Math"));
    let pieces: Vec<(Area, u32)> = words.iter().filter(|w| math(w)).map(|w| ([w.x0 - 0.5 * w.size, w.top() - 2.0, w.x1 + 0.5 * w.size, w.bottom() + 2.0], 0)).collect();
    let found = cluster(&pieces, page.width, page.height);
    let alone = |a: &Area| !words.iter().any(|w| !math(w) && w.middle()[1] > a[1] && w.middle()[1] < a[3] && w.x1 > a[0] - 60.0 && w.x0 < a[2] + 60.0);
    let long = |a: &Area| words.iter().filter(|w| inside(w.middle(), a)).map(|w| w.glyphs.len()).sum::<usize>() > 2;
    found.into_iter().map(|f| f.0).filter(|a| alone(a) && long(a)).collect()
}

/// Words of letters that come in the order of the file, and the objects of each.
fn words(letters: &[Letter], page: &Page, put: &mut impl FnMut(&Letter) -> u32) -> (Vec<Word>, Vec<Vec<u32>>) {
    let (mut out, mut objects): (Vec<Word>, Vec<Vec<u32>>) = (Vec::new(), Vec::new());
    let mut open = false;
    let mut taken: HashSet<(char, i32, i32)> = HashSet::new();
    // The origin of the letter before, and its size.
    let mut last_at: Option<(f32, f32)> = None;
    // A space in the middle of what may be a word, until the next letter says how wide it was.
    let mut space_at: Option<(f32, f32)> = None;
    for letter in letters {
        if letter.made && letter.code != '\u{2}' {
            // PDFium guessed a space here. The gap decides.
            if let Some(last) = out.last_mut() {
                last.guessed = true;
            }
            if matches!(letter.code, '\r' | '\n') {
                (open, space_at) = (false, None);
            }
            continue;
        }
        if letter.code.is_whitespace() {
            let size = page.looks[letter.look as usize].size.max(0.5);
            if let Some(last) = out.last_mut() {
                // Word leaves one without width after a letter of another font, in the middle of a word.
                let thin = letter.code == ' ' && (letter.area[2] - letter.area[0] < 0.02 * size || letter.x < last.x1 - 0.03 * size) && (letter.y - last.base).abs() < 0.1 * size;
                if thin {
                    last.guessed = true;
                    continue;
                }
                if open && letter.code == ' ' {
                    space_at = Some((letter.x, letter.y));
                }
                // One that stands in another place separates other words: here the gap decides.
                let beside = letter.x > last.x0 - 1.5 * size && letter.x < last.x1 + 1.5 * size && (letter.y - last.base).abs() < 0.5 * size;
                if beside {
                    last.spaced = true;
                } else {
                    last.guessed = true;
                }
            }
            open = false;
            continue;
        }
        if letter.made {
            continue;
        }
        let size = page.looks[letter.look as usize].size.max(0.5);
        if let (Some((x, y)), Some(last)) = (space_at.take(), out.last_mut()) {
            if (letter.x - x).abs() < 0.06 * size && (letter.y - y).abs() < 0.04 * size {
                (last.spaced, last.guessed, open) = (false, true, true);
            }
        }
        let (mut x0, x1, base) = (letter.x.min(letter.area[0]).max(letter.x - size), letter.area[2].max(letter.x + 0.05 * size).min(letter.x + 3.0 * size), letter.y);
        // One drawing of two letters, as in "fi", gives both the same place, and each the whole box or its part of it.
        let tied = open && last_at.is_some_and(|(x, y)| (letter.x - x).abs() < 0.02 && (base - y).abs() < 0.02);
        last_at = Some((letter.x, base));
        if tied {
            let last = out.last_mut().expect("it is open");
            if from_right(letter.code) {
                // As lam and alef: the second one is read after the first, so it is put a bit more to the left.
                // Some files say them the other way round, as they are drawn, but only lam before alef has a drawing for both.
                let before = last.glyphs.last().map_or((letter.code, x0), |g| (g.code, g.x0));
                let other = letter.code == '\u{644}' && matches!(before.0, '\u{622}' | '\u{623}' | '\u{625}' | '\u{627}' | '\u{671}');
                let x0 = before.1 + if other { 0.01 } else { -0.01 };
                last.glyphs.push(Glyph { code: letter.code, format: put(letter), x0, x1 });
                continue;
            }
            x0 = last.x1;
            last.x1 = last.x1.max(x1);
            last.glyphs.push(Glyph { code: letter.code, format: put(letter), x0, x1: last.x1 });
            continue;
        }
        // The same letter twice in the same place is how some programs make bold or a shadow.
        let spot = (letter.code, (x0 * 2.0).round() as i32, (base * 2.0).round() as i32);
        if (-1..=1).any(|a| (-1..=1).any(|b| taken.contains(&(spot.0, spot.1 + a, spot.2 + b)))) {
            continue;
        }
        taken.insert(spot);
        let glyph = Glyph { code: letter.code, format: put(letter), x0, x1 };
        if let (true, Some(last)) = (open, out.last_mut()) {
            let gap = (x0 - last.x1).max(last.x0 - x1);
            let near = if last.guessed { 0.09 } else { 0.17 };
            if (last.base - base).abs() < 0.04 * size + 0.1 && (last.size - size).abs() < 0.12 * size && gap < near * size && gap > -0.6 * size {
                last.guessed = false;
                last.glyphs.push(glyph);
                last.x0 = last.x0.min(x0);
                last.x1 = last.x1.max(x1);
                let own = objects.last_mut().expect("one for each word");
                if own.last() != Some(&letter.object) {
                    own.push(letter.object);
                }
                continue;
            }
        }
        out.push(Word { glyphs: vec![glyph], x0, x1, base, size, spaced: false, guessed: false });
        objects.push(vec![letter.object]);
        open = true;
    }
    (out, objects)
}

/// Takes away the numbers beside the lines of a text: a column at the left that counts by a constant step.
fn line_numbers(words: &mut Vec<Word>, objects: &mut Vec<Vec<u32>>, width: f32) -> bool {
    let value = |w: &Word| w.text().parse::<i64>().ok().filter(|_| w.glyphs.len() < 5);
    let mut own: Vec<(usize, i64)> = Vec::new();
    let Some(edge) = words.iter().filter(|w| value(w).is_some()).map(|w| w.x1).reduce(f32::min) else { return false };
    let mut text = f32::MAX;
    for (n, w) in words.iter().enumerate() {
        match value(w) {
            Some(v) if w.x1 < edge + 16.0 && w.x1 < 0.25 * width => own.push((n, v)),
            _ => text = text.min(w.x0),
        }
    }
    own.sort_by(|a, b| words[a.0].base.total_cmp(&words[b.0].base));
    // Most go from one to the next by the same step. Another section can start again, or count in another way.
    let step = own.windows(2).map(|w| w[1].1 - w[0].1).next().unwrap_or(0);
    let step = if step < 1 { own.windows(2).map(|w| w[1].1 - w[0].1).find(|s| *s > 0).unwrap_or(0) } else { step };
    let even = own.windows(2).filter(|w| w[1].1 - w[0].1 != step && w[1].1 > step).count() * 6 <= own.len();
    let right = words.iter().map(|w| w.x1).fold(0.0, f32::max);
    let flush = own.windows(2).all(|w| (words[w[0].0].x1 - words[w[1].0].x1).abs() < 1.0);
    if step < 1 || own.len() < if step == 1 { 10 } else { 3 } || !even || !flush || text < edge + 3.0 || right - text < 0.5 * width {
        return false;
    }
    let mut gone: Vec<usize> = own.iter().map(|o| o.0).collect();
    gone.sort_unstable();
    for n in gone.into_iter().rev() {
        words.remove(n);
        objects.remove(n);
    }
    true
}

/// The value of a field, as words over its box.
fn write_field(field: &super::read::Field, format: u32, words: &mut Vec<Word>) {
    let [l, t, r, b] = field.area;
    let size = if field.size > 3.0 { field.size } else { ((b - t) * 0.7).clamp(6.0, 12.0) };
    let rows: Vec<&str> = field.text.lines().collect();
    let base = if field.multiline { t + size } else { (t + b) / 2.0 + 0.3 * size };
    for (n, row) in rows.iter().enumerate() {
        let total = row.chars().count().max(1) as f32;
        let wide = (0.5 * size).min((r - l - 2.0) / total).max(0.05);
        let mut x = l + 2.0;
        for part in row.split(' ') {
            let glyphs: Vec<Glyph> = part.chars().enumerate().map(|(n, code)| Glyph { code, format, x0: x + n as f32 * wide, x1: x + (n + 1) as f32 * wide }).collect();
            let x1 = x + glyphs.len() as f32 * wide;
            if !glyphs.is_empty() {
                words.push(Word { glyphs, x0: x, x1, base: base + n as f32 * size * 1.2, size, spaced: true, guessed: false });
            }
            x = x1 + wide;
        }
    }
}

/// An underline or a strike: the letters get it, and the line is not one any more.
fn under_letters(rule: &Rule, words: &mut [Word], formats: &mut Formats) -> bool {
    if !rule.flat() {
        return false;
    }
    let [l, t, r, b] = rule.area;
    let y = (t + b) / 2.0;
    let on = |w: &Word| -> Option<bool> {
        if w.x1 < l + 0.5 || w.x0 > r - 0.5 || rule.thick > 0.16 * w.size + 0.3 {
            return None;
        }
        let down = (y - w.base) / w.size;
        if (0.02..0.27).contains(&down) {
            Some(true)
        } else if (-0.42..-0.14).contains(&down) {
            Some(false)
        } else {
            None
        }
    };
    let own: Vec<(usize, bool)> = words.iter().enumerate().filter_map(|(n, w)| Some((n, on(w)?))).collect();
    let from = own.iter().map(|o| words[o.0].x0).fold(f32::MAX, f32::min).max(l);
    let to = own.iter().map(|o| words[o.0].x1).fold(f32::MIN, f32::max).min(r);
    if own.is_empty() || to - from < 0.8 * (r - l) - 3.0 {
        return false;
    }
    for (n, under) in own {
        for g in &mut words[n].glyphs {
            if (g.x0 + g.x1) / 2.0 > l - 0.3 && (g.x0 + g.x1) / 2.0 < r + 0.3 {
                g.format = formats.with(g.format, |f| if under { f.underline = true } else { f.strike = true });
            }
        }
    }
    true
}

/// A color as tall as a line and as long as its words is that of a marker.
fn behind_letters(fill: &Fill, words: &mut [Word], formats: &mut Formats) -> bool {
    let [l, t, r, b] = fill.area;
    let own: Vec<usize> = (0..words.len())
        .filter(|&n| {
            let w = &words[n];
            let m = w.middle();
            m[1] > t && m[1] < b && w.x1 > l + 0.5 && w.x0 < r - 0.5 && b - t < 1.75 * w.size && t < w.base - 0.5 * w.size && b > w.base - 0.05 * w.size
        })
        .collect();
    let from = own.iter().map(|&n| words[n].x0).fold(f32::MAX, f32::min);
    let to = own.iter().map(|&n| words[n].x1).fold(f32::MIN, f32::max);
    // The marker can also end in the middle of a word, and take the space after it.
    let gap = own.first().map_or(0.0, |&n| 0.45 * words[n].size);
    if own.is_empty() || l < from - 1.0 && from > l + 1.0 || r > to + gap {
        return false;
    }
    if fill.color == [255; 3] {
        return true;
    }
    for n in own {
        for g in &mut words[n].glyphs {
            if (g.x0 + g.x1) / 2.0 > l && (g.x0 + g.x1) / 2.0 < r {
                g.format = formats.with(g.format, |f| f.behind = Some(fill.color));
            }
        }
    }
    true
}

/// Groups what touches, on a board of small squares, so that a plan with thousands of lines costs the same.
fn cluster(pieces: &[(Area, u32)], width: f32, height: f32) -> Vec<(Area, Vec<u32>)> {
    const STEP: f32 = 4.0;
    if pieces.is_empty() || !(width > 0.0 && height > 0.0) {
        return Vec::new();
    }
    let step = STEP.max(width.max(height) / 1000.0);
    let (columns, rows) = ((width / step) as usize + 2, (height / step) as usize + 2);
    let place = |n: f32, most: usize| ((n / step).max(0.0) as usize).min(most - 1);
    let boxes = |a: &Area| (place(a[0] - 1.0, columns), place(a[1] - 1.0, rows), place(a[2] + 1.0, columns), place(a[3] + 1.0, rows));
    let mut board = vec![0u32; columns * rows];
    for (area, _) in pieces {
        let (l, t, r, b) = boxes(area);
        for y in t..=b {
            board[y * columns + l..=y * columns + r].fill(u32::MAX);
        }
    }
    let mut names = 0;
    for start in 0..board.len() {
        if board[start] != u32::MAX {
            continue;
        }
        names += 1;
        let mut todo = vec![start];
        board[start] = names;
        while let Some(at) = todo.pop() {
            let (x, y) = (at % columns, at / columns);
            let sides = [(x > 0).then(|| at - 1), (x + 1 < columns).then_some(at + 1), (y > 0).then(|| at - columns), (y + 1 < rows).then_some(at + columns)];
            for side in sides.into_iter().flatten() {
                if board[side] == u32::MAX {
                    board[side] = names;
                    todo.push(side);
                }
            }
        }
    }
    let mut out: BTreeMap<u32, (Area, Vec<u32>)> = BTreeMap::new();
    for (area, object) in pieces {
        let (l, t, ..) = boxes(area);
        let area = [area[0].max(0.0), area[1].max(0.0), area[2].min(width), area[3].min(height)];
        let group = out.entry(board[t * columns + l]).or_insert((area, Vec::new()));
        group.0 = union(group.0, area);
        group.1.push(*object);
    }
    out.into_values().filter(|(a, _)| a[2] > a[0] && a[3] > a[1]).collect()
}

/// A picture that stands on a line of text goes in the line.
fn images_in_lines(sheet: &mut Sheet) {
    let mut put = Vec::new();
    for (n, thing) in sheet.things.iter().enumerate() {
        let Thing::Image(image) = thing else { continue };
        let [l, t, r, b] = image.area;
        let beside = |w: &&Word| (w.base - b).abs() < 0.35 * w.size + 1.0 && (w.x1 <= l + 1.0 && l - w.x1 < 2.0 * w.size || w.x0 >= r - 1.0 && w.x0 - r < 2.0 * w.size);
        let Some(next) = sheet.words.iter().find(beside) else { continue };
        // Beside a tall one there are other lines, and then it is not in this one.
        let others = sheet.words.iter().filter(|w| w.middle()[1] > t && w.base < next.base - 0.5 * w.size && (w.x1 - l).abs().min((w.x0 - r).abs()) < 60.0).count();
        if others == 0 && b - t < 160.0 {
            let code = char::from_u32(IMAGE + n as u32).unwrap_or('\u{FFFD}');
            put.push(Word { glyphs: vec![Glyph { code, format: next.glyphs[0].format, x0: l, x1: r }], x0: l, x1: r, base: next.base, size: next.size, spaced: false, guessed: false });
        }
    }
    sheet.words.extend(put);
}

fn habits(sheets: &[Sheet]) -> Habits {
    let mut words = HashSet::new();
    let mut leads: BTreeMap<i32, usize> = BTreeMap::new();
    let (mut ends, mut total) = (0, 0);
    for sheet in sheets {
        for word in &sheet.words {
            let text: String = word.text().trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
            if text.chars().count() > 3 && words.len() < 200_000 {
                words.insert(text);
            }
        }
        let rows = lines(segments(sheet.words.clone()));
        let wide = rows.iter().map(|l| l.x1).fold(0.0, f32::max);
        for pair in rows.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            total += 1;
            ends += usize::from(a.words().last().is_some_and(|w| matches!(w.glyphs[w.glyphs.len() - 1].code, '-' | '\u{2}' | '\u{AD}')));
            if (a.size - b.size).abs() < 0.2 && a.parts.len() == 1 && b.parts.len() == 1 && (a.x0 - b.x0).abs() < 1.0 && a.x1 > wide - 5.0 * a.size {
                let lead = (b.base - a.base) / a.size;
                if (0.9..2.6).contains(&lead) {
                    *leads.entry((lead * 50.0).round() as i32).or_default() += 1;
                }
            }
        }
    }
    let lead = leads.iter().max_by_key(|l| *l.1).filter(|l| *l.1 > 1).map_or(1.25, |l| *l.0 as f32 / 50.0);
    Habits { lead: lead.max(1.1), divides: ends * 33 > total, words }
}

// ---------------------------------------------------------------- headers and footers

/// What repeats at the top and at the bottom of the pages.
struct Edgings {
    /// For each page, what it says, to know when it changes, and its lines.
    pages: Vec<[(String, Vec<Line>); 2]>,
    /// What to add to the place of each page in the file to have the number that it shows. None when it shows none.
    offsets: Vec<Option<i64>>,
    /// For each page, side and line, which of its numbers is the one of the page.
    marks: Vec<[Vec<Vec<bool>>; 2]>,
    count: usize,
}

/// A line without its numbers, and them.
fn pattern(line: &Line) -> (String, Vec<i64>) {
    let (mut out, mut numbers) = (String::new(), Vec::new());
    let mut digits = String::new();
    for c in line.text().chars().chain(['\0']) {
        if c.is_ascii_digit() {
            digits.push(c);
            continue;
        }
        if !digits.is_empty() {
            out.push('#');
            numbers.push(digits.parse().unwrap_or(-1));
            digits.clear();
        }
        out.push(c);
    }
    (out, numbers)
}

/// Of what repeats at the top and at the foot of the pages, leaves what is a header: a few lines near the edge and a clear gap
/// before the text. In copies of the same page the text repeats too, and there only the very margin is one.
/// Answers whether some pages are copies.
fn in_the_margin(rows: &[Vec<Line>], sheets: &[Sheet], tops: &mut [Vec<Line>], lows: &mut [Vec<Line>]) -> bool {
    let texts: Vec<Vec<String>> = rows.iter().map(|r| r.iter().map(Line::text).collect()).collect();
    let near = |n: usize| [-2i64, -1, 1, 2].into_iter().filter_map(move |s| usize::try_from(n as i64 + s).ok()).filter(|o| *o < rows.len());
    let copies: Vec<bool> = (0..rows.len())
        .map(|n| {
            let inner = tops[n].len()..rows[n].len().saturating_sub(lows[n].len()).max(tops[n].len());
            if inner.is_empty() {
                return rows[n].len() > 3;
            }
            let equal = |o: usize| inner.clone().filter(|i| rows[o].iter().zip(&texts[o]).any(|(l, t)| (l.base - rows[n][*i].base).abs() < 2.5 && *t == texts[n][*i])).count();
            near(n).map(equal).max().unwrap_or(0) * 4 >= inner.len()
        })
        .collect();
    for (low, list) in [(false, tops), (true, lows)] {
        // From the edge of the page to its middle.
        let inward = |n: usize| -> Vec<&Line> { if low { rows[n].iter().rev().collect() } else { rows[n].iter().collect() } };
        let kept: Vec<usize> = (0..rows.len())
            .map(|n| {
                let page = inward(n);
                let (part, most) = if copies[n] { (0.06, 2) } else if rows.len() < 4 { (0.1, 3) } else { (0.16, 6) };
                let edge = |l: &Line| if low { sheets[n].height - l.base } else { l.base };
                let clear = |k: usize| {
                    let (Some(next), line) = (page.get(k), page[k - 1]) else { return true };
                    let gap = if low { line.top() - next.bottom() } else { next.top() - line.bottom() };
                    gap > 0.6 * line.size.min(next.size)
                };
                (1..=list[n].len().min(most)).rev().find(|&k| edge(page[k - 1]) < part * sheets[n].height && clear(k)).unwrap_or(0)
            })
            .collect();
        // Where the text comes nearer on one page, the header is still the one of the pages beside it.
        let whole: Vec<usize> = (0..rows.len())
            .map(|n| {
                let page = inward(n);
                let shared = |l: &Line| near(n).any(|o| !copies[o] && inward(o)[..kept[o]].iter().any(|m| (l.base - m.base).abs() < 2.5 && pattern(l).0 == pattern(m).0));
                if copies[n] { kept[n] } else { kept[n].max(page[..list[n].len()].iter().take_while(|l| shared(l)).count()) }
            })
            .collect();
        for (own, keep) in list.iter_mut().zip(whole) {
            if low {
                own.drain(..own.len() - keep);
            } else {
                own.truncate(keep);
            }
        }
    }
    copies.contains(&true)
}

/// Whether two lines of two pages are the same one. Only numbers that count pages can change.
fn same(a: &Line, b: &Line, step: i64) -> bool {
    let ((x, n), (y, m)) = (pattern(a), pattern(b));
    let close = (a.base - b.base).abs() < 2.5;
    close && x == y && n.iter().zip(&m).all(|(n, m)| n == m || m - n == step)
}

impl Edgings {
    fn find(sheets: &mut [Sheet]) -> Edgings {
        let rows: Vec<Vec<Line>> = sheets
            .iter()
            .map(|s| {
                let free: Vec<Word> = s.words.iter().filter(|w| !s.things.iter().any(|t| matches!(t, Thing::Grid(g) if inside(w.middle(), &g.area)))).cloned().collect();
                lines(segments(free))
            })
            .collect();
        let mut pages = Vec::new();
        let (mut tops, mut lows) = (Vec::new(), Vec::new());
        for (n, sheet) in sheets.iter().enumerate() {
            let repeats = |line: &Line| {
                [-2i64, -1, 1, 2].iter().any(|step| {
                    let other = usize::try_from(n as i64 + step).ok().filter(|o| *o < sheets.len());
                    other.is_some_and(|o| sheets[o].height == sheet.height && rows[o].iter().any(|l| same(line, l, *step)))
                })
            };
            let zone = 0.16 * sheet.height;
            let top: Vec<Line> = rows[n].iter().take_while(|l| l.base < zone && repeats(l)).cloned().collect();
            let mut low: Vec<Line> = rows[n].iter().rev().take_while(|l| l.base > sheet.height - zone && repeats(l)).cloned().collect();
            low.reverse();
            tops.push(top);
            lows.push(low);
        }
        let alike = in_the_margin(&rows, sheets, &mut tops, &mut lows);
        // Another text on each page, as with a first page, an even and an odd one: always at the same height, both at the top
        // and at the foot, and apart from the rest.
        if sheets.len() > 2 && !alike && tops.iter().chain(&lows).all(Vec::is_empty) {
            let ends = |low: bool| -> Option<Vec<Line>> {
                let pick = |(page, sheet): (&Vec<Line>, &Sheet)| {
                    let (line, next) = if low { (page.last()?, page.len().checked_sub(2).map(|n| &page[n])?) } else { (page.first()?, page.get(1)?) };
                    let (edge, gap) = if low { (sheet.height - line.base, line.top() - next.bottom()) } else { (line.base, next.top() - line.bottom()) };
                    (page.len() > 3 && edge < 0.1 * sheet.height && gap > 0.8 * line.size && line.size < next.size + 1.0).then(|| line.clone())
                };
                let found: Vec<Line> = rows.iter().zip(sheets.iter()).map(pick).collect::<Option<_>>()?;
                let level = sheets.iter().all(|s| s.height == sheets[0].height) && found.iter().all(|l| (l.base - found[0].base).abs() < 1.0);
                level.then_some(found)
            };
            if let (Some(top), Some(low)) = (ends(false), ends(true)) {
                tops = top.into_iter().map(|l| vec![l]).collect();
                lows = low.into_iter().map(|l| vec![l]).collect();
            }
        }
        // A page that says something else in the same place, as the first one, has its own.
        let spots = |list: &[Vec<Line>]| list.iter().flatten().map(|l| l.base).collect::<Vec<f32>>();
        let (at_top, at_low) = (spots(&tops), spots(&lows));
        for (n, sheet) in sheets.iter().enumerate() {
            let own = |l: &&Line, at: &[f32]| at.iter().any(|y| (y - l.base).abs() < 2.0) && l.size > 0.0;
            let (mut top, mut low) = (std::mem::take(&mut tops[n]), std::mem::take(&mut lows[n]));
            let body = |from: usize| rows[n].get(from).map_or(sheet.height, |l| l.top());
            if top.is_empty() {
                let some: Vec<Line> = rows[n].iter().take_while(|l| own(l, &at_top)).cloned().collect();
                if some.last().is_some_and(|l| body(some.len()) - l.bottom() > 0.8 * l.size) {
                    top = some;
                }
            }
            if low.is_empty() {
                let some: Vec<Line> = rows[n].iter().rev().take_while(|l| own(l, &at_low)).cloned().collect();
                let before = rows[n].len().checked_sub(some.len() + 1).map_or(0.0, |i| rows[n][i].bottom());
                if some.last().is_some_and(|l| l.top() - before > 0.8 * l.size) {
                    low = some;
                    low.reverse();
                }
            }
            // When all the page repeats there is no way to know what is a header.
            let all = top.len() + low.len() >= rows[n].len() && rows[n].len() > 3;
            let (top, low) = if all { (vec![], vec![]) } else { (top, low) };
            pages.push([(String::new(), top), (String::new(), low)]);
        }
        // A number that goes from one page to the next as the pages do is theirs. Any other is part of the text.
        let mut offsets = vec![None; pages.len()];
        let says: Vec<[(String, Vec<Vec<bool>>); 2]> = (0..pages.len())
            .map(|n| {
                [0, 1].map(|side| {
                    let (mut out, mut marks) = (String::new(), Vec::new());
                    for line in &pages[n][side].1 {
                        let (text, numbers) = pattern(line);
                        let mut own = Vec::new();
                        let mut numbers = numbers.iter().enumerate();
                        for c in text.chars() {
                            let Some((k, v)) = (if c == '#' { numbers.next() } else { None }) else {
                                out.push(c);
                                continue;
                            };
                            let other = |step: i64| {
                                let page = pages.get(usize::try_from(n as i64 + step).ok()?)?;
                                let twin = page[side].1.iter().map(|l| (l, pattern(l))).find(|(l, p)| (l.base - line.base).abs() < 2.5 && p.0 == text)?;
                                twin.1 .1.get(k).copied()
                            };
                            let near = [-2, -1, 1, 2].map(|step| (step, other(step)));
                            let follows = near.iter().any(|(step, m)| *m == Some(v + step));
                            // Nothing to compare with, as on a first page: only if it says that it is one, or says nothing else.
                            let named = ["pag", "p\u{e1}g", "seite"].iter().any(|w| text.to_lowercase().contains(w)) || !text.chars().any(char::is_alphabetic);
                            let alone = near.iter().all(|m| m.1.is_none()) && *v == n as i64 + 1 && named;
                            let offset = v - n as i64;
                            // The only page of a chapter goes on from the page before.
                            let last = k + 1 == text.matches('#').count();
                            let part = |c: Option<char>| c.is_some_and(|c| !c.is_ascii_punctuation());
                            let shown = text.trim();
                            let apart = k == 0 && shown.starts_with('#') && part(shown.chars().nth(1)) || last && shown.ends_with('#') && part(shown.chars().rev().nth(1));
                            let goes_on = apart && near.iter().all(|m| m.1.is_none()) && n > 0 && offsets[n - 1] == Some(offset);
                            own.push((follows || alone || goes_on) && offsets[n].is_none_or(|o| o == offset));
                            if own.last() == Some(&true) {
                                offsets[n] = Some(offset);
                                out += &format!("#{offset}");
                            } else {
                                out += &format!("={v}");
                            }
                        }
                        out.push('\n');
                        marks.push(own);
                    }
                    (out, marks)
                })
            })
            .collect();
        let mut marks = Vec::new();
        for (page, [top, low]) in pages.iter_mut().zip(says) {
            (page[0].0, page[1].0) = (top.0, low.0);
            marks.push([top.1, low.1]);
        }
        for (sheet, own) in sheets.iter_mut().zip(&pages) {
            let gone: Vec<(f32, f32)> = own.iter().flat_map(|e| &e.1).flat_map(|l| l.words()).map(|w| (w.x0, w.base)).collect();
            if !gone.is_empty() {
                let free = |w: &Word| !gone.contains(&(w.x0, w.base));
                sheet.words.retain(free);
            }
        }
        Edgings { count: pages.len(), pages, offsets, marks }
    }

    fn says(&self, page: usize) -> (&str, &str) {
        (&self.pages[page][0].0, &self.pages[page][1].0)
    }

    /// Whether some pages can have the same headers: one for the first, and one for all or for odd and even.
    fn fits(&self, range: &std::ops::Range<usize>) -> bool {
        let rest = range.start + 1..range.end;
        // Word does not count from less than 0: the pages before the first number are of another section.
        if range.clone().any(|p| self.offsets[p].is_some_and(|o| o + (range.start as i64) < 0)) {
            return false;
        }
        let even = |from: usize| (from..range.end).all(|p| self.says(p) == self.says(from));
        let parity = |from: usize| (from..range.end).all(|p| self.says(p) == self.says(from + (p - from) % 2));
        range.len() < 3 && even(range.start) || rest.is_empty() || even(rest.start) || range.len() > 3 && (parity(range.start) || parity(rest.start))
    }

    /// Pages that go in the same section.
    fn ranges(&self, sheets: &[Sheet]) -> Vec<std::ops::Range<usize>> {
        let mut out: Vec<std::ops::Range<usize>> = Vec::new();
        for (n, sheet) in sheets.iter().enumerate() {
            if let Some(last) = out.last_mut() {
                let before = &sheets[last.start];
                let alike = (before.width - sheet.width).abs() < 1.0 && (before.height - sheet.height).abs() < 1.0;
                // One more page can show that what looked like a change was odd and even.
                let more = |to: usize| self.fits(&(last.start..to));
                if alike && (more(n + 1) || (n + 2..=n + 3).any(|to| to <= self.count && more(to))) {
                    last.end = n + 1;
                    continue;
                }
            }
            out.push(n..n + 1);
        }
        out
    }

    fn edgings(&self, range: std::ops::Range<usize>) -> [Vec<(EdgeKind, Vec<Line>, usize)>; 2] {
        [0, 1].map(|side| {
            let at = |p: usize| (&self.pages[p][side].0, &self.pages[p][side].1);
            let pages: Vec<usize> = range.clone().collect();
            let mut out = Vec::new();
            let Some((&first, rest)) = pages.split_first() else { return out };
            let common = rest.first().copied().unwrap_or(first);
            let uniform = rest.iter().all(|p| at(*p).0 == at(common).0);
            if uniform {
                out.push((EdgeKind::Common, at(common).1.clone(), common));
            } else {
                // Odd and even by the number of the page in the file.
                for p in rest.iter().take(2) {
                    out.push((if p % 2 == 0 { EdgeKind::Common } else { EdgeKind::Even }, at(*p).1.clone(), *p));
                }
            }
            let like = if uniform { common } else { rest.get(1).copied().unwrap_or(common) };
            if at(first).0 != at(like).0 {
                out.push((EdgeKind::First, at(first).1.clone(), first));
            }
            out
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum EdgeKind {
    Common,
    First,
    Even,
}

/// The numbers of a header that count pages become counters.
/// `marks`: for each line, which of its numbers is the one of the page.
fn count_pages(blocks: &mut [Block], marks: &[Vec<bool>], page: i64, pages: usize) {
    for (block, marks) in blocks.iter_mut().zip(marks) {
        let Block::Paragraph(p) = block else { continue };
        let mut out = Vec::new();
        let mut done = false;
        let mut marks = marks.iter();
        // What there is after the number of the page: "of", or nothing that could be between it and how many there are.
        let mut since = String::new();
        for inline in std::mem::take(&mut p.inlines) {
            let Inline::Text(text, format) = inline else {
                out.push(inline);
                continue;
            };
            let mut plain = String::new();
            let mut chars = text.chars().peekable();
            while let Some(c) = chars.next() {
                if !c.is_ascii_digit() {
                    since.push(c);
                    plain.push(c);
                    continue;
                }
                let mut digits = String::from(c);
                while let Some(d) = chars.next_if(char::is_ascii_digit) {
                    digits.push(d);
                }
                let value: usize = digits.parse().unwrap_or(usize::MAX);
                let tied = plain.chars().last().is_some_and(|l| l.is_alphanumeric() || matches!(l, '/' | '.' | ','));
                let kind = if marks.next() == Some(&true) && i64::try_from(value).is_ok_and(|v| v == page) && !done {
                    done = true;
                    since.clear();
                    Some(Counter::Page)
                } else if value == pages && done && !tied && since.trim().chars().count() < 5 {
                    Some(Counter::Pages)
                } else {
                    None
                };
                match kind {
                    Some(kind) => {
                        if !plain.is_empty() {
                            out.push(Inline::Text(std::mem::take(&mut plain), format));
                        }
                        out.push(Inline::Count(kind, digits, format));
                    }
                    None => {
                        since += "#####";
                        plain += &digits;
                    }
                }
            }
            if !plain.is_empty() {
                out.push(Inline::Text(plain, format));
            }
        }
        p.inlines = out;
    }
}

// ---------------------------------------------------------------- a section

fn section(sheets: &mut [Sheet], edges: &[Vec<(EdgeKind, Vec<Line>, usize)>; 2], (offset, all): (i64, &Edgings), formats: &mut Formats, habits: &Habits, places: &BTreeMap<usize, Vec<(f32, String)>>, notes: &mut Vec<Vec<Block>>) -> Section {
    let (width, height) = (sheets[0].width, sheets[0].height);
    // How many pages there are, only when it is true.
    let total = places_total(edges, offset).filter(|t| *t == all.count).unwrap_or(usize::MAX);
    // The margins: where most lines start and where the longest ones end.
    let (mut lefts, mut rights) = (Vec::new(), Vec::new());
    let (mut top, mut low) = (f32::MAX, f32::MIN);
    for sheet in sheets.iter() {
        for line in lines(segments(sheet.words.clone())) {
            lefts.push(line.x0);
            rights.push(line.x1);
            top = top.min(line.base - 0.95 * line.size);
            low = low.max(line.base + 0.25 * line.size);
        }
        for thing in &sheet.things {
            let a = thing.area();
            top = top.min(a[1]);
            low = low.max(a[3]);
            if let Thing::Grid(g) = thing {
                // The text of a cell starts after its side, and it is that text that stands on the margin.
                lefts.push(g.area[0] + 5.4);
                rights.push(g.area[2] - 5.4);
            }
        }
    }
    let margin = |list: &mut Vec<f32>, sign: f32| {
        list.sort_by(|a, b| (a * sign).total_cmp(&(b * sign)));
        let least = (list.len() / 40).clamp(1, 12) + usize::from(list.len() > 6);
        let near = |at: f32| list.iter().filter(|n| (**n - at).abs() < 1.5).count();
        list.iter().copied().find(|at| near(*at) >= least).or(list.first().copied())
    };
    let left = margin(&mut lefts, 1.0).unwrap_or(72.0).clamp(0.0, width * 0.45);
    let mut right = margin(&mut rights, -1.0).unwrap_or(width - 72.0).clamp(width * 0.55, width);
    // Text that is not justified never gets to its margin, and both margins are usually the same.
    let mirror = width - left;
    if right < mirror + 1.0 {
        // Unless lines that go on would have had room for one more word.
        let (mut wrong, mut good) = (0, 0);
        for sheet in sheets.iter() {
            let rows = lines(segments(sheet.words.clone()));
            for pair in rows.windows(2) {
                let (a, b) = (&pair[0], &pair[1]);
                let word = b.words().next();
                let goes_on = word.and_then(|w| w.glyphs.first()).is_some_and(|g| g.code.is_lowercase()) && (a.x0 - b.x0).abs() < 1.0 && (a.size - b.size).abs() < 0.2;
                if goes_on && a.x1 > right - 0.2 * width {
                    let free = mirror - a.x1 - 0.22 * a.size - word.map_or(0.0, |w| w.x1 - w.x0);
                    if free > 0.5 { wrong += 1 } else { good += 1 }
                }
            }
        }
        if wrong * 5 <= good && (wrong == 0 || right > mirror - 0.09 * width) {
            right = mirror;
        }
    }
    let header_low = edges[0].iter().flat_map(|e| &e.1).map(|l| l.bottom()).fold(0.0, f32::max);
    let footer_top = edges[1].iter().flat_map(|e| &e.1).map(|l| l.top()).fold(height, f32::min);
    let top = if top == f32::MAX { 72.0_f32.min(height * 0.1) } else { top.max(header_low.min(height * 0.3)).clamp(0.0, height * 0.6) };
    let mut bottom = if low == f32::MIN { 72.0_f32.min(height * 0.1) } else { (height - low.min(footer_top)).max(0.0) };
    // On one page, or when none is full, the text ends where it ends and not at the margin.
    if bottom > if sheets.len() > 1 { 0.2 * height } else { 72.0 } {
        bottom = bottom.min(72.0_f32.max(height - footer_top)).min(top.max(36.0));
    }
    let mut out = Section { width, height, margins: [top, width - right, bottom.min(height * 0.4), left], ..Section::default() };
    let mut ended: Option<f32> = None;
    for sheet in sheets.iter_mut() {
        let number = sheet.number;
        foot_notes(sheet, notes, formats, habits, Room { left, right, page: number });
        let mut flow = Flow { formats, habits, images: images_of(&sheet.things), number };
        let words = std::mem::take(&mut sheet.words);
        let things = std::mem::take(&mut sheet.things);
        // Pictures that a line already has are not things of the page.
        let in_line: HashSet<u32> = words.iter().flat_map(|w| &w.glyphs).map(|g| g.code as u32).filter(|c| (IMAGE..NOTE).contains(c)).collect();
        let things = things.into_iter().enumerate().filter(|(n, _)| !in_line.contains(&(IMAGE + *n as u32))).map(|t| t.1).collect();
        let room = Room { left, right, page: number };
        let mut blocks = flow.region(words, things, room, 0);
        for turned in std::mem::take(&mut sheet.turned) {
            blocks.extend(flow.turned(turned, room));
        }
        lines_beside(&mut blocks, &sheet.rules, room);
        name_places(&mut blocks, places.get(&number));
        // The page ended before it was full: the next one starts on its own.
        let need = blocks.first().and_then(Block::place).map_or(20.0, |p| 2.5 * p.size.max(10.0) + if p.lines == 0 { p.area[3] - p.area[1] } else { 0.0 });
        if ended.is_some_and(|e| height - bottom - e > need + 14.0) {
            new_page(&mut blocks);
        } else if blocks.is_empty() {
            let mut empty = Paragraph { new_page: true, ..Paragraph::default() };
            empty.place.page = number;
            blocks.push(Block::Paragraph(empty));
        }
        ended = Some(blocks.iter().filter_map(deepest).fold(0.0, f32::max));
        spaces(&mut blocks);
        out.blocks.extend(blocks);
    }
    for (side, list) in edges.iter().enumerate() {
        let mut edging = Edging::default();
        for (kind, rows, page) in list {
            let mut maker = Maker { formats, habits };
            let mut blocks: Vec<Block> = rows.iter().map(|l| Block::Paragraph(maker.paragraph(std::slice::from_ref(l), Room { left, right, page: *page }))).map(plain_label).collect();
            count_pages(&mut blocks, &all.marks[*page][side], *page as i64 + offset, total);
            spaces(&mut blocks);
            match kind {
                EdgeKind::Common => edging.common = blocks,
                EdgeKind::First => edging.first = Some(blocks),
                EdgeKind::Even => edging.even = Some(blocks),
            }
            let gap = if side == 0 { rows.first().map(|l| l.top() - 0.1 * l.size) } else { rows.last().map(|l| height - l.bottom()) };
            edging.gap = gap.unwrap_or(36.0).clamp(0.0, 200.0);
        }
        if side == 0 {
            out.header = edging;
        } else {
            out.footer = edging;
        }
    }
    out
}

/// Under the short line at the foot of a page there are notes, if each one starts with a small number that the text has.
fn foot_notes(sheet: &mut Sheet, notes: &mut Vec<Vec<Block>>, formats: &mut Formats, habits: &Habits, room: Room) {
    let short = |r: &Rule| r.flat() && (r.area[0] - room.left).abs() < 4.0 && (70.0..0.45 * sheet.width).contains(&(r.area[2] - r.area[0])) && r.area[1] > 0.25 * sheet.height;
    let Some(rule) = sheet.rules.iter().copied().filter(short).max_by(|a, b| a.area[1].total_cmp(&b.area[1])) else { return };
    let y = rule.area[1];
    if sheet.things.iter().any(|t| t.area()[3] > y + 2.0) {
        return;
    }
    let (under, mut over): (Vec<Word>, Vec<Word>) = sheet.words.iter().cloned().partition(|w| w.base > y + 1.0);
    let rows = lines(segments(under));
    // The small number that starts a note.
    let label = |l: &Line| l.words().next().filter(|w| w.size < 0.85 * l.size && w.base < l.base - 0.08 * l.size && w.glyphs.len() < 5).map(Word::text);
    if rows.first().and_then(label).is_none() || notes.len() + rows.len() > 0x7000 {
        return;
    }
    let mut groups: Vec<(String, Vec<Line>)> = Vec::new();
    for row in rows {
        match label(&row) {
            Some(l) => groups.push((l, vec![row])),
            None => groups.last_mut().expect("the first one has a number").1.push(row),
        }
    }
    // Every number has to be in the text, small too, and once.
    let sizes: Vec<(f32, f32)> = over.iter().map(|w| (w.base, w.size)).collect();
    let small = |w: &Word| sizes.iter().any(|(base, size)| *size * 0.85 > w.size && base - w.base > 0.08 * size && base - w.base < 0.7 * size);
    let mut marks = Vec::new();
    for (l, _) in &groups {
        let own: Vec<usize> = (0..over.len()).filter(|&n| !marks.contains(&n) && over[n].text() == *l && small(&over[n])).collect();
        match own.first() {
            Some(n) => marks.push(*n),
            None => return,
        }
    }
    for (n, (_, mut rows)) in marks.into_iter().zip(groups) {
        let code = char::from_u32(NOTE + notes.len() as u32).unwrap_or('\u{FFFD}');
        let (x0, x1, format) = (over[n].x0, over[n].x1, over[n].glyphs[0].format);
        over[n].glyphs = vec![Glyph { code, format, x0, x1 }];
        if let Some(part) = rows[0].parts.first_mut() {
            part.words.remove(0);
            if part.words.is_empty() {
                rows[0].parts.remove(0);
            }
        }
        rows.retain(|r| !r.parts.is_empty());
        let mut made: Vec<Block> = if rows.is_empty() { vec![] } else { Maker { formats, habits }.paragraphs(&rows, room).into_iter().map(Block::Paragraph).map(plain_label).collect() };
        for b in &mut made {
            if let Block::Paragraph(p) = b {
                (p.left, p.first, p.right) = (0.0, 0.0, 0.0);
            }
        }
        spaces(&mut made);
        notes.push(made);
    }
    sheet.words = over;
    sheet.rules.retain(|r| *r != rule);
}

/// How many pages the document says it has: the number after that of the page.
fn places_total(edges: &[Vec<(EdgeKind, Vec<Line>, usize)>; 2], offset: i64) -> Option<usize> {
    let numbers = edges.iter().flatten().flat_map(|(_, rows, page)| rows.iter().map(move |r| (pattern(r).1, *page)));
    numbers.filter_map(|(n, page)| n.windows(2).find(|w| w[0] == page as i64 + offset && w[1] >= w[0]).map(|w| w[1] as usize)).next()
}

fn plain_label(mut block: Block) -> Block {
    if let Block::Paragraph(p) = &mut block {
        unlabel(p);
    }
    block
}

fn deepest(block: &Block) -> Option<f32> {
    match block {
        Block::Columns(_, columns) => columns.iter().flatten().filter_map(deepest).reduce(f32::max),
        other => other.place().map(|p| p.area[3]),
    }
}

fn new_page(blocks: &mut Vec<Block>) {
    match blocks.first_mut() {
        Some(Block::Paragraph(p)) => p.new_page = true,
        Some(Block::Columns(_, columns)) if !columns.is_empty() => new_page(&mut columns[0]),
        _ => {
            let page = blocks.first().and_then(Block::place).copied().unwrap_or_default();
            blocks.insert(0, Block::Paragraph(Paragraph { new_page: true, place: Place { lines: 0, ..page }, ..Paragraph::default() }));
        }
    }
}

fn images_of(things: &[Thing]) -> Vec<Option<Image>> {
    things.iter().map(|t| if let Thing::Image(i) = t { Some(i.clone()) } else { None }).collect()
}

/// The space that was between each block and the next one.
fn spaces(blocks: &mut [Block]) {
    for block in blocks.iter_mut() {
        if let Block::Columns(_, columns) = block {
            columns.iter_mut().for_each(|c| spaces(c));
        }
    }
    for n in 1..blocks.len() {
        let (a, b) = blocks.split_at_mut(n);
        let (a, b) = (&mut a[n - 1], &mut b[0]);
        let (Some(from), Some(to)) = (a.place().copied(), b.place().copied()) else { continue };
        if let Block::Paragraph(p) = a {
            let gap = if to.lines > 0 && from.lines > 0 {
                let lead = if let Block::Paragraph(next) = b { next.lead } else { 0.0 };
                to.bases[0] - from.bases[1] - if lead > 0.0 && (to.size - from.size).abs() < 0.5 { lead } else { 1.22 * to.size }
            } else {
                to.area[1] - from.area[3]
            };
            p.after = if gap > 0.8 { gap.min(200.0) } else { 0.0 };
        } else if let (Block::Table(_), Block::Paragraph(p)) = (a, b) {
            // A table has no space of its own.
            let gap = if to.lines > 0 { to.bases[0] - 0.97 * to.size } else { to.area[1] } - from.area[3];
            p.before = if gap > 0.8 { gap.min(200.0) } else { 0.0 };
        }
    }
}

/// Lines alone, over or under a paragraph, are its border.
fn lines_beside(blocks: &mut [Block], rules: &[Rule], room: Room) {
    for rule in rules.iter().filter(|r| r.flat() && r.area[2] - r.area[0] > 0.45 * (room.right - room.left)) {
        let y = (rule.area[1] + rule.area[3]) / 2.0;
        let edge = Some(Edge { thick: rule.thick, color: rule.color });
        let mut best: Option<(f32, &mut Paragraph, usize)> = None;
        for block in blocks.iter_mut() {
            let Block::Paragraph(p) = block else { continue };
            for (far, side) in [(y - p.place.bases[1], 2), (p.place.area[1] - y, 0)] {
                if p.place.lines > 0 && far > -1.0 && far < 24.0 && best.as_ref().is_none_or(|b| far < b.0) {
                    best = Some((far, p, side));
                    break;
                }
            }
        }
        if let Some((_, p, side)) = best {
            p.edges[side] = edge;
        }
    }
}

fn name_places(blocks: &mut [Block], places: Option<&Vec<(f32, String)>>) {
    for (y, name) in places.into_iter().flatten() {
        fn first<'a>(blocks: &'a mut [Block], y: f32, last: bool) -> Option<&'a mut Paragraph> {
            for block in blocks {
                match block {
                    Block::Paragraph(p) if p.place.area[3] > y + 1.0 || last => return Some(p),
                    Block::Columns(_, columns) => {
                        if let Some(p) = columns.iter_mut().find_map(|c| first(c, y, last)) {
                            return Some(p);
                        }
                    }
                    _ => {}
                }
            }
            None
        }
        let target = if first(blocks, *y, false).is_some() { first(blocks, *y, false) } else { first(blocks, *y, true) };
        if let Some(p) = target {
            p.inlines.insert(0, Inline::Place(name.clone()));
        }
    }
}

struct Flow<'a> {
    formats: &'a mut Formats,
    habits: &'a Habits,
    /// By the code they have in a line.
    images: Vec<Option<Image>>,
    number: usize,
}

impl Flow<'_> {
    /// Everything in a part of the page, in the order in which it is read.
    fn region(&mut self, words: Vec<Word>, things: Vec<Thing>, room: Room, depth: usize) -> Vec<Block> {
        // Each table takes what is inside of it.
        let outer: Vec<bool> = (0..things.len())
            .map(|n| !things.iter().enumerate().any(|(m, o)| m != n && matches!(o, Thing::Grid(g) if contains(&g.area, &things[n].area()))))
            .collect();
        let (mut top, mut inner) = (Vec::new(), Vec::new());
        for (thing, outer) in things.into_iter().zip(outer) {
            if outer { top.push(thing) } else { inner.push(thing) }
        }
        let mut free = Vec::new();
        let mut held: Vec<Vec<Word>> = top.iter().map(|_| Vec::new()).collect();
        for word in words {
            match top.iter().position(|t| matches!(t, Thing::Grid(g) if inside(word.middle(), &g.area))) {
                Some(n) => held[n].push(word),
                None => free.push(word),
            }
        }
        let mut blocks: Vec<(Area, Vec<Block>)> = Vec::new();
        for (thing, words) in top.into_iter().zip(held) {
            let area = thing.area();
            let made = match thing {
                Thing::Grid(grid) => {
                    let (own, rest) = std::mem::take(&mut inner).into_iter().partition(|t: &Thing| contains(&grid.area, &t.area()));
                    inner = rest;
                    if depth > 6 { self.leaf(segments(words), vec![], room) } else { self.table(grid, words, own, room, depth) }
                }
                Thing::Image(image) => vec![Block::Paragraph(self.alone(image, room))],
            };
            blocks.push((area, made));
        }
        let mut parts = segments(free);
        lower_capitals(&mut parts);
        let parts = parts.into_iter().flat_map(part_at_dots).collect();
        self.columns(parts, blocks, room, depth)
    }

    fn alone(&self, image: Image, room: Room) -> Paragraph {
        let a = image.area;
        let middle = (a[0] + a[2]) / 2.0;
        let align = if (middle - (room.left + room.right) / 2.0).abs() < 4.0 && a[0] > room.left + 6.0 {
            Align::Center
        } else if (a[2] - room.right).abs() < 3.0 && a[0] > room.left + 20.0 {
            Align::Right
        } else {
            Align::Left
        };
        let left = if align == Align::Left && a[0] - room.left > 3.0 { a[0] - room.left } else { 0.0 };
        let place = Place { page: self.number, area: a, ..Place::default() };
        Paragraph { inlines: vec![Inline::Image(image)], align, left, place, ..Paragraph::default() }
    }

    /// Looks for columns of text, and reads what is over them, each of them, and what is under.
    fn columns(&mut self, parts: Vec<Segment>, things: Vec<(Area, Vec<Block>)>, room: Room, depth: usize) -> Vec<Block> {
        let Some((x0, x1, top, low)) = (if depth < 5 { gutter(&parts, &things, room) } else { None }) else {
            return self.leaf(parts, things, room);
        };
        let middle = (x0 + x1) / 2.0;
        // 0 over them, 1 left, 2 right, 3 under.
        let side = |a: &Area| {
            let y = (a[1] + a[3]) / 2.0;
            if y < top { 0 } else if y > low { 3 } else if (a[0] + a[2]) / 2.0 < middle { 1 } else { 2 }
        };
        let mut split: [(Vec<Segment>, Vec<(Area, Vec<Block>)>); 4] = Default::default();
        for p in parts {
            let n = side(&[p.x0, p.top(), p.x1, p.bottom()]);
            split[n].0.push(p);
        }
        for t in things {
            split[side(&t.0)].1.push(t);
        }
        let [over, left, right, under] = split;
        let mut out = if over.0.is_empty() && over.1.is_empty() { vec![] } else { self.columns(over.0, over.1, room, depth + 1) };
        let (mut widths, mut columns) = (Vec::new(), Vec::new());
        for (mut own, part) in [(left, Room { right: x0, ..room }), (right, Room { left: x1, ..room })] {
            own.1.iter_mut().for_each(|t| shift(&mut t.1, part.left - room.left));
            let mut made = self.columns(own.0, own.1, part, depth + 1);
            // Columns inside of one, with nothing else, are more columns of the same.
            if let [Block::Columns(..)] = &made[..] {
                let Some(Block::Columns(more, inner)) = made.pop() else { unreachable!() };
                widths.extend(more);
                columns.extend(inner);
            } else {
                widths.push((part.right - part.left, 0.0));
                columns.push(made);
            }
            if columns.len() < 2 || widths.last().is_some_and(|w| w.1 == 0.0) && part.right == x0 {
                widths.last_mut().expect("just put").1 = x1 - x0;
            }
        }
        out.push(Block::Columns(widths, columns));
        if !(under.0.is_empty() && under.1.is_empty()) {
            out.extend(self.columns(under.0, under.1, room, depth + 1));
        }
        out
    }

    /// Text without columns, with tables and pictures between its lines.
    fn leaf(&mut self, parts: Vec<Segment>, mut things: Vec<(Area, Vec<Block>)>, room: Room) -> Vec<Block> {
        let pictures: Vec<Area> = things.iter().filter(|t| matches!(&t.1[..], [Block::Paragraph(p)] if matches!(p.inlines[..], [Inline::Image(_)]))).map(|t| t.0).collect();
        let rows: Vec<Line> = lines(parts).into_iter().map(|l| if pictures.is_empty() { l } else { around(l, &pictures) }).collect();
        things.sort_by(|a, b| a.0[1].total_cmp(&b.0[1]));
        let mut out: Vec<Block> = Vec::new();
        let mut pending: Vec<Line> = Vec::new();
        let mut things = things.into_iter().peekable();
        for line in rows {
            while let Some((_, blocks)) = things.next_if(|t| t.0[1] < line.base - 0.6 * line.size) {
                self.text(&mut pending, room, &mut out);
                together(&mut out, blocks);
            }
            pending.push(line);
        }
        self.text(&mut pending, room, &mut out);
        for (_, blocks) in things {
            together(&mut out, blocks);
        }
        out
    }

    fn text(&mut self, rows: &mut Vec<Line>, room: Room, out: &mut Vec<Block>) {
        let rows = std::mem::take(rows);
        let mut at = 0;
        while at < rows.len() {
            let (from, to, columns) = loose_table(&rows, at).unwrap_or((rows.len(), rows.len(), vec![]));
            let found = Maker { formats: self.formats, habits: self.habits }.paragraphs(&rows[at..from], room);
            out.extend(found.into_iter().map(|p| Block::Paragraph(self.with_images(p))));
            if to > from {
                out.push(self.loose(&rows[from..to], &columns, room));
            }
            at = to;
        }
    }

    /// The codes that stand for pictures become them.
    fn with_images(&self, mut p: Paragraph) -> Paragraph {
        if !p.inlines.iter().any(|i| matches!(i, Inline::Text(t, _) if t.chars().any(|c| c as u32 >= IMAGE))) {
            return p;
        }
        let mut out = Vec::new();
        for inline in p.inlines {
            let Inline::Text(text, format) = inline else {
                out.push(inline);
                continue;
            };
            let mut plain = String::new();
            for c in text.chars() {
                if c as u32 >= NOTE {
                    if !plain.is_empty() {
                        out.push(Inline::Text(std::mem::take(&mut plain), format));
                    }
                    out.push(Inline::Note((c as u32 - NOTE) as usize, format));
                    continue;
                }
                match (c as u32).checked_sub(IMAGE).map(|n| self.images.get(n as usize).cloned().flatten()) {
                    Some(image) => {
                        if !plain.is_empty() {
                            out.push(Inline::Text(std::mem::take(&mut plain), format));
                        }
                        out.extend(image.map(Inline::Image));
                    }
                    None => plain.push(c),
                }
            }
            if !plain.is_empty() {
                out.push(Inline::Text(plain, format));
            }
        }
        p.inlines = out;
        p
    }

    fn table(&mut self, grid: Grid, words: Vec<Word>, things: Vec<Thing>, room: Room, depth: usize) -> Vec<Block> {
        let mut held: Vec<(Vec<Word>, Vec<Thing>)> = grid.rooms.iter().map(|_| Default::default()).collect();
        let home = |x: f32, y: f32| {
            let far = |a: &Area| (a[0] - x).max(x - a[2]).max(0.0) + (a[1] - y).max(y - a[3]).max(0.0);
            (0..grid.rooms.len()).min_by(|a, b| far(&grid.rooms[*a].area).total_cmp(&far(&grid.rooms[*b].area))).unwrap_or(0)
        };
        for w in words {
            let [x, y] = w.middle();
            held[home(x, y)].0.push(w);
        }
        for t in things {
            let a = t.area();
            held[home((a[0] + a[2]) / 2.0, (a[1] + a[3]) / 2.0)].1.push(t);
        }
        // The space between the side of the cells and their text.
        let pads = grid.rooms.iter().zip(&held).filter_map(|(r, h)| Some(h.0.iter().map(|w| w.x0).reduce(f32::min)? - r.area[0]));
        let pad = pads.fold(f32::MAX, f32::min).clamp(0.5, 7.0);
        let pad = if (4.4..6.4).contains(&pad) || pad == 7.0 { 5.4 } else { pad };
        // Where the text comes nearer to the right side, it needs that room to stay in its line.
        let free = grid.rooms.iter().zip(&held).filter_map(|(r, h)| Some(r.area[2] - h.0.iter().map(|w| w.x1).reduce(f32::max)? - 0.4)).fold(pad, f32::min).max(0.0);
        if let [only] = &grid.rooms[..] {
            // One cell alone is a text with a frame.
            let (words, things) = held.pop().unwrap_or_default();
            let (left, right) = (words.iter().map(|w| w.x0).fold(only.area[2], f32::min), only.area[2] - pad.min(4.0));
            let inner = Room { left: left.min(room.left.max(only.area[0])), right: right.min(room.right.max(right)), ..room };
            let mut blocks = self.region(words, things, inner, depth + 1);
            for b in &mut blocks {
                if let Block::Paragraph(p) = b {
                    p.edges = only.edges;
                    p.behind = only.behind;
                    if matches!(p.align, Align::Left | Align::Justify) {
                        p.left += inner.left - room.left;
                    }
                }
            }
            return blocks;
        }
        let place = Place { page: self.number, area: grid.area, ..Place::default() };
        let mut table = Table {
            widths: grid.xs.windows(2).map(|w| w[1] - w[0]).collect(),
            rows: grid.ys.windows(2).map(|w| Row { height: w[1] - w[0], ..Row::default() }).collect(),
            left: grid.area[0] - room.left,
            pads: [pad, free],
            place,
        };
        for (cell, (words, mut things)) in grid.rooms.iter().zip(held) {
            let a = cell.area;
            // A box in the cell that nobody sees, with text in one column, is only how the cell was painted.
            let unseen = |g: &Grid| {
                let full = |r: &&grid::Room| words.iter().any(|w| inside(w.middle(), &r.area));
                let mut columns: Vec<usize> = g.rooms.iter().filter(full).map(|r| r.column).collect();
                columns.sort_unstable();
                columns.dedup();
                columns.len() < 2 && g.rooms.iter().all(|r| r.edges.iter().flatten().all(|e| e.color == [255; 3]) && (r.behind.is_none() || r.behind == cell.behind))
            };
            things.retain(|t| !matches!(t, Thing::Grid(g) if unseen(g)));
            let (top, low) = (words.iter().map(Word::top).fold(f32::MAX, f32::min), words.iter().map(Word::bottom).fold(f32::MIN, f32::max));
            let (over, under) = (top - a[1], a[3] - low);
            let tall = words.first().map_or(10.0, |w| w.size);
            let low = if words.is_empty() || over < 0.9 * tall || over - under < -0.6 * tall { 0 } else if (over - under).abs() <= 0.6 * tall { 1 } else { 2 };
            let fits = words.iter().all(|w| w.x1 < a[2] - pad + 0.5);
            let inner = Room { left: a[0] + pad, right: a[2] - if fits { pad } else { free }, page: self.number };
            let mut blocks = self.region(words, things, inner, depth + 1);
            // Columns inside a cell do not exist in Word.
            blocks = blocks.into_iter().flat_map(|b| if let Block::Columns(_, c) = b { c.into_iter().flatten().collect() } else { vec![b] }).collect();
            spaces(&mut blocks);
            if let Some(Block::Paragraph(last)) = blocks.last_mut() {
                last.after = 0.0;
            }
            table.rows[cell.row].cells.push(Cell { blocks, span: cell.span, down: cell.down, edges: cell.edges, behind: cell.behind, low, column: cell.column });
        }
        vec![Block::Table(table)]
    }

    /// Rows with their columns clear and no lines.
    fn loose(&mut self, rows: &[Line], columns: &[f32], room: Room) -> Block {
        let mut edges: Vec<f32> = columns.to_vec();
        edges.push(room.right.max(rows.iter().map(|r| r.x1).fold(0.0, f32::max)) + 5.4);
        let mut table = Table {
            widths: edges.windows(2).map(|w| w[1] - w[0]).collect(),
            left: edges[0] - room.left,
            pads: [5.4; 2],
            place: Place { page: self.number, area: [rows[0].x0, rows[0].top(), room.right, rows[rows.len() - 1].bottom()], ..Place::default() },
            ..Table::default()
        };
        for (n, line) in rows.iter().enumerate() {
            let mut row = Row { height: rows.get(n + 1).map_or(0.0, |r| r.base - line.base), ..Row::default() };
            for c in 0..columns.len() {
                let own: Vec<Segment> = line.parts.iter().filter(|p| column_of(p, columns) == c).cloned().collect();
                let inner = Room { left: edges[c] + 5.4, right: edges[c + 1] - 5.4, page: self.number };
                let blocks = if own.is_empty() {
                    vec![]
                } else {
                    let line = Line::of(own);
                    let p = Maker { formats: self.formats, habits: self.habits }.paragraph(&[line], inner);
                    vec![Block::Paragraph(self.with_images(p))]
                };
                row.cells.push(Cell { blocks, span: 1, down: 1, column: c, ..Cell::default() });
            }
            table.rows.push(row);
        }
        Block::Table(table)
    }

    fn turned(&mut self, words: Vec<Word>, room: Room) -> Vec<Block> {
        let rows = lines(segments(words));
        let left = rows.iter().map(|l| l.x0).fold(f32::MAX, f32::min);
        let right = rows.iter().map(|l| l.x1).fold(f32::MIN, f32::max);
        let found = Maker { formats: self.formats, habits: self.habits }.paragraphs(&rows, Room { left, right, ..room });
        // Its places are not those of the page.
        let mut blocks: Vec<Block> = Vec::new();
        for mut p in found {
            p.place = Place { page: self.number, size: p.place.size, ..Place::default() };
            (p.left, p.right, p.first) = (0.0, 0.0, 0.0);
            blocks.push(Block::Paragraph(p));
        }
        blocks
    }
}

/// Pictures beside each other go in the same paragraph.
fn together(out: &mut Vec<Block>, blocks: Vec<Block>) {
    if let ([Block::Paragraph(new)], Some(Block::Paragraph(last))) = (&blocks[..], out.last_mut()) {
        let only = |p: &Paragraph| p.place.lines == 0 && p.inlines.iter().all(|i| matches!(i, Inline::Image(_)));
        let (a, b) = (last.place.area, new.place.area);
        if only(new) && only(last) && a[3].min(b[3]) - a[1].max(b[1]) > 0.6 * (a[3] - a[1]).min(b[3] - b[1]) {
            if b[0] < a[0] {
                last.inlines.splice(0..0, new.inlines.clone());
            } else {
                last.inlines.extend(new.inlines.clone());
            }
            last.place.area = union(a, b);
            return;
        }
    }
    out.extend(blocks);
}

fn column_of(part: &Segment, columns: &[f32]) -> usize {
    let middle = (part.x0 + part.x1) / 2.0;
    columns.iter().rposition(|c| *c <= middle).unwrap_or(0)
}

/// Three rows or more with the same three columns or more, all of them full: a table without lines. The left of each column.
fn loose_table(rows: &[Line], from: usize) -> Option<(usize, usize, Vec<f32>)> {
    let mut start = from;
    while start + 3 <= rows.len() {
        let count = rows[start].parts.len();
        if count < 3 || rows[start].parts.iter().any(is_dots) {
            start += 1;
            continue;
        }
        let mut spans: Vec<(f32, f32)> = rows[start].parts.iter().map(|p| (p.x0, p.x1)).collect();
        let mut end = start + 1;
        while let Some(row) = rows.get(end).filter(|r| r.parts.len() == count && r.base - rows[end - 1].base < 3.5 * r.size) {
            let next: Vec<(f32, f32)> = spans.iter().zip(&row.parts).map(|(s, p)| (s.0.min(p.x0), s.1.max(p.x1))).collect();
            // They still have to be apart, and to share a side or the middle.
            let apart = next.windows(2).all(|w| w[1].0 - w[0].1 > 5.0);
            let first = &rows[start].parts;
            let even = first.iter().zip(&row.parts).all(|(a, b)| (a.x0 - b.x0).abs() < 1.5 || (a.x1 - b.x1).abs() < 1.5 || (a.x0 + a.x1 - b.x0 - b.x1).abs() < 3.0);
            if !apart || !even {
                break;
            }
            spans = next;
            end += 1;
        }
        if end - start >= 3 {
            let mut columns = vec![spans[0].0 - 5.4];
            columns.extend(spans.windows(2).map(|w| w[1].0 - 5.4_f32.min((w[1].0 - w[0].1) / 2.0)));
            return Some((start, end, columns));
        }
        start += 1;
    }
    None
}

/// A strip without text between two columns: its left, its right, where it starts and where it ends.
fn gutter(parts: &[Segment], things: &[(Area, Vec<Block>)], room: Room) -> Option<(f32, f32, f32, f32)> {
    if parts.len() < 8 {
        return None;
    }
    let mut items: Vec<Area> = parts.iter().map(|p| [p.x0, p.top(), p.x1, p.bottom()]).chain(things.iter().map(|t| t.0)).collect();
    items.sort_by(|a, b| a[1].total_cmp(&b[1]));
    // A panel with its own text is a column as good as several lines.
    let panel = |t: &(Area, Vec<Block>)| t.1.len() >= 4 && t.0[3] - t.0[1] > 120.0;
    let panels = things.iter().filter(|t| panel(t)).flat_map(|t| [t.0[0]; 4]);
    let weight = |list: &[&Area]| list.iter().map(|a| if things.iter().any(|t| t.0 == **a && panel(t)) { 4 } else { 1 }).sum::<usize>();
    let mut starts: Vec<f32> = parts.iter().map(|p| p.x0).chain(panels).filter(|x| *x > room.left + 40.0).collect();
    starts.sort_by(f32::total_cmp);
    let mut tried: Vec<f32> = Vec::new();
    let mut best: Option<(usize, (f32, f32, f32, f32))> = None;
    for &x in &starts {
        if tried.last().is_some_and(|t| x - t < 2.0) || starts.iter().filter(|s| (**s - x).abs() < 2.0).count() < 4 {
            continue;
        }
        tried.push(x);
        let strip = (x - 9.0, x - 0.7);
        let mut run: Vec<&Area> = Vec::new();
        let mut consider = |run: &mut Vec<&Area>| {
            let own = std::mem::take(run);
            let (left, right): (Vec<&Area>, Vec<&Area>) = own.iter().partition(|a| a[2] <= strip.0 + 0.5);
            if weight(&left) < 4 || weight(&right) < 4 {
                return;
            }
            let side = |list: &[&Area]| {
                let (l, r) = (list.iter().map(|a| a[0]).fold(f32::MAX, f32::min), list.iter().map(|a| a[2]).fold(f32::MIN, f32::max));
                let mean = list.iter().map(|a| a[2] - a[0]).sum::<f32>() / list.len() as f32;
                (l, r, mean / (r - l).max(1.0), r - l)
            };
            let (l, r) = (side(&left), side(&right));
            let level = left.iter().filter(|a| right.iter().any(|b| (a[3] - b[3]).abs() < 1.0)).count() as f32 / left.len() as f32;
            let text = l.2 > 0.6 && r.2 > 0.6 && l.3 > 90.0 && r.3 > 90.0;
            if !(text || level < 0.35 && l.3 > 50.0 && r.3 > 90.0) {
                return;
            }
            // Both start and end at about the same height, or it is a text beside another thing.
            let top = own.iter().map(|a| a[1]).fold(f32::MAX, f32::min);
            let low = own.iter().map(|a| a[3]).fold(f32::MIN, f32::max);
            if best.as_ref().is_none_or(|b| own.len() > b.0) {
                best = Some((own.len(), (l.1.max(l.0 + 1.0).min(x - 1.0), x, top - 0.1, low + 0.1)));
            }
        };
        for item in &items {
            if item[2] > strip.0 + 0.5 && item[0] < strip.1 {
                consider(&mut run);
            } else {
                run.push(item);
            }
        }
        consider(&mut run);
    }
    best.map(|b| b.1)
}

// ---------------------------------------------------------------- the whole document

/// Joins the paragraphs and the tables that the end of a page or of a column cut.
fn join_pages(sections: &mut [Section]) {
    for section in sections {
        let mut out: Vec<Block> = Vec::with_capacity(section.blocks.len());
        for block in std::mem::take(&mut section.blocks) {
            let mut block = block;
            if let Block::Columns(widths, columns) = &mut block {
                for n in 1..columns.len() {
                    let (a, b) = columns.split_at_mut(n);
                    if let Some(first) = b[0].first().cloned() {
                        if let Some(last) = a[n - 1].last_mut() {
                            if joined(last, &first, true) {
                                b[0].remove(0);
                            }
                        }
                    }
                }
                // The same columns go on in the next page.
                if let Some(Block::Columns(before, old)) = out.last_mut() {
                    if before.len() == widths.len() && before.iter().zip(widths.iter()).all(|(a, b)| (a.0 - b.0).abs() < 12.0) {
                        if let (Some(last), Some(first)) = (old.last_mut().and_then(|c| c.last_mut()), columns[0].first()) {
                            if joined(last, &first.clone(), true) {
                                columns[0].remove(0);
                            }
                        }
                        old.append(columns);
                        continue;
                    }
                }
                out.push(block);
                continue;
            }
            if let Some(last) = out.last_mut() {
                let other = last.place().zip(block.place()).is_some_and(|(a, b)| a.page != b.page);
                if other && joined(last, &block, false) {
                    continue;
                }
            }
            out.push(block);
        }
        section.blocks = out;
    }
}

/// Whether the second one is the rest of the first, which then has it.
fn joined(a: &mut Block, b: &Block, column: bool) -> bool {
    match (a, b) {
        (Block::Paragraph(a), Block::Paragraph(b)) => {
            let (p, q) = (a.place, b.place);
            if b.new_page || b.label.is_some() || p.lines == 0 || q.lines == 0 || (p.size - q.size).abs() > 0.4 || a.tabs != b.tabs {
                return false;
            }
            let fits = p.room > q.word + 0.3 * p.size;
            let wrapped = matches!(a.align, Align::Left | Align::Justify) && matches!(b.align, Align::Left | Align::Justify);
            // A new one would have its indent, if they have it.
            let starts = b.first > 1.0 || (b.left - a.left).abs() > 2.0 && q.lines > 1;
            let small = b.inlines.iter().find_map(|i| if let Inline::Text(t, _) = i { t.chars().next() } else { None }).is_some_and(char::is_lowercase);
            let indented = !column && p.lines == 1 && a.lead == 0.0 && !small;
            if fits || !wrapped || starts || indented {
                return false;
            }
            if let (Some(Inline::Text(t, f)), Some(Inline::Text(_, g))) = (a.inlines.last_mut(), b.inlines.first()) {
                if !t.ends_with(' ') {
                    if f == g {
                        t.push(' ');
                    } else {
                        let f = *f;
                        a.inlines.push(Inline::Text(" ".into(), f));
                    }
                }
            }
            for inline in &b.inlines {
                match (a.inlines.last_mut(), inline) {
                    (Some(Inline::Text(t, f)), Inline::Text(more, g)) if f == g => t.push_str(more),
                    _ => a.inlines.push(inline.clone()),
                }
            }
            a.lead = a.lead.max(b.lead);
            a.after = b.after;
            a.place = Place { page: q.page, area: q.area, lines: p.lines + q.lines, room: q.room, bases: q.bases, ..p };
            if b.align == Align::Justify && b.place.lines > 1 {
                a.align = Align::Justify;
            }
            true
        }
        (Block::Table(a), Block::Table(b)) => {
            let same = a.widths.len() == b.widths.len() && a.widths.iter().zip(&b.widths).all(|(x, y)| (x - y).abs() < 2.5) && (a.left - b.left).abs() < 3.0;
            if !same || column || b.rows.is_empty() {
                return false;
            }
            let says = |r: &Row| r.cells.iter().map(|c| (c.column, c.span, c.blocks.iter().map(plain).collect::<String>())).collect::<Vec<_>>();
            let again = a.rows.first().is_some_and(|first| says(first) == says(&b.rows[0]) && says(first).iter().any(|c| !c.2.is_empty()));
            if again {
                a.rows[0].header = true;
                a.rows[0].again += 1;
            }
            let mut more = b.rows.iter().skip(usize::from(again)).cloned().peekable();
            if let (Some(last), Some(first)) = (a.rows.last_mut(), more.peek()) {
                if goes_on(last, first) {
                    let first = more.next().expect("just seen");
                    last.height += first.height;
                    for (own, rest) in last.cells.iter_mut().zip(first.cells) {
                        own.edges[2] = rest.edges[2];
                        let mut rest = rest.blocks;
                        if let (Some(a), false) = (own.blocks.last_mut(), rest.is_empty()) {
                            if joined(a, &rest[0], true) {
                                rest.remove(0);
                            }
                        }
                        own.blocks.extend(rest);
                    }
                }
            }
            a.rows.extend(more);
            a.place = b.place;
            true
        }
        _ => false,
    }
}

/// Whether a row is the rest of the one that the end of the page cut: it has text only where a sentence was left open.
fn goes_on(last: &Row, first: &Row) -> bool {
    if last.cells.len() != first.cells.len() || last.cells.iter().zip(&first.cells).any(|(a, b)| a.span != b.span || a.down != 1 || b.down != 1) {
        return false;
    }
    let says = |c: &Cell| c.blocks.iter().map(plain).collect::<String>().trim().to_owned();
    let pairs: Vec<(String, String)> = last.cells.iter().zip(&first.cells).map(|(a, b)| (says(a), says(b))).filter(|p| !p.1.is_empty()).collect();
    let open = |(a, b): &(String, String)| !a.is_empty() && !a.ends_with(['.', ':', ';', '!', '?']) && b.starts_with(|c: char| c.is_lowercase() || c.is_ascii_digit());
    !pairs.is_empty() && pairs.len() < last.cells.len() && pairs.iter().all(open)
}

/// The text of a block, without what a repeated header leaves out.
pub fn plain(block: &Block) -> String {
    let mut out = String::new();
    each(std::slice::from_ref(block), &mut |p| {
        if let Some((label, _)) = &p.label {
            out += &shown(label);
        }
        for i in &p.inlines {
            match i {
                Inline::Text(t, _) | Inline::Count(_, t, _) => out += t,
                Inline::Tab(_) => out.push('\t'),
                _ => {}
            }
        }
        out.push('\n');
    });
    out
}

pub fn each(blocks: &[Block], see: &mut impl FnMut(&Paragraph)) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => see(p),
            Block::Table(t) => t.rows.iter().flat_map(|r| &r.cells).for_each(|c| each(&c.blocks, see)),
            Block::Columns(_, columns) => columns.iter().for_each(|c| each(c, see)),
        }
    }
}

pub fn each_mut(blocks: &mut [Block], see: &mut impl FnMut(&mut Paragraph)) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => see(p),
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| each_mut(&mut c.blocks, see)),
            Block::Columns(_, columns) => columns.iter_mut().for_each(|c| each_mut(c, see)),
        }
    }
}

/// A label as it is read.
pub fn shown(label: &Label) -> String {
    let own = *label.path.last().unwrap_or(&0);
    let number = match label.kind {
        "bullet" => return label.before.clone(),
        "lowerLetter" => char::from(b'a' + (own - 1).clamp(0, 25) as u8).to_string(),
        "upperLetter" => char::from(b'A' + (own - 1).clamp(0, 25) as u8).to_string(),
        "lowerRoman" => to_roman(own),
        "upperRoman" => to_roman(own).to_uppercase(),
        _ => label.path.iter().map(i64::to_string).collect::<Vec<_>>().join("."),
    };
    format!("{}{number}{}", label.before, label.after)
}

/// Counts the lists as Word will, and where it would show another number than the PDF, the item goes to a list of its own that
/// starts with the right one. The numbers of the levels over it are written in that list, and not counted.
fn same_numbers(written: &mut Written) {
    let lists = &mut written.lists;
    // For each list, the number that each level has now. None for a level that had no item yet.
    let mut counts: HashMap<usize, Vec<Option<i64>>> = HashMap::new();
    let mut moved: HashMap<(usize, usize), usize> = HashMap::new();
    for section in &mut written.sections {
        each_mut(&mut section.blocks, &mut |p| {
            let (Some(item), Some(want)) = (p.item, p.number.clone().filter(|l| l.kind != "bullet")) else { return };
            let (n, d) = (item.list, item.level);
            let after = |list: usize, levels: &[Level], counts: &HashMap<usize, Vec<Option<i64>>>| -> Option<Vec<Option<i64>>> {
                let label = &levels[d].label;
                let mut now = counts.get(&list).cloned().unwrap_or_default();
                now.resize(d + 1, None);
                now[d] = Some(now[d].map_or(label.path.last().copied().unwrap_or(1), |c| c + 1));
                let from = (d + 1).checked_sub(label.path.len())?;
                let path: Option<Vec<i64>> = now[from..].iter().copied().collect();
                (shown(&Label { path: path?, ..label.clone() }) == shown(&want)).then_some(now)
            };
            let own = moved.get(&(n, d)).copied();
            for list in own.into_iter().chain([n]) {
                if let Some(now) = after(list, &lists[list], &counts) {
                    counts.insert(list, now);
                    p.item = Some(Item { list, level: d });
                    return;
                }
            }
            let (last, over) = want.path.split_last().expect("a number has one");
            let mut levels = lists[n].clone();
            let before = over.iter().fold(want.before.clone(), |text, o| format!("{text}{o}."));
            levels[d].label = Label { kind: want.kind, before, after: want.after.clone(), path: vec![*last] };
            lists.push(levels);
            let mut now = vec![None; d + 1];
            now[d] = Some(*last);
            counts.insert(lists.len() - 1, now);
            moved.insert((n, d), lists.len() - 1);
            p.item = Some(Item { list: lists.len() - 1, level: d });
        });
    }
}

/// The label goes back to the text: it was not a list.
fn unlabel(p: &mut Paragraph) {
    if let Some((label, format)) = p.label.take() {
        let hangs = p.first < -1.0;
        p.inlines.splice(0..0, [Inline::Text(shown(&label), format), if hangs { Inline::Tab(format) } else { Inline::Text(" ".into(), format) }]);
    }
}

/// Labels that follow each other become lists. Those that do not are text.
fn lists_of(written: &mut Written) {
    struct Open {
        list: usize,
        /// The number that each level has now.
        now: Vec<i64>,
        starts: Vec<i64>,
        left: Vec<f32>,
        last: usize,
    }
    let mut all: Vec<(Label, f32)> = Vec::new();
    for section in &written.sections {
        each(&section.blocks, &mut |p| all.extend(p.label.as_ref().map(|l| (l.0.clone(), p.left + p.first))));
    }
    let mut lists: Vec<Vec<Level>> = Vec::new();
    let mut open: Vec<Open> = Vec::new();
    let mut at = 0;
    // How far to the left there was text without a label since the last one.
    let mut between = f32::MAX;
    for section in &mut written.sections {
        each_mut(&mut section.blocks, &mut |p| {
            let Some((label, look)) = p.label.clone() else {
                between = between.min(p.left + p.first);
                return;
            };
            let since = std::mem::replace(&mut between, f32::MAX);
            let n = at;
            at += 1;
            let x = p.left + p.first;
            let ways = if label.kind == "bullet" { vec![label.clone()] } else { labels(&shown(&label)) };
            let level_of = |label: &Label| Level { label: label.clone(), left: p.left, hanging: p.first, look };
            // Goes on with a list that is open, the last one first.
            for o in open.iter_mut().rev().take(4) {
                let levels = &mut lists[o.list];
                for way in &ways {
                    let kin = |l: &Label| l.kind == way.kind && l.after == way.after && (l.before == way.before);
                    let deep = way.path.len();
                    let own = way.path.last().copied().unwrap_or(1);
                    let found = (0..levels.len()).rev().find(|&d| {
                        let same = kin(&levels[d].label) && levels[d].label.path.len() == deep && (o.left[d] - x).abs() < 4.0;
                        let next = if d < o.now.len() { o.now[d] + 1 } else { o.starts[d] };
                        let upper = deep < 2 || d + 1 >= deep && o.now.get(d + 1 - deep..d) == Some(&way.path[..deep - 1]);
                        same && d <= o.now.len() && upper && (way.kind == "bullet" || own == next)
                    });
                    if let Some(d) = found {
                        o.now.truncate(d + 1);
                        if d < o.now.len() { o.now[d] = own } else { o.now.push(own) }
                        o.last = n;
                        p.item = Some(Item { list: o.list, level: d });
                        p.number = p.label.take().map(|l| l.0);
                        return;
                    }
                    // One level more: it starts further in, right after the last one.
                    let deeper = levels.len() == o.now.len() && levels.len() < 9 && o.last + 1 == n && x > o.left[o.left.len() - 1] + 4.0 && (way.kind != "bullet" || since > o.left[o.left.len() - 1] + 4.0);
                    let numbered = deep > 1 && deep == o.now.len() + 1 && way.path[..deep - 1] == o.now[..] && levels.len() == o.now.len() && o.last + 1 == n;
                    if (deeper && deep < 2 || numbered) && (own == 1 || way.kind == "bullet") {
                        levels.push(level_of(way));
                        o.now.push(own);
                        o.starts.push(own);
                        o.left.push(x);
                        o.last = n;
                        p.item = Some(Item { list: o.list, level: levels.len() - 1 });
                        p.number = p.label.take().map(|l| l.0);
                        return;
                    }
                }
            }
            // A new one, if somebody follows it. A bullet needs nobody.
            let follows = |way: &Label| {
                all[n + 1..].iter().take(40).any(|(next, left)| {
                    let own = way.path.last().copied().unwrap_or(0);
                    (left - x).abs() < 4.0 && labels(&shown(next)).iter().any(|l| l.kind == way.kind && l.after == way.after && l.path.len() == way.path.len() && l.path.last() == Some(&(own + 1)))
                })
            };
            let way = ways.iter().find(|w| w.kind == "bullet" || w.path.len() == 1 && follows(w) && (w.path[0] == 1 || w.kind == "decimal" || w.kind.ends_with("Letter") || shown(w).len() > 3)).cloned();
            match way {
                Some(way) => {
                    let own = way.path.last().copied().unwrap_or(1);
                    lists.push(vec![level_of(&way)]);
                    open.push(Open { list: lists.len() - 1, now: vec![own], starts: vec![own], left: vec![x], last: n });
                    p.item = Some(Item { list: lists.len() - 1, level: 0 });
                    p.number = p.label.take().map(|l| l.0);
                }
                None => unlabel(p),
            }
        });
    }
    written.lists = lists;
}

/// Two or three lines can end at the same place by chance. The long paragraphs of the document say if they are justified.
fn justified(written: &mut Written) {
    let (mut yes, mut no) = (0, 0);
    for section in &written.sections {
        each(&section.blocks, &mut |p| match p.align {
            Align::Justify if p.place.lines > 3 => yes += 1,
            Align::Left if p.place.lines > 3 => no += 1,
            _ => {}
        });
    }
    if yes > no || yes + no == 0 {
        return;
    }
    for section in &mut written.sections {
        each_mut(&mut section.blocks, &mut |p| {
            if p.align == Align::Justify && p.place.lines < 4 {
                p.align = Align::Left;
            }
        });
    }
}

/// The format most of the letters have.
pub fn normal(written: &Written) -> Format {
    let mut count: HashMap<u32, usize> = HashMap::new();
    for section in &written.sections {
        each(&section.blocks, &mut |p| {
            for i in &p.inlines {
                if let Inline::Text(t, f) = i {
                    *count.entry(*f).or_default() += t.len();
                }
            }
        });
    }
    let mut kinds: HashMap<(String, i64, Color), usize> = HashMap::new();
    for (f, n) in count {
        let f = written.formats.get(f);
        *kinds.entry((f.font.clone(), f.size, f.color)).or_default() += n;
    }
    let most = kinds.into_iter().max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(&a.0)));
    most.map_or(Format { font: "Calibri".into(), size: 22, ..Format::default() }, |((font, size, color), _)| Format { font, size, color, ..Format::default() })
}

/// The one format of a paragraph, if it has only one but for its spaces.
pub fn only(p: &Paragraph, formats: &Formats) -> Option<Format> {
    let mut found: Option<Format> = None;
    for i in &p.inlines {
        match i {
            Inline::Text(t, f) if !t.trim().is_empty() => {
                let f = Format { link: None, underline: false, ..formats.get(*f).clone() };
                if found.as_ref().is_some_and(|o| (o.size, o.bold, o.color) != (f.size, f.bold, f.color)) {
                    return None;
                }
                found.get_or_insert(f);
            }
            _ => {}
        }
    }
    found
}

/// Short lines that stand out are headings, by the rank of their size.
fn headings(written: &mut Written) {
    let usual = normal(written);
    let mut kinds: Vec<((i64, bool, Color), usize, usize)> = Vec::new();
    let formats = &written.formats;
    let judge = |p: &Paragraph, next: Option<&Block>| -> Option<(i64, bool, Color)> {
        let f = only(p, formats)?;
        let text = plain(&Block::Paragraph(p.clone()));
        let text = text.trim();
        let letters = text.chars().filter(|c| c.is_alphabetic()).count();
        if p.place.lines > 3 || text.chars().count() > 160 || letters < 2 || !p.tabs.is_empty() || p.behind.is_some() || text.ends_with([',', ';']) {
            return None;
        }
        let larger = f.size as f32 >= usual.size as f32 * 1.09;
        let ended = text.ends_with(['.', ':']) && !larger;
        let next_plain = match next {
            Some(Block::Paragraph(n)) => only(n, formats).is_none_or(|n| (n.size, n.bold, n.color) != (f.size, f.bold, f.color)),
            Some(_) => true,
            None => false,
        };
        let apart = f.size >= usual.size && (f.bold || f.color != usual.color && !f.italic) && !ended && next_plain && p.place.lines == 1 && p.item.is_none_or(|i| written.lists[i.list][i.level].label.kind != "bullet");
        (larger || apart).then_some((f.size, f.bold, f.color))
    };
    let mut found: Vec<Vec<Option<(i64, bool, Color)>>> = Vec::new();
    let mut paragraphs = 0;
    for section in &written.sections {
        let marks: Vec<_> = section
            .blocks
            .iter()
            .enumerate()
            .map(|(n, b)| {
                paragraphs += 1;
                if let Block::Paragraph(p) = b { judge(p, section.blocks.get(n + 1)) } else { None }
            })
            .collect();
        for (n, kind) in marks.iter().enumerate() {
            let Some(kind) = kind else { continue };
            match kinds.iter_mut().find(|k| k.0 == *kind) {
                Some(k) => k.1 += 1,
                None => kinds.push((*kind, 1, n + found.iter().map(Vec::len).sum::<usize>())),
            }
        }
        found.push(marks);
    }
    // When most of the document stands out, nothing does.
    kinds.retain(|k| k.1 * 2 < paragraphs.max(3));
    kinds.sort_by(|a, b| b.0 .0.cmp(&a.0 .0).then(b.0 .1.cmp(&a.0 .1)).then(a.2.cmp(&b.2)));
    // A title is much larger than the headings, or in the middle.
    let middle = kinds.first().is_some_and(|k| matches!(written.sections.first().and_then(|s| s.blocks.get(k.2)), Some(Block::Paragraph(p)) if p.align == Align::Center));
    let title = kinds.len() > 1 && kinds[0].1 == 1 && kinds[0].2 < 3 && (kinds[0].0 .0 as f32 > 1.35 * kinds[1].0 .0 as f32 || middle && kinds[0].0 .0 > kinds[1].0 .0);
    let rank = |kind: &(i64, bool, Color)| kinds.iter().position(|k| k.0 == *kind).map(|n| if title { n } else { n + 1 }).filter(|n| *n <= 4);
    for (section, marks) in written.sections.iter_mut().zip(found) {
        for (block, mark) in section.blocks.iter_mut().zip(marks) {
            if let (Block::Paragraph(p), Some(kind)) = (block, mark) {
                p.heading = rank(&kind).map(|n| n as u8);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::read::Look;
    use super::*;

    /// Text of a page: where it starts, where its lines stand, its size and its words. Each letter is as wide as half its size.
    type Text<'a> = (f32, f32, f32, &'a str);

    fn page(texts: &[Text]) -> Page {
        let mut page = Page { width: 600.0, height: 800.0, ..Page::default() };
        for (object, (x, y, size, text)) in texts.iter().enumerate() {
            let look = page.looks.iter().position(|l| l.size == *size).unwrap_or_else(|| {
                page.looks.push(Look { font: "Arial".into(), size: *size, ..Look::default() });
                page.looks.len() - 1
            });
            for (n, code) in text.chars().enumerate() {
                let x = x + n as f32 * size / 2.0;
                let area = [x, y - 0.9 * size, x + size / 2.0, y + 0.2 * size];
                page.letters.push(Letter { code, look: look as u32, object: object as u32, x, y: *y, area, angle: 0, made: false });
            }
            page.letters.push(Letter { code: '\n', made: true, ..Letter::default() });
        }
        page
    }

    fn made(pages: Vec<Page>) -> Understood {
        understand(&pages.into_iter().map(Some).collect::<Vec<_>>())
    }

    fn texts(blocks: &[Block]) -> Vec<String> {
        blocks.iter().map(|b| plain(b).trim_end().to_owned()).collect()
    }

    const LONG: &str = "The harbour handles most of the freight of this region and keeps on growing every year since";

    #[test]
    fn a_larger_line_is_a_heading_and_a_space_without_width_is_none() {
        let mut one = page(&[(70.0, 100.0, 20.0, "Prices"), (70.0, 130.0, 10.0, LONG), (70.0, 142.0, 10.0, "last almacé n year.")]);
        // As Word leaves it after a letter of another font: nobody sees it.
        let at = one.letters.iter().position(|l| l.code == 'é').unwrap();
        one.letters[at + 1].area[2] = one.letters[at + 1].x;
        one.letters[at + 2..].iter_mut().for_each(|l| (l.x, l.area[0], l.area[2]) = (l.x - 5.0, l.area[0] - 5.0, l.area[2] - 5.0));
        let got = made(vec![one]);
        let blocks = &got.written.sections[0].blocks;
        assert_eq!(texts(blocks), ["Prices", &format!("{LONG} last almacén year.")]);
        assert!(matches!(&blocks[0], Block::Paragraph(p) if p.heading.is_some()));
        assert!(matches!(&blocks[1], Block::Paragraph(p) if p.heading.is_none()));
    }

    #[test]
    fn a_ligature_is_no_space_and_neither_is_one_that_stands_elsewhere() {
        let mut one = page(&[(70.0, 100.0, 10.0, "defines it"), (70.0, 140.0, 10.0, "HTTP"), (90.0, 140.0, 10.0, ", the host")]);
        // One drawing for both letters, each with its half of the box.
        let at = one.letters.iter().position(|l| l.code == 'f').unwrap();
        one.letters[at + 1].x = one.letters[at].x;
        // The space after a link that belongs to another line.
        let end = one.letters.iter().position(|l| l.code == 'P').unwrap() + 1;
        one.letters.insert(end, Letter { code: ' ', x: 300.0, y: 60.0, area: [300.0, 52.0, 303.0, 62.0], ..one.letters[end - 1] });
        assert_eq!(texts(&made(vec![one]).written.sections[0].blocks), ["defines it", "HTTP, the host"]);
    }

    #[test]
    fn what_repeats_over_every_page_is_one_header() {
        let bodies = ["One", "Another", "Something else", "The last"];
        let pages = (1..5).map(|n| page(&[(70.0, 40.0, 9.0, "Offer of works"), (70.0, 100.0, 10.0, bodies[n - 1]), (300.0, 770.0, 9.0, &n.to_string())])).collect();
        let got = made(pages);
        let section = &got.written.sections[0];
        assert_eq!(got.written.sections.len(), 1);
        assert_eq!(texts(&section.header.common), ["Offer of works"]);
        assert!(section.footer.common.iter().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Count(Counter::Page, ..))))));
        assert!(!texts(&section.blocks).iter().any(|t| t.contains("Offer")));
    }

    #[test]
    fn lam_and_alef_in_one_drawing_keep_their_order() {
        for (first, second) in [('\u{644}', '\u{627}'), ('\u{627}', '\u{644}')] {
            let mut page = page(&[(70.0, 100.0, 10.0, "\u{645}\u{627}\u{644}\u{633}")]);
            // From left to right it is drawn: meem, the drawing of lam and alef, seen.
            page.letters[1].code = first;
            page.letters[2].code = second;
            (page.letters[2].x, page.letters[2].area) = (page.letters[1].x, page.letters[1].area);
            page.letters[3].x -= 5.0;
            page.letters[3].area[0] -= 5.0;
            page.letters[3].area[2] -= 5.0;
            let got = made(vec![page]);
            assert_eq!(texts(&got.written.sections[0].blocks), ["\u{633}\u{644}\u{627}\u{645}"]);
        }
    }

    /// The labels that Word will show, counted as it does.
    fn numbers(rows: &[(f32, &str)]) -> Vec<String> {
        let all: Vec<Text> = rows
            .iter()
            .enumerate()
            .flat_map(|(n, (x, label))| {
                let y = 60.0 + 16.0 * n as f32;
                let words = ["Alpha", "Bravo", "Coda", "Delta", "Echo", "Fox", "Golf", "Hotel", "India"];
                [Some((*x, y, 10.0, *label)), (!label.ends_with(' ')).then_some((x + 50.0, y, 10.0, words[n]))]
            })
            .flatten()
            .collect();
        let got = made(vec![page(&all)]).written;
        let mut counts: HashMap<usize, Vec<i64>> = HashMap::new();
        let mut out = Vec::new();
        each(&got.sections[0].blocks, &mut |p| {
            let Some(item) = p.item else { return out.push(plain(&Block::Paragraph(p.clone())).trim_end().to_owned()) };
            let label = &got.lists[item.list][item.level].label;
            let now = counts.entry(item.list).or_default();
            let before = now.get(item.level).copied();
            now.resize(item.level, i64::MIN);
            now.push(before.map_or(*label.path.last().unwrap(), |b| b + 1));
            let path = now[item.level + 1 - label.path.len()..].to_vec();
            assert!(!path.contains(&i64::MIN));
            out.push(shown(&Label { path, ..label.clone() }));
        });
        out
    }

    #[test]
    fn the_numbers_of_word_are_those_of_the_pdf() {
        let same = |rows: &[(f32, &str)]| {
            let got = numbers(rows);
            let want: Vec<&str> = rows.iter().map(|r| r.1.trim_end()).collect();
            assert_eq!(got.len(), want.len(), "{got:?}");
            got.iter().zip(&want).for_each(|(g, w)| assert!(g == w || g.starts_with(&format!("{w}\t")), "{got:?} {want:?}"));
        };
        // A clause without text.
        same(&[(70.0, "9."), (90.0, "9.1. "), (90.0, "9.2."), (90.0, "9.3."), (70.0, "10."), (90.0, "10.1."), (90.0, "10.2.")]);
        // One that is not there at all.
        same(&[(70.0, "9."), (90.0, "9.2."), (90.0, "9.3."), (70.0, "10."), (90.0, "10.1.")]);
        same(&[(70.0, "1."), (70.0, "2."), (70.0, "3."), (70.0, "5."), (70.0, "6.")]);
        same(&[(70.0, "7."), (70.0, "8."), (70.0, "9.")]);
        same(&[(70.0, "a)"), (70.0, "b)"), (70.0, "d)"), (70.0, "e)")]);
        same(&[(70.0, "1."), (90.0, "1.1."), (110.0, "1.1.1."), (110.0, "1.1.2."), (90.0, "1.2."), (110.0, "1.2.3."), (110.0, "1.2.4."), (70.0, "2."), (90.0, "2.1.")]);
        same(&[(70.0, "1.2.3"), (70.0, "1.2.4"), (70.0, "1.2.6")]);
    }

    /// For each section, the number it starts with and whether its header counts.
    fn counted(shown: &[&str]) -> Vec<(Option<i64>, bool)> {
        let bodies = ["One", "Another", "Something else", "The last", "Fifth", "Sixth", "Seventh"];
        let pages = shown.iter().enumerate().map(|(n, s)| page(&[(70.0, 40.0, 9.0, *s), (70.0, 100.0, 10.0, bodies[n]), (70.0, 130.0, 10.0, "And more of it")])).collect();
        let counts = |s: &Section| s.header.common.iter().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Count(Counter::Page, ..)))));
        made(pages).written.sections.iter().map(|s| (s.number, counts(s))).collect()
    }

    #[test]
    fn pages_are_counted_from_the_number_that_they_show() {
        assert_eq!(counted(&["Page 1", "Page 2", "Page 3"]), [(None, true)]);
        assert_eq!(counted(&["Potato 0", "Potato 1", "Potato 2", "Potato 3"]), [(Some(0), true)]);
        assert_eq!(counted(&["Page 112", "Page 113", "Page 114"]), [(Some(112), true)]);
        // They start again in the middle.
        assert_eq!(counted(&["Page 1", "Page 2", "Page 3", "Page 1", "Page 2", "Page 3"]), [(None, true), (Some(1), true)]);
        // The same on every page is a text, also if it is the number of one of them.
        assert_eq!(counted(&["Act 2", "Act 2", "Act 2", "Act 2"]), [(None, false)]);
        assert_eq!(counted(&["Version 2.2, (c) 2022", "Version 2.2, (c) 2022", "Version 2.2, (c) 2022"]), [(None, false)]);
        assert_eq!(counted(&["Version 2.2", "Version 2.2"]), [(None, false)]);
        assert_eq!(counted(&["Version 1.1", "Version 1.1"]), [(None, false)]);
    }

    #[test]
    fn how_many_pages_there_are_stands_beside_the_page() {
        let header = |shown: [&str; 3]| {
            let bodies = ["One", "Another", "Something else"];
            let pages = (0..3).map(|n| page(&[(70.0, 40.0, 9.0, shown[n]), (70.0, 100.0, 10.0, bodies[n]), (70.0, 130.0, 10.0, "And more of it")])).collect();
            let mut out = Vec::new();
            each(&made(pages).written.sections[0].header.common, &mut |p| {
                out.extend(p.inlines.iter().filter_map(|i| match i {
                    Inline::Count(Counter::Page, ..) => Some("page"),
                    Inline::Count(Counter::Pages, ..) => Some("pages"),
                    _ => None,
                }))
            });
            out
        };
        assert_eq!(header(["Page 1 of 3", "Page 2 of 3", "Page 3 of 3"]), ["page", "pages"]);
        assert_eq!(header(["1, version 3", "2, version 3", "3, version 3"]), ["page"]);
        assert_eq!(header(["Rev 3, 1 of 3", "Rev 3, 2 of 3", "Rev 3, 3 of 3"]), ["page", "pages"]);
    }

    #[test]
    fn the_only_page_of_a_chapter_is_counted_with_the_rest() {
        assert!(counted(&["Rules 7", "Rules 8", "Example 9", "Index 10", "Index 11"]).iter().all(|c| c.1));
    }

    #[test]
    fn the_text_of_a_page_that_is_there_twice_is_no_header() {
        let copy = |who: &'static str| page(&[
            (70.0, 62.0, 11.0, "Invoice 118"), (70.0, 78.0, 11.0, "Third of December"), (70.0, 94.0, 11.0, "For Ribera"), (70.0, 126.0, 11.0, "Repair of the boiler"),
            (70.0, 142.0, 11.0, "Base 1.250"), (70.0, 158.0, 11.0, "Total 1.513"), (70.0, 206.0, 11.0, who),
        ]);
        let got = made(vec![copy("One for the client"), copy("One for the company")]).written;
        assert!(got.sections.iter().all(|s| s.header.common.is_empty() && s.footer.common.is_empty()));
        assert_eq!(got.sections.iter().flat_map(|s| texts(&s.blocks)).filter(|t| t.contains("Ribera")).count(), 2);
        // With a page number in the margin, that one is.
        let numbered = |n: &'static str| page(&[(300.0, 40.0, 9.0, n), (70.0, 90.0, 11.0, "Certificate"), (70.0, 110.0, 11.0, "The school says that"), (70.0, 150.0, 11.0, "And signs it")]);
        let got = made(vec![numbered("Page 1"), numbered("Page 2"), numbered("Page 3")]).written;
        assert_eq!(got.sections.len(), 1);
        assert_eq!(got.sections[0].header.common.len(), 1);
        assert_eq!(got.sections[0].blocks.iter().flat_map(|b| texts(std::slice::from_ref(b))).filter(|t| t.contains("Certificate")).count(), 3);
    }

    #[test]
    fn labels_further_in_are_deeper_and_text_between_starts_again() {
        let got = made(vec![page(&[
            (70.0, 100.0, 10.0, "1."), (90.0, 100.0, 10.0, "One"), (70.0, 114.0, 10.0, "2."), (90.0, 114.0, 10.0, "Two"),
            (70.0, 140.0, 10.0, "With bullets now."),
            (90.0, 166.0, 10.0, "\u{2022}"), (110.0, 166.0, 10.0, "Red"), (110.0, 180.0, 10.0, "o"), (130.0, 180.0, 10.0, "Dark"), (90.0, 194.0, 10.0, "\u{2022}"), (110.0, 194.0, 10.0, "Blue"),
        ])]);
        let mut items = Vec::new();
        each(&got.written.sections[0].blocks, &mut |p| items.extend(p.item.map(|i| (i.list, i.level))));
        assert_eq!(items, [(0, 0), (0, 0), (1, 0), (1, 1), (1, 0)]);
    }

    #[test]
    fn a_paragraph_goes_on_in_the_next_page() {
        let full = |y| (70.0, y, 10.0, LONG);
        let rows: Vec<Text> = (0..50).map(|n| full(100.0 + n as f32 * 13.0)).collect();
        let got = made(vec![page(&rows), page(&[(70.0, 100.0, 10.0, "yesterday it did.")])]);
        let blocks = texts(&got.written.sections[0].blocks);
        assert_eq!(blocks.len(), 1, "{blocks:?}");
        assert!(blocks[0].ends_with("since yesterday it did."));
    }

    #[test]
    fn a_formula_alone_is_a_picture_and_in_a_sentence_is_text() {
        let mut one = page(&[(70.0, 100.0, 10.0, "The area is"), (130.0, 100.0, 11.0, "a=b"), (150.0, 100.0, 10.0, "for all."), (200.0, 160.0, 12.0, "x=a+b")]);
        one.looks.iter_mut().filter(|l| l.size > 10.5).for_each(|l| l.font = "Cambria Math".into());
        let got = made(vec![one]);
        let blocks = &got.written.sections[0].blocks;
        assert!(texts(blocks)[0].contains("a=b"));
        assert!(matches!(&blocks[1], Block::Paragraph(p) if matches!(p.inlines[..], [Inline::Image(_)])));
        assert_eq!(got.losses.get(&Lost::Equation), Some(&vec![0]));
    }

    #[test]
    fn a_picture_as_large_as_the_page_goes_unless_it_is_behind_the_text() {
        let whole = |texts: &[Text], from: f32| {
            let mut page = page(texts);
            page.pictures.push(super::super::read::Picture { area: [0.0, from, 600.0, 800.0], object: 90, pixels: [1200, 1600], straight: true });
            made(vec![page])
        };
        let pictures = |u: &Understood| {
            let mut count = 0;
            u.written.sections.iter().for_each(|s| each(&s.blocks, &mut |p| count += p.inlines.iter().filter(|i| matches!(i, Inline::Image(_))).count()));
            count
        };
        // A stamp over a paper where nothing could be read.
        let stamp = whole(&[(70.0, 780.0, 9.0, "Received in the register of the town on 3 December")], 0.0);
        assert_eq!((pictures(&stamp), stamp.losses.contains_key(&Lost::Scan), stamp.losses.contains_key(&Lost::Background)), (1, true, false));
        // Lines over it, and not on it.
        let below = whole(&[(70.0, 100.0, 11.0, LONG), (70.0, 114.0, 11.0, LONG)], 130.0);
        assert_eq!((pictures(&below), below.losses.len()), (1, 0));
        // The paper of a letter.
        let behind = whole(&[(70.0, 300.0, 11.0, LONG), (70.0, 314.0, 11.0, LONG)], 0.0);
        assert_eq!((pictures(&behind), behind.losses.contains_key(&Lost::Background)), (0, true));
    }

    #[test]
    fn short_pages_are_still_a_page_each() {
        let short = |text: &'static str| page(&[(70.0, 80.0, 11.0, "Notice"), (70.0, 110.0, 11.0, text)]);
        let got = made(vec![short("One thing"), short("Another one"), short("And the last")]).written;
        let new_pages = got.sections[0].blocks.iter().filter(|b| matches!(b, Block::Paragraph(p) if p.new_page)).count();
        assert_eq!((got.sections.len(), new_pages), (1, 2));
        assert!(got.sections[0].margins[2] <= 72.0);
    }

    #[test]
    fn a_page_that_could_not_be_read_is_said() {
        let got = understand(&[Some(page(&[(70.0, 100.0, 10.0, "One")])), None]);
        assert_eq!(got.losses.get(&Lost::Unread), Some(&vec![1]));
    }
}
