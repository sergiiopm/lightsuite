"""Builds the corpus with Excel, removing everything personal from the files."""

from __future__ import annotations

import os
import re
import shutil
import sys
import time
import zipfile
from pathlib import Path

import win32api

from .excelapp import TOOL_DIR, WORK_DIR, Excel
from .recipes import RECIPES

CORPUS_DIR = TOOL_DIR / "corpus"
GENERATED_DIR = WORK_DIR / "generated"
AUTHOR = "Sheetlight QA"
FORMATS = {"xlsx": 51, "xlsm": 52}


def path_of(name: str) -> Path:
    info = RECIPES[name]
    return (GENERATED_DIR if info["generated"] else CORPUS_DIR) / f"{name}.{info['ext']}"


def neutral_devmode(data: bytes) -> bytes:
    """A printer settings part without the name or the private data of a real printer."""
    head = bytearray(data[:220])
    head[0:64] = "Printer".encode("utf-16-le").ljust(64, b"\0")
    head[68:72] = (220).to_bytes(2, "little") + b"\0\0"
    return bytes(head)


def clean(source: Path, target: Path) -> None:
    with zipfile.ZipFile(source) as src, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as dst:
        for info in src.infolist():
            data = src.read(info.filename)
            if "printerSettings" in info.filename and info.filename.endswith(".bin"):
                data = neutral_devmode(data)
            elif info.filename.endswith((".xml", ".rels", ".vml")):
                text = data.decode("utf-8")
                if info.filename == "docProps/core.xml":
                    text = re.sub(r"(<dc:creator>).*?(</dc:creator>)", rf"\g<1>{AUTHOR}\2", text)
                    text = re.sub(r"(<cp:lastModifiedBy>).*?(</cp:lastModifiedBy>)", rf"\g<1>{AUTHOR}\2", text)
                    text = re.sub(r"(<dcterms:\w+ [^>]*>)[^<]*", r"\g<1>2026-01-01T10:00:00Z", text)
                elif info.filename == "docProps/app.xml":
                    text = re.sub(r"<Company>.*?</Company>", "<Company></Company>", text)
                elif info.filename == "xl/workbook.xml":
                    text = re.sub(r"<mc:AlternateContent[^>]*><mc:Choice Requires=\"x15\"><x15ac:absPath.*?</mc:AlternateContent>", "", text)
                elif "/persons/" in info.filename:
                    text = re.sub(r'displayName="[^"]*"', f'displayName="{AUTHOR}"', text)
                    text = re.sub(r'userId="[^"]*"', f'userId="{AUTHOR}"', text)
                    text = re.sub(r'providerId="[^"]*"', 'providerId="None"', text)
                elif re.search(r"xl/comments\d*\.xml", info.filename):
                    text = re.sub(r"<author>(?!tc=).*?</author>", f"<author>{AUTHOR}</author>", text)
                    text = personal_words().sub(AUTHOR, text)
                elif "<scenarios" in text:
                    text = personal_words().sub(AUTHOR, text)
                elif "externalLinks" in info.filename:
                    text = re.sub(r'Target="[^"]*origen\.xlsx"', 'Target="origen.xlsx"', text)
                    text = re.sub(r"<mc:AlternateContent.*?</mc:AlternateContent>|<xxl21:alternateUrls.*?</xxl21:alternateUrls>", "", text)
                elif "pivotCacheDefinition" in info.filename:
                    text = re.sub(r'refreshedBy="[^"]*"', f'refreshedBy="{AUTHOR}"', text)
                data = text.encode("utf-8")
            entry = zipfile.ZipInfo(info.filename, (2026, 1, 1, 10, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            dst.writestr(entry, data)


_WORDS: list[str] = []


def personal_words() -> re.Pattern:
    if not _WORDS:
        _WORDS.extend({os.environ.get("USERNAME", ""), win32api.GetUserName(), win32api.GetComputerName(), "C:\\Users"} - {""})
    return re.compile("|".join(re.escape(w) for w in sorted(_WORDS, key=len, reverse=True)), re.I)


def leaks(path: Path) -> list[str]:
    found = []
    with zipfile.ZipFile(path) as package:
        for name in package.namelist():
            data = package.read(name)
            for text in (data.decode("utf-8", "ignore"), data.decode("utf-16-le", "ignore")):
                found += [f"{name}: {m.group(0)}" for m in personal_words().finditer(text)]
    return found


def macro_seed(tmp: Path) -> Path:
    """An .xlsm with a VBA project, which automation cannot create without changing the user's settings."""
    import xlsxwriter

    path = tmp / "macros-seed.xlsm"
    with xlsxwriter.Workbook(str(path)) as book:
        sheet = book.add_worksheet("Macros")
        book.add_vba_project(str(TOOL_DIR / "fixtures" / "vbaProject.bin"))
        sheet.write("A1", "Pulsa el botón")
        sheet.write_formula("A2", "=1+1")
        sheet.insert_button("C3", {"macro": "say_hello", "caption": "Saludar", "width": 80, "height": 30})
    return path


def lambda_seed(tmp: Path) -> Path:
    """LAMBDA and the newer array functions. Excel 2021 keeps them but would replace their values by errors."""
    import xlsxwriter

    path = tmp / "lambda-seed.xlsx"
    with xlsxwriter.Workbook(str(path)) as book:
        sheet = book.add_worksheet("Lambda")
        for row, values in enumerate(((3, 10), (1, 20), (2, 30))):
            sheet.write_row(row, 0, values)
        single = [
            ("_xlfn.LAMBDA(_xlpm.a,_xlpm.b,_xlpm.a^2+_xlpm.b)(3,4)", 13), ("Doble(21)", 42),
            ("_xlfn.REDUCE(0,A1:A3,_xlfn.LAMBDA(_xlpm.a,_xlpm.b,_xlpm.a+_xlpm.b))", 6),
        ]
        for row, (formula, value) in enumerate(single):
            sheet.write_formula(row, 3, "=" + formula, None, value)
        arrays = [
            ("F1:F3", "_xlfn.MAP(A1:A3,_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2))", (6, 2, 4)),
            ("H1:H6", "_xlfn.VSTACK(A1:A3,B1:B3)", (3, 1, 2, 10, 20, 30)),
            ("J1:J2", "_xlfn.TAKE(_xlfn._xlws.SORT(A1:A3),2)", (1, 2)),
            ("L1:L3", "_xlfn.BYROW(A1:B3,_xlfn.LAMBDA(_xlpm.r,SUM(_xlpm.r)))", (13, 21, 32)),
        ]
        for ref, formula, values in arrays:
            sheet.write_dynamic_array_formula(ref, "=" + formula, None, values[0])
            for row, value in enumerate(values[1:], 1):
                sheet.write_number(row, ord(ref[0]) - 65, value)
        book.define_name("Doble", "=_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2)")
    return path


def build(names: list[str]) -> int:
    tmp = WORK_DIR / f"build-{os.getpid()}"
    tmp.mkdir(parents=True, exist_ok=True)
    CORPUS_DIR.mkdir(exist_ok=True)
    GENERATED_DIR.mkdir(parents=True, exist_ok=True)
    failures = 0
    excel = Excel()
    try:
        _WORDS.clear()
        personal_words()
        if len(user := str(excel.app.UserName)) > 2:
            _WORDS.append(user)
        for name in names:
            if not excel.alive:
                excel = Excel()
            info, started = RECIPES[name], time.time()
            try:
                if info.get("raw"):
                    raw = info["raw"](tmp)
                    clean(raw, path_of(name))
                    print(f"ok    {name}  written without Excel", flush=True)
                    continue
                with excel.limit(150):
                    seed = info.get("seed")
                    book = excel.open(seed(tmp), read_only=False) if seed else excel.app.Workbooks.Add(-4167)
                    info["build"](excel.app, book, tmp)
                    raw = tmp / f"{name}.{info['ext']}"
                    raw.unlink(missing_ok=True)
                    book.SaveAs(str(raw), FORMATS[info["ext"]])
                    excel.close_all()
                target = path_of(name)
                clean(raw, target)
                if found := leaks(target):
                    target.unlink()
                    raise RuntimeError(f"personal data left: {found[:5]}")
                print(f"ok    {name}  {target.stat().st_size // 1024} KB  {time.time() - started:.1f} s", flush=True)
            except Exception as error:  # noqa: BLE001 - report and go on with the next one
                failures += 1
                line = error.__traceback__
                while line.tb_next and "recipes" not in line.tb_frame.f_code.co_filename:
                    line = line.tb_next
                print(f"FAIL  {name}  line {line.tb_lineno}: {error}", flush=True)
                if excel.alive:
                    excel.close_all()
    finally:
        excel.quit()
        shutil.rmtree(tmp, ignore_errors=True)
    return failures


RECIPES["23-macros"] = {
    "build": lambda app, wb, tmp: None, "seed": macro_seed, "features": "VBA project and a button with a macro", "ext": "xlsm", "generated": False,
}
RECIPES["27-lambda"] = {
    "build": None, "raw": lambda_seed, "features": "LAMBDA, MAP, REDUCE, BYROW, VSTACK, TAKE", "ext": "xlsx", "generated": False,
}

if __name__ == "__main__":
    sys.exit(build(sys.argv[1:]))
