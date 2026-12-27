/** Starts the app on a hidden desktop, with its own data folder, and connects to its page. After Doclight's. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const tauri = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src-tauri");
/** `PROOFLIGHT_EXE` runs the tests on another build, like the one that is given out. */
export const app = path.resolve(process.env.PROOFLIGHT_EXE ?? path.join(tauri, "target/debug/prooflight.exe"));

export const until = async (check, message, seconds = 10) => {
  for (let i = 0; i < seconds * 10; i++) {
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

/** A place for one run: `file(name)` for its documents, `data` for what the app keeps. */
export async function place(exe = app) {
  const folder = await mkdtemp(path.join(tmpdir(), "prooflight-app-"));
  const data = path.join(folder, "data");
  await mkdir(data);
  // A test that fails may leave a window that nobody else knows.
  const hosts = new Set();

  /** `later` are files that are opened from outside while it starts, as the Explorer does with several. */
  async function start(files = [], { lang = "es-ES", later = [], ...more } = {}, program = exe) {
    // WebView2 picks the port and writes it in its own folder, so tests side by side never share a window.
    const active = path.join(data, "EBWebView/DevToolsActivePort");
    await rm(active, { force: true });
    const env = { ...process.env, PROOFLIGHT_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=0 --lang=${lang}`, ...more };
    const host = spawn(path.join(tauri, "target/debug/examples/hidden.exe"), [program, ...files], { env, stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(host, "exit");
    hosts.add(host);
    void exited.then(() => hosts.delete(host));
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
      for (let i = 0; !browser?.contexts()[0]?.pages()[0]; i++) {
        const port = Number((await readFile(active, "utf8").catch(() => "")).split("\n")[0]);
        if (port) browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
        if (i > 200) {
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
    // The window starts with an empty page, which goes away.
    await page.waitForSelector(".work", { state: "attached", timeout: 30_000 });
    // The clipboard of Windows belongs to who uses the PC, also from a hidden desktop.
    await page.evaluate(() => { window.copied = ""; navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
    const stop = async () => {
      host.stdin.end();
      await exited;
      // On a busy PC it can take long to notice that the app is gone.
      await browser.newBrowserCDPSession().then((session) => session.send("Browser.close")).catch(() => {});
      await browser.close().catch(() => {});
      // A browser that is still ending would refuse the next one, whose port is another.
      const free = () => rm(path.join(data, "EBWebView/lockfile"), { force: true }).then(() => true, () => false);
      await until(free, "WebView2 did not end", 30);
    };
    return { pid, launched, ask, page, connect, stop };
  }

  const clean = async () => {
    await Promise.all([...hosts].map((host) => { host.stdin.end(); return once(host, "exit"); }));
    // Deleting a folder in use tries again for every file in it. What stays is only a temporary folder.
    const free = () => rm(path.join(data, "EBWebView/lockfile"), { force: true }).then(() => true, () => false);
    if (await until(free, "", 30).then(() => true, () => false)) await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  };
  return { data, file: (name) => path.join(folder, name), start, clean };
}

/** A busy disk was seen to stop for 12 seconds for every program at once. The app waits and says so, and the tests wait too. */
export const DISK = 30;

/** Runs the tests in order over what `start` gives; a test may return another run. */
export async function run(name, tests, first) {
  let failed = 0;
  let running = first;
  for (const [title, test] of Object.entries(tests)) {
    const begin = Date.now();
    let timer;
    const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("took too long")), 70_000)));
    try {
      running = (await Promise.race([test(running), limit])) ?? running;
      console.log(`ok    ${name}: ${title} (${Date.now() - begin} ms)`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}: ${title}\n${error.stack}`);
      // What the window says of itself is usually the reason.
      const seen = await running.page.evaluate(() => [...document.querySelectorAll("dialog[open], [role=alert], [role=status], .toast")].map((node) => node.innerText).join(" / ")).catch((why) => why.message);
      console.log(`seen: ${JSON.stringify(seen)}`);
      if (process.env.SHOTS) await running.page.screenshot({ path: `${process.env.SHOTS}/FAIL ${name}, ${title.replace(/\W+/g, " ").slice(0, 50)}.png` }).catch(() => {});
    }
    clearTimeout(timer);
  }
  await running.stop().catch(() => {});
  return failed;
}

/** What the tests do in the window, by its page only. */
export function hands(t) {
  const { page } = t;
  const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); };
  const type = (text) => page.keyboard.type(text);
  const command = async (id) => page.click(`[data-command="${id}"]`);
  const says = (read, expected) => until(async () => (await read()) === expected, `not what was expected: ${expected}`).catch(async (error) => { throw new Error(`${error.message}\nbut\n${await read()}`); });
  /** On a clipboard of the page only: the one of Windows belongs to who uses the PC. Answers what is on it. */
  const clip = (kind, types = {}) => page.evaluate(([event, given]) => {
    const data = new DataTransfer();
    for (const [name, text] of Object.entries(given)) data.setData(name, text);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent(event, { clipboardData: data, bubbles: true, cancelable: true }));
    return Object.fromEntries(data.types.map((name) => [name, data.getData(name)]));
  }, [kind, types]);
  return {
    ...t, press, type, command, clip, says,
    /** The pages that are on screen are drawn. */
    drawn: () => until(() => page.evaluate(() => { const pages = [...document.querySelectorAll(".leaf .page")]; return pages.length > 0 && pages.every((node) => node.dataset.ready !== undefined); }), "the pages are not drawn", 30),
    /** The page that is being read, and how many there are. */
    status: () => page.textContent(".status button"),
    statusIs: (expected) => says(() => page.textContent(".status button"), expected),
    selected: async () => (await clip("copy"))["text/plain"] ?? page.evaluate(() => window.copied),
    tabs: () => page.evaluate(() => [...document.querySelectorAll(".tab")].map((tab) => `${tab.ariaSelected === "true" ? "*" : ""}${tab.querySelector(".tab-name").textContent}${tab.querySelector(".tab-dot") ? " +" : ""}`).join(" | ")),
    tabsAre: (expected) => says(() => page.evaluate(() => [...document.querySelectorAll(".tab")].map((tab) => `${tab.ariaSelected === "true" ? "*" : ""}${tab.querySelector(".tab-name").textContent}${tab.querySelector(".tab-dot") ? " +" : ""}`).join(" | ")), expected),
    choose: (label) => page.click(`.ui-dialog .ui-button:text-is("${label}")`),
    answer: (file) => until(async () => (await t.ask(`answer ${file}`)) === "ok", "no file dialog").catch(async (error) => { throw new Error(`${error.message}, only ${await t.ask("windows")}`); }),
    clean: () => until(async () => !(await page.evaluate(() => document.querySelector(".tab[aria-selected=true] .tab-dot"))) , "still unsaved", DISK),
  };
}
