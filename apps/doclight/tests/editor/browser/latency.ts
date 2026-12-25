/**
 * Keystroke latency in a long document, in headless Chromium.
 *   node tests/editor/browser/latency.ts [plain|pages] [pages, or a document.json from docx2json]
 * Each sample is the processor time of the page's main thread for one key press: events,
 * scripts, style, layout and paint. Unlike the clock, it does not depend on what else runs.
 */
import { readFileSync } from "node:fs";
import { startSession } from "./session.ts";

const mode = process.argv[2] ?? "plain";
const source = process.argv[3] ?? "300";
const pages = Number(source);
const opened = pages ? null : JSON.parse(readFileSync(source, "utf8"));
const session = await startSession();
const { page } = session;

const setup = await page.evaluate(async ({ pages, opened, mode }) => {
  const { body, parts } = opened ?? window.dl.longDocument(pages);
  const ms = window.dl.open(body, parts);
  if (mode === "pages") {
    await window.dl.paginate();
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  return { ms, blocks: window.dl.editor.state.doc.childCount, elements: document.querySelectorAll("#mount *").length };
}, { pages, opened, mode });
console.log(`${mode}: opened in ${setup.ms.toFixed(0)} ms, ${setup.blocks} blocks, ${setup.elements} elements`);

const TEXT = "the quick brown fox jumps over it ";
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
const spent = async () => (await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration")!.value * 1000;
/** Until the page has painted. */
const settle = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))));
await settle();
const idle: number[] = [];
for (let index = 0, last = await spent(); index < 20; index += 1) {
  await settle();
  const now = await spent();
  idle.push(now - last);
  last = now;
}
const overhead = idle.sort((a, b) => a - b)[10];

async function measure(name: string, keys: string[]) {
  const samples: number[] = [];
  let last = await spent();
  for (const key of keys) {
    await page.keyboard.press(key === " " ? "Space" : key);
    await settle();
    const now = await spent();
    samples.push(now - last - overhead);
    last = now;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))].toFixed(1).padStart(6);
  console.log(`${name.padEnd(34)} p50 ${at(0.5)}  p95 ${at(0.95)}  max ${at(1)} ms  (${sorted.length} keys)`);
}
const typing = (n: number) => Array.from({ length: n }, (_, i) => TEXT[i % TEXT.length]);
const repeat = (n: number, ...keys: string[]) => Array.from({ length: n }, () => keys).flat();

/** Puts the caret inside the first paragraph that passes, starting at a fraction of the document. */
const caret = (kind: "text" | "list" | "cell", fraction: number) => page.evaluate(({ kind, fraction }) => {
  const { state } = window.dl.editor;
  let found = -1;
  state.doc.descendants((node, pos, parent) => {
    if (found >= 0) return false;
    if (node.type.name === "paragraph" && pos >= state.doc.content.size * fraction && node.content.size > 8) {
      const actual = parent?.type.name === "tableCell" ? "cell" : window.dl.core.isNumbered(node.attrs.numbering) ? "list" : "text";
      if (actual === kind) found = pos + 5;
    }
    return true;
  });
  if (found >= 0) window.dl.select(found);
  return found >= 0;
}, { kind, fraction });

for (const [where, fraction] of [["start", 0], ["middle", 0.5], ["end", 0.95]] as const) {
  if (await caret("text", fraction)) await measure(`typing, ${where}`, typing(60));
}
if (await caret("list", 0.02)) {
  await measure("typing in a list", typing(40));
  await measure("Enter in a list, near the start", repeat(20, "Enter", "a"));
  await measure("Backspace in a list", repeat(25, "Backspace"));
  await measure("Tab and Shift+Tab in a list", repeat(15, "Tab", "Shift+Tab"));
}
if (await caret("cell", 0.3)) await measure("typing in a table cell", typing(40));
if (await caret("text", 0.4)) {
  await measure("Enter and Backspace in text", repeat(20, "Enter", "Backspace"));
  await measure("undo and redo", repeat(10, "Control+z", "Control+y"));
  await page.evaluate(() => {
    const { core, editor } = window.dl;
    core.run(editor, core.setTrackChanges(true));
  });
  await measure("typing, tracked", typing(60));
  await measure("deleting, tracked", repeat(40, "Backspace"));
  await page.evaluate(() => {
    const { core, editor } = window.dl;
    core.run(editor, core.setTrackChanges(false));
    core.run(editor, core.setFindQuery({ text: "the" }));
  });
  await measure("typing with search open", typing(40));
}
if (session.errors.length) {
  console.log(session.errors.join("\n"));
  process.exitCode = 1;
}
await session.close();
