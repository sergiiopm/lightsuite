/**
 * How long the app takes, against the targets of docs/slidelight/PLAN.md. About a minute.
 *
 *   npm run build
 *   cargo build -j 6 --release --features tauri/custom-protocol            from src-tauri
 *   node tests/app/speed.mjs [exe]
 *
 * It only says something on an idle PC. The times are of the page: from the key to the end of its work,
 * and from the key to the frame in which the slide shows it. A frame every 16 ms rounds the second up.
 */
import path from "node:path";
import { hands, place, tauri } from "./harness.mjs";

const exe = path.resolve(process.argv[2] ?? path.join(tauri, "target/release/slidelight.exe"));
const p = await place(exe);
const SLIDES = 100;
const sorted = (list) => list.toSorted((a, b) => a - b);
const at = (list, part) => sorted(list)[Math.min(list.length - 1, Math.floor(list.length * part))];
const rows = [];
const row = (what, list, target) => rows.push({ what, times: list.length, "median ms": Math.round(at(list, 0.5) * 10) / 10, "95 % ms": Math.round(at(list, 0.95) * 10) / 10, target });

// ---- start, until there is a caret in an empty deck that is on the screen
const starts = [];
let running;
// Without its host an app would stay open where nobody sees it.
process.on("unhandledRejection", fail);
process.on("uncaughtException", fail);
async function fail(error) {
  console.error(error);
  await running?.stop().catch(() => {});
  process.exit(1);
}
const begin = async (files) => {
  const t = running = hands(await p.start(files));
  await t.page.waitForSelector(".script-page .text");
  return t;
};
for (let i = 0; i < 6; i++) {
  const t = await begin();
  await t.page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length);
  const shown = await t.page.evaluate(() => performance.timeOrigin + performance.getEntriesByName("first-contentful-paint")[0].startTime);
  // The first one fills the cache of the web view.
  if (i) starts.push(shown - t.launched);
  await t.stop();
}
row("start", starts, 1000);

// ---- a deck of 100 slides, made here
const t = await begin();
const add = (from, count) => t.page.evaluate(([first, many]) => {
  const slide = (n) => [
    `Lámina ${n}\n${n} puestos abiertos por la tarde\n12 mesas en la plaza\n3 accesos nuevos`,
    `Lámina ${n}\n- Un punto con algo de texto detrás\n- Otro punto más corto\n  - Un detalle\n> Lo que se dice aquí`,
    `Lámina ${n}\n${n} % de las visitas\nRecuento propio`,
  ][n % 3];
  const data = new DataTransfer();
  data.setData("text/plain", Array.from({ length: many }, (_, i) => slide(first + i)).join("\n\n"));
  document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, [from, count]);
await add(1, SLIDES);
await t.page.waitForFunction((count) => document.querySelectorAll(".script .blk").length === count, SLIDES);
const file = p.file("cien.pptx");
await t.press("Control+s");
await t.answer(file);
await t.clean();

// ---- what the page looks at, frame by frame
const watch = (page) => page.evaluate(() => {
  const words = () => [...(document.querySelector(".live .slide")?.shadowRoot.querySelectorAll(".p") ?? [])].map((p) => p.textContent).join("\n").replace(/\u200b/g, "").replace(/\s+/g, " ");
  window.speed = { done: [] };
  let down = 0;
  // The next message is read when the key and all it caused at once are over.
  const next = new MessageChannel();
  next.port1.onmessage = ({ data }) => window.speed.done.push(performance.now() - data);
  window.addEventListener("keydown", (event) => { down = event.timeStamp; }, true);
  window.addEventListener("input", () => next.port2.postMessage(down));
  /** From the last key until the slide says something it did not say. */
  window.untilSays = (wanted) => new Promise((resolve, reject) => {
    const limit = performance.now() + 5000;
    const look = () => {
      if (words().includes(wanted)) return resolve(performance.now() - down);
      if (performance.now() > limit) return reject(new Error(`the slide does not say ${wanted}: ${words()}`));
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
});
const key = async (page, name, wanted) => {
  const seen = page.evaluate((text) => window.untilSays(text), wanted);
  await page.keyboard.press(name);
  return seen;
};

// ---- letters, in the title of a slide in the middle
await watch(t.page);
const middle = t.page.locator(".script .blk").nth(49).locator(".ti");
await middle.click();
await t.press("End");
const write = async (title, text) => {
  const letters = [];
  for (const letter of text) {
    title += letter;
    // A space at the end is not drawn until something follows.
    if (letter === " ") await t.press("Space");
    else letters.push(await key(t.page, letter, title));
  }
  return letters;
};
const letters = await write("Lámina 50", " abre los lunes y los martes por la tarde");
row("letter, the page is free again", await t.page.evaluate(() => window.speed.done), 16);
row("letter, on the slide", letters, 50);

// ---- another slide, to one never seen and back to one seen
const turns = [];
for (let n = 10; n < 40; n++) {
  const line = t.page.locator(".script .blk").nth(n - 1).locator(".ti, .li").last();
  await line.click();
  await t.press("End");
  await t.page.waitForTimeout(60);
  // Over the note, if it has one.
  let steps = 0;
  while ((await t.status()).startsWith(`Diapositiva ${n} `) && steps++ < 4) {
    const seen = t.page.evaluate((wanted) => window.untilSays(wanted).catch(() => null), `Lámina ${n + 1}`).catch(() => null); // Nobody waits for it when the caret stays.
    await t.press("ArrowDown");
    const moved = (await t.status()).startsWith(`Diapositiva ${n + 1} `);
    if (moved) { turns.push(await seen); break; }
  }
}
row("change slide", turns.filter((time) => time !== null), 50);

// ---- letters again, in a deck four times as long
await t.press("Control+End", "Control+Enter");
await add(SLIDES + 1, SLIDES * 3);
await t.page.waitForFunction((count) => document.querySelectorAll(".script .blk").length === count, SLIDES * 4);
await t.page.waitForTimeout(1500);
await t.page.locator(".script .blk").nth(249).locator(".ti").click();
await t.press("End");
row("letter, on the slide, with 400 slides", await write("Lámina 250", " abre los lunes y los martes"), 50);
await t.stop();

// ---- open it, from the start of the app and from the app already open
const opens = [];
for (let i = 0; i < 4; i++) {
  const next = running = hands(await p.start([file]));
  const from = next.launched;
  await next.page.waitForFunction(() => [...(document.querySelector(".live .slide")?.shadowRoot.querySelectorAll(".p") ?? [])].some((p) => p.textContent.includes("Lámina 1")), undefined, { polling: "raf" });
  opens.push((await next.page.evaluate(() => performance.timeOrigin + performance.now())) - from);
  await next.stop();
}
row("start with 100 slides, first one seen", opens, "1000 + start");

console.table(rows);
await p.clean();
process.exit(0);
