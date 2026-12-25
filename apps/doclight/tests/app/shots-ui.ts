/** node tests/app/shots-ui.ts <folder>: the primitives in light and dark. */
import path from "node:path";
import { app, startSession } from "./session.ts";

const out = process.argv[2];
const session = await startSession(path.join(app, "tests/app/ui"));
for (const dark of [false, true]) {
  const { page, errors } = await session.open({ viewport: { width: 1000, height: 640 }, dark });
  const name = dark ? "dark" : "light";
  await page.click("[aria-label='Abrir menú']");
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/ui-${name}-menu.png` });
  await page.keyboard.press("Escape");
  await page.locator(".ui-side select").click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/ui-${name}-select.png` });
  await page.keyboard.press("Escape");
  await page.click("text=Abrir diálogo");
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/ui-${name}-dialog.png` });
  if (errors.length) console.log(errors);
}
await session.close();
