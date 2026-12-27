/** Starts the app on a hidden desktop, with its own data folder, and connects to its page. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const tauri = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const corpus = path.resolve(tauri, "../../../tests/docx-corpus/files");

export const until = async (check, message) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(message);
};
export const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const freePort = async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
};

/** A place for one run: `file(name)` for its documents, `data` for what the app keeps. */
export async function place(exe) {
  const folder = await mkdtemp(path.join(tmpdir(), "doclight-app-"));
  const data = path.join(folder, "data");
  await mkdir(data);

  /** `later` are files that are opened from outside while it starts, as the Explorer does with several. */
  async function start(files = [], { later = [], ...more } = {}, program = exe) {
    const port = await freePort();
    const env = { ...process.env, DOCLIGHT_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...more };
    const host = spawn(path.join(tauri, "target/debug/examples/hidden.exe"), [program, ...files], { env, stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(host, "exit");
    const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
    const pid = Number((await lines.next()).value.split(" ")[1]);
    const launched = Date.now();
    const ask = async (line) => {
      host.stdin.write(`${line}\n`);
      return (await lines.next()).value;
    };
    // The first one has to be the first.
    if (later.length) await new Promise((resolve) => setTimeout(resolve, 100));
    for (const one of later) await ask(`run ${one}`);
    let browser;
    const connect = async () => {
      browser = undefined;
      // Time and not tries: a WebView that does not answer keeps each try until it gives up.
      const end = Date.now() + 60_000;
      for (let i = 0; !browser?.contexts()[0]?.pages()[0]; i++) {
        browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 }).catch(() => undefined);
        if (Date.now() > end) {
          host.stdin.end();
          assert.fail("the app did not start");
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        // Playwright does not notice a page that comes back from a crash.
        if (i % 10 === 9) browser = void browser?.close().catch(() => {});
      }
      return browser.contexts()[0].pages()[0];
    };
    const page = await connect();
    const stop = async () => {
      host.stdin.end();
      await exited;
      await browser.close().catch(() => {});
      // A browser that is still ending would refuse the next one, whose port is another.
      const free = () => rm(path.join(data, "EBWebView/lockfile"), { force: true }).then(() => true, () => false);
      await until(free, "WebView2 did not end");
    };
    return { pid, launched, port, ask, page, connect, stop };
  }

  const clean = () => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  return { data, file: (name) => path.join(folder, name), start, clean };
}

/** Runs the tests in order over what `start` gives; a test may return another run. Each one has `time` milliseconds. */
export async function run(name, tests, first, time = 40_000) {
  let failed = 0;
  let running = first;
  for (const [title, test] of Object.entries(tests)) {
    const begin = Date.now();
    let timer;
    const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("took too long")), time)));
    try {
      running = (await Promise.race([test(running), limit])) ?? running;
      console.log(`ok    ${name}: ${title} (${Date.now() - begin} ms)`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}: ${title}\n${error.stack}`);
    }
    clearTimeout(timer);
  }
  await running.stop().catch(() => {});
  return failed;
}
