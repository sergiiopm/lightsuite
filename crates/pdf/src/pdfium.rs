//! The part of PDFium's C interface the app needs, loaded from `pdfium.dll` when it runs.
//!
//! PDFium is not thread safe, and its state is global to the process. [`Engine`] is neither `Send`
//! nor `Sync`: to draw several pages at once, run several reading processes (see [`crate::child`]).

use crate::word::read::Matrix;
use crate::{limits, Error, Result};
use std::collections::{BTreeMap, HashMap};
use std::ffi::{c_char, c_int, c_uint, c_ulong, c_void, CString};
use std::marker::PhantomData;
use std::path::Path;

pub(crate) type Ptr = *mut c_void;
/// Left, top, right, bottom, as PDFium orders them.
pub(crate) type Float4 = [f32; 4];

macro_rules! api {
    ($($name:ident($($arg:ty),*) $(-> $ret:ty)?;)*) => {
        #[allow(non_snake_case)]
        pub(crate) struct Api { $(pub(crate) $name: unsafe extern "system" fn($($arg),*) $(-> $ret)?,)* _library: libloading::Library }
        impl Api {
            unsafe fn load(library: libloading::Library) -> std::result::Result<Api, libloading::Error> {
                Ok(Api { $($name: *library.get(concat!(stringify!($name), "\0").as_bytes())?,)* _library: library })
            }
        }
    };
}

