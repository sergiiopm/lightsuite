/**
 * Pictures of the running app, to look at them. Not part of the test run.
 *   node tests/app/shots.ts <folder> [name...]
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { startSession } from "./session.ts";

const [folder, ...only] = process.argv.slice(2);
await mkdir(folder, { recursive: true });
const session = await startSession();
try {
  for (const width of [1440, 820]) {
    for (const dark of [false, true]) {
      const name = `${width}-${dark ? "dark" : "light"}`;
      if (only.length && !only.includes(name)) continue;
      const { page, errors } = await session.open({ path: "?open=51-proposal-en.docx", dark, viewport: { width, height: 900 } });
      await page.waitForSelector(".dl-sheet");
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(folder, `${name}.png`) });
      if (errors.length) console.log(name, errors.slice(0, 5));
    }
  }
} finally {
  await session.close();
}
