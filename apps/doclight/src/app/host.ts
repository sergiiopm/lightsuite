/** What the features ask from the application, over the open documents and the backend. */
import { backend } from "@/app/backend";
import { BackendError } from "@/app/backend.error";
import { openContent } from "@/app/files";
import { documentOf, resolveMedia, type OpenDocument } from "@/app/session";
import type { FeatureHost } from "@/features";
import type { Editor } from "@tiptap/core";

function documentFor(editor: Editor): OpenDocument {
  const found = documentOf(editor);
  if (!found) throw new BackendError("closed");
  return found;
}
/** Names Windows accepts. */
const safe = (title: string) => title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim().slice(0, 120) || "Doclight";

let country = "";
/** Asked at the start, so the templates have their paper from the first drawing. */
export const readRegion = (): Promise<void> => backend.region().then((region) => { country = region.country; }, () => undefined);

export const host: FeatureHost = {
  country: () => country,
  addMedia: async (editor, file) => backend.addMedia(documentFor(editor).id, new Uint8Array(await file.arrayBuffer())),
  mediaUrl: (editor, mediaId) => resolveMedia(documentFor(editor), mediaId),
  async openDocument({ title, body, parts }, source) {
    (await openContent(title, { body, parts }, source && documentFor(source))).editor.view.focus();
  },
  async saveDocuments(total, make, source, { onProgress, signal }) {
    const folder = await backend.pickFolder();
    if (!folder) return null;
    const from = documentFor(source);
    const used = new Set<string>();
    let saved = 0;
    for (; saved < total && !signal.aborted; saved += 1) {
      const { title, body, parts } = make(saved);
      const base = safe(title);
      let name = base;
      for (let count = 2; used.has(name.toLowerCase()); count += 1) name = `${base} (${count})`;
      used.add(name.toLowerCase());
      // Each letter starts from the package of the template, so its images come along.
      const file = from.view.path && from.view.format === "docx"
        ? await backend.open(from.view.path, { asTemplate: true }) : await backend.newDocx();
      try {
        await backend.saveDocx(file.id, `${folder.replace(/[\\/]$/, "")}\\${name}.docx`, { body, parts });
      } finally {
        await backend.close(file.id);
      }
      onProgress({ done: saved + 1, total });
    }
    return { saved, folder };
  },
};