api! {
    FPDF_InitLibrary();
    FPDF_DestroyLibrary();
    FPDF_LoadMemDocument64(*const c_void, usize, *const c_char) -> Ptr;
    FPDF_CloseDocument(Ptr);
    FPDF_GetLastError() -> c_ulong;
    FPDF_GetPageCount(Ptr) -> c_int;
    FPDF_GetPageSizeByIndexF(Ptr, c_int, *mut [f32; 2]) -> c_int;
    FPDF_LoadPage(Ptr, c_int) -> Ptr;
    FPDF_ClosePage(Ptr);
    FPDFBitmap_CreateEx(c_int, c_int, c_int, *mut c_void, c_int) -> Ptr;
    FPDFBitmap_FillRect(Ptr, c_int, c_int, c_int, c_int, c_uint) -> c_int;
    FPDFBitmap_Destroy(Ptr);
    FPDF_RenderPageBitmap(Ptr, Ptr, c_int, c_int, c_int, c_int, c_int, c_int);
    FPDFText_LoadPage(Ptr) -> Ptr;
    FPDFText_ClosePage(Ptr);
    FPDFText_CountChars(Ptr) -> c_int;
    FPDFText_GetText(Ptr, c_int, c_int, *mut u16) -> c_int;
    FPDFText_FindStart(Ptr, *const u16, c_ulong, c_int) -> Ptr;
    FPDFText_FindNext(Ptr) -> c_int;
    FPDFText_FindClose(Ptr);
    FPDFText_GetSchResultIndex(Ptr) -> c_int;
    FPDFText_GetSchCount(Ptr) -> c_int;
    FPDFText_CountRects(Ptr, c_int, c_int) -> c_int;
    FPDFText_GetRect(Ptr, c_int, *mut f64, *mut f64, *mut f64, *mut f64) -> c_int;
    FPDFDOC_InitFormFillEnvironment(Ptr, *mut FormInfo) -> Ptr;
    FPDFDOC_ExitFormFillEnvironment(Ptr);
    FPDF_FFLDraw(Ptr, Ptr, Ptr, c_int, c_int, c_int, c_int, c_int, c_int);
    FPDFPage_GetAnnotCount(Ptr) -> c_int;
    FPDFPage_GetAnnot(Ptr, c_int) -> Ptr;
    FPDFPage_CloseAnnot(Ptr);
    FPDFAnnot_GetSubtype(Ptr) -> c_int;
    FPDFLink_Enumerate(Ptr, *mut c_int, *mut Ptr) -> c_int;
    FPDFLink_GetDest(Ptr, Ptr) -> Ptr;
    FPDFLink_GetAction(Ptr) -> Ptr;
    FPDFAction_GetType(Ptr) -> c_ulong;
    FPDFDest_GetDestPageIndex(Ptr, Ptr) -> c_int;
    FPDF_SaveAsCopy(Ptr, *mut FileWrite, c_ulong) -> c_int;
    FPDFText_GetUnicode(Ptr, c_int) -> c_uint;
    FPDFText_GetLooseCharBox(Ptr, c_int, *mut Float4) -> c_int;
    FPDFText_IsGenerated(Ptr, c_int) -> c_int;
    FPDF_GetPageBoundingBox(Ptr, *mut Float4) -> c_int;
    FPDFPage_GetRotation(Ptr) -> c_int;
    FPDFAnnot_GetFormFieldName(Ptr, Ptr, *mut u16, c_ulong) -> c_ulong;
    FPDFAnnot_GetFormFieldAlternateName(Ptr, Ptr, *mut u16, c_ulong) -> c_ulong;
    FPDFAnnot_GetFormFieldValue(Ptr, Ptr, *mut u16, c_ulong) -> c_ulong;
    FPDFAnnot_GetFormFieldType(Ptr, Ptr) -> c_int;
    FPDFAnnot_GetFormFieldFlags(Ptr, Ptr) -> c_int;
    FPDFAnnot_GetOptionCount(Ptr, Ptr) -> c_int;
    FPDFAnnot_GetOptionLabel(Ptr, Ptr, c_int, *mut u16, c_ulong) -> c_ulong;
    FPDFAnnot_GetFontSize(Ptr, Ptr, *mut f32) -> c_int;
    FPDFAnnot_GetNumberValue(Ptr, *const c_char, *mut f32) -> c_int;
    FPDFAnnot_GetStringValue(Ptr, *const c_char, *mut u16, c_ulong) -> c_ulong;
    FPDFAnnot_GetRect(Ptr, *mut Float4) -> c_int;
    FPDFAnnot_GetColor(Ptr, c_int, *mut c_uint, *mut c_uint, *mut c_uint, *mut c_uint) -> c_int;
    FPDFAnnot_CountAttachmentPoints(Ptr) -> usize;
    FPDFAnnot_GetAttachmentPoints(Ptr, usize, *mut [f32; 8]) -> c_int;
    FPDFAnnot_GetFlags(Ptr) -> c_int;
    FPDFAnnot_SetFlags(Ptr, c_int) -> c_int;
    FPDFLink_GetAnnotRect(Ptr, *mut Float4) -> c_int;
    FPDFAction_GetDest(Ptr, Ptr) -> Ptr;
    FPDFAction_GetURIPath(Ptr, Ptr, *mut u8, c_ulong) -> c_ulong;
    FPDFDest_GetLocationInPage(Ptr, *mut c_int, *mut c_int, *mut c_int, *mut f32, *mut f32, *mut f32) -> c_int;
    FPDFBookmark_GetFirstChild(Ptr, Ptr) -> Ptr;
    FPDFBookmark_GetNextSibling(Ptr, Ptr) -> Ptr;
    FPDFBookmark_GetTitle(Ptr, *mut u16, c_ulong) -> c_ulong;
    FPDFBookmark_GetDest(Ptr, Ptr) -> Ptr;
    FPDFBookmark_GetAction(Ptr) -> Ptr;
    FPDFBookmark_GetCount(Ptr) -> c_int;
    FPDF_GetPageLabel(Ptr, c_int, *mut u16, c_ulong) -> c_ulong;
    FPDF_GetMetaText(Ptr, *const c_char, *mut u16, c_ulong) -> c_ulong;
    FPDF_GetSignatureCount(Ptr) -> c_int;
    FPDF_GetDocPermissions(Ptr) -> c_ulong;
    FPDF_GetFormType(Ptr) -> c_int;
    FPDFPage_CountObjects(Ptr) -> c_int;
    FPDFPage_GetObject(Ptr, c_int) -> Ptr;
    FPDFPageObj_GetType(Ptr) -> c_int;
    FPDFPageObj_GetMatrix(Ptr, *mut Matrix) -> c_int;
    FPDFPageObj_GetBounds(Ptr, *mut f32, *mut f32, *mut f32, *mut f32) -> c_int;
    FPDFPageObj_GetFillColor(Ptr, *mut c_uint, *mut c_uint, *mut c_uint, *mut c_uint) -> c_int;
    FPDFPageObj_GetStrokeColor(Ptr, *mut c_uint, *mut c_uint, *mut c_uint, *mut c_uint) -> c_int;
    FPDFPageObj_GetStrokeWidth(Ptr, *mut f32) -> c_int;
    FPDFPageObj_SetIsActive(Ptr, c_int) -> c_int;
    FPDFPath_CountSegments(Ptr) -> c_int;
    FPDFPath_GetPathSegment(Ptr, c_int) -> Ptr;
    FPDFPath_GetDrawMode(Ptr, *mut c_int, *mut c_int) -> c_int;
    FPDFPathSegment_GetPoint(Ptr, *mut f32, *mut f32) -> c_int;
    FPDFPathSegment_GetType(Ptr) -> c_int;
    FPDFPathSegment_GetClose(Ptr) -> c_int;
    FPDFFormObj_CountObjects(Ptr) -> c_int;
    FPDFFormObj_GetObject(Ptr, c_ulong) -> Ptr;
    FPDFImageObj_GetImagePixelSize(Ptr, *mut c_uint, *mut c_uint) -> c_int;
    FPDFImageObj_GetImageDataRaw(Ptr, *mut c_void, c_ulong) -> c_ulong;
    FPDFImageObj_GetImageFilterCount(Ptr) -> c_int;
    FPDFImageObj_GetImageFilter(Ptr, c_int, *mut c_void, c_ulong) -> c_ulong;
    FPDFTextObj_GetTextRenderMode(Ptr) -> c_int;
    FPDFTextObj_GetFont(Ptr) -> Ptr;
    FPDFFont_GetBaseFontName(Ptr, *mut u8, usize) -> usize;
    FPDFFont_GetFamilyName(Ptr, *mut u8, usize) -> usize;
    FPDFFont_GetWeight(Ptr) -> c_int;
    FPDFFont_GetFlags(Ptr) -> c_int;
    FPDFText_GetTextObject(Ptr, c_int) -> Ptr;
    FPDFText_GetFontSize(Ptr, c_int) -> f64;
    FPDFText_GetMatrix(Ptr, c_int, *mut Matrix) -> c_int;
    FPDFText_GetCharOrigin(Ptr, c_int, *mut f64, *mut f64) -> c_int;
}

