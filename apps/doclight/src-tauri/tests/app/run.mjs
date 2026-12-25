/**
 * Drives the real app, with its own WebView2 and data folder, on a hidden desktop.
 *
 *   node src-tauri/tests/app/run.mjs            from apps/doclight
 *   node src-tauri/tests/app/run.mjs --built    skips building
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const tauri = path.resolve(here, "../..");
const app = path.resolve(tauri, "..");
const corpus = path.resolve(app, "../../tests/docx-corpus/files");
const page = path.join(tauri, "target/test-page");
const exe = path.join(tauri, "target/debug/doclight.exe");

if (!process.argv.includes("--built")) {
  await build({
    configFile: false,
    root: path.join(here, "page"),
    logLevel: "error",
    resolve: { alias: { "@": path.join(app, "src") } },
    build: { outDir: page, emptyOutDir: true, target: "esnext" },
  });
  // An absolute Windows path would be taken for an address.
  const config = JSON.stringify({ build: { frontendDist: "target/test-page" } });
  const options = { cwd: tauri, stdio: "inherit", env: { ...process.env, TAURI_CONFIG: config } };
  execFileSync("cargo", ["build", "--quiet", "--features", "tauri/custom-protocol", "--bin", "doclight"], options);
  execFileSync("cargo", ["build", "--quiet", "--example", "hidden"], { cwd: tauri, stdio: "inherit" });
}

const folder = await mkdtemp(path.join(tmpdir(), "doclight-app-"));
const data = path.join(folder, "data");
await mkdir(data);
const file = (name) => path.join(folder, name);
await cp(path.join(corpus, "51-proposal-en.docx"), file("Propuesta año.docx"));
await cp(path.join(corpus, "60-300-pages-en.docx"), file("long.docx"));
await writeFile(file("notes.md"), "# Notes\r\n\r\n![](image.png)\r\n");
await cp(path.join(tauri, "fixtures/media/51-proposal-en/image1.png"), file("image.png"));

const freePort = async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
};

async function start(...files) {
  const port = await freePort();
  const env = { ...process.env, DOCLIGHT_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` };
  const host = spawn(path.join(tauri, "target/debug/examples/hidden.exe"), [exe, ...files], { env, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
  const pid = Number((await lines.next()).value.split(" ")[1]);
  const ask = async (line) => {
    host.stdin.write(`${line}\n`);
    return (await lines.next()).value;
  };
  const exited = once(host, "exit");
  let browser;
  for (let i = 0; !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
    if (!browser && i > 60) {
      host.stdin.end();
      assert.fail("the app did not start");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const view = browser.contexts()[0].pages()[0];
  await view.waitForFunction(() => "native" in window);
  /** Runs `body(backend, ...args)` in the page; errors come back as `{code}`. */
  const call = (body, ...args) =>
    view.evaluate(
      async ([source, args]) => {
        // The policy forbids eval, so the call is a method name with its arguments.
        const run = window.native.backend[source];
        try {
          return await run(...args);
        } catch (error) {
          return { code: error.code, detail: error.message, documentId: error.documentId };
        }
      },
      [body, args],
    );
  const events = () => view.evaluate(() => window.native.events);
  const stop = async () => {
    host.stdin.end();
    await exited;
    await browser.close().catch(() => {});
    // A browser that is still ending would refuse the next one, whose port is another.
    await until(() => rm(path.join(data, "EBWebView/lockfile"), { force: true }).then(() => true, () => false), "WebView2 did not end");
  };
  return { host, pid, ask, view, call, events, stop, browser };
}
const until = async (check, message) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(message);
};
const has = (events, event) => events.some((e) => JSON.stringify(e) === JSON.stringify(event));
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

