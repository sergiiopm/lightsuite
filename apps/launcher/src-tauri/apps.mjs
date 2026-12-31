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
  doclight: ["doclight-candidate-1.1.0-final", "d2ae33790c83d5eaab59e23e276a3c8d20d1085389c721893ba5afb559f79c0b"],
  sheetlight: ["sheetlight-candidate-beta11", "e43fc8ff0f00062e6e89b4e04243240f3c1c133600f85fd7fb010fa47333faaa"],
  slidelight: ["slidelight-candidate-beta6", "bb560134c4511192f198ea58f33497e31bed80a8c2975233a9506085a8ffaaf4"],
  prooflight: ["prooflight-candidate-beta8", "6e1897b897a1004e2fefde185f6afebb4d6a8f8d5dbad77d8213d0d515d5e199"],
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
  // The name by which Lightsuite looks for it. See `installed.rs`.
  if (files.length !== 1 || product?.toLowerCase() !== (id === "doclight" ? id : `${id} beta`)) throw new Error(`${candidate} has not one installer of ${id}: ${files}`);
  const bytes = await readFile(path.join(folder, files[0]));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== sum) throw new Error(`${files[0]} is not the one that was delivered: ${sha256}`);
  await copyFile(path.join(folder, files[0]), path.join(to, files[0]));
  list.push({ id, version, file: files[0], size: bytes.length, sha256 });
}
await writeFile(path.join(to, "apps.json"), `${JSON.stringify(list, null, 2)}\n`);
console.log(list.map(({ file, size }) => `${file}, ${size} bytes`).join("\n"));