/// `FPDF_FORMFILLINFO`: a version and calls back to us, all empty. Without them nothing in a form can
/// open an address, start a program or run a script. The real structure is smaller than this.
#[repr(C)]
pub(crate) struct FormInfo {
    version: c_int,
    calls: [*mut c_void; 63],
}

#[repr(C)]
pub(crate) struct FileWrite {
    version: c_int,
    write: unsafe extern "system" fn(*mut FileWrite, *const c_void, c_ulong) -> c_int,
    out: Vec<u8>,
}

unsafe extern "system" fn write_block(this: *mut FileWrite, data: *const c_void, size: c_ulong) -> c_int {
    (*this).out.extend_from_slice(std::slice::from_raw_parts(data.cast(), size as usize));
    1
}

/// Left, bottom, right, top, in points from the lower left corner of the page.
pub type Rect = [f64; 4];

#[derive(Debug)]
pub struct Hit {
    pub page: usize,
    pub text: String,
    pub rects: Vec<Rect>,
}

/// What there is on a page, to compare it with the same one of another file.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Seen {
    /// A summary of its text, and how many letters it has.
    pub text: u64,
    pub letters: u64,
    /// The same letters in any order, without spaces. Turning a page changes where PDFium sees the lines end.
    pub loose: u64,
    /// How many notes and fields of each kind, by the numbers of PDFium.
    pub notes: BTreeMap<i64, u64>,
    /// The page to which each link leads. -1 is none, and -2 something that is not a page of this file.
    pub leads: Vec<i64>,
}

pub struct Bitmap {
    pub width: usize,
    pub height: usize,
    /// Red, green, blue, unused.
    pub pixels: Vec<u8>,
}

