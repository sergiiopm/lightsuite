/**
 * Builds the beta from the commit that is checked out, leaves both files in a folder, and runs every test, those of the app on
 * that very exe. The last line says whether they are good:
 *
 *   node src-tauri/beta.mjs <folder for the result>     from apps/sheetlight, with nothing to commit
 *
 * The version is that of `beta.conf.json`. Logs and `summary.txt` go to `src-tauri/target/beta`. `--only <text>` runs just
 * the steps with that in the name, over what is already built, and leaves no result.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const at = args.indexOf("--only");
const only = at < 0 ? undefined : args.splice(at, 2)[1];
if (!args[0]) throw new Error("node src-tauri/beta.mjs <folder for the result>");
const folder = path.resolve(args[0]);
const tauri = path.dirname(fileURLToPath(import.meta.url));
const app = path.dirname(tauri);
const root = path.resolve(app, "../..");
const logs = path.join(tauri, "target/beta");
const release = path.join(tauri, "target/release");

const begin = Date.now();
const lines = [];
const failures = [];
const say = (text) => {
  lines.push(text);
  console.log(text);
};
const seconds = (since) => `${Math.round((Date.now() - since) / 1000)} s`;

const environment = { CARGO_BUILD_JOBS: "4", ...process.env, NO_COLOR: "1" };
for (const name of Object.keys(environment)) if (/^(SHEETLIGHT_(?!CHROMIUM)|DOCLIGHT_)|^(CARGO_TARGET_DIR|RUSTFLAGS|TAURI_CONFIG|SHOTS)$/.test(name)) delete environment[name];

/** Runs a command to its end. Its output is only in the log, and in the answer. */
async function command(name, program, given, { cwd = app, env = {} } = {}) {
  const file = path.join(logs, `${name.replace(/\W+/g, "-")}.txt`);
  const log = await open(file, "w");
  const child = spawn(program, given, { cwd, env: { ...environment, ...env }, stdio: ["ignore", log.fd, log.fd], windowsHide: true });
  const code = await new Promise((resolve) => child.once("exit", resolve).once("error", (error) => resolve(error.message)));
  await log.close();
  const text = await readFile(file, "utf8");
  if (code !== 0) throw Object.assign(new Error(`${name} ended with ${code}`), { text });
  return text;
}
const git = (...given) => command(`git ${given[0]}`, "git", given, { cwd: root }).then((text) => text.trim());

/** One step. What fails is told at the end too, and does not stop the others. */
async function step(name, work) {
  if (only && !name.includes(only)) return true;
  const since = Date.now();
  try {
    const note = await work();
    say(`ok    ${name} (${seconds(since)}). ${note}`);
    return true;
  } catch (error) {
    failures.push(name);
    const seen = (error.text ?? error.stack).split("\n").filter((line) => /FAIL|error|Error|panicked|×/.test(line)).slice(0, 12);
    say(`FAIL  ${name} (${seconds(since)})\n${seen.join("\n") || error.message}`);
    return false;
  }
}

async function end() {
  say(failures.length ? `\nNOT READY, ${failures.length} failed: ${failures.join(", ")}` : `\n${only ? "These pass" : "READY"}`);
  say(`${seconds(begin)} in all. Logs in ${path.relative(root, logs)}`);
  await writeFile(path.join(logs, "summary.txt"), lines.join("\n"));
  process.exit(failures.length ? 1 : 0);
}

const files = async (from) => (await readdir(from, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));

await mkdir(logs, { recursive: true });
const { version, productName, identifier, mainBinaryName } = JSON.parse(await readFile(path.join(tauri, "beta.conf.json"), "utf8"));
const exe = path.join(release, `${mainBinaryName}.exe`);
const setup = path.join(release, `bundle/nsis/${productName}_${version}_x64-setup.exe`);

/** Nothing of this PC in what is given out. */
async function clean() {
  const mail = await git("config", "user.email").catch(() => "");
  const user = userInfo().username;
  const pc = hostname().toLowerCase();
  const words = [homedir(), root, path.dirname(root), pc, mail, `\\Users\\${user}`].filter(Boolean);
  const forms = [...new Set(words.flatMap((word) => [word, word.replaceAll("\\", "/")]).map((word) => word.toLowerCase()))];
  const given = [exe, path.join(tauri, "THIRD-PARTY-NOTICES.txt"), ...(await files(path.join(app, "dist")))];
  for (const file of given) {
    const narrow = (await readFile(file)).toString("latin1").toLowerCase();
    const found = forms.findIndex((word) => [word, Buffer.from(word, "utf16le").toString("latin1")].some((form) => {
      // The name of a PC can be part of that of somebody who wrote a library, or theirs in the notices.
      if (word === pc && file.endsWith("NOTICES.txt")) return false;
      for (let place = narrow.indexOf(form); place >= 0; place = narrow.indexOf(form, place + 1)) {
        if (word !== pc || !/[a-z0-9]/.test(narrow[place - 1] + narrow[place + form.length])) return true;
      }
      return false;
    }));
    // The word itself is not written anywhere.
    if (found >= 0) throw new Error(`Error: ${path.basename(file)} names this PC, word ${found}`);
  }
  return `${given.length} files`;
}

