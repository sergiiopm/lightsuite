"""Makes the test files that cannot be downloaded: known passwords, a signature we can trust,
names that clash when joined, scans with a text layer, damage and bombs.

pypdf and pikepdf only write the inputs here. The judge never trusts a file for being made by them.
All content is fictional.
"""
import hashlib
import io
import json
import zlib

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .paths import FILES, MADE


class Raw:
    """A tiny PDF writer: objects are bytes, and nothing is hidden."""

    def __init__(self):
        self.objects = []

    def add(self, body=b""):
        self.objects.append(body if isinstance(body, bytes) else body.encode("latin-1"))
        return len(self.objects)

    def set(self, number, body):
        self.objects[number - 1] = body if isinstance(body, bytes) else body.encode("latin-1")

    def stream(self, data, extra="", compress=True):
        if compress:
            data, extra = zlib.compress(data, 9), extra + " /Filter /FlateDecode"
        return self.add(f"<< {extra} /Length {len(data)} >>\nstream\n".encode() + data + b"\nendstream")

    def save(self, root, extra=""):
        out, offsets = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"), []
        for i, body in enumerate(self.objects, 1):
            offsets.append(len(out))
            out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
        start = len(out)
        out += f"xref\n0 {len(offsets) + 1}\n0000000000 65535 f \n".encode()
        out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
        ident = hashlib.md5(bytes(out)).hexdigest()
        out += (f"trailer\n<< /Size {len(offsets) + 1} /Root {root} 0 R /ID [<{ident}> <{ident}>] {extra} >>\n"
                f"startxref\n{start}\n%%EOF\n").encode()
        return bytes(out)


