/**
 * How long the app takes to show its window, and to paint the text of a document, counted from the
 * moment its process exists, so without the time of the launcher of the tests.
 *
 *   node src-tauri/tests/app/start.mjs [file]    from apps/doclight, after building
 *
 * The first run makes the WebView2 profile. Windows keeps the files in memory, so the
 * first start after turning on the PC is slower than any of these.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { createInterface } from "node:readline";
import { corpus, place, tauri } from "./harness.mjs";

const file = path.resolve(process.argv[2] ?? path.join(corpus, "51-proposal-en.docx"));
const exe = process.env.DOCLIGHT_EXE ?? path.join(tauri, "target/release/doclight.exe");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = (what, [first, ...rest]) => {
  rest.sort((a, b) => a - b);
  console.log(`${what}: new profile ${first} ms, then median ${rest[rest.length >> 1]} ms (${rest[0]} to ${rest.at(-1)})`);
};

/** Until Windows shows the window, with nothing attached to the app. */
async function untilWindow(at) {
  const host = spawn(path.join(tauri, "target/debug/examples/hidden.exe"), [exe, file], { env: { ...process.env, DOCLIGHT_DATA_DIR: at.data } });
  const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
  await lines.next();
  const start = performance.now();
  const ask = async (line) => {
    host.stdin.write(`${line}\n`);
    return (await lines.next()).value;
  };
  while (!(await ask("window")).includes("true")) {
    if (performance.now() - start > 15_000) throw new Error("no window");
    await pause(4);
  }
  const time = Math.round(performance.now() - start);
  await pause(300);
  await ask("close");
  while ((await ask("window")) !== "none" && performance.now() - start < 20_000) await pause(20);
  host.stdin.end();
  await once(host, "exit");
  await pause(700);
  return time;
}

/** Until the first paint of text of the document, as the page itself recorded it. */
async function untilText(at) {
  const app = await at.start([file]);
  await app.page.locator(".dl-stage > .ProseMirror p >> visible=true").first().waitFor();
  await pause(300);
  const painted = await app.page.evaluate(() => new Promise((resolve) => {
    new PerformanceObserver((list) => {
      const text = list.getEntries().find((entry) => entry.element?.closest(".ProseMirror"));
      if (text) resolve(performance.timeOrigin + text.startTime);
    }).observe({ type: "largest-contentful-paint", buffered: true });
    setTimeout(() => resolve(null), 3000);
  }));
  await app.ask("close");
  await app.stop();
  await pause(700);
  if (painted === null) throw new Error("the page recorded no paint of text");
  return Math.round(painted - app.launched);
}

for (const [what, measure] of [["window", untilWindow], ["text", untilText]]) {
  const at = await place(exe);
  const times = [];
  for (let run = 0; run < 8; run++) times.push(await measure(at));
  report(what, times);
  await at.clean();
}