/** The installer keeps the names of the beta, so that it updates the one before and stays away from Sheetlight. */
async function installer() {
  const script = await readFile(path.join(release, "nsis/x64/installer.nsi"), "utf8");
  const wanted = { VERSION: version, BUNDLEID: identifier, PRODUCTNAME: productName, MANUFACTURER: productName, MAINBINARYNAME: mainBinaryName, INSTALLMODE: "currentUser" };
  for (const [name, value] of Object.entries(wanted)) {
    const seen = new RegExp(`!define ${name} "(.*)"`).exec(script)?.[1];
    if (seen !== value) throw new Error(`Error: ${name} is ${seen}, not ${value}`);
  }
  const languages = [...script.matchAll(/!insertmacro MUI_LANGUAGE "(.*)"/g)].map((one) => one[1]).join(", ");
  if (languages !== "Spanish, English") throw new Error(`Error: it speaks ${languages}`);
  if (!existsSync(setup)) throw new Error("Error: there is no installer");
  return `${productName} ${version}`;
}

/** The libraries of Visual C++ are not in every Windows, and the app would not start without them. */
async function libraries() {
  const bytes = await readFile(exe);
  const pe = bytes.readUInt32LE(0x3c);
  const top = pe + 24;
  const directories = top + (bytes.readUInt16LE(top) === 0x20b ? 112 : 96);
  const sections = Array.from({ length: bytes.readUInt16LE(pe + 6) }, (_, i) => top + bytes.readUInt16LE(pe + 20) + 40 * i + 8)
    .map((from) => [0, 4, 8, 12].map((offset) => bytes.readUInt32LE(from + offset)));
  const place = (address) => {
    const [, start, , raw] = sections.find(([size, from, stored]) => address >= from && address < from + Math.max(size, stored));
    return address - start + raw;
  };
  const names = [];
  // Those of the start, and those that are asked for when they are used.
  for (const [index, size, where] of [[1, 20, 12], [13, 32, 4]]) {
    const table = bytes.readUInt32LE(directories + 8 * index);
    for (let entry = table && place(table), name; entry && (name = bytes.readUInt32LE(entry + where)); entry += size) {
      const from = place(name);
      names.push(bytes.toString("latin1", from, bytes.indexOf(0, from)));
    }
  }
  const missing = names.filter((name) => /^(vcruntime|msvcp|concrt)/i.test(name));
  if (missing.length || !names.length) throw new Error(`Error: it needs ${missing.join(", ") || "nothing, which cannot be"}`);
  return `Visual C++: none, of ${names.length}`;
}

/** Every size of the icon is in the exe, where the shortcut and the taskbar take it from. */
async function icon() {
  const [inside, file] = await Promise.all([readFile(exe), readFile(path.join(tauri, "icons/icon.ico"))]);
  const images = Array.from({ length: file.readUInt16LE(4) }, (_, i) => 6 + 16 * i)
    .map((at) => ({ size: file[at] || 256, image: file.subarray(file.readUInt32LE(at + 12), file.readUInt32LE(at + 12) + file.readUInt32LE(at + 8)) }));
  const missing = images.filter(({ image }) => !inside.includes(image)).map(({ size }) => size);
  if (missing.length || !images.length) throw new Error(`Error: these sizes are not in the exe: ${missing.join(", ")}`);
  return `sizes ${images.map(({ size }) => size).join(", ")}`;
}

if (!only) {
  if (await git("status", "--porcelain")) throw new Error("there is something to commit");
  if (existsSync(path.join(folder, path.basename(setup)))) throw new Error(`${folder} already has ${version}`);
}
say(`${productName} ${version} from ${await git("rev-parse", "--short", "HEAD")}\n`);

