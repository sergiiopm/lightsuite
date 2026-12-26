//! Makes a file smaller by working on its pictures. Text, links, forms and structure are not
//! touched: their objects are the same before and after, only packed tighter.
//!
//! Three kinds of picture, three treatments:
//! - photographs and scans in color or gray: fewer pixels and JPEG;
//! - black and white scans: fewer pixels and JBIG2 without loss. The mode of JBIG2 that reuses
//!   similar letters is not used, because it has swapped digits in the past;
//! - drawings with few colors: left alone, JPEG would smear their edges.

use crate::object::{array, get, is_name, key, open, sub, write, Right};
use crate::unpack::{page_content, unpack, whole};
use crate::{limits, Outcome, Result};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Level {
    /// Points per inch a photograph keeps at the largest size it is shown. None leaves the pictures.
    pub photo: Option<f64>,
    /// The same for a picture that fills its page. It is usually a scan, and its small print needs more.
    pub page: f64,
    pub quality: u8,
    /// The same for black and white.
    pub scan: f64,
}

const fn level(photo: f64, page: f64, quality: u8, scan: f64) -> Level {
    Level { photo: Some(photo), page, quality, scan }
}

/// Only packs the file tighter. No picture changes.
pub const LOSSLESS: Level = Level { photo: None, page: f64::MAX, quality: 100, scan: f64::MAX };
pub const LIGHT: Level = level(200.0, 200.0, 85, 400.0);
/// At 150 a printed 6 of five points looks like an 8, so a scan of a page keeps 200.
pub const MEDIUM: Level = level(150.0, 200.0, 75, 300.0);
/// Black and white stays at 300: at 200 a small 6 already looks like an 8.
pub const STRONG: Level = level(100.0, 100.0, 60, 300.0);

/// Steps for a target size, from the least to the most damage.
const LADDER: [Level; 9] = [
    LOSSLESS,
    level(300.0, 300.0, 90, 600.0),
    LIGHT,
    level(175.0, 200.0, 80, 400.0),
    MEDIUM,
    level(125.0, 150.0, 65, 300.0),
    STRONG,
    level(85.0, 85.0, 45, 200.0),
    level(72.0, 72.0, 30, 150.0),
];

pub struct Reduced {
    pub outcome: Outcome,
    pub level: Level,
    /// False when not even the last step reaches the size asked for.
    pub reached: bool,
}

pub fn reduce(bytes: &[u8], password: Option<&str>, level: Level) -> Result<Outcome> {
    let file = open(bytes, password)?;
    file.allows(Right::Content)?;
    let doc = file.doc;
    let sizes = shown_sizes(&doc);
    run(bytes, doc, &sizes, level)
}

/// The least damage that fits in `target` bytes, found by halves: each step is smaller than the last.
pub fn reduce_to(bytes: &[u8], password: Option<&str>, target: usize) -> Result<Reduced> {
    if bytes.len() <= target {
        return Ok(Reduced { outcome: Outcome { bytes: bytes.to_vec(), lost: Vec::new() }, level: LOSSLESS, reached: true });
    }
    let file = open(bytes, password)?;
    file.allows(Right::Content)?;
    let doc = file.doc;
    let sizes = shown_sizes(&doc);
    let (mut low, mut high, mut best) = (0, LADDER.len(), None);
    while low < high {
        let step = (low + high) / 2;
        let outcome = run(bytes, doc.clone(), &sizes, LADDER[step])?;
        if outcome.bytes.len() <= target {
            best = Some(Reduced { outcome, level: LADDER[step], reached: true });
            high = step;
        } else {
            if step == LADDER.len() - 1 {
                best = Some(Reduced { outcome, level: LADDER[step], reached: false });
            }
            low = step + 1;
        }
    }
    Ok(best.expect("the last step is always tried when no other fits"))
}

fn run(original: &[u8], mut doc: Document, sizes: &HashMap<ObjectId, Shown>, level: Level) -> Result<Outcome> {
    let mut lost = Vec::new();
    let signatures = crate::object::signatures(&doc);
    if signatures > 0 {
        lost.push(format!("validity of {signatures} digital signatures: the whole file is written again"));
    }
    if level.photo.is_some() {
        pictures(&mut doc, sizes, level, &mut lost);
        let mut private = 0;
        for object in doc.objects.values_mut() {
            if let Object::Dictionary(d) = object {
                private += usize::from(d.remove(b"PieceInfo").is_some()) + usize::from(d.remove(b"Thumb").is_some());
            }
        }
        if private > 0 {
            lost.push(format!("{private} thumbnails or private data of the program that made the file"));
        }
    }
    for object in doc.objects.values_mut() {
        if let Object::Stream(s) = object {
            pack(s);
        }
    }
    doc.prune_objects();
    let bytes = write(&mut doc)?;
    // The original wins when nothing is gained.
    if bytes.len() >= original.len() {
        return Ok(Outcome { bytes: original.to_vec(), lost: Vec::new() });
    }
    Ok(Outcome { bytes, lost })
}

