/** Reducing, the password, pictures to PDF and pages to picture. */
import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { hands, place, run, until } from "./harness.mjs";
import { lines, pdf } from "./pdf.mjs";

/** Noise with some shape, which is what a photo weighs. */
function png(width, height) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  let seed = 7;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width * 3; x += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    rows[y * (width * 3 + 1) + 1 + x] = (x / 9 + y / 4 + (seed >> 16) % 40) & 255;
  }
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const at = await place();
const [photo, other, plain] = [at.file("Photo.png"), at.file("Other.png"), at.file("Plain.pdf")];
await writeFile(photo, png(1800, 1200));
await writeFile(other, png(600, 900));
await writeFile(plain, pdf(lines(3, "Plain")));
const shot = (t, name) => (process.env.SHOTS ? t.page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined);
const size = async (file) => (await stat(file).catch(() => ({ size: 0 }))).size;
const made = at.file("Photos.pdf");

const failed = await run("change", {
  async "pictures make a PDF with a page for each"(t) {
    await t.page.click('.empty button:has-text("imágenes")');
    await t.answer(photo);
    await t.tabsAre("*Photo +");
    await t.statusIs("Página 1 de 1");
    await t.drawn();
    await t.page.click('[data-command="table.join"]');
    await t.page.click(".join-menu >> text=Un PDF del equipo");
    await t.answer(other);
    await t.page.waitForSelector(".slot:not([hidden])");
    await t.press("Enter");
    await until(async () => (await t.page.evaluate(() => document.querySelectorAll(".sheet").length)) === 2, "the picture is not joined");
    await t.press("Escape", "Escape");
    await t.press("Control+s");
    await t.answer(made);
    await until(async () => (await size(made)) > 1e6, "not saved", 30);
  },
  async "reducing shows what it would be, and only then does it"(t) {
    await t.clean();
    const before = await size(made);
    await t.command("shrink");
    await t.page.waitForSelector(".veil");
    await until(async () => !(await t.page.textContent(".levels")).includes("…"), "the sizes do not come", 40);
    await until(() => t.page.$(".proof img"), "the result is not seen", 20);
    await shot(t, "shrink");
    const cut = () => t.page.evaluate(() => document.querySelector(".proof").style.clipPath);
    const was = await cut();
    await t.page.focus(".veil");
    await t.press("Shift+ArrowLeft", "Shift+ArrowLeft");
    assert.notEqual(await cut(), was);
    await t.page.click('.levels [data-level="strong"]');
    await t.page.click('.bar >> text="Aplicar"');
    await t.page.waitForSelector(".veil", { state: "detached" });
    await t.press("Control+s");
    await until(async () => (await size(made)) < before / 3, `not smaller: ${await size(made)} of ${before}`, 30);
    await t.press("Control+z", "Control+s");
    await until(async () => (await size(made)) === before, "undone, it is not as it was", 30);
  },
  async "in the narrowest window it is applied too, and with Enter"(t) {
    await t.clean();
    for (const width of [560, 700, 760, 820]) {
      await t.page.setViewportSize({ width, height: 600 });
      await t.command("shrink");
      await t.page.waitForSelector(".veil");
      await until(() => t.page.evaluate(() => !document.querySelector(".bar .ui-button:last-child").disabled), "it cannot be applied", 40);
      const out = await t.page.evaluate(() => [...document.querySelectorAll(".bar button, .bar input")].filter((node) => node.offsetParent && (node.getBoundingClientRect().right > innerWidth || node.getBoundingClientRect().left < 0)).map((node) => `${node.textContent} ${Math.round(node.getBoundingClientRect().right)}`));
      assert.deepEqual(out, [], `out of ${width}`);
      const over = await t.page.evaluate(() => { const all = [...document.querySelectorAll(".bar button, .bar input")].filter((node) => node.offsetParent).map((node) => node.getBoundingClientRect()); return all.some((box, at) => at && box.left < all[at - 1].right - 1); });
      assert(!over, `one over another at ${width}`);
      await shot(t, `shrink-${width}`);
      await t.press("Escape");
      await t.page.waitForSelector(".veil", { state: "detached" });
    }
    await t.page.setViewportSize({ width: 560, height: 600 });
    await t.command("shrink");
    await t.page.waitForSelector(".veil");
    await until(() => t.page.evaluate(() => !document.querySelector(".bar .ui-button:last-child").disabled), "it cannot be applied", 40);
    await t.page.focus(".veil");
    await t.press("Enter");
    await t.page.waitForSelector(".veil", { state: "detached" });
    await until(async () => (await t.tabs()).includes("+"), "Enter did not apply it");
    await t.press("Control+z");
    await t.clean();
    await t.page.setViewportSize({ width: 1280, height: 860 });
  },
  async "Escape leaves it as it was"(t) {
    await t.clean();
    await t.command("shrink");
    await t.page.waitForSelector(".veil");
    await t.press("Escape");
    await t.page.waitForSelector(".veil", { state: "detached" });
    await t.page.waitForSelector("[data-context=read]");
    assert(!(await t.tabs()).includes("+"));
  },
  async "pages go out as pictures"(t) {
    await t.page.click(".mark");
    await t.page.click('.app-menu [data-command="pages.pictures"]');
    await t.answer(at.file("One.png"));
    await until(async () => (await size(at.file("One.png"))) > 1000, "no picture", 30);
    await until(async () => (await t.page.textContent("body")).includes("Imagen guardada"), "it does not say so");
    const head = await readFile(at.file("One.png"));
    assert(head.readUInt32BE(16) > 2000, "too small to read");
    await t.press("Control+m", "Control+a");
    await t.page.click(".mark");
    await t.page.click('.app-menu [data-command="pages.pictures"]');
    await t.answer(at.file("All.png"));
    await until(async () => (await readdir(path.dirname(made))).filter((name) => /^All \d\.png$/.test(name)).length === 2, "not one for each page", 30);
    await t.press("Escape", "Escape");
  },
  async "a password is put, asked for and taken off"(t) {
    const shut = at.file("Shut.pdf");
    await t.ask(`run ${plain}`);
    await t.tabsAre("Photos | *Plain");
    await t.page.click(".mark");
    await t.page.click('.app-menu [data-command="lock.put"]');
    await t.type("secreta");
    await t.press("Tab");
    await t.type("otra");
    assert(await t.page.isDisabled('.ui-dialog button[type="submit"]'));
    await t.press("Control+a");
    await t.type("secreta");
    await t.press("Enter");
    await until(async () => (await t.page.textContent(".status")).includes("contraseña"), "it does not say that it has one");
    await t.press("Control+Shift+s");
    await t.answer(shut);
    await until(async () => (await size(shut)) > 500, "not saved", 30);
    assert((await readFile(shut)).includes("/Encrypt"));
    await t.press("Control+w");
    await t.tabsAre("*Photos");
    await t.ask(`run ${shut}`);
    await t.page.waitForSelector('.ui-dialog input[type="password"]');
    await t.type("no");
    await t.press("Enter");
    await until(async () => (await t.page.textContent(".ui-dialog")).includes("Esa no es"), "a wrong one is taken");
    await t.type("secreta");
    await t.press("Enter");
    await t.tabsAre("Photos | *Shut");
    await t.page.click(".mark");
    await t.page.click('.app-menu [data-command="lock.off"]');
    await until(async () => (await t.tabs()).includes("Shut +"), "nothing changed");
    await t.press("Control+s");
    await until(async () => !(await readFile(shut)).includes("/Encrypt"), "it still has it", 30);
  },
}, hands(await at.start()));
await at.clean();
process.exit(failed ? 1 : 0);