const built = await step("build", async () => {
  // An old one would pass for the new one.
  await rm(exe, { force: true });
  await rm(path.dirname(setup), { recursive: true, force: true });
  return (await command("build", process.execPath, ["src-tauri/release.mjs", "--beta"])).trim().split("\n").at(-1);
});
if (!built) await end();
await step("nothing private inside", clean);
await step("installer", installer);
await step("libraries", libraries);
await step("icon", icon);
if (!only) {
  if (failures.length) await end();
  await mkdir(folder, { recursive: true });
  say("");
  for (const file of [exe, setup]) {
    await copyFile(file, path.join(folder, path.basename(file)));
    const bytes = await readFile(path.join(folder, path.basename(file)));
    say(`${path.basename(file)}, ${bytes.length} bytes, sha256 ${createHash("sha256").update(bytes).digest("hex")}`);
  }
  say("Both are in the folder. They are not good until the last line says READY.\n");
}
await step("hidden", () => command("hidden", "cargo", ["build", "--example", "hidden"], { cwd: tauri }).then(() => "built"));
await step("rust", async () => {
  const text = await command("rust", "cargo", ["test", "--no-fail-fast"], { cwd: tauri });
  return `${[...text.matchAll(/(\d+) passed/g)].reduce((sum, [, count]) => sum + Number(count), 0)} tests`;
});
/** The files of page tests that have not passed. One whose process dies is not among those that failed, nor among those that passed. */
async function pageTests(name, ...given) {
  const wanted = given.length ? given : (await Promise.all(["src", "tests"].map((from) => files(path.join(app, from))))).flat()
    .map((file) => path.relative(app, file).replaceAll("\\", "/")).filter((file) => /\.test\.tsx?$/.test(file));
  const report = path.join(logs, `${name.replace(/\W+/g, "-")}.json`);
  await rm(report, { force: true });
  await command(name, process.execPath, ["node_modules/vitest/vitest.mjs", "run", ...given, "--maxWorkers", given.length ? "1" : "4", "--reporter=default", "--reporter=json", `--outputFile.json=${report}`]).catch(() => {});
  if (!existsSync(report)) return { left: wanted, count: 0 };
  const { testResults } = JSON.parse(await readFile(report, "utf8"));
  // What is left out is a fault here: it means that something was not built.
  const good = testResults.filter(({ status, assertionResults }) => status === "passed" && assertionResults.length && assertionResults.every((one) => one.status === "passed"));
  const passed = new Set(good.map((one) => path.relative(app, one.name).replaceAll("\\", "/")));
  return { left: wanted.filter((file) => !passed.has(file)), count: good.reduce((sum, one) => sum + one.assertionResults.length, 0), of: wanted.length };
}
await step("page tests", async () => {
  const first = await pageTests("page tests");
  if (!first.left.length) return `${first.count} tests in ${first.of} files`;
  // By themselves, in case it was for lack of time or memory.
  const again = await pageTests("page tests, by themselves", ...first.left);
  if (again.left.length) throw new Error(`Error: these did not pass, nor by themselves: ${again.left.join(", ")}`);
  return `${first.count + again.count} tests in ${first.of} files, of which by themselves: ${first.left.join(", ")}`;
});
const real = async (name, title = "", part = "1/1") => {
  const text = await command(name, process.execPath, ["src-tauri/tests/app/app.mjs", title], { env: { SHEETLIGHT_PART: part, SHEETLIGHT_EXE: exe, SHEETLIGHT_EDITION: `${productName} ${version}` } });
  const passed = text.match(/^ok /gm)?.length ?? 0;
  if (!passed) throw new Error("Error: it tested nothing");
  return `${passed} tests`;
};
const slow = [];
await Promise.all([1, 2, 3].map((part) => step(`the app, ${part} of 3`, () => real(`the app ${part}`, "", `${part}/3`).catch((error) => {
  const failed = [...(error.text ?? "").matchAll(/^FAIL {2}(.*)$/gm)].map(([, title]) => title.trim());
  if (!failed.length) throw error;
  slow.push(...failed);
  return `${error.text.match(/^ok /gm)?.length ?? 0} tests, and ${failed.length} once more`;
}))));
// Others work on this PC, and what waits for a window can be late. Said, and it has to pass now.
for (const [i, title] of slow.entries()) await step(`the app, again: ${title}`, () => real(`again ${i}`, title));

// What is in the folder is what has been tested.
if (!only) for (const file of [exe, setup]) if (!(await readFile(file)).equals(await readFile(path.join(folder, path.basename(file))))) failures.push(`the copy of ${path.basename(file)}`);
await end();