/// Packs what is not packed, and packs again what was packed badly. The content is the same, and what cannot be read to its
/// end stays as it came.
fn pack(s: &mut Stream) {
    // Its content is in another file, or a short name of another key says how it is packed. Neither is touched.
    if s.dict.has(b"F") {
        return;
    }
    let plain = match s.filters() {
        Ok(f) if f.is_empty() => s.content.clone(),
        Err(_) if !s.dict.has(b"Filter") => s.content.clone(),
        Ok(f) if f == [b"FlateDecode"] && !s.dict.has(b"DecodeParms") && !s.dict.has(b"DP") => match whole(s, limits::STREAM / 8) {
            Some(plain) => plain,
            None => return,
        },
        _ => return,
    };
    if is_name_direct(&s.dict, b"Type", b"Metadata") {
        return;
    }
    let packed = deflate(&plain);
    if packed.len() < s.content.len() {
        s.dict.set("Filter", "FlateDecode");
        // Some streams without a filter carry the settings of one. Until now they said nothing.
        s.dict.remove(b"DecodeParms");
        s.dict.remove(b"DP");
        s.dict.remove(b"DL");
        s.set_content(packed);
    }
}

fn is_name_direct(d: &Dictionary, name: &[u8], value: &[u8]) -> bool {
    d.get(name).and_then(Object::as_name).is_ok_and(|n| n == value)
}

pub(crate) fn deflate(plain: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
    encoder.write_all(plain).and_then(|()| encoder.finish()).expect("writing to memory does not fail")
}

// ---------------------------------------------------------------- pictures

enum Samples {
    /// One or three bytes per pixel.
    Color { channels: usize, data: Vec<u8> },
    /// One byte per pixel, 0 or 1, as the file means them.
    Bits(Vec<u8>),
}

struct Picture {
    samples: Samples,
    /// The color space changes when a palette is resolved.
    space: Option<Object>,
}

enum Made {
    New(Stream),
    /// Kept as it was, with the reason when it is worth saying.
    Same(Option<&'static str>),
}

fn pictures(doc: &mut Document, sizes: &HashMap<ObjectId, Shown>, level: Level, lost: &mut Vec<String>) {
    let masks: HashSet<ObjectId> =
        doc.objects.values().filter_map(|o| o.as_stream().ok()?.dict.get(b"SMask").ok()?.as_reference().ok()).collect();
    let jobs: Vec<ObjectId> = doc
        .objects
        .iter()
        .filter(|(id, o)| !masks.contains(id) && o.as_stream().is_ok_and(|s| is_name(doc, &s.dict, b"Subtype", b"Image")))
        .map(|(id, _)| *id)
        .collect();
    let (next, done) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    let (shared, room) = (&*doc, Room { left: Mutex::new(limits::PICTURES), freed: Condvar::new() });
    std::thread::scope(|scope| {
        for _ in 0..std::thread::available_parallelism().map_or(2, |n| n.get().min(6)).min(jobs.len()) {
            scope.spawn(|| {
                while let Some(&id) = jobs.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let stream = shared.get_object(id).and_then(Object::as_stream).expect("listed above");
                    let Some(cost) = cost(shared, stream) else {
                        done.lock().unwrap().push((id, Made::Same(Some("too large to open safely"))));
                        continue;
                    };
                    room.take(cost);
                    let made =
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| picture(shared, stream, sizes.get(&id).copied(), level)));
                    room.give(cost);
                    done.lock().unwrap().push((id, made.unwrap_or(Made::Same(Some("could not be read")))));
                }
            });
        }
    });
    let (mut smaller, mut pixels, mut kept) = (0, 0, HashMap::<&str, usize>::new());
    for (id, result) in done.into_inner().unwrap() {
        match result {
            Made::New(new) => {
                let old = doc.get_object(id).and_then(Object::as_stream).expect("listed above");
                pixels += usize::from(old.dict.get(b"Width").ok() != new.dict.get(b"Width").ok());
                smaller += 1;
                doc.objects.insert(id, new.into());
            }
            Made::Same(Some(why)) => *kept.entry(why).or_default() += 1,
            Made::Same(None) => {}
        }
    }
    if smaller > 0 {
        lost.push(format!("detail of {smaller} of {} pictures, {pixels} of them with fewer pixels", jobs.len()));
    }
    let mut kept: Vec<_> = kept.into_iter().collect();
    kept.sort();
    for (why, count) in kept {
        lost.push(format!("nothing in {count} pictures, left as they were: {why}"));
    }
}

/// Memory that all the pictures share. Each one waits until its part is free.
struct Room {
    left: Mutex<usize>,
    freed: Condvar,
}

impl Room {
    fn take(&self, bytes: usize) {
        let mut left = self.freed.wait_while(self.left.lock().unwrap(), |left| *left < bytes).unwrap();
        *left -= bytes;
    }

    fn give(&self, bytes: usize) {
        *self.left.lock().unwrap() += bytes;
        self.freed.notify_all();
    }
}

