//! Pictures to PDF, one page each, and pages to picture.

use crate::object::{one, write};
use crate::pdfium::Bitmap;
use crate::{Error, Result};
use lopdf::{dictionary, Dictionary, Document, Object, Stream};
use std::io::Cursor;

/// The long side of an A4, in points. A page has the shape of its picture and never white edges.
const LONG: f64 = 841.89;
/// A small picture is not blown up more than this: 96 pixels for each inch.
const LEAST: f64 = 0.75;
const PIXELS: usize = 250_000_000;

pub fn is_picture(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xff, 0xd8, 0xff]) || bytes.starts_with(b"\x89PNG\r\n\x1a\n")
}

/// Each one with its name, which is only for the message when it cannot be read.
pub fn to_pdf<'a>(pictures: impl IntoIterator<Item = (&'a str, &'a [u8])>) -> Result<Vec<u8>> {
    let mut doc = Document::with_version("1.7");
    let tree = doc.new_object_id();
    let mut kids: Vec<Object> = Vec::new();
    for (name, bytes) in pictures {
        let bad = |why: String| Error::Damaged(format!("{name}: {why}"));
        let (stream, w, h, turn) = if bytes.starts_with(&[0xff, 0xd8]) { jpeg(bytes) } else { png(bytes, &mut doc) }.map_err(bad)?;
        let picture = doc.add_object(stream);
        let scale = (LONG / w.max(h) as f64).min(LEAST);
        let (pw, ph) = (w as f64 * scale, h as f64 * scale);
        let content = doc.add_object(Stream::new(Dictionary::new(), format!("q {pw:.3} 0 0 {ph:.3} 0 0 cm /P0 Do Q\n").into_bytes()));
        let page = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => tree, "MediaBox" => vec![0.into(), 0.into(), Object::from(pw), Object::from(ph)], "Rotate" => turn,
            "Contents" => content, "Resources" => one("XObject", one("P0", picture)),
        });
        kids.push(page.into());
    }
    if kids.is_empty() {
        return Err(Error::Refused("no pictures".into()));
    }
    doc.objects.insert(tree, dictionary! { "Type" => "Pages", "Count" => kids.len() as i64, "Kids" => kids }.into());
    let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => tree });
    doc.trailer.set("Root", catalog);
    write(&mut doc)
}

type Drawn = (Stream, usize, usize, i64);

fn space(channels: usize) -> &'static str {
    match channels {
        1 => "DeviceGray",
        3 => "DeviceRGB",
        _ => "DeviceCMYK",
    }
}

fn stream(w: usize, h: usize, channels: usize, filter: &str, data: Vec<u8>) -> Stream {
    let d = dictionary! {
        "Type" => "XObject", "Subtype" => "Image", "Width" => w as i64, "Height" => h as i64, "ColorSpace" => space(channels),
        "BitsPerComponent" => 8, "Filter" => filter,
    };
    Stream::new(d, data).with_compression(false)
}

/// Goes in as it is, without decoding it. What a camera writes of the place and of itself stays out.
fn jpeg(bytes: &[u8]) -> std::result::Result<Drawn, String> {
    let short = || "it is cut short".to_string();
    let mut out = vec![0xff, 0xd8];
    let (mut at, mut size, mut turn, mut adobe) = (2, None, 0, false);
    loop {
        if *bytes.get(at).ok_or_else(short)? != 0xff {
            return Err("it is damaged".into());
        }
        while *bytes.get(at + 1).ok_or_else(short)? == 0xff {
            at += 1;
        }
        let mark = bytes[at + 1];
        if mark == 0x01 || (0xd0..=0xd7).contains(&mark) {
            at += 2;
            continue;
        }
        let long = usize::from(u16::from_be_bytes([*bytes.get(at + 2).ok_or_else(short)?, *bytes.get(at + 3).ok_or_else(short)?]));
        let body = bytes.get(at + 4..at + 2 + long).ok_or_else(short)?;
        let whole = &bytes[at..at + 2 + long];
        match mark {
            0xc0..=0xc2 if body.len() >= 6 => {
                if body[0] != 8 {
                    return Err("it has more than 8 bits for each color".into());
                }
                let number = |i: usize| usize::from(u16::from_be_bytes([body[i], body[i + 1]]));
                size = Some((number(3), number(1), usize::from(body[5])));
            }
            0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => return Err("a kind of JPEG that PDF does not take".into()),
            0xe1 => {
                turn = turned(body).unwrap_or(turn);
                at += 2 + long;
                continue;
            }
            0xee => adobe |= body.starts_with(b"Adobe"),
            0xed | 0xfe => {
                at += 2 + long;
                continue;
            }
            0xda => {
                out.extend(&bytes[at..]);
                break;
            }
            _ => {}
        }
        out.extend(whole);
        at += 2 + long;
    }
    let (w, h, channels) = size.ok_or("it does not say its size")?;
    if w == 0 || h == 0 || !matches!(channels, 1 | 3 | 4) {
        return Err("it does not say its size".into());
    }
    let mut made = stream(w, h, channels, "DCTDecode", out);
    if channels == 4 && adobe {
        // The programs of Adobe write the four inks the other way round.
        made.dict.set("Decode", [1, 0, 1, 0, 1, 0, 1, 0].map(Object::from).to_vec());
    }
    Ok((made, w, h, turn))
}

