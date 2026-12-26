//! `http://prooflight-media.localhost/<document>/<sheet>?w=<pixels>`: the picture of a page, `w` pixels wide. With `part=x,y,w,h`
//! only that part of it. Of a proof, `/<document>/<token>/<page>`. As BMP, because packing it would take longer than drawing it.

use pdf::facts::Shot;
use pdf::pdfium::Bitmap;
use tauri::http::{header, Request, Response, StatusCode};

use crate::documents::Store;
use crate::error::{Code, Result};

pub const SCHEME: &str = "prooflight-media";

pub fn respond(store: &Store, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let builder = Response::builder().header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    let response = match picture(store, request.uri().path(), request.uri().query().unwrap_or_default()) {
        // The page keeps what it shows. An address says everything that changes the picture, so it could be kept, but not on disk.
        Ok(bitmap) => builder.header(header::CONTENT_TYPE, "image/bmp").header(header::CACHE_CONTROL, "no-store").body(bmp(&bitmap)),
        Err(_) => builder.status(StatusCode::NOT_FOUND).body(Vec::new()),
    };
    response.unwrap_or_default()
}

fn picture(store: &Store, path: &str, query: &str) -> Result<Bitmap> {
    let asked = |name: &str| query.split('&').find_map(|p| p.strip_prefix(name)?.strip_prefix('='));
    let width = asked("w").and_then(|w| w.parse().ok()).ok_or(Code::NotFound)?;
    let part = asked("part").and_then(|p| {
        let numbers: Vec<usize> = p.split(',').filter_map(|n| n.parse().ok()).collect();
        <[usize; 4]>::try_from(numbers).ok()
    });
    let shot = Shot { width, part, ..Shot::default() };
    match path.trim_start_matches('/').split('/').collect::<Vec<_>>()[..] {
        [id, sheet] => store.shoot(id, sheet.parse().map_err(|_| Code::NotFound)?, shot),
        [id, token, page] => {
            let (token, page) = (token.parse().map_err(|_| Code::NotFound)?, page.parse().map_err(|_| Code::NotFound)?);
            Ok(store.proof(id, token)?.shoot(&Shot { page, ..shot })?)
        }
        _ => Err(Code::NotFound.into()),
    }
}

/// From top to bottom, blue, green, red and one unused: exactly what PDFium draws.
fn bmp(bitmap: &Bitmap) -> Vec<u8> {
    const HEAD: usize = 54;
    let mut out = Vec::with_capacity(HEAD + bitmap.pixels.len());
    let size = (HEAD + bitmap.pixels.len()) as u32;
    out.extend(b"BM");
    out.extend(size.to_le_bytes());
    out.extend([0; 4]);
    out.extend((HEAD as u32).to_le_bytes());
    out.extend(40u32.to_le_bytes());
    out.extend((bitmap.width as i32).to_le_bytes());
    out.extend((-(bitmap.height as i32)).to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(32u16.to_le_bytes());
    out.extend([0; 24]);
    out.extend(&bitmap.pixels);
    out
}
