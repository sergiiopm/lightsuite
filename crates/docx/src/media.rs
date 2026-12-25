//! Image type and pixel size from the first bytes of a file.

use crate::model::MediaInfo;

/// `(mime, extension)` recognized from the content.
pub fn sniff(b: &[u8]) -> Option<(&'static str, &'static str)> {
    Some(match b {
        [0x89, b'P', b'N', b'G', ..] => ("image/png", "png"),
        [0xFF, 0xD8, 0xFF, ..] => ("image/jpeg", "jpeg"),
        [b'G', b'I', b'F', b'8', ..] => ("image/gif", "gif"),
        [b'B', b'M', ..] => ("image/bmp", "bmp"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => ("image/webp", "webp"),
        [b'I', b'I', 42, 0, ..] | [b'M', b'M', 0, 42, ..] => ("image/tiff", "tiff"),
        [0xD7, 0xCD, 0xC6, 0x9A, ..] => ("image/x-wmf", "wmf"),
        [1, 0, 0, 0, ..] if b.get(40..44) == Some(b" EMF") => ("image/x-emf", "emf"),
        _ => {
            let head = String::from_utf8_lossy(&b[..b.len().min(1024)]).to_ascii_lowercase();
            let head = head.trim_start_matches('\u{feff}').trim_start();
            if (head.starts_with("<svg") || head.starts_with("<?xml") || head.starts_with("<!--")) && head.contains("<svg") {
                ("image/svg+xml", "svg")
            } else {
                return None;
            }
        }
    })
}

pub fn info(id: &str, mime: Option<&str>, b: &[u8]) -> MediaInfo {
    let mime = sniff(b).map(|(m, _)| m).or(mime).unwrap_or("application/octet-stream");
    let size = size(mime, b);
    MediaInfo { id: id.to_string(), mime: mime.to_string(), width: size.map(|s| s.0), height: size.map(|s| s.1) }
}

fn size(mime: &str, b: &[u8]) -> Option<(i64, i64)> {
    let be16 = |i: usize| b.get(i..i + 2).map(|v| i64::from(u16::from_be_bytes([v[0], v[1]])));
    let le16 = |i: usize| b.get(i..i + 2).map(|v| i64::from(u16::from_le_bytes([v[0], v[1]])));
    let le24 = |i: usize| b.get(i..i + 3).map(|v| i64::from(v[0]) | i64::from(v[1]) << 8 | i64::from(v[2]) << 16);
    let be32 = |i: usize| b.get(i..i + 4).map(|v| i64::from(u32::from_be_bytes([v[0], v[1], v[2], v[3]])));
    let le32 = |i: usize| b.get(i..i + 4).map(|v| i64::from(i32::from_le_bytes([v[0], v[1], v[2], v[3]])));
    match mime {
        "image/png" => Some((be32(16)?, be32(20)?)),
        "image/gif" => Some((le16(6)?, le16(8)?)),
        "image/bmp" => Some((le32(18)?, le32(22)?.abs())),
        "image/webp" => match b.get(12..16)? {
            b"VP8X" => Some((le24(24)? + 1, le24(27)? + 1)),
            b"VP8 " => Some((le16(26)? & 0x3FFF, le16(28)? & 0x3FFF)),
            b"VP8L" => {
                let bits = le32(21)? as u32;
                Some((i64::from(bits & 0x3FFF) + 1, i64::from(bits >> 14 & 0x3FFF) + 1))
            }
            _ => None,
        },
        "image/jpeg" => {
            let mut i = 2;
            loop {
                while *b.get(i)? == 0xFF && *b.get(i + 1)? == 0xFF {
                    i += 1;
                }
                if b[i] != 0xFF {
                    return None;
                }
                let marker = *b.get(i + 1)?;
                if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
                    return Some((be16(i + 7)?, be16(i + 5)?));
                }
                i += 2 + be16(i + 2)?.max(2) as usize;
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend([0, 0, 1, 0, 0, 0, 0, 7]);
        assert_eq!(info("x", None, &png), MediaInfo { id: "x".into(), mime: "image/png".into(), width: Some(256), height: Some(7) });
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 1, 0xFF, 0xC0, 0, 17, 8, 0, 20, 0, 10];
        assert_eq!(size("image/jpeg", &jpeg), Some((10, 20)));
        for n in 0..jpeg.len() {
            info("x", None, &jpeg[..n]);
        }
        assert_eq!(sniff(b"<?xml version='1.0'?><svg/>").unwrap().1, "svg");
        assert!(sniff(b"hello").is_none());
    }
}
