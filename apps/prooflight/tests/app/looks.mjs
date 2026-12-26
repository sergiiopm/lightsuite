/** Pictures of the window for whoever looks at it: dark, narrow and in English. Not a test. `SHOTS` is the folder. */
import { writeFile } from "node:fs/promises";
import { hands, place } from "./harness.mjs";
import { lines, pdf } from "./pdf.mjs";

const at = await place();
const [first, second] = ["A long name for an offer of 2027.pdf", "Annex.pdf"].map((name) => at.file(name));
await writeFile(first, pdf(lines(14, "Chapter"), { heads: [["Start", 0], ["Prices", 6], ["Conditions", 9]], form: true }));
await writeFile(second, pdf(lines(3, "Annex")));
const shot = (t, name) => t.page.screenshot({ path: `${process.env.SHOTS}/look ${name}.png` });
const t = hands(await at.start([first, second], { lang: "en-US" }));
await t.drawn();
await t.press("Control+Shift+Tab");
await t.drawn();
for (const [name, size] of [["wide", [1280, 860]], ["narrow", [820, 860]], ["least", [560, 480]]]) {
  await t.page.setViewportSize({ width: size[0], height: size[1] });
  for (const theme of ["light", "dark"]) {
    await t.page.evaluate((now) => { document.documentElement.dataset.theme = now; }, theme);
    await t.page.waitForTimeout(400);
    await shot(t, `${name} ${theme} read`);
    await t.press("Control+m");
    await t.page.waitForTimeout(700);
    await t.press("Control+a");
    await shot(t, `${name} ${theme} table`);
    await t.press("Escape");
    await t.press("Control+m");
    await t.page.waitForTimeout(500);
    await t.press("Control+f");
    await t.type("chapter");
    await t.page.waitForTimeout(500);
    await shot(t, `${name} ${theme} find`);
    await t.press("Escape", "Escape");
    await t.press("Control+k");
    await t.page.waitForTimeout(200);
    await shot(t, `${name} ${theme} palette`);
    await t.press("Escape");
  }
}
await t.stop();
await at.clean();
