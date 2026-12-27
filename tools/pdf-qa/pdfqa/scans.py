"""Scans of texts that are known, to measure the recognition of Prooflight.

    python -m pdfqa.scans make <folder>              writes <name>.pdf, and what it says and where in <name>.json
    python -m pdfqa.scans rate <folder> <results>    the share of words that are right in each result, and how far they lie from their letters

The texts are of the public domain: Don Quixote, and the Declaration of Independence of the United States.
"""

import difflib
import io
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ES = """En un lugar de la Mancha, de cuyo nombre no quiero acordarme, no ha mucho tiempo que vivía un hidalgo de los de lanza en astillero, adarga antigua, rocín flaco y galgo corredor. Una olla de algo más vaca que carnero, salpicón las más noches, duelos y quebrantos los sábados, lantejas los viernes, algún palomino de añadidura los domingos, consumían las tres partes de su hacienda.
El resto della concluían sayo de velarte, calzas de velludo para las fiestas, con sus pantuflos de lo mesmo, y los días de entresemana se honraba con su vellorí de lo más fino. Tenía en su casa una ama que pasaba de los cuarenta, y una sobrina que no llegaba a los veinte, y un mozo de campo y plaza, que así ensillaba el rocín como tomaba la podadera.
Frisaba la edad de nuestro hidalgo con los cincuenta años; era de complexión recia, seco de carnes, enjuto de rostro, gran madrugador y amigo de la caza. Quieren decir que tenía el sobrenombre de Quijada, o Quesada, que en esto hay alguna diferencia en los autores que deste caso escriben; aunque por conjeturas verosímiles se deja entender que se llamaba Quejana.
Pero esto importa poco a nuestro cuento; basta que en la narración dél no se salga un punto de la verdad. Es, pues, de saber que este sobredicho hidalgo, los ratos que estaba ocioso, que eran los más del año, se daba a leer libros de caballerías, con tanta afición y gusto, que olvidó casi de todo punto el ejercicio de la caza, y aun la administración de su hacienda."""

EN = """When in the Course of human events, it becomes necessary for one people to dissolve the political bands which have connected them with another, and to assume among the powers of the earth, the separate and equal station to which the Laws of Nature and of Nature's God entitle them, a decent respect to the opinions of mankind requires that they should declare the causes which impel them to the separation.
We hold these truths to be self-evident, that all men are created equal, that they are endowed by their Creator with certain unalienable Rights, that among these are Life, Liberty and the pursuit of Happiness. That to secure these rights, Governments are instituted among Men, deriving their just powers from the consent of the governed.
That whenever any Form of Government becomes destructive of these ends, it is the Right of the People to alter or to abolish it, and to institute new Government, laying its foundation on such principles and organizing its powers in such form, as to them shall seem most likely to effect their Safety and Happiness.
Prudence, indeed, will dictate that Governments long established should not be changed for light and transient causes; and accordingly all experience hath shewn, that mankind are more disposed to suffer, while evils are sufferable, than to right themselves by abolishing the forms to which they are accustomed."""

SIZE = (595.28, 841.89)


def wrap(draw, text, font, width):
    lines = []
    for paragraph in text.split("\n"):
        line = ""
        for word in paragraph.split():
            if draw.textlength(f"{line} {word}".strip(), font=font) > width:
                lines.append(line)
                line = word
            else:
                line = f"{line} {word}".strip()
        lines += [line, ""]
    return lines


