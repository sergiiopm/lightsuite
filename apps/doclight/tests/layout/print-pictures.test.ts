// @vitest-environment node
/** The pictures of the pages that are printed: those far from the window, broken ones and those that never answer. */
import { deflateSync } from "node:zlib";
import type { Route } from "playwright";
import { beforeEach, describe, expect, it } from "vitest";
import { browserSuite } from "./suite";

const { page, session } = browserSuite();

/** A PNG of one color that takes as much memory as a photograph of that size. */
function png(width: number, height: number): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
    const size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  return Buffer.concat([Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.alloc(height * (width * 3 + 1), 0x55))), chunk("IEND", Buffer.alloc(0))]);
}

let asked: string[] = [];
const small = png(4, 4);
/** `good-3.png` has a picture, `broken-…` is not one and `silent-…` never answers. */
const answer = async (route: Route, body: Buffer) => {
  const name = route.request().url().split("/").pop()!;
  asked.push(name);
  if (name.startsWith("silent")) return;
  await route.fulfill({ contentType: "image/png", body: name.startsWith("broken") ? Buffer.from("no") : body });
};

/** One picture in each page, and what `printPages` says of them. */
const printed = (names: string[], limit?: number, resolution?: number, attrs = {}) => page().evaluate(async ({ names, limit, resolution, attrs }) => {
  const { content } = harness;
  harness.media = Object.fromEntries(names.map((name) => [name, `/pictures/${name}`]));
  await harness.open(content.doc(...names.map((mediaId, index) => content.p(
    [content.text(`Picture ${index}`), { type: "image", attrs: { mediaId, width: 3600000, height: 2700000, ...attrs } }], { pageBreakBefore: index > 0 },
  ))), content.plainParts());
  const started = performance.now();
  const done = harness.print(limit, resolution);
  const ready = await Promise.race([
    new Promise<boolean>((resolve) => {
      const look = () => (document.documentElement.dataset.print === "ready" ? resolve(true) : setTimeout(look, 5));
      look();
    }),
    new Promise<boolean>((resolve) => setTimeout(resolve, 20_000, false)),
  ]);
  const images = [...document.querySelectorAll<HTMLImageElement>("body > :last-child img:not(.ProseMirror-separator)")];
  const state = { ready, time: performance.now() - started, drawn: images.filter((image) => image.complete && image.naturalWidth > 0).length };
  const sizes = await Promise.all(images.map(async (image) => {
    const kind = image.src.startsWith("blob:") ? (await (await fetch(image.src)).blob()).type : "as it was";
    return `${kind} ${image.naturalWidth}x${image.naturalHeight}`;
  }));
  if (!ready) return { ...state, missing: -1, left: true, sizes };
  harness.endPrint();
  delete document.documentElement.dataset.print;
  return { ...state, missing: await done, sizes, left: document.documentElement.classList.contains("dl-printing") };
}, { names, limit, resolution, attrs });

const pictures = (count: number, name = "good") => Array.from({ length: count }, (_, index) => `${name}-${index}.png`);

describe("pictures of the pages that are printed", () => {
  beforeEach(async () => {
    asked = [];
    await page().unroute("**/pictures/**");
    await page().route("**/pictures/**", (route) => answer(route, small));
  });

  it("brings those that the screen has not needed yet", async () => {
    const result = await printed(pictures(30));
    expect(result).toMatchObject({ ready: true, drawn: 30, missing: 0, left: false });
    expect(new Set(asked).size).toBe(30);
  });
  it("goes on without a broken one, and says it", async () => {
    // The browser writes the failure to the console.
    const result = await printed([...pictures(4), "broken-0.png", ...pictures(3, "other")]);
    session().errors.splice(0);
    expect(result).toMatchObject({ ready: true, drawn: 7, missing: 1, left: false });
  });
  it("goes on without one that never answers", async () => {
    const result = await printed([...pictures(4), "silent-0.png"], 400);
    expect(result).toMatchObject({ ready: true, drawn: 4, missing: 1, left: false });
    expect(result.time).toBeGreaterThan(390);
  });
  it("prints 200 big pictures", async () => {
    await page().unroute("**/pictures/**");
    const big = png(3000, 2250);
    await page().route("**/pictures/**", (route) => answer(route, big));
    expect(await printed(pictures(200))).toMatchObject({ ready: true, drawn: 200, missing: 0, left: false });
  }, 60_000);

  describe("for a PDF", () => {
    /** A photograph, which only a JPEG makes small. */
    const photo = (width: number, height: number, type: string) => page().evaluate(async ({ width, height, type }) => {
      const canvas = new OffscreenCanvas(width, height);
      const pen = canvas.getContext("2d")!;
      const grain = new ImageData(width, height);
      for (let index = 0; index < grain.data.length; index += 1) grain.data[index] = index % 4 === 3 ? 255 : 90 + Math.random() * 70;
      pen.putImageData(grain, 0, 0);
      const blob = await canvas.convertToBlob({ type });
      return new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.readAsDataURL(blob);
      });
    }, { width, height, type });
    const serve = async (files: Record<string, { type: string; bytes: string }>) => {
      await page().unroute("**/pictures/**");
      await page().route("**/pictures/**", (route) => {
        const { type, bytes } = files[route.request().url().split("/").pop()!];
        return route.fulfill({ contentType: type, body: Buffer.from(bytes, "base64") });
      });
    };

    it("brings pictures down to what Word leaves, in their own format", async () => {
      // 10 cm by 7.5 cm, so 787 pixels at 200 for each inch. Word leaves one of 945 as it is.
      await serve({
        "big.jpg": { type: "image/jpeg", bytes: await photo(2000, 1500, "image/jpeg") },
        "big.png": { type: "image/png", bytes: await photo(1600, 1200, "image/png") },
        "near.jpg": { type: "image/jpeg", bytes: await photo(945, 709, "image/jpeg") },
        "small.jpg": { type: "image/jpeg", bytes: await photo(300, 225, "image/jpeg") },
      });
      const names = ["big.jpg", "big.png", "near.jpg", "small.jpg"];
      expect(await printed(names, undefined, 200)).toMatchObject({
        missing: 0, sizes: ["image/jpeg 788x591", "image/png 788x591", "as it was 945x709", "as it was 300x225"],
      });
      expect((await printed(names)).sizes).toEqual(["as it was 2000x1500", "as it was 1600x1200", "as it was 945x709", "as it was 300x225"]);
    });
    it("counts what a crop hides", async () => {
      await serve({ "big.jpg": { type: "image/jpeg", bytes: await photo(3000, 2250, "image/jpeg") } });
      const { sizes } = await printed(["big.jpg"], undefined, 200, { crop: { l: 50000, t: 50000, r: 0, b: 0 }, rotation: 30 });
      expect(sizes).toEqual(["image/jpeg 1575x1181"]);
    });
    it("goes on without those that are broken or never answer", async () => {
      const result = await printed(["broken-0.png", ...pictures(4), ...pictures(7, "silent")], 300, 200);
      session().errors.splice(0);
      expect(result).toMatchObject({ ready: true, drawn: 4, missing: 8, left: false });
    });
  });
});