/// What a picture takes while it is worked on: its pixels, one byte for each color, and a copy. None is too much.
fn cost(doc: &Document, stream: &Stream) -> Option<usize> {
    let side = |name: &[u8]| key(doc, &stream.dict, name).as_i64().ok().and_then(|v| usize::try_from(v).ok()).unwrap_or(0);
    let one = is_true(doc, &stream.dict, b"ImageMask") || side(b"BitsPerComponent") == 1;
    let pixels = side(b"Width").checked_mul(side(b"Height"))?;
    pixels.checked_mul(if one { 2 } else { 6 }).map(|b| b + stream.content.len()).filter(|b| *b <= limits::PICTURES)
}

/// Pixels of an icon. As JPEG it would lose more than the bytes it saves.
const SMALL: usize = 64 * 64;

fn picture(doc: &Document, stream: &Stream, shown: Option<Shown>, level: Level) -> Made {
    let d = &stream.dict;
    let side = |name: &[u8]| key(doc, d, name).as_i64().ok().filter(|v| (1..=100_000).contains(v)).map(|v| v as usize);
    let (Some(width), Some(height)) = (side(b"Width"), side(b"Height")) else { return Made::Same(Some("no size")) };
    if width * height <= SMALL || d.has(b"F") {
        return Made::Same(None);
    }
    if (width * height) as u64 > limits::PICTURE {
        return Made::Same(Some("too large to open safely"));
    }
    if matches!(key(doc, d, b"Mask"), Object::Array(_)) {
        return Made::Same(Some("transparent by color, which JPEG would break"));
    }
    let usual =
        array(doc, d, b"Decode").chunks(2).all(|p| number(doc, &p[0]) == Some(0.0) && p.get(1).and_then(|b| number(doc, b)) == Some(1.0));
    let picture = match read(doc, stream, width, height) {
        Ok(p) => p,
        Err(why) => return Made::Same(why),
    };
    if !usual && !matches!(picture.samples, Samples::Bits(_)) {
        return Made::Same(Some("unusual color range"));
    }
    // Without a known size on the page the pixels stay: it may be shown larger than it seems.
    let bits = matches!(picture.samples, Samples::Bits(_));
    let full = shown.is_some_and(|s| s.fills);
    let wanted = if bits { level.scan } else { level.photo.map_or(f64::MAX, |photo| if full { level.page } else { photo }) };
    // Each direction on its own: a fax has twice as many dots across as down, and those down are all needed.
    let fewer = |pixels: usize, points: f64| {
        let density = pixels as f64 / points * 72.0;
        if density > wanted * 1.2 {
            ((pixels as f64 * wanted / density).round() as usize).max(1)
        } else {
            pixels
        }
    };
    let (w, h) = shown.map_or((width, height), |s| (fewer(width, s.points[0]), fewer(height, s.points[1])));
    let smaller = (w, h) != (width, height);

    let mut size = (w, h);
    let (filter, params, content) = match &picture.samples {
        Samples::Bits(bits) => {
            // A gray made of dots would become a stain, so those keep all their pixels.
            let fewer = if smaller { shrink_bits(bits, width, height, w, h, black(doc, d)) } else { None };
            let (bits, w, h) = fewer.map_or_else(|| (bits.clone(), width, height), |bits| (bits, w, h));
            size = (w, h);
            match jbig2(&bits, w, h) {
                Some(data) => ("JBIG2Decode", None::<Object>, data),
                None => return Made::Same(Some("the black and white encoder failed its own check")),
            }
        }
        Samples::Color { channels, data } => {
            if few_colors(data, *channels) {
                return Made::Same(Some("drawings with few colors, which JPEG would smear"));
            }
            let data = if smaller { shrink(data, *channels, width, height, w, h) } else { data.clone() };
            match jpeg(&data, w, h, *channels, level.quality) {
                Some(data) => ("DCTDecode", None, data),
                None => return Made::Same(Some("too large for JPEG")),
            }
        }
    };
    // A second JPEG always costs quality, so it has to be worth it.
    if content.len() * 10 > stream.content.len() * 9 {
        return Made::Same(None);
    }
    let mut dict = d.clone();
    dict.remove(b"DecodeParms");
    dict.remove(b"DP");
    dict.remove(b"DL");
    dict.set("Filter", filter);
    dict.set("Width", size.0 as i64);
    dict.set("Height", size.1 as i64);
    if let Some(params) = params {
        dict.set("DecodeParms", params);
    }
    if !bits {
        dict.set("BitsPerComponent", 8);
        if let Some(space) = picture.space {
            dict.set("ColorSpace", space);
        }
    }
    let mut new = Stream::new(dict, content);
    new.allows_compression = false;
    Made::New(new)
}

/// Any value of a list can be an object of its own.
fn number(doc: &Document, value: &Object) -> Option<f64> {
    get(doc, value).as_float_f64().ok()
}

/// Which sample value is ink: 0, unless the file turns the colors around.
fn black(doc: &Document, d: &Dictionary) -> u8 {
    u8::from(array(doc, d, b"Decode").first().is_some_and(|v| number(doc, v) == Some(1.0)))
}

type Read<T> = std::result::Result<T, Option<&'static str>>;

