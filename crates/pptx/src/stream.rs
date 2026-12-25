//! Videos and sounds of a deck by pieces: they can be larger than all the rest, and nobody needs them whole.

use std::io::{Cursor, Read, Write};
use std::ops::Range;
use std::sync::Arc;

use crate::deck::Deck;
use crate::error::{Error, Result};

/// Where the bytes of a part are.
pub enum Stream {
    /// As they are inside of these ones, which nobody copies.
    Here(Arc<[u8]>, Range<usize>),
    Packed(Packed),
}

/// Compressed in the package, so there is no way to its middle.
pub struct Packed {
    file: Arc<[u8]>,
    index: usize,
    pub size: u64,
}

fn damaged<E>(_: E) -> Error {
    Error::Invalid("the media cannot be read".into())
}

impl Packed {
    /// Writes it out little by little, and never more than it says it has.
    pub fn unpack(&self, out: &mut dyn Write) -> Result<()> {
        let mut archive = zip::ZipArchive::new(Cursor::new(self.file.clone())).map_err(damaged)?;
        let part = archive.by_index(self.index).map_err(damaged)?;
        let done = std::io::copy(&mut part.take(self.size), out).map_err(damaged)?;
        (done == self.size).then_some(()).ok_or_else(|| damaged(()))
    }
}

impl Deck {
    pub fn stream(&self, part: &str) -> Result<Stream> {
        if let Some(data) = self.edits().get(part) {
            let data = data.clone().ok_or_else(|| Error::MissingPart(part.into()))?;
            let all = 0..data.len();
            return Ok(Stream::Here(data, all));
        }
        let mut archive = zip::ZipArchive::new(Cursor::new(self.file.clone())).map_err(damaged)?;
        let same = |name: &str| name.replace('\\', "/").trim_start_matches('/').eq_ignore_ascii_case(part);
        let index = (0..archive.len()).find(|&i| archive.name_for_index(i).is_some_and(same)).ok_or_else(|| Error::MissingPart(part.into()))?;
        let found = archive.by_index_raw(index).map_err(damaged)?;
        let size = found.size();
        if found.compression() != zip::CompressionMethod::Stored {
            return Ok(Stream::Packed(Packed { file: self.file.clone(), index, size }));
        }
        let start = found.data_start().ok_or_else(|| damaged(()))? as usize;
        let place = start..start.checked_add(size as usize).filter(|&end| end <= self.file.len()).ok_or_else(|| damaged(()))?;
        drop(found);
        Ok(Stream::Here(self.file.clone(), place))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn deck() -> Deck {
        let file = format!("{}/tests/fixtures/06-media.pptx", env!("CARGO_MANIFEST_DIR"));
        Deck::open(std::fs::read(file).unwrap()).unwrap()
    }

    #[test]
    fn a_part_is_the_same_by_pieces() {
        let deck = deck();
        for part in ["ppt/media/media1.mp4", "ppt/media/media2.wav"] {
            let whole = deck.bytes(part).unwrap().unwrap();
            let read = match deck.stream(part).unwrap() {
                Stream::Here(all, at) => all[at].to_vec(),
                Stream::Packed(packed) => {
                    let mut out = Vec::new();
                    packed.unpack(&mut out).unwrap();
                    out
                }
            };
            assert_eq!(read, whole, "{part}");
        }
        assert!(deck.stream("ppt/media/none.mp4").is_err());
    }
}
