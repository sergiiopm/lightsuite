/**
 * The pictures of a copy of the pages. They come a few at a time: each one is whole in memory while it travels, and
 * 200 photographs at once are gigabytes.
 */

/** Without news of any picture in this time, the pages go without those that are left. */
export const PATIENCE = 15_000;
const AT_ONCE = 6;
/** What Word leaves in its PDF, in pixels per inch. It brings down 300, but not 240. */
export const WORD_RESOLUTION = 200;
const WORTH_IT = 1.25;
/** Each one is decoded whole, some 50 MB for a photograph of 12 megapixels. */
const REDUCED_AT_ONCE = 3;
/** Smaller files are left as they are. */
const SMALL = 32 << 10;
const QUALITY = 0.85;

export interface Pictures {
  /** How many cannot be drawn. */
  missing: number;
  /** Once the pages are not needed. */
  release(): void;
}

export interface PictureOptions {
  limit?: number;
  /** Brings down to these pixels per inch those that have many more for their size on the page. */
  resolution?: number;
}

/** Brings the pictures, also those that the screen has not needed yet. */
export async function loadPictures(images: HTMLImageElement[], { limit = PATIENCE, resolution }: PictureOptions = {}): Promise<Pictures> {
  // The same picture in many places, as a logo in each header, is one in the PDF too.
  const groups = new Map<string, HTMLImageElement[]>();
  for (const image of images) {
    const source = image.getAttribute("src");
    if (source) groups.set(source, [...(groups.get(source) ?? []), image]);
  }
  const queue = [...groups];
  const made: string[] = [];
  let over = false;
  await new Promise<void>((resolve) => {
    let running = 0;
    let timer = 0;
    const end = () => {
      clearTimeout(timer);
      over = true;
      resolve();
    };
    const wait = () => {
      clearTimeout(timer);
      // Those that do not answer must not keep out the ones behind them.
      timer = window.setTimeout(() => (queue.length ? start(Infinity) : end()), limit);
    };
    const start = (places: number) => {
      while (queue.length && running < places) {
        running += 1;
        void bring(...queue.shift()!).finally(() => {
          running -= 1;
          if (over) return;
          if (queue.length || running) start(resolution ? REDUCED_AT_ONCE : AT_ONCE);
          else end();
        });
      }
      if (running) wait();
      else end();
    };
    start(resolution ? REDUCED_AT_ONCE : AT_ONCE);
  });
  return { missing: images.filter((image) => !image.complete || !image.naturalWidth).length, release: () => made.splice(0).forEach((url) => URL.revokeObjectURL(url)) };

  async function bring(source: string, group: HTMLImageElement[]): Promise<void> {
    const reduced = resolution ? await reduce(source, group, resolution).catch(() => null) : null;
    if (over) return;
    const url = reduced && URL.createObjectURL(reduced);
    if (url) made.push(url);
    await Promise.all(group.map((image) => new Promise<void>((resolve) => {
      image.addEventListener("load", () => resolve(), { once: true });
      image.addEventListener("error", () => resolve(), { once: true });
      if (url) image.src = url;
      // The view gives every picture `lazy`, and the copy is far from the window.
      image.loading = "eager";
      image.decoding = "sync";
      if (image.complete) resolve();
    })));
  }
}

/** The picture with the pixels it needs, or null if it is better as it is. A JPEG stays a JPEG, and the others lose nothing but pixels. */
async function reduce(source: string, group: HTMLImageElement[], resolution: number): Promise<Blob | null> {
  // In pixels of CSS, 96 for each inch, with what a crop hides and without any rotation.
  const width = Math.max(...group.map((image) => image.offsetWidth * growthOf(image))) * (resolution / 96);
  const height = Math.max(...group.map((image) => image.offsetHeight * growthOf(image))) * (resolution / 96);
  if (!width || !height) return null;
  const answer = await fetch(source);
  const original = answer.ok ? await answer.blob() : null;
  // One made of lines has no pixels to take out.
  if (!original || original.size < SMALL || original.type.startsWith("image/svg")) return null;
  const bitmap = await createImageBitmap(original);
  try {
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    if (scale * WORTH_IT > 1) return null;
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const pen = canvas.getContext("2d", { willReadFrequently: true })!;
    pen.imageSmoothingQuality = "high";
    pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const isJpeg = original.type === "image/jpeg";
    const reduced = await canvas.convertToBlob(isJpeg ? { type: "image/jpeg", quality: QUALITY } : { type: "image/png" });
    return isJpeg && reduced.size >= original.size ? null : reduced;
  } finally {
    bitmap.close();
  }
}

/** A drawing can be scaled to the size it has in the document. */
function growthOf(image: HTMLImageElement): number {
  const box = image.closest<HTMLElement>(".dl-in");
  return box?.offsetWidth ? Math.max(1, box.getBoundingClientRect().width / box.offsetWidth) : 1;
}