fn read(doc: &Document, stream: &Stream, width: usize, height: usize) -> Read<Picture> {
    let d = &stream.dict;
    let filters: Vec<Vec<u8>> = stream.filters().map(|f| f.iter().map(|n| n.to_vec()).collect()).unwrap_or_default();
    let last = filters.last().map_or(&b""[..], Vec::as_slice);
    let params = match key(doc, d, b"DecodeParms") {
        Object::Array(a) => a.last().and_then(|p| crate::object::dict(doc, p)),
        Object::Dictionary(p) => Some(p),
        _ => None,
    };
    let image_filter = matches!(last, b"DCTDecode" | b"DCT" | b"JPXDecode" | b"CCITTFaxDecode" | b"CCF" | b"JBIG2Decode");
    if image_filter && filters.len() > 1 {
        return Err(Some("packed twice"));
    }
    let bad = Err(Some("could not be read"));
    // More or less data than the size asks for means that it was not understood.
    let other = Err(Some("their data and their size do not agree"));
    let picture = |samples, space| Ok(Picture { samples, space });
    match last {
        b"DCTDecode" | b"DCT" => {
            use zune_jpeg::zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};
            let mut decoder = zune_jpeg::JpegDecoder::new(ZCursor::new(&stream.content));
            if decoder.decode_headers().is_err() {
                return bad;
            }
            let Some(info) = decoder.info() else { return bad };
            let (out, channels) = match info.components {
                1 => (ColorSpace::Luma, 1),
                3 => (ColorSpace::RGB, 3),
                _ => return Err(Some("printing colors (CMYK)")),
            };
            if (info.width as usize, info.height as usize) != (width, height) {
                return bad;
            }
            // Its colors may mean something else than gray or RGB: a palette, or an ink.
            if self::channels(doc, d.get(b"ColorSpace").unwrap_or(&Object::Null)) != Some(channels) {
                return Err(Some("special colors"));
            }
            let turned = decoder.input_colorspace() == Some(ColorSpace::YCbCr);
            let asked = params.and_then(|p| key(doc, p, b"ColorTransform").as_i64().ok());
            if channels == 3 && asked.is_some_and(|asked| (asked != 0) != turned) {
                return Err(Some("colors kept in an unusual way"));
            }
            decoder.set_options(DecoderOptions::default().jpeg_set_out_colorspace(out));
            match decoder.decode() {
                Ok(data) if data.len() == width * height * channels => picture(Samples::Color { channels, data }, None),
                _ => bad,
            }
        }
        b"JPXDecode" => {
            use hayro_jpeg2000::{ColorSpace, DecodeSettings, DecoderContext, Image};
            if moved(&stream.content) {
                return Err(Some("JPEG 2000 that does not start at its corner"));
            }
            let Ok(image) = Image::new(&stream.content, &DecodeSettings::default()) else { return bad };
            let channels = match image.color_space() {
                ColorSpace::Gray => 1,
                ColorSpace::RGB => 3,
                _ => return Err(Some("printing colors (CMYK)")),
            };
            if image.has_alpha() || (image.width() as usize, image.height() as usize) != (width, height) {
                return Err(Some("JPEG 2000 with transparency"));
            }
            let mut context = DecoderContext::default();
            let Some(data) = image.decode(&mut context).ok().and_then(|i| i.data_u8().ok()) else { return bad };
            let space = if d.has(b"ColorSpace") { None } else { Some(if channels == 1 { "DeviceGray" } else { "DeviceRGB" }.into()) };
            picture(Samples::Color { channels, data }, space)
        }
        b"CCITTFaxDecode" | b"CCF" => {
            struct Rows {
                bits: Vec<u8>,
                width: usize,
                limit: usize,
                white: u8,
            }
            impl hayro_ccitt::Decoder for Rows {
                fn push_row(&mut self, changes: &[u32]) {
                    if self.bits.len() >= self.limit {
                        return;
                    }
                    let (start, mut color, mut at) = (self.bits.len(), self.white, 0);
                    for &change in changes {
                        let to = (change as usize).min(self.width);
                        self.bits.resize(start + to.max(at), color);
                        (at, color) = (to.max(at), 1 - color);
                    }
                    self.bits.resize(start + self.width, color);
                }
            }
            let empty = Dictionary::new();
            let p = params.unwrap_or(&empty);
            let flag = |name: &[u8], default| key(doc, p, name).as_bool().unwrap_or(default);
            let k = key(doc, p, b"K").as_i64().unwrap_or(0);
            let columns = key(doc, p, b"Columns").as_i64().unwrap_or(1728) as usize;
            if columns != width {
                return bad;
            }
            let settings = hayro_ccitt::DecodeSettings {
                columns: columns as u32,
                rows: height as u32,
                end_of_block: flag(b"EndOfBlock", true),
                end_of_line: flag(b"EndOfLine", false),
                rows_are_byte_aligned: flag(b"EncodedByteAlign", false),
                encoding: match k {
                    ..0 => hayro_ccitt::EncodingMode::Group4,
                    0 => hayro_ccitt::EncodingMode::Group3_1D,
                    _ => hayro_ccitt::EncodingMode::Group3_2D,
                },
                strict: false,
                cancel: None,
            };
            let white = u8::from(!flag(b"BlackIs1", false));
            let mut rows = Rows { bits: Vec::with_capacity(width * height), width, limit: width * height, white };
            if hayro_ccitt::decode(&stream.content, &mut rows, &settings).is_err() || rows.bits.len() < width * height {
                return bad;
            }
            picture(Samples::Bits(rows.bits), None)
        }
        b"JBIG2Decode" => {
            let settings = hayro_jbig2::DecodeSettings::default();
            let globals = params.and_then(|p| match key(doc, p, b"JBIG2Globals") {
                Object::Stream(s) => Some(whole(s, 64 << 20)),
                _ => None,
            });
            // Without all of it the letters would be others.
            let globals = match globals {
                Some(None) => return bad,
                other => other.flatten(),
            };
            match unjbig2(&stream.content, globals.as_deref(), &settings) {
                Some((w, h, bits)) if (w, h) == (width, height) => picture(Samples::Bits(bits), None),
                _ => bad,
            }
        }
        b"" | b"FlateDecode" | b"Fl" | b"LZWDecode" | b"LZW" | b"RunLengthDecode" | b"RL" | b"ASCII85Decode" | b"A85"
        | b"ASCIIHexDecode" | b"AHx" => {
            let depth = if is_true(doc, d, b"ImageMask") { 1 } else { key(doc, d, b"BitsPerComponent").as_i64().unwrap_or(8) };
            let data = match unpack(stream, limits::STREAM * 3) {
                Ok(data) if data.whole => data.bytes,
                Ok(_) => return bad,
                Err(_) => return Err(Some("too large to open safely")),
            };
            let space = get(doc, d.get(b"ColorSpace").unwrap_or(&Object::Null));
            if depth == 1 {
                if !is_true(doc, d, b"ImageMask") && channels(doc, space) != Some(1) {
                    return Err(None);
                }
                let row = width.div_ceil(8);
                if data.len() != row * height {
                    return other;
                }
                let bits = (0..height)
                    .flat_map(|y| (0..width).map(move |x| (y, x)))
                    .map(|(y, x)| data[y * row + x / 8] >> (7 - x % 8) & 1)
                    .collect();
                return picture(Samples::Bits(bits), None);
            }
            if depth != 8 {
                return Err(Some("unusual depth of color"));
            }
            if let Some((base, count, table)) = palette(doc, space) {
                if data.len() != width * height || count == 0 {
                    return other;
                }
                let color = |i: u8| {
                    let at = i as usize * count;
                    table.get(at..at + count).map_or_else(|| vec![0; count], <[u8]>::to_vec)
                };
                let colors: Vec<Vec<u8>> = (0..=255).map(color).collect();
                let data = data.iter().flat_map(|&i| colors[i as usize].iter().copied()).collect();
                return picture(Samples::Color { channels: count, data }, Some(base));
            }
            match channels(doc, space) {
                Some(n @ (1 | 3)) if data.len() == width * height * n => picture(Samples::Color { channels: n, data }, None),
                Some(1 | 3) => other,
                Some(4) => Err(Some("printing colors (CMYK)")),
                _ => Err(Some("special colors")),
            }
        }
        _ => Err(Some("unknown kind")),
    }
}

