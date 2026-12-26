//! Takes the content of a stream out of its package, and says whether it got to the end.
//!
//! `lopdf` gives as good what it had read when a stream broke. It also breaks at a wrong checksum, which some programs write
//! and every other reader ignores, and then up to 32 KB of the end are missing. Whoever writes that again has cut the file.
//! Nothing else in this crate unpacks.

use crate::{limits, Error, Result};
use flate2::{Decompress, FlushDecompress, Status};
use lopdf::{Dictionary, Document, Object, Stream};

pub struct Unpacked {
    pub bytes: Vec<u8>,
    /// Every filter said that it ended. Without this the bytes are good to look at, and never to be written.
    pub whole: bool,
}

/// The whole content, or nothing.
pub fn whole(stream: &Stream, limit: usize) -> Option<Vec<u8>> {
    unpack(stream, limit).ok().filter(|u| u.whole).map(|u| u.bytes)
}

pub fn unpack(stream: &Stream, limit: usize) -> Result<Unpacked> {
    let filters = if stream.dict.has(b"Filter") { stream.filters()? } else { Vec::new() };
    if filters.len() > Stream::MAX_FILTERS {
        return Err(Error::Damaged("too many filters".into()));
    }
    let mut out = Unpacked { bytes: Vec::new(), whole: true };
    let mut first = true;
    for (place, filter) in filters.iter().enumerate() {
        let input = if first { &stream.content[..] } else { &out.bytes[..] };
        let params = match stream.dict.get(b"DecodeParms") {
            Ok(Object::Array(a)) => a.get(place).and_then(|p| p.as_dict().ok()),
            Ok(Object::Dictionary(d)) => Some(d),
            _ => None,
        };
        let next = match *filter {
            b"FlateDecode" | b"Fl" => predicted(inflate(input, limit)?, params, limit)?,
            b"LZWDecode" | b"LZW" => predicted(lzw(input, params, limit)?, params, limit)?,
            b"ASCII85Decode" | b"A85" => ascii85(input),
            b"ASCIIHexDecode" | b"AHx" => hexadecimal(input),
            b"RunLengthDecode" | b"RL" => run_length(input, limit)?,
            // This one does fail when it is cut.
            b"BrotliDecode" => {
                let alone = Stream::new(crate::object::one("Filter", "BrotliDecode"), input.to_vec());
                Unpacked { bytes: alone.decompressed_content_with_limit(limit)?, whole: true }
            }
            _ => return Err(Error::Damaged("a filter that is not known here".into())),
        };
        out = Unpacked { bytes: next.bytes, whole: out.whole && next.whole };
        first = false;
    }
    if first {
        out.bytes = stream.content.clone();
    }
    if out.bytes.len() > limit {
        return Err(too_large());
    }
    Ok(out)
}

/// What a page draws, with its streams one after another. What cannot be read of them is not there.
pub fn page_content(doc: &Document, page: lopdf::ObjectId, limit: usize) -> Vec<u8> {
    let mut out = Vec::new();
    for id in doc.get_page_contents(page) {
        let Some(stream) = doc.get_object(id).ok().and_then(|o| o.as_stream().ok()) else { continue };
        if let Ok(content) = unpack(stream, limit.saturating_sub(out.len())) {
            out.extend(content.bytes);
            out.push(b'\n');
        }
    }
    out
}

fn too_large() -> Error {
    Error::Refused(format!("a part of it takes more than the {} MB allowed", limits::STREAM >> 20))
}

/// Whether it begins as the streams of zlib do.
pub fn is_zlib(input: &[u8]) -> bool {
    input.len() > 1 && input[0] & 15 == 8 && (usize::from(input[0]) << 8 | usize::from(input[1])).is_multiple_of(31)
}

/// A stream of zlib without looking at its checksum, and how many of its bytes it took.
pub fn zlib(input: &[u8], limit: usize) -> Result<(Unpacked, usize)> {
    let start = if is_zlib(input) { 2 } else { 0 };
    let mut decoder = Decompress::new(false);
    let mut bytes = Vec::with_capacity(input.len().saturating_mul(4).clamp(1 << 12, 1 << 24).min(limit.max(1)));
    loop {
        let (read, written) = (decoder.total_in(), decoder.total_out());
        let rest = &input[(start + read as usize).min(input.len())..];
        let status = decoder.decompress_vec(rest, &mut bytes, FlushDecompress::None);
        if bytes.len() > limit {
            return Err(too_large());
        }
        let stuck = decoder.total_in() == read && decoder.total_out() == written;
        match status {
            Ok(Status::StreamEnd) => return Ok((Unpacked { bytes, whole: true }, start + decoder.total_in() as usize)),
            Ok(_) if bytes.len() == bytes.capacity() => bytes.reserve(bytes.len().max(1 << 12)),
            Ok(_) if !stuck => {}
            _ => return Ok((Unpacked { bytes, whole: false }, start + decoder.total_in() as usize)),
        }
    }
}

