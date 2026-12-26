/** The app for the tests of real use: what a person does with mouse and keyboard, and what the saved file has inside. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { deflateSync, crc32, inflateRawSync } from "node:zlib";
import { place, run, tauri, until } from "./harness.mjs";

/** `DOCLIGHT_EXE`, or the release build, or with `--debug` the one of `npx tauri build --debug --no-bundle`. */
export const exe = process.env.DOCLIGHT_EXE ?? path.join(tauri, `target/${process.argv.includes("--debug") ? "debug" : "release"}/doclight.exe`);
const VIEW = ".scroll:not(.is-hidden)";

/** The app in Spanish, whatever the language of Windows. `env` adds to its environment. */
export async function open(files, env) {
  const at = await place(exe);
  const app = await at.start(files?.(at) ?? [], env);
  const { page, ask } = app;
  page.setDefaultTimeout(8000);
  await page.waitForSelector(`${VIEW} .dl-sheet`, { timeout: 30_000 });
  await page.evaluate(() => { localStorage.setItem("doclight.language", "es"); location.reload(); });
  await page.waitForFunction(() => document.documentElement.lang === "es");
  await page.waitForSelector(`${VIEW} .dl-sheet`, { timeout: 30_000 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const text = page.locator(`${VIEW} .dl-stage > .ProseMirror`);
  await text.click();
  const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); };
  const type = (value) => page.keyboard.type(value, { delay: 5 });
  const t = {
    ...app, at, errors, text, press, type,
    tab: () => page.locator(".tab[aria-selected=true] .tab-name").textContent(),
    /** Answers the file dialog of Windows. */
    answer: (file) => until(async () => (await ask(`answer ${file}`)) === "ok", "no file dialog"),
    /** Runs an action by its name, from the palette. */
    async command(name) {
      await press("Control+k");
      await type(name);
      const option = page.locator("#palette-list [aria-selected=true] span").first();
      const found = (await option.textContent()).toLowerCase();
      assert(found.includes(name.toLowerCase()), `the palette offers "${found}" for "${name}"`);
      await press("Enter");
      await page.locator("dialog.palette").waitFor({ state: "detached" });
    },
    /** Clicks in the middle of some words of the text: once to put the cursor, twice for the word, three times for the paragraph. */
    async click(words, clickCount = 1) {
      const point = await text.evaluate((root, wanted) => {
        for (const block of root.querySelectorAll("p, h1, h2, h3, h4, h5, h6")) {
          // The words may be in several pieces, by their format or their comments.
          const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
          const nodes = [];
          while (texts.nextNode()) nodes.push(texts.currentNode);
          const index = nodes.map((node) => node.data).join("").indexOf(wanted) + Math.floor(wanted.length / 2);
          if (index < Math.floor(wanted.length / 2)) continue;
          let before = 0;
          const node = nodes.find(({ length }) => (before += length) > index);
          block.scrollIntoView({ block: "center" });
          const range = document.createRange();
          range.setStart(node, index - before + node.length);
          range.setEnd(node, index - before + node.length + 1);
          const { left, top, height } = range.getBoundingClientRect();
          return { x: left + 1, y: top + height / 2 };
        }
        return null;
      }, words);
      assert(point, `"${words}" is not in the text`);
      await page.mouse.click(point.x, point.y, { clickCount });
    },
    /** Saves with Ctrl+S, the first time with a name, and gives what the file has. */
    async save(file, isNew = false) {
      await press("Control+s");
      if (isNew) await t.answer(file);
      // Much longer than it takes, for a computer that is doing other things.
      await page.waitForFunction(() => !document.querySelector(".tab[aria-selected=true] .tab-dot"), undefined, { timeout: 30_000 });
      await until(() => existsSync(file), "there is no file");
      return readDocx(file);
    },
  };
  return t;
}

/** Runs the tests in order. With `DOCLIGHT_SHOTS`, a folder, it keeps a picture of the window for each one that fails. */
export async function check(name, tests, t) {
  const shots = process.env.DOCLIGHT_SHOTS;
  let number = 0;
  const watched = Object.fromEntries(Object.entries(tests).map(([title, test]) => [title, async () => {
    number += 1;
    await test().catch(async (error) => {
      if (shots) await t.page.screenshot({ path: path.join(shots, `${name}-${number}.png`) }).catch(() => {});
      throw error;
    });
  }]));
  const failed = await run(name, watched, t);
  await t.at.clean();
  process.exit(failed ? 1 : 0);
}

const NAMES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };
const plain = (xml) => xml.replace(/&(?:lt|gt|quot|apos|amp);/g, (name) => NAMES[name]);
export const textOf = (xml) => plain([...xml.matchAll(/<w:(?:t|delText)(?: [^>]*)?>([^<]*)</g)].map((match) => match[1]).join(""));

/** What is inside a .docx, read without any code of the app. */
export async function readDocx(file) {
  const zip = await readFile(file);
  const parts = new Map();
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [size, name, extra, comment] = [zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    parts.set(zip.toString("utf8", at + 46, at + 46 + name), zip.readUInt16LE(at + 10) ? inflateRawSync(data) : data);
    at += 46 + name + extra + comment;
  }
  const xml = (name) => parts.get(name)?.toString("utf8") ?? "";
  const document = xml("word/document.xml");
  return {
    parts, xml, document,
    /** The first paragraphs come first, also those of tables. */
    paragraphs: [...document.matchAll(/<w:p(?: [^>]*)?(?:\/>|>.*?<\/w:p>)/gs)].map(([content]) => ({
      xml: content, text: textOf(content), style: /<w:pStyle w:val="([^"]+)"/.exec(content)?.[1] ?? null, runs: content.match(/<w:r(?: [^>]*)?>.*?<\/w:r>/gs) ?? [],
    })),
    /** Names of the parts of this kind that have something written. */
    named: (pattern) => [...parts.keys()].filter((name) => pattern.test(name)),
    /** The bytes of every image a part shows, as text. Fails if one of them is not in the file. */
    images(part = "word/document.xml") {
      const relations = xml(part.replace(/([^/]+)$/, "_rels/$1.rels"));
      return [...xml(part).matchAll(/r:embed="([^"]*)"/g)].map(([, id]) => {
        const target = new RegExp(`<Relationship [^>]*Id="${id}"[^>]*>`).exec(relations)?.[0].match(/Target="([^"]+)"/)?.[1];
        const bytes = target && parts.get(target.startsWith("/") ? target.slice(1) : `word/${target}`);
        assert(bytes?.length, `an image of ${part} is not in the file`);
        return bytes.toString("base64");
      });
    },
  };
}

/** A file with its parts as they are, not compressed. */
export function zip(parts) {
  const files = [];
  const list = [];
  let at = 0;
  for (const [name, content] of Object.entries(parts)) {
    const data = Buffer.from(content);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20, 4);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    head.copy(entry, 6, 4, 28);
    entry.writeUInt32LE(at, 42);
    files.push(head, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(names.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...files, names, end]);
}

/** A picture of one color, to tell one image from another. */
export function png(width, height, color) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(width).fill(Buffer.from(color)))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(line)))), chunk("IEND", Buffer.alloc(0))]);
}
