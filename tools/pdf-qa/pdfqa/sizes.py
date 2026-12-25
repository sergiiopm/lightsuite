"""What each engine would add to the installer: size on disk, and packed with LZMA as NSIS does."""
import lzma

from .paths import ENGINES, NODE, SPIKE

JS = NODE / "node_modules" / "pdfjs-dist"


def main():
    groups = {
        "pdfium.dll (without V8)": [ENGINES / "pdfium" / "bin" / "pdfium.dll"],
        "qpdf30.dll": [next((ENGINES / "qpdf").glob("*/bin/qpdf*.dll"))],
        "pdf.js, code (main and worker)": [JS / "build" / "pdf.min.mjs", JS / "build" / "pdf.worker.min.mjs"],
        "pdf.js, cmaps, fonts, wasm and profiles": [p for d in ("cmaps", "standard_fonts", "wasm", "iccs") for p in (JS / d).rglob("*") if p.is_file()],
        "pdf-spike.exe (lopdf, codecs, everything)": [SPIKE],
    }
    print("| Part | On disk | Packed |\n|---|---|---|")
    for name, files in groups.items():
        data = b"".join(p.read_bytes() for p in files)
        packed = lzma.compress(data, preset=9 | lzma.PRESET_EXTREME)
        print(f"| {name} | {len(data) / 1e6:.2f} MB | {len(packed) / 1e6:.2f} MB |")


if __name__ == "__main__":
    main()
