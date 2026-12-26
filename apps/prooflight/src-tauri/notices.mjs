/**
 * Writes THIRD-PARTY-NOTICES.txt: the licenses of everything that ends up inside Prooflight. After Doclight's.
 * Run it after changing a dependency.
 *
 *   node src-tauri/notices.mjs            from apps/prooflight
 *   node src-tauri/notices.mjs --check    fails if the file is not up to date
 */
import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const tauri = path.dirname(fileURLToPath(import.meta.url));
const app = path.dirname(tauri);
const file = path.join(tauri, "THIRD-PARTY-NOTICES.txt");

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Part of webview2-com-sys, which does not carry its license. */
const WEBVIEW2_LOADER = `Copyright (C) Microsoft Corporation. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

   * Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
   * The name of Microsoft Corporation, or the names of its contributors may not be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

/** Crates that the exe links: not those that only build it or write its code. */
function crates() {
  const options = ["metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc"];
  const data = JSON.parse(execFileSync("cargo", options, { cwd: tauri, encoding: "utf8", maxBuffer: 1 << 28 }));
  const packages = new Map(data.packages.map((item) => [item.id, item]));
  const nodes = new Map(data.resolve.nodes.map((node) => [node.id, node]));
  const found = new Map();
  const visit = (id) => {
    const item = packages.get(id);
    if (found.has(id) || item.targets.some(({ kind }) => kind.includes("proc-macro"))) return;
    found.set(id, item);
    const linked = nodes.get(id).deps.filter(({ dep_kinds }) => dep_kinds.some(({ kind }) => kind === null));
    linked.forEach(({ pkg }) => visit(pkg));
  };
  visit(data.resolve.root);
  return [...found.values()]
    .filter(({ source }) => source)
    .map((item) => ({
      name: item.name, version: item.version, license: item.license ?? "see below", authors: item.authors,
      home: item.repository ?? item.homepage, folder: path.dirname(item.manifest_path),
    }));
}

/** npm packages with code in the bundle. Those of the files that are Doclight's are in its folder. */
async function modules() {
  const { output } = await build({ root: app, logLevel: "error", build: { write: false } });
  const ids = output.flatMap((chunk) => ("moduleIds" in chunk ? chunk.moduleIds : []));
  const folders = new Map(ids.map((id) => /^\0?(.*\/node_modules\/)((?:@[^/]+\/)?[^/]+)/.exec(id.replaceAll("\\", "/"))).filter(Boolean).map(([, folder, name]) => [name, folder + name]));
  return Promise.all(
    [...folders].map(async ([name, folder]) => {
      const { version, license, author, repository, homepage } = JSON.parse(await readFile(path.join(folder, "package.json"), "utf8"));
      const who = typeof author === "string" ? author : author?.name;
      return { name, version, license, authors: who ? [who] : [], home: repository?.url ?? homepage ?? repository, folder };
    }),
  );
}

/** Without their license file, which is that of another one of the same authors. */
const SAME_AS = { "alloc-stdlib": "alloc-no-stdlib", selectors: "cssparser" };
const LICENSE = /^(licen[cs]e|copying|copyright|notice|unlicense)/i;

async function texts({ folder, license, authors, name }) {
  let files = (await readdir(folder, { withFileTypes: true })).filter((item) => item.isFile() && LICENSE.test(item.name)).map((item) => item.name);
  // With a choice, ours is MIT.
  const mit = files.filter((item) => /mit/i.test(item));
  if (/\bMIT\b/.test(license) && !/ AND /.test(license) && mit.length) files = mit;
  const found = await Promise.all(files.map((item) => readFile(path.join(folder, item), "utf8")));
  if (found.length) return found;
  const twin = items.find((item) => item.name === SAME_AS[name] && item.license === license);
  if (twin) return texts(twin);
  if (!/\bMIT\b/.test(license)) throw new Error(`${name} (${license}) has no license file`);
  return [`Copyright (c) ${authors.map((who) => who.replace(/ ?<.*>/, "")).join(", ") || `the authors of ${name}`}\n\n${MIT}`];
}

const clean = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/^\n+|\n+$/g, "");
const address = (url) => url?.replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://");

const items = [...crates(), ...(await modules())];
const entries = await Promise.all(items.map(async (item) => ({ ...item, texts: await texts(item) })));
const sysroot = execFileSync("rustc", ["--print", "sysroot"], { encoding: "utf8" }).trim();
entries.push(
  { name: "Rust standard library", license: "MIT OR Apache-2.0", home: "https://github.com/rust-lang/rust",
    texts: [`Copyright (c) The Rust Project Contributors\n\n${MIT}`] },
  { name: "Microsoft Edge WebView2 loader", license: "BSD-3-Clause", home: "https://www.nuget.org/packages/Microsoft.Web.WebView2", texts: [WEBVIEW2_LOADER] },
  { name: "Schibsted Grotesk", license: "OFL-1.1", home: "https://github.com/schibsted/schibsted-grotesk",
    texts: [await readFile(path.join(app, "../doclight/src/assets/schibsted-grotesk-OFL.txt"), "utf8")] },
);

/** What is inside pdfium.dll, as its build lists it. The library of Rust is above. */
const inside = path.join(tauri, "pdfium/licenses");
for (const item of (await readdir(inside)).filter((name) => name !== "rust-library.html").sort()) {
  const name = path.parse(item).name;
  const own = name === "pdfium-binaries";
  entries.push({ name: own ? "Build of PDFium" : name === "pdfium" ? "PDFium" : `PDFium, ${name}`, license: own ? "MIT" : "see below",
    home: own ? "https://github.com/bblanchon/pdfium-binaries" : name === "pdfium" ? "https://pdfium.googlesource.com/pdfium" : undefined,
    texts: [await readFile(path.join(inside, item), "utf8")] });
}

/** Same text, same section, whatever its line breaks. */
const sections = new Map();
for (const { name, version, license, home, texts: all } of entries) {
  for (const text of all.map(clean)) {
    const key = text.replace(/\s+/g, " ").toLowerCase();
    const section = sections.get(key) ?? sections.set(key, { text, used: new Set() }).get(key);
    section.used.add(`${[name, version].filter(Boolean).join(" ")} (${license})${home ? ` ${address(home)}` : ""}`);
  }
}
const line = "-".repeat(80);
const body = [...sections.values()]
  .map(({ text, used }) => ({ text, used: [...used].sort((a, b) => a.localeCompare(b, "en")) }))
  .sort((a, b) => a.used[0].localeCompare(b.used[0], "en"))
  .map(({ text, used }) => `${line}\n${used.join("\n")}\n${line}\n\n${text}\n`);
const result = `Prooflight includes the software below, under the licenses of its authors.\n\n${body.join("\n\n")}`;

if (process.argv.includes("--check")) {
  const now = clean(await readFile(file, "utf8").catch(() => ""));
  if (now !== clean(result)) {
    console.error("THIRD-PARTY-NOTICES.txt is not up to date: node src-tauri/notices.mjs");
    process.exit(1);
  }
} else await writeFile(file, result);
console.log(`${entries.length} components, ${sections.size} texts, ${Math.round(result.length / 1024)} kB`);