let running;
const tests = {
  async "opens, shows images and saves"(t) {
    const path1 = file("Propuesta año.docx");
    assert.deepEqual(await t.call("startupFiles"), [path1]);
    assert.deepEqual(await t.call("startupFiles"), []);
    const doc = await t.call("open", path1);
    assert.deepEqual([doc.format, doc.name, doc.access], ["docx", "Propuesta año.docx", "write"]);
    const size = await t.view.evaluate(
      async ([id, media]) => {
        const image = document.querySelector("#image");
        image.src = window.native.backend.mediaUrl(id, media);
        await image.decode();
        const bytes = await (await fetch(image.src)).arrayBuffer();
        return [image.naturalWidth, bytes.byteLength];
      },
      [doc.id, Object.keys(doc.parts.media)[0]],
    );
    assert(size[0] > 0 && size[1] === (await stat(file("image.png"))).size);
    doc.body.content.push({ type: "paragraph", content: [{ type: "text", text: "Añadido 日本" }] });
    assert.deepEqual(await t.call("saveDocx", doc.id, path1, doc), { path: path1, name: doc.name });
    await t.call("close", doc.id);
    const again = await t.call("open", path1);
    assert(JSON.stringify(again.body).includes("Añadido 日本"));
    assert.equal((await t.call("open", path1)).documentId, again.id);
    assert.equal((await t.call("recentFiles"))[0].name, "Propuesta año.docx");
    // Another program writes the file.
    await cp(path.join(corpus, "01-runs-es.docx"), path1);
    await utimes(path1, new Date(), new Date());
    await until(async () => has(await t.events(), ["file", "changed", again.id]), "no change notice");
    assert.equal((await t.call("saveDocx", again.id, path1, again)).code, "changedOnDisk");
    assert(!("code" in (await t.call("saveDocx", again.id, path1, again, { overwrite: true }))));
    await t.call("close", again.id);
  },
  async "text, media and system"(t) {
    const doc = await t.call("open", file("notes.md"));
    assert.deepEqual([doc.text, doc.eol, doc.encoding], ["# Notes\n\n![](image.png)\n", "crlf", "utf-8"]);
    const near = await t.view.evaluate(async (id) => (await fetch(window.native.backend.relativeImageUrl(id, "image.png"))).status, doc.id);
    assert.equal(near, 200);
    await t.call("saveText", doc.id, file("notes.md"), { text: "ñ\n", encoding: "windows-1252", eol: "crlf" });
    assert.deepEqual([...(await readFile(file("notes.md")))], [0xf1, 13, 10]);
    const blank = await t.call("newDocx");
    const added = await t.view.evaluate(
      async ([id, base64]) => window.native.backend.addMedia(id, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))),
      [blank.id, (await readFile(file("image.png"))).toString("base64")],
    );
    assert.deepEqual([added.id, added.mime], ["word/media/image1.png", "image/png"]);
    assert((await t.call("installedFonts")).includes("Arial"));
    assert.equal((await t.call("openExternal", "file:///C:/x.exe")).code, "blockedLink");
    // Playwright would send the bytes, without the file that has them.
    const devtools = await t.view.context().newCDPSession(t.view);
    const { result } = await devtools.send("Runtime.evaluate", { expression: 'document.querySelector("input")' });
    await devtools.send("DOM.setFileInputFiles", { objectId: result.objectId, files: [file("notes.md"), file("long.docx")] });
    const dropped = await t.view.evaluate(() => window.native.backend.droppedPaths(document.querySelector("input").files));
    assert.deepEqual(dropped, [file("notes.md"), file("long.docx")]);
  },
  async "a 300-page document through the whole path"(t) {
    const times = await t.view.evaluate(async (path) => {
      const { backend } = window.native;
      const time = async (run) => {
        const start = performance.now();
        const value = await run();
        return [value, Math.round(performance.now() - start)];
      };
      const [doc, open] = await time(() => backend.open(path));
      doc.body.content.push({ type: "paragraph" });
      const [, save] = await time(() => backend.saveDocx(doc.id, path, doc));
      const [, snapshot] = await time(() => backend.saveSnapshot(doc.id, "long", doc));
      await backend.close(doc.id);
      return { open, save, snapshot };
    }, file("long.docx"));
    console.log("  300 pages, debug build, ms:", times);
  },
  async "exports a PDF with its own page sizes"(t) {
    const saved = await t.call("exportPdf", file("out.pdf"));
    assert.equal(saved.name, "out.pdf", JSON.stringify(saved));
    const pdf = (await readFile(file("out.pdf"))).toString("latin1");
    const boxes = [...pdf.matchAll(/\/MediaBox ?\[([^\]]+)\]/g)].map((m) => m[1].trim().split(/\s+/).map(Number).map(Math.round));
    console.log("  pages:", JSON.stringify(boxes), "outline:", pdf.includes("/Outlines"), "tags:", pdf.includes("/StructTreeRoot"));
    assert(boxes.some(([, , w, h]) => w < h) && boxes.some(([, , w, h]) => w > h));
  },
  async "the frame that the page draws"(t) {
    await t.call("ready");
    assert.equal(await t.call("setMaximizeButton", await t.view.evaluate(() => { const { x, y, width, height } = document.querySelector("#max").getBoundingClientRect(); return { x, y, width, height }; })), null);
    const [, , , , shown, zoomed] = (await t.ask("window")).split(" ");
    assert.deepEqual([shown, zoomed], ["true", "false"]);
    const [hit, fromRight, top, width, height, first] = (await t.ask("button hover")).split(" ");
    console.log("  button:", hit, fromRight, top, width, height, first);
    assert.deepEqual([hit, first], ["9", "true"]);
    await t.ask("button press");
    await t.ask("button release");
    await until(async () => has(await t.events(), ["maximized", true]), "not maximized");
    await t.ask("button leave");
    await until(async () => has(await t.events(), ["button", "idle"]), "no idle");
    const events = await t.events();
    assert(has(events, ["button", "hover"]) && has(events, ["button", "pressed"]));
    await t.call("toggleMaximize");
    await until(async () => (await t.ask("window")).endsWith("false"), "not restored");
  },
  async "a second launch hands over its files"(t) {
    assert.equal(await t.ask(`run ${file("notes.md")}`), "true");
    await until(async () => has(await t.events(), ["open", [file("notes.md")]]), "files not received");
  },
  async "nothing breaks the security policy"(t) {
    assert.deepEqual((await t.events()).filter(([kind]) => kind === "csp"), []);
    const blocked = await t.view.evaluate(() => fetch("https://example.com/").then(() => false, () => true));
    assert(blocked);
  },
  async "unsaved work survives a kill"(t) {
    const doc = await t.call("open", file("long.docx"));
    doc.body.content.push({ type: "paragraph", content: [{ type: "text", text: "not saved" }] });
    await t.call("saveSnapshot", doc.id, "long.docx", doc);
    await t.stop();
    running = t = await start();
    const [found, ...others] = await t.call("recoveries");
    assert.deepEqual([found.name, found.path, others.length], ["long.docx", file("long.docx"), 0]);
    const back = await t.call("openRecovery", found.key);
    assert(back.recovered && JSON.stringify(back.body).includes("not saved"));
    await t.call("saveDocx", back.id, back.path, back);
    assert.deepEqual(await readdir(path.join(data, "recovery")), []);
  },
  async "asks before closing"(t) {
    await t.ask("close");
    await until(async () => has(await t.events(), ["close"]), "not asked");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert(alive(t.pid));
    await t.view.evaluate(() => void (window.native.mayClose = true));
    await t.ask("close");
    await until(async () => !alive(t.pid), "still open");
    assert((await readdir(data)).includes("window.json"));
  },
};

let failed = 0;
try {
  running = await start(file("Propuesta año.docx"));
  for (const [name, run] of Object.entries(tests)) {
    try {
      await run(running);
      console.log(`ok    ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}\n${error.stack}`);
    }
  }
} finally {
  await running?.stop();
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
