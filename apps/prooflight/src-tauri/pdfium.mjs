/**
 * Brings PDFium, which is not in the repo, to `src-tauri/pdfium`: the library and the licenses of what is inside it.
 * It is one build and no other, checked by its hash. With it already there, nothing is downloaded.
 *
 *   node src-tauri/pdfium.mjs [the .tgz, if it is already on this PC]      from apps/prooflight
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = "https://github.com/bblanchon/pdfium-binaries/releases/download/chromium%2F8230/pdfium-win-x64.tgz";
const ARCHIVE = "87e9e231c61305fb571cd18e2fa19f9d95a2f3604bd2214a82153da9bfaebdfa";
const LIBRARY = "1e87882fd4e480fc1ced12d6fb5c1b39f0d920f00a228832422cc8bbc128cb8f";

const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "pdfium");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (...parts) => readFile(path.join(folder, ...parts)).catch(() => Buffer.alloc(0));

if (hash(await read("pdfium.dll")) !== LIBRARY || !(await read("licenses/pdfium.txt")).length) {
  let archive;
  if (process.argv[2]) archive = await readFile(process.argv[2]);
  else {
    const answer = await fetch(SOURCE);
    if (!answer.ok) throw new Error(`${SOURCE} answered ${answer.status}`);
    archive = Buffer.from(await answer.arrayBuffer());
  }
  if (hash(archive) !== ARCHIVE) throw new Error("This is not the build of PDFium that Prooflight is tested with");
  const place = await mkdtemp(path.join(tmpdir(), "prooflight-pdfium-"));
  try {
    await writeFile(path.join(place, "pdfium.tgz"), archive);
    // The one of Windows, which knows paths with a drive.
    execFileSync(path.join(process.env.SystemRoot, "System32/tar.exe"), ["-xzf", "pdfium.tgz"], { cwd: place });
    await mkdir(folder, { recursive: true });
    await copyFile(path.join(place, "bin/pdfium.dll"), path.join(folder, "pdfium.dll"));
    await cp(path.join(place, "licenses"), path.join(folder, "licenses"), { recursive: true });
    await copyFile(path.join(place, "LICENSE"), path.join(folder, "licenses/pdfium-binaries.txt"));
  } finally {
    await rm(place, { recursive: true, force: true });
  }
}
if (hash(await read("pdfium.dll")) !== LIBRARY) throw new Error("pdfium.dll is not the one expected");
console.log("PDFium is in src-tauri/pdfium");
