/** The search outlives its panel, so F3 repeats it after closing. */
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { findNext, getFind, run, setFindQuery, type FindQuery } from "@/editor/core";

let last: FindQuery = { text: "" };
export const lastQuery = (): FindQuery => last;

/** Searches from the selection and shows the first match, without taking the focus. */
export function search(editor: Editor, query: FindQuery): void {
  last = query;
  run(editor, setFindQuery(query.text ? query : null));
  const { matches, current } = getFind(editor.state);
  const match = matches[current];
  if (match) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, match.from, match.to)).scrollIntoView());
}

export function repeat(editor: Editor, direction: 1 | -1): boolean {
  if (!last.text) return false;
  const { from, to } = editor.state.selection;
  if (!getFind(editor.state).query) run(editor, setFindQuery(last));
  const { matches, current } = getFind(editor.state);
  if (!matches.length) return true;
  // After moving the caret the search goes on from it, not from the old match.
  const at = matches[current];
  if (at?.from === from && at.to === to) return run(editor, findNext(direction));
  const next = direction > 0 ? matches.find((match) => match.from >= to) ?? matches[0]
    : [...matches].reverse().find((match) => match.to <= from) ?? matches[matches.length - 1];
  const steps = matches.indexOf(next) - current;
  if (steps === 0) {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, next.from, next.to)).scrollIntoView());
    return true;
  }
  run(editor, setFindQuery(null));
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, next.from, next.to)).scrollIntoView());
  return run(editor, setFindQuery(last));
}

/** Text to search for when the panel opens: a selection inside one paragraph. */
export function selectedText(editor: Editor): string {
  const { selection, doc } = editor.state;
  if (selection.empty || !(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to)) return "";
  const text = doc.textBetween(selection.from, selection.to);
  return text.length <= 200 ? text : "";
}
