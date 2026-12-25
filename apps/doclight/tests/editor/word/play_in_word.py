"""Types what scenarios.json says in Word and keeps in the file the structure Word leaves.

    ../../../../../tools/word-qa/.venv/Scripts/python.exe play_in_word.py

Run it from this folder when a scenario changes. The test compares Doclight with what is kept, so it needs no Word.
Word is started apart from the user's, hidden, and its settings are only read.
"""

from __future__ import annotations

import json
import struct
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[4] / "tools" / "word-qa"))
from wordqa.wordapp import WORK_DIR, Word  # noqa: E402

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
LINE, STORY, CHARACTER = 5, 6, 1  # WdUnits


def tag(element) -> str:
    return element.tag.split("}")[1]


def png() -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    rows = zlib.compress((b"\0" + b"\xff\0\0" * 8) * 8)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 8, 8, 8, 2, 0, 0, 0)) + chunk(b"IDAT", rows) + chunk(b"IEND", b"")


def structure(path: Path) -> list[dict]:
    """Paragraphs with the style by its English name, and their content as pieces of text with its formatting before it."""
    with zipfile.ZipFile(path) as package:
        body = ET.fromstring(package.read("word/document.xml")).find(f"{W}body")
        styles = {s.get(f"{W}styleId"): s.find(f"{W}name").get(f"{W}val") for s in ET.fromstring(package.read("word/styles.xml")).iter(f"{W}style")}

    def pieces(parent, link: str, found: list[list[str]], field: list[str]) -> None:
        for node in parent:
            name = tag(node)
            if name in ("oMath", "oMathPara"):
                found.append(["", "<math>"])
            elif name == "hyperlink":
                pieces(node, "link ", found, field)
            elif name == "r":
                props = node.find(f"{W}rPr")
                style = props.find(f"{W}rStyle") if props is not None else None
                bold = props is not None and props.find(f"{W}b") is not None
                look = link + (f"{styles[style.get(f'{W}val')].lower()} " if style is not None else "") + ("bold " if bold else "")
                for item in node:
                    kind = tag(item)
                    if kind == "fldChar":
                        field.append(item.get(f"{W}fldCharType"))
                        if field[-1] == "begin":
                            found.append(["", "<field>"])
                        if field[-1] == "end":
                            field.clear()
                    elif field or kind in ("rPr", "lastRenderedPageBreak", "commentReference", "annotationRef"):
                        continue
                    elif kind == "t":
                        found.append([look, item.text or ""])
                    elif kind == "tab":
                        found.append([look, "\t"])
                    elif kind == "br":
                        found.append([look if item.get(f"{W}type") is None else "", f"<{item.get(f'{W}type') or 'line'}>"])
                    else:
                        found.append(["", {"drawing": "<image>", "footnoteReference": "<note>", "endnoteReference": "<note>"}.get(kind, f"<{kind}>")])

    out = []
    for paragraph in body.iter(f"{W}p"):
        props = paragraph.find(f"{W}pPr")
        find = (lambda name: props.find(f"{W}{name}")) if props is not None else (lambda name: None)
        found: list[list[str]] = []
        pieces(paragraph, "", found, [])
        merged: list[list[str]] = []
        for look, text in found:
            if merged and merged[-1][0] == look:
                merged[-1][1] += text
            else:
                merged.append([look, text])
        style = find("pStyle")
        line = {"style": styles[style.get(f"{W}val")].lower() if style is not None else "normal", "text": [f"{look}|{text}" if look else text for look, text in merged]}
        if find("numPr") is not None:
            line["list"] = True
        if find("sectPr") is not None:
            line["section"] = True
        out.append(line)
    return out


def play(word: Word, steps: list[list], picture: Path, folder: Path) -> list[dict]:
    document = word.app.Documents.Add()
    cursor = word.app.Selection

    def after(end: int) -> None:
        document.Range(end, end).Select()

    def note(text: str) -> None:
        added = document.Footnotes.Add(cursor.Range)
        added.Range.Text = text
        after(added.Reference.End)

    def field(code: str) -> None:
        added = document.Fields.Add(cursor.Range, -1, code)
        after(added.Result.End + 1)

    def link(text: str) -> None:
        added = document.Hyperlinks.Add(cursor.Range, "https://example.com/", "", "", text)
        after(added.Range.End)

    def comment(text: str) -> None:
        end = cursor.End
        document.Comments.Add(cursor.Range, text)
        after(end)

    def math(text: str) -> None:
        start = cursor.Start
        cursor.TypeText(text)
        document.OMaths.Add(document.Range(start, cursor.End))
        cursor.EndKey(STORY)
        cursor.MoveRight(CHARACTER, 1)

    def style(name: str) -> None:
        cursor.Style = document.Styles({"heading 1": -2, "heading 2": -3, "normal": -1}[name])

    actions = {
        "type": cursor.TypeText, "enter": cursor.TypeParagraph, "tab": lambda: cursor.TypeText("\t"), "lineBreak": lambda: cursor.InsertBreak(6),
        "pageBreak": lambda: cursor.InsertBreak(7), "columnBreak": lambda: cursor.InsertBreak(8), "sectionBreak": lambda: cursor.InsertBreak(2),
        "bold": lambda: setattr(cursor.Font, "Bold", 9999998), "bullets": lambda: cursor.Range.ListFormat.ApplyBulletDefault(),
        "endList": lambda: cursor.Range.ListFormat.RemoveNumbers(),
        "image": lambda: cursor.InlineShapes.AddPicture(str(picture)), "note": note, "field": field, "link": link, "comment": comment, "math": math, "style": style,
        "left": lambda count: cursor.MoveLeft(CHARACTER, count), "right": lambda count: cursor.MoveRight(CHARACTER, count),
        "selectLeft": lambda count: cursor.MoveLeft(CHARACTER, count, 1), "home": lambda: cursor.HomeKey(LINE), "end": lambda: cursor.EndKey(LINE),
        "backspace": lambda count: [cursor.TypeBackspace() for _ in range(count)],
    }
    target = folder / "typed.docx"
    try:
        for name, *values in steps:
            actions[name](*values)
        document.SaveAs2(str(target), 12)
    finally:
        document.Close(0)
    return structure(target)


def main() -> None:
    kept = HERE / "scenarios.json"
    scenarios = json.loads(kept.read_text(encoding="utf-8"))
    word = Word()
    try:
        with tempfile.TemporaryDirectory(dir=WORK_DIR) as name:
            folder = Path(name)
            picture = folder / "red.png"
            picture.write_bytes(png())
            for scenario in scenarios:
                try:
                    scenario["word"] = play(word, scenario["steps"], picture, folder)
                except Exception as error:  # the rest go on
                    print(f"{scenario['name']}: {error}")
    finally:
        word.quit()
    lines = [json.dumps(s, ensure_ascii=False) for s in scenarios]
    kept.write_text("[\n  " + ",\n  ".join(lines) + "\n]\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
