/**
 * Says if a program needs the libraries of Visual C++, which a clean Windows does not have: without them it does not start.
 * Tauri puts them inside the exe, but only if its command and its crate are of the same version.
 *
 *   node src-tauri/runtime.mjs <exe or dll> ...
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The names of the libraries that a file of 64 bits asks Windows for, those it loads when used too. */
export function imports(bytes) {
  const header = bytes.readUInt32LE(0x3c);
  if (bytes.toString("latin1", header, header + 4) !== "PE\0\0" || bytes.readUInt16LE(header + 24) !== 0x20b) throw new Error("not a program of 64 bits");
  const top = header + 24;
  const table = top + bytes.readUInt16LE(header + 20);
  const sections = Array.from({ length: bytes.readUInt16LE(header + 6) }, (_, i) => [8, 12, 16, 20].map((at) => bytes.readUInt32LE(table + 40 * i + at)));
  const place = (address) => {
    const [, start, , raw] = sections.find(([size, start, stored]) => start <= address && address < start + Math.max(size, stored)) ?? [];
    if (raw === undefined) throw new Error("an address out of the file");
    return address - start + raw;
  };
  const names = [];
  // The directory, how long each entry is, and where its name goes: those of always, and those loaded when used.
  for (const [directory, length, name] of [[1, 20, 12], [13, 32, 4]]) {
    const start = bytes.readUInt32LE(top + 112 + 8 * directory);
    if (!start) continue;
    for (let entry = place(start); bytes.readUInt32LE(entry + name); entry += length) {
      const at = place(bytes.readUInt32LE(entry + name));
      names.push(bytes.toString("latin1", at, bytes.indexOf(0, at)));
    }
  }
  return names;
}

/** Fails if one of the files needs them. */
export async function alone(...files) {
  for (const file of files) {
    const all = imports(await readFile(file));
    if (!all.length) throw new Error(`Error: ${path.basename(file)} asks for no library, so it was not read well`);
    const missing = all.filter((name) => /^(vcruntime|msvcp|concrt|vcomp|mfc)/i.test(name));
    if (missing.length) throw new Error(`Error: ${path.basename(file)} needs ${missing.join(", ")}, which a clean Windows does not have`);
  }
  return `${files.length} files, no library of Visual C++`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await alone(...process.argv.slice(2)).then(console.log, (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