/// How a camera was held, from its Exif. Mirrored ones, which no camera makes, stay as they are.
fn turned(body: &[u8]) -> Option<i64> {
    let tiff = body.strip_prefix(b"Exif\0\0")?;
    let little = tiff.starts_with(b"II");
    let two = |at: usize| -> Option<u16> {
        let b: [u8; 2] = tiff.get(at..at + 2)?.try_into().ok()?;
        Some(if little { u16::from_le_bytes(b) } else { u16::from_be_bytes(b) })
    };
    let four = |at: usize| -> Option<usize> {
        let b: [u8; 4] = tiff.get(at..at + 4)?.try_into().ok()?;
        Some(if little { u32::from_le_bytes(b) } else { u32::from_be_bytes(b) } as usize)
    };
    let list = four(4)?;
    let found = (0..usize::from(two(list)?)).map(|n| list + 2 + n * 12).find(|&at| two(at) == Some(0x112))?;
    Some(match two(found + 8)? {
        3 => 180,
        6 => 90,
        8 => 270,
        _ => 0,
    })
}

fn png(bytes: &[u8], doc: &mut Document) -> std::result::Result<Drawn, String> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let (w, h) = (reader.info().width as usize, reader.info().height as usize);
    if w.saturating_mul(h) > PIXELS {
        return Err("it is too big".into());
    }
    let mut data = vec![0; reader.output_buffer_size().ok_or("it is too big")?];
    let info = reader.next_frame(&mut data).map_err(|e| e.to_string())?;
    data.truncate(info.buffer_size());
    let samples = info.color_type.samples();
    let (channels, alpha) = match samples {
        2 => (1, true),
        4 => (3, true),
        n => (n, false),
    };
    let mut veil = Vec::new();
    if alpha {
        veil = data.iter().skip(channels).step_by(samples).copied().collect();
        data = data.chunks_exact(samples).flat_map(|p| p[..channels].iter().copied()).collect();
    }
    let mut made = stream(w, h, channels, "FlateDecode", crate::reduce::deflate(&data));
    if veil.iter().any(|a| *a != 255) {
        let mask = doc.add_object(stream(w, h, 1, "FlateDecode", crate::reduce::deflate(&veil)));
        made.dict.set("SMask", mask);
    }
    Ok((made, w, h, 0))
}

/// The three colors of a drawn page, without the byte that is not used.
fn colors(bitmap: &Bitmap) -> Vec<u8> {
    bitmap.pixels.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect()
}

/// `dpi`: written in the file, so that it is printed at its size.
pub fn to_png(bitmap: &Bitmap, dpi: f64) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let failed = |e: png::EncodingError| Error::Engine(e.to_string());
    let mut encoder = png::Encoder::new(&mut out, bitmap.width as u32, bitmap.height as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    let meter = (dpi / 0.0254).round() as u32;
    encoder.set_pixel_dims(Some(png::PixelDimensions { xppu: meter, yppu: meter, unit: png::Unit::Meter }));
    let mut writer = encoder.write_header().map_err(failed)?;
    writer.write_image_data(&colors(bitmap)).map_err(failed)?;
    writer.finish().map_err(failed)?;
    Ok(out)
}

pub fn to_jpeg(bitmap: &Bitmap, dpi: f64) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = jpeg_encoder::Encoder::new(&mut out, 90);
    encoder.set_density(jpeg_encoder::PixelDensity::dpi(dpi.round() as u16));
    let side = |n: usize| u16::try_from(n).map_err(|_| Error::Refused("a picture so big has to be a PNG".into()));
    encoder
        .encode(&colors(bitmap), side(bitmap.width)?, side(bitmap.height)?, jpeg_encoder::ColorType::Rgb)
        .map_err(|e| Error::Engine(e.to_string()))?;
    Ok(out)
}
