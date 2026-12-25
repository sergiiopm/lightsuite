/** Every sample deck opens, all its slides are drawn, and saved without changes no part of it differs. */
import assert from "node:assert/strict";
import { copyFile, readdir } from "node:fs/promises";
import path from "node:path";
import { DISK, decks, hands, parts, place, run, until } from "./harness.mjs";

const p = await place();
const t = hands(await p.start());
await t.page.waitForSelector(".script-page .text");
const names = (await readdir(decks)).filter((name) => name.endsWith(".pptx"));
export const failed = await run("samples", Object.fromEntries(names.map((name) => [name, async () => {
  // A copy, so that nothing here can write over the samples.
  await copyFile(path.join(decks, name), p.file(`own-${name}`));
  await t.press("Control+o");
  await t.answer(p.file(`own-${name}`));
  await until(async () => (await t.tabs()).includes(`*own-${name.replace(".pptx", "")}`), `not open: ${await t.tabs()}`);
  await t.page.waitForSelector(".thumb button");
  const total = Number((await t.status()).split(" ").at(-1));
  for (let index = 0; index < total; index++) {
    await t.page.evaluate((nth) => document.querySelectorAll(".thumb button")[nth].click(), index);
    await until(() => t.page.evaluate((nth) => {
      const picture = (selector) => document.querySelector(selector)?.shadowRoot.querySelector("section");
      return document.querySelectorAll(".thumb button")[nth].ariaCurrent && picture(".live .slide") && document.querySelectorAll(".thumb .slide")[nth]?.shadowRoot.querySelector("section");
    }, index), `slide ${index + 1} is not drawn`);
    assert.equal(await t.page.locator(".show-failed").count(), 0, `slide ${index + 1} failed`);
  }
  await t.press("Control+Shift+s");
  await t.answer(p.file(name));
  await t.page.waitForTimeout(100);
  await until(async () => (await parts(p.file(name)).catch(() => [])).length > 0, "not written", DISK).catch(async (error) => {
    throw new Error(`${error.message}, with ${await t.ask("windows")} and ${await t.page.evaluate(() => [...document.querySelectorAll(".notice, .ui-dialog")].map((item) => item.innerText).join("|"))}`);
  });
  assert.deepEqual(await parts(p.file(name)), await parts(path.join(decks, name)));
}])), t);
await p.clean();
process.exit(failed);