fn inflate(input: &[u8], limit: usize) -> Result<Unpacked> {
    let (mut out, _) = zlib(input, limit)?;
    // Some have a header that is not one, and the content is good after it.
    if out.bytes.is_empty() && !out.whole && input.len() > 2 {
        out = zlib(&input[2..], limit)?.0;
    }
    Ok(out)
}

fn lzw(input: &[u8], params: Option<&Dictionary>, limit: usize) -> Result<Unpacked> {
    use weezl::{decode::Decoder, BitOrder, LzwStatus};
    let early = params.and_then(|p| p.get(b"EarlyChange").ok()?.as_i64().ok()) != Some(0);
    let mut decoder = if early { Decoder::with_tiff_size_switch(BitOrder::Msb, 8) } else { Decoder::new(BitOrder::Msb, 8) };
    let (mut bytes, mut rest, mut room) = (Vec::new(), input, vec![0; 1 << 16]);
    loop {
        let step = decoder.decode_bytes(rest, &mut room);
        rest = &rest[step.consumed_in..];
        bytes.extend_from_slice(&room[..step.consumed_out]);
        if bytes.len() > limit {
            return Err(too_large());
        }
        match step.status {
            Ok(LzwStatus::Ok) if step.consumed_in + step.consumed_out > 0 => {}
            status => return Ok(Unpacked { bytes, whole: matches!(status, Ok(LzwStatus::Done)) }),
        }
    }
}

fn ascii85(input: &[u8]) -> Unpacked {
    let (mut bytes, mut group, mut count, mut whole) = (Vec::new(), 0u64, 0, false);
    // Some put the mark of the beginning too.
    for &c in input.strip_prefix(b"<~").unwrap_or(input) {
        match c {
            b'~' => {
                whole = true;
                break;
            }
            b'z' if count == 0 => bytes.extend([0; 4]),
            b'!'..=b'u' => {
                group = group * 85 + u64::from(c - b'!');
                count += 1;
                if count == 5 {
                    let Ok(value) = u32::try_from(group) else { return Unpacked { bytes, whole: false } };
                    bytes.extend(value.to_be_bytes());
                    (group, count) = (0, 0);
                }
            }
            _ if c.is_ascii_whitespace() || c == 0 => {}
            _ => return Unpacked { bytes, whole: false },
        }
    }
    if count > 0 {
        let full = (count..5).fold(group, |g, _| g * 85 + 84);
        let Ok(value) = u32::try_from(full) else { return Unpacked { bytes, whole: false } };
        bytes.extend(&value.to_be_bytes()[..count - 1]);
    }
    Unpacked { bytes, whole }
}

fn hexadecimal(input: &[u8]) -> Unpacked {
    let end = input.iter().position(|&c| c == b'>');
    let digits: Vec<u8> = input[..end.unwrap_or(input.len())].iter().copied().filter(|c| !c.is_ascii_whitespace() && *c != 0).collect();
    let value = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    let good = digits.iter().take_while(|&&c| value(c).is_some()).count();
    let bytes = digits[..good].chunks(2).map(|p| value(p[0]).unwrap_or(0) << 4 | p.get(1).and_then(|&c| value(c)).unwrap_or(0)).collect();
    Unpacked { bytes, whole: end.is_some() && good == digits.len() }
}

fn run_length(input: &[u8], limit: usize) -> Result<Unpacked> {
    let (mut bytes, mut at) = (Vec::new(), 0);
    while let Some(&mark) = input.get(at) {
        let count = usize::from(mark);
        if mark == 128 {
            return Ok(Unpacked { bytes, whole: true });
        } else if mark < 128 {
            let run = &input[at + 1..(at + 2 + count).min(input.len())];
            bytes.extend_from_slice(run);
            at += 2 + count;
        } else {
            let Some(&value) = input.get(at + 1) else { break };
            bytes.resize(bytes.len() + 257 - count, value);
            at += 2;
        }
        if bytes.len() > limit {
            return Err(too_large());
        }
    }
    // Without its mark of the end nobody knows whether there was more.
    Ok(Unpacked { bytes, whole: false })
}

