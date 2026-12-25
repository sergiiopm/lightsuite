/** Says why nothing happened when an edit touches a locked content control. */
import type { Editor } from "@tiptap/core";
import type { Selection } from "@tiptap/pm/state";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { lockTest } from "@/editor/core";

export interface LockNotice {
  refused(editor: Editor): void;
  /** After each transaction: once the caret has left the control, the next refusal is told again. */
  moved(editor: Editor): void;
}

/** One notice for each visit to a control, and not one for each key. */
export function lockNotice(document: string): LockNotice {
  let told: Selection | null = null;
  return {
    refused({ state }) {
      if (told) return;
      told = state.selection;
      notify({ document, tag: "locked", text: t("shell.locked") });
    },
    moved({ state }) {
      const { selection } = state;
      if (!told || selection.eq(told)) return;
      // Two controls always have a place between them that belongs to neither.
      const locked = lockTest(state.doc);
      const last = Math.max(told.head, selection.head);
      for (let pos = Math.min(told.head, selection.head); pos <= last; pos += 1) {
        if (locked(pos, pos)) continue;
        told = null;
        return;
      }
      told = selection;
    },
  };
}
