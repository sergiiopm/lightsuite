"""Presses keys in Word with an object selected, and keeps in objects.json what Word leaves.

    ../../../../../tools/word-qa/.venv/Scripts/python.exe press_in_word.py

Typing by automation is not enough: Word gives the keys to a selected object first. The keys are posted to the window of
a Word of its own, hidden, so neither the keyboard nor the clipboard of the person are used. Pasting is therefore not tried.
Every case is "before", the object and "after" in a paragraph, and "second" in the next one.
Results are [text, objects in the line, floating objects, start and end of the selection]. "/" and "\\x01" are the object in the text.
"""

from __future__ import annotations

import json
import re
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import pythoncom
import win32gui

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
sys.path.insert(0, str(ROOT / "tools" / "word-qa"))
from wordqa.wordapp import WORK_DIR, Word  # noqa: E402

FILES = {"chart": "37-charts-es", "smartArt": "36-smartart-en", "ole": "38-ole-en", "picture": "17-images-inline-es"}
KEYS = {"Enter": 13, "Backspace": 8, "Delete": 46, "ArrowLeft": 37, "ArrowUp": 38, "ArrowRight": 39, "ArrowDown": 40}
CASES = [["a", "b"], *([key] for key in KEYS), ["Enter", "a"]]
ANCHOR = (
    '<wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="5" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
    '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>600000</wp:posOffset></wp:positionH>'
    '<wp:positionV relativeFrom="paragraph"><wp:posOffset>300000</wp:posOffset></wp:positionV>')
OLD_ANCHOR = "position:absolute;margin-left:60pt;margin-top:20pt;mso-position-horizontal-relative:text;mso-position-vertical-relative:text;z-index:5;"


def write(kind: str, floating: bool, target: Path) -> None:
    """The first object of a file of the corpus, with all its parts, in a document of two paragraphs."""
    with zipfile.ZipFile(ROOT / "tests" / "docx-corpus" / "files" / f"{FILES[kind]}.docx") as source, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as out:
        xml = source.read("word/document.xml").decode("utf-8")
        if kind == "ole":
            found = re.search(r"<w:object\b.*?</w:object>", xml, re.S).group(0)
            if floating:
                found = re.sub(r'(<v:shape\b[^>]*style=")', rf"\g<1>{OLD_ANCHOR}", found, count=1)
        else:
            mark = {"chart": "<c:chart ", "smartArt": "<dgm:relIds ", "picture": "<pic:pic"}[kind]
            found = next(item for item in re.findall(r"<w:drawing>.*?</w:drawing>", xml, re.S) if mark in item and "<wp:inline" in item)
            if floating:
                found = re.sub(r"<wp:inline[^>]*>", ANCHOR, found, count=1).replace("<wp:docPr", '<wp:wrapSquare wrapText="bothSides"/><wp:docPr', 1).replace("</wp:inline>", "</wp:anchor>")
        section = re.sub(r"<w:(?:header|footer)Reference[^>]*/>", "", re.findall(r"<w:sectPr\b.*?</w:sectPr>", xml, re.S)[-1])
        text = lambda words: f"<w:r><w:t>{words}</w:t></w:r>"
        body = f"<w:p>{text('before')}<w:r>{found}</w:r>{text('after')}</w:p><w:p>{text('second')}</w:p>"
        document = f"{xml[:xml.index('<w:body>') + 8]}{body}{section}</w:body></w:document>"
        for item in source.namelist():
            out.writestr(item, document.encode("utf-8") if item == "word/document.xml" else source.read(item))


def text_window(top: int) -> int:
    found: list[int] = []
    win32gui.EnumChildWindows(top, lambda window, _: found.append(window) if win32gui.GetClassName(window) == "_WwG" else True, None)
    return found[0]


def press(window: int, key: str) -> None:
    code = KEYS.get(key) or ord(key.upper())
    win32gui.PostMessage(window, 0x100, code, 1)  # WM_KEYDOWN; Word makes the character of a letter from it
    win32gui.PostMessage(window, 0x101, code, 0xC0000001)
    time.sleep(0.25)
    pythoncom.PumpWaitingMessages()


def look(document, selection) -> list:
    return [document.Content.Text, document.InlineShapes.Count, document.Shapes.Count, [selection.Start, selection.End]]


def main() -> None:
    results = []
    word = Word()
    # A sentence that starts with a small letter would get a capital one after Enter.
    correct = word.app.AutoCorrect.CorrectSentenceCaps
    word.app.AutoCorrect.CorrectSentenceCaps = False
    try:
        with tempfile.TemporaryDirectory(dir=WORK_DIR) as name:
            for kind in FILES:
                for floating in (False, True):
                    path = Path(name) / f"{kind}-{floating}.docx"
                    write(kind, floating, path)
                    for keys in CASES:
                        document = word.app.Documents.Open(str(path), False, False, False)
                        try:
                            (document.Shapes if floating else document.InlineShapes)(1).Select()
                            window = text_window(word.app.ActiveWindow.Hwnd)
                            before = look(document, word.app.Selection)
                            for key in keys:
                                press(window, key)
                            after = look(document, word.app.Selection)
                            results.append({"object": kind, "floating": floating, "keys": keys, "before": before, "after": after})
                        finally:
                            document.Close(0)
    finally:
        word.app.AutoCorrect.CorrectSentenceCaps = correct
        word.quit()
    lines = ",\n  ".join(json.dumps(item, ensure_ascii=False) for item in results)
    (HERE / "objects.json").write_text(f"[\n  {lines}\n]\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
