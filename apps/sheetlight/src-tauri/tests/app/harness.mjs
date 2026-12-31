/**
 * Starts the real app on a hidden desktop, with its own identifier, data and WebView2 folder, and
 * drives it with real keys through the devtools protocol.
 */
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
export const workbooks = path.resolve(tauri, "../../../tools/excel-qa/corpus");
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for `check`, whose last answer or error is in the message. */
export async function until(check, message, seconds = 10) {
  let last;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(50)) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
  }
  assert.fail(`${message} (${JSON.stringify(last)})`);
}

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** What Windows says of a region, for `start({ region })`. */
export const SPAIN = "es-ES|,|.|;|dd/MM/yyyy|H:mm:ss|€|3";
export const UNITED_STATES = "en-US|.|,|,|M/d/yyyy|h:mm:ss tt|$|0";

/** A place for one run: `file(name)` for its documents, `data` for what the app keeps. */
export async function place(exe) {
  const folder = await mkdtemp(path.join(tmpdir(), "sheetlight-app-"));
  const data = path.join(folder, "data");
  await mkdir(data);

  /**
   * With files to open, and `{ region }` when it is not the one of Spain. `{ dialogs: true }` is for tests that answer the
   * dialogs of Windows, which are not found where the app has a clipboard of its own, or that press the keys of the
   * browser, which do nothing there: those tests must not copy or paste.
   * `{ later }` are files that are opened from outside while it starts, as the Explorer does with several.
   */
  async function start(...given) {
    const files = given.filter((one) => typeof one === "string");
    const { region = SPAIN, dialogs = false, later = [] } = given.find((one) => typeof one === "object") ?? {};
    const port = await freePort();
    const env = {
      ...process.env,
      SHEETLIGHT_DATA_DIR: data,
      // Not the one of who runs the tests.
      SHEETLIGHT_REGION: region,
      // A clipboard of its own: that of the user is not touched.
      ...(!dialogs && { DOCLIGHT_OWN_CLIPBOARD: "1" }),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --lang=es`,
    };
    const host = spawn(path.join(tauri, "target/debug/examples/hidden.exe"), [exe, ...files], { env, stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(host, "exit");
    const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
    /** The next answer of `hidden`. The app writes in the same place ("Unexpected feature", of the engine), and that is not one. */
    const answered = async () => {
      for (;;) {
        const { value, done } = await lines.next();
        if (done || /^(pid \d+|ok|none|true|false|-?\d+ -?\d+ \d+ \d+ (true|false) (true|false))$/.test(value)) return value;
      }
    };
    const pid = Number((await answered()).split(" ")[1]);
    const ask = async (line) => {
      host.stdin.write(`${line}\n`);
      return answered();
    };
    // The first one has to be the first.
    if (later.length) await pause(100);
    for (const one of later) await ask(`run ${one}`);
    let browser;
    const errors = [];
    const connect = async () => {
      browser = undefined;
      // By the clock, and not by the tries: one that nobody answers takes long.
      const late = Date.now() + 60_000;
      for (let i = 0; !browser?.contexts()[0]?.pages()[0]; i++) {
        browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 }).catch(() => undefined);
        if (Date.now() > late) {
          host.stdin.end();
          assert.fail("the app did not start");
        }
        await pause(100);
        // Playwright does not notice a page that comes back from a crash.
        if (i % 10 === 9) browser = void browser?.close().catch(() => {});
      }
      const page = browser.contexts()[0].pages()[0];
      page.setDefaultTimeout(8000);
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.waitForSelector("[data-grid-host] canvas", { timeout: 20_000 });
      return page;
    };
    const page = await connect();
    // WebView2 loses the keys of the first moments.
    const heard = page.evaluate(() => new Promise((resolve) => window.addEventListener("keydown", () => resolve(true), { once: true })));
    await until(async () => {
      await page.keyboard.press("Shift");
      return Promise.race([heard, pause(100)]);
    }, "the window does not hear the keys");
    /** Kills the app, as a crash or a power cut would. `at once` does not wait for WebView2. */
    let stopped = false;
    const stop = async (atOnce) => {
      if (stopped) return;
      stopped = true;
      host.stdin.end();
      await exited;
      if (atOnce) return;
      await browser.close().catch(() => {});
      const free = () => rm(path.join(data, "EBWebView/lockfile"), { force: true }).then(() => true, () => false);
      await until(free, "WebView2 did not end", 30);
    };
    /** Until it closes by itself. */
    const ended = async () => {
      await until(async () => (await ask("window")) === "none", "the app is still open");
      await stop();
    };
    const window = (page) => ({ pid, page, ask, stop, ended, errors, ...actions(page, ask) });
    /** The process of the page dies. Gives the one that comes in its place. */
    const crash = async () => {
      const devtools = await page.context().newCDPSession(page);
      void devtools.send("Page.crash").catch(() => {});
      await pause(1000);
      return window(await connect());
    };
    return { ...window(page), crash };
  }

  const clean = () => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  return { data, file: (name) => path.join(folder, name), start, clean };
}

/** What a person does with the app. */
function actions(page, ask) {
  const keys = page.keyboard;
  const selected = page.locator(".tab[aria-selected=true]");
  const bar = page.locator("textarea").first();
  const name = page.locator(".name-box input");
  const tab = () => selected.locator(".tab-name").textContent();
  const dirty = async () => (await selected.locator(".tab-dot").count()) > 0;
  const said = async () => (await page.locator(".notice p, .banner p").allTextContents()).join("\n");
  const go = async (cell) => {
    await name.click();
    await keys.type(cell);
    await keys.press("Enter");
    const first = cell.split("!").pop().split(":")[0];
    await until(async () => (await name.inputValue()) === first, `the cell is not ${cell}`);
  };
  /** Keys of the numeric keypad. The layout of the keyboard decides what the decimal key says: `mark`. "Delete" is that key without NumLock. */
  const keypad = async (text, mark = ".") => {
    const session = await page.context().newCDPSession(page);
    for (const key of text === "Delete" ? [text] : text) {
      const point = key === "." || key === "Delete";
      const said = key === "." ? mark : key;
      const code = point ? "NumpadDecimal" : `Numpad${key}`;
      const event = { key: said, code, location: 3, isKeypad: true, windowsVirtualKeyCode: key === "Delete" ? 46 : point ? 110 : 96 + Number(key) };
      await session.send("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...(key !== "Delete" && { text: said }) });
      await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    }
    await session.detach();
  };
  return {
    go,
    keypad,
    /** What the active cell shows, from the layer for screen readers. */
    shown: async () => page.locator("[role=gridcell]").textContent(),
    /** A click on a cell in sight, in a sheet that has the usual sizes and has not scrolled. */
    clickCell: async (cell, options) => {
      const [, letter, row] = /^([A-Z])(\d+)$/.exec(cell);
      const { x, y } = await page.locator("[data-grid-host]").boundingBox();
      await page.mouse.click(x + 38 + (letter.charCodeAt(0) - 64.5) * 64, y + 20 + (Number(row) - 0.5) * 20, options);
    },
    tab,
    dirty,
    said,
    keys,
    tabs: () => page.locator(".tab").count(),
    /** The file is open and all of it loaded. */
    opened: (file) => until(async () => (await tab()) === file, `${file} is not open`),
    /** What the formula bar shows for a cell. */
    read: async (cell) => {
      await go(cell);
      await pause(250);
      return bar.inputValue();
    },
    type: async (cell, text) => {
      await go(cell);
      await keys.type(text);
      await keys.press("Enter");
      await until(dirty, "the edit did not arrive");
    },
    /** Ctrl+S, and waits until there is nothing unsaved. */
    save: async () => {
      await until(dirty, "nothing to save");
      await keys.press("Control+s");
      await until(async () => !(await dirty()), `not saved: ${await said()}`);
    },
    dialog: page.locator("[role=alertdialog], [role=dialog], dialog[open]"),
    /** Answers the file dialog of Windows, which takes more than 8 s to come with several apps at once. */
    answer: (file) => until(async () => (await ask(`answer ${file}`)) === "ok", "no file dialog", 30),
    /** What Alt+F4 does. */
    close: () => ask("close"),
  };
}

/** Runs each test in an app of its own, which opens what `files` writes. */
export async function run(exe, tests, only) {
  let failed = 0;
  for (const [title, test] of Object.entries(tests)) {
    if (only && !title.includes(only)) continue;
    const at = await place(exe);
    const begin = Date.now();
    const running = [];
    const start = async (...files) => {
      const app = await at.start(...files);
      running.push(app);
      return app;
    };
    let timer;
    const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("took too long")), 90_000)));
    try {
      await Promise.race([test({ ...at, start }), limit]);
      const errors = running.flatMap((app) => app.errors);
      assert.deepEqual(errors, [], "errors in the page");
      console.log(`ok    ${title} (${Date.now() - begin} ms)`);
    } catch (error) {
      failed++;
      const pictures = process.env.SHEETLIGHT_SHOTS;
      for (const [i, app] of running.entries()) if (pictures) await app.page.screenshot({ path: path.join(pictures, `failed-${title.replace(/\W+/g, "-").slice(0, 40)}-${i}.png`), timeout: 3000 }).catch(() => {});
      console.log(`FAIL  ${title}\n${error.stack}`);
    }
    clearTimeout(timer);
    for (const app of running) await app.stop().catch(() => {});
    await at.clean();
  }
  return failed;
}