/// Undoes the predictor, which keeps each value as its difference with those around it.
fn predicted(from: Unpacked, params: Option<&Dictionary>, limit: usize) -> Result<Unpacked> {
    let value = |name: &[u8], usual: i64| params.and_then(|p| p.get(name).ok()?.as_i64().ok()).unwrap_or(usual);
    let kind = value(b"Predictor", 1);
    if kind != 2 && !(10..=15).contains(&kind) {
        return Ok(from);
    }
    let side = |name: &[u8], usual| usize::try_from(value(name, usual).max(1)).unwrap_or(usize::MAX);
    let (columns, colors, bits) = (side(b"Columns", 1), side(b"Colors", 1), side(b"BitsPerComponent", 8));
    let row = columns.checked_mul(colors).and_then(|n| n.checked_mul(bits)).filter(|n| *n / 8 <= limit).ok_or_else(too_large)?.div_ceil(8);
    let back = (colors.saturating_mul(bits)).div_ceil(8);
    if kind == 2 {
        let mut bytes = from.bytes;
        for line in bytes.chunks_mut(row) {
            differences(line, colors, bits)?;
        }
        return Ok(Unpacked { bytes, whole: from.whole });
    }
    let mut bytes: Vec<u8> = Vec::with_capacity(from.bytes.len());
    let mut above = vec![0u8; row];
    for line in from.bytes.chunks(row + 1) {
        let (kind, mut line) = (line[0], line[1..].to_vec());
        for i in 0..line.len() {
            let left = if i >= back { line[i - back] } else { 0 };
            let corner = if i >= back { above[i - back] } else { 0 };
            let guess = match kind {
                1 => left,
                2 => above[i],
                3 => ((u16::from(left) + u16::from(above[i])) / 2) as u8,
                4 => paeth(left, above[i], corner),
                _ => 0,
            };
            line[i] = line[i].wrapping_add(guess);
        }
        bytes.extend_from_slice(&line);
        above[..line.len()].copy_from_slice(&line);
    }
    Ok(Unpacked { bytes, whole: from.whole })
}

fn paeth(left: u8, above: u8, corner: u8) -> u8 {
    let [a, b, c] = [left, above, corner].map(i16::from);
    let guess = a + b - c;
    let (da, db, dc) = ((guess - a).abs(), (guess - b).abs(), (guess - c).abs());
    if da <= db && da <= dc {
        left
    } else if db <= dc {
        above
    } else {
        corner
    }
}

/// One line of the predictor of TIFF: each color is kept as the difference with the same one of the pixel before.
fn differences(line: &mut [u8], colors: usize, bits: usize) -> Result<()> {
    match bits {
        8 => (colors..line.len()).for_each(|i| line[i] = line[i].wrapping_add(line[i - colors])),
        16 => {
            for i in (colors * 2..line.len().saturating_sub(1)).step_by(2) {
                let at = |l: &[u8], i: usize| u16::from_be_bytes([l[i], l[i + 1]]);
                let sum = at(line, i).wrapping_add(at(line, i - colors * 2));
                line[i..i + 2].copy_from_slice(&sum.to_be_bytes());
            }
        }
        1 | 2 | 4 => {
            let (each, mask) = (8 / bits, (1u8 << bits) - 1);
            let shift = |i: usize| 8 - bits * (i % each + 1);
            for i in colors..line.len() * each {
                let before = line[(i - colors) / each] >> shift(i - colors) & mask;
                let now = line[i / each] >> shift(i) & mask;
                let sum = now.wrapping_add(before) & mask;
                line[i / each] = line[i / each] & !(mask << shift(i)) | sum << shift(i);
            }
        }
        _ => return Err(Error::Damaged("a depth of color that does not exist".into())),
    }
    Ok(())
}

