/**
 * The bar at every width, in both languages and for each kind of selection, one under the other, to look at them.
 *   node tests/app/shots-bar.ts <folder>
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { startSession } from "./session.ts";

const WIDTHS = [700, 850, 1000, 1100, 1130, 1180, 1280, 1440, 1920];
const text = ".scroll:not(.is-hidden) .dl-doc";
const KINDS: Record<string, { file: string; act?(page: Page): Promise<unknown> }> = {
  text: { file: "blank.docx" },
  list: { file: "blank.docx", act: (page) => page.keyboard.type("- uno") },
  table: { file: "12-tables-basic-en.docx", act: (page) => page.locator(`${text} td`).nth(4).click() },
  image: { file: "17-images-inline-es.docx", act: (page) => page.locator(`${text} .dl-image-box`).first().click() },
  shape: { file: "blank.docx", act: async (page) => {
    await page.locator(".bar").getByRole("button", { name: /^Insert/ }).first().click();
    await page.getByRole("menuitem", { name: /^(Forma o|Shape or)/ }).click();
    await page.getByRole("menuitem", { name: /^(Rectángulo|Rectangle)/ }).click();
    await page.locator(`${text} .dl-shape`).first().click({ position: { x: 2, y: 2 } });
  } },
  header: { file: "50-contract-es.docx", act: (page) => page.locator(".dl-story-hit").first().dblclick() },
};

const folder = process.argv[2];
await mkdir(folder, { recursive: true });
const session = await startSession();
const jobs = Object.entries(KINDS).flatMap(([name, kind]) => ["es", "en"].flatMap((language) => [false, true].map((dark) => ({ name, ...kind, language, dark }))));
async function shoot({ name, file, act, language, dark }: (typeof jobs)[number]) {
  const at = `${name}-${language}-${dark ? "dark" : "light"}`;
  const { page, errors } = await session.open({ path: `?open=${file}`, dark, viewport: { width: 1920, height: 800 }, locale: language === "es" ? "es-ES" : "en-US" });
  page.setDefaultTimeout(5000);
  try {
    await page.waitForSelector(".scroll:not(.is-hidden) .dl-sheet", { timeout: 20_000 });
    await page.waitForTimeout(300);
    await act?.(page);
    await page.waitForTimeout(300);
    const bars: { width: number; image: string }[] = [];
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(80);
      const seen = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>(".bar")!;
        const tools = bar.querySelector<HTMLElement>(".tools")!;
        const groups = [...tools.children].filter((item) => item.getBoundingClientRect().width);
        return { look: tools.dataset.look, context: tools.dataset.context, over: bar.scrollWidth - bar.clientWidth, cut: tools.scrollWidth - tools.clientWidth, left: Math.round(tools.parentElement!.getBoundingClientRect().right - groups.at(-1)!.getBoundingClientRect().right), hidden: Boolean(bar.querySelector("[aria-label='Más herramientas'],[aria-label='More tools']")), font: Boolean(bar.querySelector(".pick-font")), icons: tools.querySelectorAll(":scope > [data-group]").length };
      });
      if (!dark) console.log(at, width, Object.entries(seen).map(([key, value]) => `${key}=${value}`).join(" "));
      bars.push({ width, image: (await page.locator(".bar").screenshot()).toString("base64") });
    }
    const sheet = await page.context().newPage();
    await sheet.setViewportSize({ width: 1980, height: 100 });
    await sheet.setContent(`<body style="margin:10px;background:${dark ? "#444" : "#bbb"};font:11px sans-serif;color:${dark ? "#fff" : "#000"}">${bars.map(({ width, image }) => `${width}<br><img src="data:image/png;base64,${image}" style="display:block;margin-bottom:8px">`).join("")}`);
    await sheet.screenshot({ path: path.join(folder, `${at}.png`), fullPage: true });
  } catch (error) {
    console.log(at, String(error).split("\n")[0]);
  }
  if (errors.length) console.log(at, errors.slice(0, 3));
  await page.context().close();
}
try {
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await shoot(job);
  }));
} finally {
  await session.close();
}
