/**
 * Our drawing next to PowerPoint's:  node tests/fit/side.mjs [deck.pptx folder]
 * Alone it needs `pptx-spike sample` and `python hidden.py compose.py` in tools/pptx-qa, and writes .work/compose/side.png.
 * With a deck that `judge.py` has seen, the folder is the one it left with its pictures.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "../../../..");
const work = path.resolve(process.argv[3] ?? path.join(root, "tools/pptx-qa/.work/compose"));
const deck = path.resolve(process.argv[2] ?? path.join(work, "ours.pptx"));
const engine = process.env.PPTX_SPIKE ?? path.join(root, "crates/pptx/target/release/pptx-spike.exe");
mkdirSync(path.join(work, "html"), { recursive: true });
execFileSync(engine, ["render", deck, path.join(work, "html")]);
const code = stripTypeScriptTypes(readFileSync(path.join(root, "apps/slidelight/src/stage/fit.ts"), "utf8")).replaceAll("export ", "");
const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const rows = [];
for (let i = 1; existsSync(path.join(work, `pp-${i}.png`)); i++) {
  await page.goto(pathToFileURL(path.join(work, "html", `${i}.html`)).href);
  const fits = await page.evaluate(`(() => { ${code}; return [...document.querySelectorAll('.t[data-fit="text"]')].map(b => { const f = fitBox(b); return f.scale + "/" + f.less + (f.fits ? "" : " spills"); }); })()`);
  console.log(i, fits.join("  "));
  const data = (b) => `data:image/png;base64,${b.toString("base64")}`;
  rows.push(`<img src="${data(await page.screenshot())}"><img src="${data(readFileSync(path.join(work, `pp-${i}.png`)))}">`);
}
await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:8px;background:#888}img{width:100%;display:block}</style>${rows.join("")}`);
await page.screenshot({ path: path.join(work, "side.png"), fullPage: true });
await browser.close();
