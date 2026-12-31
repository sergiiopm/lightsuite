/**
 * The calls of `backend.ts` against the real native side, on a page made for the test.
 *
 *   node src-tauri/tests/app/native.mjs            from apps/doclight
 *   node src-tauri/tests/app/native.mjs --built    skips building
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { build } from "vite";
import { alive, corpus, place, run, tauri, until } from "./harness.mjs";

const app = path.resolve(tauri, "..");
const page = path.join(tauri, "target/test-page");
const exe = path.join(tauri, "target/debug/doclight.exe");

if (!process.argv.includes("--built")) {
  await build({
    configFile: false,
    root: path.join(tauri, "tests/app/page"),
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

const { data, file, start: launch, clean } = await place(exe);
await cp(path.join(corpus, "51-proposal-en.docx"), file("Propuesta año.docx"));
await cp(path.join(corpus, "60-300-pages-en.docx"), file("long.docx"));
await writeFile(file("notes.md"), "# Notes\r\n\r\n![](image.png)\r\n");
await cp(path.join(tauri, "fixtures/media/51-proposal-en/image1.png"), file("image.png"));

async function start(...files) {
  const app = await launch(files);
  await app.page.waitForFunction(() => "native" in window);
  /** Calls the backend in the page; errors come back as `{code}`. */
  const call = (name, ...args) =>
    app.page.evaluate(
      async ([name, args]) => {
        try {
          return await window.native.backend[name](...args);
        } catch (error) {
          return { code: error.code, detail: error.message, documentId: error.documentId };
        }
      },
      [name, args],
    );
  return { ...app, view: app.page, call, events: () => app.page.evaluate(() => window.native.events) };
}
/** Calls a function that opens a dialog of Windows, and answers it. */
async function choose(t, name, options, answer) {
  const chosen = t.call(name, options);
  await until(async () => (await t.ask(`answer ${answer}`)) === "ok", "no file dialog");
  return chosen;
}
const has = (events, event) => events.some((e) => JSON.stringify(e) === JSON.stringify(event));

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
    assert((await t.call("region")).language.length >= 2);
    // Never adds a word: the dictionary is the user's.
    assert.equal(await t.call("checkWord", "world", "en-US"), null);
    const wrong = await t.call("checkWord", "wrold", "en-US");
    assert(wrong === null || wrong.suggestions.length > 0);
    console.log("  suggestions:", wrong);
    assert.equal((await t.call("openExternal", "file:///C:/x.exe")).code, "blockedLink");
    // Playwright would send the bytes, without the file that has them.
    const devtools = await t.view.context().newCDPSession(t.view);
    const { result } = await devtools.send("Runtime.evaluate", { expression: 'document.querySelector("input")' });
    await devtools.send("DOM.setFileInputFiles", { objectId: result.objectId, files: [file("notes.md"), file("long.docx")] });
    const dropped = await t.view.evaluate(() => window.native.backend.droppedPaths(document.querySelector("input").files));
    assert.deepEqual(dropped, [file("notes.md"), file("long.docx")]);
  },
  async "other files only if the user pointed at them"(t) {
    const secret = file("secret.png");
    const text = { text: "x", encoding: "utf-8", eol: "lf" };
    await cp(file("image.png"), secret);
    for (const path of [secret, "C:\\Windows\\win.ini", `${file("notes.md")}\\..\\secret.png`]) {
      assert.equal((await t.call("readFile", path)).code, "accessDenied", path);
    }
    assert.equal((await t.call("exportText", file("copy.md"), text)).code, "accessDenied");
    // Dropped in the test before.
    assert(!("code" in (await t.call("readFile", file("notes.md")))));
    assert.deepEqual(await choose(t, "pickOpen", { type: "images" }, secret), [secret]);
    assert(!("code" in (await t.call("readFile", secret))));
    assert.equal(await choose(t, "pickSave", { suggested: "copy.md", formats: ["md"] }, file("copy.md")), file("copy.md"));
    assert.equal((await t.call("exportText", file("copy.md"), text)).name, "copy.md");
    const files = ["copy.md", "none.md"].map(file);
    assert.deepEqual(await t.call("existing", files), files.slice(0, 1));
  },
  async "an image that is not there is an error, and nothing is written"(t) {
    const doc = await t.call("newDocx");
    doc.body.content = [{ type: "paragraph", content: [{ type: "image", attrs: { mediaId: "word/media/image7.png", width: 9525, height: 9525 } }] }];
    assert.equal((await t.call("saveDocx", doc.id, file("lost.docx"), doc)).code, "missingImage");
    assert.equal((await t.call("saveSnapshot", doc.id, "lost", doc)).code, "missingImage");
    assert.deepEqual(await t.call("existing", [file("lost.docx")]), []);
    await t.call("close", doc.id);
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
    assert.equal((await t.call("exportPdf", file("out.pdf"))).code, "accessDenied");
    assert.equal(await choose(t, "pickSave", { suggested: "out.pdf", formats: ["pdf"] }, file("out.pdf")), file("out.pdf"));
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
  async "a bar for the tabs of other windows, when there is none"(t) {
    assert.equal(await t.call("setBar", { x: 46, y: 0, width: 600, height: 40 }), null);
    assert.equal(await t.call("guestShown"), null);
    assert.equal(await t.call("takeJoin"), null);
    assert.equal(await t.call("joinEnded"), null);
    assert.equal(await t.call("setBar", null), null);
    assert.equal((await t.ask("window")).split(" ")[4], "true");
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
    t = await start();
    const [found, ...others] = await t.call("recoveries");
    assert.deepEqual([found.name, found.path, others.length], ["long.docx", file("long.docx"), 0]);
    const back = await t.call("openRecovery", found.key);
    assert(back.recovered && JSON.stringify(back.body).includes("not saved"));
    await t.call("saveDocx", back.id, back.path, back);
    assert.deepEqual(await readdir(path.join(data, "recovery")), []);
    return t;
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

const failed = await run("native", tests, await start(file("Propuesta año.docx")));
await clean();
process.exit(failed ? 1 : 0);
