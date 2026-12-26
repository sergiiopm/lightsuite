/** Small helpers while typing: list shortcuts, formatting of empty paragraphs and dragged columns. */
import { InputRule, inputRules } from "@tiptap/pm/inputrules";
import { keymap } from "@tiptap/pm/keymap";
import { NodeSelection, Plugin, TextSelection, type Command, type EditorState } from "@tiptap/pm/state";
import { columnResizingPluginKey } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { clearSelection, leaveLocked } from "../commands/controls";
import { addList } from "../commands/lists";
import { applyWidths, columnWidths } from "../commands/tables";
import { ensureStyle, isSelectedBlock, leaveObject, resolverOf, setAttrs, typingMarks } from "../commands/util";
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
 * Home, which in the browser stops after an image or a note mark that starts the line, because its
 * caret has no place before what cannot be edited.
 */
const home: Command = (state, dispatch, view) => {
  const page = view?.dom.ownerDocument.getSelection();
  if (!view || !page?.focusNode || !view.dom.contains(page.focusNode) || !(state.selection instanceof TextSelection)) return false;
  page.modify("move", "backward", "lineboundary");
  if (!page.focusNode || !view.dom.contains(page.focusNode)) return false;
  let pos = view.posAtDOM(page.focusNode, page.focusOffset);
  const { top } = view.coordsAtPos(pos);
  for (;;) {
    const before = state.doc.resolve(pos).nodeBefore;
    if (!before?.isInline || !before.isLeaf || before.isText) break;
    const element = view.nodeDOM(pos - 1);
    // One at the end of the line above is not of this line.
    if (element instanceof HTMLElement && element.getClientRects().length && element.getBoundingClientRect().bottom <= top + 1) break;
    pos -= 1;
  }
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, pos)).scrollIntoView());
  return true;
};
export const homeKey = (): Plugin => keymap({ Home: home });

/** On Windows a double click also selects the space after the word, and typing over it would join two words. */
export function wordSelectionPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        dblclick(view) {
          readSelection(view);
          const { doc, selection } = view.state;
          const { $from, $to, from, to } = selection;
          if (!(selection instanceof TextSelection) || !$from.sameParent($to)) return false;
          const text = doc.textBetween(from, to, "", "\ufffc");
          const extra = text.length - text.trimEnd().length;
          if (extra && extra < text.length) view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, from, to - extra)));
          return false;
        },
      },
    },
  });
}

/**
 * Text goes straight to the document. Left to the browser, each character first runs its
 * own editing command, which takes most of a frame in a long document. Composition does
 * not come through here.
 */
export function directTextPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        keydown: readSelection, keypress: readSelection,
        // ProseMirror writes its selection again 20 ms after the focus. The browser says late that a key moved the cursor,
        // so an End pressed just as a document opens was undone. This one, asked for before, goes first and reads it.
        focus: (view) => void setTimeout(() => { if (!view.isDestroyed && view.hasFocus()) readSelection(view); }, 20),
      },
      handleKeyPress(view, event) {
        const text = String.fromCharCode(event.charCode);
        const { selection } = view.state;
        const isObject = (selection instanceof NodeSelection && selection.node.isInline) || isSelectedBlock(selection);
        if (view.composing || !(isObject || selection instanceof TextSelection) || /[\p{Cc}\p{Cs}]/u.test(text)) return false;
        const insert = () => leaveLocked(clearSelection(leaveObject(view.state.tr, "type"))).insertText(text).scrollIntoView();
        if (!view.someProp("handleTextInput", (handle) => handle(view, selection.from, selection.to, text, insert))) {
          view.dispatch(insert());
        }
        return true;
      },
    },
  });
}

/** Text typed in an empty paragraph takes the formatting of its paragraph mark, and beside a note mark or a link, that of the text. */
export function paragraphMarkPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, old, state) {
      const { selection, storedMarks } = state;
      // Writing a note changes only the parts, but it is a step, and those forget the marks of what comes next.
      if (!storedMarks && old.storedMarks && old.doc === state.doc && old.selection.eq(selection) && !transactions.some((tr) => tr.storedMarksSet)) {
        return state.tr.setStoredMarks(old.storedMarks);
      }
      if (storedMarks || !selection.empty || (old.selection.eq(selection) && old.doc === state.doc)) return null;
      const { parent } = selection.$from;
      if (!parent.isTextblock) return null;
      if (parent.content.size > 0) {
        const marks = typingMarks(state, () => resolverOf(state).byName("hyperlink", "character")?.id);
        return marks && state.tr.setStoredMarks(marks);
      }
      return parent.attrs.markRun ? state.tr.setStoredMarks(runPropsToMarks(state.schema, parent.attrs.markRun)) : null;
    },
  });
}

/** Turns the pixel widths left by dragging a column border into the table's own grid. */
export function columnWidthPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        // Dragging does not move the focus, and without it Ctrl+Z would not undo the new width.
        mousedown(view, event) {
          const { activeHandle } = (columnResizingPluginKey.getState(view.state) ?? { activeHandle: -1 }) as { activeHandle: number };
          if (activeHandle < 0) return false;
          if (!view.hasFocus()) view.focus();
          // A click that does not move the border is not an edit of its table.
          view.dom.ownerDocument.defaultView?.addEventListener("mouseup", ({ clientX }) => {
            if (clientX === event.clientX) view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setDragging: null }));
          }, { capture: true, once: true });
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
