//! Black and white pictures without loss, as JBIG2 packs them: one region for the whole picture, where each pixel is
//! guessed from sixteen that came before and only the surprise is written. Made from the text of the standard
//! (ITU-T T.88: 6.2 for the region, 7.2 to 7.4 for the segments, annex E for the arithmetic coder).
//!
//! What the standard has to reuse the shape of letters is left out on purpose. It is what swapped digits in some
//! copiers, and most of the gain comes from here.

/// The states of the coder (table E.1): how likely a surprise is, the next state without it and with it, and whether the
/// guess turns around.
#[rustfmt::skip]
const STATES: [(u16, u8, u8, bool); 47] = [
    (0x5601, 1, 1, true), (0x3401, 2, 6, false), (0x1801, 3, 9, false), (0x0AC1, 4, 12, false), (0x0521, 5, 29, false),
    (0x0221, 38, 33, false), (0x5601, 7, 6, true), (0x5401, 8, 14, false), (0x4801, 9, 14, false), (0x3801, 10, 14, false),
    (0x3001, 11, 17, false), (0x2401, 12, 18, false), (0x1C01, 13, 20, false), (0x1601, 29, 21, false), (0x5601, 15, 14, true),
    (0x5401, 16, 14, false), (0x5101, 17, 15, false), (0x4801, 18, 16, false), (0x3801, 19, 17, false), (0x3401, 20, 18, false),
    (0x3001, 21, 19, false), (0x2801, 22, 19, false), (0x2401, 23, 20, false), (0x2201, 24, 21, false), (0x1C01, 25, 22, false),
    (0x1801, 26, 23, false), (0x1601, 27, 24, false), (0x1401, 28, 25, false), (0x1201, 29, 26, false), (0x1101, 30, 27, false),
    (0x0AC1, 31, 28, false), (0x09C1, 32, 29, false), (0x08A1, 33, 30, false), (0x0521, 34, 31, false), (0x0441, 35, 32, false),
    (0x02A1, 36, 33, false), (0x0221, 37, 34, false), (0x0141, 38, 35, false), (0x0111, 39, 36, false), (0x0085, 40, 37, false),
    (0x0049, 41, 38, false), (0x0025, 42, 39, false), (0x0015, 43, 40, false), (0x0009, 44, 41, false), (0x0005, 45, 42, false),
    (0x0001, 45, 43, false), (0x5601, 46, 46, false),
];

/// What is known about one neighborhood: the state, and the pixel it expects.
#[derive(Clone, Copy, Default)]
struct Guess {
    state: u8,
    pixel: u8,
}

/// The arithmetic coder of annex E.
struct Coder {
    out: Vec<u8>,
    interval: u32,
    code: u32,
    room: u32,
}

impl Coder {
    fn new() -> Self {
        // The first byte stands for the one before the data, which the coder looks at and never keeps.
        Coder { out: vec![0], interval: 0x8000, code: 0, room: 12 }
    }

    fn put(&mut self, guess: &mut Guess, pixel: u8) {
        let (surprise, calm, upset, turns) = STATES[guess.state as usize];
        let surprise = u32::from(surprise);
        self.interval -= surprise;
        if pixel == guess.pixel {
            if self.interval & 0x8000 != 0 {
                self.code += surprise;
                return;
            }
            if self.interval < surprise {
                self.interval = surprise;
            } else {
                self.code += surprise;
            }
            guess.state = calm;
        } else {
            if self.interval < surprise {
                self.code += surprise;
            } else {
                self.interval = surprise;
            }
            guess.pixel ^= u8::from(turns);
            guess.state = upset;
        }
        while self.interval & 0x8000 == 0 {
            self.interval <<= 1;
            self.code <<= 1;
            self.room -= 1;
            if self.room == 0 {
                self.byte();
            }
        }
    }

    /// Moves a byte out. After 255 only seven bits go, so that a carry has where to stop.
    fn byte(&mut self) {
        let last = self.out.last_mut().expect("never empty");
        if *last != 0xFF && self.code >= 0x800_0000 {
            *last += 1;
            self.code &= 0x7FF_FFFF;
        }
        let bits = if *last == 0xFF { 7 } else { 8 };
        let shift = 27 - bits;
        self.out.push((self.code >> shift) as u8);
        self.code &= (1 << shift) - 1;
        self.room = bits;
    }

    fn finish(mut self) -> Vec<u8> {
        let end = self.code + self.interval;
        self.code |= 0xFFFF;
        if self.code >= end {
            self.code -= 0x8000;
        }
        for _ in 0..2 {
            self.code <<= self.room;
            self.byte();
        }
        if self.out.last() != Some(&0xFF) {
            self.out.push(0xFF);
        }
        self.out.push(0xAC);
        self.out.remove(0);
        self.out
    }
}

