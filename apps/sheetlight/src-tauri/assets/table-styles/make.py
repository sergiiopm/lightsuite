"""Makes `styles.txt` from the `presetTableStyles.xml` of Apache POI: `python make.py presetTableStyles.xml`.

One line for each table style: its name and what each part of it changes. `b` is bold, `c` the color of the
text, `f` the fill, and `l r t b_ v h` the borders of its left, right, top, bottom and the lines inside, down
and across. A color is the number of the theme and its tint."""
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

BORDERS = {"left": "l", "right": "r", "top": "t", "bottom": "b_", "vertical": "v", "horizontal": "h"}


def color(e):
    tint = float(e.get("tint", 0))
    return e.get("theme") + (f"{tint:+.4f}".rstrip("0") if tint else "")


def look(dxf):
    font, fill, border = (dxf.find(name) for name in ("font", "fill", "border"))
    out = []
    if font is not None:
        assert {e.tag for e in font} <= {"b", "color"}
        out += ["b"] * (font.find("b") is not None) + [f"c={color(e)}" for e in font.findall("color")]
    if fill is not None:
        assert fill[0].get("patternType") == "solid"
        out.append(f"f={color(fill[0].find('bgColor'))}")
    for side in border if border is not None else []:
        if side.get("style"):
            out.append(f"{BORDERS[side.tag]}={side.get('style')},{color(side[0])}")
    return " ".join(out)


lines = []
for preset in ET.parse(sys.argv[1]).getroot():
    if not preset.tag.startswith("TableStyle"):
        continue
    looks = [look(dxf) for dxf in preset.find("dxfs")]
    parts = [f"{e.get('type')} {looks[int(e.get('dxfId')) - 1]}" for e in preset.iter("tableStyleElement")]
    lines.append("|".join([preset.tag, *parts]))
Path(__file__).with_name("styles.txt").write_text("\n".join(sorted(lines)) + "\n", encoding="utf-8", newline="\n")
