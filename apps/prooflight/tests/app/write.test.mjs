/** Filling in, marking, commenting and signing. What is saved is read again by the engine and by the app. */
import assert from "node:assert/strict";
import { stat, writeFile } from "node:fs/promises";
import { hands, place, run, until } from "./harness.mjs";
import { lines, pdf } from "./pdf.mjs";

const at = await place();
const form = at.file("Form.pdf");
await writeFile(form, pdf([["Contract", "Sign below the line"], ...lines(3, "More")], { form: true }));
const shot = (t, name) => (process.env.SHOTS ? t.page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined);
/** A point of the first page in the window. */
const spot = async (t, x, y) => {
  const box = await t.page.locator(".leaf[data-now] .page").boundingBox();
  return [box.x + (x * box.width) / 300, box.y + (y * box.width) / 300];
};
const twice = async (t, x, y) => t.page.mouse.dblclick(...(await spot(t, x, y)));
const saved = async (t) => {
  const before = (await stat(form)).mtimeMs;
  await t.press("Control+s");
  await until(async () => (await stat(form)).mtimeMs !== before, "not saved", 30);
  await t.clean();
};
const again = async (t) => {
  await t.press("Control+w");
  await until(async () => (await t.tabs()) === "", "not closed");
  await t.ask(`run ${form}`);
  await t.tabsAre("*Form");
  await t.drawn();
};

