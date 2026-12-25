"""Page images of PDFs and their comparison."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pypdfium2
from PIL import Image

SCALE = 1.0  # 72 dpi: one pixel is one point
LEVEL = 40  # grey levels a pixel must move to count
TOLERANCE = 0.0002  # share of pixels, about 100 on an A4 page


def page_image(document, index: int, scale: float = SCALE) -> np.ndarray:
    page = document[index]
    image = page.render(scale=scale, grayscale=True).to_numpy()
    return image.reshape(image.shape[0], image.shape[1])


def compare_pdfs(before: Path, after: Path, folder: Path) -> list[str]:
    """One line per page that looks different. Saves before | after | difference."""
    a, b = pypdfium2.PdfDocument(before), pypdfium2.PdfDocument(after)
    found = []
    try:
        if len(a) != len(b):
            found.append(f"{len(a)} pages -> {len(b)} pages")
        for index in range(min(len(a), len(b))):
            left, right = page_image(a, index), page_image(b, index)
            if left.shape != right.shape:
                found.append(f"page {index + 1}: size {left.shape[::-1]} -> {right.shape[::-1]}")
                continue
            changed = np.abs(left.astype(np.int16) - right.astype(np.int16)) > LEVEL
            share = float(changed.mean())
            if share > TOLERANCE:
                rows = np.flatnonzero(changed.any(axis=1))
                found.append(f"page {index + 1}: {share:.2%} of pixels differ, from {rows[0]} to {rows[-1]} pt")
                if len(found) <= 6:
                    folder.mkdir(parents=True, exist_ok=True)
                    mask = np.where(changed, 0, 255).astype(np.uint8)
                    Image.fromarray(np.hstack([left, right, mask])).save(folder / f"page-{index + 1}.png")
    finally:
        a.close()
        b.close()
    return found
