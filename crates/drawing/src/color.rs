//! Theme colors and the transforms DrawingML puts on them.

use crate::dom::{child, path};
use crate::xml::{Doc, Id};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Color {
    pub rgb: [f64; 3],
    pub a: f64,
}

/// A number, or a percentage as strict files write it (`92.5%` is 92500).
pub fn number_of(v: &str) -> Option<f64> {
    match v.strip_suffix('%') {
        Some(p) => p.parse::<f64>().ok().map(|p| p * 1000.0),
        None => v.parse().ok(),
    }
}

impl Color {
    pub const BLACK: Color = Color { rgb: [0.0; 3], a: 1.0 };

    pub const WHITE: Color = Color { rgb: [1.0; 3], a: 1.0 };

    /// Whether Word writes in white over it when the text has no color of its own. How clear it is does not count.
    pub fn is_dark(self) -> bool {
        let [r, g, b] = self.rgb;
        r * 0.299 + g * 0.587 + b * 0.114 < 75.0 / 255.0
    }

    pub fn hex(v: &str) -> Option<Color> {
        let n = u32::from_str_radix(v, 16).ok().filter(|_| v.len() == 6)?;
        Some(Color { rgb: [16, 8, 0].map(|s| f64::from(n >> s & 0xFF) / 255.0), a: 1.0 })
    }

    /// On the way to another, from 0 to 1, in linear light.
    pub fn toward(self, other: Color, t: f64) -> Color {
        let rgb = [0, 1, 2].map(|i| encode(decode(self.rgb[i]) * (1.0 - t) + decode(other.rgb[i]) * t));
        Color { rgb, a: self.a * (1.0 - t) + other.a * t }
    }

    pub fn css(&self) -> String {
        let [r, g, b] = self.rgb.map(|c| (c.clamp(0.0, 1.0) * 255.0).round() as u8);
        if self.a >= 1.0 {
            format!("#{r:02x}{g:02x}{b:02x}")
        } else {
            format!("rgba({r},{g},{b},{:.3})", self.a.max(0.0))
        }
    }
}

/// The twelve colors of a theme, seen through a color map.
pub struct Palette {
    colors: Vec<(String, Color)>,
    map: Vec<(String, String)>,
}

impl Palette {
    /// `maps` go from the most specific: the slide's override, then the master's.
    pub fn new(theme: &Doc, maps: &[(&Doc, Id)]) -> Palette {
        let mut colors = Vec::new();
        if let Some(scheme) = theme.root().and_then(|r| path(theme, r, &["themeElements", "clrScheme"]).or_else(|| child(theme, r, "clrScheme"))) {
            for slot in theme.elements(scheme) {
                let value = theme.elements(slot).next().and_then(|c| theme.plain(c, "lastClr").or_else(|| theme.plain(c, "val")));
                if let Some(c) = value.and_then(|v| Color::hex(&v)) {
                    colors.push((theme.local(slot).to_string(), c));
                }
            }
        }
        let map = maps.first().map(|(d, m)| d.attrs(*m).iter().map(|a| (a.name.to_string(), d.attr_value(a).into_owned())).collect());
        Palette { colors, map: map.unwrap_or_default() }
    }

