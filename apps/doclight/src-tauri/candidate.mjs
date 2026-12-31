/**
 * Builds Doclight from a commit, runs every test on that very exe, and leaves both files in a folder if all is well:
 *
 *   node src-tauri/candidate.mjs <worktree> <folder for the result> [commit]     from apps/doclight
 *
 * The worktree is made if it is not there, and brought to the commit if it is, which saves compiling it all again.
 * Whatever is changed in the main checkout stays out. The version is that of `tauri.conf.json` in the commit.
 * Logs and `summary.txt` go to `src-tauri/target/candidate` of the worktree. `--only <text>` runs just the steps with that in the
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
if (!tree || !result) throw new Error("node src-tauri/candidate.mjs <worktree> <folder for the result> [commit]");
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const root = path.resolve(tree);
const folder = path.resolve(result);
const app = path.join(root, "apps/doclight");
const tauri = path.join(app, "src-tauri");
const logs = path.join(tauri, "target/candidate");
const crates = path.join(tauri, "target/crates");
const release = path.join(tauri, "target/release");
const panics = path.join(tauri, "target/panic/doclight.exe");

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

const environment = { ...process.env, CARGO_BUILD_JOBS: "6", DOCX_CLI_DIR: path.join(crates, "release") };
for (const name of Object.keys(environment)) if (/^DOCLIGHT_|^(CARGO_TARGET_DIR|RUSTFLAGS|TAURI_CONFIG)$/.test(name)) delete environment[name];

/** For a test of the exe. The slowest one takes less than two minutes. */
const LIMIT = 10 * 60_000;
/** Runs a command to its end. Its output is only in the log, and in the answer. */
async function command(name, program, given, { cwd = app, env = {} } = {}) {
  const log = await open(path.join(logs, `${name.replace(/\W+/g, "-")}.txt`), "w");
  const child = spawn(program, given, { cwd, env: { ...environment, ...env }, stdio: ["ignore", log.fd, log.fd], windowsHide: true });
  let isLate = false;
  // The app of the test ends with it.
  const timer = given[0]?.startsWith("src-tauri/tests/app/") && setTimeout(() => (isLate = child.kill()), LIMIT);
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

const { version, productName } = JSON.parse(await readFile(path.join(tauri, "tauri.conf.json"), "utf8"));
const exe = path.join(release, "doclight.exe");
const setup = path.join(release, `bundle/nsis/${productName}_${version}_x64-setup.exe`);
const here = { DOCLIGHT_EXE: exe };
if (!only && existsSync(path.join(folder, path.basename(setup)))) throw new Error(`${folder} already has ${version}`);
say(`${productName} ${version} from ${hash.slice(0, 7)}, ${Math.round(freemem() / 2 ** 30)} GB of memory free\n`);

if (!only) {
  await must("install", () => node("install", [npm, "ci", "--no-audit", "--no-fund"]));
  await must("browser", () => node("browser", ["node_modules/playwright/cli.js", "install", "chromium"]));
  await must("page", () => node("page", [npm, "run", "build"]));
}

// The exe on one side, and on the other all that is compiled to test. Never more than two compilers.
const page = JSON.stringify({ build: { beforeBuildCommand: "" } });
const built = step("build of the app", async () => {
  // An old one would pass for the new one.
  await rm(exe, { force: true });
  await rm(path.dirname(setup), { recursive: true, force: true });
  await node("build of the app", ["src-tauri/release.mjs", "--config", page]);
});
const tools = (async () => {
  await step("build of docx2json", () => cargo("build of docx2json", ["build", "--release", "--bin", "docx2json"], { cwd: path.join(root, "crates/docx"), env: { CARGO_TARGET_DIR: crates } }));
  await step("build of hidden", () => cargo("build of hidden", ["build", "--example", "hidden"]));
  await step("build with panics", async () => {
    await cargo("build with panics", ["build", "--features", "tauri/custom-protocol,test-panic", "--bin", "doclight"]);
    await mkdir(path.dirname(panics), { recursive: true });
    await copyFile(path.join(tauri, "target/debug/doclight.exe"), panics);
  });
})();

const units = (async () => {
  await tools;
  await step("rust, the app", () => cargo("rust, the app", ["test", "--lib"]).then(counted));
  for (const name of ["docx", "drawing"]) {
    await step(`rust, ${name}`, () => cargo(`rust, ${name}`, ["test", "--release"], { cwd: path.join(root, "crates", name), env: { CARGO_TARGET_DIR: crates } }).then(counted));
  }
})();
const counted = (text) => `${[...text.matchAll(/(\d+) passed/g)].reduce((sum, [, count]) => sum + Number(count), 0)} tests`;

const pageFiles = async () => (await files(path.join(app, "tests"))).filter((file) => file.endsWith(".test.ts")).map((file) => path.relative(app, file).replaceAll("\\", "/"));

/** The tests of the page. What is left out is a fault here: it means that something was not built, or that a process died with its file. */
async function vitest(name, wanted, workers) {
  const report = path.join(logs, `${name.replace(/\W+/g, "-")}.json`);
  await rm(report, { force: true });
  const given = ["node_modules/vitest/vitest.mjs", "run", "--dir", "tests", ...wanted, "--maxWorkers", `${workers}`, "--reporter", "default", "--reporter", "json", `--outputFile.json=${report}`];
  const failed = await node(name, given, { env: { NO_COLOR: "1" } }).then(() => null, (error) => error);
  const { testResults } = JSON.parse(await readFile(report, "utf8"));
  const whole = testResults.filter(({ status, assertionResults: tests }) => status === "passed" && tests.length && tests.every((test) => test.status === "passed"));
  const passed = new Set(whole.map(({ name: file }) => path.relative(app, file).replaceAll("\\", "/")));
  slowPages = wanted.filter((file) => !passed.has(file));
  if (slowPages.length || failed) throw failed ?? Object.assign(new Error("some were left out"), { text: `Error: not whole: ${slowPages.join(", ")}` });
  return `${whole.reduce((sum, { assertionResults: tests }) => sum + tests.length, 0)} tests of ${passed.size} files`;
}
/** The files of the page tests that have not passed whole. */
let slowPages = [];

const app_tests = [
  ...["files", "window", "clipboard", "restart", "crash", "twins", "licenses"].map((group) => ["shell", group]),
  ...["move", "crash", "many"].map((group) => ["windows", group]),
  ...["cards", "clicks", "contract", "drawings", "fonts", "marks", "merge", "messages", "objects", "pickers", "proposal", "sections", "selected"].map((name) => [name]),
  ...["18-", "52-", "35-", "36-", "37-", "38-", "51-", "old-", "window", "broken"].map((group) => ["output", group]),
];
async function real() {
  if (!(await built)) {
    if ((await pageTests()) === undefined) failures.push("page tests");
    return failures.push("tests of the exe, not run");
  }
  await units;
  const left = app_tests.map(([name, group]) => ({ title: `exe, ${group ? `${name} ${group}` : name}`, given: [`src-tauri/tests/app/${name}.mjs`, ...(group ? [group] : [])], env: here }));
  left.push({ title: "exe, panic", given: ["src-tauri/tests/app/shell.mjs", "panic"], env: { DOCLIGHT_EXE: panics } });
  const alone = [];
  const test = async ({ title, given, env }) => {
    const text = await node(title, given, { env });
    const passed = text.match(/^ok /gm)?.length ?? 0;
    if (!passed) throw new Error("it tested nothing");
    return `${passed} tests`;
  };
  const worker = async () => {
    for (let one; (one = left.shift()); ) if ((await step(one.title, () => test(one), true)) === undefined) alone.push(one);
  };
  await Promise.all([worker(), worker(), worker()]);
  // By themselves: those that failed, in case it was for lack of time, and those that measure.
  if ((await pageTests()) === undefined) {
    const again = slowPages;
    await step("page tests, by themselves", () => {
      if (!again.length) throw new Error("nobody knows which ones failed");
      return vitest("page tests, by themselves", again, 1);
    });
  }
  for (const one of alone) await step(`${one.title}, by itself`, () => test(one));
  for (const group of ["two", "album", "memory"]) await step(`exe, output ${group}`, () => test({ title: `exe, output ${group}`, given: ["src-tauri/tests/app/output.mjs", group], env: here }));
  await step("exe, start", () => node("exe, start", ["src-tauri/tests/app/start.mjs"], { env: here }).then((text) => text.trim().split("\n").at(-1)));
  await step("exe, album", () => node("exe, album", ["src-tauri/tests/app/measure.mjs"], { env: here }).then((text) => text.trim().split("\n").at(-1)));
  // Last, as it leaves another page in the debug exe.
  await step("app, native", () => test({ title: "app, native", given: ["src-tauri/tests/app/native.mjs"] }));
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
  // The notices are written from the licenses of others, and one of their authors can have the name of the PC.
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

/** The names by which it is updated, and by which it finds what the one before kept. See `windows/hooks.nsh`. */
async function installer() {
  if (!(await built)) throw new Error("there is no installer");
  const script = await readFile(path.join(release, "nsis/x64/installer.nsi"), "utf8");
  const wanted = { VERSION: version, BUNDLEID: "com.doclight.beta", PRODUCTNAME: "Doclight", MANUFACTURER: "Doclight", MAINBINARYNAME: "doclight", INSTALLMODE: "currentUser" };
  for (const [name, value] of Object.entries(wanted)) {
    const seen = new RegExp(`!define ${name} "(.*)"`).exec(script)?.[1];
    if (seen !== value) throw new Error(`Error: ${name} is ${seen}, not ${value}`);
  }
  if (!existsSync(setup)) throw new Error("Error: there is no installer");
}

/** After the compilers and the tests of the exe, and two at a time: with four, 8 GB of memory were not enough. */
const pageTests = () => step("page tests", async () => vitest("page tests", await pageFiles(), 2), true);
await Promise.all([units, real(), built.then(() => Promise.all([step("nothing private inside", clean), step("installer", installer)]))]);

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
