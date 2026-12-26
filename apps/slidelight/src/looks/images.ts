/**
 * Pictures before they go into a deck: only formats that every PowerPoint shows, upright, and with
 * no more pixels than a slide can use. What is right already goes in as it came, byte by byte.
 */
export interface Ready { bytes: Uint8Array; /** Length of the SVG at the end of `bytes`. */ drawing: number }

/** A slide fills a 4K screen with room to crop. */
const LONGEST = 3200;
/** A drawing stands for itself in new versions. Its PNG is for the others. */
const DRAWING = 1920;
/** Above this a file is written again, in case it can be smaller. */
const HEAVY = 3 * 2 ** 20;
const LARGEST = 200 * 2 ** 20;

export const isPicture = ({ type, name }: File): boolean => type.startsWith("image/") || /\.(png|jpe?g|jfif|gif|svg|webp|avif|bmp|ico)$/i.test(name);

/** How a camera says that a JPEG has to be turned: 1 is upright. */
export function orientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 4 < view.byteLength && view.getUint8(at) === 0xff) {
    const mark = view.getUint8(at + 1);
    const length = view.getUint16(at + 2);
    if (mark === 0xda) break;
    if (mark === 0xe1 && at + 18 < view.byteLength && view.getUint32(at + 4) === 0x45786966) {
      const tiff = at + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const list = tiff + view.getUint32(tiff + 4, little);
      if (list + 2 > view.byteLength) return 1;
      const count = view.getUint16(list, little);
      for (let index = 0; index < count && list + 14 + index * 12 <= view.byteLength; index += 1) {
        if (view.getUint16(list + 2 + index * 12, little) === 0x0112) return view.getUint16(list + 10 + index * 12, little);
      }
    }
    at += 2 + length;
  }
  return 1;
}

const starts = (bytes: Uint8Array, ...values: number[]) => values.every((value, index) => bytes[index] === value);
const isDrawing = (bytes: Uint8Array) => /<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 4096))) && !bytes.subarray(0, 64).includes(0);

async function write(canvas: OffscreenCanvas, type: "image/png" | "image/jpeg"): Promise<Uint8Array> {
  return new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.9 })).arrayBuffer());
}
function isOpaque(canvas: OffscreenCanvas): boolean {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false;
  return true;
}

async function drawing(svg: Uint8Array): Promise<Ready> {
  const url = URL.createObjectURL(new Blob([svg as BlobPart], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const [w, h] = [image.naturalWidth || 300, image.naturalHeight || 150];
    const scale = DRAWING / Math.max(w, h);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await write(canvas, "image/png");
    const bytes = new Uint8Array(png.length + svg.length);
    bytes.set(png);
    bytes.set(svg, png.length);
    return { bytes, drawing: svg.length };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Throws when nobody here can read it. */
export async function readPicture(file: Blob): Promise<Ready> {
  if (file.size > LARGEST) throw new Error("too large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isDrawing(bytes)) return drawing(bytes);
  const asIs: Ready = { bytes, drawing: 0 };
  const jpeg = starts(bytes, 0xff, 0xd8);
  const png = starts(bytes, 0x89, 0x50, 0x4e, 0x47);
  const whole = await createImageBitmap(new Blob([bytes]));
  const { width, height } = whole;
  // It may move, and writing it again would stop it.
  if (starts(bytes, 0x47, 0x49, 0x46)) {
    whole.close();
    return asIs;
  }
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  if (scale === 1 && bytes.length <= HEAVY && (png || (jpeg && orientation(bytes) === 1))) {
    whole.close();
    return asIs;
  }
  const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingQuality = "high";
  context.drawImage(whole, 0, 0, canvas.width, canvas.height);
  whole.close();
  let best: Uint8Array;
  if (jpeg) best = await write(canvas, "image/jpeg");
  else {
    best = await write(canvas, "image/png");
    // A photograph kept as PNG is several times its size for nothing that is seen.
    if (best.length > HEAVY / 2 && isOpaque(canvas)) best = await write(canvas, "image/jpeg");
  }
  const upright = png || (jpeg && orientation(bytes) === 1);
  return upright && scale === 1 && best.length >= bytes.length ? asIs : { bytes: best, drawing: 0 };
}
