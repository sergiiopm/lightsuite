/** What the print window of WebView2 remembers in a data folder, for the tests of the apps that use it. See `src/print_window.rs`. */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Its box "Headers and footers" has to be without the mark the first time, and also after somebody marks it. With it the browser writes its date
 * and its address where the paper of the printer is not that of the document. `visit` opens the app and closes it as a person does.
 */
export async function neverAddsHeaders(data, visit) {
  const file = path.join(data, "EBWebView/Default/Preferences");
  const read = async () => {
    const all = JSON.parse(await readFile(file, "utf8"));
    // The browser read the file and wrote its own things in it.
    assert(Object.keys(all).length > 3, `only ${Object.keys(all).join()}`);
    const place = all.printing.print_preview_sticky_settings;
    return { all, place, state: JSON.parse(place.appState) };
  };
  await visit();
  const { all, place, state } = await read();
  assert.deepEqual(state, { version: 2, isHeaderFooterEnabled: false });
  const chosen = { ...state, isHeaderFooterEnabled: true, scaling: "97", mediaSize: { name: "ISO_A4", width_microns: 210000, height_microns: 297000 } };
  place.appState = JSON.stringify(chosen);
  await writeFile(file, JSON.stringify(all));
  await visit();
  assert.deepEqual((await read()).state, { ...chosen, isHeaderFooterEnabled: false });
}
