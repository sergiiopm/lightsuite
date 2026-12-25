/**
 * Memory, time and size of the PDF of an album of photographs of 12 megapixels, and what it takes to open it and to go
 * through it. Not a test, and it can use gigabytes, so once and with nothing else running:
 *
 *   node src-tauri/tests/app/measure.mjs [photographs] [name of the command]    from apps/doclight, with `DOCLIGHT_EXE` as the others
 *
 * It stops if Windows has less than 3 GB left to give.
 */
import { stat, writeFile } from "node:fs/promises";
import { album, photographs } from "./album.mjs";
import { open } from "./document.mjs";
import { until } from "./harness.mjs";

const count = Number(process.argv[2] ?? 60);
const command = process.argv[3] ?? "Exportar a PDF";
const document = album(await photographs(count));
const t = await open();
const guard = setInterval(async () => {
  const seen = await t.ask("memory");
  if (!seen || Number(seen.split(" ")[4]) > 3000) return;
  console.log(`stopped, as Windows runs out of memory. Until then, MB: ${seen}`);
  await t.stop().catch(() => {});
  process.exit(2);
}, 200);
/** MB of the app now and at most, and with the browser now and at most, since the last time. */
const report = async (what, begin) => {
  const [, own, all, most] = (await t.ask("memory")).split(" ");
  console.log(`${what}: ${((Date.now() - begin) / 1000).toFixed(1)} s, app ${own} MB at most, with WebView2 ${most} MB at most, ${all} MB at the end`);
  await t.ask("memory start");
};
const file = t.at.file("album.docx");
await writeFile(file, document);
console.log(`${count} photographs, ${(document.length / 1e6).toFixed(0)} MB`);
await t.ask("memory start");
await t.press("Control+o");
await t.answer(file);
let begin = Date.now();
await until(async () => (await t.tab()) === "album", "the document did not open");
await t.page.locator(".scroll:not(.is-hidden) img:not(.ProseMirror-separator)").first().waitFor();
await report("open", begin);

begin = Date.now();
const slow = await t.page.evaluate(async () => {
  const scroller = document.querySelector(".scroll:not(.is-hidden)");
  let [worst, last] = [0, 0];
  for (let top = 0; top < scroller.scrollHeight; top += 400) {
    scroller.scrollTop = top;
    // As fast as somebody who looks for a photograph.
    last = performance.now();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    worst = Math.max(worst, performance.now() - last);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return Math.round(worst);
});
await report(`go through it (longest wait ${slow} ms)`, begin);
await new Promise((resolve) => setTimeout(resolve, 5000));
await report("5 seconds later", Date.now() - 5000);

await t.command(command);
await t.answer(t.at.file("out.pdf"));
begin = Date.now();
await t.page.locator(".notice", { hasText: /Se ha creado|No se ha/ }).waitFor({ timeout: 300_000 }).catch(() => console.log("no notice: the page may have loaded again"));
await report("PDF", begin);
console.log(await t.page.locator(".notice").allTextContents(), (await stat(t.at.file("out.pdf")).catch(() => ({}))).size);
clearInterval(guard);
await t.stop();
await t.at.clean();
process.exit(0);
