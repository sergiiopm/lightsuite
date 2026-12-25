/** Small helpers while typing: list shortcuts, formatting of empty paragraphs and dragged columns. */
import { InputRule, inputRules } from "@tiptap/pm/inputrules";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";
import { columnResizingPluginKey } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { clearSelection, leaveLocked } from "../commands/controls";
import { addList } from "../commands/lists";
import { applyWidths, columnWidths } from "../commands/tables";
import { ensureStyle, resolverOf, setAttrs } from "../commands/util";
import { runPropsToMarks } from "../props";
import { createListLevels, type ListKind } from "../styles/defaults";

function listRule(pattern: RegExp, kind: ListKind) {
  return new InputRule(pattern, (state: EditorState, match, start, end) => {
    const $start = state.doc.resolve(start);
    const paragraph = $start.parent;
    if (paragraph.type.name !== "paragraph" || resolverOf(state).numberingOf(paragraph.attrs)) return null;
    const { tr } = state;
    const first = Number(match[1]);
    const levels = createListLevels(kind).map((level, index) =>
      (index === 0 && first > 1 ? { ...level, start: first } : level));
    const pos = $start.before();
    setAttrs(tr, pos, {
      numbering: { numId: addList(state, tr, levels), level: 0 },
      ...(!paragraph.attrs.styleId && { styleId: ensureStyle(state, tr, "ListParagraph") }),
    });
    return tr.delete(start, end);
  });
}

/** "- ", "* " and "1. " at the start of a paragraph start a list. Backspace right after gives the text back. */
export const listShortcuts = (): Plugin => inputRules({
  rules: [listRule(/^[-*•]\s$/, "bullet"), listRule(/^(\d{1,3})[.)]\s$/, "decimal")],
});

/** The browser reports a caret it moved (Home, End, arrows) later, and the next key can arrive first. */
function readSelection(view: EditorView): boolean {
  if (!view.composing) (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
  return false;
}

/**
 * Text goes straight to the document. Left to the browser, each character first runs its
 * own editing command, which takes most of a frame in a long document. Composition does
 * not come through here.
 */
export function directTextPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: { keydown: readSelection, keypress: readSelection },
      handleKeyPress(view, event) {
        const text = String.fromCharCode(event.charCode);
        const { selection } = view.state;
        if (view.composing || !(selection instanceof TextSelection) || /[\p{Cc}\p{Cs}]/u.test(text)) return false;
        const insert = () => leaveLocked(clearSelection(view.state.tr)).insertText(text).scrollIntoView();
        if (!view.someProp("handleTextInput", (handle) => handle(view, selection.from, selection.to, text, insert))) {
          view.dispatch(insert());
        }
        return true;
      },
    },
  });
}

/** Text typed in an empty paragraph takes the formatting of its paragraph mark. */
export function paragraphMarkPlugin(): Plugin {
  return new Plugin({
    appendTransaction(_transactions, old, state) {
      const { selection, storedMarks } = state;
      if (storedMarks || !selection.empty || (old.selection.eq(selection) && old.doc === state.doc)) return null;
      const { parent } = selection.$from;
      if (!parent.isTextblock || parent.content.size > 0 || !parent.attrs.markRun) return null;
      return state.tr.setStoredMarks(runPropsToMarks(state.schema, parent.attrs.markRun));
    },
  });
}

/** Turns the pixel widths left by dragging a column border into the table's own grid. */
export function columnWidthPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        // Dragging does not move the focus, and without it Ctrl+Z would not undo the new width.
        mousedown(view) {
          const { activeHandle } = (columnResizingPluginKey.getState(view.state) ?? { activeHandle: -1 }) as { activeHandle: number };
          if (activeHandle > -1 && !view.hasFocus()) view.focus();
          return false;
        },
      },
    },
    appendTransaction(transactions, old, state) {
      const resizing = columnResizingPluginKey.getState(old) as { activeHandle: number; dragging: unknown } | undefined;
      if (!resizing?.dragging || !transactions.some((tr) => tr.docChanged)) return null;
      const $cell = state.doc.resolve(resizing.activeHandle);
      const table = $cell.node(-1);
      if (table?.type.name !== "table") return null;
      const { tr } = state;
      applyWidths(tr, $cell.before(-1), columnWidths(table));
      return tr.docChanged ? tr : null;
    },
  });
}