def rich(label, pages=4):
    """Bookmarks, named and direct links, form, layer, attachment, labels. Two of these clash on purpose."""
    r = Raw()
    root, tree, font = r.add(), r.add(), r.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    layer = r.add("<< /Type /OCG /Name (Notes) >>")
    kids = [r.add() for _ in range(pages)]
    field = r.add()
    look = r.stream(b"/Tx BMC EMC", "/Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << >>")
    check = r.add()
    on = r.stream(b"q 0 0 0 rg 4 4 8 8 re f Q", "/Type /XObject /Subtype /Form /BBox [0 0 16 16] /Resources << >>")
    off = r.stream(b"", "/Type /XObject /Subtype /Form /BBox [0 0 16 16] /Resources << >>")
    r.set(field, f"<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [72 600 272 620] /F 4 /P {kids[0]} 0 R "
                 f"/DA (/Helv 12 Tf 0 g) /AP << /N {look} 0 R >> /MK << /BC [0 0 0] >> >>")
    r.set(check, f"<< /Type /Annot /Subtype /Widget /FT /Btn /T (agree) /Rect [72 570 88 586] /F 4 /P {kids[0]} 0 R "
                 f"/V /Off /AS /Off /AP << /N << /Yes {on} 0 R /Off {off} 0 R >> >> >>")
    for i, kid in enumerate(kids):
        nxt, last = kids[(i + 1) % pages], kids[-1]
        links = [
            r.add(f"<< /Type /Annot /Subtype /Link /Rect [72 500 200 515] /Border [0 0 0] /Dest [{nxt} 0 R /XYZ 0 700 0] >>"),
            r.add("<< /Type /Annot /Subtype /Link /Rect [72 480 200 495] /Border [0 0 0] /A << /S /GoTo /D (last) >> >>"),
            r.add("<< /Type /Annot /Subtype /Link /Rect [72 460 200 475] /Border [0 0 0] /A << /S /URI /URI (https://example.com/"
                  f"{label}) >> >>"),
        ]
        body = (f"BT /F1 24 Tf 72 700 Td ({label} page {i + 1}) Tj ET BT /F1 12 Tf 72 503 Td (Next page) Tj ET "
                f"BT /F1 12 Tf 72 483 Td (Last page) Tj ET BT /F1 12 Tf 72 463 Td (Web) Tj ET "
                f"/OC /L1 BDC BT /F1 12 Tf 72 400 Td (layer note {i + 1}) Tj ET EMC").encode()
        content = r.stream(body)
        annots = links + ([field, check] if i == 0 else [])
        r.set(kid, f"<< /Type /Page /Parent {tree} 0 R /MediaBox [0 0 595 842] /Contents {content} 0 R /Resources "
                   f"<< /Font << /F1 {font} 0 R >> /Properties << /L1 {layer} 0 R >> >> "
                   f"/Annots [{' '.join(f'{a} 0 R' for a in annots)}] >>")
    r.set(tree, f"<< /Type /Pages /Count {pages} /Kids [{' '.join(f'{k} 0 R' for k in kids)}] >>")
    outline = r.add()
    items = [r.add() for _ in kids]
    for i, item in enumerate(items):
        near = (f"/Prev {items[i - 1]} 0 R " if i else "") + (f"/Next {items[i + 1]} 0 R " if i + 1 < pages else "")
        r.set(item, f"<< /Title ({label} chapter {i + 1}) /Parent {outline} 0 R {near}/Dest [{kids[i]} 0 R /Fit] >>")
    r.set(outline, f"<< /Type /Outlines /First {items[0]} 0 R /Last {items[-1]} 0 R /Count {pages} >>")
    attached = r.stream(f"Attached to {label}".encode(), "/Type /EmbeddedFile /Subtype /text#2Fplain")
    spec = r.add(f"<< /Type /Filespec /F (note.txt) /UF (note.txt) /EF << /F {attached} 0 R >> >>")
    r.set(root, f"<< /Type /Catalog /Pages {tree} 0 R /Outlines {outline} 0 R /PageLabels << /Nums [0 << /S /r >> 2 << /S /D >>] >> "
                f"/Names << /Dests << /Names [(last) [{kids[-1]} 0 R /Fit]] >> /EmbeddedFiles << /Names [(note.txt) {spec} 0 R] >> >> "
                f"/OCProperties << /OCGs [{layer} 0 R] /D << /Order [{layer} 0 R] /ON [{layer} 0 R] >> >> "
                f"/AcroForm << /Fields [{field} 0 R {check} 0 R] /DR << /Font << /Helv {font} 0 R >> >> /DA (/Helv 12 Tf 0 g) >> >>")
    return r.save(root)