/// Whether a JPEG 2000 has its corner in another place, or some color with fewer pixels than others. The decoder moves
/// those by a row or two.
fn moved(data: &[u8]) -> bool {
    let Some(at) = crate::object::find(data, &[0xFF, 0x4F, 0xFF, 0x51]) else { return true };
    let Some(size) = data.get(at + 4..at + 42) else { return true };
    let corner = |from: usize| size[from..from + 8].iter().any(|&b| b != 0);
    let colors = usize::from(u16::from_be_bytes([size[36], size[37]]));
    let Some(each) = data.get(at + 42..at + 42 + colors * 3) else { return true };
    corner(12) || corner(28) || each.chunks(3).any(|c| c[1..] != [1, 1])
}

fn is_true(doc: &Document, d: &Dictionary, name: &[u8]) -> bool {
    key(doc, d, name).as_bool().unwrap_or(false)
}

fn channels(doc: &Document, space: &Object) -> Option<usize> {
    match get(doc, space) {
        Object::Name(n) => match n.as_slice() {
            b"DeviceGray" | b"G" | b"CalGray" => Some(1),
            b"DeviceRGB" | b"RGB" => Some(3),
            b"DeviceCMYK" | b"CMYK" => Some(4),
            _ => None,
        },
        Object::Array(a) => match get(doc, a.first()?).as_name().ok()? {
            b"ICCBased" => match get(doc, a.get(1)?) {
                Object::Stream(s) => key(doc, &s.dict, b"N").as_i64().ok().map(|n| n as usize),
                _ => None,
            },
            b"CalGray" => Some(1),
            b"CalRGB" => Some(3),
            _ if a.len() == 1 => channels(doc, &a[0]),
            _ => None,
        },
        _ => None,
    }
}