def page(text, dpi, face="times.ttf", points=11.5, columns=1):
    """The picture of a page, and each word in the order in which it is read, with its middle in points."""
    scale = dpi / 72
    image = Image.new("L", tuple(round(s * scale) for s in SIZE), 255)
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(face, round(points * scale))
    edge, gap = 62 * scale, 24 * scale
    width = (image.width - 2 * edge - gap * (columns - 1)) / columns
    lines = wrap(draw, text, font, width)
    each = -(-len(lines) // columns)
    said = []
    for n, line in enumerate(lines):
        x, y = edge + (n // each) * (width + gap), 80 * scale + (n % each) * points * 1.35 * scale
        draw.text((x, y), line, fill=25, font=font)
        for found in re.finditer(r"\S+", line):
            left, right = (x + draw.textlength(line[:n], font=font) for n in found.span())
            said.append([found[0], (left + right) / 2 / scale, (y + points * scale * 0.55) / scale])
    return image, said


def tilt(image, said, degrees):
    """Clockwise."""
    (cx, cy), c, s = (n / 2 for n in SIZE), math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    there = [[w, cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c] for w, x, y in said]
    return image.rotate(-degrees, Image.BICUBIC, fillcolor=255), there


def side(image, said, turn):
    """Counterclockwise."""
    w, h = SIZE
    there = {90: lambda x, y: (y, w - x), 180: lambda x, y: (w - x, h - y), 270: lambda x, y: (h - y, x)}[turn]
    return image.rotate(turn, expand=True), [[word, *there(x, y)] for word, x, y in said]


def noise(image, seed=1, much=22):
    make = np.random.default_rng(seed)
    soft = np.asarray(image.filter(ImageFilter.GaussianBlur(0.7)), dtype=float) * 0.92 + 8
    soft += make.normal(0, much, soft.shape)
    soft[make.random(soft.shape) < 0.0006] = 30
    return Image.fromarray(np.clip(soft, 0, 255).astype("uint8"))


def pdf(images, dpi, turn=0, quality=80, before=b"", content=b"q {w} 0 0 {h} 0 0 cm /P0 Do Q"):
    """`before`: what the page leaves open. Each picture is a page."""
    import pikepdf

    made = pikepdf.new()
    for image in images:
        w, h = (round(n / dpi * 72, 2) for n in image.size)
        out = io.BytesIO()
        if image.mode == "1":
            data, filters = image.tobytes(), None
        else:
            image.save(out, "JPEG", quality=quality)
            data, filters = out.getvalue(), pikepdf.Name.DCTDecode
        stream = pikepdf.Stream(made, data)
        stream.Type, stream.Subtype = pikepdf.Name.XObject, pikepdf.Name.Image
        stream.Width, stream.Height = image.size
        stream.ColorSpace = pikepdf.Name.DeviceGray
        stream.BitsPerComponent = 1 if image.mode == "1" else 8
        if filters:
            stream.Filter = filters
        body = before + content.replace(b"{w}", str(w).encode()).replace(b"{h}", str(h).encode())
        one = pikepdf.Dictionary(Type=pikepdf.Name.Page, MediaBox=[0, 0, w, h], Rotate=turn, Contents=pikepdf.Stream(made, body),
                                 Resources=pikepdf.Dictionary(XObject=pikepdf.Dictionary(P0=made.make_indirect(stream))))
        made.pages.append(pikepdf.Page(made.make_indirect(one)))
    out = io.BytesIO()
    made.save(out)
    return out.getvalue()


def black(image):
    return image.point(lambda v: 255 if v > 140 else 0).convert("1", dither=Image.Dither.NONE)


def make(folder):
    folder.mkdir(parents=True, exist_ok=True)
    texts = {"es": ES, "en": EN}

    def put(name, drawn, dpi, change=lambda image: image, **how):
        image, said = drawn
        (folder / f"{name}.pdf").write_bytes(pdf([change(image)], dpi, **how))
        (folder / f"{name}.json").write_text(json.dumps(said, ensure_ascii=False), encoding="utf-8")

    for language, text in texts.items():
        for dpi in (150, 200, 300):
            put(f"{language}-{dpi}", page(text, dpi), dpi)
        for dpi in (200, 300):
            put(f"{language}-{dpi}-bw", page(text, dpi, "arial.ttf", 10), dpi, black)
        put(f"{language}-200-noise", page(text, 200), 200, noise)
        put(f"{language}-300-columns", page(text, 300, "georgia.ttf", 9, 2), 300)
        for degrees in (2, 5, -3):
            put(f"{language}-300-tilt{degrees}", tilt(*page(text, 300), degrees), 300)
    upright = page(ES, 200)
    for turn in (90, 180, 270):
        # The picture lies on its side, and the page says nothing of it.
        put(f"es-200-side{turn}", side(*upright, turn), 200)
        # The page says it, so it is seen upright.
        put(f"es-200-rotate{turn}", (upright[0].rotate(turn, expand=True), upright[1]), 200, turn=turn)
    put("es-200-open", upright, 200, before=b"q 0.5 0 0 0.5 100 100 cm q 2 0 0 2 -200 -200 cm ")


plain = re.compile(r"\w+")


def read(path):
    """The words of a result in the order of the file, with their middle in points, as pdfminer sees them."""
    from pdfminer.converter import PDFPageAggregator
    from pdfminer.layout import LTChar
    from pdfminer.pdfinterp import PDFPageInterpreter, PDFResourceManager
    from pdfminer.pdfpage import PDFPage

    out, word = [], []
    with open(path, "rb") as file:
        fonts = PDFResourceManager()
        # Without its own idea of the lines, letters come as the file has them.
        into = PDFPageAggregator(fonts, laparams=None)
        PDFPageInterpreter(fonts, into).process_page(next(PDFPage.get_pages(file)))
        page = into.get_result()
    for one in [c for c in page if isinstance(c, LTChar)] + [None]:
        if word and (one is None or not one.get_text().strip() or math.dist((one.x0, one.y0), (word[-1].x0, word[-1].y0)) > 4 * one.size):
            (a, b), (c, d) = (((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2) for c in (word[0], word[-1]))
            out.append(["".join(c.get_text() for c in word), (a + c) / 2, page.height - (b + d) / 2])
            word = []
        if one is not None and one.get_text().strip():
            word.append(one)
    return out


def rate(folder, results):
    """Words in their order, so that columns that are mixed count as wrong. Signs around a word do not count, its accents do."""
    total = {}
    for truth in sorted(folder.glob("*.json")):
        result = results / f"{truth.stem}.pdf"
        if not result.exists():
            print(f"{truth.stem}\tthere is no result")
            continue
        known, found = ([["".join(plain.findall(w.lower())), x, y] for w, x, y in list_] for list_ in (json.loads(truth.read_text(encoding="utf-8")), read(result)))
        same = difflib.SequenceMatcher(None, [w for w, *_ in known], [w for w, *_ in found], autojunk=False).get_matching_blocks()
        pairs = [(known[m.a + n], found[m.b + n]) for m in same for n in range(m.size)]
        far = sorted(math.dist(a[1:], b[1:]) for a, b in pairs) or [0]
        total[truth.stem] = len(pairs) / len(known)
        there = {w for w, *_ in found}
        lost = [w for w, *_ in known if w not in there][:6]
        print(f"{truth.stem:22} {100 * total[truth.stem]:5.1f} %  points away: {far[len(far) // 2]:.1f}, most {far[-1]:.1f}  not there: {' '.join(lost)}")
    return total


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["make", folder]:
            make(Path(folder))
        case ["rate", folder, results]:
            rate(Path(folder), Path(results))
        case _:
            sys.exit(__doc__)
