/** Starts the app on a hidden desktop, with its own data folder, and connects to its page. After Doclight's. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { crc32, inflateRawSync } from "node:zlib";
import { chromium } from "playwright";

export const tauri = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src-tauri");
/** With `SLIDELIGHT_EXE`, the build that is going to be given out. */
export const app = process.env.SLIDELIGHT_EXE ?? path.join(tauri, "target/debug/slidelight.exe");
export const decks = path.resolve(tauri, "../../../crates/pptx/tests/fixtures");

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

/** Screens side by side, for the file `screens`. */
export const screen = (number, more = {}) => ({ name: `S${number}`, x: (number - 1) * 1600, y: 0, width: 1600, height: 900, scale: 1, primary: number === 1, ...more });

/** A place for one run: `file(name)` for its documents, `data` for what the app keeps. */
export async function place(exe = app) {
  const folder = await mkdtemp(path.join(tmpdir(), "slidelight-app-"));
  const data = path.join(folder, "data");
  await mkdir(data);
  // One screen, whatever this computer has. See `trouble.rs`.
  await writeFile(path.join(data, "screens"), JSON.stringify([screen(1)]));
  // A test that fails may leave a window that nobody else knows.
  const hosts = new Set();

  /** `later` are files that are opened from outside while it starts, as the Explorer does with several. */
  async function start(files = [], { lang = "es-ES", reading = false, later = [], ...more } = {}, program = exe) {
    // WebView2 picks the port and writes it in its own folder, so tests side by side never share a window.
    const active = path.join(data, "EBWebView/DevToolsActivePort");
    await rm(active, { force: true });
    const env = { ...process.env, SLIDELIGHT_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=0 --lang=${lang}`, ...more };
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
      // Time and not tries: a WebView that does not answer keeps each try until it gives up.
      const end = Date.now() + 60_000;
      for (let i = 0; !browser?.contexts()[0]?.pages()[0]; i++) {
        const port = Number((await readFile(active, "utf8").catch(() => "")).split("\n")[0]);
        if (port) browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 }).catch(() => undefined);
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
    // Most tests want the slides of a deck of others, and not its script. The choice is kept, so it is made once.
    // The window starts with an empty page, which goes away.
    await page.waitForSelector(".work", { state: "attached", timeout: 30_000 });
    if (!reading) await page.evaluate(() => {
      const watch = new MutationObserver(() => {
        const slides = document.querySelector(".side-head [aria-pressed=false]:last-child");
        if (!slides) return;
        watch.disconnect();
        slides.click();
      });
      watch.observe(document.documentElement, { subtree: true, childList: true });
      document.documentElement.append("");
    });
    // The caret comes with a frame, which on a busy PC can be late, and what is typed before it goes nowhere.
    await until(() => page.evaluate(() => document.activeElement !== document.body), "", 5).catch(() => {});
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
  // `--only <words>` runs the ones that say them, and the first, which opens the file.
  const only = process.argv.indexOf("--only") + 1;
  for (const [index, [title, test]] of Object.entries(tests).entries()) {
    if (only && index && !title.includes(process.argv[only])) continue;
    const begin = Date.now();
    let timer;
    const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("took too long")), 70_000)));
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

/** What the tests do in the window, by its page only. */
export function hands(t) {
  const { page } = t;
  const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); };
  const type = (text) => page.keyboard.type(text);
  const command = async (id) => page.click(`[data-command="${id}"]`);
  /** The script as text: "*" is the current slide, "[...]" a thing and "> " the note. What is still to be written is not there. */
  const script = () => page.evaluate(() => [...document.querySelectorAll(".script .blk")].map((slide) => `${slide.classList.contains("cur") ? "*" : ""}${[...slide.children].map((node) => {
    if (node.matches(".things")) return `[${node.innerText}]`;
    if (node.matches(".li.nil")) return null;
    const text = [...node.childNodes].map((child) => (child.nodeName === "BR" ? (child.className ? "" : "/") : child.textContent)).join("");
    return node.matches(".no") ? (text ? `> ${text}` : null) : `${{ bullet: "- ", number: "1. " }[node.dataset.list] ?? ""}${text}`;
  }).filter((text) => text !== null).join("\n")}`).join("\n\n"));
  /** Every letter written on the live slide. */
  const slide = () => page.evaluate(() => [...(document.querySelector(".live .slide")?.shadowRoot.querySelectorAll(".p") ?? [])].map((p) => p.textContent.replaceAll("\u200b", "").replaceAll("\n", "/")).filter(Boolean).join("|"));
  const says = (read, expected) => until(async () => (await read()) === expected, `not what was expected: ${expected}`).catch(async (error) => { throw new Error(`${error.message}\nbut\n${await read()}`); });
  /** The app keeps real keys while it undoes or saves, and what a test makes by itself would go before them. This one goes behind. */
  const settle = async () => {
    await page.evaluate(() => { globalThis.settled = false; const hear = (event) => { if (event.key === "Pause") { globalThis.settled = true; window.removeEventListener("keydown", hear, true); } }; window.addEventListener("keydown", hear, true); });
    await press("Pause");
    await until(() => page.evaluate(() => globalThis.settled), "the keys are still waiting", DISK);
  };
  /** On a clipboard of the page only: the one of Windows belongs to who uses the PC. Answers what is on it. */
  const clip = async (kind, types = {}) => (await settle(), page.evaluate(([event, given]) => {
    const data = new DataTransfer();
    for (const [name, text] of Object.entries(given)) data.setData(name, text);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent(event, { clipboardData: data, bubbles: true, cancelable: true }));
    return Object.fromEntries(data.types.map((name) => [name, data.getData(name)]));
  }, [kind, types]));
  return {
    ...t, press, settle, type, command, script, slide, clip,
    scriptIs: (expected) => says(script, expected),
    slideIs: (expected) => says(slide, expected),
    look: () => page.evaluate(() => document.querySelector(".looks [aria-checked=true]")?.dataset.look ?? null),
    lookIs: (expected) => says(() => page.evaluate(() => document.querySelector(".looks [aria-checked=true]")?.dataset.look ?? null), expected),
    status: () => page.textContent(".status-slide"),
    tabs: () => page.evaluate(() => [...document.querySelectorAll(".tab")].map((tab) => `${tab.ariaSelected === "true" ? "*" : ""}${tab.querySelector(".tab-name").textContent}${tab.querySelector(".tab-dot") ? " +" : ""}`).join(" | ")),
    tabsAre: (expected) => says(() => page.evaluate(() => [...document.querySelectorAll(".tab")].map((tab) => `${tab.ariaSelected === "true" ? "*" : ""}${tab.querySelector(".tab-name").textContent}${tab.querySelector(".tab-dot") ? " +" : ""}`).join(" | ")), expected),
    choose: (label) => page.click(`.ui-dialog .ui-button:text-is("${label}")`),
    answer: (file) => until(async () => (await t.ask(`answer ${file}`)) === "ok", "no file dialog").catch(async (error) => { throw new Error(`${error.message}, only ${await t.ask("windows")}`); }),
    clean: () => until(async () => !(await page.evaluate(() => document.querySelector(".tab[aria-selected=true] .tab-dot"))) , "still unsaved", DISK),
  };
}

const reader = path.resolve(tauri, "../../../crates/pptx/target/release/pptx-spike.exe");
/** A saved deck as the engine reads it, in a process that never saw it. */
export const readDeck = (file) => execFileSync(reader, ["read", file], { encoding: "utf8" }).replaceAll("\r\n", "\n").trim();

/** Every shape of a saved deck with its place, as the engine reads it. */
export const listDeck = (file) => execFileSync(reader, ["list", file], { encoding: "utf8" }).replaceAll("\r\n", "\n");

/** Name and content of every part of a package, in order. */
export async function parts(file) {
  const data = await readFile(file);
  const end = data.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  const list = [];
  for (let at = data.readUInt32LE(end + 16), left = data.readUInt16LE(end + 10); left; left--) {
    const [packed, names, extra, note, from] = [data.readUInt32LE(at + 20), data.readUInt16LE(at + 28), data.readUInt16LE(at + 30), data.readUInt16LE(at + 32), data.readUInt32LE(at + 42)];
    const start = from + 30 + data.readUInt16LE(from + 26) + data.readUInt16LE(from + 28);
    const raw = data.subarray(start, start + packed);
    list.push([data.toString("utf8", at + 46, at + 46 + names), (data.readUInt16LE(at + 10) ? inflateRawSync(raw) : raw).toString("latin1")]);
    at += 46 + names + extra + note;
  }
  return list;
}

/** Writes a package with these parts, as `parts` gives them. */
export async function pack(file, list) {
  const out = [];
  const index = [];
  let at = 0;
  for (const [name, content] of list) {
    const [title, data] = [Buffer.from(name, "utf8"), Buffer.from(content, "latin1")];
    const head = Buffer.alloc(30);
    // Stored, in UTF-8, with a date that zip knows.
    for (const [place, value] of [[4, 20], [6, 0x800], [12, 0x21], [26, title.length]]) head.writeUInt16LE(value, place);
    for (const [place, value] of [[0, 0x04034b50], [14, crc32(data)], [18, data.length], [22, data.length]]) head.writeUInt32LE(value, place);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    head.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(at, 42);
    index.push(entry, title);
    out.push(head, title, data);
    at += 30 + title.length + data.length;
  }
  const size = index.reduce((sum, { length }) => sum + length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  for (const place of [8, 10]) end.writeUInt16LE(list.length, place);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  await writeFile(file, Buffer.concat([...out, ...index, end]));
}
/** Writes a package again with other text in some of its parts, as another program would leave it. */
export async function doctor(file, changes, to = file) {
  const list = await parts(file);
  const [body, index] = [[], []];
  let at = 0;
  for (const [name, content] of list) {
    const change = changes[name];
    const data = change ? Buffer.from(change(Buffer.from(content, "latin1").toString("utf8")), "utf8") : Buffer.from(content, "latin1");
    const title = Buffer.from(name, "utf8");
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(title.length, 22);
    const place = Buffer.alloc(12);
    place.writeUInt32LE(at, 8);
    body.push(Buffer.from("PK\x03\x04", "latin1"), head, title, data);
    index.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, Buffer.alloc(2), place.subarray(0, 8), place.subarray(8), title);
    at += 30 + title.length + data.length;
  }
  const middle = Buffer.concat(index);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(list.length, 4);
  end.writeUInt16LE(list.length, 6);
  end.writeUInt32LE(middle.length, 8);
  end.writeUInt32LE(at, 12);
  await writeFile(to, Buffer.concat([...body, middle, Buffer.from("PK\x05\x06", "latin1"), end]));
}
/** The letters of a part with the look of each run: `text{attributes and children}`, a line for each paragraph. */
export async function letters(file, part) {
  const xml = Buffer.from((await parts(file)).find(([name]) => name === part)[1], "latin1").toString("utf8");
  const look = (props) => props.replace(/ (?:lang|altLang|dirty|err|smtClean)="[^"]*"/g, "").replace(/^<a:rPr ?/, "").replace(/^\/?>|\/>$|<\/a:rPr>$/g, "").trim();
  return [...xml.matchAll(/<a:p>(.*?)<\/a:p>/gs)].map(([, p]) => [...p.matchAll(/<a:r>(<a:rPr.*?(?:\/>(?=<a:t)|<\/a:rPr>))?<a:t>(.*?)<\/a:t>/gs)].map(([, props = "", text]) => (look(props) ? `${text}{${look(props)}}` : text)).join("")).filter(Boolean).join("\n");
}
