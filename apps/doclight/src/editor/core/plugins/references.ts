/** Notes and comments stay in `parts` when their text is deleted, so undo can bring them back. Saving leaves them out. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import type { DocumentParts, NodeJson } from "@/model/document";
import { getParts } from "../parts";

const STORES = ["footnotes", "endnotes", "comments"] as const;
type Ids = Record<(typeof STORES)[number], Set<string>>;

const none = (): Ids => ({ footnotes: new Set(), endnotes: new Set(), comments: new Set() });

function addMarks(marks: readonly { type: string | { name: string }; attrs?: Record<string, unknown> }[] | undefined, ids: Ids) {
  for (const { type, attrs } of marks ?? []) {
    if ((typeof type === "string" ? type : type.name) === "comment") ids.comments.add(String(attrs?.id));
  }
}

function fromJson(node: NodeJson | null | undefined, ids: Ids) {
  if (!node) return;
  addMarks(node.marks, ids);
  if (node.type === "footnoteRef") ids.footnotes.add(String(node.attrs?.noteId));
  if (node.type === "endnoteRef") ids.endnotes.add(String(node.attrs?.noteId));
  if (node.type === "shape") fromJson(node.attrs?.textDoc as NodeJson | null, ids);
  node.content?.forEach((child) => fromJson(child, ids));
}

function referenced(doc: PmNode, parts: DocumentParts): Ids {
  const ids = none();
  doc.descendants((node) => {
    addMarks(node.marks, ids);
    if (node.type.name === "footnoteRef") ids.footnotes.add(String(node.attrs.noteId));
    if (node.type.name === "endnoteRef") ids.endnotes.add(String(node.attrs.noteId));
    if (node.type.name === "shape") fromJson(node.attrs.textDoc, ids);
  });
  // A note can carry comments, but only while the note itself is in the text.
  for (const store of ["footnotes", "endnotes"] as const) for (const id of ids[store]) fromJson(parts[store][id], ids);
  for (const story of Object.values(parts.stories)) fromJson(story.doc, ids);
  // Threads go together: replies follow their first comment, and a kept reply keeps it.
  const { comments } = parts;
  for (const [id, { parentId }] of Object.entries(comments)) if (parentId && ids.comments.has(id)) ids.comments.add(parentId);
  for (const [id, { parentId }] of Object.entries(comments)) if (parentId && ids.comments.has(parentId)) ids.comments.add(id);
  return ids;
}

const without = <T>(store: Record<string, T>, keep: (id: string) => boolean): Record<string, T> => {
  const entries = Object.entries(store).filter(([id]) => keep(id));
  return entries.length === Object.keys(store).length ? store : Object.fromEntries(entries);
};

/** What the file already had without a place in the text when it was opened. That is not ours to delete. */
const openedKey = new PluginKey<Ids>("doclight-references");

export const referencesPlugin = (): Plugin<Ids> => new Plugin<Ids>({
  key: openedKey,
  state: {
    init(_config, state) {
      const parts = getParts(state);
      const ids = none();
      if (STORES.every((store) => !Object.keys(parts[store]).length)) return ids;
      const used = referenced(state.doc, parts);
      for (const store of STORES) for (const id of Object.keys(parts[store])) if (!used[store].has(id)) ids[store].add(id);
      return ids;
    },
    apply: (_tr, ids) => ids,
  },
});

/** The parts to write to disk: those of the editor without deleted notes and comments. The editor keeps its own. */
export function partsForSaving(state: EditorState): DocumentParts {
  const parts = getParts(state);
  const used = referenced(state.doc, parts);
  const opened = openedKey.getState(state) ?? none();
  const next = { ...parts };
  for (const store of STORES) {
    const keep = (id: string) => used[store].has(id) || opened[store].has(id);
    if (store === "comments") next.comments = without(parts.comments, keep);
    else next[store] = without(parts[store], keep);
  }
  return STORES.every((store) => next[store] === parts[store]) ? parts : next;
}
