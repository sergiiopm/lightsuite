// What pdf.js itself does when it changes a file: joins, takes pages out, fills a field, highlights.
// node ops.mjs <folder with node_modules> <out folder> <a.pdf> <b.pdf> [name of a text field in a]
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

const [, , modules, out, a, b, field] = process.argv;
const require = createRequire(pathToFileURL(modules + "/x.js"));
const pdfjs = await import(pathToFileURL(require.resolve("pdfjs-dist/legacy/build/pdf.mjs")));
mkdirSync(out, { recursive: true });
const read = path => new Uint8Array(readFileSync(path));
const open = path => pdfjs.getDocument({ data: read(path), verbosity: 0 }).promise;
const stem = basename(a, ".pdf");
const starts = (data, start) => Buffer.from(data).subarray(0, start.length).equals(Buffer.from(start));
const attempt = async (what, run) => {
  const start = performance.now();
  try {
    const data = await run();
    writeFileSync(`${out}/${stem}-${what}.pdf`, data);
    console.log(`${stem} ${what}: ${data.length} bytes, prefix kept ${starts(data, read(a))}, ${Math.round(performance.now() - start)} ms`);
  } catch (error) {
    console.log(`${stem} ${what}: FAILED ${error.message}`);
  }
};

await attempt("same", async () => (await open(a)).saveDocument());
await attempt("join", async () => (await open(a)).extractPages([{ document: null }, { document: read(b) }]));
await attempt("extract", async () => (await open(a)).extractPages([{ document: null, includePages: [[0, 1]] }]));
if (field) {
  await attempt("fill", async () => {
    const doc = await open(a);
    const fields = await doc.getFieldObjects();
    const [target] = fields instanceof Map ? fields.get(field) : fields[field];
    doc.annotationStorage.setValue(target.id, { value: "Zoë Ñandú 漢字" });
    return doc.saveDocument();
  });
}
await attempt("highlight", async () => {
  const doc = await open(a);
  doc.annotationStorage.setValue("pdfjs_internal_editor_0", {
    annotationType: 9, color: [255, 220, 0], opacity: 1, thickness: 12, pageIndex: 0, rotation: 0,
    rect: [72, 700, 200, 720], quadPoints: new Float32Array([72, 720, 200, 720, 72, 700, 200, 700]),
    outlines: [[72, 720, 200, 720, 200, 700, 72, 700]], structTreeParentId: null,
  });
  return doc.saveDocument();
});
process.exit(0);
