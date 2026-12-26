/**
 * Builds what is published: `npx tauri build` without the folders of this PC in the exe.
 * Rust writes them in the messages of a panic, for its own library and for each dependency.
 *
 *   node src-tauri/release.mjs [arguments of tauri build]      from apps/prooflight
 *   node src-tauri/release.mjs --beta [the same]               "Prooflight Beta", which lives beside Prooflight
 */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alone } from "./runtime.mjs";

const tauri = path.dirname(fileURLToPath(import.meta.url));
const output = (command, ...args) => execFileSync(command, args, { encoding: "utf8", cwd: tauri }).trim();

const cargo = process.env.CARGO_HOME ?? path.join(homedir(), ".cargo");
const folders = [
  // The last one that matches wins, so the most general go first.
  [homedir(), "home"],
  [cargo, "cargo"],
  [output("rustc", "--print", "sysroot"), "rust"],
  [path.resolve(tauri, "../../.."), "lightsuite"],
];
execFileSync(process.execPath, [path.join(tauri, "pdfium.mjs")], { stdio: "inherit" });
execFileSync(process.execPath, [path.join(tauri, "notices.mjs"), "--check"], { cwd: path.dirname(tauri), stdio: "inherit" });
const flags = [process.env.RUSTFLAGS, ...folders.map(([folder, name]) => `--remap-path-prefix=${folder}=/${name}`)].filter(Boolean);
// The separator lets a folder have spaces.
const env = { ...process.env, RUSTFLAGS: "", CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") };
delete env.RUSTFLAGS;

const beta = process.argv.includes("--beta");
// What is published is optimised in one piece: smaller, and slower to build.
if (!beta) Object.assign(env, { CARGO_PROFILE_RELEASE_LTO: "fat", CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "1" });
const name = beta ? "prooflight-beta.exe" : "prooflight.exe";
const given = process.argv.slice(2).filter((argument) => argument !== "--beta");
if (beta) given.unshift("--config", path.join(tauri, "beta.conf.json"));
const cli = path.resolve(tauri, "../node_modules/@tauri-apps/cli/tauri.js");
try {
  execFileSync(process.execPath, [cli, "build", ...given], { cwd: path.dirname(tauri), stdio: "inherit", env });
} catch {
  // Tauri has already said why.
  process.exit(1);
}

const exe = await readFile(path.join(tauri, "target/release", name));
// The name alone could also be that of the author.
const found = [homedir(), `\\Users\\${userInfo().username}\\`, path.resolve(tauri, "../../..")].flatMap((text) =>
  [text, text.replaceAll("\\", "/")].filter((form) => exe.includes(form, 0, "latin1") || exe.includes(form, 0, "utf16le")),
);
if (found.length) {
  console.error(`${name} still names this PC ${found.length} times`);
  process.exit(1);
}
try {
  console.log(await alone(...[name, "pdfium.dll"].map((file) => path.join(tauri, "target/release", file))));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
console.log(`${name}, ${exe.length} bytes, without local paths`);
