/**
 * Cost of typing through the whole interface, in the longest document. Not part of the test run.
 *   node tests/app/typing.ts [file]
 * "key" is the work inside the key event; "frame" runs until the next
 * frame is ready to be seen, and "long after" lists every task over 50 ms.
 */
import { startSession } from "./session.ts";

const file = process.argv[2] ?? "60-300-pages-en.docx";
const session = await startSession();
try {
  const { page, errors } = await session.open({ path: `?open=${file}` });
  const start = Date.now();
  await page.waitForSelector(".scroll:not(.is-hidden) .dl-sheet", { timeout: 60_000 });
  const visible = Date.now() - start;
  await page.waitForFunction(() => /\d{3}/.test(document.querySelector(".status")?.textContent ?? ""), null, { timeout: 60_000 });
  await page.waitForTimeout(4000);
  console.log("first page (dev server)", visible, "ms,", await page.locator(".status").textContent());
  const cdp = await page.context().newCDPSession(page);

  for (const [name, go] of [["start", "Control+Home"], ["end", "Control+End"]]) {
    await page.keyboard.press(go);
    await page.waitForTimeout(800);
    for (const outline of [true, false]) {
      if ((await page.locator(".outline").count() > 0) !== outline) await page.locator(".bar button, .toolbar button, .tools button").first().click();
      await page.locator(".scroll:not(.is-hidden) .ProseMirror").first().focus();
      await page.evaluate(() => {
        const log = { key: [] as number[], frame: [] as number[], "long after": [] as number[] };
        Object.assign(window, { log });
        const after = (done: () => void) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = done;
          channel.port2.postMessage(0);
        };
        const listener = () => {
          const at = performance.now();
          // The key and the character it types are one task, so this one comes right behind.
          after(() => log.key.push(performance.now() - at));
          requestAnimationFrame(() => after(() => log.frame.push(performance.now() - at)));
        };
        const observer = new PerformanceObserver((list) => log["long after"].push(...list.getEntries().map((entry) => entry.duration)));
        observer.observe({ type: "longtask" });
        window.addEventListener("keydown", listener, true);
        Object.assign(window, { stop: () => { window.removeEventListener("keydown", listener, true); observer.disconnect(); } });
      });
      const text = "the quick brown fox jumps over ".repeat(5);
      for (const letter of text) {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text: letter, key: letter, unmodifiedText: letter });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: letter });
        await page.waitForTimeout(25);
      }
      const log = await page.evaluate(() => {
        const { log, stop } = window as unknown as { log: Record<string, number[]>; stop(): void };
        stop();
        return log;
      });
      const at = (list: number[], part: number) => [...list].sort((a, b) => a - b)[Math.floor(list.length * part)]?.toFixed(1);
      for (const [what, list] of Object.entries(log)) {
        console.log(name.padEnd(6), (await page.locator(".outline").count()) ? "outline" : "alone  ", what.padEnd(10), "n", String(list.length).padEnd(4), "p50", at(list, 0.5), "p95", at(list, 0.95), "max", at(list, 0.999));
      }
    }
  }
  if (errors.length) console.log(errors.slice(0, 3));
} finally {
  await session.close();
}
