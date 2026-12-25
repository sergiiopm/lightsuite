/** What the features ask from the application, over the open documents and the backend. */
import { backend, describeError } from "@/app/backend";
import { BackendError } from "@/app/backend.error";
import { openContent, packageFrom } from "@/app/files";
import { confirmFonts } from "@/app/fonts";
import { t } from "@/app/i18n";
import { ask } from "@/app/messages";
import { documentOf, resolveMedia, type OpenDocument } from "@/app/session";
import type { FeatureHost } from "@/features";
import type { Editor } from "@tiptap/core";

function documentFor(editor: Editor): OpenDocument {
  const found = documentOf(editor);
  if (!found) throw new BackendError("closed");
  return found;
}
/** The names with a number where there is already a file, or another of the new ones. */
async function numbered(names: readonly string[], there: ReadonlySet<string>, pathOf: (name: string) => string): Promise<string[]> {
  const result = [...names];
  const used = new Set(names.map((name) => name.toLowerCase()));
  let left = names.flatMap((name, index) => (there.has(pathOf(name)) ? [{ index, count: 1 }] : []));
  while (left.length) {
    for (const item of left) {
      do result[item.index] = `${names[item.index]} (${(item.count += 1)})`; while (used.has(result[item.index].toLowerCase()));
      used.add(result[item.index].toLowerCase());
    }
    const taken = new Set(await backend.existing(left.map(({ index }) => pathOf(result[index]))));
    left = left.filter(({ index }) => taken.has(pathOf(result[index])));
  }
  return result;
}

/** One question about all the files that would be lost. Null to cancel. */
async function freeNames(names: readonly string[], pathOf: (name: string) => string): Promise<readonly string[] | null> {
  const there = new Set(await backend.existing(names.map(pathOf)));
  if (!there.size) return names;
  const found = names.filter((name) => there.has(pathOf(name)));
  const answer = await ask({
    title: t("files.existsTitle", { count: found.length }), text: t("files.existsText"), cancel: "cancel",
    items: [...found.slice(0, SHOWN).map((name) => `${name}.docx`), ...(found.length > SHOWN ? [t("files.existsMore", { count: found.length - SHOWN })] : [])],
    choices: [
      { value: "replace", label: t("files.replace"), variant: "danger" }, { value: "cancel", label: t("common.cancel") },
      { value: "number", label: t("files.number"), variant: "primary" },
    ],
  });
  if (answer === "cancel") return null;
  return answer === "number" ? numbered(names, there, pathOf) : names;
}
const SHOWN = 6;

let country = "";
/** Asked at the start, so the templates have their paper from the first drawing. */
export const readRegion = (): Promise<void> => backend.region().then((region) => { country = region.country; }, () => undefined);

export const host: FeatureHost = {
  country: () => country,
  addMedia: async (editor, file) => backend.addMedia(documentFor(editor).id, new Uint8Array(await file.arrayBuffer())),
  mediaUrl: (editor, mediaId) => resolveMedia(documentFor(editor), mediaId),
  confirmPages: (editor) => confirmFonts(documentFor(editor), "pages"),
  async openDocument({ title, body, parts }, source) {
    (await openContent(title, { body, parts }, source && documentFor(source))).editor.view.focus();
  },
  async saveDocuments(wanted, make, source, { onProgress, signal }) {
    const folder = await backend.pickFolder();
    if (!folder) return null;
    const pathOf = (name: string) => `${folder.replace(/[\\/]$/, "")}\\${name}.docx`;
    const names = await freeNames(wanted, pathOf);
    if (!names) return null;
    // Every letter is written from this package, and none of them builds on the previous one.
    const { file, adopt } = await packageFrom(documentFor(source));
    let saved = 0;
    try {
      for (; saved < names.length && !signal.aborted; saved += 1) {
        await backend.saveDocx(file.id, pathOf(names[saved]), adopt(make(saved)));
        onProgress({ done: saved + 1, total: names.length });
      }
    } catch (error) {
      return { saved, folder, failed: t("files.saveFailed", { name: `${names[saved]}.docx`, reason: describeError(error) }) };
    } finally {
      await backend.close(file.id);
    }
    return { saved, folder };
  },
};
