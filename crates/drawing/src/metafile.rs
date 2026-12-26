//! Pictures that no browser draws: Windows metafiles and TIFF. Windows itself draws them, on a PNG with their
//! transparency. Without Windows they are left as they are.

/// The picture as the page can show it, and its type.
pub fn drawable(bytes: Vec<u8>, mime: String) -> (Vec<u8>, String) {
    let is_metafile = bytes.starts_with(&[1, 0, 0, 0]) && bytes.get(40..44) == Some(b" EMF") || bytes.starts_with(&[0xD7, 0xCD, 0xC6, 0x9A]);
    let is_tiff = bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*");
    // A metafile without its size at the front is only known by its type.
    let is_bare = mime.ends_with("wmf") && bytes.starts_with(&[1, 0, 9, 0]);
    if !(is_metafile || is_tiff || is_bare) {
        return (bytes, mime);
    }
    match system::png(&bytes) {
        Some(png) => (png, "image/png".into()),
        None => (bytes, mime),
    }
}

#[cfg(windows)]
mod system {
    use std::ffi::c_void;
    use std::ptr::null_mut;
    use std::sync::OnceLock;

    type Handle = *mut c_void;
    #[repr(C)]
    struct Startup {
        version: u32,
        callback: Handle,
        no_thread: i32,
        no_codecs: i32,
    }
    #[repr(C)]
    struct Guid(u32, u16, u16, [u8; 8]);
    #[link(name = "gdiplus")]
    extern "system" {
        fn GdiplusStartup(token: *mut usize, input: *const Startup, output: Handle) -> i32;
        fn GdipLoadImageFromStream(stream: Handle, image: *mut Handle) -> i32;
        fn GdipGetImageWidth(image: Handle, width: *mut u32) -> i32;
        fn GdipGetImageHeight(image: Handle, height: *mut u32) -> i32;
        fn GdipGetImageType(image: Handle, kind: *mut i32) -> i32;
        fn GdipCreateBitmapFromScan0(width: i32, height: i32, stride: i32, format: i32, scan: Handle, bitmap: *mut Handle) -> i32;
        fn GdipGetImageGraphicsContext(image: Handle, graphics: *mut Handle) -> i32;
        fn GdipSetSmoothingMode(graphics: Handle, mode: i32) -> i32;
        fn GdipSetTextRenderingHint(graphics: Handle, hint: i32) -> i32;
        fn GdipSetInterpolationMode(graphics: Handle, mode: i32) -> i32;
        fn GdipConvertToEmfPlus(graphics: Handle, metafile: Handle, done: *mut i32, kind: i32, description: Handle, out: *mut Handle) -> i32;
        fn GdipDrawImageRectI(graphics: Handle, image: Handle, x: i32, y: i32, width: i32, height: i32) -> i32;
        fn GdipSaveImageToStream(image: Handle, stream: Handle, encoder: *const Guid, parameters: Handle) -> i32;
        fn GdipDeleteGraphics(graphics: Handle) -> i32;
        fn GdipDisposeImage(image: Handle) -> i32;
    }
    #[link(name = "ole32")]
    extern "system" {
        fn CreateStreamOnHGlobal(memory: Handle, delete: i32, stream: *mut Handle) -> i32;
        fn GetHGlobalFromStream(stream: Handle, memory: *mut Handle) -> i32;
    }
    #[link(name = "shlwapi")]
    extern "system" {
        fn SHCreateMemStream(bytes: *const u8, size: u32) -> Handle;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalLock(memory: Handle) -> *const u8;
        fn GlobalUnlock(memory: Handle) -> i32;
        fn GlobalSize(memory: Handle) -> usize;
    }

    const PNG: Guid = Guid(0x557C_F406, 0x1A04, 0x11D3, [0x9A, 0x73, 0, 0, 0xF8, 0x1E, 0xF3, 0x2E]);
    /// Metafiles have lines and letters, so they are drawn larger than most slides show them.
    const LONG: f64 = 1600.0;
    const LARGEST: u32 = 12_000;

