/**
 * Without a name, comments and changes are signed "Doclight". The note of the first one asks for it, and
 * then this signs what was already written since the application opened, also in the other documents.
 */
import type { Editor } from "@tiptap/core";
import { SKIP_LOCKS, getParts, run, setPart, type Command } from "@/editor/core";
import { UNSIGNED, currentAuthor, getSettings, subscribeSettings } from "./store";

const started = Date.now() - 1000;
const isOurs = (author: unknown, date: unknown): boolean => author === UNSIGNED && Date.parse(String(date)) >= started;
/** Written here by someone who has not said their name yet. */
export const isUnsigned = (author: string, date: string | null | undefined): boolean => !getSettings().author.trim() && isOurs(author, date);

/** The same value when there is nothing to sign in it. */
function signed<T>(value: T, name: string): T {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const next = value.map((item) => signed(item, name));
    return next.some((item, index) => item !== value[index]) ? (next as T) : value;
  }
  const old = value as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  let changed = false;
  for (const [key, item] of Object.entries(old)) {
    next[key] = signed(item, name);
    changed ||= next[key] !== item;
  }
  if (isOurs(old.author, old.date)) return { ...next, author: name } as T;
  return changed ? (next as T) : value;
}

export const signAs = (name: string, initials: string): Command => (state, dispatch) => {
  const { tr, doc } = state;
  doc.descendants((node, pos) => {
    for (const mark of node.marks) {
      const attrs = signed(mark.attrs, name);
      if (attrs !== mark.attrs) tr.removeMark(pos, pos + node.nodeSize, mark).addMark(pos, pos + node.nodeSize, mark.type.create(attrs));
    }
    for (const [key, value] of Object.entries(node.attrs)) {
      const next = signed(value, name);
      if (next !== value) tr.setNodeAttribute(pos, key, next);
    }
  });
  const parts = getParts(state);
  for (const [id, comment] of Object.entries(parts.comments)) {
    if (isOurs(comment.author, comment.date)) setPart(state, tr, ["comments", id], { ...comment, author: name, initials });
  }
  for (const store of ["stories", "footnotes", "endnotes"] as const) {
    for (const [id, story] of Object.entries(parts[store])) {
      const next = signed(story, name);
      if (next !== story) setPart(state, tr, [store, id], next);
    }
  }
  if (!tr.steps.length) return false;
  dispatch?.(tr.setMeta("skipTracking", true).setMeta("addToHistory", false).setMeta(SKIP_LOCKS, true));
  return true;
};

/** Signs what is in this editor when the person says their name. */
export function signLater(editor: Editor): void {
  const stop = subscribeSettings(() => {
    if (editor.isDestroyed) return stop();
    const { name, initials } = currentAuthor();
    if (name !== UNSIGNED) run(editor, signAs(name, initials));
  });
  editor.on("destroy", stop);
}
