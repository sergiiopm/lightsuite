/**
 * Pictures of the running app, to look at them. Not part of the test run.
 *   node tests/app/shots.ts <folder> [part of the name]
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { startSession } from "./session.ts";

const [folder, only = ""] = process.argv.slice(2);
await mkdir(folder, { recursive: true });

type Scene = { open: string[]; act?(page: Page): Promise<unknown> };
const scenes: Record<string, Scene> = {
  text: { open: ["52-long-report-es.docx", "50-contract-es.docx", "51-proposal-en.docx"], act: async (page) => { await page.locator(".tab").first().click(); if (page.viewportSize()!.width >= 1100) await page.locator(".outline button").nth(2).click({ timeout: 1500 }); } },
  table: { open: ["12-tables-basic-en.docx"], act: (page) => page.locator(".dl-doc td").nth(4).click() },
  image: { open: ["17-images-inline-es.docx"], act: (page) => page.locator(".dl-doc .dl-image-box").first().click() },
  comments: { open: ["30-comments-threads-en.docx"], act: (page) => page.locator(".dl-doc .dl-comment").first().click() },
  palette: { open: ["52-long-report-es.docx"], act: (page) => page.keyboard.press("Control+k") },
  search: { open: ["52-long-report-es.docx"], act: async (page) => { await page.keyboard.press("Control+k"); await page.keyboard.type("tabla"); } },
  styles: { open: ["52-long-report-es.docx"], act: (page) => page.locator(".pick-style").click() },
  colors: { open: ["52-long-report-es.docx"], act: (page) => page.locator("[aria-label='Color de texto']").click() },
  insert: { open: ["blank.docx"], act: (page) => page.locator("[aria-label='Insertar']").click() },
  menu: { open: ["blank.docx"], act: (page) => page.locator(".mark").click() },
  context: { open: ["52-long-report-es.docx"], act: (page) => page.locator(".dl-doc p").nth(4).click({ button: "right" }) },
  header: { open: ["50-contract-es.docx"], act: (page) => page.locator(".dl-story-hit").first().dblclick() },
};

const session = await startSession();
const jobs = Object.entries(scenes).flatMap(([name, scene]) => [1440, 820].flatMap((width) => [false, true].map((dark) => ({
  ...scene, width, dark, file: `${name}-${width}-${dark ? "dark" : "light"}`,
})))).filter(({ file }) => file.includes(only));

async function shoot({ open, act, width, dark, file }: (typeof jobs)[number]) {
  const { page, errors } = await session.open({ path: `?${open.map((item) => `open=${item}`).join("&")}`, dark, viewport: { width, height: 900 } });
  try {
    page.setDefaultTimeout(3000);
    await page.waitForSelector(".scroll:not(.is-hidden) .dl-sheet", { timeout: 8000 });
    await page.waitForTimeout(500);
    await act?.(page);
  } catch (error) {
    console.log(file, String(error).split("\n")[0]);
  }
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(folder, `${file}.png`) });
  if (errors.length) console.log(file, errors.slice(0, 4));
  await page.context().close();
}
try {
  // Four pages at a time.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await shoot(job);
  }));
} finally {
  await session.close();
}
