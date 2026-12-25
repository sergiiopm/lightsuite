"""What PDFium itself does when it changes a file: joins with FPDF_ImportPages, fills a field,
adds a highlight, and saves with FPDF_INCREMENTAL. It answers one question, whether PDFium can be the writer."""
import ctypes as c
import sys
from pathlib import Path

from .paths import ENGINES, FILES, MADE, OUT

P, I, S, D, F = c.c_void_p, c.c_int, c.c_char_p, c.c_double, c.c_float


class FileWrite(c.Structure):
    pass


WRITE = c.CFUNCTYPE(I, c.POINTER(FileWrite), c.POINTER(c.c_char), c.c_ulong)
FileWrite._fields_ = [("version", I), ("write", WRITE)]


class Quad(c.Structure):
    _fields_ = [(k, F) for k in ("x1", "y1", "x2", "y2", "x3", "y3", "x4", "y4")]


def load():
    lib = c.CDLL(str(ENGINES / "pdfium" / "bin" / "pdfium.dll"))
    for name, result, args in [
        ("FPDF_LoadMemDocument", P, [S, I, S]), ("FPDF_CreateNewDocument", P, []), ("FPDF_LoadPage", P, [P, I]),
        ("FPDF_ImportPages", I, [P, P, S, I]), ("FPDF_GetPageCount", I, [P]), ("FPDF_SaveAsCopy", I, [P, P, c.c_ulong]),
        ("FPDFPage_CreateAnnot", P, [P, I]), ("FPDFAnnot_SetColor", I, [P, I, c.c_uint, c.c_uint, c.c_uint, c.c_uint]),
        ("FPDFAnnot_AppendAttachmentPoints", I, [P, P]), ("FPDFPage_CloseAnnot", None, [P]), ("FPDF_ClosePage", None, [P]),
        ("FPDFDOC_InitFormFillEnvironment", P, [P, P]), ("FORM_OnAfterLoadPage", None, [P, P]),
        ("FORM_OnLButtonDown", I, [P, P, I, D, D]), ("FORM_OnLButtonUp", I, [P, P, I, D, D]),
        ("FORM_ReplaceSelection", None, [P, P, P]), ("FORM_ForceToKillFocus", I, [P]), ("FPDFPage_Delete", None, [P, I]),
        ("FPDFPage_SetRotation", None, [P, I]),
    ]:
        f = getattr(lib, name)
        f.restype, f.argtypes = result, args
    lib.FPDF_InitLibrary()
    return lib


def save(lib, doc, path, flags):
    parts = []

    @WRITE
    def write(_, data, size):
        parts.append(c.string_at(data, size))
        return 1

    lib.FPDF_SaveAsCopy(doc, c.byref(FileWrite(1, write)), flags)
    path.write_bytes(b"".join(parts))
    return b"".join(parts)


def main():
    lib, out = load(), OUT / "pdfium"
    out.mkdir(parents=True, exist_ok=True)
    keep = []

    def opened(path):
        data = Path(path).read_bytes()
        keep.append(data)
        return data, lib.FPDF_LoadMemDocument(data, len(data), None)

    for name in ("made-alpha.pdf", "made-signed-approval.pdf", "boe-sumario.pdf", "irs-w9.pdf"):
        path = (MADE if name.startswith("made") else FILES) / name
        stem = name[:-4]
        data, doc = opened(path)
        same = save(lib, doc, out / f"{stem}-same.pdf", 1)
        print(f"{name}: saved untouched, incremental: same bytes {same == data}, prefix kept {same.startswith(data)}, "
              f"{len(data)} -> {len(same)}")
        page = lib.FPDF_LoadPage(doc, 0)
        note = lib.FPDFPage_CreateAnnot(page, 9)
        lib.FPDFAnnot_SetColor(note, 0, 255, 220, 0, 255)
        lib.FPDFAnnot_AppendAttachmentPoints(note, c.byref(Quad(72, 720, 200, 720, 72, 700, 200, 700)))
        lib.FPDFPage_CloseAnnot(note)
        lib.FPDF_ClosePage(page)
        marked = save(lib, doc, out / f"{stem}-highlight.pdf", 1)
        print(f"  highlight, incremental: prefix kept {marked.startswith(data)}, grows {len(marked) - len(data)}")

    data, doc = opened(MADE / "made-alpha.pdf")
    info = c.create_string_buffer(1024)
    c.cast(info, c.POINTER(I))[0] = 1
    form = lib.FPDFDOC_InitFormFillEnvironment(doc, info)
    page = lib.FPDF_LoadPage(doc, 0)
    lib.FORM_OnAfterLoadPage(page, form)
    lib.FORM_OnLButtonDown(form, page, 0, 100, 610)
    lib.FORM_OnLButtonUp(form, page, 0, 100, 610)
    text = c.create_string_buffer("Zoë Ñandú 漢字".encode("utf-16-le") + b"\0\0")
    lib.FORM_ReplaceSelection(form, page, text)
    lib.FORM_ForceToKillFocus(form)
    filled = save(lib, doc, out / "made-alpha-filled.pdf", 1)
    print(f"form filled, incremental: prefix kept {filled.startswith(data)}, grows {len(filled) - len(data)}")

    for label, names in (("rich", ("made-alpha.pdf", "made-beta.pdf")), ("boe", ("boe-sumario.pdf", "boe-constitucion.pdf"))):
        new = lib.FPDF_CreateNewDocument()
        for name in names:
            _, doc = opened((MADE if name.startswith("made") else FILES) / name)
            lib.FPDF_ImportPages(new, doc, None, lib.FPDF_GetPageCount(new))
        save(lib, new, out / f"join-{label}.pdf", 2)
        _, doc = opened((MADE if names[0].startswith("made") else FILES) / names[0])
        lib.FPDFPage_Delete(doc, 1)
        save(lib, doc, out / f"delete-{label}.pdf", 2)


if __name__ == "__main__":
    sys.exit(main())
