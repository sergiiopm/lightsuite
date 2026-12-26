/**
 * Starts the launcher on a hidden desktop, with its own data and its own key of the registry, and false installers.
 * Nothing of this PC is installed, updated or uninstalled. After Prooflight's.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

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
const tauri = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src-tauri");
export const app = path.resolve(process.env.LIGHTSUITE_EXE ?? path.join(tauri, "target/release/lightsuite-beta.exe"));
const examples = path.join(tauri, "target/debug/examples");
const reg = (...given) => { try { return execFileSync("reg", given, { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", windowsHide: true }); } catch { return ""; } };

export const OFFERED = { Doclight: "1.0.0-beta.10", Sheetlight: "1.1.0-beta.6", Slidelight: "1.0.0-beta.2", Prooflight: "1.0.0-beta.4" };
/** What an exe has inside to say its version, after the bytes of another. See `version.rs`. */
function stamped(bytes, version) {
  const wide = (text) => Buffer.from(`${text}\0`, "utf16le");
  const four = (one) => Buffer.concat([one, Buffer.alloc(-one.length & 3)]);
  const block = Buffer.concat([
    four(Buffer.concat([Buffer.from([0, 0, 52, 0, 0, 0]), wide("VS_VERSION_INFO"), Buffer.alloc(2), Buffer.from([0xbd, 0x04, 0xef, 0xfe]), Buffer.alloc(48), Buffer.alloc(6), wide("ProductVersion")])),
    wide(version),
  ]);
  block.writeUInt16LE(block.length, 0);
  return Buffer.concat([four(bytes), block]);
}
const setupOf = (name) => `${name} Beta_${OFFERED[name]}_x64-setup.exe`;

/** A place for one run. `own: false` leaves the installers that the exe carries. */
export async function place({ own = true } = {}) {
  const folder = await mkdtemp(path.join(tmpdir(), "lightsuite-app-"));
  const data = path.join(folder, "local");
  const name = path.basename(folder).replace(/\W/g, "");
  const key = `HKCU\\Software\\LightsuiteTest\\${name}`;
  const file = (...parts) => path.join(data, ...parts);
  await mkdir(file("apps"), { recursive: true });
  if (own) {
    const pretend = path.join(examples, "pretend.exe");
    const bytes = await readFile(pretend);
    const list = [];
    for (const [app, version] of Object.entries(OFFERED)) {
      await copyFile(pretend, file("apps", setupOf(app)));
      list.push({ id: app.toLowerCase(), version, file: setupOf(app), size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    }
    await writeFile(file("apps/apps.json"), JSON.stringify(list));
  } else await rm(file("apps"), { recursive: true });
  const hosts = new Set();

  const place = {
    data, file,
    installer: (app) => file("apps", setupOf(app)),
    /** How the false programs behave. See `examples/pretend.rs`. */
    orders: (text) => writeFile(file("pretend.txt"), text),
    ran: async () => (await readFile(file("ran.txt"), "utf8").catch(() => "")).split("\n").filter(Boolean),
    version: (app) => /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(reg("query", `${key}\\${app} Beta`, "/v", "DisplayVersion"))?.[1],
    /** As if it was installed before. */
    async install(app, version = OFFERED[app]) {
      const home = file(`${app} Beta`);
      await mkdir(home, { recursive: true });
      for (const name of [`${app.toLowerCase()}-beta.exe`, "uninstall.exe"]) await writeFile(path.join(home, name), stamped(await readFile(path.join(examples, "pretend.exe")), version));
      for (const [value, text] of [["DisplayVersion", version], ["InstallLocation", `"${home}"`], ["UninstallString", `"${home}\\uninstall.exe"`]]) {
        reg("add", `${key}\\${app} Beta`, "/v", value, "/d", text, "/f");
        if (!reg("query", `${key}\\${app} Beta`, "/v", value)) throw new Error("the registry did not take it");
      }
    },
    async documents(app, items) {
      const own = file(`com.${app.toLowerCase()}.beta`);
      await mkdir(own, { recursive: true });
      await writeFile(path.join(own, "recent.json"), typeof items === "string" ? items : JSON.stringify(items.map(([where, minutes]) => (
        { path: where, name: path.basename(where), folder: path.dirname(where), openedAt: Date.now() - minutes * 60_000 }))));
    },
    async start({ lang = "es-ES", program = app } = {}) {
      const active = file("com.lightsuite.beta/EBWebView/DevToolsActivePort");
      await rm(active, { force: true });
      const env = { ...process.env, LIGHTSUITE_DATA_DIR: data, LIGHTSUITE_TEST_KEY: name, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=0 --lang=${lang}` };
      const host = spawn(path.join(examples, "hidden.exe"), [program], { env, stdio: ["pipe", "pipe", "inherit"] });
      const exited = once(host, "exit");
      hosts.add(host);
      void exited.then(() => hosts.delete(host));
      const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
      const pid = Number((await lines.next()).value.split(" ")[1]);
      const ask = async (line) => { host.stdin.write(`${line}\n`); return (await lines.next()).value; };
      let browser;
      await until(async () => {
        const port = Number((await readFile(active, "utf8").catch(() => "")).split("\n")[0]);
        if (port) browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
        return browser?.contexts()[0]?.pages()[0];
      }, "the launcher did not start", 30);
      const page = browser.contexts()[0].pages()[0];
      await page.waitForSelector(".app", { timeout: 30_000 });
      const button = (label) => page.locator(`button[aria-label="${label}"]`);
      return {
        pid, ask, page, button,
        press: (label) => button(label).click({ timeout: 15_000 }),
        has: (label, seconds = 20) => until(async () => (await button(label).count()) === 1, `there is no "${label}"`, seconds),
        alert: async (pattern, seconds = 20) => until(async () => pattern.test((await page.locator("[role=alert]").allInnerTexts()).join(" ")), `it does not say ${pattern}`, seconds),
        documents: () => page.locator(".document").evaluateAll((all) => all.map((one) => one.ariaLabel.split(",")[0])),
        async stop() {
          host.stdin.end();
          await exited;
          await browser.close().catch(() => {});
        },
      };
    },
    async clean() {
      await Promise.all([...hosts].map((host) => { host.stdin.end(); return once(host, "exit"); }));
      reg("delete", key, "/f");
      // The browser ends a moment later. What stays is only a temporary folder.
      for (let i = 0; i < 50 && existsSync(folder); i++) {
        await rm(folder, { recursive: true, force: true }).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    },
  };
  return place;
}

/** One test in its own place, whatever happens. */
export async function test(title, work, options) {
  const at = await place(options);
  const begin = Date.now();
  let failed = 0;
  try {
    await work(at);
    console.log(`ok    ${title} (${Date.now() - begin} ms)`);
  } catch (error) {
    failed = 1;
    console.log(`FAIL  ${title}\n${error.stack}\nran: ${(await at.ran()).join(" / ")}`);
  }
  await at.clean();
  return failed;
}
