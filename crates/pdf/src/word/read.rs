//! What there is on a page, for [`super::understand`]: letters, lines, fills, drawings and pictures.
//!
//! Places are in points from the upper left corner of the page as it is seen, with its own turn: `[left, top, right, bottom]`.

use crate::facts::FieldKind;
use crate::pdfium::{Api, Closing, Float4, Ptr, Reader};
use crate::{limits, Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::{c_int, c_ulong, c_void};

/// Left, top, right, bottom.
pub type Area = [f32; 4];

/// Letters, objects and points of one page. Over them the rest is left out and said.
const LETTERS: c_int = 400_000;
const OBJECTS: usize = 200_000;
const SEGMENTS: c_int = 400;
const DEPTH: usize = 24;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Look {
    pub font: String,
    pub size: f32,
    pub bold: bool,
    pub italic: bool,
    pub color: [u8; 3],
    /// Text that is there and is not drawn, as the one over a scan.
    pub hidden: bool,
    pub fixed: bool,
    pub serif: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Letter {
    pub code: char,
    /// Into [`Page::looks`].
    pub look: u32,
    /// The object of the page it belongs to.
    pub object: u32,
    /// Where it stands on its line.
    pub x: f32,
    pub y: f32,
    pub area: Area,
    /// Degrees clockwise as it is seen, 0 for a common line.
    pub angle: i16,
    /// PDFium made it up, to separate words or lines.
    pub made: bool,
}

/// A straight line, or a rectangle so thin that it is one.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Rule {
    pub area: Area,
    pub thick: f32,
    pub color: [u8; 3],
    pub object: u32,
}

impl Rule {
    pub fn flat(&self) -> bool {
        self.area[2] - self.area[0] >= self.area[3] - self.area[1]
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Fill {
    pub area: Area,
    pub color: [u8; 3],
    pub object: u32,
}

/// Curves, slanted lines and shadings: they can only go as a picture.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Drawing {
    pub area: Area,
    pub object: u32,
    /// White over white is nothing, but over another drawing it is part of it.
    pub white: bool,
    /// Only its outline.
    pub hollow: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Picture {
    pub area: Area,
    pub object: u32,
    pub pixels: [u32; 2],
    /// Neither turned nor mirrored.
    pub straight: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Link {
    pub area: Area,
    pub page: Option<usize>,
    pub y: Option<f32>,
    pub url: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Field {
    pub area: Area,
    pub text: String,
    pub size: f32,
    pub multiline: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Page {
    pub width: f32,
    pub height: f32,
    pub looks: Vec<Look>,
    pub letters: Vec<Letter>,
    pub rules: Vec<Rule>,
    pub fills: Vec<Fill>,
    pub drawings: Vec<Drawing>,
    pub pictures: Vec<Picture>,
    pub links: Vec<Link>,
    pub fields: Vec<Field>,
    /// Notes over the page, which are not passed.
    pub notes: usize,
    /// It had more things than what is read of a page.
    pub cut: bool,
    /// What is read in it is what a recogniser found in a picture. [`super::scanned::even`] says it.
    #[serde(skip)]
    pub scan: bool,
}

/// Some objects of a page drawn alone.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Portrait {
    pub page: usize,
    /// None: the whole page as it is seen.
    pub objects: Option<Vec<u32>>,
    pub area: Area,
    /// Pixels for each point.
    pub scale: f32,
    /// If it is one JPEG and nothing covers it, its own bytes are given.
    pub original: bool,
}

#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub(crate) struct Matrix {
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    e: f32,
    f: f32,
}

impl Matrix {
    const SAME: Matrix = Matrix { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };

    /// First this one, then the other.
    fn then(self, o: Matrix) -> Matrix {
        Matrix {
            a: self.a * o.a + self.b * o.c,
            b: self.a * o.b + self.b * o.d,
            c: self.c * o.a + self.d * o.c,
            d: self.c * o.b + self.d * o.d,
            e: self.e * o.a + self.f * o.c + o.e,
            f: self.e * o.b + self.f * o.d + o.f,
        }
    }

    fn point(&self, x: f32, y: f32) -> [f32; 2] {
        [self.a * x + self.c * y + self.e, self.b * x + self.d * y + self.f]
    }

    fn area(&self, [l, b, r, t]: [f32; 4]) -> Area {
        around([self.point(l, b), self.point(r, b), self.point(l, t), self.point(r, t)])
    }
}

fn around(points: impl IntoIterator<Item = [f32; 2]>) -> Area {
    let mut out = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for [x, y] in points {
        out = [out[0].min(x), out[1].min(y), out[2].max(x), out[3].max(y)];
    }
    out.map(|n| if n.is_finite() { n.clamp(-1e6, 1e6) } else { 0.0 })
}

struct Item {
    handle: Ptr,
    kind: c_int,
    /// From its own places to those of the page.
    outer: Matrix,
    id: u32,
}

/// Every object of a page, with those inside forms, in the order in which they are drawn.
unsafe fn items(api: &Api, page: Ptr) -> (Vec<Item>, bool) {
    let (mut out, mut cut) = (Vec::new(), false);
    // The next object to visit of each form that is open.
    let count = (api.FPDFPage_CountObjects)(page).max(0);
    let mut open: Vec<(Ptr, c_int, c_int, Matrix)> = vec![(std::ptr::null_mut(), 0, count, Matrix::SAME)];
    let mut visited = 0;
    while let Some((form, at, count, outer)) = open.last_mut() {
        if at >= count {
            open.pop();
            continue;
        }
        let handle = if form.is_null() { (api.FPDFPage_GetObject)(page, *at) } else { (api.FPDFFormObj_GetObject)(*form, *at as c_ulong) };
        *at += 1;
        visited += 1;
        if visited > OBJECTS {
            cut = true;
            break;
        }
        if handle.is_null() {
            continue;
        }
        let (kind, outer) = ((api.FPDFPageObj_GetType)(handle), *outer);
        out.push(Item { handle, kind, outer, id: visited as u32 });
        const FORM: c_int = 5;
        if kind == FORM {
            if open.len() >= DEPTH {
                cut = true;
                continue;
            }
            let mut own = Matrix::SAME;
            (api.FPDFPageObj_GetMatrix)(handle, &mut own);
            open.push((handle, 0, (api.FPDFFormObj_CountObjects)(handle).max(0), own.then(outer)));
        }
    }
    (out, cut)
}

unsafe fn color(ask: unsafe extern "system" fn(Ptr, *mut u32, *mut u32, *mut u32, *mut u32) -> c_int, object: Ptr) -> Option<([u8; 3], u32)> {
    let [mut r, mut g, mut b, mut a] = [0u32; 4];
    (ask(object, &mut r, &mut g, &mut b, &mut a) != 0).then_some(([r as u8, g as u8, b as u8], a))
}

unsafe fn name(ask: unsafe extern "system" fn(Ptr, *mut u8, usize) -> usize, font: Ptr) -> String {
    let mut buffer = [0u8; 256];
    let size = ask(font, buffer.as_mut_ptr(), buffer.len());
    String::from_utf8_lossy(&buffer[..size.saturating_sub(1).min(buffer.len())]).trim_end_matches('\0').to_owned()
}

impl Reader<'_> {
    /// From the points of the file to those of the page as it is seen.
    unsafe fn upright(&self, page: Ptr) -> (Matrix, f32, f32) {
        let mut b = Float4::default();
        (self.api.FPDF_GetPageBoundingBox)(page, &mut b);
        // Left, top, right, bottom.
        let (l, t, r, d) = (b[0].min(b[2]), b[1].max(b[3]), b[0].max(b[2]), b[1].min(b[3]));
        let (w, h) = (r - l, t - d);
        match (self.api.FPDFPage_GetRotation)(page) {
            1 => (Matrix { a: 0.0, b: 1.0, c: 1.0, d: 0.0, e: -d, f: -l }, h, w),
            2 => (Matrix { a: -1.0, b: 0.0, c: 0.0, d: 1.0, e: r, f: -d }, w, h),
            3 => (Matrix { a: 0.0, b: -1.0, c: -1.0, d: 0.0, e: t, f: r }, h, w),
            _ => (Matrix { a: 1.0, b: 0.0, c: 0.0, d: -1.0, e: -l, f: t }, w, h),
        }
    }

    /// Everything on a page that a Word document can have.
    pub fn sheet(&self, number: usize) -> Result<Page> {
        let api = self.api;
        let facts = self.facts(number)?;
        let page = self.page(number)?;
        // SAFETY: objects and letters are used while the page and its text are open.
        unsafe {
            let (upright, width, height) = self.upright(page.1);
            let (items, cut) = items(api, page.1);
            let mut out = Page { width, height, cut, notes: facts.notes.len().max(self.over(page.1)), ..Page::default() };
            let ids: HashMap<Ptr, u32> = items.iter().filter(|i| i.kind == 1).map(|i| (i.handle, i.id)).collect();
            self.write_letters(page.1, upright, &ids, &mut out)?;
            for item in &items {
                match item.kind {
                    2 => self.path(item, upright, &mut out),
                    3 => {
                        let mut own = Matrix::SAME;
                        (api.FPDFPageObj_GetMatrix)(item.handle, &mut own);
                        let m = own.then(item.outer).then(upright);
                        let mut pixels = [0u32; 2];
                        let [w, h] = &mut pixels;
                        (api.FPDFImageObj_GetImagePixelSize)(item.handle, w, h);
                        let straight = m.a > 0.0 && m.d < 0.0 && m.b.abs() < 0.01 * m.a && m.c.abs() < 0.01 * -m.d;
                        out.pictures.push(Picture { area: m.area([0.0, 0.0, 1.0, 1.0]), object: item.id, pixels, straight });
                    }
                    4 => {
                        let area = self.bounds(item, upright);
                        out.drawings.push(Drawing { area, object: item.id, white: false, hollow: false });
                    }
                    _ => {}
                }
            }
            let place = |[l, b, r, t]: [f64; 4]| upright.area([l as f32, b as f32, r as f32, t as f32]);
            out.links = facts.links.into_iter().map(|l| Link { area: place(l.rect), page: l.page, y: l.y, url: l.url }).collect();
            for field in facts.fields {
                let text = match field.kind {
                    FieldKind::Check | FieldKind::Radio => if field.checked { "\u{2612}" } else { "\u{2610}" }.to_owned(),
                    _ if field.password => "\u{2022}".repeat(field.value.chars().count()),
                    _ => field.value,
                };
                if !text.trim().is_empty() {
                    out.fields.push(Field { area: place(field.rect), text, size: field.font, multiline: field.multiline });
                }
            }
            Ok(out)
        }
    }

    /// What stands over the page and is none of its text: notes, stamps, buttons and signatures.
    unsafe fn over(&self, page: Ptr) -> usize {
        const LINK: c_int = 2;
        const POPUP: c_int = 16;
        const WIDGET: c_int = 20;
        let (api, mut count) = (self.api, 0);
        for n in 0..(api.FPDFPage_GetAnnotCount)(page).min(10_000) {
            let note = (api.FPDFPage_GetAnnot)(page, n);
            if note.is_null() {
                continue;
            }
            let mut rect = Float4::default();
            (api.FPDFAnnot_GetRect)(note, &mut rect);
            let seen = match (api.FPDFAnnot_GetSubtype)(note) {
                LINK | POPUP => false,
                // The fields that hold a value go as text.
                WIDGET => matches!((api.FPDFAnnot_GetFormFieldType)(self.form, note), 1 | 7),
                _ => true,
            };
            (api.FPDFPage_CloseAnnot)(note);
            count += usize::from(seen && (rect[2] - rect[0]).abs() > 1.0 && (rect[3] - rect[1]).abs() > 1.0);
        }
        count
    }

    unsafe fn bounds(&self, item: &Item, upright: Matrix) -> Area {
        let [mut l, mut b, mut r, mut t] = [0f32; 4];
        (self.api.FPDFPageObj_GetBounds)(item.handle, &mut l, &mut b, &mut r, &mut t);
        item.outer.then(upright).area([l, b, r, t])
    }

    unsafe fn write_letters(&self, page: Ptr, upright: Matrix, ids: &HashMap<Ptr, u32>, out: &mut Page) -> Result<()> {
        let api = self.api;
        let text = (api.FPDFText_LoadPage)(page);
        if text.is_null() {
            return Err(Error::Damaged("the text of the page cannot be read".into()));
        }
        let text = Closing(api, text, api.FPDFText_ClosePage);
        let count = (api.FPDFText_CountChars)(text.1).max(0);
        out.cut |= count > LETTERS;
        let mut known: HashMap<Ptr, (u32, i16)> = HashMap::new();
        let mut half = None;
        for n in 0..count.min(LETTERS) {
            let code = (api.FPDFText_GetUnicode)(text.1, n);
            // What does not fit in sixteen bits comes in two halves.
            let code = match (half.take(), code) {
                (_, 0xD800..=0xDBFF) => {
                    half = Some(code);
                    continue;
                }
                (Some(high), 0xDC00..=0xDFFF) => 0x1_0000 + ((high - 0xD800) << 10) + (code - 0xDC00),
                _ => code,
            };
            let code = char::from_u32(code).filter(|c| *c != '\0').unwrap_or('\u{FFFD}');
            let made = (api.FPDFText_IsGenerated)(text.1, n) == 1;
            let object = (api.FPDFText_GetTextObject)(text.1, n);
            if made || object.is_null() {
                out.letters.push(Letter { code, made: true, ..Letter::default() });
                continue;
            }
            let (look, angle) = match known.get(&object) {
                Some(k) => *k,
                None => {
                    let mut m = Matrix::SAME;
                    (api.FPDFText_GetMatrix)(text.1, n, &mut m);
                    let m = m.then(Matrix { e: 0.0, f: 0.0, ..upright });
                    let nominal = (api.FPDFText_GetFontSize)(text.1, n) as f32;
                    let look = self.look(object, nominal * m.c.hypot(m.d));
                    let place = out.looks.iter().position(|l| *l == look).unwrap_or_else(|| {
                        out.looks.push(look);
                        out.looks.len() - 1
                    });
                    let angle = m.b.atan2(m.a).to_degrees().round() as i16;
                    known.insert(object, (place as u32, angle));
                    (place as u32, angle)
                }
            };
            let mut area = Float4::default();
            (api.FPDFText_GetLooseCharBox)(text.1, n, &mut area);
            let (mut x, mut y) = (0f64, 0f64);
            (api.FPDFText_GetCharOrigin)(text.1, n, &mut x, &mut y);
            let [x, y] = upright.point(x as f32, y as f32);
            let object = ids.get(&object).copied().unwrap_or(0);
            out.letters.push(Letter { code, look, object, x, y, area: upright.area(area), angle, made: false });
        }
        Ok(())
    }

    unsafe fn look(&self, object: Ptr, size: f32) -> Look {
        let api = self.api;
        let font = (api.FPDFTextObj_GetFont)(object);
        let (base, family, weight, flags) = if font.is_null() {
            Default::default()
        } else {
            (
                name(api.FPDFFont_GetBaseFontName, font),
                name(api.FPDFFont_GetFamilyName, font),
                (api.FPDFFont_GetWeight)(font),
                (api.FPDFFont_GetFlags)(font),
            )
        };
        let base = if base.is_empty() { family } else { base };
        let mode = (api.FPDFTextObj_GetTextRenderMode)(object);
        let (fill, alpha) = color(api.FPDFPageObj_GetFillColor, object).unwrap_or_default();
        let has = |bit: u32| flags > 0 && flags & (1 << (bit - 1)) != 0;
        let named = super::model::family(&base);
        Look {
            bold: named.bold || weight >= 600 || has(19) || mode == 2,
            italic: named.italic || has(7),
            font: named.name,
            size: (size * 20.0).round() / 20.0,
            color: fill,
            hidden: matches!(mode, 3 | 7) || alpha == 0,
            fixed: has(1),
            serif: has(2),
        }
    }

    unsafe fn path(&self, item: &Item, upright: Matrix, out: &mut Page) {
        let api = self.api;
        let (mut fill, mut stroke) = (0, 0);
        (api.FPDFPath_GetDrawMode)(item.handle, &mut fill, &mut stroke);
        let painted = |ask, on: bool| if on { color(ask, item.handle).filter(|c| c.1 > 8).map(|c| c.0) } else { None };
        let fill = painted(api.FPDFPageObj_GetFillColor, fill != 0);
        let stroke = painted(api.FPDFPageObj_GetStrokeColor, stroke != 0);
        if fill.is_none() && stroke.is_none() {
            return;
        }
        let mut own = Matrix::SAME;
        (api.FPDFPageObj_GetMatrix)(item.handle, &mut own);
        let m = own.then(item.outer).then(upright);
        let mut thick = 0f32;
        (api.FPDFPageObj_GetStrokeWidth)(item.handle, &mut thick);
        let thick = (thick * (m.a * m.d - m.b * m.c).abs().sqrt()).max(0.1);
        let count = (api.FPDFPath_CountSegments)(item.handle);
        // Each piece without lifting the pen.
        let (mut pieces, mut straight): (Vec<(Vec<[f32; 2]>, bool)>, bool) = (Vec::new(), count <= SEGMENTS);
        for n in 0..count.min(SEGMENTS) {
            let segment = (api.FPDFPath_GetPathSegment)(item.handle, n);
            if segment.is_null() {
                continue;
            }
            let (mut x, mut y) = (0f32, 0f32);
            (api.FPDFPathSegment_GetPoint)(segment, &mut x, &mut y);
            let point = m.point(x, y);
            match (api.FPDFPathSegment_GetType)(segment) {
                2 => pieces.push((vec![point], false)),
                0 => match pieces.last_mut() {
                    Some(p) => p.0.push(point),
                    None => pieces.push((vec![point], false)),
                },
                _ => straight = false,
            }
            if (api.FPDFPathSegment_GetClose)(segment) != 0 {
                if let Some(p) = pieces.last_mut() {
                    p.1 = true;
                }
            }
        }
        pieces.retain(|p| p.0.len() > 1);
        let square = |a: &[f32; 2], b: &[f32; 2]| (a[0] - b[0]).abs() < 0.3 || (a[1] - b[1]).abs() < 0.3;
        straight &= pieces.iter().all(|(p, _)| p.windows(2).all(|w| square(&w[0], &w[1])) && square(&p[0], &p[p.len() - 1]));
        if straight && fill.is_some() {
            // A filled piece has to be a rectangle.
            straight = pieces.iter().all(|(p, _)| {
                let distinct = p.iter().enumerate().filter(|(i, a)| p[..*i].iter().all(|b| (a[0] - b[0]).hypot(a[1] - b[1]) > 0.05)).count();
                distinct <= 4
            });
        }
        if !straight {
            let area = self.bounds(item, upright);
            out.drawings.push(Drawing { area, object: item.id, white: fill == Some([255; 3]) && stroke.is_none(), hollow: fill.is_none() });
            return;
        }
        for (points, closed) in &pieces {
            let area = around(points.iter().copied());
            let (w, h) = (area[2] - area[0], area[3] - area[1]);
            if let Some(color) = fill {
                const THIN: f32 = 3.2;
                if w.min(h) <= THIN && w.max(h) > w.min(h) * 1.5 {
                    out.rules.push(Rule { area, thick: w.min(h).max(0.1), color, object: item.id });
                } else if w > 0.0 && h > 0.0 {
                    out.fills.push(Fill { area, color, object: item.id });
                }
            }
            if let Some(color) = stroke {
                let back = closed.then(|| [points[points.len() - 1], points[0]]);
                for [a, b] in points.windows(2).map(|w| [w[0], w[1]]).chain(back) {
                    if (a[0] - b[0]).abs().max((a[1] - b[1]).abs()) > 0.5 {
                        out.rules.push(Rule { area: around([a, b]), thick, color, object: item.id });
                    }
                }
            }
        }
    }

    /// Draws some objects alone, with what is not painted left transparent. Blue, green, red and how opaque.
    /// Answers the size, or the bytes of the original JPEG.
    pub fn portrait(&self, what: &Portrait, pixels: &mut [u8]) -> Result<std::result::Result<(usize, usize), Vec<u8>>> {
        let api = self.api;
        let page = self.page(what.page)?;
        // SAFETY: the page is of this request alone, so hiding its objects changes nothing outside.
        unsafe {
            let (_, width, height) = self.upright(page.1);
            let mut jpeg = None;
            if let Some(keep) = &what.objects {
                let keep: std::collections::HashSet<u32> = keep.iter().copied().collect();
                const FORM: c_int = 5;
                for item in items(api, page.1).0 {
                    if keep.contains(&item.id) {
                        if what.original && keep.len() == 1 && item.kind == 3 {
                            jpeg = self.jpeg(item.handle);
                        }
                    } else if item.kind != FORM {
                        (api.FPDFPageObj_SetIsActive)(item.handle, 0);
                    }
                }
            }
            let [l, t, r, b] = what.area;
            let (l, t, r, b) = (l.max(0.0), t.max(0.0), r.min(width), b.min(height));
            if !(r > l && b > t) {
                return Err(Error::Refused("a picture out of the page".into()));
            }
            let draw = |scale: f32, pixels: &mut [u8]| -> Result<(usize, usize)> {
                let (w, h) = ((((r - l) * scale).ceil() as usize).max(1), (((b - t) * scale).ceil() as usize).max(1));
                let size = w * h * 4;
                if size > pixels.len() || w > 30_000 || h > 30_000 {
                    return Err(Error::Refused("a picture of that size".into()));
                }
                pixels[..size].fill(if what.objects.is_some() { 0 } else { 255 });
                const BGRA: c_int = 4;
                const ANNOTATIONS: c_int = 0x01;
                let bitmap = (api.FPDFBitmap_CreateEx)(w as c_int, h as c_int, BGRA, pixels.as_mut_ptr().cast::<c_void>(), w as c_int * 4);
                if bitmap.is_null() {
                    return Err(Error::Engine("no memory for the picture".into()));
                }
                let bitmap = Closing(api, bitmap, api.FPDFBitmap_Destroy);
                let whole = [(width * scale).round() as c_int, (height * scale).round() as c_int];
                let notes = if what.objects.is_some() { 0 } else { ANNOTATIONS };
                let (x, y) = (-(l * scale).round() as c_int, -(t * scale).round() as c_int);
                (api.FPDF_RenderPageBitmap)(bitmap.1, page.1, x, y, whole[0], whole[1], 0, notes);
                if what.objects.is_none() && !self.form.is_null() {
                    (api.FPDF_FFLDraw)(self.form, bitmap.1, page.1, x, y, whole[0], whole[1], 0, notes);
                }
                Ok((w, h))
            };
            if let Some(jpeg) = jpeg {
                // With a mask or a clip it is not what is seen: a small drawing of it says so.
                let small = 48.0 / (r - l).max(b - t);
                let (w, h) = draw(small, pixels)?;
                let whole = (1..h.saturating_sub(1)).all(|y| (1..w.saturating_sub(1)).all(|x| pixels[(y * w + x) * 4 + 3] > 250));
                if whole {
                    return Ok(Err(jpeg));
                }
            }
            let most = ((pixels.len() / 4) as f32 * 0.95 / ((r - l) * (b - t))).sqrt();
            draw(what.scale.clamp(0.1, 20.0).min(most), pixels).map(Ok)
        }
    }

    /// The bytes of a picture that is only a JPEG, with one or three colors.
    unsafe fn jpeg(&self, picture: Ptr) -> Option<Vec<u8>> {
        let api = self.api;
        if (api.FPDFImageObj_GetImageFilterCount)(picture) != 1 {
            return None;
        }
        let mut filter = [0u8; 32];
        (api.FPDFImageObj_GetImageFilter)(picture, 0, filter.as_mut_ptr().cast(), filter.len() as c_ulong);
        if !(filter.starts_with(b"DCTDecode\0") || filter.starts_with(b"DCT\0")) {
            return None;
        }
        let size = (api.FPDFImageObj_GetImageDataRaw)(picture, std::ptr::null_mut(), 0) as usize;
        if !(4..=limits::STREAM / 2).contains(&size) {
            return None;
        }
        let mut bytes = vec![0u8; size];
        (api.FPDFImageObj_GetImageDataRaw)(picture, bytes.as_mut_ptr().cast(), size as c_ulong);
        common(&bytes).then_some(bytes)
    }
}

/// A JPEG that any program shows with the same colors: gray, or three colors in the usual way.
fn common(jpeg: &[u8]) -> bool {
    if !jpeg.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return false;
    }
    let mut at = 2;
    let mut adobe = None;
    while let Some(&[0xFF, mark, high, low]) = jpeg.get(at..at + 4) {
        let size = usize::from(high) << 8 | usize::from(low);
        match mark {
            0xFF => {
                at += 1;
                continue;
            }
            0xEE if jpeg.get(at + 4..at + 9) == Some(b"Adobe") => adobe = jpeg.get(at + 15).copied(),
            0xC0..=0xC2 => {
                let colors = jpeg.get(at + 9).copied().unwrap_or(0);
                return colors == 1 || colors == 3 && adobe != Some(0);
            }
            0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF | 0xDA => return false,
            _ => {}
        }
        at += 2 + size.max(2);
    }
    false
}