/// The checksum that ends a stream of zlib.
pub fn checksum(bytes: &[u8]) -> [u8; 4] {
    let (mut a, mut b) = (1u32, 0u32);
    for part in bytes.chunks(5552) {
        for &v in part {
            a += u32::from(v);
            b += a;
        }
        (a, b) = (a % 65521, b % 65521);
    }
    (b << 16 | a).to_be_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn made(filter: &str, params: &[(&str, i64)], content: Vec<u8>) -> Stream {
        let mut d = crate::object::one("Filter", filter);
        if !params.is_empty() {
            d.set("DecodeParms", params.iter().map(|&(k, v)| (k, Object::from(v))).collect::<Dictionary>());
        }
        Stream::new(d, content)
    }

    fn zipped(data: &[u8]) -> Vec<u8> {
        let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
        e.write_all(data).unwrap();
        e.finish().unwrap()
    }

    #[test]
    fn a_wrong_checksum_loses_nothing_and_a_cut_is_said() {
        let data: Vec<u8> = (0..200_000u32).flat_map(|n| (n.wrapping_mul(n) % 251).to_be_bytes()).collect();
        let mut packed = zipped(&data);
        let end = packed.len();
        assert_eq!(packed[end - 4..], checksum(&data));
        packed[end - 1] ^= 0x55;
        assert!(whole(&made("FlateDecode", &[], packed.clone()), 1 << 20) == Some(data.clone()));
        // Without checksum, and with something after it.
        assert!(whole(&made("FlateDecode", &[], packed[..end - 4].to_vec()), 1 << 20) == Some(data.clone()));
        assert!(whole(&made("FlateDecode", &[], [&packed[..], b"\r\n"].concat()), 1 << 20) == Some(data.clone()));
        // The header is of no use to know what follows.
        assert!(whole(&made("FlateDecode", &[], packed[2..].to_vec()), 1 << 20) == Some(data.clone()));
        let cut = unpack(&made("FlateDecode", &[], packed[..end / 2].to_vec()), 1 << 20).unwrap();
        assert!(!cut.whole && data.starts_with(&cut.bytes) && cut.bytes.len() > 1000);
        assert!(unpack(&made("FlateDecode", &[], packed), 1000).is_err());
    }

    #[test]
    fn the_other_filters_say_it_too() {
        let data: Vec<u8> = (0..60_000u32).map(|n| (n * n % 251) as u8).collect();
        let packed = weezl::encode::Encoder::with_tiff_size_switch(weezl::BitOrder::Msb, 8).encode(&data).unwrap();
        assert!(whole(&made("LZWDecode", &[], packed.clone()), 1 << 20) == Some(data.clone()));
        let cut = unpack(&made("LZWDecode", &[], packed[..packed.len() / 2].to_vec()), 1 << 20).unwrap();
        assert!(!cut.whole && data.starts_with(&cut.bytes));
        for (filter, good, content) in [
            ("ASCII85Decode", &b"87cURD]i,\"Ebo80~>"[..], &b"Hello World!"[..]),
            ("ASCIIHexDecode", b"48 65 6C6C 6F 2>", b"Hello "),
            ("RunLengthDecode", b"\x04Hello\xfe!\x80", b"Hello!!!"),
        ] {
            assert_eq!(whole(&made(filter, &[], good.to_vec()), 100).as_deref(), Some(content), "{filter}");
            let cut = unpack(&made(filter, &[], good[..good.len() - if filter.starts_with('A') { 3 } else { 1 }].to_vec()), 100).unwrap();
            assert!(!cut.whole, "{filter}");
        }
    }

    #[test]
    fn the_predictors_give_the_same_as_lopdf() {
        let data: Vec<u8> = (0..6_000u32).map(|n| (n * n % 253) as u8).collect();
        for (colors, bits) in [(1, 8), (3, 8), (4, 8), (3, 16), (1, 1), (3, 4), (1, 2)] {
            for predictor in [2, 12] {
                let columns = 40;
                let row = (columns * colors * bits + 7) / 8 + i64::from(predictor == 12);
                let mut lines = data[..data.len() / row as usize * row as usize].to_vec();
                if predictor == 12 {
                    lines.iter_mut().step_by(row as usize).enumerate().for_each(|(i, kind)| *kind = i as u8 % 5);
                }
                let params = [("Predictor", predictor), ("Columns", columns), ("Colors", colors), ("BitsPerComponent", bits)];
                let s = made("FlateDecode", &params, zipped(&lines));
                assert!(whole(&s, 1 << 20).unwrap() == s.get_plain_content().unwrap(), "{predictor} {colors} {bits}");
            }
        }
    }
}
