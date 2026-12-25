/**
 * Every test in the real app, side by side: each has its own window on a hidden desktop, its data and its files.
 *
 *   npm run build
 *   cargo build -j 6 --features tauri/custom-protocol --bin slidelight     from src-tauri
 *   cargo build -j 6 --example hidden                                      from src-tauri
 *   cargo build --release                                                  from crates/pptx, the reader of saved decks
 *   npm run test:app
 */
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const files = (await readdir(here)).filter((name) => name.endsWith(".test.mjs"));
const codes = await Promise.all(files.map((name) => new Promise((resolve) => {
  spawn(process.execPath, [path.join(here, name), ...process.argv.slice(2)], { stdio: "inherit" }).on("exit", (code) => resolve(code ?? 1));
})));
const failed = codes.reduce((sum, code) => sum + code, 0);
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed);
