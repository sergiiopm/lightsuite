/** State of the margin that is not in the document: the comment being written and the open answer box. */
import type { Editor } from "@tiptap/core";
import { useSyncExternalStore } from "react";
import { signLater } from "../settings/sign";

export interface MarginState {
  /** Range of the comment being written. It follows the text. */
  draft: { from: number; to: number } | null;
  /** Comment with its answer box open. */
  replying: string | null;
}
const EMPTY: MarginState = { draft: null, replying: null };

class MarginStore {
  state = EMPTY;
  private readonly listeners = new Set<() => void>();
  constructor(editor: Editor) {
    signLater(editor);
    editor.on("transaction", ({ transaction }) => {
      const { draft } = this.state;
      if (!draft || !transaction.docChanged) return;
      const from = transaction.mapping.map(draft.from, 1);
      const to = transaction.mapping.map(draft.to, -1);
      this.set({ draft: to > from ? { from, to } : null });
    });
  }
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly get = () => this.state;
  set(patch: Partial<MarginState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

const stores = new WeakMap<Editor, MarginStore>();
export function marginStore(editor: Editor): MarginStore {
  let store = stores.get(editor);
  if (!store) stores.set(editor, (store = new MarginStore(editor)));
  return store;
}
export function useMargin(editor: Editor): MarginState {
  const store = marginStore(editor);
  return useSyncExternalStore(store.subscribe, store.get);
}
