import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { AppCommand } from "@/app/commands";
import {
  acceptAllChanges, acceptAtSelection, can, deleteComment, getParts, rejectAllChanges, rejectAtSelection, resolveComment, run,
  setTrackChanges, wordAt,
} from "@/editor/core";
import { getSettings, updateSettings } from "../settings/store";
import { getReviewItems, itemAt, nextItem, type CommentItem } from "./items";
import { marginStore } from "./store";

const items = (editor: Editor) => getReviewItems(editor.state, { resolved: getSettings().showResolved });

function commentHere(editor: Editor): CommentItem | null {
  const { from, to } = editor.state.selection;
  const found = itemAt(items(editor).filter((item) => item.type === "comment"), from, to);
  return found?.type === "comment" ? found : null;
}

function go(editor: Editor, direction: 1 | -1) {
  const item = nextItem(items(editor), editor.state.selection.from, direction);
  if (!item) return;
  const { doc, tr } = editor.state;
  editor.view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(item.from))).scrollIntoView());
  editor.view.focus();
}

const rangeForComment = (editor: Editor) => {
  const { selection } = editor.state;
  const range = selection.empty ? wordAt(editor.state) : { from: selection.from, to: selection.to };
  return range.to > range.from ? range : null;
};

export const reviewCommands: AppCommand[] = [
  {
    id: "comment.add", label: "features.comment.add", icon: "comment", shortcut: "Mod+Alt+M",
    enabled: ({ editor }) => rangeForComment(editor) !== null,
    run: ({ editor }) => marginStore(editor).set({ draft: rangeForComment(editor), replying: null }),
  },
  {
    id: "comment.reply", label: "features.comment.reply", enabled: ({ editor }) => commentHere(editor) !== null,
    run: ({ editor }) => marginStore(editor).set({ replying: commentHere(editor)!.comment.id }),
  },
  {
    id: "comment.resolve", label: "features.comment.resolve", enabled: ({ editor }) => commentHere(editor) !== null,
    run({ editor }) {
      const { comment } = commentHere(editor)!;
      run(editor, resolveComment(comment.id, !comment.resolved));
    },
  },
  {
    id: "comment.delete", label: "features.comment.delete", enabled: ({ editor }) => commentHere(editor) !== null,
    run: ({ editor }) => void run(editor, deleteComment(commentHere(editor)!.comment.id)),
  },
  {
    id: "comment.showResolved", label: "features.comment.showResolved", active: () => getSettings().showResolved,
    run: () => updateSettings({ showResolved: !getSettings().showResolved }),
  },
  { id: "review.next", label: "features.review.next", shortcut: "Alt+F8", run: ({ editor }) => go(editor, 1) },
  { id: "review.previous", label: "features.review.previous", shortcut: "Alt+Shift+F8", run: ({ editor }) => go(editor, -1) },
  {
    id: "review.suggest", label: "features.review.suggest", icon: "suggest", shortcut: "Mod+Shift+E",
    active: ({ editor }) => getParts(editor.state).settings.trackChanges,
    run: ({ editor }) => void run(editor, setTrackChanges(!getParts(editor.state).settings.trackChanges)),
  },
  { id: "review.accept", label: "features.review.accept", enabled: ({ editor }) => can(editor, acceptAtSelection), run: ({ editor }) => void run(editor, acceptAtSelection) },
  { id: "review.reject", label: "features.review.reject", enabled: ({ editor }) => can(editor, rejectAtSelection), run: ({ editor }) => void run(editor, rejectAtSelection) },
  { id: "review.acceptAll", label: "features.review.acceptAll", enabled: ({ editor }) => can(editor, acceptAllChanges), run: ({ editor }) => void run(editor, acceptAllChanges) },
  { id: "review.rejectAll", label: "features.review.rejectAll", enabled: ({ editor }) => can(editor, rejectAllChanges), run: ({ editor }) => void run(editor, rejectAllChanges) },
];
