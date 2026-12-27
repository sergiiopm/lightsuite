//! What the window needs to know of a page beside its picture: letters with their boxes, links, fields and notes. And of
//! a whole file: sizes, bookmarks, what it allows.
//!
//! Places are in points of the page before any turn, `[left, bottom, right, top]`.

use crate::pdfium::{Closing, Float4, Ptr, Reader, Rect};
use crate::{limits, Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::ffi::{c_int, c_ulong, CStr};
use std::time::{Duration, Instant};

/// Texts that one value may have. A file can say that it has any length.
const LONG: c_ulong = 4 << 20;
const BOOKMARKS: usize = 50_000;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    /// Width and height of each page, with its own turn.
    pub sizes: Vec<[f32; 2]>,
    /// The name of each page, when any differs from its number.
    pub labels: Vec<String>,
    pub title: String,
    pub form: bool,
    /// A form of the other kind (XFA), of which only the old version is seen.
    pub xfa: bool,
    pub signatures: usize,
    pub may: May,
}

/// What whoever protected the file allows.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct May {
    pub print: bool,
    pub change: bool,
    pub copy: bool,
    pub note: bool,
    pub fill: bool,
    pub pages: bool,
}

impl Default for May {
    fn default() -> May {
        May { print: true, change: true, copy: true, note: true, fill: true, pages: true }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Facts {
    /// The part of the page that is seen.
    pub area: Rect,
    /// Its own turn, in degrees clockwise.
    pub turn: i32,
    /// One character for each letter. U+0002 is a hyphen at the end of a line.
    pub text: String,
    /// Four numbers for each letter, all zero for those that only separate.
    pub boxes: Vec<f32>,
    pub links: Vec<Link>,
    pub fields: Vec<FieldBox>,
    pub notes: Vec<NoteBox>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Link {
    pub rect: Rect,
    /// To a page of the same file, and the height on it.
    pub page: Option<usize>,
    pub y: Option<f32>,
    pub url: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FieldKind {
    Text,
    Check,
    Radio,
    Combo,
    List,
}

/// A box of a form. Buttons and places to sign are only drawn.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldBox {
    pub name: String,
    /// What it asks for, in words.
    pub hint: String,
    pub kind: FieldKind,
    pub rect: Rect,
    pub value: String,
    /// The value that this box of a check or radio button gives.
    pub on: String,
    pub checked: bool,
    pub options: Vec<String>,
    pub read_only: bool,
    pub required: bool,
    pub multiline: bool,
    pub password: bool,
    pub comb: bool,
    pub many: bool,
    pub free: bool,
    pub limit: Option<u32>,
    /// 0 when it adapts to the box.
    pub font: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NoteBox {
    /// Its place in the list of the page, by which it is removed.
    pub index: usize,
    /// The number of PDFium for its kind: 1 note, 9 highlight, 10 underline, 12 strike out, 15 ink...
    pub kind: i32,
    pub rect: Rect,
    pub rects: Vec<Rect>,
    pub color: [f32; 3],
    pub text: String,
    pub author: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Bookmark {
    pub title: String,
    pub level: usize,
    pub open: bool,
    pub page: Option<usize>,
    pub y: Option<f32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Found {
    pub page: usize,
    /// Letters of the page, from the first to the one after the last.
    pub from: usize,
    pub to: usize,
    pub rects: Vec<Rect>,
    /// The sentence around it.
    pub before: String,
    pub text: String,
    pub after: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Finding {
    pub hits: Vec<Found>,
    /// Where to go on. None at the end of the file.
    pub next: Option<usize>,
}

/// A picture of a page, or of a part of it.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Shot {
    pub page: usize,
    /// Degrees over its own turn.
    pub turn: i64,
    /// Pixels of the whole page, once turned.
    pub width: usize,
    /// Left, top, width and height in those pixels. All of it if it is empty.
    pub part: Option<[usize; 4]>,
    /// Notes that are not drawn.
    pub hidden: Vec<usize>,
    /// Only the page, without notes or fields.
    #[serde(default)]
    pub bare: bool,
}

fn rect([l, t, r, b]: Float4) -> Rect {
    let short = |n: f32| (n as f64 * 100.0).round() / 100.0;
    [short(l.min(r)), short(t.min(b)), short(l.max(r)), short(t.max(b))]
}

/// Asks for the length and then for the text, in UTF-16 with a zero at the end.
fn wide(mut ask: impl FnMut(*mut u16, c_ulong) -> c_ulong) -> String {
    let bytes = ask(std::ptr::null_mut(), 0).min(LONG);
    if bytes < 4 {
        return String::new();
    }
    let mut buffer = vec![0u16; bytes as usize / 2];
    ask(buffer.as_mut_ptr(), bytes);
    let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    String::from_utf16_lossy(&buffer[..end])
}

fn one(code: u32) -> char {
    char::from_u32(code).filter(|&c| c != '\0').unwrap_or('\u{FFFD}')
}

impl Reader<'_> {
    pub fn info(&self) -> Result<Info> {
        let api = self.api;
        let sizes = (0..self.pages).map(|p| self.size(p)).collect::<Result<_>>()?;
        let mut labels: Vec<String> =
            (0..self.pages).map(|p| wide(|b, n| unsafe { (api.FPDF_GetPageLabel)(self.handle, p as c_int, b, n) })).collect();
        if labels.iter().enumerate().all(|(n, l)| l.is_empty() || *l == (n + 1).to_string()) {
            labels.clear();
        }
        let (bits, form) = unsafe { ((api.FPDF_GetDocPermissions)(self.handle), (api.FPDF_GetFormType)(self.handle)) };
        let may = |bit: u32| bits & (1 << (bit - 1)) != 0;
        Ok(Info {
            sizes,
            labels,
            title: wide(|b, n| unsafe { (api.FPDF_GetMetaText)(self.handle, c"Title".as_ptr(), b, n) }),
            form: form > 0,
            xfa: form > 1,
            signatures: unsafe { (api.FPDF_GetSignatureCount)(self.handle) }.max(0) as usize,
            may: May { print: may(3), change: may(4), copy: may(5), note: may(6), fill: may(9) || may(6), pages: may(11) || may(4) },
        })
    }

    pub fn facts(&self, number: usize) -> Result<Facts> {
        let api = self.api;
        let (text, boxes) = self.letters(number)?;
        let page = self.page(number)?;
        let mut facts = Facts { text: text.into_iter().collect(), boxes, ..Facts::default() };
        // SAFETY: what comes from the page is used while it is open.
        unsafe {
            let mut area = Float4::default();
            (api.FPDF_GetPageBoundingBox)(page.1, &mut area);
            facts.area = rect(area);
            facts.turn = (api.FPDFPage_GetRotation)(page.1) * 90;
            let (mut at, mut link) = (0, std::ptr::null_mut());
            while facts.links.len() < limits::NOTES as usize && (api.FPDFLink_Enumerate)(page.1, &mut at, &mut link) != 0 {
                let mut place = Float4::default();
                if (api.FPDFLink_GetAnnotRect)(link, &mut place) == 0 {
                    continue;
                }
                let action = (api.FPDFLink_GetAction)(link);
                let mut dest = (api.FPDFLink_GetDest)(self.handle, link);
                let mut url = None;
                if !action.is_null() {
                    url = self.address(action);
                    if dest.is_null() {
                        dest = (api.FPDFAction_GetDest)(self.handle, action);
                    }
                }
                let (page, y) = self.lands(dest);
                if page.is_some() || url.is_some() {
                    facts.links.push(Link { rect: rect(place), page, y, url });
                }
            }
            for index in 0..(api.FPDFPage_GetAnnotCount)(page.1).min(limits::NOTES) {
                let note = (api.FPDFPage_GetAnnot)(page.1, index);
                if note.is_null() {
                    continue;
                }
                let note = Closing(api, note, api.FPDFPage_CloseAnnot);
                const HIDDEN: c_int = 2;
                const NO_VIEW: c_int = 32;
                if (api.FPDFAnnot_GetFlags)(note.1) & (HIDDEN | NO_VIEW) != 0 {
                    continue;
                }
                match (api.FPDFAnnot_GetSubtype)(note.1) {
                    20 => facts.fields.extend(self.field(note.1).map(|mut field| {
                        if matches!(field.kind, FieldKind::Check | FieldKind::Radio) {
                            (field.on, field.checked) = self.mark(number, index as usize);
                        }
                        field
                    })),
                    // Links are above, and a popup is the window of another note.
                    0 | 2 | 16 => {}
                    kind => facts.notes.push(self.note(note.1, index as usize, kind)),
                }
            }
        }
        Ok(facts)
    }

    fn letters(&self, page: usize) -> Result<(Vec<char>, Vec<f32>)> {
        let api = self.api;
        self.with_text(page, |text| unsafe {
            let count = (api.FPDFText_CountChars)(text).max(0);
            let (mut letters, mut boxes) = (Vec::with_capacity(count as usize), Vec::with_capacity(count as usize * 4));
            for n in 0..count {
                letters.push(one((api.FPDFText_GetUnicode)(text, n)));
                let mut place = Float4::default();
                if (api.FPDFText_IsGenerated)(text, n) == 1 || (api.FPDFText_GetLooseCharBox)(text, n, &mut place) == 0 {
                    place = Float4::default();
                }
                boxes.extend(rect(place).map(|n| n as f32));
            }
            (letters, boxes)
        })
    }

    unsafe fn address(&self, action: Ptr) -> Option<String> {
        const URI: c_ulong = 3;
        if (self.api.FPDFAction_GetType)(action) != URI {
            return None;
        }
        let long = (self.api.FPDFAction_GetURIPath)(self.handle, action, std::ptr::null_mut(), 0).min(1 << 16);
        let mut buffer = vec![0u8; long as usize];
        (self.api.FPDFAction_GetURIPath)(self.handle, action, buffer.as_mut_ptr(), long);
        buffer.pop();
        Some(String::from_utf8_lossy(&buffer).into_owned()).filter(|u| !u.is_empty())
    }

    unsafe fn lands(&self, dest: Ptr) -> (Option<usize>, Option<f32>) {
        if dest.is_null() {
            return (None, None);
        }
        let page = usize::try_from((self.api.FPDFDest_GetDestPageIndex)(self.handle, dest)).ok().filter(|p| *p < self.pages);
        let ([mut has_x, mut has_y, mut has_zoom], [mut x, mut y, mut zoom]) = ([0; 3], [0f32; 3]);
        (self.api.FPDFDest_GetLocationInPage)(dest, &mut has_x, &mut has_y, &mut has_zoom, &mut x, &mut y, &mut zoom);
        (page, (has_y != 0 && y.is_finite()).then_some(y))
    }

    unsafe fn said(&self, note: Ptr, key: &CStr) -> String {
        wide(|b, n| (self.api.FPDFAnnot_GetStringValue)(note, key.as_ptr(), b, n))
    }

    unsafe fn field(&self, note: Ptr) -> Option<FieldBox> {
        let (api, form) = (self.api, self.form);
        if form.is_null() {
            return None;
        }
        let kind = match (api.FPDFAnnot_GetFormFieldType)(form, note) {
            2 => FieldKind::Check,
            3 => FieldKind::Radio,
            4 => FieldKind::Combo,
            5 => FieldKind::List,
            6 => FieldKind::Text,
            _ => return None,
        };
        let mut place = Float4::default();
        let mut font = 0f32;
        let mut limit = 0f32;
        (api.FPDFAnnot_GetRect)(note, &mut place);
        (api.FPDFAnnot_GetFontSize)(form, note, &mut font);
        let flags = (api.FPDFAnnot_GetFormFieldFlags)(form, note);
        let has = |bit: u32| flags & (1 << (bit - 1)) != 0;
        let text = kind == FieldKind::Text;
        let limited = text && (api.FPDFAnnot_GetNumberValue)(note, c"MaxLen".as_ptr(), &mut limit) != 0 && limit > 0.0;
        let options = if matches!(kind, FieldKind::Combo | FieldKind::List) {
            (0..(api.FPDFAnnot_GetOptionCount)(form, note).clamp(0, 10_000))
                .map(|i| wide(|b, n| (api.FPDFAnnot_GetOptionLabel)(form, note, i, b, n)))
                .collect()
        } else {
            Vec::new()
        };
        Some(FieldBox {
            name: wide(|b, n| (api.FPDFAnnot_GetFormFieldName)(form, note, b, n)),
            hint: wide(|b, n| (api.FPDFAnnot_GetFormFieldAlternateName)(form, note, b, n)),
            kind,
            rect: rect(place),
            value: wide(|b, n| (api.FPDFAnnot_GetFormFieldValue)(form, note, b, n)),
            on: String::new(),
            checked: false,
            options,
            read_only: has(1),
            required: has(2),
            multiline: text && has(13),
            password: text && has(14),
            comb: text && limited && has(25),
            many: kind == FieldKind::List && has(22),
            free: kind == FieldKind::Combo && has(19),
            limit: limited.then_some(limit as u32),
            font,
        })
    }

    unsafe fn note(&self, note: Ptr, index: usize, kind: i32) -> NoteBox {
        let api = self.api;
        let mut place = Float4::default();
        (api.FPDFAnnot_GetRect)(note, &mut place);
        let rects = (0..(api.FPDFAnnot_CountAttachmentPoints)(note).min(10_000))
            .filter_map(|i| {
                let mut q = [0f32; 8];
                ((api.FPDFAnnot_GetAttachmentPoints)(note, i, &mut q) != 0).then(|| {
                    let (xs, ys) = ([q[0], q[2], q[4], q[6]], [q[1], q[3], q[5], q[7]]);
                    let least = |v: [f32; 4]| v.into_iter().fold(f32::MAX, f32::min);
                    let most = |v: [f32; 4]| v.into_iter().fold(f32::MIN, f32::max);
                    rect([least(xs), most(ys), most(xs), least(ys)])
                })
            })
            .collect();
        let [mut r, mut g, mut b, mut a] = [0u32; 4];
        (api.FPDFAnnot_GetColor)(note, 0, &mut r, &mut g, &mut b, &mut a);
        NoteBox {
            index,
            kind,
            rect: rect(place),
            rects,
            color: [r, g, b].map(|c| c as f32 / 255.0),
            text: self.said(note, c"Contents"),
            author: self.said(note, c"T"),
        }
    }

    /// Bookmarks in the order in which they are read, each with its level.
    pub fn outline(&self) -> Vec<Bookmark> {
        let api = self.api;
        let (mut out, mut seen) = (Vec::new(), HashSet::new());
        // SAFETY: bookmarks belong to the document.
        unsafe {
            let mut todo = vec![((api.FPDFBookmark_GetFirstChild)(self.handle, std::ptr::null_mut()), 0)];
            while let Some((mark, level)) = todo.pop() {
                if mark.is_null() || out.len() >= BOOKMARKS || !seen.insert(mark) {
                    continue;
                }
                let action = (api.FPDFBookmark_GetAction)(mark);
                let mut dest = (api.FPDFBookmark_GetDest)(self.handle, mark);
                if dest.is_null() && !action.is_null() {
                    dest = (api.FPDFAction_GetDest)(self.handle, action);
                }
                let (page, y) = self.lands(dest);
                let title = wide(|b, n| (api.FPDFBookmark_GetTitle)(mark, b, n));
                out.push(Bookmark { title: title.trim().into(), level, open: (api.FPDFBookmark_GetCount)(mark) >= 0, page, y });
                todo.push(((api.FPDFBookmark_GetNextSibling)(self.handle, mark), level));
                if level < limits::DEPTH {
                    todo.push(((api.FPDFBookmark_GetFirstChild)(self.handle, mark), level + 1));
                }
            }
        }
        out
    }

    /// Looks from a page on, for as long as `time`, so that whoever draws does not wait.
    pub fn search(&self, words: &str, from: usize, time: Duration) -> Finding {
        let began = Instant::now();
        let needle = fold(&words.chars().collect::<Vec<_>>()).0;
        let mut found = Finding::default();
        if needle.iter().all(|c| *c == ' ') {
            return found;
        }
        for page in from..self.pages {
            if page > from && (began.elapsed() > time || found.hits.len() > 2000) {
                found.next = Some(page);
                break;
            }
            // One that cannot be read has nothing to find.
            let Ok((letters, boxes)) = self.letters(page) else { continue };
            let (folded, places) = fold(&letters);
            let mut at = 0;
            while let Some(step) = folded[at..].windows(needle.len()).position(|w| w == needle) {
                let start = at + step;
                let (first, last) = (places[start], places[start + needle.len() - 1] + 1);
                let near = |range: std::ops::Range<usize>| -> String {
                    // Without the spaces beside the words, they would be read as one with those next to them.
                    let gap = |at: Option<&char>, yes: bool| if yes && at.is_some_and(|c| c.is_whitespace()) { " " } else { "" };
                    let part = &letters[range.clone()];
                    let (text, _) = tidy(part);
                    let text: String = text.into_iter().collect();
                    format!("{}{}{}", gap(part.first(), range.start == last), text.trim(), gap(part.last(), range.end == first))
                };
                found.hits.push(Found {
                    page,
                    from: first,
                    to: last,
                    rects: lines(&boxes, first, last),
                    before: near(first.saturating_sub(60)..first),
                    text: near(first..last),
                    after: near(last..(last + 60).min(letters.len())),
                });
                at = start + needle.len();
            }
        }
        found
    }

    /// Draws as blue, green, red and one unused, which is how a picture of Windows is written. Answers width and height.
    pub fn shoot(&self, shot: &Shot, pixels: &mut [u8]) -> Result<(usize, usize)> {
        let api = self.api;
        let mut size = self.size(shot.page)?;
        if shot.turn.rem_euclid(180) != 0 {
            size.reverse();
        }
        let width = shot.width.clamp(1, 60_000);
        let height = ((width as f64 * size[1] as f64 / (size[0] as f64).max(0.01)).round() as usize).clamp(1, 200_000);
        let [x, y, w, h] = shot.part.unwrap_or([0, 0, width, height]);
        let (w, h) = (w.min(width.saturating_sub(x)), h.min(height.saturating_sub(y)));
        if w == 0 || h == 0 || w.saturating_mul(h).saturating_mul(4) > pixels.len() {
            return Err(Error::Refused("a picture of that size".into()));
        }
        const BGRX: c_int = 3;
        let notes: c_int = if shot.bare { 0 } else { 0x01 };
        let page = self.page(shot.page)?;
        let (full_w, full_h, left, top) = (width as c_int, height as c_int, -(x as c_int), -(y as c_int));
        let turn = (shot.turn.rem_euclid(360) / 90) as c_int;
        // SAFETY: the bitmap borrows `pixels`, checked above, and is destroyed before it returns.
        unsafe {
            let mut hidden = Vec::new();
            for &index in &shot.hidden {
                let note = (api.FPDFPage_GetAnnot)(page.1, index as c_int);
                if !note.is_null() {
                    let flags = (api.FPDFAnnot_GetFlags)(note);
                    (api.FPDFAnnot_SetFlags)(note, flags | 2);
                    hidden.push((note, flags));
                }
            }
            let bitmap = (api.FPDFBitmap_CreateEx)(w as c_int, h as c_int, BGRX, pixels.as_mut_ptr().cast(), w as c_int * 4);
            let drawn = !bitmap.is_null();
            if drawn {
                (api.FPDFBitmap_FillRect)(bitmap, 0, 0, w as c_int, h as c_int, 0xFFFF_FFFF);
                (api.FPDF_RenderPageBitmap)(bitmap, page.1, left, top, full_w, full_h, turn, notes);
                if !self.form.is_null() && !shot.bare {
                    (api.FPDF_FFLDraw)(self.form, bitmap, page.1, left, top, full_w, full_h, turn, notes);
                }
                (api.FPDFBitmap_Destroy)(bitmap);
            }
            for (note, flags) in hidden {
                (api.FPDFAnnot_SetFlags)(note, flags);
                (api.FPDFPage_CloseAnnot)(note);
            }
            if !drawn {
                return Err(Error::Engine("no memory for the page".into()));
            }
        }
        Ok((w, h))
    }
}

/// Joins what the lines cut: a run of spaces or ends of line is one space, and a word divided by a hyphen is whole.
/// Each letter that stays goes with its place.
fn tidy(letters: &[char]) -> (Vec<char>, Vec<usize>) {
    let (mut out, mut places) = (Vec::with_capacity(letters.len()), Vec::with_capacity(letters.len()));
    let mut divided = false;
    for (n, &c) in letters.iter().enumerate() {
        match c {
            '\u{2}' | '\u{FFFE}' | '\u{AD}' => divided = true,
            c if c.is_whitespace() => {
                if !divided && out.last().is_some_and(|l| *l != ' ') {
                    out.push(' ');
                    places.push(n);
                }
            }
            c => {
                divided = false;
                out.push(c);
                places.push(n);
            }
        }
    }
    (out, places)
}

/// The same without case or accents, to compare.
fn fold(letters: &[char]) -> (Vec<char>, Vec<usize>) {
    let (text, at) = tidy(letters);
    let (mut out, mut places) = (Vec::with_capacity(text.len()), Vec::with_capacity(text.len()));
    for (c, n) in text.into_iter().zip(at) {
        let mut put = |c: char| {
            out.push(c);
            places.push(n);
        };
        match c {
            '\u{FB00}' => "ff".chars().for_each(put),
            '\u{FB01}' => "fi".chars().for_each(put),
            '\u{FB02}' => "fl".chars().for_each(put),
            '\u{FB03}' => "ffi".chars().for_each(put),
            '\u{FB04}' => "ffl".chars().for_each(put),
            '\u{300}'..='\u{36F}' => {}
            '\u{2018}' | '\u{2019}' => put('\''),
            '\u{201C}' | '\u{201D}' => put('"'),
            c => c.to_lowercase().map(plain).for_each(put),
        }
    }
    (out, places)
}

fn plain(c: char) -> char {
    match c {
        'à'..='å' | 'ā' | 'ă' | 'ą' => 'a',
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => 'c',
        'ď' => 'd',
        'è'..='ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => 'e',
        'ĝ' | 'ğ' | 'ġ' | 'ģ' => 'g',
        'ì'..='ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' => 'i',
        'ĺ' | 'ļ' | 'ľ' => 'l',
        'ñ' | 'ń' | 'ņ' | 'ň' => 'n',
        'ò'..='ö' | 'ō' | 'ŏ' | 'ő' => 'o',
        'ŕ' | 'ŗ' | 'ř' => 'r',
        'ś' | 'ŝ' | 'ş' | 'š' | 'ș' => 's',
        'ţ' | 'ť' | 'ț' => 't',
        'ù'..='ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => 'u',
        'ý' | 'ÿ' => 'y',
        'ź' | 'ż' | 'ž' => 'z',
        c => c,
    }
}

/// One box for each line of a range of letters.
pub fn lines(boxes: &[f32], from: usize, to: usize) -> Vec<Rect> {
    let mut out: Vec<Rect> = Vec::new();
    for b in boxes.as_chunks::<4>().0.iter().take(to).skip(from) {
        let [l, b, r, t] = b.map(f64::from);
        if r <= l || t <= b {
            continue;
        }
        match out.last_mut() {
            Some(last) if t.min(last[3]) - b.max(last[1]) > 0.5 * (t - b).min(last[3] - last[1]) && l > last[0] - 1.0 && l < last[2] + 3.0 * (t - b) => {
                *last = [last[0].min(l), last[1].min(b), last[2].max(r), last[3].max(t)];
            }
            _ => out.push([l, b, r, t]),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_are_found_without_accents_case_or_cuts() {
        let letters: Vec<char> = "El plá\u{2}\r\nzo  de\r\ntrámite ﬁn".chars().collect();
        let (text, places) = fold(&letters);
        assert_eq!(text.iter().collect::<String>(), "el plazo de tramite fin");
        assert_eq!(letters[places[6]], 'z');
        assert_eq!(text.len(), places.len());
    }

    #[test]
    fn a_range_has_one_box_for_each_line() {
        let boxes = [10., 10., 15., 20., 15., 10., 20., 20., 0., 0., 0., 0., 10., 0., 15., 9.];
        assert_eq!(lines(&boxes, 0, 4), [[10., 10., 20., 20.], [10., 0., 15., 9.]]);
    }
}