/// Base color space, its channels and the colors, when the picture uses a palette of gray or RGB.
fn palette(doc: &Document, space: &Object) -> Option<(Object, usize, Vec<u8>)> {
    let a = space.as_array().ok()?;
    if !matches!(get(doc, a.first()?).as_name().ok()?, b"Indexed" | b"I") {
        return None;
    }
    let count = channels(doc, a.get(1)?).filter(|n| matches!(n, 1 | 3))?;
    let table = match get(doc, a.get(3)?) {
        Object::String(s, _) => s.clone(),
        Object::Stream(s) => whole(s, 1 << 20)?,
        _ => return None,
    };
    Some((a[1].clone(), count, table))
}

/// Screenshots, charts and logos: at most 256 colors in a sample of the picture.
fn few_colors(data: &[u8], channels: usize) -> bool {
    if channels == 1 {
        // Any gray has 256 values at most, so what counts is how many the picture really uses.
        let mut used = [false; 256];
        data.iter().for_each(|&v| used[v as usize] = true);
        return used.iter().filter(|u| **u).count() <= 32;
    }
    let step = (data.len() / channels / 200_000).max(1);
    let mut colors = HashSet::new();
    data.chunks_exact(channels).step_by(step).all(|p| {
        colors.insert([p[0], p[1], p[2]]);
        colors.len() <= 256
    })
}

/// Average of the area each new pixel covers.
fn shrink(data: &[u8], channels: usize, w: usize, h: usize, nw: usize, nh: usize) -> Vec<u8> {
    let spans = |from: usize, to: usize| -> Vec<Vec<(usize, f32)>> {
        let ratio = from as f64 / to as f64;
        (0..to)
            .map(|i| {
                let (start, end) = (i as f64 * ratio, ((i + 1) as f64 * ratio).min(from as f64));
                let weight = |p: usize| ((p as f64 + 1.0).min(end) - (p as f64).max(start)) / (end - start);
                (start as usize..(end.ceil() as usize).min(from)).map(|p| (p, weight(p) as f32)).filter(|(_, w)| *w > 0.0).collect()
            })
            .collect()
    };
    let (columns, rows) = (spans(w, nw), spans(h, nh));
    let mut out = vec![0u8; nw * nh * channels];
    let mut line = vec![0f32; w * channels];
    for (y, row) in rows.iter().enumerate() {
        line.fill(0.0);
        for &(from, weight) in row {
            for (sum, &v) in line.iter_mut().zip(&data[from * w * channels..]) {
                *sum += v as f32 * weight;
            }
        }
        for (x, column) in columns.iter().enumerate() {
            for c in 0..channels {
                let sum: f32 = column.iter().map(|&(from, weight)| line[from * channels + c] * weight).sum();
                out[(y * nw + x) * channels + c] = (sum + 0.5) as u8;
            }
        }
    }
    out
}

/// A new pixel is ink when ink covers four tenths of it, a bit less than half, so thin strokes stay. None when that makes
/// parts of the picture much darker or lighter: there the gray was made of dots.
fn shrink_bits(bits: &[u8], w: usize, h: usize, nw: usize, nh: usize, black: u8) -> Option<Vec<u8>> {
    const SIDE: usize = 16;
    let ink: Vec<u8> = bits.iter().map(|&b| if b == black { 255 } else { 0 }).collect();
    let gray = shrink(&ink, 1, w, h, nw, nh);
    let inked = |v: u8| v >= 102;
    // The cover of each square before and after, in ink of 255.
    let across = nw.div_ceil(SIDE);
    let mut squares = vec![(0u32, 0u32); across * nh.div_ceil(SIDE)];
    for (i, &v) in gray.iter().enumerate() {
        let square = &mut squares[i / nw / SIDE * across + i % nw / SIDE];
        square.0 += u32::from(v);
        square.1 += if inked(v) { 255 } else { 0 };
    }
    let whole = (SIDE * SIDE * 255) as u32;
    let used = squares.iter().filter(|s| s.0 > whole / 50).count();
    let stained = squares.iter().filter(|s| s.0.abs_diff(s.1) > whole / 5).count();
    (stained * 200 < used.max(400)).then(|| gray.into_iter().map(|v| if inked(v) { black } else { 1 - black }).collect())
}

fn jpeg(data: &[u8], w: usize, h: usize, channels: usize, quality: u8) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = jpeg_encoder::Encoder::new(&mut out, quality);
    encoder.set_progressive(true);
    encoder.set_optimized_huffman_tables(true);
    if quality < 90 {
        encoder.set_sampling_factor(jpeg_encoder::SamplingFactor::F_2_2);
    }
    let color = if channels == 1 { jpeg_encoder::ColorType::Luma } else { jpeg_encoder::ColorType::Rgb };
    encoder.encode(data, w.try_into().ok()?, h.try_into().ok()?, color).ok()?;
    Some(out)
}

