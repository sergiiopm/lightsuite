import type { Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { run, type Command } from "@/editor/core";

/** A value read from the editor. The component renders again only when it changes. */
export function useEditorValue<T>(editor: Editor, select: (state: EditorState) => T, equal: (a: T, b: T) => boolean = Object.is): T {
  const last = useRef<{ state: EditorState; select: typeof select; value: T } | null>(null);
  const read = () => {
    const { state } = editor;
    const known = last.current;
    if (known?.state === state && known.select === select) return known.value;
    const next = select(state);
    const value = known && equal(known.value, next) ? known.value : next;
    last.current = { state, select, value };
    return value;
  };
  const subscribe = useCallback((listener: () => void) => {
    editor.on("transaction", listener);
    return () => void editor.off("transaction", listener);
  }, [editor]);
  return useSyncExternalStore(subscribe, read);
}

/** Runs a command and gives the focus back to the text. */
export function runAndFocus(editor: Editor, command: Command): boolean {
  const done = run(editor, command);
  editor.view.focus();
  return done;
}

export const sameJson = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
