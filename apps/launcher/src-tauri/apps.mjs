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
  doclight: ["doclight-candidate-beta8", "3312b22ee864080b8643aaa324e3fc93fafb0b38aab192ba228582aa2648010a"],
  sheetlight: ["sheetlight-candidate-beta6", "3e4faf6e6b24378c89bbfee8d56abadd7a2a1f64652ac871fdcb36fb91048a80"],
  slidelight: ["slidelight-candidate-beta2", "27cb000db81362b336fbc33b2f7eeedd378d277f48eb62119a1df86105cecb88"],
  prooflight: ["prooflight-candidate-beta4", "c8ca5d3ed8b13e42dce333bc210109259fd971ff44f726caef88794434e01eec"],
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
