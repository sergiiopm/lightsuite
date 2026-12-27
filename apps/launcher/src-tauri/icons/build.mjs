/**
 * Draws the app icon from `packages/brand/marks`, flat and on nothing:
 *
 *   node src-tauri/icons/build.mjs      from apps/launcher
 *
 * Sizes up to 32 pixels use the mark drawn for them.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const marks = path.resolve(here, "../../../../packages/brand/marks");
const large = await readFile(path.join(marks, "lightsuite.svg"), "utf8");
const small = await readFile(path.join(marks, "lightsuite-small.svg"), "utf8");

const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage();
/** RGBA and PNG of the mark at one size. */
async function draw(size) {
  const { png, rgba } = await page.evaluate(
    async ([svg, size]) => {
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(svg.replace("<svg ", `<svg width="${size}" height="${size}" `))}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0, size, size);
      return { png: canvas.toDataURL("image/png").split(",")[1], rgba: Array.from(context.getImageData(0, 0, size, size).data) };
    },
    [size <= 32 ? small : large, size],
  );
  return { size, png: Buffer.from(png, "base64"), rgba };
}

/** The classic bitmap that every reader of .ico understands, the installer's included. */
function bitmap({ size, rgba }) {
  const maskRow = Math.ceil(size / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8);
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const row = size - 1 - y;
      out.set([rgba[from + 2], rgba[from + 1], rgba[from], rgba[from + 3]], 40 + (row * size + x) * 4);
      if (rgba[from + 3] === 0) out[40 + size * size * 4 + row * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

const drawn = [];
for (const size of [16, 20, 24, 28, 32, 40, 48, 64, 96, 128, 256]) drawn.push(await draw(size));
await browser.close();
const images = drawn.map((image) => (image.size >= 128 ? image.png : bitmap(image)));
const head = Buffer.alloc(6 + 16 * drawn.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(drawn.length, 4);
let offset = head.length;
drawn.forEach(({ size }, i) => {
  const at = 6 + 16 * i;
  head.set([size % 256, size % 256], at);
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(images[i].length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
await writeFile(path.join(here, "icon.ico"), Buffer.concat([head, ...images]));
const png = (size) => drawn.find((d) => d.size === size).png;
for (const size of [32, 128]) await writeFile(path.join(here, `${size}x${size}.png`), png(size));
await writeFile(path.resolve(here, "../../public/icon.png"), png(128));
