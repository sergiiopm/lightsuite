//! Theme fonts and colors.

use crate::ns::Ns;
use crate::xml::{Doc, Id};

#[derive(Debug, Clone, Default)]
pub struct Theme {
    pub major: String,
    pub minor: String,
    /// Scheme colors by slot name (`dk1`, `accent1`...).
    pub(crate) colors: Vec<(String, String)>,
}

impl Theme {
    pub fn parse(text: &str) -> Theme {
        let mut theme = Theme::default();
        let Ok(doc) = Doc::parse(text) else { return theme };
        for id in doc.descendants(0) {
            if doc.ns(id) != Ns::A || !doc.is_element(id) {
                continue;
            }
            match doc.local(id) {
                "clrScheme" => {
                    for slot in doc.elements(id) {
                        let Some(c) = doc.elements(slot).next() else { continue };
                        let value = if doc.local(c) == "sysClr" { doc.plain(c, "lastClr") } else { doc.plain(c, "val") };
                        if let Some(v) = value.filter(|v| is_hex(v)) {
                            theme.colors.push((doc.local(slot).to_string(), v.to_ascii_uppercase()));
                        }
                    }
                }
                "majorFont" => theme.major = latin(&doc, id),
                "minorFont" => theme.minor = latin(&doc, id),
                _ => {}
            }
        }
        theme
    }

    /// Font of a `w:asciiTheme`-style value; only Latin slots are resolved.
    pub fn font(&self, name: &str) -> Option<&str> {
        let font = match name {
            "majorAscii" | "majorHAnsi" => &self.major,
            "minorAscii" | "minorHAnsi" => &self.minor,
            _ => return None,
        };
        (!font.is_empty()).then_some(font)
    }

    /// Scheme color by WordprocessingML or DrawingML name.
    pub fn color(&self, name: &str) -> Option<&str> {
        let slot = match name {
            "dark1" | "text1" | "tx1" => "dk1",
            "light1" | "background1" | "bg1" => "lt1",
            "dark2" | "text2" | "tx2" => "dk2",
            "light2" | "background2" | "bg2" => "lt2",
            "hyperlink" => "hlink",
            "followedHyperlink" => "folHlink",
            other => other,
        };
        self.colors.iter().find(|(n, _)| n == slot).map(|(_, c)| c.as_str())
    }

    /// `w:themeColor` with its optional tint and shade (hex bytes).
    pub fn word_color(&self, name: &str, tint: Option<&str>, shade: Option<&str>) -> Option<String> {
        let base = self.color(name)?;
        let byte = |v: Option<&str>| v.and_then(|v| u8::from_str_radix(v, 16).ok()).map(|b| f64::from(b) / 255.0);
        let (h, s, mut l) = to_hsl(base)?;
        if let Some(t) = byte(tint) {
            l = l * t + (1.0 - t);
        }
        if let Some(t) = byte(shade) {
            l *= t;
        }
        Some(if tint.is_none() && shade.is_none() { base.to_string() } else { from_hsl(h, s, l) })
    }

    /// Color of a DrawingML fill or line (`a:solidFill` content).
    pub fn drawing_color(&self, doc: &Doc, holder: Id) -> Option<String> {
        let c = doc.elements(holder).next()?;
        let mut color = match doc.local(c) {
            "srgbClr" => doc.plain(c, "val").filter(|v| is_hex(v))?.to_ascii_uppercase(),
            "sysClr" => doc.plain(c, "lastClr").filter(|v| is_hex(v))?.to_ascii_uppercase(),
            "schemeClr" => self.color(&doc.plain(c, "val")?)?.to_string(),
            "prstClr" => match doc.plain(c, "val")?.as_ref() {
                "black" => "000000",
                "white" => "FFFFFF",
                "red" => "FF0000",
                "green" => "008000",
                "blue" => "0000FF",
                "yellow" => "FFFF00",
                "gray" | "grey" => "808080",
                _ => return None,
            }
            .to_string(),
            _ => return None,
        };
        for m in doc.elements(c) {
            let Some(v) = doc.plain(m, "val").and_then(|v| v.parse::<f64>().ok()).map(|v| v / 100_000.0) else { continue };
            let (h, s, l) = to_hsl(&color)?;
            color = match doc.local(m) {
                "lumMod" => from_hsl(h, s, l * v),
                "lumOff" => from_hsl(h, s, l + v),
                "satMod" => from_hsl(h, s * v, l),
                "shade" => from_hsl(h, s, l * v),
                "tint" => from_hsl(h, s, l * v + (1.0 - v)),
                _ => color,
            };
        }
        Some(color)
    }
}

fn latin(doc: &Doc, id: Id) -> String {
    doc.child(id, Ns::A, "latin").and_then(|l| doc.plain(l, "typeface")).unwrap_or_default().into_owned()
}

pub fn is_hex(v: &str) -> bool {
    v.len() == 6 && v.bytes().all(|b| b.is_ascii_hexdigit())
}

fn to_hsl(hex: &str) -> Option<(f64, f64, f64)> {
    let v = u32::from_str_radix(hex, 16).ok()?;
    let [r, g, b] = [16, 8, 0].map(|s| f64::from(v >> s & 0xFF) / 255.0);
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let (l, d) = ((max + min) / 2.0, max - min);
    if d == 0.0 {
        return Some((0.0, 0.0, l));
    }
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    Some((h / 6.0, s, l))
}

fn from_hsl(h: f64, s: f64, l: f64) -> String {
    let (s, l) = (s.clamp(0.0, 1.0), l.clamp(0.0, 1.0));
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let channel = |t: f64| {
        let t = t.rem_euclid(1.0);
        let v = if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        };
        (v * 255.0).round() as u8
    };
    format!("{:02X}{:02X}{:02X}", channel(h + 1.0 / 3.0), channel(h), channel(h - 1.0 / 3.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tints_like_word() {
        let theme = Theme { colors: vec![("accent1".into(), "4F81BD".into())], ..Theme::default() };
        // Word itself computes 365F91 and B8CCE4; one step apart is invisible.
        for (tint, shade, want) in [(None, Some("BF"), 0x36_5F_91), (Some("66"), None, 0xB8_CC_E4)] {
            let got = u32::from_str_radix(&theme.word_color("accent1", tint, shade).unwrap(), 16).unwrap();
            assert!([16, 8, 0].iter().all(|s| (got >> s & 0xFF).abs_diff(want >> s & 0xFF) <= 1), "{got:06X}");
        }
    }
}