impl Bitmap {
    pub fn png(&self) -> Result<Vec<u8>> {
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, self.width as u32, self.height as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_compression(png::Compression::Fast);
        let rgb: Vec<u8> = self.pixels.as_chunks::<4>().0.iter().flat_map(|p| [p[0], p[1], p[2]]).collect();
        let failed = |e: png::EncodingError| Error::Engine(e.to_string());
        encoder.write_header().map_err(failed)?.write_image_data(&rgb).map_err(failed)?;
        Ok(out)
    }
}

pub struct Engine {
    api: Api,
    _one_thread: PhantomData<*mut ()>,
}

impl Engine {
    /// `pdfium.dll` at `path`. One engine at a time in each process.
    pub fn load(path: &Path) -> Result<Engine> {
        let failed = |e: libloading::Error| Error::Engine(format!("pdfium.dll: {e}"));
        // SAFETY: the library is PDFium by contract, and the signatures come from its headers.
        unsafe {
            let api = Api::load(libloading::Library::new(path).map_err(failed)?).map_err(failed)?;
            (api.FPDF_InitLibrary)();
            Ok(Engine { api, _one_thread: PhantomData })
        }
    }

    pub fn open(&self, bytes: Vec<u8>, password: Option<&str>) -> Result<Reader<'_>> {
        let password = password.map(CString::new).transpose().map_err(|_| Error::Password)?;
        // SAFETY: the bytes live in the reader, longer than the document made from them.
        let handle = unsafe {
            (self.api.FPDF_LoadMemDocument64)(
                bytes.as_ptr().cast(),
                bytes.len(),
                password.as_ref().map_or(std::ptr::null(), |p| p.as_ptr()),
            )
        };
        if handle.is_null() {
            return Err(match unsafe { (self.api.FPDF_GetLastError)() } {
                4 => Error::Password,
                5 => Error::Refused("protection PDFium does not know".into()),
                code => Error::Damaged(format!("PDFium error {code}")),
            });
        }
        let pages = unsafe { (self.api.FPDF_GetPageCount)(handle) }.max(0) as usize;
        // The boxes of a form are drawn by this other part of PDFium; the page alone leaves them out.
        let mut info = Box::new(FormInfo { version: 1, calls: [std::ptr::null_mut(); 63] });
        let form = unsafe { (self.api.FPDFDOC_InitFormFillEnvironment)(handle, &mut *info) };
        let reader = Reader {
            api: &self.api,
            handle,
            form,
            pages,
            _info: info,
            bytes,
            password: password.and_then(|p| p.into_string().ok()),
            marks: std::cell::OnceCell::new(),
        };
        if pages > limits::PAGES {
            return Err(Error::Refused(format!("{pages} pages, more than the {} allowed", limits::PAGES)));
        }
        Ok(reader)
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        unsafe { (self.api.FPDF_DestroyLibrary)() }
    }
}

pub struct Reader<'e> {
    pub(crate) api: &'e Api,
    pub(crate) handle: Ptr,
    pub(crate) form: Ptr,
    pub(crate) pages: usize,
    _info: Box<FormInfo>,
    bytes: Vec<u8>,
    password: Option<String>,
    marks: std::cell::OnceCell<HashMap<(usize, usize), (String, bool)>>,
}

impl Drop for Reader<'_> {
    fn drop(&mut self) {
        unsafe {
            if !self.form.is_null() {
                (self.api.FPDFDOC_ExitFormFillEnvironment)(self.form);
            }
            (self.api.FPDF_CloseDocument)(self.handle);
        }
    }
}

pub(crate) struct Closing<'a>(pub(crate) &'a Api, pub(crate) Ptr, pub(crate) unsafe extern "system" fn(Ptr));

impl Drop for Closing<'_> {
    fn drop(&mut self) {
        unsafe { (self.2)(self.1) }
    }
}