/// One byte for each pixel, 1 is black. The result is what a PDF keeps in a stream with the filter `JBIG2Decode`.
pub fn encode(pixels: &[u8], width: usize, height: usize) -> Option<Vec<u8>> {
    let (w, h) = (u32::try_from(width).ok()?, u32::try_from(height).ok()?);
    if width == 0 || height == 0 || pixels.len() != width.checked_mul(height)? {
        return None;
    }
    let size = [w.to_be_bytes(), h.to_be_bytes()].concat();
    // A page of that size, without resolution, that will be without loss.
    let page = [&size[..], &[0; 8], &[1, 0, 0]].concat();
    // Where the region goes and how, template 0 with equal lines marked, and its four movable pixels where they usually are.
    let mut region = [&size[..], &[0; 9], &[0b1000], &[3i8, -1, -3, -1, 2, -2, -2, -2].map(|v| v as u8)].concat();
    region.extend(data(pixels, width));
    let mut out = Vec::with_capacity(region.len() + 64);
    for (number, kind, data) in [(0u32, 48u8, &page), (1, 39, &region)] {
        out.extend(number.to_be_bytes());
        out.extend([kind, 0, 1]);
        out.extend(u32::try_from(data.len()).ok()?.to_be_bytes());
        out.extend(data);
    }
    Some(out)
}

fn data(pixels: &[u8], width: usize) -> Vec<u8> {
    let mut guesses = vec![Guess::default(); 1 << 16];
    let mut coder = Coder::new();
    // Each line with a white margin, which is what lies outside of the picture.
    let line = |row: &[u8]| [&[0; 4], row, &[0; 4]].concat();
    let (mut above, mut last) = (line(&vec![0; width]), line(&vec![0; width]));
    let mut equal = 0;
    for row in pixels.chunks_exact(width) {
        let now = line(row);
        let same = u8::from(now == last);
        coder.put(&mut guesses[0x9B25], same ^ equal);
        equal = same;
        if same == 0 {
            // Five pixels two lines above, seven in the last line and four of this one.
            let bits = |line: &[u8]| line.iter().fold(0usize, |bits, &p| bits << 1 | p as usize);
            let (mut a, mut b, mut c) = (bits(&above[..4 + 2]), bits(&last[..4 + 3]), 0);
            for (x, &pixel) in row.iter().enumerate() {
                a = (a << 1 | above[x + 4 + 2] as usize) & 0x1F;
                b = (b << 1 | last[x + 4 + 3] as usize) & 0x7F;
                coder.put(&mut guesses[a << 11 | b << 4 | c], pixel);
                c = (c << 1 | pixel as usize) & 0xF;
            }
        }
        above = std::mem::replace(&mut last, now);
    }
    coder.finish()
}

#[cfg(test)]
mod tests {
    /// The example of the standard (H.2) for the coder, with one neighborhood.
    #[test]
    fn the_coder_gives_what_the_standard_says() {
        let input = "00020051000000C00352872AAAAAAAAA82C02000FCD79EF6BF7FED904F46A3BF";
        let bytes: Vec<u8> = (0..input.len() / 2).map(|i| u8::from_str_radix(&input[i * 2..i * 2 + 2], 16).unwrap()).collect();
        let (mut coder, mut guess) = (super::Coder::new(), super::Guess::default());
        for byte in bytes {
            (0..8).rev().for_each(|bit| coder.put(&mut guess, byte >> bit & 1));
        }
        let made: String = coder.finish().iter().map(|b| format!("{b:02X}")).collect();
        assert_eq!(made, "84C73BFCE1A1430402200000410DBB86F4317FFF88FF37471ADB6ADFFFAC");
    }

    #[test]
    fn what_goes_in_comes_out_with_the_decoder_of_others() {
        let mut noise = 1u32;
        for (w, h) in [(1, 1), (7, 3), (8, 8), (33, 40), (640, 200), (1000, 17)] {
            for share in [0, 1, 20, 50, 99, 100] {
                let mut next = || {
                    noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    u8::from((noise >> 16) % 100 < share)
                };
                let mut pixels: Vec<u8> = (0..w * h).map(|_| next()).collect();
                if h > 20 {
                    pixels.copy_within(..w * 5, w * 5);
                }
                let made = super::encode(&pixels, w, h).unwrap();
                let settings = hayro_jbig2::DecodeSettings::default();
                let page = hayro_jbig2::Page::new_embedded(&made, None, &settings).unwrap();
                let again: Vec<u8> = page.decode().unwrap().data_u8().unwrap().iter().map(|&v| u8::from(v < 128)).collect();
                assert!(again == pixels, "{w}x{h}, {share} %");
            }
        }
    }
}