/// JBIG2 without loss. In a PDF its 1 means black, which the filter gives back as 0. What the encoder
/// wrote is read again with a decoder of other authors, and must be the same bit by bit.
fn jbig2(bits: &[u8], w: usize, h: usize) -> Option<Vec<u8>> {
    let pixels: Vec<u8> = bits.iter().map(|b| 1 - b).collect();
    let made = crate::jbig2::encode(&pixels, w, h)?;
    let (rw, rh, again) = unjbig2(&made, None, &hayro_jbig2::DecodeSettings::default())?;
    ((rw, rh) == (w, h) && again == bits).then_some(made)
}

fn unjbig2(data: &[u8], globals: Option<&[u8]>, settings: &hayro_jbig2::DecodeSettings) -> Option<(usize, usize, Vec<u8>)> {
    let globals = globals.map(|g| hayro_jbig2::Globals::new(g, settings)).transpose().ok()?;
    let page = hayro_jbig2::Page::new_embedded(data, globals.as_ref(), settings).ok()?;
    if page.width() as u64 * page.height() as u64 > limits::PICTURE {
        return None;
    }
    let bitmap = page.decode().ok()?;
    let bits = bitmap.data_u8().ok()?.into_iter().map(|v| u8::from(v > 127)).collect();
    Some((bitmap.width() as usize, bitmap.height() as usize, bits))
}

// ---------------------------------------------------------------- how large each picture is shown

/// Where a picture is shown largest, in points, and whether it fills a page there.
#[derive(Clone, Copy)]
struct Shown {
    points: [f64; 2],
    fills: bool,
}

/// How large each picture is shown, reading what pages draw.
fn shown_sizes(doc: &Document) -> HashMap<ObjectId, Shown> {
    let mut walk = Sizes { doc, sizes: HashMap::new(), steps: 0, area: f64::MAX };
    for page in doc.get_pages().into_values() {
        let unit = doc.get_dictionary(page).ok().and_then(|d| key(doc, d, b"UserUnit").as_float_f64().ok()).unwrap_or(1.0);
        let start = [unit, 0.0, 0.0, unit, 0.0, 0.0];
        let area = ["CropBox", "MediaBox"].iter().find_map(|name| {
            let area = crate::object::inherited(doc, page, name.as_bytes())?;
            let n: Vec<f64> = get(doc, &area).as_array().ok()?.iter().filter_map(|n| get(doc, n).as_float_f64().ok()).collect();
            <[f64; 4]>::try_from(n).ok().map(|[a, b, c, d]| ((c - a) * (d - b)).abs() * unit * unit)
        });
        walk.area = area.unwrap_or(f64::MAX);
        let content = page_content(doc, page, limits::STREAM);
        let resources =
            crate::object::inherited(doc, page, b"Resources").and_then(|r| crate::object::dict(doc, &r).cloned()).unwrap_or_default();
        walk.content(&content, &resources, start, 0);
        let Ok(d) = doc.get_dictionary(page) else { continue };
        for note in array(doc, d, b"Annots") {
            let look = crate::object::dict(doc, note).and_then(|n| sub(doc, n, b"AP")).map(|ap| key(doc, ap, b"N"));
            if let Some(Object::Stream(s)) = look {
                walk.form(s, &Dictionary::new(), start, 0);
            }
        }
    }
    // Half a walk could take a big picture for a small one. Without the whole answer none is touched.
    if walk.steps > WALK {
        walk.sizes.clear();
    }
    walk.sizes
}

/// Tokens to read in the pages of a file. The Intel manual, with 5,364 pages, stays under it.
const WALK: usize = 60_000_000;
/// What entering a form costs, in tokens.
const FORM: usize = 500;

struct Sizes<'a> {
    doc: &'a Document,
    sizes: HashMap<ObjectId, Shown>,
    steps: usize,
    /// Of the page being read, in square points.
    area: f64,
}

type Matrix = [f64; 6];

fn times(m: Matrix, n: Matrix) -> Matrix {
    [
        m[0] * n[0] + m[1] * n[2],
        m[0] * n[1] + m[1] * n[3],
        m[2] * n[0] + m[3] * n[2],
        m[2] * n[1] + m[3] * n[3],
        m[4] * n[0] + m[5] * n[2] + n[4],
        m[4] * n[1] + m[5] * n[3] + n[5],
    ]
}

