/** Geometry of cropping, in fractions of the whole picture. */
export interface CropBox { l: number; t: number; r: number; b: number }
export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const MIN = 0.03;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function moveCrop(box: CropBox, dx: number, dy: number): CropBox {
  const x = clamp(dx, -box.l, box.r);
  const y = clamp(dy, -box.t, box.b);
  return { l: box.l + x, r: box.r - x, t: box.t + y, b: box.b - y };
}

/** `ratio` is the width of the frame between its height, in fractions of the picture. */
export function dragCrop(box: CropBox, handle: Handle, dx: number, dy: number, ratio?: number | null): CropBox {
  const next = { ...box };
  if (handle.includes("w")) next.l = clamp(box.l + dx, 0, 1 - box.r - MIN);
  if (handle.includes("e")) next.r = clamp(box.r - dx, 0, 1 - box.l - MIN);
  if (handle.includes("n")) next.t = clamp(box.t + dy, 0, 1 - box.b - MIN);
  if (handle.includes("s")) next.b = clamp(box.b - dy, 0, 1 - box.t - MIN);
  return ratio ? fitRatio(next, ratio, handle) : next;
}

/** Shrinks the frame to a proportion. The side opposite to the handle stays; without a handle, the center. */
export function fitRatio(box: CropBox, ratio: number, handle?: Handle): CropBox {
  let width = 1 - box.l - box.r;
  let height = 1 - box.t - box.b;
  if (handle === "n" || handle === "s") width = height * ratio;
  else if (handle === "e" || handle === "w") height = width / ratio;
  else if (width / height > ratio) width = height * ratio;
  else height = width / ratio;
  const roomX = handle?.includes("w") ? 1 - box.r : handle?.includes("e") ? 1 - box.l : 1;
  const roomY = handle?.includes("n") ? 1 - box.b : handle?.includes("s") ? 1 - box.t : 1;
  const scale = Math.min(1, roomX / width, roomY / height);
  width *= scale;
  height *= scale;
  const centerX = (box.l + 1 - box.r) / 2;
  const centerY = (box.t + 1 - box.b) / 2;
  const l = handle?.includes("w") ? 1 - box.r - width : handle?.includes("e") ? box.l : clamp(centerX - width / 2, 0, 1 - width);
  const t = handle?.includes("n") ? 1 - box.b - height : handle?.includes("s") ? box.t : clamp(centerY - height / 2, 0, 1 - height);
  return { l, t, r: 1 - l - width, b: 1 - t - height };
}

/** Size of the whole picture and the new frame, to `crop` and `width` and `height` of the node. */
export function cropAttrs(full: { width: number; height: number }, box: CropBox) {
  const part = (value: number) => Math.round(value * 100000);
  const crop = { l: part(box.l), t: part(box.t), r: part(box.r), b: part(box.b) };
  return {
    crop: crop.l || crop.t || crop.r || crop.b ? crop : null,
    width: Math.max(1, Math.round(full.width * (1 - box.l - box.r))), height: Math.max(1, Math.round(full.height * (1 - box.t - box.b))),
  };
}