def scan(mode, dpi, text, quality=92):
    """A page that is a picture with the recognized text under it, as a scanner with OCR writes it."""
    width, height = int(8.27 * dpi), int(11.69 * dpi)
    rng = np.random.default_rng(7)
    face = ImageFont.load_default(size=dpi // 7)
    page = Image.new("L" if mode == "1" else "RGB", (width, height), 250)
    draw = ImageDraw.Draw(page)
    lines = [f"{text} line {n} of the scanned page" for n in range(1, 41)]
    for n, line in enumerate(lines):
        draw.text((dpi, dpi + n * dpi // 5), line, fill=20 if mode == "1" else (20, 20, 60), font=face)
    if mode == "RGB":
        grid = np.linspace(0, 1, 2 * dpi)
        photo = np.stack([np.outer(grid, grid) * 255, np.outer(1 - grid, grid) * 255, np.outer(grid, 1 - grid) * 255], -1)
        page.paste(Image.fromarray(photo.astype("uint8")), (dpi * 5, dpi * 8))
    noisy = np.asarray(page).astype("int16") + rng.normal(0, 6, np.asarray(page).shape).astype("int16")
    page = Image.fromarray(noisy.clip(0, 255).astype("uint8"))
    buffer, r = io.BytesIO(), Raw()
    if mode == "1":
        page = page.point(lambda v: 255 if v > 128 else 0).convert("1")
        page.save(buffer, "TIFF", compression="group4", strip_size=10**9, tiffinfo={278: height, 262: 0})
        tiff = Image.open(io.BytesIO(buffer.getvalue()))
        start, size = tiff.tag_v2[273][0], tiff.tag_v2[279][0]
        data = buffer.getvalue()[start:start + size]
        kind = f"/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {width} /Rows {height} >>"
    else:
        page.save(buffer, "JPEG", quality=quality, dpi=(dpi, dpi))
        data, kind = buffer.getvalue(), "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode"
    root, tree, leaf = r.add(), r.add(), r.add()
    font = r.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    image = r.stream(data, f"/Type /XObject /Subtype /Image /Width {width} /Height {height} {kind}", compress=False)
    hidden = "".join(f"BT 3 Tr /F1 10 Tf 72 {770 - n * 14.4:.1f} Td ({line}) Tj ET\n" for n, line in enumerate(lines))
    content = r.stream(f"q 595.4 0 0 841.7 0 0 cm /Im0 Do Q\n{hidden}".encode())
    r.set(leaf, f"<< /Type /Page /Parent {tree} 0 R /MediaBox [0 0 595.4 841.7] /Contents {content} 0 R "
                f"/Resources << /Font << /F1 {font} 0 R >> /XObject << /Im0 {image} 0 R >> >> >>")
    r.set(tree, f"<< /Type /Pages /Count 1 /Kids [{leaf} 0 R] >>")
    r.set(root, f"<< /Type /Catalog /Pages {tree} 0 R >>")
    return r.save(root)


def single(content, resources="", box="0 0 595 842", catalog="", more=None):
    r = Raw()
    root, tree, leaf = r.add(), r.add(), r.add()
    if more:
        resources = more(r)
    body = r.stream(content) if isinstance(content, bytes) else content(r)
    r.set(leaf, f"<< /Type /Page /Parent {tree} 0 R /MediaBox [{box}] /Contents {body} 0 R /Resources << {resources} >> >>")
    r.set(tree, f"<< /Type /Pages /Count 1 /Kids [{leaf} 0 R] >>")
    r.set(root, f"<< /Type /Catalog /Pages {tree} 0 R {catalog} >>")
    return r.save(root)


def zeros(size):
    """A deflate stream of `size` zeros without holding them in memory."""
    packer, chunk, out = zlib.compressobj(9), bytes(1 << 20), []
    for _ in range(size >> 20):
        out.append(packer.compress(chunk))
    return b"".join(out) + packer.flush()


def bomb_image():
    # 40,000 x 40,000 RGB: 4.8 GB of zeros, packed twice.
    data = zlib.compress(zeros(4800 << 20), 9)
    def add(r):
        image = r.stream(data, "/Type /XObject /Subtype /Image /Width 40000 /Height 40000 /ColorSpace /DeviceRGB "
                               "/BitsPerComponent 8 /Filter [/FlateDecode /FlateDecode]", compress=False)
        return f"/XObject << /Im0 {image} 0 R >>"
    return single(b"q 595 0 0 842 0 0 cm /Im0 Do Q", more=add)


def bomb_content():
    data = zlib.compress(zlib.compress(b"0 0 m 9 9 l S\n" * (150 << 20 >> 1), 9), 9)
    return single(lambda r: r.stream(data, "/Filter [/FlateDecode /FlateDecode]", compress=False))


def bomb_forms():
    """Ten forms, each drawing the next one ten times: ten thousand million rectangles."""
    def add(r):
        last = r.stream(b"0 0 9 9 re f", "/Type /XObject /Subtype /Form /BBox [0 0 600 850]")
        for _ in range(10):
            last = r.stream(b"/X Do " * 10, f"/Type /XObject /Subtype /Form /BBox [0 0 600 850] /Resources << /XObject << /X {last} 0 R >> >>")
        return f"/XObject << /X {last} 0 R >>"
    return single(b"/X Do", more=add)


def signed(data):
    from datetime import datetime, timedelta, timezone
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.sign import fields, signers

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Lightsuite test signer")])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(1).not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=3650))
            .add_extension(x509.KeyUsage(True, True, False, False, False, False, False, False, False), True)
            .sign(key, hashes.SHA256()))
    pem = MADE / "signer.pem"
    pem.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (MADE / "signer.key").write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    signer = signers.SimpleSigner.load(str(MADE / "signer.key"), str(pem))
    made = {}
    for label, permission in (("approval", None), ("certified-forms", fields.MDPPerm.FILL_FORMS),
                              ("certified-closed", fields.MDPPerm.NO_CHANGES)):
        writer = IncrementalPdfFileWriter(io.BytesIO(data))
        meta = signers.PdfSignatureMetadata(field_name="Signature1", certify=permission is not None,
                                            docmdp_permissions=permission or fields.MDPPerm.FILL_FORMS)
        made[f"made-signed-{label}.pdf"] = signers.sign_pdf(writer, meta, signer=signer).getvalue()
    return made


def encrypted(data, algorithm, user, owner, limited=False):
    from pypdf import PdfReader, PdfWriter
    from pypdf.constants import UserAccessPermissions
    writer, out = PdfWriter(clone_from=PdfReader(io.BytesIO(data))), io.BytesIO()
    writer.encrypt(user, owner, algorithm=algorithm, permissions_flag=UserAccessPermissions(0) if limited else UserAccessPermissions.all())
    writer.write(out)
    return out.getvalue()


def main():
    MADE.mkdir(parents=True, exist_ok=True)
    entries = []

    def put(name, data, category, **more):
        (MADE / name).write_bytes(data)
        entries.append(dict(name=name, category=category, license="made by make.py", bytes=len(data), **more))

    one, two = rich("Alpha"), rich("Beta", 3)
    put("made-alpha.pdf", one, "rich")
    put("made-beta.pdf", two, "rich")
    for name, data in signed(one).items():
        put(name, data, "signed-ours")
    put("made-aes256.pdf", encrypted(one, "AES-256", "open sesame", "owner"), "encrypted", password="open sesame")
    put("made-aes128.pdf", encrypted(one, "AES-128", "contraseña", "owner"), "encrypted", password="contraseña")
    put("made-rc4.pdf", encrypted(one, "RC4-128", "abc", "owner"), "encrypted", password="abc")
    # Opens without a password and allows nothing. With the password of its owner, everything.
    put("made-limited.pdf", encrypted(one, "AES-256", "", "owner", limited=True), "encrypted", limited=True)
    put("made-limited-rc4.pdf", encrypted(one, "RC4-128", "", "owner", limited=True), "encrypted", limited=True)
    put("made-limited-owner.pdf", encrypted(one, "AES-256", "", "owner", limited=True), "encrypted", password="owner")
    put("made-scan-bw600.pdf", scan("1", 600, "Fictional contract"), "scan-bw")
    put("made-scan-color300.pdf", scan("RGB", 300, "Fictional invoice"), "scan-color")
    put("made-script.pdf", single(b"", catalog="/OpenAction << /S /JavaScript /JS (app.launchURL\\('https://example.com'\\)) >> "
        "/AA << /WC << /S /Launch /F (calc.exe) >> >>"), "hostile")
    whole = (FILES / "tracemonkey.pdf").read_bytes()
    put("made-cut.pdf", whole[:len(whole) * 6 // 10], "damaged")
    put("made-zeroed.pdf", whole[:300000] + bytes(5000) + whole[305000:], "damaged")
    put("made-shifted.pdf", b"garbage before the header\n" * 9 + one, "damaged")
    put("made-bomb-image.pdf", bomb_image(), "bomb")
    put("made-bomb-content.pdf", bomb_content(), "bomb")
    put("made-bomb-forms.pdf", bomb_forms(), "bomb")
    put("made-huge-page.pdf", single(b"0 0 100 100 re f", box="0 0 20000000 20000000"), "bomb")
    (MADE / "made.json").write_text(json.dumps(entries, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{len(entries)} files made")


if __name__ == "__main__":
    main()
