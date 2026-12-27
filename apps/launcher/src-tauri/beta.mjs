/**
 * Builds the beta that is given out, looks at it, leaves it in a folder and then runs every test on that very exe:
 *
 *   node src-tauri/beta.mjs <folder for the result>     from apps/launcher, with everything in a commit
 *   node src-tauri/beta.mjs --test                      only the tests, on what is already built
 *
 * The exe goes with its folder `apps/`, without which it has nothing to install. Logs go to `src-tauri/target/beta`.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alone } from "../../prooflight/src-tauri/runtime.mjs";

const tauri = path.dirname(fileURLToPath(import.meta.url));
const app = path.dirname(tauri);
const root = path.resolve(app, "../..");
const logs = path.join(tauri, "target/beta");
const release = path.join(tauri, "target/release");
const exe = path.join(release, "lightsuite-beta.exe");
const { version, productName, identifier } = JSON.parse(await readFile(path.join(tauri, "tauri.conf.json"), "utf8"));
const setup = path.join(release, `bundle/nsis/${productName}_${version}_x64-setup.exe`);
const onlyTests = process.argv.includes("--test");
const result = process.argv[2] && path.resolve(process.argv[2]);
if (!result) throw new Error("node src-tauri/beta.mjs <folder for the result>");

/** Written in the folder at the end, if everything passed: the commit and the sum of the installer. `publish.mjs` asks for it. */
let tested;
const lines = [];
const say = (text) => { lines.push(text); console.log(text); };
let failed = 0;
async function command(name, program, given, { cwd = app, env = process.env } = {}) {
  const child = spawn(program, given, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let text = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (bytes) => (text += bytes));
  const code = await new Promise((resolve) => child.once("close", resolve).once("error", (error) => resolve(error.message)));
  await writeFile(path.join(logs, `${name.replace(/\W+/g, "-")}.txt`), text);
  if (code !== 0) throw new Error(`ended with ${code}\n${text.slice(-3000)}`);
  return text;
}
async function step(name, work) {
  const since = Date.now();
  try {
    const note = await work();
    say(`ok    ${name} (${Math.round((Date.now() - since) / 1000)} s)${typeof note === "string" ? `. ${note}` : ""}`);
    return true;
  } catch (error) {
    failed++;
    say(`FAIL  ${name}\n${error.message}`);
    return false;
  }
}
async function end() {
  say(failed ? `\nNOT READY, ${failed} failed` : "\nREADY");
  if (tested && !failed) await writeFile(path.join(result, "TESTED.txt"), tested);
  await writeFile(path.join(logs, "summary.txt"), lines.join("\n"));
  process.exit(failed ? 1 : 0);
}
const must = async (name, work) => { if (!(await step(name, work))) await end(); };
const node = (name, given, more) => command(name, process.execPath, given, more);
const output = (program, ...given) => spawnSync(program, given, { cwd: tauri, encoding: "utf8", windowsHide: true }).stdout.trim();
const files = async (from) => (await readdir(from, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
const sum = async (file) => createHash("sha256").update(await readFile(file)).digest("hex");

async function build() {
  const cargo = process.env.CARGO_HOME ?? path.join(homedir(), ".cargo");
  // Rust writes the folders of this PC in the messages of a panic. The last one that matches wins, so the most general go first.
  const folders = [[homedir(), "home"], [cargo, "cargo"], [output("rustc", "--print", "sysroot"), "rust"], [root, "lightsuite"]];
  // The separator lets a folder have spaces.
  const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: folders.map(([folder, name]) => `--remap-path-prefix=${folder}=/${name}`).join("\x1f") };
  delete env.RUSTFLAGS;
  // An old one would pass for the new one, and the old installers would stay among the new ones.
  await rm(exe, { force: true });
  await rm(path.join(release, "apps"), { recursive: true, force: true });
  await rm(path.dirname(setup), { recursive: true, force: true });
  await node("build", ["node_modules/@tauri-apps/cli/tauri.js", "build"], { env });
}

/** Nothing of this PC in what is given out. */
async function clean() {
  const words = [homedir(), root, path.dirname(root), hostname(), output("git", "config", "user.email"), `\\Users\\${userInfo().username}`].filter(Boolean);
  const forms = words.flatMap((word) => [word, word.replaceAll("\\", "/")]).map((word) => word.toLowerCase());
  const given = [exe, path.join(tauri, "THIRD-PARTY-NOTICES.txt"), path.join(release, "apps/apps.json"), ...(await files(path.join(app, "dist")))];
  for (const file of given) {
    const text = (await readFile(file)).toString("latin1").toLowerCase();
    // The licenses name the people who wrote the libraries, and a PC can be called like one of them.
    const people = path.basename(file) === "THIRD-PARTY-NOTICES.txt";
    // The word itself is not written anywhere.
    const found = forms.findIndex((word) => !(people && word === hostname().toLowerCase()) && [word, Buffer.from(word, "utf16le").toString("latin1")].some((form) => text.includes(form)));
    if (found >= 0) throw new Error(`${path.basename(file)} names this PC, word ${found}`);
  }
  return `${given.length} files`;
}

async function installer() {
  const script = await readFile(path.join(release, "nsis/x64/installer.nsi"), "utf8");
  const wanted = { VERSION: version, BUNDLEID: identifier, PRODUCTNAME: productName, MANUFACTURER: productName, MAINBINARYNAME: "lightsuite-beta", INSTALLMODE: "currentUser" };
  for (const [name, value] of Object.entries(wanted)) {
    const seen = new RegExp(`!define ${name} "(.*)"`).exec(script)?.[1];
    if (seen !== value) throw new Error(`${name} is ${seen}, not ${value}`);
  }
}

async function carried() {
  const folder = path.join(release, "apps");
  const list = JSON.parse(await readFile(path.join(folder, "apps.json"), "utf8"));
  for (const { file, sha256 } of list) if ((await sum(path.join(folder, file))) !== sha256) throw new Error(`${file} is not what its list says`);
  const extra = (await readdir(folder)).filter((name) => name !== "apps.json" && !list.some(({ file }) => file === name));
  if (list.length !== 4 || extra.length) throw new Error(`${list.length} apps, and also ${extra}`);
  return list.map(({ id, version }) => `${id} ${version}`).join(", ");
}

/** Defender only looks. What it finds, if anything, is told and left where it is. */
async function defender(file) {
  const program = path.join(process.env.ProgramFiles, "Windows Defender/MpCmdRun.exe");
  if (!existsSync(program)) throw new Error("there is no Defender here");
  const text = await command(`defender ${path.extname(path.basename(file, ".exe"))}${path.basename(file).length}`, program, ["-Scan", "-ScanType", "3", "-File", file, "-DisableRemediation"]);
  if (!/no threats/i.test(text)) throw new Error(text);
  return "no threats";
}

await mkdir(logs, { recursive: true });
if (!onlyTests) {
  if (output("git", "status", "--porcelain", "--", root)) throw new Error("there are changes without a commit");
  if (existsSync(path.join(result, path.basename(setup)))) throw new Error(`${result} already has ${version}`);
  say(`${productName} ${version} from ${output("git", "rev-parse", "--short", "HEAD")}\n`);
  await must("installers of the apps", () => node("apps", ["src-tauri/apps.mjs"]).then(() => undefined));
  await must("notices", () => node("notices", ["src-tauri/notices.mjs", "--check"]).then(() => undefined));
  await must("build", build);
  const looks = await Promise.all([
    step("no library of Visual C++", () => alone(exe)), step("nothing of this PC inside", clean), step("names of the installer", installer), step("apps inside", carried),
    step("Defender, exe", () => defender(exe)), step("Defender, installer", () => defender(setup)),
  ]);
  if (looks.includes(false)) await end();
  await mkdir(result, { recursive: true });
  const sums = [];
  for (const file of [setup, exe]) {
    await copyFile(file, path.join(result, path.basename(file)));
    sums.push(`${await sum(path.join(result, path.basename(file)))} *${path.basename(file)}`);
  }
  await cp(path.join(release, "apps"), path.join(result, "apps"), { recursive: true });
  await writeFile(path.join(result, "SHA256.txt"), `${sums.join("\n")}\n`);
  tested = `${output("git", "rev-parse", "HEAD")} ${sums[0].split(" ")[0]}\n`;
  say(`\n${sums.join("\n")}\n`);
}
const counted = (text) => `${[...text.matchAll(/(\d+) passed/g)].reduce((all, [, count]) => all + Number(count), 0)} tests`;
await Promise.all([
  step("tests of the page", () => node("page tests", ["node_modules/vitest/vitest.mjs", "run"], { env: { ...process.env, NO_COLOR: "1" } }).then((text) => /Tests\s+(.*)/.exec(text)[1])),
  step("tests of the native side", () => command("rust", "cargo", ["test", "--lib"], { cwd: tauri }).then(counted)).then(async (fine) => {
    if (fine && (await step("examples", () => command("examples", "cargo", ["build", "--examples"], { cwd: tauri }).then(() => undefined)))) {
      await step("tests of the exe", () => node("exe", ["tests/app/all.mjs"], { env: { ...process.env, LIGHTSUITE_EXE: exe } }).then((text) => `${text.match(/^ok /gm)?.length ?? 0} tests`));
    }
  }),
]);
await end();
