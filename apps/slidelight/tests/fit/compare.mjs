/**
 * Our autofit next to PowerPoint's:  node tests/fit/compare.mjs [--all]
 * Needs the boxes of `python hidden.py fit.py make` in tools/pptx-qa, and the engine built in release.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "../../../..");
const work = path.join(root, "tools/pptx-qa/.work/fit");
const engine = process.env.PPTX_SPIKE ?? path.join(root, "crates/pptx/target/release/pptx-spike.exe");
const cases = JSON.parse(readFileSync(path.join(work, "fit.json"), "utf8"));
mkdirSync(path.join(work, "html"), { recursive: true });
execFileSync(engine, ["render", path.join(work, "fit.pptx"), path.join(work, "html")]);
const code = stripTypeScriptTypes(readFileSync(path.join(root, "apps/slidelight/src/stage/fit.ts"), "utf8")).replaceAll("export ", "");

const browser = await chromium.launch({ channel: "msedge" });
const waiting = [...cases.entries()];
const seen = [];
async function worker() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (let next; (next = waiting.shift()); ) {
    const [index, item] = next;
    await page.goto(pathToFileURL(path.join(work, "html", `${index + 1}.html`)).href);
    seen[index] = await page.evaluate(`(() => { ${code}
      const box = document.querySelector(".t");
      const at = step => { applyFit(box, step); return textHeight(box) * .75; };
      return { heights: STEPS.map(at), full: at(STEPS[0]), shrunk: at({ scale: ${item.scale / 1e5}, less: ${item.less / 1e5} }), ...fitBox(box) }; })()`);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
await browser.close();

const STEPS = [[100, 0], [100, 10], [92.5, 10], [92.5, 20], [85, 20], [77.5, 20], [70, 20], [62.5, 20], [55, 20], [47.5, 20], [40, 20], [32.5, 20], [25, 20]];
const indexOf = (scale, less) => STEPS.findIndex((s) => Math.abs(s[0] - scale) < 0.01 && Math.abs(s[1] - less) < 0.01);
let same = 0, near = 0, larger = 0, high = 0;
for (const [index, item] of cases.entries()) {
  const got = seen[index];
  const theirs = indexOf(item.scale / 1000, item.less / 1000), ours = indexOf(got.scale * 100, got.less * 100);
  same += ours === theirs;
  near += Math.abs(ours - theirs) <= 1;
  larger += ours < theirs;
  const wrong = Math.abs(got.full - item.full) > 2;
  high += wrong;
  const room = item.h - 7.2;
  if (ours !== theirs || wrong || process.argv.includes("--all"))
    console.log(index + 1, item.font, item.size, `${item.w}x${item.h}`, "sp", item.spacing, item.before, "n", item.lines.length, "| full", item.full.toFixed(1), got.full.toFixed(1), "| step", theirs, ours,
      "| of the room", got.heights.slice(Math.max(0, theirs - 2), theirs + 1).map((h) => (h / room).toFixed(3)).join(" "));
}
console.log(`${cases.length} boxes: same step ${same}, within one ${near}, ours larger ${larger}; height at full size differs in ${high}`);
