/**
 * Clicks on what is not text and types at once, in the real app, and looks in the saved file where it went:
 *
 *   node src-tauri/tests/app/clicks.mjs   from apps/doclight, with the builds of shell.mjs
 *
 * The whole table of places is in tests/layout/clicks.test.ts. Here are those that Word files bring.
 */
import assert from "node:assert/strict";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import { check, open, readDocx, textOf } from "./document.mjs";
import { corpus, until } from "./harness.mjs";

/** By file: where to click, as `[selector, nth, x, y, dx, dy]` with x and y from 0 to 1, and how the text of the paragraph it goes to starts. */
const PLACES = {
  "25-toc-es.docx": {
    "dots of a contents": [[".dl-tab", 0], "Antecedentes"],
    "dots near the number": [[".dl-tab", 2, 0.95], "Observaciones"],
    "right of an entry": [["p:has(.dl-tab)", 1, 1, 0.5, 30], "Alcance de antecedentes"],
  },
  "12-tables-basic-en.docx": {
    "border between columns": [["td", 0, 1], "Quantity"],
    "margin beside a row": [["tr", 1, 0, 0.5, -40], "Desk"],
    "margin at the right of a row": [["tr", 2, 1, 0.5, 40], "285.00"],
  },
  "18-images-floating-en.docx": {
    "left of a floating picture": [[".dl-anchored", 0, 0, 0.5, -30], "We recommend keeping"],
  },
  "23-footnotes-es.docx": {
    "mark of a note": [[".dl-note-ref", 0], "El consumo"],
    "line over the notes": [[".dl-note-rule", 0], "Transporte"],
  },
  "37-charts-es.docx": {
    "right of a grey box": [[".dl-raw-object", 0, 1, 0.5, 20], ""],
  },
  "52-long-report-es.docx": {
    "header of a page": [[".dl-story-hit", 0], "Informe territorial"],
    "footer of a page": [[".dl-story-hit", 1], ""],
  },
  "46-dropcaps-en.docx": {
    "left of a drop cap": [[".dl-frame", 0, 0, 0.5, -40], "I"],
  },
  "47-page-borders-line-numbers-en.docx": {
    "line number": [[".dl-line-number > span", 4], ""],
    "border of the page": [[".dl-page-border", 0, 0, 0.5], "Readers should"],
  },
};

/** The text of every paragraph, the empty ones included. */
const textsOf = ({ document }) => [...document.matchAll(/<w:p(?: [^>]*?)?(?:\/>|>.*?<\/w:p>)/gs)].map(([xml]) => textOf(xml));

const t = await open();
const { page } = t;

async function click([selector, nth = 0, x = 0.5, y = 0.5, dx = 0, dy = 0]) {
  const at = page.locator(`.scroll:not(.is-hidden) .dl-stage :is(${selector})`).nth(nth);
  // The view goes to the cursor a moment after a key, and the pages are drawn a moment after the scroll.
  await page.waitForTimeout(150);
  await at.evaluate((item) => item.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(150);
  const box = await at.boundingBox();
  const point = [box.x + box.width * x + dx, box.y + box.height * y + dy];
  assert(await page.evaluate((at) => !!document.elementFromPoint(...at)?.closest(".scroll"), point), `${selector} is not in view`);
  await page.mouse.click(...point);
}

await check("clicks", Object.fromEntries(Object.entries(PLACES).map(([name, places]) => [name, async () => {
  const file = t.at.file(name);
  await copyFile(path.join(corpus, name), file);
  const before = textsOf(await readDocx(file));
  await t.press("Control+o");
  await t.answer(file);
  await until(async () => (await t.tab()) === name.replace(".docx", ""), "it is not open");
  await t.text.waitFor();
  const all = Object.entries(places);
  for (const [index, [, [spot]]] of all.entries()) {
    // From the start, where what was typed used to go.
    await t.press("Control+Home");
    await click(spot);
    await page.keyboard.type(`q${index}z`);
  }
  const after = textsOf(await t.save(file));
  const landed = all.map(([title], index) => {
    const at = after.findIndex((text) => text.includes(`q${index}z`));
    return [title, at < 0 ? null : before[at] ?? null];
  });
  for (const [index, [title, text]] of landed.entries()) {
    const wanted = all[index][1][1];
    assert(wanted ? text?.startsWith(wanted) : text === "", `${title}: it went to "${text}"`);
  }
  // Nothing else changed.
  assert.deepEqual(after.map((text) => text.replace(/q\dz/g, "")), before);
  assert.deepEqual(t.errors, []);
}])), t);
