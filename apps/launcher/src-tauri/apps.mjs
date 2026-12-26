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
  doclight: ["doclight-candidate-beta8", "4e6223937d84ad689e13ffb5e594205cee3f36bfc3743680d863064ccb70f288"],
  sheetlight: ["sheetlight-candidate-beta6", "0e5489ae11c8ef6e5660d6f58bfe94f5c1d2bd5c30848e7682d91c0d6b92093c"],
  slidelight: ["slidelight-candidate-beta2", "5410f42746acdd4c4ef40c4ad59561f67ab394ea5fd89f947c3018fd853142fc"],
  prooflight: ["prooflight-candidate-beta4", "99f1f8d4a17fa92358809c6b6c6a9a0da1d7841c2a8ff7aad70179615752958f"],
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
