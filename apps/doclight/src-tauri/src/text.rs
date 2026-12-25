//! Text files: encodings and line endings, found when reading and kept when saving.

use serde::{Deserialize, Serialize};

use crate::error::{Code, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Encoding {
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "utf-8-bom")]
    Utf8Bom,
    #[serde(rename = "utf-16le")]
    Utf16Le,
    #[serde(rename = "utf-16be")]
    Utf16Be,
    #[serde(rename = "windows-1252")]
    Windows1252,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Eol {
    Crlf,
    Lf,
    Cr,
}

/// The text of a file, with its lines separated by `\n`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Text {
    pub text: String,
    pub encoding: Encoding,
    pub eol: Eol,
}

/// Windows-1252 from 0x80 to 0x9F. The rest matches Unicode, and the five
/// unassigned bytes become the control of the same number, so nothing is lost.
const HIGH: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}', '\u{90}', '‘', '’', '“', '”', '•', '–',
    '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ',
];

impl Text {
    pub fn empty() -> Text {
        Text { text: String::new(), encoding: Encoding::Utf8, eol: Eol::Crlf }
    }

    pub fn decode(bytes: &[u8]) -> Text {
        let (encoding, raw) = match bytes {
            [0xEF, 0xBB, 0xBF, rest @ ..] => (Encoding::Utf8Bom, String::from_utf8_lossy(rest).into_owned()),
            [0xFF, 0xFE, rest @ ..] => (Encoding::Utf16Le, utf16(rest, u16::from_le_bytes)),
            [0xFE, 0xFF, rest @ ..] => (Encoding::Utf16Be, utf16(rest, u16::from_be_bytes)),
            _ => match std::str::from_utf8(bytes) {
                Ok(text) => (Encoding::Utf8, text.to_string()),
                Err(_) => (Encoding::Windows1252, bytes.iter().map(|&b| from_1252(b)).collect()),
            },
        };
        let crlf = raw.matches("\r\n").count();
        let lf = raw.matches('\n').count() - crlf;
        let cr = raw.matches('\r').count() - crlf;
        let eol = match crlf.max(lf).max(cr) {
            0 => Eol::Crlf,
            n if n == crlf => Eol::Crlf,
            n if n == lf => Eol::Lf,
            _ => Eol::Cr,
        };
        let text = if crlf + cr == 0 { raw } else { raw.replace("\r\n", "\n").replace('\r', "\n") };
        Text { text, encoding, eol }
    }

    pub fn encode(&self) -> Result<Vec<u8>> {
        let text = self.text.replace("\r\n", "\n").replace('\r', "\n");
        let text = match self.eol {
            Eol::Lf => text,
            Eol::Crlf => text.replace('\n', "\r\n"),
            Eol::Cr => text.replace('\n', "\r"),
        };
        Ok(match self.encoding {
            Encoding::Utf8 => text.into_bytes(),
            Encoding::Utf8Bom => [b"\xEF\xBB\xBF", text.as_bytes()].concat(),
            Encoding::Utf16Le => [0xFF, 0xFE].into_iter().chain(text.encode_utf16().flat_map(u16::to_le_bytes)).collect(),
            Encoding::Utf16Be => [0xFE, 0xFF].into_iter().chain(text.encode_utf16().flat_map(u16::to_be_bytes)).collect(),
            Encoding::Windows1252 => text.chars().map(to_1252).collect::<Option<_>>().ok_or(Code::NotEncodable)?,
        })
    }
}

fn utf16(bytes: &[u8], unit: fn([u8; 2]) -> u16) -> String {
    let units: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| unit(*c)).collect();
    String::from_utf16_lossy(&units)
}

fn from_1252(byte: u8) -> char {
    match byte {
        0x80..=0x9F => HIGH[usize::from(byte) - 0x80],
        _ => char::from(byte),
    }
}

fn to_1252(c: char) -> Option<u8> {
    match c as u32 {
        code @ (0..=0x7F | 0xA0..=0xFF) => Some(code as u8),
        _ => HIGH.iter().position(|&h| h == c).map(|i| i as u8 + 0x80),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_encoding_comes_back_as_it_was() {
        let utf16 = |unit: fn(u16) -> [u8; 2], bom: [u8; 2]| -> Vec<u8> {
            bom.into_iter().chain("a\r\né😀".encode_utf16().flat_map(unit)).collect()
        };
        let cases: [(Vec<u8>, Encoding, Eol, &str); 7] = [
            ("é\r\nb\r\n".into(), Encoding::Utf8, Eol::Crlf, "é\nb\n"),
            (b"\xEF\xBB\xBFa\nb".to_vec(), Encoding::Utf8Bom, Eol::Lf, "a\nb"),
            (b"a\rb\r".to_vec(), Encoding::Utf8, Eol::Cr, "a\nb\n"),
            (b"\x80 a\xF1o \x93x\x94\x81".to_vec(), Encoding::Windows1252, Eol::Crlf, "€ año “x”\u{81}"),
            (utf16(u16::to_le_bytes, [0xFF, 0xFE]), Encoding::Utf16Le, Eol::Crlf, "a\né😀"),
            (utf16(u16::to_be_bytes, [0xFE, 0xFF]), Encoding::Utf16Be, Eol::Crlf, "a\né😀"),
            (Vec::new(), Encoding::Utf8, Eol::Crlf, ""),
        ];
        for (bytes, encoding, eol, text) in cases {
            let decoded = Text::decode(&bytes);
            assert_eq!(decoded, Text { text: text.into(), encoding, eol });
            assert_eq!(decoded.encode().unwrap(), bytes);
        }
        let all: Vec<u8> = (0..=255).filter(|b| *b != 13).collect();
        assert_eq!(Text::decode(&all).encode().unwrap(), all);
    }

    #[test]
    fn a_character_the_encoding_lacks_is_an_error() {
        let text = Text { text: "日".into(), encoding: Encoding::Windows1252, eol: Eol::Lf };
        assert_eq!(text.encode().unwrap_err().code, Code::NotEncodable);
    }

    #[test]
    fn mixed_endings_take_the_most_common() {
        let decoded = Text::decode(b"a\nb\r\nc\r\n");
        assert_eq!((decoded.eol, decoded.text.as_str()), (Eol::Crlf, "a\nb\nc\n"));
    }
}
