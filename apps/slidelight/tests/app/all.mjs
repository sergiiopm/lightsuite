/**
 * Every test in the real app, some side by side: each has its own window on a hidden desktop, its data and its files.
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
const test = (name) => new Promise((resolve) => {
  spawn(process.execPath, [path.join(here, name), ...process.argv.slice(2)], { stdio: "inherit" }).on("exit", (code) => resolve(code ?? 1));
});
let failed = 0;
// All at once, on a PC that also does other work, the dialogs of Windows come too late.
await Promise.all(Array.from({ length: Number(process.env.JOBS ?? 5) }, async () => {
  for (let name = files.shift(); name; name = files.shift()) {
    const code = await test(name);
    // Not `failed += await …`, which reads it before the wait and forgets what the others added meanwhile.
    failed += code;
  }
}));
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed);
