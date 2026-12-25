import { Plugin, TextSelection } from "@tiptap/pm/state";
import { clearSelection, leaveLocked } from "../commands/controls";
import { leaveObject } from "../commands/util";
import { getParts } from "../parts";

/**
 * An input method replaces the selection inside the page before the editor sees it. The
 * selected text is marked as deleted first, so composing always starts from a cursor
 * and the browser never has its composition redrawn.
 */
export function compositionPlugin(author: () => string): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        compositionstart(view) {
          const move = leaveLocked(leaveObject(view.state.tr, "type"));
          if (move.selectionSet) view.dispatch(move);
          const { state } = view;
          if (!getParts(state).settings.trackChanges) return false;
          if (!state.selection.empty && state.selection instanceof TextSelection) view.dispatch(clearSelection(state.tr));
          const { insertion } = view.state.schema.marks;
          const marks = view.state.storedMarks ?? view.state.selection.$from.marks();
          const own = marks.some((mark) => mark.type === insertion && mark.attrs.author === author());
          if (!own) {
            const mark = insertion.create({ id: `c${Date.now()}`, author: author(), date: new Date().toISOString() });
            view.dispatch(view.state.tr.setStoredMarks(mark.addToSet(marks.filter((item) => item.type.name !== "deletion"))));
          }
          return false;
        },
      },
    },
  });
}
