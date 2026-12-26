//! Printing. The pages come drawn from the process that reads, at the size of the paper, so the printer and its driver never
//! see the PDF, nor the PDF the printer.

use std::path::Path;

use pdf::facts::Shot;
use pdf::pdfium::Bitmap;
use pdf::session::Source;
use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::{GlobalFree, HGLOBAL, HWND};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::Xps::{AbortDoc, EndDoc, EndPage, StartDocW, StartPage, DOCINFOW};
use windows::Win32::UI::Controls::Dialogs::*;

use crate::error::{Code, Error, Result};
use crate::trouble;

/// More points on paper than this are not worth their weight on the way to the printer.
const FINEST: i32 = 300;
/// What the process that draws has for one picture.
const PIXELS: usize = 15_000_000;

struct Printer {
    dc: HDC,
    pages: Vec<usize>,
    file: Option<HSTRING>,
}

impl Drop for Printer {
    fn drop(&mut self) {
        let _ = unsafe { DeleteDC(self.dc) };
    }
}

/// The dialog of Windows. None when the person cancels.
fn choose(parent: isize, count: usize, current: usize) -> Result<Option<Printer>> {
    if let Some(file) = trouble::paper() {
        let dc = unsafe { CreateDCW(w!("WINSPOOL"), w!("Microsoft Print to PDF"), PCWSTR::null(), None) };
        return Ok(Some(Printer { dc, pages: (0..count).collect(), file: Some(HSTRING::from(file.as_path())) }));
    }
    const RANGES: usize = 20;
    let shown = std::thread::spawn(move || unsafe {
        let mut ranges = [PRINTPAGERANGE { nFromPage: 1, nToPage: count as u32 }; RANGES];
        let mut asked = PRINTDLGEXW {
            lStructSize: size_of::<PRINTDLGEXW>() as u32,
            hwndOwner: HWND(parent as *mut _),
            Flags: PD_ALLPAGES | PD_RETURNDC | PD_USEDEVMODECOPIESANDCOLLATE | PD_NOSELECTION,
            nPageRanges: 1,
            nMaxPageRanges: RANGES as u32,
            lpPageRanges: ranges.as_mut_ptr(),
            nMinPage: 1,
            nMaxPage: count as u32,
            nCopies: 1,
            nStartPage: START_PAGE_GENERAL,
            ..Default::default()
        };
        let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_APARTMENTTHREADED);
        let shown = PrintDlgExW(&mut asked);
        windows::Win32::System::Com::CoUninitialize();
        for memory in [asked.hDevMode, asked.hDevNames] {
            if memory != HGLOBAL::default() {
                let _ = GlobalFree(Some(memory));
            }
        }
        shown.map_err(|e| Error::new(Code::NoDialog, e))?;
        let dc = asked.hDC;
        if asked.dwResultAction != PD_RESULT_PRINT || dc.is_invalid() {
            if !dc.is_invalid() {
                let _ = DeleteDC(dc);
            }
            return Ok(None);
        }
        let pages = if asked.Flags.0 & PD_CURRENTPAGE.0 != 0 {
            vec![current.min(count - 1)]
        } else if asked.Flags.0 & PD_PAGENUMS.0 != 0 {
            let chosen = ranges.iter().take(asked.nPageRanges as usize);
            chosen.flat_map(|r| (r.nFromPage.max(1) as usize - 1)..(r.nToPage as usize).min(count)).collect()
        } else {
            (0..count).collect()
        };
        Ok(Some((dc.0 as isize, pages)))
    });
    let chosen: Result<Option<(isize, Vec<usize>)>> = shown.join().map_err(|_| Error::new(Code::NoDialog, "panic"))?;
    Ok(chosen?.map(|(dc, pages)| Printer { dc: HDC(dc as *mut _), pages, file: None }))
}

