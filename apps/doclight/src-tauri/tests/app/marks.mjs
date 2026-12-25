/**
 * Page borders, line numbers and drop caps made by Word, on the screen, in the PDF and in the saved file:
 *
 *   node src-tauri/tests/app/marks.mjs --debug [folder for the PDFs]
 */
import assert from "node:assert/strict";
import { cp, readFile } from "node:fs/promises";
import path from "node:path";
import { open } from "./document.mjs";
import { corpus, run, until } from "./harness.mjs";

const folder = process.argv.slice(2).find((argument) => !argument.startsWith("--"));
const start = async (name) => {
  const t = await open();
  const file = t.at.file(`${name}.docx`);
  await cp(path.join(corpus, `${name}.docx`), file);
  await t.press("Control+o");
  await t.answer(file);
  await until(async () => (await t.tab()) === name, "the document did not open");
  const pdf = async () => {
    const out = t.at.file("out.pdf");
    await t.command("PDF");
    // The border made of pictures of one of the files is not drawn, and it is asked about.
    await t.page.getByRole("button", { name: "Crear el PDF igualmente" }).click({ timeout: 1500 }).catch(() => {});
    await t.answer(out);
    await until(() => readFile(out).then((bytes) => bytes.includes("%%EOF"), () => false), "no PDF");
    if (folder) await cp(out, path.join(folder, `${name}.pdf`));
    return [...(await readFile(out)).toString("latin1").matchAll(/\/MediaBox ?\[/g)].length;
  };
  return Object.assign(t, { file, pdf });
};
const PAGE = '.scroll:not(.is-hidden) .dl-over > .dl-page[data-page="1"]';

let failed = 0;
{
  const t = await start("47-page-borders-line-numbers-en");
  const numbers = () => t.page.locator(`${PAGE} .dl-line-number`).allTextContents();
  failed += await run("borders and numbers", {
    async "are on the first page"() {
      await until(async () => (await numbers()).length === 26, "not the 26 numbers of Word");
      assert.deepEqual(await numbers(), Array.from({ length: 26 }, (_, index) => String(index + 1)));
      const [paper, border] = await Promise.all([t.page.locator(PAGE).boundingBox(), t.page.locator(`${PAGE} .dl-page-border`).boundingBox()]);
      const zoom = paper.width / 794;
      assert(Math.abs((border.x - paper.x) / zoom - 32) < 1 && Math.abs((border.y - paper.y) / zoom - 32) < 1, JSON.stringify({ paper, border }));
    },
    async "says that the border of pictures is not shown nor printed"() {
      await t.page.locator(".notice", { hasText: "no lo muestra ni lo imprime" }).waitFor();
    },
    async "count the line that is typed"() {
      await t.press("Control+Home", "End", "Enter");
      await t.type("One line more");
      await until(async () => (await t.page.locator(`${PAGE} .dl-line-number`).nth(1).evaluate((line) => line.getBoundingClientRect().bottom)) > 0, "no number");
      assert.equal((await numbers())[1], "2");
      await t.press("Control+z", "Control+z", "Control+z");
    },
    async "are in the PDF"() { assert.equal(await t.pdf(), 9); },
  }, t);
  await t.at.clean();
}
{
  const t = await start("46-dropcaps-en");
  failed += await run("drop caps", {
    async "stay under the line above"() {
      const tops = await t.text.evaluate((root) => Array.from(root.querySelectorAll(".dl-frame"), (cap) => {
        const range = document.createRange();
        let above = cap.previousElementSibling;
        while (!above.matches("p,h1,h2,h3")) above = above.previousElementSibling;
        range.selectNodeContents(above);
        const text = document.createRange();
        text.selectNodeContents(cap);
        const pen = document.createElement("canvas").getContext("2d");
        const style = getComputedStyle(document.createTreeWalker(cap, NodeFilter.SHOW_TEXT).nextNode().parentElement);
        pen.font = `${style.fontSize} ${style.fontFamily}`;
        const ink = pen.measureText(cap.textContent);
        const box = text.getBoundingClientRect();
        const zoom = root.getBoundingClientRect().width / root.offsetWidth;
        const baseline = box.top + (box.height * ink.fontBoundingBoxAscent) / (ink.fontBoundingBoxAscent + ink.fontBoundingBoxDescent);
        return (baseline - ink.actualBoundingBoxAscent * zoom - range.getBoundingClientRect().bottom) / zoom;
      }));
      console.log("  from the line above to the ink of the letter, px:", tops.map((top) => top.toFixed(1)).join(" "));
      assert(tops.length === 4 && tops.every((top) => top > -1), tops.join());
    },
    async "are in the PDF"() { assert.equal(await t.pdf(), 1); },
  }, t);
  await t.at.clean();
}
process.exit(failed ? 1 : 0);