    /// Gives back what it holds when it goes.
    struct Held(Handle, unsafe fn(Handle));
    impl Drop for Held {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: each one is made with the function that ends it, and only once.
                unsafe { self.1(self.0) }
            }
        }
    }
    unsafe fn release(stream: Handle) {
        // `IUnknown::Release` is the third of any COM object.
        let table = unsafe { *stream.cast::<*const unsafe extern "system" fn(Handle) -> u32>() };
        unsafe { (*table.add(2))(stream) };
    }
    unsafe fn dispose(image: Handle) {
        unsafe { GdipDisposeImage(image) };
    }
    unsafe fn delete(graphics: Handle) {
        unsafe { GdipDeleteGraphics(graphics) };
    }

    fn ready() -> bool {
        static READY: OnceLock<bool> = OnceLock::new();
        *READY.get_or_init(|| {
            let mut token = 0;
            let input = Startup { version: 1, callback: null_mut(), no_thread: 0, no_codecs: 0 };
            // SAFETY: it is never shut down, so what it gives lasts as long as the process.
            unsafe { GdiplusStartup(&mut token, &input, null_mut()) == 0 }
        })
    }

    /// Whether an EMF has a picture with transparency, such as the icon of an embedded file. The new records lose it.
    fn translucent(bytes: &[u8]) -> bool {
        const ALPHA_BLEND: u32 = 114;
        let word = |at: usize| Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
        let mut at = 0;
        while let (Some(kind), Some(size)) = (word(at), word(at + 4)) {
            if kind == ALPHA_BLEND {
                return true;
            }
            if size < 8 {
                break;
            }
            at += size as usize;
        }
        false
    }

    pub fn png(bytes: &[u8]) -> Option<Vec<u8>> {
        if !ready() {
            return None;
        }
        let ok = |status: i32| (status == 0).then_some(());
        // SAFETY: plain calls of the flat interface of GDI+, with every result looked at and every object in a `Held`.
        unsafe {
            let from = Held(SHCreateMemStream(bytes.as_ptr(), u32::try_from(bytes.len()).ok()?), release);
            if from.0.is_null() {
                return None;
            }
            let mut image = Held(null_mut(), dispose);
            ok(GdipLoadImageFromStream(from.0, &mut image.0))?;
            let (mut w, mut h, mut kind) = (0, 0, 0);
            ok(GdipGetImageWidth(image.0, &mut w))?;
            ok(GdipGetImageHeight(image.0, &mut h))?;
            ok(GdipGetImageType(image.0, &mut kind))?;
            if w == 0 || h == 0 || w > LARGEST * 10 || h > LARGEST * 10 {
                return None;
            }
            const METAFILE: i32 = 2;
            let scale = if kind == METAFILE { LONG / f64::from(w.max(h)) } else { 1.0 };
            let [w, h] = [w, h].map(|v| (f64::from(v) * scale).round().clamp(1.0, f64::from(LARGEST)) as i32);
            const ARGB: i32 = 0x0026_200A;
            let mut page = Held(null_mut(), dispose);
            ok(GdipCreateBitmapFromScan0(w, h, 0, ARGB, null_mut(), &mut page.0))?;
            {
                let mut pen = Held(null_mut(), delete);
                ok(GdipGetImageGraphicsContext(page.0, &mut pen.0))?;
                const SMOOTH: i32 = 4;
                const BICUBIC: i32 = 7;
                GdipSetSmoothingMode(pen.0, SMOOTH);
                GdipSetTextRenderingHint(pen.0, SMOOTH);
                GdipSetInterpolationMode(pen.0, BICUBIC);
                if kind == METAFILE && !translucent(bytes) {
                    // The old records draw without smoothing and leave no transparency; turned into the new ones they do.
                    const NEW_ONLY: i32 = 4;
                    let mut better = Held(null_mut(), dispose);
                    if GdipConvertToEmfPlus(pen.0, image.0, null_mut(), NEW_ONLY, null_mut(), &mut better.0) == 0 && !better.0.is_null() {
                        std::mem::swap(&mut image, &mut better);
                    }
                }
                ok(GdipDrawImageRectI(pen.0, image.0, 0, 0, w, h))?;
            }
            let mut to = Held(null_mut(), release);
            ok(CreateStreamOnHGlobal(null_mut(), 1, &mut to.0))?;
            ok(GdipSaveImageToStream(page.0, to.0, &PNG, null_mut()))?;
            let mut memory = null_mut();
            ok(GetHGlobalFromStream(to.0, &mut memory))?;
            let size = GlobalSize(memory);
            let start = GlobalLock(memory);
            if start.is_null() {
                return None;
            }
            let png = std::slice::from_raw_parts(start, size).to_vec();
            GlobalUnlock(memory);
            // The memory is a bit larger than what was written.
            let end = png.windows(8).rposition(|w| w == b"IEND\xAEB`\x82")? + 8;
            Some(png[..end].to_vec())
        }
    }
}

#[cfg(not(windows))]
mod system {
    pub fn png(_: &[u8]) -> Option<Vec<u8>> {
        None
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// Twelve white and black pixels, without compression.
    fn tiff() -> Vec<u8> {
        let tags: [(u16, u16, u32); 9] = [(256, 3, 4), (257, 3, 3), (258, 3, 8), (259, 3, 1), (262, 3, 1), (273, 4, 122), (277, 3, 1), (278, 3, 3), (279, 4, 12)];
        let mut b = b"II*\0\x08\0\0\0\x09\0".to_vec();
        for (tag, kind, value) in tags {
            b.extend([tag.to_le_bytes(), kind.to_le_bytes()].concat());
            b.extend([1u32.to_le_bytes(), value.to_le_bytes()].concat());
        }
        b.extend([0; 4]);
        b.extend([255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0]);
        b
    }

    #[test]
    fn windows_draws_what_the_browser_does_not() {
        let (png, kind) = drawable(tiff(), "image/tiff".into());
        assert_eq!(kind, "image/png");
        // Its size is in the header of the PNG.
        assert_eq!((&png[1..4], &png[16..24]), (&b"PNG"[..], &[0, 0, 0, 4, 0, 0, 0, 3][..]));
        // A cut one stays as it was, and so does what the browser knows.
        for bytes in [tiff()[..40].to_vec(), b"\x89PNG".to_vec()] {
            assert_eq!(drawable(bytes.clone(), "image/x".into()), (bytes, "image/x".into()));
        }
    }
}
