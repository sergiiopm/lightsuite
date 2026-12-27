/** Pictures of the window with a made-up suite, for whoever looks at it: `node tests/shots.mjs <folder>`. Not a test. */
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const folder = path.resolve(process.argv[2]);
const server = await createServer({ server: { port: 1451 }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "msedge" });
async function shot(name, { state = "two", theme = "light", size = [720, 600], lang = "es-ES", scale = 1.5, fresh = false } = {}, before) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, colorScheme: theme, locale: lang, deviceScaleFactor: scale });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(name, error.message));
  await page.goto(`http://localhost:1451/?state=${state}&open${fresh ? "&fresh" : ""}`);
  await page.waitForSelector(".app");
  await page.evaluate(() => document.fonts.ready);
  await before?.(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(folder, `${name}.png`) });
  await context.close();
}
for (const theme of ["light", "dark"]) {
  await shot(`1 none ${theme}`, { state: "none", theme });
  await shot(`2 two ${theme}`, { theme });
  await shot(`3 installing ${theme}`, { state: "installing", theme });
}
await shot("4 least", { size: [560, 480] });
await shot("5 menu", {}, (page) => page.click('[aria-label="Más de Doclight"]'));
await shot("6 question", {}, async (page) => { await page.click('[aria-label="Más de Doclight"]'); await page.click("[role=menuitem]"); });
await shot("7 app open", {}, (page) => page.click('[aria-label="Actualizar Doclight"]'));
await shot("8 keyboard", { theme: "dark" }, async (page) => { for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown"); });
await shot("9 english least", { size: [560, 480], lang: "en-US", theme: "dark" });
await shot("10 question by keys", {}, async (page) => { await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("Enter"); await page.waitForSelector("[role=menuitem]"); await page.keyboard.press("Enter"); await page.waitForSelector("dialog[open]"); });
for (const theme of ["light", "dark"]) await shot(`11 fresh ${theme}`, { fresh: true, theme });
await shot("12 fresh tip", { fresh: true }, async (page) => { await page.hover(".renew"); await page.waitForTimeout(900); });
await shot("13 fresh going", { fresh: true }, (page) => page.click(".renew"));
await shot("14 fresh failed", { fresh: true }, async (page) => { await page.click(".renew"); await page.waitForTimeout(1700); });
await shot("15 fresh installing", { fresh: true, state: "installing" });
await shot("16 fresh english least", { fresh: true, size: [560, 480], lang: "en-US", theme: "dark" });
for (const scale of [1, 1.5]) for (const theme of ["light", "dark"]) await shot(`measure ${scale * 100} ${theme}`, { theme, scale });
await browser.close();
await server.close();
process.exit(0);
