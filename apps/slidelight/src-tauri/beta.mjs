/**
 * Builds the beta from a commit, runs every test on that very exe, and leaves both files in a folder if all is well:
 *
 *   node src-tauri/beta.mjs <worktree> <folder for the result> [commit]     from apps/slidelight
 *
 * The worktree is made if it is not there, and brought to the commit if it is, which saves compiling it all again.
 * Whatever is changed in the main checkout stays out. The version is that of `beta.conf.json` in the commit. After Doclight's.
 * Logs and `summary.txt` go to `src-tauri/target/beta` of the worktree. `--only <text>` runs just the steps with that in the
 * name, over what is already built, and leaves no result.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { constants, freemem, homedir, hostname, setPriority, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const at = args.indexOf("--only");
const only = at < 0 ? undefined : args.splice(at, 2)[1];
const [tree, result, commit = "HEAD"] = args;
if (!tree || !result) throw new Error("node src-tauri/beta.mjs <worktree> <folder for the result> [commit]");
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const root = path.resolve(tree);
const folder = path.resolve(result);
const app = path.join(root, "apps/slidelight");
const tauri = path.join(app, "src-tauri");
const logs = path.join(tauri, "target/beta");
const release = path.join(tauri, "target/release");

// Others work on this PC. Windows gives the same priority to whatever starts from here.
setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
const begin = Date.now();
const lines = [];
const failures = [];
const say = (text) => {
  lines.push(text);
  console.log(text);
};
const seconds = (since) => `${Math.round((Date.now() - since) / 1000)} s`;

const environment = { ...process.env, CARGO_BUILD_JOBS: "6" };
for (const name of Object.keys(environment)) if (/^SLIDELIGHT_|^(CARGO_TARGET_DIR|RUSTFLAGS|TAURI_CONFIG)$/.test(name)) delete environment[name];

/** For a test of the exe. The slowest one takes less than two minutes. */
const LIMIT = 10 * 60_000;
/** Runs a command to its end. Its output is only in the log, and in the answer. */
async function command(name, program, given, { cwd = app, env = {} } = {}) {
  const log = await open(path.join(logs, `${name.replace(/\W+/g, "-")}.txt`), "w");
  const child = spawn(program, given, { cwd, env: { ...environment, ...env }, stdio: ["ignore", log.fd, log.fd], windowsHide: true });
  let isLate = false;
  // The app of the test ends with it.
  const timer = given[0]?.startsWith("tests/app/") && setTimeout(() => (isLate = child.kill()), LIMIT);
  const code = await new Promise((resolve) => child.once("exit", resolve).once("error", (error) => resolve(error.message)));
  clearTimeout(timer);
  await log.close();
  const text = await readFile(path.join(logs, `${name.replace(/\W+/g, "-")}.txt`), "utf8");
  if (isLate) throw Object.assign(new Error(name), { text: `${text}\nError: ended after ${LIMIT / 60_000} minutes` });
  if (code !== 0) throw Object.assign(new Error(`${name} ended with ${code}`), { text });
  return text;
}
const node = (name, given, more) => command(name, process.execPath, given, more);
const npm = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const cargo = (name, given, more) => command(name, "cargo", given, { cwd: tauri, ...more });
const git = async (...given) => {
  const child = spawn("git", given, { cwd: repository, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  let text = "";
  child.stdout.on("data", (bytes) => (text += bytes));
  const code = await new Promise((resolve) => child.once("close", resolve));
  if (code !== 0) throw new Error(`git ${given.join(" ")}`);
  return text.trim();
};

/** One step. What fails is told at the end too, and does not stop the others. */
async function step(name, work, again = false) {
  if (only && !name.includes(only)) return true;
  const since = Date.now();
  try {
    const note = await work();
    say(`ok    ${name} (${seconds(since)})${typeof note === "string" && !note.includes("\n") ? `. ${note}` : ""}`);
    return true;
  } catch (error) {
    const seen = (error.text ?? error.stack).split("\n").filter((line) => /FAIL|error|Error|panicked|✗|×/.test(line)).slice(0, 12);
    if (again) return void say(`again ${name} (${seconds(since)}), failed next to others\n${seen.join("\n")}`);
    failures.push(name);
    say(`FAIL  ${name} (${seconds(since)})\n${seen.join("\n") || error.message}`);
    return false;
  }
}
/** Stops everything: without this there is nothing to test. */
const must = async (name, work) => {
  if (!(await step(name, work))) await end();
};

async function end() {
  say(failures.length ? `\nNOT READY, ${failures.length} failed: ${failures.join(", ")}` : `\n${only ? "These pass" : "READY"}`);
  say(`${seconds(begin)} in all. Logs in ${logs}`);
  await writeFile(path.join(logs, "summary.txt"), lines.join("\n"));
  process.exit(failures.length ? 1 : 0);
}

const hash = await git("rev-parse", `${commit}^{commit}`);
if (existsSync(tree)) {
  const top = await git("-C", root, "rev-parse", "--show-toplevel");
  if (path.resolve(top) !== root) throw new Error(`${root} is not a worktree`);
  const branch = await git("-C", root, "branch", "--show-current");
  const changed = await git("-C", root, "diff", "HEAD", "--numstat") + await git("-C", root, "ls-files", "--others", "--exclude-standard");
  if (branch || changed) throw new Error(`${root} is somebody's: ${branch || changed}`);
  if (!only) {
    // Tauri writes the ends of the lines of Cargo.toml again, and nothing else.
    await git("-C", root, "checkout", "--quiet", "--", ".");
    await git("-C", root, "checkout", "--quiet", "--detach", hash);
  }
} else await git("worktree", "add", "--quiet", "--detach", root, hash);
await mkdir(logs, { recursive: true });

const { version, productName } = JSON.parse(await readFile(path.join(tauri, "beta.conf.json"), "utf8"));
const exe = path.join(release, "slidelight-beta.exe");
const setup = path.join(release, `bundle/nsis/${productName}_${version}_x64-setup.exe`);
const here = { SLIDELIGHT_EXE: exe };
if (!only && existsSync(path.join(folder, path.basename(setup)))) throw new Error(`${folder} already has ${version}`);
say(`${productName} ${version} from ${hash.slice(0, 7)}, ${Math.round(freemem() / 2 ** 30)} GB of memory free\n`);

if (!only) {
  await must("install", () => node("install", [npm, "ci", "--no-audit", "--no-fund"]));
  await must("page", () => node("page", [npm, "run", "build"]));
}

// The exe on one side, and on the other all that is compiled to test. Never more than two compilers.
const page = JSON.stringify({ build: { beforeBuildCommand: "" } });
const built = step("build of the beta", async () => {
  // An old one would pass for the new one.
  await rm(exe, { force: true });
  await rm(path.dirname(setup), { recursive: true, force: true });
  await node("build of the beta", ["src-tauri/release.mjs", "--beta", "--config", page]);
});
const pptx = path.join(root, "crates/pptx");
const tools = (async () => {
  // The reader of the decks that the tests save.
  await step("build of the reader", () => cargo("build of the reader", ["build", "--release"], { cwd: pptx }));
  await step("build of hidden", () => cargo("build of hidden", ["build", "--example", "hidden"]));
})();

const units = (async () => {
  await tools;
  await step("rust, the app", () => cargo("rust, the app", ["test", "--lib"]).then(counted));
  await step("rust, pptx", () => cargo("rust, pptx", ["test", "--release"], { cwd: pptx }).then(counted));
  await step("rust, drawing", () => cargo("rust, drawing", ["test", "--release"], { cwd: path.join(root, "crates/drawing") }).then(counted));
})();
const counted = (text) => `${[...text.matchAll(/(\d+) passed/g)].reduce((sum, [, count]) => sum + Number(count), 0)} tests`;

/** The tests of the page. What is left out is a fault here: it means that something was not built. */
async function vitest() {
  const text = (await node("page tests", ["node_modules/vitest/vitest.mjs", "run", "--maxWorkers", "6"], { env: { NO_COLOR: "1" } })).slice(-3000);
  const total = /Tests\s+(.*)/.exec(text)?.[1] ?? "";
  if (!/passed/.test(total) || /skipped/.test(total)) throw Object.assign(new Error("some were left out"), { text: `Error: ${total}` });
  return total;
}

async function real() {
  if (!(await built)) return failures.push("tests of the exe, not run");
  await tools;
  const left = (await readdir(path.join(app, "tests/app"))).filter((name) => name.endsWith(".test.mjs"));
  const alone = [];
  const test = async (name) => {
    const text = await node(`exe, ${name}`, [`tests/app/${name}`], { env: here });
    const passed = text.match(/^ok /gm)?.length ?? 0;
    if (!passed) throw new Error("it tested nothing");
    return `${passed} tests`;
  };
  const worker = async () => {
    for (let name; (name = left.shift()); ) if ((await step(`exe, ${name}`, () => test(name), true)) === undefined) alone.push(name);
  };
  await Promise.all([worker(), worker(), worker()]);
  await units;
  await pages;
  // By themselves, in case it was for lack of time.
  for (const name of alone) await step(`exe, ${name}, by itself`, () => test(name));
}

const files = async (from) => (await readdir(from, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));

/** Nothing of this PC, nor of Office, in what is given out. */
async function clean() {
  if (!(await built)) throw new Error("there is no exe");
  const mail = await git("config", "user.email").catch(() => "");
  const user = userInfo().username;
  const words = [homedir(), repository, path.dirname(root), hostname(), mail, `\\Users\\${user}`, `/Users/${user}`].filter(Boolean);
  const forms = words.flatMap((word) => [word, word.replaceAll("\\", "/")]).map((word) => word.toLowerCase());
  const given = [exe, path.join(tauri, "THIRD-PARTY-NOTICES.txt"), ...(await files(path.join(app, "dist")))];
  const samples = [];
  const office = path.join(process.env.LOCALAPPDATA, "Microsoft/FontCache/4/CloudFonts");
  for (const font of existsSync(office) ? await files(office) : []) {
    const bytes = await readFile(font);
    const sample = bytes.subarray(bytes.length >> 1, (bytes.length >> 1) + 48);
    if (new Set(sample).size > 16) samples.push(sample);
  }
  // The licenses name the authors, and one can be called as the PC.
  const pc = hostname().toLowerCase();
  for (const file of given) {
    const bytes = await readFile(file);
    const narrow = bytes.toString("latin1").toLowerCase();
    const found = forms.findIndex((word) => !(word === pc && file.endsWith("NOTICES.txt")) && [word, Buffer.from(word, "utf16le").toString("latin1")].some((form) => {
      // The name of a PC can be part of that of somebody who wrote a library.
      for (let place = narrow.indexOf(form); place >= 0; place = narrow.indexOf(form, place + 1)) {
        if (word !== pc || !/[a-z0-9]/.test(narrow[place - 1] + narrow[place + form.length])) return true;
      }
      return false;
    }));
    // The word itself is not written anywhere.
    if (found >= 0) throw new Error(`Error: ${path.basename(file)} names this PC, word ${found}`);
    if (samples.some((sample) => bytes.includes(sample))) throw new Error(`Error: ${path.basename(file)} has a font of Office`);
  }
  return `${given.length} files, against ${samples.length} fonts of Office`;
}

/** The installer keeps the names of the beta, so that it updates the one before and stays away from Slidelight. */
async function installer() {
  if (!(await built)) throw new Error("there is no installer");
  const script = await readFile(path.join(release, "nsis/x64/installer.nsi"), "utf8");
  const wanted = { VERSION: version, BUNDLEID: "com.slidelight.beta", PRODUCTNAME: productName, MANUFACTURER: productName, MAINBINARYNAME: "slidelight-beta", INSTALLMODE: "currentUser" };
  for (const [name, value] of Object.entries(wanted)) {
    const seen = new RegExp(`!define ${name} "(.*)"`).exec(script)?.[1];
    if (seen !== value) throw new Error(`Error: ${name} is ${seen}, not ${value}`);
  }
  if (!existsSync(setup)) throw new Error("Error: there is no installer");
}

const pages = tools.then(() => step("page tests", vitest));
await Promise.all([units, pages, real(), built.then(() => Promise.all([step("nothing private inside", clean), step("installer", installer)]))]);

if (!only && !failures.length) {
  await mkdir(folder, { recursive: true });
  say("");
  for (const file of [exe, setup]) {
    await copyFile(file, path.join(folder, path.basename(file)));
    const bytes = await readFile(path.join(folder, path.basename(file)));
    say(`${path.basename(file)}, ${bytes.length} bytes, sha256 ${createHash("sha256").update(bytes).digest("hex")}`);
  }
}
await end();
