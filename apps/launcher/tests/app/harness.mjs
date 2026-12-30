/**
 * Starts the launcher on a hidden desktop, with its own data and its own key of the registry, and false installers.
 * Nothing of this PC is installed, updated or uninstalled, and nothing goes out to the network. After Prooflight's.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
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
/** Of that exe. */
export const { version: VERSION } = JSON.parse(await readFile(path.join(tauri, "tauri.conf.json"), "utf8"));
const examples = path.join(tauri, "target/debug/examples");
const reg = (...given) => { try { return execFileSync("reg", given, { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", windowsHide: true }); } catch { return ""; } };

export const OFFERED = { Doclight: "1.0.0", Sheetlight: "1.1.0-beta.6", Slidelight: "1.0.0-beta.2", Prooflight: "1.0.0-beta.4" };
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
/** The name that Windows lists. Doclight was a beta until 1.0, and its older versions here are of the beta. */
export const productOf = (app, version = OFFERED[app]) => (app === "Doclight" && !version.includes("beta") ? app : `${app} Beta`);
const exeOf = (product) => `${product.toLowerCase().replace(" ", "-")}.exe`;
const setupOf = (name) => `${productOf(name)}_${OFFERED[name]}_x64-setup.exe`;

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
  const env = { ...process.env, LIGHTSUITE_DATA_DIR: data, LIGHTSUITE_TEST_KEY: name };
  let server;
  /** The installed one, for the tests in which it is replaced. */
  let mounted;
  const host = async (program, given) => {
    const host = spawn(path.join(examples, "hidden.exe"), [program, ...given], { env, stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(host, "exit");
    hosts.add(host);
    void exited.then(() => hosts.delete(host));
    const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
    const pid = Number((await lines.next()).value.split(" ")[1]);
    const ask = async (line) => { host.stdin.write(`${line}\n`); return (await lines.next()).value; };
    return { pid, ask, end: async () => { host.stdin.end(); await exited; } };
  };

  const place = {
    data, file,
    installer: (app) => file("apps", setupOf(app)),
    /** How the false programs behave. See `examples/pretend.rs`. */
    orders: (text) => writeFile(file("pretend.txt"), text),
    ran: async () => (await readFile(file("ran.txt"), "utf8").catch(() => "")).split("\n").filter(Boolean),
    /** What Windows lists of an app: `[name, version]` of each of its editions. */
    listed: (app) => [app, `${app} Beta`].map((product) => [product, /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(reg("query", `${key}\\${product}`, "/v", "DisplayVersion"))?.[1]]).filter(([, version]) => version),
    version: (app) => place.listed(app)[0]?.[1],
    gone: (app) => !place.listed(app).length && ![app, `${app} Beta`].some((product) => existsSync(file(product))),
    /** As if it was installed before. */
    async install(app, version = OFFERED[app]) {
      const product = productOf(app, version);
      const home = file(product);
      await mkdir(home, { recursive: true });
      for (const name of [exeOf(product), "uninstall.exe"]) await writeFile(path.join(home, name), stamped(await readFile(path.join(examples, "pretend.exe")), version));
      for (const [value, text] of [["DisplayVersion", version], ["InstallLocation", `"${home}"`], ["UninstallString", `"${home}\\uninstall.exe"`]]) {
        reg("add", `${key}\\${product}`, "/v", value, "/d", text, "/f");
        if (!reg("query", `${key}\\${product}`, "/v", value)) throw new Error("the registry did not take it");
      }
    },
    /** As if it was uninstalled from Windows. */
    async remove(app) {
      reg("delete", `${key}\\${app} Beta`, "/f");
      await rm(file(`${app} Beta`), { recursive: true });
    },
    async documents(app, items) {
      const own = file(`com.${app.toLowerCase()}.beta`);
      await mkdir(own, { recursive: true });
      await writeFile(path.join(own, "recent.json"), typeof items === "string" ? items : JSON.stringify(items.map(([where, minutes]) => (
        { path: where, name: path.basename(where), folder: path.dirname(where), openedAt: Date.now() - minutes * 60_000 }))));
    },
    /** Puts Lightsuite where its installer does, and from then on it is the one that starts. */
    async installOwn() {
      await mkdir(file("Lightsuite Beta"), { recursive: true });
      await copyFile(app, file("Lightsuite Beta/lightsuite-beta.exe"));
      reg("add", `${key}\\Lightsuite Beta`, "/v", "InstallLocation", "/d", `"${file("Lightsuite Beta")}"`, "/f");
      mounted = file("Lightsuite Beta/lightsuite-beta.exe");
    },
    /** A newer Lightsuite, in a server of this PC and signed with a key of the test, or with `other`. Says what is asked to it. */
    async publish(version, { other = false } = {}) {
      const setup = await readFile(path.join(examples, "pretend.exe"));
      const [mine, another] = [0, 1].map(() => generateKeyPairSync("ec", { namedCurve: "prime256v1" }));
      const asked = [];
      server = createServer((request, response) => {
        asked.push(request.url);
        if (request.url === "/setup") return response.end(setup);
        const release = JSON.stringify({ edition: "com.lightsuite.beta", version, url: `${at}/setup`, size: setup.length, sha256: createHash("sha256").update(setup).digest("hex") });
        const signature = sign("sha256", Buffer.from(release), { key: (other ? another : mine).privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
        response.end(JSON.stringify({ release, signature }));
      }).listen(0, "127.0.0.1");
      await once(server, "listening");
      const at = `http://127.0.0.1:${server.address().port}`;
      const { x, y } = mine.publicKey.export({ format: "jwk" });
      env.LIGHTSUITE_TEST_FEED = `${at}/feed`;
      env.LIGHTSUITE_TEST_SIGNER = Buffer.concat([x, y].map((one) => Buffer.from(one, "base64url"))).toString("base64");
      return asked;
    },
    /** An app that somebody opened from outside. */
    openApp: (app) => void spawn([app, `${app} Beta`].map((product) => file(product, exeOf(product))).find(existsSync), [], { env, stdio: "ignore", detached: true }).unref(),
    /** Without a window, as Windows starts it. Says what windows there were until it ended, which have to be none. */
    async background({ until: done } = {}) {
      const { pid, ask, end } = await host(mounted ?? app, ["--background"]);
      const seen = new Set();
      await until(async () => {
        for (const one of (await ask("windows")).split("|").filter(Boolean)) seen.add(one);
        return !alive(pid) || (await done?.());
      }, "it did not end", 40);
      const ended = !alive(pid);
      await end();
      return { ended, seen: [...seen].filter((one) => one !== "none") };
    },
    async start({ lang = "es-ES", program = mounted ?? app, given = [] } = {}) {
      const active = file("com.lightsuite.beta/EBWebView/DevToolsActivePort");
      await rm(active, { force: true });
      env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=0 --lang=${lang}`;
      const { pid, ask, end } = await host(program, given);
      let browser;
      await until(async () => {
        const port = Number((await readFile(active, "utf8").catch(() => "")).split("\n")[0]);
        if (port) browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
        return browser?.contexts()[0]?.pages()[0];
      }, "the launcher did not start", 30);
      const page = browser.contexts()[0].pages()[0];
      await page.waitForSelector(".app", { timeout: 30_000 });
      // Until it has painted, the browser throws away the keys that arrive.
      await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0, undefined, { timeout: 30_000 });
      const button = (label) => page.locator(`button[aria-label="${label}"]`);
      return {
        pid, ask, page, button,
        press: (label) => button(label).click({ timeout: 15_000 }),
        has: (label, seconds = 20) => until(async () => (await button(label).count()) === 1, `there is no "${label}"`, seconds),
        alert: async (pattern, seconds = 20) => until(async () => pattern.test((await page.locator("[role=alert]").allInnerTexts()).join(" ")), `it does not say ${pattern}`, seconds),
        documents: () => page.locator(".document").evaluateAll((all) => all.map((one) => one.ariaLabel.split(",")[0])),
        async stop() {
          await end();
          await browser.close().catch(() => {});
        },
      };
    },
    async clean() {
      await Promise.all([...hosts].map((host) => { host.stdin.end(); return once(host, "exit"); }));
      server?.close();
      server?.closeAllConnections();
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