pub fn print(parent: isize, name: &str, file: &Source, current: usize, only: Option<Vec<usize>>) -> Result<bool> {
    let pages = only.unwrap_or_else(|| (0..file.pages()).collect());
    if pages.is_empty() {
        return Ok(false);
    }
    let current = pages.iter().position(|&p| p == current).unwrap_or(0);
    let Some(printer) = choose(parent, pages.len(), current)? else { return Ok(false) };
    if printer.dc.is_invalid() {
        return Err(Error::new(Code::NoDialog, "no printer"));
    }
    let title = HSTRING::from(Path::new(name).as_os_str());
    let output = printer.file.as_ref().map_or(PCWSTR::null(), |f| PCWSTR(f.as_ptr()));
    let document = DOCINFOW { cbSize: size_of::<DOCINFOW>() as i32, lpszDocName: PCWSTR(title.as_ptr()), lpszOutput: output, ..Default::default() };
    let failed = |what: &str| Error::unknown(format!("{what}: {}", windows::core::Error::from_win32()));
    if unsafe { StartDocW(printer.dc, &document) } <= 0 {
        return Err(failed("the printer does not take the document"));
    }
    for &page in &printer.pages {
        if let Err(error) = put(printer.dc, file, pages[page]) {
            unsafe { AbortDoc(printer.dc) };
            return Err(error);
        }
    }
    if unsafe { EndDoc(printer.dc) } <= 0 {
        return Err(failed("the printer does not finish"));
    }
    Ok(true)
}

/// At its real size, or smaller if it does not fit, turned if that way it fits better, and in the middle.
fn put(dc: HDC, file: &Source, page: usize) -> Result<()> {
    let ask = |what| unsafe { GetDeviceCaps(Some(dc), what) };
    let (room_w, room_h) = (ask(HORZRES) as f64, ask(VERTRES) as f64);
    let (dots_x, dots_y) = (ask(LOGPIXELSX) as f64, ask(LOGPIXELSY) as f64);
    let [mut w, mut h] = file.info.sizes[page].map(f64::from);
    let turn = if (w > h) == (room_w > room_h) { 0 } else { 90 };
    if turn != 0 {
        std::mem::swap(&mut w, &mut h);
    }
    let (w, h) = (w / 72.0 * dots_x, h / 72.0 * dots_y);
    let scale = (room_w / w).min(room_h / h).min(1.0);
    let (w, h) = ((w * scale).round().max(1.0), (h * scale).round().max(1.0));
    let fine = (FINEST as f64 / dots_x).min(1.0).min((PIXELS as f64 / (w * h)).sqrt());
    let picture = file.shoot(&Shot { page, turn, width: (w * fine).round().max(1.0) as usize, ..Shot::default() })?;
    let failed = || Error::unknown(format!("page {} did not reach the printer: {}", page + 1, windows::core::Error::from_win32()));
    unsafe {
        if StartPage(dc) <= 0 {
            return Err(failed());
        }
        let (row, bits) = packed(&picture);
        let head = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: picture.width as i32,
                biHeight: picture.height as i32,
                biPlanes: 1,
                biBitCount: 24,
                biCompression: BI_RGB.0,
                biSizeImage: (row * picture.height) as u32,
                ..Default::default()
            },
            ..Default::default()
        };
        SetStretchBltMode(dc, HALFTONE);
        let (left, top) = (((room_w - w) / 2.0) as i32, ((room_h - h) / 2.0) as i32);
        let (wide, high) = (picture.width as i32, picture.height as i32);
        let sent = StretchDIBits(
            dc, left, top, w as i32, h as i32, 0, 0, wide, high, Some(bits.as_ptr().cast()), &head, DIB_RGB_COLORS, SRCCOPY,
        );
        if sent == 0 || EndPage(dc) <= 0 {
            return Err(failed());
        }
    }
    Ok(())
}

/// Three bytes for each point and from the bottom up, which is what every driver takes. Answers also the length of a row.
fn packed(picture: &Bitmap) -> (usize, Vec<u8>) {
    let row = (picture.width * 3).next_multiple_of(4);
    let mut out = vec![0u8; row * picture.height];
    for (from, to) in picture.pixels.chunks_exact(picture.width * 4).rev().zip(out.chunks_exact_mut(row)) {
        for (p, q) in from.as_chunks::<4>().0.iter().zip(to.as_chunks_mut::<3>().0) {
            q.copy_from_slice(&p[..3]);
        }
    }
    (row, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_are_turned_over_and_filled() {
        let picture = Bitmap { width: 1, height: 2, pixels: vec![1, 2, 3, 0, 4, 5, 6, 0] };
        assert_eq!(packed(&picture), (4, vec![4, 5, 6, 0, 1, 2, 3, 0]));
    }
}
