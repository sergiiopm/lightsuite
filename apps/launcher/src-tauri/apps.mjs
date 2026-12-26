/**
 * Brings the installers that Lightsuite carries to `src-tauri/apps`, and writes their list:
 *
 *   node src-tauri/apps.mjs [folder of the candidates]     from apps/launcher
 *
 * The folder is the one beside this checkout unless one is given, here or in LIGHTSUITE_CANDIDATES. To carry newer apps, change the names and the sums below.
 */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APPS = {
  doclight: ["doclight-candidate-beta8", "f85ac0255e3944443778b10d0201cd7016434b30d92e1a25e19c2574331eb584"],
  sheetlight: ["sheetlight-candidate-beta6", "a03f909554d09066537084905c155ff068865db7271302e7161fd543d1cd0f30"],
  slidelight: ["slidelight-candidate-beta2", "a7f80d84fd8a7c5d3d6222eef0a94dfd40e3f00ccf990cf00d06c5bfaa53a186"],
  prooflight: ["prooflight-candidate-beta4", "53ac5a9101b3b85bd64699f439895985bcc132397781cfb7b0c906fec1ccaad9"],
};
const tauri = path.dirname(fileURLToPath(import.meta.url));
const from = path.resolve(process.argv[2] ?? process.env.LIGHTSUITE_CANDIDATES ?? path.join(tauri, "../../../.."));
const to = path.join(tauri, "apps");
await rm(to, { recursive: true, force: true });
await mkdir(to);
const list = [];
for (const [id, [candidate, sum]] of Object.entries(APPS)) {
  const folder = path.join(from, candidate);
  const files = (await readdir(folder)).filter((name) => name.endsWith("-setup.exe"));
  const [, product, version] = /^(.+)_(.+)_x64-setup\.exe$/.exec(files[0] ?? "") ?? [];
  if (files.length !== 1 || product?.toLowerCase() !== `${id} beta`) throw new Error(`${candidate} has not one installer of ${id}: ${files}`);
  const bytes = await readFile(path.join(folder, files[0]));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== sum) throw new Error(`${files[0]} is not the one that was delivered: ${sha256}`);
  await copyFile(path.join(folder, files[0]), path.join(to, files[0]));
  list.push({ id, version, file: files[0], size: bytes.length, sha256 });
}
await writeFile(path.join(to, "apps.json"), `${JSON.stringify(list, null, 2)}\n`);
console.log(list.map(({ file, size }) => `${file}, ${size} bytes`).join("\n"));
