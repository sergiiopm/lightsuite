import type { PictureSpec } from "@/engine/contract";
import { anchorToBox, type Box, type GridGeometry } from "@/charts/geometry";

/** Where the picture goes, as `Box` of the layer over the cells. */
export function pictureBox(grid: GridGeometry, picture: PictureSpec): Box {
  const box = anchorToBox(grid, picture.anchor);
  if (!picture.size) return box;
  const zoom = grid.getViewport().zoom;
  return { ...box, w: picture.size[0] * zoom, h: picture.size[1] * zoom };
}

/** The frame before turning it. Excel keeps the one of a picture nearly on its side already turned. */
export function frameOf(box: Box, picture: PictureSpec): Box {
  const angle = ((picture.rotation % 180) + 180) % 180;
  if (picture.size || angle < 45 || angle >= 135) return box;
  return { x: box.x + (box.w - box.h) / 2, y: box.y + (box.h - box.w) / 2, w: box.h, h: box.w };
}

/** The whole picture inside its frame, in parts of it: what is cut is left outside. */
export function imageIn(crop: PictureSpec["crop"]): Box {
  const [l, t, r, b] = crop;
  const w = 1 / Math.max(0.001, 1 - l - r);
  const h = 1 / Math.max(0.001, 1 - t - b);
  return { x: -l * w, y: -t * h, w, h };
}

const STARTS: ReadonlyArray<readonly [string, ReadonlyArray<number>]> = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["image/gif", [0x47, 0x49, 0x46, 0x38]],
  ["image/bmp", [0x42, 0x4d]],
];

/** By its first bytes: the extension of the part may be another. `null` for those the program cannot draw (EMF, WMF, TIFF). */
export function typeOf(bytes: Uint8Array): string | null {
  const known = STARTS.find(([, start]) => start.every((b, i) => bytes[i] === b));
  if (known) return known[0];
  const text = String.fromCharCode(...bytes.subarray(0, 400));
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  return /^(\u00ef\u00bb\u00bf)?\s*<(\?xml|svg|!--|!DOCTYPE svg)/.test(text) && text.includes("<svg") ? "image/svg+xml" : null;
}