impl Reader<'_> {
    pub fn pages(&self) -> usize {
        self.pages
    }

    /// Width and height in points, once turned.
    pub fn size(&self, page: usize) -> Result<[f32; 2]> {
        let mut size = [0f32; 2];
        match unsafe { (self.api.FPDF_GetPageSizeByIndexF)(self.handle, page as c_int, &mut size) } {
            0 => Err(Error::Damaged(format!("page {} has no size", page + 1))),
            _ => Ok(size),
        }
    }

    pub(crate) fn page(&self, page: usize) -> Result<Closing<'_>> {
        let handle = unsafe { (self.api.FPDF_LoadPage)(self.handle, page as c_int) };
        if handle.is_null() {
            return Err(Error::Damaged(format!("page {} cannot be read", page + 1)));
        }
        Ok(Closing(self.api, handle, self.api.FPDF_ClosePage))
    }

    /// Pixels a page takes at a scale. Over the limit the scale goes down, so a huge plan still shows.
    pub fn pixels(&self, page: usize, scale: f32) -> Result<(usize, usize)> {
        let [w, h] = self.size(page)?;
        let (w, h) = ((w * scale).max(1.0) as f64, (h * scale).max(1.0) as f64);
        let over = (w * h / limits::PIXELS as f64).sqrt().max(1.0);
        Ok((((w / over).round() as usize).clamp(1, 30_000), ((h / over).round() as usize).clamp(1, 30_000)))
    }

    pub fn draw(&self, page: usize, scale: f32) -> Result<Bitmap> {
        let (width, height) = self.pixels(page, scale)?;
        let mut pixels = vec![255u8; width * height * 4];
        self.draw_into(page, width, height, &mut pixels)?;
        Ok(Bitmap { width, height, pixels })
    }

    /// Draws on memory of the caller, such as memory shared with another process.
    pub fn draw_into(&self, page: usize, width: usize, height: usize, pixels: &mut [u8]) -> Result<()> {
        assert!(pixels.len() >= width * height * 4);
        const BGRX: c_int = 3;
        const ANNOTATIONS: c_int = 0x01;
        const RGB_ORDER: c_int = 0x10;
        let page = self.page(page)?;
        let (w, h) = (width as c_int, height as c_int);
        // SAFETY: the bitmap borrows `pixels`, checked above, and is destroyed before it returns.
        unsafe {
            let bitmap = (self.api.FPDFBitmap_CreateEx)(w, h, BGRX, pixels.as_mut_ptr().cast(), w * 4);
            if bitmap.is_null() {
                return Err(Error::Engine("no memory for the page".into()));
            }
            let bitmap = Closing(page.0, bitmap, self.api.FPDFBitmap_Destroy);
            (self.api.FPDFBitmap_FillRect)(bitmap.1, 0, 0, w, h, 0xFFFF_FFFF);
            (self.api.FPDF_RenderPageBitmap)(bitmap.1, page.1, 0, 0, w, h, 0, ANNOTATIONS | RGB_ORDER);
            if !self.form.is_null() {
                (self.api.FPDF_FFLDraw)(self.form, bitmap.1, page.1, 0, 0, w, h, 0, ANNOTATIONS | RGB_ORDER);
            }
        }
        Ok(())
    }

    pub(crate) fn with_text<T>(&self, page: usize, read: impl FnOnce(Ptr) -> T) -> Result<T> {
        let page = self.page(page)?;
        let text = unsafe { (self.api.FPDFText_LoadPage)(page.1) };
        if text.is_null() {
            return Err(Error::Damaged("the text of the page cannot be read".into()));
        }
        let text = Closing(self.api, text, self.api.FPDFText_ClosePage);
        Ok(read(text.1))
    }

    fn slice(&self, text: Ptr, start: c_int, count: c_int) -> String {
        let mut buffer = vec![0u16; count.max(0) as usize + 1];
        let written = unsafe { (self.api.FPDFText_GetText)(text, start, count, buffer.as_mut_ptr()) };
        buffer.truncate((written - 1).max(0) as usize);
        String::from_utf16_lossy(&buffer)
    }

    pub fn text(&self, page: usize) -> Result<String> {
        self.with_text(page, |text| match unsafe { (self.api.FPDFText_CountChars)(text) } {
            count if count > 0 => self.slice(text, 0, count),
            _ => String::new(),
        })
    }

    pub fn seen(&self, page: usize) -> Result<Seen> {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let text = self.text(page)?;
        let mut sum = DefaultHasher::new();
        text.hash(&mut sum);
        let loose = text.chars().filter(|c| c.is_alphanumeric()).fold(0u64, |all, c| {
            let mut one = DefaultHasher::new();
            c.hash(&mut one);
            all.wrapping_add(one.finish())
        });
        let mut seen = Seen { text: sum.finish(), letters: text.chars().count() as u64, loose, ..Seen::default() };
        let page = self.page(page)?;
        // SAFETY: the notes and links are used while their page is open.
        unsafe {
            for index in 0..(self.api.FPDFPage_GetAnnotCount)(page.1).min(limits::NOTES) {
                let note = (self.api.FPDFPage_GetAnnot)(page.1, index);
                if !note.is_null() {
                    let kind = (self.api.FPDFAnnot_GetSubtype)(note);
                    (self.api.FPDFPage_CloseAnnot)(note);
                    *seen.notes.entry(i64::from(kind)).or_insert(0) += u64::from(kind != 0);
                }
            }
            let (mut at, mut link) = (0, std::ptr::null_mut());
            while seen.leads.len() < limits::NOTES as usize && (self.api.FPDFLink_Enumerate)(page.1, &mut at, &mut link) != 0 {
                let action = (self.api.FPDFLink_GetAction)(link);
                const GO_TO: c_ulong = 1;
                seen.leads.push(if !action.is_null() && !matches!((self.api.FPDFAction_GetType)(action), 0 | GO_TO) {
                    -2
                } else {
                    let place = (self.api.FPDFLink_GetDest)(self.handle, link);
                    let to = if place.is_null() { -1 } else { (self.api.FPDFDest_GetDestPageIndex)(self.handle, place) };
                    // One that is said with a number can be any.
                    usize::try_from(to).ok().filter(|to| *to < self.pages).map_or(-1, |to| to as i64)
                });
            }
        }
        seen.notes.remove(&0);
        Ok(seen)
    }

    /// Every place where `needle` is, without regard to case, with the boxes to mark.
    pub fn find(&self, page: usize, needle: &str) -> Result<Vec<Hit>> {
        let wide: Vec<u16> = needle.encode_utf16().chain([0]).collect();
        self.with_text(page, |text| {
            let mut hits = Vec::new();
            // SAFETY: the handle of the search is closed before the text page.
            unsafe {
                let search = (self.api.FPDFText_FindStart)(text, wide.as_ptr(), 0, 0);
                if search.is_null() {
                    return hits;
                }
                let search = Closing(self.api, search, self.api.FPDFText_FindClose);
                while (self.api.FPDFText_FindNext)(search.1) != 0 {
                    let start = (self.api.FPDFText_GetSchResultIndex)(search.1);
                    let count = (self.api.FPDFText_GetSchCount)(search.1);
                    let rects = (0..(self.api.FPDFText_CountRects)(text, start, count))
                        .filter_map(|i| {
                            let [mut l, mut t, mut r, mut b] = [0f64; 4];
                            ((self.api.FPDFText_GetRect)(text, i, &mut l, &mut t, &mut r, &mut b) != 0).then_some([l, b, r, t])
                        })
                        .collect();
                    hits.push(Hit { page, text: self.slice(text, start, count), rects });
                }
            }
            hits
        })
    }

    /// See [`crate::edit::marks`]. Read once, and only when there is something to mark.
    pub(crate) fn mark(&self, page: usize, index: usize) -> (String, bool) {
        let read = || {
            let password = self.password.as_deref();
            // A damaged one is repaired in the same way when it is saved.
            let file = crate::object::open(&self.bytes, password).or_else(|_| crate::object::open(&self.rescue()?, password));
            file.map(|file| crate::edit::marks(&file)).unwrap_or_default()
        };
        self.marks.get_or_init(read).get(&(page, index)).cloned().unwrap_or_default()
    }

    /// The file as PDFium understands it, written again. Only used to rescue damaged files.
    pub fn rescue(&self) -> Result<Vec<u8>> {
        const NO_INCREMENTAL: c_ulong = 2;
        let mut target = FileWrite { version: 1, write: write_block, out: Vec::new() };
        match unsafe { (self.api.FPDF_SaveAsCopy)(self.handle, &mut target, NO_INCREMENTAL) } {
            0 => Err(Error::Engine("PDFium could not write the file".into())),
            _ => Ok(target.out),
        }
    }
}
