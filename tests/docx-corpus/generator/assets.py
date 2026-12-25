"""Images drawn in code, so the corpus has no third-party material."""

from pathlib import Path

from PIL import Image, ImageDraw


def _landscape(size, sky, hill, sun):
    w, h = size
    image = Image.new("RGB", size, sky)
    draw = ImageDraw.Draw(image)
    for y in range(h // 2):
        shade = tuple(min(255, c + y * 60 // h) for c in sky)
        draw.line([(0, y), (w, y)], fill=shade)
    draw.ellipse([w * 0.7, h * 0.12, w * 0.7 + h * 0.2, h * 0.32], fill=sun)
    draw.polygon([(0, h), (0, h * 0.6), (w * 0.3, h * 0.35), (w * 0.65, h * 0.75), (w, h * 0.5), (w, h)], fill=hill)
    return image


def _logo():
    image = Image.new("RGBA", (240, 240), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.ellipse([10, 10, 230, 230], fill=(24, 90, 157, 255))
    draw.polygon([(120, 45), (190, 180), (50, 180)], fill=(255, 255, 255, 230))
    return image


def _bars():
    image = Image.new("RGB", (480, 300), "white")
    draw = ImageDraw.Draw(image)
    for i, value in enumerate((90, 160, 120, 220, 190)):
        draw.rectangle([40 + i * 85, 270 - value, 95 + i * 85, 270], fill=(200 - i * 30, 90, 60 + i * 35))
    draw.line([(25, 270), (465, 270)], fill="black", width=3)
    return image


def make(folder: Path) -> dict[str, str]:
    folder.mkdir(parents=True, exist_ok=True)
    images = {
        "landscape.png": _landscape((640, 400), (110, 160, 210), (60, 120, 70), (250, 220, 120)),
        "photo.jpg": _landscape((800, 500), (190, 140, 120), (80, 60, 90), (255, 240, 200)),
        "logo.png": _logo(),
        "bars.png": _bars(),
        "anim.gif": _bars().resize((160, 100)).convert("P"),
    }
    paths = {}
    for name, image in images.items():
        path = folder / name
        image.save(path, dpi=(96, 96)) if name != "anim.gif" else image.save(path)
        paths[name.split(".")[0]] = str(path)
    small = folder / "logo-small.png"  # 18 pt square, for headers
    images["logo.png"].resize((48, 48)).save(small, dpi=(192, 192))
    paths["logo-small"] = str(small)
    return paths