    fn scheme(&self, name: &str) -> Option<Color> {
        let mapped = self.map.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str());
        let slot = mapped.unwrap_or(match name {
            "tx1" => "dk1",
            "tx2" => "dk2",
            "bg1" => "lt1",
            "bg2" => "lt2",
            n => n,
        });
        self.colors.iter().find(|(n, _)| n == slot).map(|(_, c)| *c)
    }

    /// Color of an element that holds one, such as `solidFill`. `ph` is what
    /// `phClr` stands for inside a theme style.
    pub fn of(&self, doc: &Doc, holder: Id, ph: Option<Color>) -> Option<Color> {
        doc.elements(holder).find_map(|c| self.read(doc, c, ph))
    }

    fn read(&self, doc: &Doc, c: Id, ph: Option<Color>) -> Option<Color> {
        let val = doc.plain(c, "val").unwrap_or_default();
        let mut color = match doc.local(c) {
            "srgbClr" => Color::hex(&val)?,
            "sysClr" => Color::hex(&doc.plain(c, "lastClr")?)?,
            "schemeClr" if val == "phClr" => ph?,
            "schemeClr" => self.scheme(&val)?,
            "prstClr" => preset(&val)?,
            "scrgbClr" => {
                let get = |n: &str| doc.plain(c, n).and_then(|v| number_of(&v)).unwrap_or(0.0) / 100_000.0;
                Color { rgb: [get("r"), get("g"), get("b")].map(encode), a: 1.0 }
            }
            "hslClr" => {
                let get = |n: &str| doc.plain(c, n).and_then(|v| number_of(&v)).unwrap_or(0.0);
                Color { rgb: from_hsl([get("hue") / 21_600_000.0, get("sat") / 100_000.0, get("lum") / 100_000.0]), a: 1.0 }
            }
            _ => return None,
        };
        for t in doc.elements(c) {
            let v = doc.plain(t, "val").and_then(|v| number_of(&v)).unwrap_or(0.0) / 100_000.0;
            let hsl = |f: &dyn Fn([f64; 3]) -> [f64; 3]| from_hsl(f(to_hsl(color.rgb)));
            match doc.local(t) {
                "alpha" => color.a = v,
                "alphaMod" => color.a *= v,
                "alphaOff" => color.a += v,
                "lumMod" => color.rgb = hsl(&|[h, s, l]| [h, s, l * v]),
                "lumOff" => color.rgb = hsl(&|[h, s, l]| [h, s, l + v]),
                "lum" => color.rgb = hsl(&|[h, s, _]| [h, s, v]),
                "satMod" => color.rgb = hsl(&|[h, s, l]| [h, s * v, l]),
                "satOff" => color.rgb = hsl(&|[h, s, l]| [h, s + v, l]),
                "hueMod" => color.rgb = hsl(&|[h, s, l]| [h * v, s, l]),
                "hueOff" => color.rgb = hsl(&|[h, s, l]| [(h + v / 216.0).rem_euclid(1.0), s, l]),
                // Both mix in linear light.
                "shade" => color.rgb = color.rgb.map(|c| encode(decode(c) * v)),
                "tint" => color.rgb = color.rgb.map(|c| encode(decode(c) * v + 1.0 - v)),
                "inv" => color.rgb = color.rgb.map(|c| encode(1.0 - decode(c))),
                "gray" => {
                    let [r, g, b] = color.rgb;
                    color.rgb = [0.3 * r + 0.59 * g + 0.11 * b; 3];
                }
                _ => {}
            }
        }
        Some(color)
    }

    /// The same with what a chart says: another theme, another map, or both.
    pub fn over(&self, theme: Option<&Doc>, maps: &[(&Doc, Id)]) -> Palette {
        let mut new = theme.map_or(Palette { colors: Vec::new(), map: Vec::new() }, |t| Palette::new(t, &[]));
        if let Some((doc, map)) = maps.first() {
            new.map = doc.attrs(*map).iter().map(|a| (a.name.to_string(), doc.attr_value(a).into_owned())).collect();
        }
        if new.colors.is_empty() {
            new.colors = self.colors.clone();
        }
        if new.map.is_empty() {
            new.map = self.map.clone();
        }
        new
    }

    /// A color of the theme, by the name that shapes use.
    pub fn named(&self, name: &str) -> Option<Color> {
        self.scheme(name)
    }

    /// A color of the theme mixed with white in linear light, as `tint` does.
    pub fn tinted(&self, name: &str, keep: f64) -> Option<Color> {
        self.scheme(name).map(|c| Color { rgb: c.rgb.map(|c| encode(decode(c) * keep + 1.0 - keep)), ..c })
    }

    pub fn style_link(&self) -> Option<Color> {
        self.scheme("hlink")
    }

    /// Color of a `*Ref` element of a shape style.
    pub fn style_color(&self, doc: &Doc, style: Option<Id>, name: &str) -> Option<Color> {
        self.of(doc, child(doc, style?, name)?, None)
    }
}

fn decode(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn encode(c: f64) -> f64 {
    let c = c.clamp(0.0, 1.0);
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

fn to_hsl([r, g, b]: [f64; 3]) -> [f64; 3] {
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let (l, d) = ((max + min) / 2.0, max - min);
    if d == 0.0 {
        return [0.0, 0.0, l];
    }
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == r {
        ((g - b) / d).rem_euclid(6.0)
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    [h / 6.0, s, l]
}

fn from_hsl([h, s, l]: [f64; 3]) -> [f64; 3] {
    // Saturation goes over one, and only what comes out has a limit.
    let (s, l) = (s.max(0.0), l.clamp(0.0, 1.0));
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let f = |n: f64| {
        let k = (n + h * 12.0).rem_euclid(12.0);
        (l - c / 2.0 * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)).clamp(0.0, 1.0)
    };
    [f(0.0), f(8.0), f(4.0)]
}

/// The preset names in common use. CSS knows them all under other spellings.
fn preset(name: &str) -> Option<Color> {
    Color::hex(match name {
        "black" => "000000",
        "white" => "FFFFFF",
        "red" => "FF0000",
        "green" => "008000",
        "lime" => "00FF00",
        "blue" => "0000FF",
        "yellow" => "FFFF00",
        "orange" => "FFA500",
        "purple" => "800080",
        "gray" | "grey" => "808080",
        "ltGray" | "lightGray" => "D3D3D3",
        "dkGray" | "darkGray" => "A9A9A9",
        "silver" => "C0C0C0",
        "navy" => "000080",
        "cyan" | "aqua" => "00FFFF",
        "magenta" | "fuchsia" => "FF00FF",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saturation_goes_over_one() {
        // The clear end of the second fill of the theme of Office 2007, as PowerPoint draws it.
        let doc = Doc::fragment("<fill><srgbClr val=\"F79646\"><tint val=\"50000\"/><satMod val=\"350000\"/></srgbClr></fill>").unwrap();
        let color = Palette { colors: Vec::new(), map: Vec::new() }.of(&doc, doc.elements(0).next().unwrap(), None).unwrap();
        assert_eq!(color.css(), "#ffb977");
    }

    #[test]
    fn hsl_round_trip() {
        for v in ["4472C4", "ED7D31", "FFFFFF", "000000", "00FF01", "123456", "C0007F"] {
            let c = Color::hex(v).unwrap();
            assert_eq!(Color { rgb: from_hsl(to_hsl(c.rgb)), a: 1.0 }.css(), c.css());
        }
    }
}
