"""Draws pages with PDFium for the comparison of pictures. PDFium writes none of the files judged."""
import ctypes as c

import numpy as np

from .pdfium_probe import load

SQUARE = 8
_lib = None


def _engine():
    global _lib
    if _lib is None:
        _lib = load()
        P, I = c.c_void_p, c.c_int
        for name, result, args in [
            ("FPDF_GetPageWidthF", c.c_float, [P]), ("FPDF_GetPageHeightF", c.c_float, [P]), ("FPDF_CloseDocument", None, [P]),
            ("FPDFBitmap_CreateEx", P, [I, I, I, P, I]), ("FPDFBitmap_Destroy", None, [P]),
            ("FPDF_RenderPageBitmap", None, [P, P, I, I, I, I, I, I]),
            ("FPDF_FFLDraw", None, [P, P, P, I, I, I, I, I, I]), ("FPDFDOC_ExitFormFillEnvironment", None, [P]),
        ]:
            f = getattr(_lib, name)
            f.restype, f.argtypes = result, args
    return _lib


def draw(path, pages, password="", scale=1.0):
    """Pictures of those pages in color, or None for one that cannot be drawn."""
    lib, data = _engine(), path.read_bytes()
    doc = lib.FPDF_LoadMemDocument(data, len(data), password.encode() if password else None)
    if not doc:
        return [None] * len(pages)
    info = c.create_string_buffer(1024)
    info[0] = 1
    form = lib.FPDFDOC_InitFormFillEnvironment(doc, info)
    out = []
    for number in pages:
        page = lib.FPDF_LoadPage(doc, number)
        if not page:
            out.append(None)
            continue
        w, h = (max(1, min(4000, round(v * scale))) for v in (lib.FPDF_GetPageWidthF(page), lib.FPDF_GetPageHeightF(page)))
        pixels = np.full((h, w, 4), 255, np.uint8)
        bitmap = lib.FPDFBitmap_CreateEx(w, h, 3, pixels.ctypes.data, w * 4)
        lib.FPDF_RenderPageBitmap(bitmap, page, 0, 0, w, h, 0, 1)
        lib.FPDF_FFLDraw(form, bitmap, page, 0, 0, w, h, 0, 1)
        lib.FPDFBitmap_Destroy(bitmap)
        lib.FPDF_ClosePage(page)
        out.append(pixels[..., :3].copy())
    lib.FPDFDOC_ExitFormFillEnvironment(form)
    lib.FPDF_CloseDocument(doc)
    return out


def difference(a, b):
    """Share of pixels that visibly differ in some color, in percent, and the mean difference from 0 to 255."""
    if a is None or b is None:
        return (0.0, 0.0) if a is b else (100.0, 255.0)
    if a.shape != b.shape:
        return 100.0, 255.0
    gap = np.abs(a.astype(np.int16) - b).max(-1)
    return float((gap > 24).mean() * 100), float(gap.mean())


def squares(picture):
    h, w = (v // SQUARE * SQUARE for v in picture.shape[:2])
    return picture[:h, :w].reshape(h // SQUARE, SQUARE, w // SQUARE, SQUARE, 3).astype(np.float32).mean((1, 3))


def gap(a, b):
    """Percent of squares that differ. 100 when only one engine drew the page."""
    if a is None or b is None:
        return 0.0 if a is b else 100.0
    if abs(a.shape[0] - b.shape[0]) > 2 or abs(a.shape[1] - b.shape[1]) > 2:
        return 100.0
    x, y = squares(a), squares(b)
    h, w = min(x.shape[0], y.shape[0]), min(x.shape[1], y.shape[1])
    return float((np.abs(x[:h, :w] - y[:h, :w]).max(-1) > 32).mean() * 100) if h and w else 0.0