impl Sizes<'_> {
    fn form(&mut self, stream: &Stream, above: &Dictionary, at: Matrix, depth: usize) {
        // Forms inside forms can multiply without end, so the whole file has a budget.
        self.steps += FORM;
        if depth > 20 || self.steps > WALK {
            return;
        }
        let numbers: Vec<f64> = array(self.doc, &stream.dict, b"Matrix").iter().filter_map(|n| number(self.doc, n)).collect();
        let at = Matrix::try_from(numbers).map_or(at, |m| times(m, at));
        if let Ok(content) = unpack(stream, limits::STREAM) {
            let resources = sub(self.doc, &stream.dict, b"Resources").unwrap_or(above).clone();
            self.content(&content.bytes, &resources, at, depth + 1);
        }
    }

    fn content(&mut self, content: &[u8], resources: &Dictionary, start: Matrix, depth: usize) {
        let (mut now, mut stack, mut numbers, mut name) = (start, Vec::new(), Vec::<f64>::new(), None);
        let mut lexer = Lexer { data: content, at: 0 };
        while let Some(token) = lexer.next() {
            self.steps += 1;
            if self.steps > WALK {
                return;
            }
            match token {
                Token::Number(n) => numbers.push(n),
                Token::Name(n) => name = Some(n),
                Token::Other => {}
                Token::Word(word) => {
                    match word {
                        b"q" if stack.len() < 10_000 => stack.push(now),
                        b"Q" => now = stack.pop().unwrap_or(now),
                        b"cm" => {
                            if let Some(m) = numbers.len().checked_sub(6).and_then(|from| Matrix::try_from(&numbers[from..]).ok()) {
                                now = times(m, now);
                            }
                        }
                        b"ID" => lexer.skip_inline(),
                        b"Do" => self.draw(name.unwrap_or_default(), resources, now, depth),
                        _ => {}
                    }
                    numbers.clear();
                }
            }
        }
    }

    fn draw(&mut self, name: &[u8], resources: &Dictionary, now: Matrix, depth: usize) {
        let doc = self.doc;
        let Some(target) = sub(doc, resources, b"XObject").and_then(|x| x.get(name).ok()) else { return };
        let Object::Stream(stream) = get(doc, target) else { return };
        if is_name(doc, &stream.dict, b"Subtype", b"Form") {
            return self.form(stream, resources, now, depth);
        }
        if let Ok(id) = target.as_reference() {
            let size = [now[0].hypot(now[1]).max(0.01), now[2].hypot(now[3]).max(0.01)];
            let fills = size[0] * size[1] > self.area * 0.8;
            let known = self.sizes.entry(id).or_insert(Shown { points: size, fills });
            known.points = [known.points[0].max(size[0]), known.points[1].max(size[1])];
            known.fills |= fills;
        }
    }
}

enum Token<'a> {
    Number(f64),
    Name(&'a [u8]),
    Word(&'a [u8]),
    Other,
}

struct Lexer<'a> {
    data: &'a [u8],
    at: usize,
}

impl<'a> Lexer<'a> {
    fn next(&mut self) -> Option<Token<'a>> {
        let stop = |c: u8| c.is_ascii_whitespace() || c == 0 || b"()<>[]{}/%".contains(&c);
        loop {
            let c = *self.data.get(self.at)?;
            self.at += 1;
            match c {
                _ if c.is_ascii_whitespace() || c == 0 => {}
                b'%' => {
                    self.at += self.data[self.at..].iter().position(|c| matches!(c, b'\n' | b'\r')).unwrap_or(self.data.len() - self.at)
                }
                b'(' => {
                    let mut depth = 1;
                    while depth > 0 {
                        match self.data.get(self.at)? {
                            b'\\' => self.at += 1,
                            b'(' => depth += 1,
                            b')' => depth -= 1,
                            _ => {}
                        }
                        self.at += 1;
                    }
                    return Some(Token::Other);
                }
                b'<' if self.data.get(self.at) != Some(&b'<') => {
                    self.at += self.data[self.at..].iter().position(|c| *c == b'>')? + 1;
                    return Some(Token::Other);
                }
                b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b')' => return Some(Token::Other),
                _ => {
                    let from = if c == b'/' { self.at } else { self.at - 1 };
                    self.at += self.data[self.at..].iter().position(|c| stop(*c)).unwrap_or(self.data.len() - self.at);
                    let word = &self.data[from..self.at];
                    if c == b'/' {
                        return Some(Token::Name(word));
                    }
                    let number = std::str::from_utf8(word)
                        .ok()
                        .filter(|_| matches!(c, b'0'..=b'9' | b'+' | b'-' | b'.'))
                        .and_then(|w| w.parse().ok());
                    return Some(number.map_or(Token::Word(word), Token::Number));
                }
            }
        }
    }

    /// Past the data of a picture written inside the page.
    fn skip_inline(&mut self) {
        let rest = self.data.get(self.at..).unwrap_or_default();
        let white = |c: Option<&u8>| c.is_none_or(|c| c.is_ascii_whitespace());
        let end = rest.windows(2).enumerate().find(|(i, w)| *w == b"EI" && *i > 0 && white(rest.get(i - 1)) && white(rest.get(i + 2)));
        self.at += end.map_or(rest.len(), |(i, _)| i + 2);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_jpeg_2000_with_its_corner_in_another_place_is_seen() {
        let header = |corner: u32, tiles: u32, each: [u8; 2]| {
            let mut h = vec![0, 0, 0xFF, 0x4F, 0xFF, 0x51, 0, 41, 0, 0];
            [32, 32, corner, corner, 32, 32, tiles, tiles].iter().for_each(|v: &u32| h.extend(v.to_be_bytes()));
            h.extend([0, 1, 7, each[0], each[1]]);
            h
        };
        assert!(!moved(&header(0, 0, [1, 1])));
        assert!(moved(&header(2, 0, [1, 1])) && moved(&header(0, 2, [1, 1])) && moved(&header(0, 0, [2, 1])) && moved(&[0xFF]));
    }
}
