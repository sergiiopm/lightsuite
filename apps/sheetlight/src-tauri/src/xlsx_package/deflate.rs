//! Compression of a big part in several threads: a sheet with two million cells takes a second in
//! one. The pieces are compressed on their own, and one after another they are a normal stream.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use flate2::{Compress, Compression, FlushCompress, Status};

const PIECE: usize = 1 << 20;
const MAX_THREADS: usize = 8;

/// A zip with only this part, from which it can be copied as it is. `None` when it is not worth it.
pub(super) fn zip_of(name: &str, data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < 2 * PIECE || u32::try_from(data.len()).is_err() || name.len() > usize::from(u16::MAX) {
        return None;
    }
    let pieces: Vec<&[u8]> = data.chunks(PIECE).collect();
    type Piece = (Vec<u8>, crc32fast::Hasher);
    let done: Vec<Mutex<Option<Piece>>> = pieces.iter().map(|_| Mutex::new(None)).collect();
    let next = AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).min(MAX_THREADS).min(pieces.len());
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let at = next.fetch_add(1, Ordering::Relaxed);
                let Some(piece) = pieces.get(at) else { break };
                let mut crc = crc32fast::Hasher::new();
                crc.update(piece);
                let out = compress(piece, at + 1 == pieces.len());
                if let (Some(out), Ok(mut slot)) = (out, done[at].lock()) {
                    *slot = Some((out, crc));
                }
            });
        }
    });
    let mut stream = Vec::with_capacity(data.len() / 4);
    let mut crc = crc32fast::Hasher::new();
    for slot in done {
        let (out, piece) = slot.into_inner().ok()??;
        stream.extend_from_slice(&out);
        crc.combine(&piece);
    }
    let packed = u32::try_from(stream.len()).ok()?;

    // Version, flags (names in UTF-8), deflate, 1 January 1980, CRC, sizes and length of the name.
    let mut head = Vec::new();
    for field in [20u16, 0x0800, 8, 0, 0x21] {
        head.extend_from_slice(&field.to_le_bytes());
    }
    for field in [crc.finalize(), packed, data.len() as u32] {
        head.extend_from_slice(&field.to_le_bytes());
    }
    head.extend_from_slice(&(name.len() as u16).to_le_bytes());
    head.extend_from_slice(&0u16.to_le_bytes());

    let mut zip = Vec::with_capacity(stream.len() + 2 * name.len() + 128);
    zip.extend_from_slice(b"PK\x03\x04");
    zip.extend_from_slice(&head);
    zip.extend_from_slice(name.as_bytes());
    zip.append(&mut stream);
    let directory = u32::try_from(zip.len()).ok()?;
    zip.extend_from_slice(b"PK\x01\x02\x14\x00");
    zip.extend_from_slice(&head);
    // No comment, first disk, no attributes, and the part is at the start.
    zip.extend_from_slice(&[0; 14]);
    zip.extend_from_slice(name.as_bytes());
    let size = u32::try_from(zip.len()).ok()? - directory;
    zip.extend_from_slice(b"PK\x05\x06\0\0\0\0\x01\0\x01\0");
    zip.extend_from_slice(&size.to_le_bytes());
    zip.extend_from_slice(&directory.to_le_bytes());
    zip.extend_from_slice(&[0; 2]);
    Some(zip)
}

fn compress(piece: &[u8], last: bool) -> Option<Vec<u8>> {
    let mut encoder = Compress::new(Compression::default(), false);
    // Up to a whole byte, and without the mark of the end if there are more pieces.
    let flush = if last { FlushCompress::Finish } else { FlushCompress::Sync };
    let mut out = Vec::with_capacity(piece.len() / 3 + 1024);
    loop {
        let read = encoder.total_in() as usize;
        let status = encoder.compress_vec(&piece[read..], &mut out, flush).ok()?;
        // With room left it has written all it had.
        let complete = if last { status == Status::StreamEnd } else { encoder.total_in() as usize == piece.len() && out.len() < out.capacity() };
        if complete {
            return Some(out);
        }
        out.reserve(piece.len() / 3 + 1024);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn back(data: &[u8]) -> usize {
        let part = zip_of("xl/año.xml", data).unwrap();
        let size = part.len();
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(part)).unwrap();
        let mut file = zip.by_name("xl/año.xml").unwrap();
        assert_eq!((file.size(), file.compression()), (data.len() as u64, zip::CompressionMethod::Deflated));
        let mut read = Vec::new();
        // The reader checks the CRC.
        file.read_to_end(&mut read).unwrap();
        assert!(read == data);
        size
    }

    #[test]
    fn the_part_reads_back() {
        let digits: Vec<u8> = (0..700_000u32).flat_map(|i| (i.wrapping_mul(2_654_435_761) >> 12).to_string().into_bytes()).collect();
        assert!(back(&digits) < digits.len() * 2 / 3);
        assert!(back(&vec![b'a'; 3 * PIECE]) < 20_000);
        // It does not compress, so it takes more room than expected.
        let mut seed = 1u64;
        let noise = std::iter::repeat_with(|| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 56) as u8
        });
        let noise: Vec<u8> = noise.take(2 * PIECE + 1).collect();
        back(&noise);
        assert!(zip_of("a", &digits[..PIECE]).is_none());
    }
}
