import { redo, undo } from "@tiptap/pm/history";
import { AllSelection, TextSelection, type Command } from "@tiptap/pm/state";
import { backspace, deleteForward, enter, insertColumnBreak, insertLineBreak, insertNoBreakHyphen, insertPageBreak, insertSoftHyphen, shiftTab, tab } from "../commands/editing";
import { clearSelection, leaveLocked } from "../commands/controls";
import { insertNote } from "../commands/insert";
import { leaveObject } from "../commands/util";
import { toggleList } from "../commands/lists";
import { clearParagraphFormatting, setParagraph, setParagraphStyle, stepIndent } from "../commands/paragraph";
import { changeCase, clearRunFormatting, selectedRuns, stepFontSize, toggleRun, toggleVertAlign } from "../commands/run";
import { getParts } from "../parts";
import { setTrackChanges } from "../track/review";

const line = (value: number): Command => setParagraph({ line: { value, rule: "auto" } });
const insertText = (text: string): Command => (state, dispatch) => {
  dispatch?.(leaveLocked(clearSelection(leaveObject(state.tr, "type"))).insertText(text).scrollIntoView());
  return true;
};
/** Upper, lower, title: the next one depends on what is there. */
const cycleCase: Command = (state, dispatch, view) => {
  const text = selectedRuns(state).map((run) => run.node.text ?? "").join("");
  const mode = text === text.toLowerCase() ? "title" : text === text.toUpperCase() ? "lower" : "upper";
  return changeCase(mode)(state, dispatch, view);
};

/** The browser would leave out a picture or an object at either end. */
export const selectAll: Command = (state, dispatch) => {
  const { doc } = state;
  // The commands of the text work with a selection of text.
  const isText = doc.firstChild?.isTextblock && doc.lastChild?.isTextblock;
  dispatch?.(state.tr.setSelection(isText ? TextSelection.create(doc, 1, doc.content.size - 1) : new AllSelection(doc)));
  return true;
};

/** Word's shortcuts. Ctrl+K stays free for the command palette, and Ctrl+Shift+K for links (see `onEditLink`). */
export const doclightKeymap: Record<string, Command> = {
  Enter: enter,
  "Shift-Enter": insertLineBreak,
  "Mod-Enter": insertPageBreak,
  "Mod-Shift-Enter": insertColumnBreak,
  Backspace: backspace,
  "Shift-Backspace": backspace,
  Delete: deleteForward,
  Tab: tab,
  "Shift-Tab": shiftTab,
  "Mod-a": selectAll,
  "Mod-z": undo,
  "Mod-y": redo,
  "Mod-Shift-z": redo,
  "Mod-b": toggleRun("bold"),
  "Mod-i": toggleRun("italic"),
  "Mod-u": toggleRun("underline"),
  "Mod-Shift-a": toggleRun("caps"),
  "Mod-=": toggleVertAlign("subscript"),
  "Mod-+": toggleVertAlign("superscript"),
  "Mod-Shift-=": toggleVertAlign("superscript"),
  "Mod-Shift->": stepFontSize(1),
  "Mod-Shift-.": stepFontSize(1),
  "Mod-Shift-<": stepFontSize(-1),
  "Mod-Shift-,": stepFontSize(-1),
  "Shift-F3": cycleCase,
  "Mod-Space": clearRunFormatting,
  "Mod-q": clearParagraphFormatting,
  "Mod-l": setParagraph({ align: "left" }),
  "Mod-e": setParagraph({ align: "center" }),
  "Mod-r": setParagraph({ align: "right" }),
  "Mod-j": setParagraph({ align: "justify" }),
  "Mod-m": stepIndent(1),
  "Mod-Shift-m": stepIndent(-1),
  "Mod-1": line(240),
  "Mod-2": line(480),
  "Mod-5": line(360),
  "Mod-Shift-n": setParagraphStyle(null),
  "Mod-Alt-1": setParagraphStyle("Heading1"),
  "Mod-Alt-2": setParagraphStyle("Heading2"),
  "Mod-Alt-3": setParagraphStyle("Heading3"),
  "Mod-Shift-l": toggleList("bullet"),
  "Mod-Alt-f": insertNote("footnote"),
  "Mod-Alt-d": insertNote("endnote"),
  "Mod-Shift--": insertNoBreakHyphen,
  "Mod-Shift-_": insertNoBreakHyphen,
  "Mod--": insertSoftHyphen,
  "Mod-Shift-Space": insertText("\u00a0"),
  "Mod-Shift-e": (state, dispatch, view) => setTrackChanges(!getParts(state).settings.trackChanges)(state, dispatch, view),
};