const failed = await run("write", {
  async "a form is filled in where it is"(t) {
    await t.drawn();
    await t.page.click('.field[aria-label="Full name"]');
    await t.type("Ana Ruiz");
    await t.page.click('.field[aria-label="Agree"]');
    await until(async () => (await t.page.getAttribute('.field[aria-label="Agree"]', "aria-checked")) === "true", "the box is not marked");
    await t.page.focus(".scroll");
    await t.press("Control+z");
    await until(async () => (await t.page.getAttribute('.field[aria-label="Agree"]', "aria-checked")) === "false", "not undone");
    assert.equal(await t.page.inputValue('.field[aria-label="Full name"]'), "Ana Ruiz");
    await t.press("Control+z");
    await until(async () => (await t.page.inputValue('.field[aria-label="Full name"]')) === "", "all that was typed is not one step");
    await t.press("Control+y", "Control+y");
    await until(async () => (await t.page.getAttribute('.field[aria-label="Agree"]', "aria-checked")) === "true", "not done again");
    await shot(t, "form");
    await saved(t);
    await again(t);
    await until(async () => (await t.page.inputValue('.field[aria-label="Full name"]')) === "Ana Ruiz", "the name was not saved");
    assert.equal(await t.page.getAttribute('.field[aria-label="Agree"]', "aria-checked"), "true");
  },
  async "text is highlighted, underlined and commented"(t) {
    await t.page.focus(".scroll");
    await t.press("Control+Home");
    await twice(t, 60, 47);
    await t.page.waitForSelector("[data-context=text]");
    await shot(t, "text");
    await t.command("mark.highlight");
    await t.page.waitForSelector(".note.highlight");
    await twice(t, 50, 67);
    await t.command("mark.underline");
    await t.page.waitForSelector(".note.underline");
    await twice(t, 85, 67);
    await t.command("mark.comment");
    await t.page.waitForSelector(".card textarea");
    await t.type("Mejor arriba");
    await shot(t, "comment");
    await t.press("Escape");
    await t.page.waitForSelector(".card", { state: "detached" });
    assert.equal(await t.page.locator(".notes > .note").count(), 3);
    await t.press("Control+z");
    await until(async () => (await t.page.locator(".notes > .note").count()) === 2, "a comment and its words are not one step");
    await t.press("Control+y");
  },
  async "a signature is drawn on the page, moved and made bigger"(t) {
    await t.page.focus(".scroll");
    await t.command("sign");
    const from = await spot(t, 150, 150);
    await t.page.mouse.move(...from);
    await t.page.mouse.down();
    await t.page.mouse.move(from[0] + 8, from[1]);
    await t.page.mouse.up();
    await until(async () => (await t.page.textContent(".bar")).includes("muy corto"), "a short line is taken for a signature");
    await t.page.mouse.move(...from);
    await t.page.mouse.down();
    for (let step = 1; step <= 30; step += 1) await t.page.mouse.move(from[0] + step * 5, from[1] + Math.sin(step / 2) * 25);
    await shot(t, "sign");
    await t.page.mouse.up();
    await t.press("Enter");
    await t.page.waitForSelector(".note.ink[data-held]");
    await t.page.waitForSelector("[data-context=ink]");
    const box = () => t.page.locator(".note.ink > i").boundingBox();
    const was = await box();
    await t.page.click('[data-command="ink.more"]');
    await until(async () => ((await box())?.width ?? 0) > was.width * 1.05, "not bigger");
    const big = await box();
    await t.press("ArrowDown");
    await until(async () => ((await box())?.y ?? 0) > big.y + 1, "the arrows do not move it");
    const now = await box();
    await t.page.mouse.move(now.x + now.width / 2, now.y + now.height / 2);
    await t.page.mouse.down();
    await t.page.mouse.move(now.x + now.width / 2 - 60, now.y + now.height / 2 + 40, { steps: 4 });
    await t.page.mouse.up();
    await until(async () => { const { x = 0, y = 0 } = (await box()) ?? {}; return Math.abs(x - now.x + 60) < 2 && Math.abs(y - now.y - 40) < 2; }, "it is not where it was left");
    await shot(t, "signed");
  },
  async "all of it is in the file, and can be taken away later"(t) {
    await saved(t);
    await again(t);
    await until(async () => (await t.page.locator(".theirs > .note").count()) === 4, `notes in the file: ${await t.page.locator(".theirs > .note").count()}`);
    await shot(t, "saved");
    await t.page.mouse.click(...(await spot(t, 85, 67)));
    await until(async () => (await t.page.textContent(".card").catch(() => ""))?.includes("Mejor arriba"), "the comment is not read");
    await t.page.click('.card >> text="Quitar"');
    await until(async () => (await t.page.locator(".theirs > .note").count()) === 3, "not taken away");
    await saved(t);
    await again(t);
    await until(async () => (await t.page.locator(".theirs > .note").count()) === 3, "it came back");
    assert.equal(await t.page.inputValue('.field[aria-label="Full name"]'), "Ana Ruiz");
  },
  async "the last signature is put with one press"(t) {
    await t.command("sign");
    await t.page.click(".last-sign");
    await t.page.waitForSelector(".note.ink[data-held]");
    await t.press("Delete");
    await until(async () => (await t.page.locator(".notes > .note").count()) === 0, "not removed");
  },
  async "a loose note that says nothing is not left behind"(t) {
    await t.press("Control+k");
    await t.type("nota en la");
    await t.press("Enter");
    await t.page.waitForSelector(".card textarea");
    await t.press("Escape");
    await until(async () => (await t.page.locator(".note.comment").count()) === 0, "it stays");
  },
  async "the copy of a page keeps its fields, and that is what is said"(t) {
    await t.press("Control+m");
    await t.page.click(".sheet");
    await t.press("Control+d");
    await until(async () => (await t.page.locator(".sheet").count()) === 5, "not duplicated");
    await t.press("Escape", "Escape");
    await t.press("Control+s");
    await t.clean();
    await until(async () => (await t.page.textContent("body")).includes("Los campos de la página duplicada llevan otro nombre"), "it does not say it");
    await again(t);
    const names = () => t.page.evaluate(() => [...document.querySelectorAll('.field[aria-label="Full name"]')].map((node) => node.value));
    await until(async () => (await names()).length === 2, `fields: ${await names()}`);
    assert.deepEqual(await names(), ["Ana Ruiz", "Ana Ruiz"]);
  },
  async "each copy of a page is filled in apart, also without closing the file"(t) {
    const names = () => t.page.evaluate(() => [...document.querySelectorAll('.field[aria-label="Full name"]')].map((node) => node.value).slice(0, 3));
    const are = async (want, why) => {
      let now;
      await until(async () => (now = (await names()).join()) === want, why).catch((error) => { throw new Error(`${error.message}: ${now}, and not ${want}`); });
    };
    const write = async (nth, value) => {
      await t.page.locator('.field[aria-label="Full name"]').nth(nth).click();
      await t.press("Control+a");
      await t.type(value);
      await t.page.focus(".scroll");
    };
    const copy = async (nth) => {
      const before = await t.page.locator(".leaf").count();
      await t.press("Control+m");
      const all = await t.page.locator(".sheet").count();
      await t.page.locator(".sheet").nth(nth).click();
      await t.press("Control+d");
      await until(async () => (await t.page.locator(".sheet").count()) === all + 1, "not duplicated");
      await t.press("Escape", "Escape");
      await until(async () => (await t.page.locator(".leaf").count()) >= Math.min(before, 1), "not back");
      await t.press("Control+Home");
    };
    // Small enough for the first three pages to be there at once.
    const small = async () => { for (let time = 0; time < 6; time += 1) await t.press("Control+-"); };
    await small();
    await copy(0);
    await are("Ana Ruiz,Ana Ruiz,Ana Ruiz", "a copy starts as its page");
    await saved(t);
    await write(0, "Eva Uno");
    await write(1, "Eva Dos");
    await are("Eva Uno,Eva Dos,Ana Ruiz", "one writes over another");
    await t.press("Control+z");
    await are("Eva Uno,Ana Ruiz,Ana Ruiz", "undone in another");
    await t.press("Control+y");
    await copy(1);
    await are("Eva Uno,Eva Dos,Eva Dos", "a copy of a copy");
    await write(2, "Eva Tres");
    await t.page.locator('.field[aria-label="Agree"]').nth(1).click();
    const agreed = () => t.page.evaluate(() => [...document.querySelectorAll('.field[aria-label="Agree"]')].map((node) => node.ariaChecked).slice(0, 3).join());
    await until(async () => (await agreed()) === "true,false,true", `the boxes: ${await agreed()}`);
    await shot(t, "copies");
    await saved(t);
    await are("Eva Uno,Eva Dos,Eva Tres", "saved, it changes");
    await again(t);
    await small();
    await are("Eva Uno,Eva Dos,Eva Tres", "it is not so in the file");
    assert.equal(await agreed(), "true,false,true");
  },
}, hands(await at.start([form])));
await at.clean();
process.exit(failed ? 1 : 0);
